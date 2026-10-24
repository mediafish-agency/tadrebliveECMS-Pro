/**
 * Center limits (L-A1; docs/PHASE9-LMS-PLAN.md §2.4, D11, F10; @ecms/shared limits.ts) and, from Phase 10, the
 * center's entitlements (B2; docs/PHASE10-PLANS-PLAN.md §3.2–§3.3, D3, D7; docs/CONTRACTS.md «Phase 10 — step 0»
 * Rules 1). The effective value of a key:
 *
 *   (tenants.limits[key] ?? planInForce(tenant).limits[key] ?? LIMIT_DEFAULTS[key]) + Σ packs in force × unit
 *                                                                                    (resolveLimitValue + addonLimitValues)
 *
 * — whitelisted keys with positive integer values only (anything else in the stored jsonb is ignored). The plan in force
 * is `subscriptions.plan_id`, or the paid PENDING plan (`pending_plan_id`) from its first day `pending_from` (D13: a
 * renewal / a trial paid before its first day — the lifecycle tick rolls it over, every resolver reads it from that day,
 * so there is no gap before the tick); the add-ons are the center's `subscription_addons` (`quantity`, or
 * `pending_quantity` from the same day). Without add-ons the answer is Phase 9's exactly ({value, source}); with them
 * the source is `addon` with the base and the packs' part beside it (D7: a center override never cancels what the center
 * paid for). A center without a subscription has no plan values and no add-ons.
 *
 * The center's entitlements (centerEntitlements of @ecms/shared saas-plans.ts): the plan in force's `plans.entitlements`
 * (the pending plan's from its day) while the subscription is in standing (saasPlanInStanding — the second Phase 10
 * review's P1: trialing / active, or past_due / read_only after a paid period; a lapsed never-paid trial gets nothing by
 * plan and no pack), OR the grace `learning_grace_until` (inclusive). They are read in the SAME query as the limits (one
 * platform query per center), from the same cache.
 *
 * Reads: ONE platform query (tenants ⟕ subscriptions ⟕ plans ⟕ the pending plan, + the add-on rows) per center, cached
 * for LIMITS_CACHE_TTL_MS (60 s). What is cached is what is STORED; the day-dependent parts (the pending plan's day, the
 * grace's last day) are decided at every read with the Cairo date, so a cached entry never outlives a day boundary. A
 * plan edited in the console reaches its centers within the TTL (plans.hooks: bumpAllTenantLimits after the commit); a
 * center's own write and EVERY subscription change (B1: plan, price, pending, rollover, packs, grace, founding) call
 * bumpTenantLimits(tenantId) after the commit, which drops the entry. The tenant part prefers a TenantRecord already in
 * hand (the request's cached record: the same `tenants.limits` the request saw, and the site-media path's behaviour
 * before Phase 9), else the row read here. A read failure throws (no silent default: a default may be higher than the
 * center's plan, and an entitlement must never be granted on a hiccup — the callers are fail-closed).
 *
 * The SQL twin (entitledSql / learningOnSql / videoOnSql): the same rule over every center in one statement, for the
 * lists that must not loop over centers (the video worker's claim, the jobs' repair sweep, the console's site marking,
 * the CMS seed's video gate) — spec `test/learning/entitlements.int.spec.ts` pins SQL = TypeScript on every combination.
 *
 * Module-level functions so that code outside Nest's injection (the site-media service's quota, jobs) uses the same cache
 * as LIMITS_RESOLVER (limits.service.ts).
 */
import {
  addonLimitValues, cairoToday, centerEntitlements, readPlanEntitlements, resolveAllLimits, resolveLimitValue, saasPlanInStanding, SAAS_ADDON_LIMITS,
  SAAS_STANDING_PAID_STATES, SAAS_STANDING_STATES, type CenterEntitlements, type LearningPlatformSetting, type LearnQuotaUpsell, type LimitKey,
  type LimitSource, type ResolvedLimit, type SaasPlanStanding,
} from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import { maybeCtx } from '../tenancy/tenant-context.js';

/** How long a center's stored values are reused before the platform is read again. */
export const LIMITS_CACHE_TTL_MS = 60_000;

/** One `subscription_addons` row with its add-on's catalog facts. */
export interface StoredAddon {
  code: string;
  limitKey: string;
  unitValue: number;
  quantity: number;
  pendingQuantity: number | null;
  maxQuantity: number;
  requires: string | null;
}

/** The center's subscription as the resolver needs it (Phase 10). */
export interface StoredSubscription {
  state: string;
  billingMode: string;
  /** a period bought by a paid document (current_period_end set): with past_due / read_only the plan still applies */
  paidPeriod: boolean;
  planCode: string;
  planBillable: boolean;
  /** the plan in force's `plans.entitlements` as stored */
  planEntitlements: unknown;
  /** a paid period of another plan starting on `from` (pending_from / pending_plan_id) */
  pending: { from: string; planCode: string; planBillable: boolean; limits: unknown; entitlements: unknown } | null;
  /** subscriptions.learning_grace_until (inclusive) */
  learningGraceUntil: string | null;
  addons: StoredAddon[];
}

export interface StoredLimits {
  /** `tenants.limits` (null: no such center) */
  tenant: unknown;
  /** `plans.limits` of `subscriptions.plan_id` (null: no subscription) */
  plan: unknown;
  /** null: no subscription (no plan, no entitlement, no add-on) */
  subscription: StoredSubscription | null;
}

/** The effective value of a key ({value, source}; with add-ons in force also `base` and `addon`). */
export type EffectiveLimit = ResolvedLimit;
export type { LimitSource };

const cache = new LRUCache<number, StoredLimits>({ max: 2000, ttl: LIMITS_CACHE_TTL_MS });

const num = (v: unknown): number => Number(v ?? 0);
const day = (v: unknown): string | null => (v === null || v === undefined ? null : String(v).slice(0, 10));

/** The stored values of a center, read now (no cache): one platform query. */
export async function readStoredLimits(tenantId: number, conn: PlatformConn = platformDb()): Promise<StoredLimits> {
  const r = await conn.execute(sql`
    select t.limits as tenant, p.limits as plan,
      s.id as "subscriptionId", s.state, s.billing_mode as "billingMode", s.learning_grace_until::text as "graceUntil", s.pending_from::text as "pendingFrom",
      (s.current_period_end is not null) as "paidPeriod",
      p.code as "planCode", p.billable as "planBillable", p.entitlements as "planEntitlements",
      pp.code as "pendingCode", pp.billable as "pendingBillable", pp.limits as "pendingLimits", pp.entitlements as "pendingEntitlements",
      case when s.id is null then '[]'::json else coalesce((
        select json_agg(json_build_object('code', a.code, 'limitKey', a.limit_key, 'unitValue', a.unit_value, 'quantity', sa.quantity,
          'pendingQuantity', sa.pending_quantity, 'maxQuantity', a.max_quantity, 'requires', a.requires_entitlement) order by a.id)
        from subscription_addons sa join addons a on a.id = sa.addon_id where sa.subscription_id = s.id), '[]'::json) end as addons
    from tenants t left join subscriptions s on s.tenant_id = t.id left join plans p on p.id = s.plan_id left join plans pp on pp.id = s.pending_plan_id
    where t.id = ${tenantId}
    limit 1`);
  const row = r.rows[0] as Record<string, unknown> | undefined;
  if (!row) return { tenant: null, plan: null, subscription: null };
  const subscription: StoredSubscription | null = row['subscriptionId'] === null || row['subscriptionId'] === undefined ? null : {
    state: String(row['state']),
    billingMode: String(row['billingMode']),
    paidPeriod: row['paidPeriod'] === true,
    planCode: String(row['planCode'] ?? ''),
    planBillable: row['planBillable'] === true,
    planEntitlements: row['planEntitlements'] ?? null,
    pending: row['pendingFrom'] ? {
      from: day(row['pendingFrom'])!, planCode: String(row['pendingCode'] ?? ''), planBillable: row['pendingBillable'] === true,
      limits: row['pendingLimits'] ?? null, entitlements: row['pendingEntitlements'] ?? null,
    } : null,
    learningGraceUntil: day(row['graceUntil']),
    addons: ((row['addons'] as Record<string, unknown>[] | null) ?? []).map((a) => ({
      code: String(a['code']), limitKey: String(a['limitKey']), unitValue: num(a['unitValue']), quantity: num(a['quantity']),
      pendingQuantity: a['pendingQuantity'] === null || a['pendingQuantity'] === undefined ? null : num(a['pendingQuantity']),
      maxQuantity: num(a['maxQuantity'] ?? SAAS_ADDON_LIMITS.maxQuantity), requires: (a['requires'] as string | null) ?? null,
    })),
  };
  return { tenant: row['tenant'] ?? null, plan: row['plan'] ?? null, subscription };
}

/** The stored values of a center (cached LIMITS_CACHE_TTL_MS; `conn` serves a miss). */
export async function storedLimits(tenantId: number, conn: PlatformConn = platformDb()): Promise<StoredLimits> {
  const hit = cache.get(tenantId);
  if (hit) return hit;
  const out = await readStoredLimits(tenantId, conn);
  cache.set(tenantId, out);
  return out;
}

/** Has the pending paid plan's first day come (`today` = the Cairo date)? */
export const pendingInForce = (s: StoredLimits, today: string = cairoToday()): boolean => !!s.subscription?.pending && s.subscription.pending.from <= today;

/** The plan in force's stored limits: the pending plan's from its first day, else plan_id's. */
export const planLimitsInForce = (s: StoredLimits, today: string = cairoToday()): unknown => (pendingInForce(s, today) ? s.subscription!.pending!.limits : s.plan);

/** The subscription's standing (saasPlanInStanding's input; null without a subscription). */
export const standingOf = (s: StoredLimits): SaasPlanStanding | null =>
  (s.subscription ? { state: s.subscription.state, billingMode: s.subscription.billingMode, paidPeriod: s.subscription.paidPeriod } : null);

/**
 * What the add-ons in force add per key (Σ quantity × unit; the pending quantities from the pending plan's day) — none
 * out of standing (saasPlanInStanding: a lapsed never-paid trial, a locked / cancelled / ended center).
 */
export const addonValuesInForce = (s: StoredLimits, today: string = cairoToday()): Partial<Record<LimitKey, number>> =>
  addonLimitValues(s.subscription?.addons ?? [], pendingInForce(s, today), saasPlanInStanding(standingOf(s)));

/** The center's entitlements from its stored values (pure: no subscription → nothing; out of standing → the grace only). */
export function entitlementsOf(s: StoredLimits, today: string = cairoToday()): CenterEntitlements {
  const sub = s.subscription;
  return centerEntitlements({
    plan: sub ? sub.planEntitlements : null,
    standing: standingOf(s),
    pending: sub?.pending ? { from: sub.pending.from, entitlements: sub.pending.entitlements } : null,
    learningGraceUntil: sub?.learningGraceUntil ?? null,
    today,
  });
}

/** The tenant part to use: the record in hand, else the request's own record for this center, else the stored row. */
function tenantPart(tenantId: number, stored: StoredLimits, record?: Pick<TenantRecord, 'id' | 'limits'> | null): unknown {
  if (record && record.id === tenantId) return record.limits;
  const t = maybeCtx()?.tenant;
  if (t && t.id === tenantId) return t.limits;
  return stored.tenant;
}

/** The effective value of one key from stored values (pure; the console's fresh reads use it too). */
export function resolveStoredLimit(stored: StoredLimits, key: LimitKey, tenantLimits: unknown = stored.tenant, today: string = cairoToday()): EffectiveLimit {
  return resolveLimitValue(key, tenantLimits, planLimitsInForce(stored, today), addonValuesInForce(stored, today));
}

/** Every key's effective value from stored values (pure). */
export function resolveStoredLimits(stored: StoredLimits, tenantLimits: unknown = stored.tenant, today: string = cairoToday()): Record<LimitKey, EffectiveLimit> {
  return resolveAllLimits(tenantLimits, planLimitsInForce(stored, today), addonValuesInForce(stored, today));
}

/** The effective value of one key for a center (and where it comes from). */
export async function resolveTenantLimit(tenantId: number, key: LimitKey, record?: Pick<TenantRecord, 'id' | 'limits'> | null): Promise<EffectiveLimit> {
  const stored = await storedLimits(tenantId);
  return resolveStoredLimit(stored, key, tenantPart(tenantId, stored, record));
}

/** Every key's effective value for a center. */
export async function resolveTenantLimits(tenantId: number, record?: Pick<TenantRecord, 'id' | 'limits'> | null): Promise<Record<LimitKey, EffectiveLimit>> {
  const stored = await storedLimits(tenantId);
  return resolveStoredLimits(stored, tenantPart(tenantId, stored, record));
}

/**
 * A center's entitlements today (cached with its limits; throws on a read error — callers fail closed). `fresh` reads
 * the platform now (inside a transaction: `conn`), never the cache.
 */
export async function tenantEntitlements(tenantId: number, o: { conn?: PlatformConn; fresh?: boolean; today?: string } = {}): Promise<CenterEntitlements> {
  const stored = o.fresh ? await readStoredLimits(tenantId, o.conn) : await storedLimits(tenantId, o.conn);
  return entitlementsOf(stored, o.today ?? cairoToday());
}

/**
 * What a 409 `learn_quota_exceeded` offers (LearnQuotaExceededDetails.upsell; @ecms/shared saas-plans.ts):
 *  - contact  no subscription, a free / non-billable plan (founding: the console raises its limit in «الحدود»), or the
 *             packs already at their maximum;
 *  - upgrade  a trial (the Learning plan and packs are chosen at checkout), or a plan without «التعلّم» (a Basic center in
 *             its grace or listed by the platform): the Learning plan;
 *  - addon    a paid plan with «التعلّم» (the Learning plan): one more storage pack.
 */
export function learnQuotaUpsell(s: StoredLimits, today: string = cairoToday()): LearnQuotaUpsell {
  const sub = s.subscription;
  if (!sub) return 'contact';
  const pendingOn = pendingInForce(s, today);
  const billable = pendingOn ? sub.pending!.planBillable : sub.planBillable;
  if (!billable || sub.billingMode === 'free') return 'contact';
  if (sub.state === 'trialing') return 'upgrade';
  // out of standing (a lapsed never-paid trial, a locked / cancelled / ended center): its plan and packs do not apply —
  // the checkout chooses the plan and the packs again (a new period from the payment)
  if (!saasPlanInStanding(standingOf(s))) return 'upgrade';
  if (!readPlanEntitlements(pendingOn ? sub.pending!.entitlements : sub.planEntitlements).learning) return 'upgrade';
  const packs = sub.addons.filter((a) => a.limitKey === 'learningStorageBytes');
  if (packs.length && packs.every((a) => (pendingOn && a.pendingQuantity !== null ? a.pendingQuantity : a.quantity) >= a.maxQuantity)) return 'contact';
  return 'addon';
}

/** Drop a center's cached values (after a console write of its limits, of its plan, or any subscription change — B1). */
export function bumpTenantLimits(tenantId: number): void {
  cache.delete(tenantId);
}

/** Drop every center's cached values (a plan's limits or entitlements changed: every center on it). */
export function bumpAllTenantLimits(): void {
  cache.clear();
}

/* ------------------------------------------------------------------ the SQL twin (lists of centers) */

/**
 * SQL over the alias `s` (subscriptions): is the subscription in standing (saasPlanInStanding)? Founding (`free`),
 * trialing / active, or past_due / read_only with a paid period (current_period_end set).
 */
export const STANDING_SQL: SQL = sql.raw(`(s.billing_mode = 'free' or s.state in (${SAAS_STANDING_STATES.map((x) => `'${x}'`).join(', ')})
  or (s.state in (${SAAS_STANDING_PAID_STATES.map((x) => `'${x}'`).join(', ')}) and s.current_period_end is not null))`);

/**
 * SQL: does the center of the row include `key` today? Over the aliases `s` (subscriptions), `p` (plans of plan_id) and
 * `pp` (plans of pending_plan_id) — centerEntitlements() in SQL: in standing (STANDING_SQL), the pending plan's
 * entitlements from `pending_from`, else the plan's; `video` only with `learning` (readPlanEntitlements); OR the grace
 * through its last day.
 */
export function entitledSql(key: 'learning' | 'video', today: string, o: { grace?: boolean } = {}): SQL {
  const ent = sql`(case when s.pending_from is not null and s.pending_from <= ${today}::date then pp.entitlements else p.entitlements end)`;
  const want = key === 'learning' ? sql`'{"learning": true}'::jsonb` : sql`'{"learning": true, "video": true}'::jsonb`;
  const byPlan = sql`(coalesce(${ent} @> ${want}, false) and coalesce(${STANDING_SQL}, false))`;
  // `grace: false` — the plan alone (the «حسب الباقة» switch's notice weighs a center without its grace)
  return o.grace === false ? byPlan : sql`(${byPlan} or coalesce(s.learning_grace_until >= ${today}::date, false))`;
}

/** The joins entitledSql needs, from `tenants t`. */
export const ENTITLEMENT_JOINS: SQL = sql`left join subscriptions s on s.tenant_id = t.id left join plans p on p.id = s.plan_id left join plans pp on pp.id = s.pending_plan_id`;

const intList = (ids: readonly number[]): SQL => (ids.length ? sql`array[${sql.join(ids.map((i) => sql`${Math.trunc(i)}`), sql`, `)}]::int[]` : sql`array[]::int[]`);

/**
 * SQL: is «التعلّم» available for `t.id` (learningAvailableFor with the center's entitlements)? Over `tenants t` and
 * ENTITLEMENT_JOINS. listed ∨ (allCenters ∧ (¬byPlan ∨ entitled)).
 */
export function learningOnSql(s: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan'>, today: string, o: { grace?: boolean } = {}): SQL {
  const all = !s.allCenters ? sql`false` : s.byPlan ? entitledSql('learning', today, o) : sql`true`;
  return sql`(t.id = any(${intList(s.tenantIds)}) or ${all})`;
}

/** SQL: is protected video on for `t.id` (learningVideoFor)? available ∧ (video-listed ∨ (video.allCenters ∧ (¬byPlan ∨ entitled))). */
export function videoOnSql(s: Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan' | 'video'>, today: string): SQL {
  const all = !s.video.allCenters ? sql`false` : s.byPlan ? entitledSql('video', today) : sql`true`;
  return sql`(${learningOnSql(s, today)} and (t.id = any(${intList(s.video.tenantIds)}) or ${all}))`;
}

/** Several centers' entitlements in ONE query (the console's site marking; ids absent from the answer have none). */
export async function tenantsEntitlements(ids: readonly number[], conn: PlatformConn = platformDb(), today: string = cairoToday()): Promise<Map<number, { learning: boolean; video: boolean }>> {
  const out = new Map<number, { learning: boolean; video: boolean }>();
  if (!ids.length) return out;
  const r = await conn.execute(sql`
    select t.id, ${entitledSql('learning', today)} as learning, ${entitledSql('video', today)} as video
    from tenants t ${ENTITLEMENT_JOINS}
    where t.id = any(${intList(ids)})`);
  for (const row of r.rows as { id: number; learning: boolean; video: boolean }[]) out.set(Number(row.id), { learning: row.learning === true, video: row.video === true });
  return out;
}
