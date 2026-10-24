/**
 * Phase 10 «باقتان ومساحة إضافية» — a subscription's plan state (@ecms/shared saas-plans.ts; docs/CONTRACTS.md
 * «Phase 10 — step 0» rules 2, 4, 5): its add-on rows, the pending period's rollover, its entitlements, the edges that
 * refresh a center's website and limits, and the `planState` DTOs of the owner's page and the console.
 *
 *  - subscription_addons is written only here and by SubscriptionsService (under the subscription's row lock);
 *  - rolloverPending(): what a paid period buys applies on ITS FIRST DAY (D13) — plan_id ← pending_plan_id, every pack's
 *    quantity ← pending_quantity, the pendings cleared, `note` events `plan_changed` / `addons_changed`; the lifecycle
 *    tick runs it every 15 minutes, and every path that writes the subscription runs it first (no gap before the tick);
 *  - afterPlanChange(): after the commit of ANY subscription change the center's cached limits are dropped
 *    (bumpTenantLimits — B2's resolver reads plan, pending, grace and packs in one cached query) and, when the
 *    `learning` entitlement flipped, the center's site is marked dirty (the `/learn` catalog follows).
 */
import {
  LIMIT_DEFAULTS, SAAS_LEARNING_PLAN_STORAGE_BYTES, cairoToday, centerEntitlements, readPlanEntitlements, resolveLimitValue,
  type CenterEntitlements, type L, type LimitKey, type PlanEntitlementKey, type SaasConsolePlanState, type SaasSubscriptionAddonDto,
} from '@ecms/shared';
import { and, eq, sql } from 'drizzle-orm';
import { markSiteDirtyAfterCommit } from '../../cms/center/dirty.js';
import { bumpTenantLimits } from '../../core/limits/limits.js';
import { maybeCtx, queueAfterCommit, tdb } from '../../core/tenancy/tenant-context.js';
import { saasPlans, saasSubscriptionAddons, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn, TenantConn } from '../../db/types.js';
import { learningStorageFigures } from '../../learning/media/storage-quota.js';
import { entitlementsOf as limitsEntitlementsOf, readStoredLimits, resolveStoredLimit } from '../../core/limits/limits.js';
import { centerRecord, onCenter } from '../../learning/video/centers.js';
import { learningSetting } from '../../learning/learning-state.js';
import { planById, type PlanRow } from '../plans/plans.service.js';

type SubscriptionRow = typeof saasSubscriptions.$inferSelect;

/** One subscription_addons row with its add-on's facts. */
export interface AddonState {
  id: number;
  addonId: number;
  code: string;
  name: L;
  limitKey: LimitKey;
  unitValue: number;
  requires: PlanEntitlementKey | null;
  maxQuantity: number;
  quantity: number;
  nextQuantity: number | null;
  pendingQuantity: number | null;
}

/** The subscription's add-on rows (catalog order). */
export async function addonStates(conn: PlatformConn, subscriptionId: number): Promise<AddonState[]> {
  const r = await conn.execute(sql`
    select sa.id, sa.addon_id as "addonId", a.code, a.name, a.limit_key as "limitKey", a.unit_value as "unitValue", a.requires_entitlement as "requires",
      a.max_quantity as "maxQuantity", sa.quantity, sa.next_quantity as "nextQuantity", sa.pending_quantity as "pendingQuantity"
      from subscription_addons sa join addons a on a.id = sa.addon_id
     where sa.subscription_id = ${subscriptionId} order by a.sort, a.id`);
  return (r.rows as Record<string, unknown>[]).map((x) => ({
    id: Number(x['id']), addonId: Number(x['addonId']), code: String(x['code']), name: x['name'] as L, limitKey: x['limitKey'] as LimitKey,
    unitValue: Number(x['unitValue']), requires: (x['requires'] as PlanEntitlementKey | null) ?? null, maxQuantity: Number(x['maxQuantity']),
    quantity: Number(x['quantity']), nextQuantity: x['nextQuantity'] === null ? null : Number(x['nextQuantity']),
    pendingQuantity: x['pendingQuantity'] === null ? null : Number(x['pendingQuantity']),
  }));
}

/** The packs in force (code → quantity > 0). */
export const quantitiesInForce = (rows: readonly Pick<AddonState, 'code' | 'quantity'>[]): Record<string, number> =>
  Object.fromEntries(rows.filter((r) => r.quantity > 0).map((r) => [r.code, r.quantity]));

/**
 * Write one add-on row's quantities (insert when missing). `patch` keys absent = unchanged. Under the subscription's
 * row lock (the caller holds it).
 */
export async function upsertAddonRow(
  tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, addonId: number,
  patch: { quantity?: number; nextQuantity?: number | null; pendingQuantity?: number | null },
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.quantity !== undefined) set['quantity'] = patch.quantity;
  if (patch.nextQuantity !== undefined) set['nextQuantity'] = patch.nextQuantity;
  if (patch.pendingQuantity !== undefined) set['pendingQuantity'] = patch.pendingQuantity;
  await tx.insert(saasSubscriptionAddons).values({
    subscriptionId: s.id, tenantId: s.tenantId, addonId, quantity: patch.quantity ?? 0, nextQuantity: patch.nextQuantity ?? null,
    pendingQuantity: patch.pendingQuantity ?? null,
  }).onConflictDoUpdate({ target: [saasSubscriptionAddons.subscriptionId, saasSubscriptionAddons.addonId], set });
}

/* ------------------------------------------------------------------ entitlements and their edges */

/**
 * The center's entitlements on `today` (the plan in force, a pending plan from its first day — while the subscription is
 * in standing: saasPlanInStanding —, the grace). A state move is an entitlement edge too (a trial that lapses unpaid).
 */
export async function entitlementsOf(
  conn: PlatformConn, s: Pick<SubscriptionRow, 'planId' | 'pendingPlanId' | 'pendingFrom' | 'learningGraceUntil' | 'state' | 'billingMode' | 'currentPeriodEnd'>,
  today: string = cairoToday(),
): Promise<CenterEntitlements> {
  const ids = [s.planId, ...(s.pendingPlanId ? [s.pendingPlanId] : [])];
  const r = await conn.select({ id: saasPlans.id, entitlements: saasPlans.entitlements }).from(saasPlans).where(sql`${saasPlans.id} = any(${sql.param(ids)}::int[])`);
  const of = (id: number | null) => r.find((x) => x.id === id)?.entitlements ?? {};
  return centerEntitlements({
    plan: of(s.planId), standing: { state: s.state, billingMode: s.billingMode, paidPeriod: !!s.currentPeriodEnd },
    pending: s.pendingPlanId && s.pendingFrom ? { from: s.pendingFrom, entitlements: of(s.pendingPlanId) } : null,
    learningGraceUntil: s.learningGraceUntil, today,
  });
}

/**
 * After the commit of a subscription change: the center's cached limits dropped (the add-ons, the plan, the pending,
 * the grace — B2's resolver), and the site marked dirty when «التعلّم»'s entitlement flipped (`learningFlipped`).
 */
export function afterPlanChange(tenantId: number, learningFlipped: boolean): void {
  const bump = () => bumpTenantLimits(tenantId);
  if (!queueAfterCommit(bump)) bump();
  if (learningFlipped) markSiteDirtyAfterCommit(tenantId, 'learning');
}

/* ------------------------------------------------------------------ the pending period (D13) */

export interface RolloverResult {
  /** the row after the rollover (the input when nothing was due) */
  row: SubscriptionRow;
  rolled: boolean;
  planChanged: boolean;
  addonsChanged: boolean;
}

/**
 * Roll a paid pending period over when its first day has come (`pending_from ≤ today`): plan_id ← pending_plan_id,
 * quantity ← pending_quantity (each pack row), the pendings cleared — in the caller's transaction, the subscription row
 * LOCKED by the caller. Events (kind `note`): `plan_changed` {from, to, from_day}, `addons_changed` {code: [before,
 * after]}. `write` is SubscriptionsService's row writer (version + 1); the caller runs afterPlanChange().
 */
export async function rolloverPending(
  tx: PlatformConn, s: SubscriptionRow, today: string,
  write: (patch: Partial<SubscriptionRow>) => Promise<void>,
  event: (e: { reason: string; details: Record<string, unknown> }) => Promise<void>,
): Promise<RolloverResult> {
  if (!s.pendingFrom || !s.pendingPlanId || s.pendingFrom > today) return { row: s, rolled: false, planChanged: false, addonsChanged: false };
  const rows = await addonStates(tx, s.id);
  const planChanged = s.pendingPlanId !== s.planId;
  const fromPlan = planChanged ? await planById(s.planId, tx) : null;
  const toPlan = planChanged ? await planById(s.pendingPlanId, tx) : null;
  await write({ planId: s.pendingPlanId, pendingPlanId: null, pendingFrom: null });
  const changes: Record<string, [number, number]> = {};
  for (const r of rows) {
    if (r.pendingQuantity === null) continue;
    if (r.pendingQuantity !== r.quantity) changes[r.code] = [r.quantity, r.pendingQuantity];
  }
  await tx.execute(sql`update subscription_addons set quantity = coalesce(pending_quantity, quantity), pending_quantity = null, updated_at = now()
    where subscription_id = ${s.id} and pending_quantity is not null`);
  if (planChanged) await event({ reason: 'plan_changed', details: { from: fromPlan?.code ?? null, to: toPlan?.code ?? null, fromDay: s.pendingFrom, source: 'pending' } });
  const addonsChanged = Object.keys(changes).length > 0;
  if (addonsChanged) await event({ reason: 'addons_changed', details: { addons: changes, fromDay: s.pendingFrom, source: 'pending' } });
  return { row: { ...s, planId: s.pendingPlanId, pendingPlanId: null, pendingFrom: null }, rolled: true, planChanged, addonsChanged };
}

/* ------------------------------------------------------------------ the DTOs */

/**
 * The learning storage figures of a center — B2's learningStorageFigures (the counted bytes + live reservations, the
 * effective limit with its base and the packs' part) on the center's database: the request's own, else a lease
 * (onCenter). Unreadable (no database yet, a test center) → the limit figures from the stored values (B2's resolver)
 * and 0 used.
 */
async function storageFiguresOf(conn: PlatformConn, tenantId: number, today: string): Promise<{ usedBytes: number; limitBytes: number; baseBytes: number; addonBytes: number }> {
  try {
    const ctx = maybeCtx();
    if (ctx?.kind === 'tenant' && ctx.tenant?.id === tenantId) return await learningStorageFigures(tdb(), tenantId);
    const t = await centerRecord(tenantId);
    if (t && t.status === 'active') return await onCenter(t, (db: TenantConn) => learningStorageFigures(db, tenantId));
  } catch {
    /* the limit figures only */
  }
  const lim = resolveStoredLimit(await readStoredLimits(tenantId, conn), 'learningStorageBytes', undefined, today);
  return { usedBytes: 0, limitBytes: lim.value, baseBytes: lim.base?.value ?? lim.value, addonBytes: lim.addon ?? 0 };
}

/**
 * Whether a center without «التعلّم» may still hold learning files (worth reading its storage): on the owner's own
 * request the center's database is at hand (the read is cheap); elsewhere (the console) only when its last daily
 * learning snapshot (learning_usage_daily) counted some — a Basic center that never used «التعلّم» is not opened.
 */
async function mayHaveLearningFiles(conn: PlatformConn, tenantId: number): Promise<boolean> {
  const ctx = maybeCtx();
  if (ctx?.kind === 'tenant' && ctx.tenant?.id === tenantId) return true;
  try {
    const r = await conn.execute(sql`select storage_bytes::float8 as b from learning_usage_daily where tenant_id = ${tenantId} order by day desc limit 1`);
    return Number((r.rows[0] as { b?: number } | undefined)?.b ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * The plan state of a subscription (SaasConsolePlanState; the owner's page adds `change`): the entitlements and the
 * learning storage from B2's resolver (core/limits: one fresh read — the plan in force or the pending one from its day
 * while the subscription is in standing, the grace, the packs), the grace, the pending / next plan, the packs.
 * `byPlan` (the owner's view; learning.byPlan): ON — the grace is reported as it is (its date is when «التعلّم» stops).
 * OFF (the second review, F2) — every center has «التعلّم» whatever its plan, so the grace stops nothing yet: the
 * entitlements leave it out (no «يستمر التعلّم في باقتك حتى» banner, no renewal warning that «التعلّم» stops) and
 * `learningGraceUntil` is reported only while it runs, with `learningByPlan: false` — the page then says «التعلّم» stays
 * at least until that day (true whatever the platform does: the switch gives a center without a running grace 14 days at
 * least), never that it stops then; a grace that ended while OFF is not reported (nothing stopped). The console (no
 * `byPlan`) always gets the stored facts. learningStorage is null while the center has no «التعلّم» entitlement, no pack
 * and no learning files (with files it is shown: a downgraded center sees its usage).
 */
export async function planStateOf(
  conn: PlatformConn, s: SubscriptionRow, _tenantLimits: unknown, today: string = cairoToday(), opts: { byPlan?: boolean } = {},
): Promise<SaasConsolePlanState> {
  const stored = await readStoredLimits(s.tenantId, conn);
  const off = opts.byPlan === false;
  const entitlements = limitsEntitlementsOf(off && stored.subscription ? { ...stored, subscription: { ...stored.subscription, learningGraceUntil: null } } : stored, today);
  const rows = await addonStates(conn, s.id);
  const pendingOn = !!s.pendingFrom && s.pendingFrom <= today;
  const pendingPlan = s.pendingPlanId && s.pendingFrom ? await planById(s.pendingPlanId, conn) : null;
  let nextPlan: PlanRow | null = null;
  if (s.nextPriceId) {
    const r = await conn.execute(sql`select plan_id from plan_prices where id = ${s.nextPriceId}`);
    const pid = Number((r.rows[0] as { plan_id?: number } | undefined)?.plan_id ?? 0);
    const base = pendingPlan?.id ?? s.planId;
    if (pid && pid !== base) nextPlan = await planById(pid, conn);
  }
  const addons: SaasSubscriptionAddonDto[] = rows.map((r) => ({
    code: r.code, name: r.name, limitKey: r.limitKey, unitValue: r.unitValue, quantity: r.quantity, nextQuantity: r.nextQuantity, pendingQuantity: r.pendingQuantity,
    pendingFrom: r.pendingQuantity !== null ? s.pendingFrom : null,
  }));
  const inForcePlan = pendingOn && pendingPlan ? pendingPlan : await planById(s.planId, conn);
  const packs = rows.some((r) => r.quantity > 0 || (r.pendingQuantity ?? 0) > 0);
  const hasLearning = entitlements.learning || readPlanEntitlements(inForcePlan?.entitlements).learning;
  let figures = hasLearning || packs ? await storageFiguresOf(conn, s.tenantId, today) : null;
  // without «التعلّم» now (a downgrade to Basic, a grace that ended) the center still sees what its learning files take —
  // nothing is deleted, and an upgrade brings them back (B1 open issue 3): the figures when it HAS learning files
  if (!figures && (await mayHaveLearningFiles(conn, s.tenantId))) {
    const f = await storageFiguresOf(conn, s.tenantId, today);
    figures = f.usedBytes > 0 ? f : null;
  }
  return {
    entitlements,
    learningGraceUntil: off ? (s.learningGraceUntil && s.learningGraceUntil >= today ? s.learningGraceUntil : null) : (s.learningGraceUntil ?? null),
    ...(opts.byPlan === undefined ? {} : { learningByPlan: opts.byPlan }),
    pendingPlan: pendingPlan && s.pendingFrom && !pendingOn ? { code: pendingPlan.code, name: pendingPlan.name, from: s.pendingFrom } : null,
    nextPlan: nextPlan ? { code: nextPlan.code, name: nextPlan.name } : null,
    addons,
    learningStorage: figures,
  };
}

/**
 * learning.byPlan (the platform setting `learning`, read through learning/learning-state.ts learningSetting() — the one
 * source B2's availability reads): the grace and the plan's «التعلّم» edges matter to the owner only while it is on.
 */
export async function learningByPlan(): Promise<boolean> {
  try {
    return (await learningSetting()).byPlan === true;
  } catch {
    return false;
  }
}

/** A plan's included learning storage (plans.limits.learningStorageBytes, else the default) — null without «التعلّم». */
export function includedStorageBytes(plan: Pick<PlanRow, 'limits' | 'entitlements'>): number | null {
  if (!readPlanEntitlements(plan.entitlements).learning) return null;
  const v = resolveLimitValue('learningStorageBytes', null, plan.limits).value;
  return Number.isFinite(v) && v > 0 ? v : (LIMIT_DEFAULTS.learningStorageBytes ?? SAAS_LEARNING_PLAN_STORAGE_BYTES);
}

/** The subscription row by tenant, locked (FOR UPDATE). */
export async function lockSubscriptionOf(tx: PlatformConn, tenantId: number): Promise<SubscriptionRow | null> {
  const [s] = await tx.select().from(saasSubscriptions).where(and(eq(saasSubscriptions.tenantId, tenantId))).for('update');
  return s ?? null;
}
