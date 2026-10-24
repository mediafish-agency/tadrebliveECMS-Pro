/**
 * Phase 10 B2 — a center's entitlements and limits in ONE cached read (core/limits; docs/PHASE10-PLANS-PLAN.md §3.2–§3.3,
 * D2, D3, D7, D13; CONTRACTS «Phase 10 — step 0» Rules 1), on a throw-away platform database at platform 0018 (the Basic,
 * Learning and founding plans with their entitlements, the storage pack):
 *   - limits: without packs Phase 9's answer exactly ({value, source}); each pack in force adds 5 GiB (source `addon`, the
 *     base beside it — a center override does not cancel a pack); the pending paid plan's limits and the packs' pending
 *     quantities from the pending plan's first day; cached until bumpTenantLimits (a pack bought → +5 GiB at the bump);
 *   - entitlements: the plan in force, a pending paid plan from its first day (not the day before), the grace through its
 *     last day (not the day after), none without a subscription;
 *   - THE availability rule (learning-state.ts): byPlan off = the setting alone (no entitlement read, the Phase 9 formula
 *     for every center); on = by entitlement (Basic off, Learning / founding / trial on, the listed exceptions always,
 *     protected video by its own entitlement and only with «التعلّم»), fail closed when the entitlements cannot be read;
 *   - the SQL twin (learningOnSql / videoOnSql / tenantsEntitlements) = the TypeScript rule on every combination of plan,
 *     pending, grace, listing and setting;
 *   - the quota refusal's upsell (contact / upgrade / addon) per subscription.
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  DEFAULT_PLATFORM_SETTINGS, LIMIT_DEFAULTS, SAAS_STORAGE_PACK_BYTES, learningAvailableFor, learningVideoFor, type LearningPlatformSetting,
} from '@ecms/shared';
import {
  bumpTenantLimits, ENTITLEMENT_JOINS, entitlementsOf, learnQuotaUpsell, learningOnSql, readStoredLimits, resolveTenantLimit, resolveTenantLimits,
  storedLimits, tenantEntitlements, tenantsEntitlements, videoOnSql,
} from '../../src/core/limits/limits.js';
import { LimitsService } from '../../src/core/limits/limits.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import type { PlatformConn } from '../../src/db/types.js';
import { availabilityOf, availabilityWith, learningAvailability, needsEntitlements } from '../../src/learning/learning-state.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';

const up = await createTestPlatformDb();
afterAll(async () => {
  if (up) await dropTestPlatformDb();
}, 60_000);

const GiB = 1024 ** 3;
const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];
const one = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> => (await q<T>(query))[0]!;

let plans: Record<'standard' | 'learning' | 'founding', number>;
let pack = 0;
let seq = 0;

/** A center (platform row only) with an optional subscription. */
async function center(o: {
  plan?: keyof typeof plans | null; state?: string; mode?: 'free' | 'invoice'; pending?: { plan: keyof typeof plans; from: string } | null;
  grace?: string | null; packs?: number; pendingPacks?: number | null; limits?: Record<string, unknown>; status?: string; periodEnd?: string | null;
} = {}): Promise<number> {
  seq++;
  const { id } = await one<{ id: number }>(sql`insert into tenants (slug, name_ar, status, db_name, limits)
    values (${`ent${seq}`}, ${`مركز ${seq}`}, ${o.status ?? 'active'}, ${`ecms_t_ent${seq}`}, ${JSON.stringify(o.limits ?? {})}::jsonb) returning id`);
  if (o.plan === null || o.plan === undefined) return Number(id);
  const sub = await one<{ id: number }>(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state, learning_grace_until, pending_plan_id, pending_from,
      current_period_start, current_period_end)
    values (${id}, ${plans[o.plan]}, ${o.mode ?? (o.plan === 'founding' ? 'free' : 'invoice')}, ${o.state ?? 'active'}, ${o.grace ?? null}::date,
      ${o.pending ? plans[o.pending.plan] : null}, ${o.pending?.from ?? null}::date,
      ${o.periodEnd ? '2026-01-01' : null}::date, ${o.periodEnd ?? null}::date) returning id`);
  if (o.packs !== undefined || o.pendingPacks !== undefined) {
    await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity, pending_quantity)
      values (${sub.id}, ${id}, ${pack}, ${o.packs ?? 0}, ${o.pendingPacks ?? null})`);
  }
  bumpTenantLimits(Number(id));
  return Number(id);
}

const setting = (o: Partial<LearningPlatformSetting> & { video?: LearningPlatformSetting['video'] } = {}): LearningPlatformSetting => ({
  ...(DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting), allCenters: true, tenantIds: [], byPlan: false, video: { allCenters: true, tenantIds: [] }, ...o,
});

beforeAll(async () => {
  if (!up) return;
  const rows = await q<{ id: number; code: string }>(sql`select id, code from plans where code in ('standard', 'learning', 'founding')`);
  plans = Object.fromEntries(rows.map((r) => [r.code, Number(r.id)])) as typeof plans;
  pack = Number((await one<{ id: number }>(sql`select id from addons where code = 'learning_storage_5gb'`)).id);
});

beforeEach(async () => {
  if (!up) return;
  await putSetting('learning', setting(), platformDb());
});

describe.skipIf(!up)('the limits with packs, the pending plan and the cache', () => {
  it('no pack: Phase 9\'s answer exactly; each pack in force + 5 GiB with source `addon` and the base beside it', async () => {
    const basic = await center({ plan: 'standard' });
    expect(await resolveTenantLimit(basic, 'learningStorageBytes')).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' });
    const lrn = await center({ plan: 'learning' });
    expect(await resolveTenantLimit(lrn, 'learningStorageBytes')).toEqual({ value: 5 * GiB, source: 'plan' });
    const zero = await center({ plan: 'learning', packs: 0 });
    expect(await resolveTenantLimit(zero, 'learningStorageBytes')).toEqual({ value: 5 * GiB, source: 'plan' });
    const two = await center({ plan: 'learning', packs: 2 });
    expect(await resolveTenantLimit(two, 'learningStorageBytes')).toEqual({ value: 15 * GiB, source: 'addon', base: { value: 5 * GiB, source: 'plan' }, addon: 2 * SAAS_STORAGE_PACK_BYTES });
    // the other keys are untouched by the storage pack
    const all = await resolveTenantLimits(two);
    expect(all.learningBandwidthBytes).toEqual({ value: LIMIT_DEFAULTS.learningBandwidthBytes, source: 'default' });
    // a center override is the base; the packs still add (D7)
    const own = await center({ plan: 'learning', packs: 1, limits: { learningStorageBytes: 8 * GiB } });
    expect(await resolveTenantLimit(own, 'learningStorageBytes')).toEqual({ value: 13 * GiB, source: 'addon', base: { value: 8 * GiB, source: 'center' }, addon: 5 * GiB });
  });

  it('a pending paid plan and its packs apply from their first day — not the day before', async () => {
    const t = await center({ plan: 'standard', pending: { plan: 'learning', from: '2026-11-01' }, packs: 0, pendingPacks: 3 });
    const stored = await readStoredLimits(t);
    expect(entitlementsOf(stored, '2026-10-31')).toMatchObject({ learning: false, video: false, source: { learning: 'none', video: 'none' } });
    expect(entitlementsOf(stored, '2026-11-01')).toMatchObject({ learning: true, video: true, source: { learning: 'pending', video: 'pending' } });
    const { resolveStoredLimit } = await import('../../src/core/limits/limits.js');
    expect(resolveStoredLimit(stored, 'learningStorageBytes', stored.tenant, '2026-10-31')).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' });
    expect(resolveStoredLimit(stored, 'learningStorageBytes', stored.tenant, '2026-11-01')).toEqual({ value: 20 * GiB, source: 'addon', base: { value: 5 * GiB, source: 'plan' }, addon: 15 * GiB });
    // a pending day in the past (the tick has not run yet): in force today, no gap
    const late = await center({ plan: 'standard', pending: { plan: 'learning', from: '2020-01-01' } });
    expect(await tenantEntitlements(late)).toMatchObject({ learning: true, video: true, source: { learning: 'pending' } });
    expect(await resolveTenantLimit(late, 'learningStorageBytes')).toEqual({ value: 5 * GiB, source: 'plan' });
  });

  it('cached per center until bumpTenantLimits: a pack bought is +5 GiB at the bump (LimitsService.bump too)', async () => {
    const t = await center({ plan: 'learning', packs: 1 });
    expect((await resolveTenantLimit(t, 'learningStorageBytes')).value).toBe(10 * GiB);
    await platformDb().execute(sql`update subscription_addons set quantity = 2 where tenant_id = ${t}`);
    expect((await resolveTenantLimit(t, 'learningStorageBytes')).value).toBe(10 * GiB);
    bumpTenantLimits(t);
    expect((await resolveTenantLimit(t, 'learningStorageBytes')).value).toBe(15 * GiB);
    // the entitlements come from the same cached read: a plan change is seen at the bump
    expect((await tenantEntitlements(t)).learning).toBe(true);
    await platformDb().execute(sql`update subscriptions set plan_id = ${plans.standard} where tenant_id = ${t}`);
    expect((await tenantEntitlements(t)).learning).toBe(true);
    const invalidated: number[] = [];
    new LimitsService({ invalidateTenant: (id: number) => invalidated.push(id) } as never).bump(t);
    expect(invalidated).toEqual([t]);
    expect((await tenantEntitlements(t)).learning).toBe(false);
    expect(await storedLimits(t)).toEqual(await readStoredLimits(t));
  });
});

describe.skipIf(!up)('the entitlements: plan, pending, grace', () => {
  it('Basic none, Learning and founding both, no subscription none; the grace through its last day, not the day after', async () => {
    expect(await tenantEntitlements(await center({ plan: 'standard' }))).toEqual({ learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null });
    expect(await tenantEntitlements(await center({ plan: 'learning', state: 'trialing' }))).toEqual({ learning: true, video: true, source: { learning: 'plan', video: 'plan' }, graceUntil: null });
    expect((await tenantEntitlements(await center({ plan: 'founding' }))).learning).toBe(true);
    expect((await tenantEntitlements(await center({ plan: null }))).learning).toBe(false);
    const g = await center({ plan: 'standard', grace: '2026-11-30' });
    expect(await tenantEntitlements(g, { today: '2026-11-30' })).toEqual({ learning: true, video: true, source: { learning: 'grace', video: 'grace' }, graceUntil: '2026-11-30' });
    expect(await tenantEntitlements(g, { today: '2026-12-01' })).toEqual({ learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null });
  });

  it('second review P1: the plan and its packs apply only in standing — a lapsed never-paid trial is Basic-equivalent (no «التعلّم» by plan, no pack); the grace and founding keep working', async () => {
    const none = { learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null };
    const lapsed = await center({ plan: 'learning', state: 'past_due', packs: 3 });
    expect(await tenantEntitlements(lapsed)).toEqual(none);
    expect(await resolveTenantLimit(lapsed, 'learningStorageBytes')).toEqual({ value: 5 * GiB, source: 'plan' }); // the plan's base, no pack
    for (const state of ['read_only', 'locked', 'cancelled', 'ended']) expect(await tenantEntitlements(await center({ plan: 'learning', state, packs: 1 }))).toEqual(none);
    // after a paid period: the payment grace and the read-only days keep the plan and its packs
    const paid = await center({ plan: 'learning', state: 'past_due', periodEnd: '2026-01-31', packs: 3 });
    expect((await tenantEntitlements(paid)).learning).toBe(true);
    expect((await resolveTenantLimit(paid, 'learningStorageBytes')).value).toBe(20 * GiB);
    expect((await tenantEntitlements(await center({ plan: 'learning', state: 'read_only', periodEnd: '2026-01-31' }))).learning).toBe(true);
    expect((await tenantEntitlements(await center({ plan: 'learning', state: 'locked', periodEnd: '2026-01-31' }))).learning).toBe(false);
    // re-review #4: cancelled at its period's end (a paid period): the plan and its packs through the export window
    const cancelled = await center({ plan: 'learning', state: 'cancelled', periodEnd: '2026-01-31', packs: 1 });
    expect((await tenantEntitlements(cancelled)).learning).toBe(true);
    expect((await resolveTenantLimit(cancelled, 'learningStorageBytes')).value).toBe(10 * GiB);
    // the trial itself, founding, and a grace whatever the state
    expect((await tenantEntitlements(await center({ plan: 'learning', state: 'trialing', packs: 1 }))).learning).toBe(true);
    expect((await tenantEntitlements(await center({ plan: 'founding' }))).learning).toBe(true);
    expect(await tenantEntitlements(await center({ plan: 'learning', state: 'past_due', grace: '2099-01-01' }))).toMatchObject({ learning: true, source: { learning: 'grace' } });
    // the console's and the reminders' view (commerce/subscriptions/plan-state.ts entitlementsOf) reads the same rule
    const { entitlementsOf: commerceEntitlementsOf } = await import('../../src/commerce/subscriptions/plan-state.js');
    const [row] = await q<{ plan_id: number }>(sql`select plan_id from subscriptions where tenant_id = ${lapsed}`);
    const sub = { planId: Number(row!.plan_id), pendingPlanId: null, pendingFrom: null, learningGraceUntil: null, billingMode: 'invoice' as const, currentPeriodEnd: null };
    expect((await commerceEntitlementsOf(platformDb(), { ...sub, state: 'past_due' })).learning).toBe(false);
    expect((await commerceEntitlementsOf(platformDb(), { ...sub, state: 'trialing' })).learning).toBe(true);
    expect((await commerceEntitlementsOf(platformDb(), { ...sub, state: 'past_due', currentPeriodEnd: '2026-01-31' })).learning).toBe(true);
  });
});

describe.skipIf(!up)('THE availability rule (learning-state.ts)', () => {
  it('byPlan off: the setting alone for every center — no entitlement is needed (Phase 9 byte for byte)', async () => {
    const ids = [await center({ plan: 'standard' }), await center({ plan: 'learning' }), await center({ plan: null })];
    for (const s of [setting(), setting({ allCenters: false, tenantIds: [ids[0]!] }), setting({ video: { allCenters: false, tenantIds: [ids[1]!] } }), setting({ allCenters: false })]) {
      await putSetting('learning', s, platformDb());
      for (const id of ids) {
        expect(needsEntitlements(s, id)).toBe(false);
        expect(await learningAvailability(id)).toEqual({ available: learningAvailableFor(s, id), video: learningVideoFor(s, id) });
      }
    }
  });

  it('byPlan on: Basic off, Learning / founding / trial / grace / pending-from-today on; listed always; video by its own entitlement', async () => {
    const basic = await center({ plan: 'standard' });
    const lrn = await center({ plan: 'learning' });
    const trial = await center({ plan: 'learning', state: 'trialing' });
    const founding = await center({ plan: 'founding' });
    const grace = await center({ plan: 'standard', grace: '2099-12-31' });
    const ended = await center({ plan: 'standard', grace: '2020-01-31' });
    const pending = await center({ plan: 'standard', pending: { plan: 'learning', from: '2020-06-01' } });
    const later = await center({ plan: 'standard', pending: { plan: 'learning', from: '2099-06-01' } });
    const listed = await center({ plan: 'standard' });
    const none = await center({ plan: null });
    // a plan with «التعلّم» but no protected video
    const noVideoPlan = await one<{ id: number }>(sql`insert into plans (code, name, entitlements) values ('lrnonly', '{"ar":"تعلّم فقط","en":"Learning only"}'::jsonb, '{"learning": true}'::jsonb) returning id`);
    const lrnOnly = await center({ plan: 'standard' });
    await platformDb().execute(sql`update subscriptions set plan_id = ${noVideoPlan.id} where tenant_id = ${lrnOnly}`);
    bumpTenantLimits(lrnOnly);
    await putSetting('learning', setting({ byPlan: true, tenantIds: [listed] }), platformDb());
    const on = { available: true, video: true };
    const off = { available: false, video: false };
    expect(await learningAvailability(basic)).toEqual(off);
    expect(await learningAvailability(ended)).toEqual(off);
    expect(await learningAvailability(later)).toEqual(off);
    expect(await learningAvailability(none)).toEqual(off);
    for (const id of [lrn, trial, founding, grace, pending]) expect(await learningAvailability(id)).toEqual(on);
    expect(await learningAvailability(listed)).toEqual({ available: true, video: false }); // listed for «التعلّم», its plan has no video
    expect(await learningAvailability(lrnOnly)).toEqual({ available: true, video: false });
    // video listed: on whatever the plan, but only with «التعلّم»
    await putSetting('learning', setting({ byPlan: true, tenantIds: [listed], video: { allCenters: false, tenantIds: [listed, basic, lrn] } }), platformDb());
    expect(await learningAvailability(listed)).toEqual(on);
    expect(await learningAvailability(basic)).toEqual(off);
    expect(await learningAvailability(lrn)).toEqual(on);
    expect(await learningAvailability(trial)).toEqual({ available: true, video: false });
    // the kill switch: nothing offered, nothing on — with or without plans
    await putSetting('learning', setting({ byPlan: true, allCenters: false, video: { allCenters: false, tenantIds: [] } }), platformDb());
    for (const id of [lrn, founding, listed]) expect(await learningAvailability(id)).toEqual(off);
  });

  it('fail closed: entitlements that cannot be read are none (a listed center keeps it); strict throws', async () => {
    const lrn = await center({ plan: 'learning' });
    const listed = await center({ plan: 'standard' });
    const s = setting({ byPlan: true, tenantIds: [listed], video: { allCenters: false, tenantIds: [listed] } });
    const broken = { execute: async () => { throw new Error('platform down'); } } as unknown as PlatformConn;
    expect(await availabilityOf(s, lrn, { conn: broken, fresh: true })).toEqual({ available: false, video: false });
    expect(await availabilityOf(s, listed, { conn: broken, fresh: true })).toEqual({ available: true, video: true });
    await expect(availabilityOf(s, lrn, { conn: broken, fresh: true, strict: true })).rejects.toThrow('platform down');
    // no entitlements given at all: the shared helpers are fail closed too
    expect(availabilityWith(s, lrn, undefined)).toEqual({ available: false, video: false });
  });
});

describe.skipIf(!up)('the SQL twin = the TypeScript rule', () => {
  it('every center × every setting: learningOnSql / videoOnSql / tenantsEntitlements agree with centerEntitlements + learningAvailableFor / learningVideoFor', async () => {
    const ids = [
      await center({ plan: 'standard' }), await center({ plan: 'learning' }), await center({ plan: 'founding' }), await center({ plan: null }),
      await center({ plan: 'standard', grace: '2099-01-01' }), await center({ plan: 'standard', grace: '2020-01-01' }),
      await center({ plan: 'standard', pending: { plan: 'learning', from: '2020-01-01' } }), await center({ plan: 'standard', pending: { plan: 'learning', from: '2099-01-01' } }),
      await center({ plan: 'learning', pending: { plan: 'standard', from: '2020-01-01' } }), await center({ plan: 'learning', pending: { plan: 'standard', from: '2099-01-01' } }),
      // second review P1: the standing — a lapsed never-paid trial, the payment grace after a paid period, read_only with and
      // without one, locked / cancelled / ended, founding, a lapsed center with packs and a grace, a pending plan out of standing
      await center({ plan: 'learning', state: 'past_due', packs: 3 }), await center({ plan: 'learning', state: 'past_due', periodEnd: '2026-01-31', packs: 2 }),
      await center({ plan: 'learning', state: 'read_only' }), await center({ plan: 'learning', state: 'read_only', periodEnd: '2026-01-31' }),
      await center({ plan: 'learning', state: 'locked', periodEnd: '2026-01-31' }), await center({ plan: 'learning', state: 'cancelled', periodEnd: '2026-01-31' }),
      await center({ plan: 'learning', state: 'ended' }), await center({ plan: 'learning', state: 'trialing' }), await center({ plan: 'founding', state: 'active' }),
      await center({ plan: 'learning', state: 'past_due', grace: '2099-01-01', packs: 1 }),
      await center({ plan: 'standard', state: 'locked', pending: { plan: 'learning', from: '2020-01-01' } }),
    ];
    const [a, b, c] = ids as [number, number, number];
    const settings: LearningPlatformSetting[] = [];
    for (const byPlan of [false, true]) for (const allCenters of [false, true]) for (const tenantIds of [[], [a, c]]) {
      for (const video of [{ allCenters: false, tenantIds: [] }, { allCenters: false, tenantIds: [a, b] }, { allCenters: true, tenantIds: [] }, { allCenters: true, tenantIds: [c] }]) {
        settings.push(setting({ byPlan, allCenters, tenantIds, video }));
      }
    }
    const today = (await one<{ d: string }>(sql`select (now() at time zone 'Africa/Cairo')::date::text as d`)).d;
    const ents = await tenantsEntitlements(ids, platformDb(), today);
    for (const id of ids) {
      const ts = entitlementsOf(await readStoredLimits(id), today);
      expect(ents.get(id) ?? { learning: false, video: false }).toEqual({ learning: ts.learning, video: ts.video });
    }
    for (const s of settings) {
      const rows = await q<{ id: number; l: boolean; v: boolean }>(sql`select t.id, ${learningOnSql(s, today)} as l, ${videoOnSql(s, today)} as v
        from tenants t ${ENTITLEMENT_JOINS} where t.id = any(${`{${ids.join(',')}}`}::int[]) order by t.id`);
      for (const r of rows) {
        const ent = s.byPlan ? entitlementsOf(await readStoredLimits(Number(r.id)), today) : undefined;
        expect({ s, id: r.id, l: r.l, v: r.v }).toEqual({ s, id: r.id, l: learningAvailableFor(s, Number(r.id), ent), v: learningVideoFor(s, Number(r.id), ent) });
      }
    }
  });
});

describe.skipIf(!up)('the quota refusal\'s upsell', () => {
  it('contact (none, founding, packs at their max), upgrade (trial, Basic), addon (the Learning plan; a pending Learning plan from its day)', async () => {
    const up_ = async (id: number, today?: string) => learnQuotaUpsell(await readStoredLimits(id), today);
    expect(await up_(await center({ plan: null }))).toBe('contact');
    expect(await up_(await center({ plan: 'founding' }))).toBe('contact');
    expect(await up_(await center({ plan: 'learning', state: 'trialing' }))).toBe('upgrade');
    expect(await up_(await center({ plan: 'standard' }))).toBe('upgrade');
    expect(await up_(await center({ plan: 'standard', grace: '2099-01-01' }))).toBe('upgrade');
    expect(await up_(await center({ plan: 'learning' }))).toBe('addon');
    expect(await up_(await center({ plan: 'learning', packs: 19 }))).toBe('addon');
    expect(await up_(await center({ plan: 'learning', packs: 20 }))).toBe('contact');
    const p = await center({ plan: 'standard', pending: { plan: 'learning', from: '2026-11-01' } });
    expect(await up_(p, '2026-10-31')).toBe('upgrade');
    expect(await up_(p, '2026-11-01')).toBe('addon');
    // out of standing (a lapsed never-paid trial, a locked center): its packs do not apply — the checkout again
    expect(await up_(await center({ plan: 'learning', state: 'past_due', packs: 1 }))).toBe('upgrade');
    expect(await up_(await center({ plan: 'learning', state: 'locked', periodEnd: '2026-01-31' }))).toBe('upgrade');
    expect(await up_(await center({ plan: 'learning', state: 'past_due', periodEnd: '2026-01-31' }))).toBe('addon');
  });
});
