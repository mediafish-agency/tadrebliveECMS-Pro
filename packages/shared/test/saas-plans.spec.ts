/**
 * Phase 10, the step-0 shared contract (saas-plans.ts; docs/CONTRACTS.md «Phase 10 — step 0»): plan entitlements and the
 * grace, the availability helpers with `byPlan` (Phase 9's rule kept byte for byte without it), the limits with the
 * add-ons' part, order lines (piastre-exact), the proration of a mid-period change, the learning storage accounting
 * and the video reservation bound, the product codes, the error table, and the narrow lists left for the groups to widen.
 */
import { describe, expect, it } from 'vitest';
import {
  LEARN_QUOTA_UPSELLS, NO_PLAN_ENTITLEMENTS, PLAN_ENTITLEMENT_KEYS, PLAN_ENTITLEMENT_LABELS, SAAS_ADDON_CODE_RE, SAAS_ADDON_LIMITS, SAAS_BASIC_PLAN,
  LRN_FAILED_SOURCE_KEEP_DAYS, LRN_SOURCE_MAX_KBPS, LRN_SOURCE_UNCOUNTED_DAYS, SAAS_CHANGE_BLOCKS, SAAS_LEARNING_PLAN, SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_PLAN_ENTITLEMENTS_0018, SAAS_PLAN_ERRORS, SAAS_PRODUCT_CODES,
  SAAS_PROTECTED_PLAN_CODES, SAAS_PRORATION_REFUSALS, SAAS_RENEWAL_BLOCKS, SAAS_STORAGE_ADDON, SAAS_STORAGE_PACK_BYTES, SAAS_SUBSCRIPTION_OVERRIDES_P10,
  SAAS_STANDING_PAID_STATES, SAAS_STANDING_STATES, SAAS_TRIAL_PLAN, addonLimitValues, centerEntitlements, saasPlanInStanding, checkPlanEntitlements, fromPiastres, lrnCountedBytes, lrnVideoEstimateBytes, lrnVideoFit, LRN_LADDER_MEASURED_KBPS, LRN_VIDEO_ESTIMATE_SAFETY,
  LRN_SOURCE_DELETE_OVERDUE_DAYS, LRN_SOURCE_SCHEDULED_WINDOW_DAYS, LRN_SOURCE_WAIT_FREE_DAYS, lrnVideoDurationFloorSec, lrnVideoReserveBytes, lrnVideoReserveSlackBytes, readPlanEntitlements,
  saasDaysInclusive, saasLegacyPlanLine, saasLineAmount, saasLineDescription, saasLinesTotal, saasProrate, saasRenewalAddonQuantities,
  saasStoragePackName, toPiastres, type SaasChangeTarget, type SaasPaidSegment,
} from '../src/saas-plans.js';
import { LIMIT_DEFAULTS, resolveAllLimits, resolveLimitValue } from '../src/limits.js';
import { learningAvailableFor, learningVideoFor, type LearningPlatformSetting } from '../src/learning/availability.js';
import { LRN_LADDER } from '../src/learning/playback.js';
import { DEFAULT_PLATFORM_SETTINGS, parsePlatformSetting } from '../src/platform-settings.js';
import { SAAS_FOUNDING_PLAN, SAAS_STANDARD_PLAN } from '../src/commerce.js';
import { SAAS_INVOICE_KINDS, SAAS_INVOICE_KINDS_P10, SAAS_ODOO_PRODUCT_CODE_RE, SAAS_READINESS_KEYS, SAAS_READINESS_KEYS_P10, saasDefaultOdooProductCode } from '../src/saas-billing.js';
import { SAAS_ORDER_CANCEL_REASONS, SAAS_ORDER_CANCEL_REASONS_P10, SAAS_ORDER_KINDS_P10 } from '../src/saas-orders.js';
import { SUBSCRIPTION_OVERRIDES } from '../src/commerce.js';
import { PLATFORM_MODELS, saasAddonModel, saasAddonPriceModel } from '../src/registry/index.js';
import { API } from '../src/routes.js';

const GiB = 1024 ** 3;

describe('plans and entitlements', () => {
  it('names the plans: Basic = the protected `standard`, the trial is the Learning plan', () => {
    expect(SAAS_BASIC_PLAN).toBe(SAAS_STANDARD_PLAN);
    expect(SAAS_LEARNING_PLAN).toBe('learning');
    expect(SAAS_TRIAL_PLAN).toBe(SAAS_LEARNING_PLAN);
    expect([...SAAS_PROTECTED_PLAN_CODES].sort()).toEqual([SAAS_FOUNDING_PLAN, 'learning', 'standard'].sort());
    expect(SAAS_PLAN_ENTITLEMENTS_0018).toEqual({ standard: { learning: false, video: false }, learning: { learning: true, video: true }, founding: { learning: true, video: true } });
    for (const k of PLAN_ENTITLEMENT_KEYS) expect(PLAN_ENTITLEMENT_LABELS[k].ar && PLAN_ENTITLEMENT_LABELS[k].en).toBeTruthy();
  });

  it('reads any stored jsonb safely: booleans of the known keys, video only with learning', () => {
    expect(readPlanEntitlements(null)).toEqual(NO_PLAN_ENTITLEMENTS);
    expect(readPlanEntitlements([])).toEqual(NO_PLAN_ENTITLEMENTS);
    expect(readPlanEntitlements({ learning: 'yes', video: 1 })).toEqual(NO_PLAN_ENTITLEMENTS);
    expect(readPlanEntitlements({ video: true })).toEqual({ learning: false, video: false });
    expect(readPlanEntitlements({ learning: true, other: true })).toEqual({ learning: true, video: false });
    expect(readPlanEntitlements({ learning: true, video: true })).toEqual({ learning: true, video: true });
  });

  it('checks a write: whitelisted boolean keys only, no video without learning', () => {
    expect(checkPlanEntitlements({ learning: true, video: true })).toEqual({ ok: true, value: { learning: true, video: true } });
    expect(checkPlanEntitlements({})).toEqual({ ok: true, value: { learning: false, video: false } });
    expect(checkPlanEntitlements({ learning: true, storage: true })).toEqual({ ok: false, code: 'unknown_key' });
    expect(checkPlanEntitlements({ learning: 1 })).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanEntitlements([])).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanEntitlements({ video: true })).toEqual({ ok: false, code: 'video_needs_learning' });
  });
});

describe('a center\'s entitlements: the plan in force, a pending paid plan, the grace', () => {
  const basic = SAAS_PLAN_ENTITLEMENTS_0018.standard;
  const learning = SAAS_PLAN_ENTITLEMENTS_0018.learning;
  const standing = { state: 'active', billingMode: 'invoice', paidPeriod: true };

  it('the plan in force decides; nothing without a subscription', () => {
    expect(centerEntitlements({ plan: basic, standing, today: '2026-11-01' })).toMatchObject({ learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null });
    expect(centerEntitlements({ plan: learning, standing, today: '2026-11-01' })).toMatchObject({ learning: true, video: true, source: { learning: 'plan', video: 'plan' } });
    expect(centerEntitlements({ plan: null, standing: null, today: '2026-11-01' })).toMatchObject({ learning: false, video: false });
  });

  it('a pending paid plan applies from its first day (no gap before the tick), not before', () => {
    const downgrade = { plan: learning, standing, pending: { from: '2026-12-01', entitlements: basic } };
    expect(centerEntitlements({ ...downgrade, today: '2026-11-30' })).toMatchObject({ learning: true, source: { learning: 'plan' } });
    expect(centerEntitlements({ ...downgrade, today: '2026-12-01' })).toMatchObject({ learning: false, source: { learning: 'none' } });
    const upgrade = { plan: basic, standing, pending: { from: '2026-12-01', entitlements: learning } };
    expect(centerEntitlements({ ...upgrade, today: '2026-12-01' })).toMatchObject({ learning: true, video: true, source: { learning: 'pending' } });
  });

  it('the grace keeps the Learning plan\'s entitlements through its last day (inclusive), then not', () => {
    const g = { plan: basic, standing, learningGraceUntil: '2026-11-15' };
    expect(centerEntitlements({ ...g, today: '2026-11-15' })).toEqual({ learning: true, video: true, source: { learning: 'grace', video: 'grace' }, graceUntil: '2026-11-15' });
    expect(centerEntitlements({ ...g, today: '2026-11-16' })).toEqual({ learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null });
    // on the Learning plan the grace adds nothing (the plan is the source)
    expect(centerEntitlements({ plan: learning, standing, learningGraceUntil: '2026-11-15', today: '2026-11-01' }).source.learning).toBe('plan');
  });

  it('second review P1: the plan (and a pending plan) apply only in standing — trialing / active, past_due / read_only after a paid period, founding always; the grace whatever the state', () => {
    const at = (state: string, paidPeriod: boolean, billingMode = 'invoice') => ({ state, billingMode, paidPeriod });
    // re-review #4: a center that cancelled at its period's end keeps its plan through the export window (a paid period)
    const ok = [at('trialing', false), at('active', false), at('active', true), at('past_due', true), at('read_only', true), at('cancelled', true), at('active', false, 'free')];
    const lapsed = [at('past_due', false), at('read_only', false), at('cancelled', false), at('locked', true), at('locked', false), at('ended', true), at('ended', false)];
    for (const st of ok) {
      expect(saasPlanInStanding(st), JSON.stringify(st)).toBe(true);
      expect(centerEntitlements({ plan: learning, standing: st, today: '2026-11-01' })).toMatchObject({ learning: true, video: true, source: { learning: 'plan' } });
    }
    for (const st of lapsed) {
      expect(saasPlanInStanding(st), JSON.stringify(st)).toBe(false);
      // a lapsed never-paid trial on the Learning plan: Basic-equivalent
      expect(centerEntitlements({ plan: learning, standing: st, today: '2026-11-01' })).toEqual({ learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null });
      expect(centerEntitlements({ plan: basic, standing: st, pending: { from: '2026-10-01', entitlements: learning }, today: '2026-11-01' }).learning).toBe(false);
      // the grace is not the plan's: it keeps working
      expect(centerEntitlements({ plan: learning, standing: st, learningGraceUntil: '2026-11-15', today: '2026-11-01' })).toMatchObject({ learning: true, source: { learning: 'grace' } });
    }
    expect(saasPlanInStanding(null)).toBe(false);
    // the packs: none out of standing
    const pack = { limitKey: 'learningStorageBytes', unitValue: SAAS_STORAGE_PACK_BYTES, quantity: 3 };
    expect(addonLimitValues([pack], false, true)).toEqual({ learningStorageBytes: 15 * GiB });
    expect(addonLimitValues([pack], false, false)).toEqual({});
    expect([...SAAS_STANDING_STATES, ...SAAS_STANDING_PAID_STATES].sort()).toEqual(['active', 'cancelled', 'past_due', 'read_only', 'trialing']);
  });
});

describe('availability: byPlan off = Phase 9 byte for byte; on = the plans, the list as exceptions, fail closed', () => {
  const base = DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting;
  const on = { learning: true, video: true };
  const lrnOnly = { learning: true, video: false };
  const off = { learning: false, video: false };

  it('the setting parses with byPlan false when a stored row lacks it (production\'s row)', () => {
    expect(parsePlatformSetting('learning', { allCenters: true, tenantIds: [] })).toMatchObject({ allCenters: true, byPlan: false });
    expect(parsePlatformSetting('learning', { allCenters: true, tenantIds: [], byPlan: true })).toMatchObject({ byPlan: true });
  });

  it('without byPlan the entitlements are ignored: the Phase 9 formula over every combination', () => {
    for (const allCenters of [false, true]) for (const vAll of [false, true]) for (const ent of [undefined, null, on, off]) {
      const s = { ...base, allCenters, tenantIds: [1, 2], video: { allCenters: vAll, tenantIds: [2, 3] } };
      for (const id of [1, 2, 3, 4]) {
        const phase9 = allCenters || [1, 2].includes(id);
        expect(learningAvailableFor(s, id, ent)).toBe(phase9);
        expect(learningVideoFor(s, id, ent)).toBe(phase9 && (vAll || [2, 3].includes(id)));
      }
    }
  });

  it('with byPlan: allCenters follows the plan; a listed center is an exception; no entitlements → false', () => {
    const s = { ...base, allCenters: true, byPlan: true, tenantIds: [7], video: { allCenters: true, tenantIds: [8] } };
    expect(learningAvailableFor(s, 1, on)).toBe(true);
    expect(learningAvailableFor(s, 1, off)).toBe(false);
    expect(learningAvailableFor(s, 1)).toBe(false);
    expect(learningAvailableFor(s, 7, off)).toBe(true);
    expect(learningVideoFor(s, 1, on)).toBe(true);
    expect(learningVideoFor(s, 1, lrnOnly)).toBe(false);
    expect(learningVideoFor(s, 7, off)).toBe(false);
    expect(learningVideoFor({ ...s, tenantIds: [7, 8] }, 8, off)).toBe(true);
    // the global switch: allCenters off and an empty list closes it for every plan
    expect(learningAvailableFor({ ...s, allCenters: false, tenantIds: [] }, 1, on)).toBe(false);
  });
});

describe('limits: the add-ons add to the base', () => {
  const pack = { limitKey: 'learningStorageBytes', unitValue: SAAS_STORAGE_PACK_BYTES };

  it('sums quantity × unit per key; pending quantities once their day has come', () => {
    expect(addonLimitValues([{ ...pack, quantity: 2 }])).toEqual({ learningStorageBytes: 10 * GiB });
    expect(addonLimitValues([{ ...pack, quantity: 0 }])).toEqual({});
    expect(addonLimitValues([{ ...pack, quantity: 2, pendingQuantity: 0 }], true)).toEqual({});
    expect(addonLimitValues([{ ...pack, quantity: 1, pendingQuantity: 3 }], true)).toEqual({ learningStorageBytes: 15 * GiB });
    expect(saasRenewalAddonQuantities([{ code: 'a', quantity: 2, nextQuantity: 0, pendingQuantity: null }, { code: 'b', quantity: 1, nextQuantity: null, pendingQuantity: 3 }])).toEqual({ a: 0, b: 3 });
  });

  it('source `addon` with the base beside it; without add-ons exactly Phase 9\'s answer', () => {
    const plan = { learningStorageBytes: SAAS_LEARNING_PLAN_STORAGE_BYTES };
    expect(resolveLimitValue('learningStorageBytes', {}, plan)).toEqual({ value: 5 * GiB, source: 'plan' });
    expect(resolveLimitValue('learningStorageBytes', {}, plan, {})).toEqual({ value: 5 * GiB, source: 'plan' });
    expect(resolveLimitValue('learningStorageBytes', {}, plan, { learningStorageBytes: 10 * GiB })).toEqual({
      value: 15 * GiB, source: 'addon', base: { value: 5 * GiB, source: 'plan' }, addon: 10 * GiB,
    });
    // a center override is the base: the packs still add (what the center paid for)
    expect(resolveLimitValue('learningStorageBytes', { learningStorageBytes: 20 * GiB }, plan, { learningStorageBytes: 5 * GiB })).toMatchObject({ value: 25 * GiB, source: 'addon', base: { source: 'center' } });
    const all = resolveAllLimits({}, plan, { learningStorageBytes: 5 * GiB });
    expect(all.learningStorageBytes.value).toBe(10 * GiB);
    expect(all.siteMediaBytes).toEqual({ value: LIMIT_DEFAULTS.siteMediaBytes, source: 'default' });
  });
});

describe('lines (piastre-exact)', () => {
  it('amounts and totals never drift', () => {
    expect(toPiastres(0.1 + 0.2)).toBe(30);
    expect(saasLineAmount(150, 3)).toBe(450);
    expect(saasLineAmount(33.33, 3)).toBe(99.99);
    expect(saasLineAmount(60.01, 7)).toBe(420.07);
    expect(saasLinesTotal([{ amountGross: 1640 }, { amountGross: 300 }, { amountGross: 0.01 }])).toBe(1940.01);
    expect(fromPiastres(toPiastres(1140))).toBe(1140);
  });

  it('counts days inclusively', () => {
    expect(saasDaysInclusive('2026-11-01', '2026-11-30')).toBe(30);
    expect(saasDaysInclusive('2026-11-30', '2026-11-30')).toBe(1);
    expect(saasDaysInclusive('2028-02-01', '2028-02-29')).toBe(29);
    expect(saasDaysInclusive('2026-03-29', '2026-03-30')).toBe(2); // across Egypt's summer-time switch: calendar days
  });

  it('describes a line in Egyptian MSA and English (Western digits, ISO dates)', () => {
    const name = { ar: 'باقة التعلّم', en: 'Learning plan' };
    expect(saasLineDescription({ kind: 'plan', name, period: 'month', quantity: 1, prorated: false, periodStart: '2026-11-01', periodEnd: '2026-11-30', days: null }))
      .toEqual({ ar: 'باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30', en: 'Learning plan — monthly subscription, 2026-11-01 to 2026-11-30' });
    expect(saasLineDescription({ kind: 'plan', name, period: 'month', quantity: 1, prorated: true, periodStart: '2026-11-19', periodEnd: '2026-11-30', days: 12 }))
      .toEqual({ ar: 'ترقية إلى باقة التعلّم — 12 يومًا من 2026-11-19 إلى 2026-11-30', en: 'Upgrade to the Learning plan — 12 days, 2026-11-19 to 2026-11-30' });
    const pack = saasStoragePackName(SAAS_STORAGE_PACK_BYTES);
    expect(pack).toEqual({ ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' });
    expect(saasLineDescription({ kind: 'addon', name: pack, period: 'year', quantity: 2, prorated: false, periodStart: '2026-11-01', periodEnd: '2027-10-31', days: null }).ar)
      .toBe('مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك سنوي من 2026-11-01 إلى 2027-10-31');
    for (const [days, ar] of [[1, 'يوم واحد'], [2, 'يومان'], [3, '3 أيام'], [10, '10 أيام'], [11, '11 يومًا']] as const) {
      expect(saasLineDescription({ kind: 'addon', name: pack, period: 'month', quantity: 1, prorated: true, periodStart: '2026-11-01', periodEnd: '2026-11-30', days }).ar).toContain(`— ${ar} من`);
    }
  });

  it('reads a document of an earlier release as its one plan line', () => {
    const l = saasLegacyPlanLine({ planCode: 'standard', planName: { ar: 'الباقة الأساسية', en: 'Basic plan' }, productCode: 'ECMS-STD-M', period: 'month', periodStart: '2026-11-01', periodEnd: '2026-11-30', expectedGross: 1140 });
    expect(l).toMatchObject({ lineNo: 1, kind: 'plan', code: 'standard', quantity: 1, unitGross: 1140, amountGross: 1140, listGross: 1140, prorated: false });
    expect(l.description.ar).toBe('الباقة الأساسية — اشتراك شهري من 2026-11-01 إلى 2026-11-30');
  });
});

describe('proration of a mid-period change (decision 4)', () => {
  const nov: SaasPaidSegment = { start: '2026-11-01', end: '2026-11-30', period: 'month', planCode: 'standard', planGross: 1140, addons: {} };
  const target = (planCode: string, addons: Record<string, number> = {}): SaasChangeTarget => ({
    planCode, planPrices: planCode === 'learning' ? { month: 1640, year: 16400 } : { month: 1140, year: 11400 }, addons,
    addonPrices: { [SAAS_STORAGE_ADDON]: { month: 150, year: 1500 } },
  });

  it('Basic → Learning on the 19th of a 30-day month: (1,640 − 1,140) × 12 ÷ 30 = 200.00 for 12 days', () => {
    const r = saasProrate('2026-11-19', [nov], target('learning'));
    expect(r).toEqual({ ok: true, totalGross: 200, start: '2026-11-19', end: '2026-11-30', items: [
      { kind: 'plan', code: 'learning', period: 'month', start: '2026-11-19', end: '2026-11-30', days: 12, periodDays: 30, quantity: 1, unitGross: 200, amountGross: 200, listGross: 500 },
    ] });
  });

  it('with two packs: + 150 × 12 ÷ 30 = 60.00 each → 320.00', () => {
    const r = saasProrate('2026-11-19', [nov], target('learning', { [SAAS_STORAGE_ADDON]: 2 }));
    expect(r.ok && r.items.map((i) => [i.kind, i.quantity, i.unitGross, i.amountGross])).toEqual([['plan', 1, 200, 200], ['addon', 2, 60, 120]]);
    expect(r.ok && r.totalGross).toBe(320);
  });

  it('packs only on the Learning plan; only the packs ADDED are charged', () => {
    const lrn = { ...nov, planCode: 'learning', planGross: 1640, addons: { [SAAS_STORAGE_ADDON]: 1 } };
    const r = saasProrate('2026-11-01', [lrn], target('learning', { [SAAS_STORAGE_ADDON]: 3 }));
    expect(r.ok && r.items).toEqual([{ kind: 'addon', code: SAAS_STORAGE_ADDON, period: 'month', start: '2026-11-01', end: '2026-11-30', days: 30, periodDays: 30, quantity: 2, unitGross: 150, amountGross: 300, listGross: 150 }]);
  });

  it('rounds half up to the piastre per unit (31-day month, 7 days; a yearly period)', () => {
    const dec: SaasPaidSegment = { ...nov, start: '2026-12-01', end: '2026-12-31' };
    const r = saasProrate('2026-12-25', [dec], target('learning', { [SAAS_STORAGE_ADDON]: 3 }));
    // 500 × 7 / 31 = 112.903… → 112.90; 150 × 7 / 31 = 33.870… → 33.87 × 3 = 101.61
    expect(r.ok && r.items.map((i) => [i.unitGross, i.amountGross])).toEqual([[112.9, 112.9], [33.87, 101.61]]);
    expect(r.ok && r.totalGross).toBe(214.51);
    const year: SaasPaidSegment = { start: '2026-03-15', end: '2027-03-14', period: 'year', planCode: 'standard', planGross: 11400, addons: {} };
    const y = saasProrate('2026-10-23', [year], target('learning'));
    const days = saasDaysInclusive('2026-10-23', '2027-03-14');
    expect(y.ok && y.items[0]).toMatchObject({ days, periodDays: 365, unitGross: Math.round((500000 * days) / 365) / 100 });
  });

  it('the last day is one day; today before the period starts is the whole period', () => {
    expect(saasProrate('2026-11-30', [nov], target('learning'))).toMatchObject({ ok: true, totalGross: 16.67 });
    expect(saasProrate('2026-10-20', [nov], target('learning'))).toMatchObject({ ok: true, totalGross: 500 });
  });

  it('refuses a downgrade, fewer packs, nothing to change, a missing price, no running period', () => {
    const lrn = { ...nov, planCode: 'learning', planGross: 1640, addons: { [SAAS_STORAGE_ADDON]: 2 } };
    expect(saasProrate('2026-11-10', [lrn], target('standard', { [SAAS_STORAGE_ADDON]: 2 }))).toEqual({ ok: false, refusal: 'downgrade' });
    expect(saasProrate('2026-11-10', [lrn], target('learning', { [SAAS_STORAGE_ADDON]: 1 }))).toEqual({ ok: false, refusal: 'downgrade' });
    expect(saasProrate('2026-11-10', [lrn], target('learning'))).toEqual({ ok: false, refusal: 'downgrade' });
    expect(saasProrate('2026-11-10', [lrn], target('learning', { [SAAS_STORAGE_ADDON]: 2 }))).toEqual({ ok: false, refusal: 'nothing_to_change' });
    expect(saasProrate('2026-11-10', [nov], { ...target('learning'), planPrices: { year: 16400 } })).toEqual({ ok: false, refusal: 'price_not_set' });
    expect(saasProrate('2026-12-01', [nov], target('learning'))).toEqual({ ok: false, refusal: 'no_days' });
    expect(saasProrate('2026-11-10', [], target('learning'))).toEqual({ ok: false, refusal: 'no_days' });
    expect([...SAAS_PRORATION_REFUSALS].sort()).toEqual(['downgrade', 'no_days', 'nothing_to_change', 'price_not_set']);
  });
});

describe('learning storage accounting (decision 2) and the video reservation bound', () => {
  const v = (o: Partial<Parameters<typeof lrnCountedBytes>[0]>) => lrnCountedBytes({ kind: 'video', status: 'ready', storedBytes: 0, reservedBytes: 0, srcBytes: 1000, srcKept: true, ...o });

  it('counts renditions, never the original; the reservation holds until the transcode completes', () => {
    expect(v({ status: 'uploading', storedBytes: 0, reservedBytes: 600 })).toBe(600);
    expect(v({ status: 'queued', storedBytes: 1000, reservedBytes: 600 })).toBe(600);
    expect(v({ status: 'ready', storedBytes: 1000 + 450 })).toBe(450);
    expect(v({ status: 'ready', storedBytes: 450, srcKept: false })).toBe(450);
    // review #2: a failed video's source counts while it is stored (purged 7 days later); its reservation never
    expect(v({ status: 'failed', storedBytes: 1000, reservedBytes: 600, reservationLive: false })).toBe(1000);
    expect(v({ status: 'failed', storedBytes: 0, srcKept: false })).toBe(0);
    expect(v({ status: 'uploaded', storedBytes: 1000, reservedBytes: 600 })).toBe(600);
    expect(v({ status: 'processing', storedBytes: 1000, reservedBytes: 600 })).toBe(600);
    // review #3: a ready video's original is free for 30 days after it was ready, then it counts
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: '2026-11-01T12:00:01Z', now })).toBe(450);
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: '2026-10-31T12:00:00Z', now })).toBe(1450);
    expect(v({ status: 'uploading', reservedBytes: 600, reservationLive: false })).toBe(0);
    expect(lrnCountedBytes({ kind: 'pdf', status: 'ready', storedBytes: 2000, reservedBytes: 0, srcBytes: 2000, srcKept: true })).toBe(2000);
    expect(lrnCountedBytes({ kind: 'image', status: 'ready', storedBytes: 300, reservedBytes: 0, srcBytes: null, srcKept: false })).toBe(300);
  });

  it('the second review (F2): the original free until its scheduled deletion inside the window (not 2 days overdue); a source never probed 7 days after its upload counts; 24-hour days', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    const H = 3600_000;
    const D = 24 * H;
    const ready = now - 30 * D - 2 * H;
    // item 3: keep_source_days 30 — past its 30th day, before the daily pass: free (counted before F2)
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(ready), srcDeleteAfter: new Date(ready + 30 * D), now })).toBe(450);
    // an hour more across a clock change (Cairo calendar days) is still inside the window
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(ready), srcDeleteAfter: new Date(ready + 30 * D + H), now })).toBe(450);
    // the pass keeps failing: 2 days overdue, it counts
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(ready - 2 * D), srcDeleteAfter: new Date(ready - 2 * D + 30 * D), now })).toBe(1450);
    // kept longer (keep_source_days 60): counted from day 31
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(ready), srcDeleteAfter: new Date(ready + 60 * D), now })).toBe(1450);
    // L7: 24-hour days — 30 days minus a second free, plus a second counted
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(now - 30 * D + 1000), now })).toBe(450);
    expect(v({ status: 'ready', storedBytes: 1450, readyAt: new Date(now - 30 * D - 1000), now })).toBe(1450);
    // L1: uploaded / queued free for 7 days after the upload; processing always
    for (const status of ['uploaded', 'queued']) {
      expect(v({ status, storedBytes: 1000, reservedBytes: 600, createdAt: new Date(now - 7 * D + 1000), now })).toBe(600);
      expect(v({ status, storedBytes: 1000, reservedBytes: 600, createdAt: new Date(now - 7 * D - 1000), now })).toBe(1600);
    }
    expect(v({ status: 'processing', storedBytes: 1000, reservedBytes: 600, createdAt: new Date(now - 30 * D), now })).toBe(600);
    expect([LRN_SOURCE_SCHEDULED_WINDOW_DAYS, LRN_SOURCE_DELETE_OVERDUE_DAYS, LRN_SOURCE_WAIT_FREE_DAYS]).toEqual([31, 2, 7]);
  });

  it('the second review (F2 item 5): the calibrated estimate (OPS §16.7 × 1.5) and THE reservation rule min(bound, room) above it', () => {
    expect(LRN_LADDER_MEASURED_KBPS).toEqual({ '1080p': 1550, '720p': 810, '480p': 380, '360p': 240 });
    expect(LRN_VIDEO_ESTIMATE_SAFETY).toBe(1.5);
    // 720p + 480p + 360p: 1,430 × 1.5 = 2,145 kbit/s ≈ 0.97 GB an hour (+1 MiB); with 1080p 2,980 × 1.5 = 4,470
    expect(lrnVideoEstimateBytes({ durationSec: 3600 })).toBe(Math.ceil(268_125 * 3600) + 1_048_576);
    expect(lrnVideoEstimateBytes({ durationSec: 3600, hd1080: true })).toBe(Math.ceil(558_750 * 3600) + 1_048_576);
    // the measured output (S4: 644 MB an hour) sits under the estimate, the estimate under the bound
    expect(644e6).toBeLessThan(lrnVideoEstimateBytes({ durationSec: 3600 }));
    expect(lrnVideoEstimateBytes({ durationSec: 3600 })).toBeLessThan(lrnVideoReserveBytes({ srcBytes: 1, durationSec: 3600 }));
    // the rule
    expect(lrnVideoFit({ bound: 1000, estimate: 600, room: 5000 })).toBe(1000);
    expect(lrnVideoFit({ bound: 1000, estimate: 600, room: 700 })).toBe(700);
    expect(lrnVideoFit({ bound: 1000, estimate: 600, room: 600 })).toBe(600);
    expect(lrnVideoFit({ bound: 1000, estimate: 600, room: 599 })).toBeNull();
    // a tiny file: the estimate never asks more than the bound
    expect(lrnVideoFit({ bound: 100, estimate: 1_048_576, room: 100 })).toBe(100);
    expect(lrnVideoFit({ bound: 100, estimate: 1_048_576, room: 99 })).toBeNull();
    // a 5 GiB center, empty: a 100-minute lecture with 1080p fits now (its bound alone did not)
    const GiB5 = 5 * GiB;
    expect(lrnVideoReserveBytes({ srcBytes: 1.2e9, durationSec: 6000, hd1080: true })).toBeGreaterThan(GiB5);
    expect(lrnVideoFit({ bound: lrnVideoReserveBytes({ srcBytes: 1.2e9, durationSec: 6000, hd1080: true }), estimate: lrnVideoEstimateBytes({ durationSec: 6000, hd1080: true }), room: GiB5 })).toBe(GiB5);
  });

  it('review #2: the duration floor before the probe — the file read at LRN_SOURCE_MAX_KBPS (50 Mbit/s)', () => {
    expect(LRN_SOURCE_MAX_KBPS).toBe(50_000);
    expect(lrnVideoDurationFloorSec(500_000_000)).toBe(80);
    expect(lrnVideoDurationFloorSec(0)).toBe(0);
    expect(LRN_SOURCE_UNCOUNTED_DAYS).toBe(30);
    expect(LRN_FAILED_SOURCE_KEEP_DAYS).toBe(7);
  });

  it('bounds a video by the ladder\'s maxrate + audio × its seconds (+3 %) + every rendition\'s encoder buffer + 1 MiB, else its source size', () => {
    // 720p 1800+96 + 480p 900+64 + 360p 500+64 = 3,424 kbit/s; the buffers 3,600 + 1,800 + 1,000 kbit = 800,000 bytes
    expect(lrnVideoReserveSlackBytes()).toBe(800_000 + 1_048_576);
    expect(lrnVideoReserveSlackBytes(true)).toBe(800_000 + 875_000 + 1_048_576);
    expect(lrnVideoReserveBytes({ srcBytes: 9e9, durationSec: 3600 })).toBe(Math.ceil(428_000 * 3600 * 1.03) + 1_848_576);
    expect(lrnVideoReserveBytes({ srcBytes: 9e9, durationSec: 3600, hd1080: true })).toBe(Math.ceil(881_500 * 3600 * 1.03) + 2_723_576);
    expect(lrnVideoReserveBytes({ srcBytes: 123_456_789 })).toBe(123_456_789);
    expect(lrnVideoReserveBytes({ srcBytes: 123_456_789, durationSec: 0 })).toBe(123_456_789);
  });

  it('covers a clip of a few seconds: each rendition at its maxrate + audio, its full encoder buffer on top, the init segments, playlists and poster', () => {
    for (const hd1080 of [false, true]) {
      const ladder = hd1080 ? (['1080p', '720p', '480p', '360p'] as const) : (['720p', '480p', '360p'] as const);
      for (const seconds of [0.5, 1, 2, 6]) {
        const worst = ladder.reduce((n, r) => n + ((LRN_LADDER[r].maxrateK + LRN_LADDER[r].audioK) * 1000 / 8) * seconds + (LRN_LADDER[r].bufsizeK * 1000) / 8 + 64 * 1024, 0)
          + 512 * 1024; // the poster
        expect(worst, `${seconds} s${hd1080 ? ', 1080p' : ''}`).toBeLessThanOrEqual(lrnVideoReserveBytes({ srcBytes: 1, durationSec: seconds, hd1080 }));
      }
    }
  });
});

describe('product codes, add-ons, errors, and the lists left for the groups', () => {
  it('every plan / add-on price has its own product code, none the fallback of another plan', () => {
    const codes = [
      ...Object.values(SAAS_PRODUCT_CODES.plans).flatMap((p) => Object.values(p)),
      ...Object.values(SAAS_PRODUCT_CODES.addons).flatMap((p) => Object.values(p)),
    ];
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(SAAS_ODOO_PRODUCT_CODE_RE.test(c)).toBe(true);
    expect(SAAS_PRODUCT_CODES.plans.standard).toEqual({ month: saasDefaultOdooProductCode('month'), year: saasDefaultOdooProductCode('year') });
    expect(Object.values(SAAS_PRODUCT_CODES.plans.learning)).not.toContain(saasDefaultOdooProductCode('month'));
    expect(SAAS_ADDON_CODE_RE.test(SAAS_STORAGE_ADDON)).toBe(true);
    expect(SAAS_STORAGE_PACK_BYTES).toBe(5 * GiB);
    expect(SAAS_ADDON_LIMITS).toEqual({ maxQuantity: 20, maxLines: 10, maxLineQuantity: 100 });
  });

  it('the error table: statuses and texts in both languages, never «Odoo»', () => {
    for (const [code, e] of Object.entries(SAAS_PLAN_ERRORS)) {
      expect([404, 409, 422]).toContain(e.status);
      expect(e.message.ar.trim(), code).toBeTruthy();
      expect(e.message.en.trim(), code).toBeTruthy();
      expect(`${e.message.ar} ${e.message.en}`).not.toMatch(/odoo/i);
    }
    expect(new Set(SAAS_CHANGE_BLOCKS).size).toBe(SAAS_CHANGE_BLOCKS.length);
    expect(new Set(SAAS_RENEWAL_BLOCKS).size).toBe(SAAS_RENEWAL_BLOCKS.length);
    expect([...LEARN_QUOTA_UPSELLS]).toEqual(['addon', 'upgrade', 'contact']);
  });

  it('the Phase 10 lists: B1 widened the narrow ones in its merge (the authorized hunks)', () => {
    expect([...SAAS_INVOICE_KINDS]).toEqual([...SAAS_INVOICE_KINDS_P10]);
    expect(SAAS_ORDER_KINDS_P10).toEqual(SAAS_INVOICE_KINDS_P10);
    expect([...SAAS_ORDER_CANCEL_REASONS]).toEqual([...SAAS_ORDER_CANCEL_REASONS_P10]);
    expect(SAAS_READINESS_KEYS_P10.every((k) => (SAAS_READINESS_KEYS as readonly string[]).includes(k))).toBe(true);
    expect(SAAS_SUBSCRIPTION_OVERRIDES_P10.every((k) => (SUBSCRIPTION_OVERRIDES as readonly string[]).includes(k))).toBe(true);
    expect(SAAS_INVOICE_KINDS).toContain('change');
  });

  it('the add-on engine models are served (W2 registers them in the merge that follows B1\'s hooks)', () => {
    expect(saasAddonModel.name).toBe('saas-addon');
    expect(saasAddonPriceModel.fields['odooProductCode']?.required).toBe(true);
    expect(PLATFORM_MODELS['saas-addon']).toBe(saasAddonModel);
    expect(PLATFORM_MODELS['saas-addon-price']).toBe(saasAddonPriceModel);
  });

  it('the routes', () => {
    expect(API.saas.subscriptionOrders.changeQuote).toBe('/api/subscription/change/quote');
    expect(API.saas.subscriptionOrders.change).toBe('/api/subscription/change');
    expect(API.saas.subscriptionBilling.renewal).toBe('/api/subscription/renewal');
    expect(API.platform.subscriptions.action(4, 'learning-grace')).toBe('/api/platform/subscriptions/4/learning-grace');
  });
});
