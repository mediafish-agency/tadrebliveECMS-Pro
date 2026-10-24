/**
 * Phase 10 — B1's pure rules (no database): the lines of a period and of a change (commerce/billing/lines.ts), the
 * products' names (§24.2), the product codes of a create_order (the worker), the per-product totals, the Phase 10
 * reminders (reminder-plan.ts), and the property invariants of money: Σ lines = the order's total to the piastre, a
 * prorated line never exceeds its full-period figure, never negative, a later day never costs more.
 */
import { describe, expect, it } from 'vitest';
import { addDays, saasDaysInclusive, saasProrate, toPiastres, type SaasPeriod } from '@ecms/shared';
import { productCodesOf } from '../../../src/commerce/billing/billing-worker.js';
import {
  addonQuantitiesOf, changeLines, linesTotal, periodLines, planAllowsAddon, totalsByProduct, type AddonEntry,
} from '../../../src/commerce/billing/lines.js';
import { addonProductName, productName } from '../../../src/commerce/billing/products.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { dueReminders, reminderWireParams, type ReminderInput } from '../../../src/commerce/lifecycle/reminder-plan.js';
import { forAll, randomDate, seedsFromEnv, stepsFromEnv } from '../property/rng.js';

const L = (ar: string, en: string) => ({ ar, en });
const BASIC = { id: 1, code: 'standard', name: L('الباقة الأساسية', 'Basic plan'), entitlements: {}, billable: true, limits: {} };
const LEARNING = { id: 3, code: 'learning', name: L('باقة التعلّم', 'Learning plan'), entitlements: { learning: true, video: true }, billable: true, limits: { learningStorageBytes: 5 * 1024 ** 3 } };
type PriceLike = { id: number; period: SaasPeriod; amountGross: number; odooProductCode: string | null };
const P: Record<'stdM' | 'stdY' | 'lrnM' | 'lrnY', PriceLike> = {
  stdM: { id: 10, period: 'month', amountGross: 1140, odooProductCode: null },
  stdY: { id: 11, period: 'year', amountGross: 11400, odooProductCode: null },
  lrnM: { id: 12, period: 'month', amountGross: 1640, odooProductCode: 'ECMS-LRN-M' },
  lrnY: { id: 13, period: 'year', amountGross: 16400, odooProductCode: 'ECMS-LRN-Y' },
};
const PACK = 'learning_storage_5gb';
const catalog = (o: { active?: boolean; max?: number; prices?: boolean } = {}): Map<string, AddonEntry> => new Map([[PACK, {
  addon: {
    id: 7, code: PACK, name: L('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB'), description: L('', ''), limitKey: 'learningStorageBytes',
    unitValue: 5 * 1024 ** 3, requiresEntitlement: 'learning', maxQuantity: o.max ?? 20, isPublic: true, sort: 10, active: o.active ?? true,
    createdAt: new Date(), updatedAt: new Date(),
  },
  prices: o.prices === false ? [] : [
    { id: 70, addonId: 7, period: 'month', amountGross: 150, currency: 'EGP', active: true, validFrom: '2026-10-23', odooProductCode: 'ECMS-STG5-M', createdAt: new Date() },
    { id: 71, addonId: 7, period: 'year', amountGross: 1500, currency: 'EGP', active: true, validFrom: '2026-10-23', odooProductCode: 'ECMS-STG5-Y', createdAt: new Date() },
  ],
} as AddonEntry]]);

describe('the lines of a period (lines.ts periodLines)', () => {
  it('the plan line, then the packs; Σ = the order total; Basic falls back to ECMS-STD-*', () => {
    const lines = periodLines(catalog(), LEARNING, P.lrnM, { [PACK]: 2 }, '2026-11-01', '2026-11-30');
    if (!Array.isArray(lines)) throw new Error(JSON.stringify(lines));
    expect(lines.map((l) => [l.kind, l.code, l.productCode, l.quantity, l.unitGross, l.amountGross, l.listGross, l.prorated])).toEqual([
      ['plan', 'learning', 'ECMS-LRN-M', 1, 1640, 1640, 1640, false], ['addon', PACK, 'ECMS-STG5-M', 2, 150, 300, 150, false],
    ]);
    expect(lines[0]!.description).toEqual(L('باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30', 'Learning plan — monthly subscription, 2026-11-01 to 2026-11-30'));
    expect(lines[1]!.description.ar).toBe('مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك شهري من 2026-11-01 إلى 2026-11-30');
    expect(linesTotal(lines)).toBe(1940);
    expect(lines.map((l) => [l.planId, l.priceId, l.addonId, l.addonPriceId])).toEqual([[3, 12, null, null], [null, null, 7, 70]]);
    const basic = periodLines(catalog(), BASIC, P.stdY, {}, '2026-11-01', '2027-10-31');
    if (!Array.isArray(basic)) throw new Error('basic');
    expect(basic.map((l) => [l.productCode, l.amountGross])).toEqual([['ECMS-STD-Y', 11400]]);
    // a zero quantity is no line
    expect((periodLines(catalog(), LEARNING, P.lrnM, { [PACK]: 0 }, '2026-11-01', '2026-11-30') as unknown[]).length).toBe(1);
  });

  it('refusals: an unknown or archived pack, a plan without its entitlement, above the max, no price for the period', () => {
    expect(periodLines(catalog(), LEARNING, P.lrnM, { nope: 1 }, '2026-11-01', '2026-11-30')).toEqual({ refused: 'addon_not_found', code: 'nope' });
    expect(periodLines(catalog({ active: false }), LEARNING, P.lrnM, { [PACK]: 1 }, '2026-11-01', '2026-11-30')).toEqual({ refused: 'addon_not_found', code: PACK });
    expect(periodLines(catalog(), BASIC, P.stdM, { [PACK]: 1 }, '2026-11-01', '2026-11-30')).toEqual({ refused: 'addon_needs_plan', code: PACK, requires: 'learning' });
    expect(periodLines(catalog({ max: 3 }), LEARNING, P.lrnM, { [PACK]: 4 }, '2026-11-01', '2026-11-30')).toEqual({ refused: 'addon_max', code: PACK, max: 3 });
    expect(periodLines(catalog({ prices: false }), LEARNING, P.lrnM, { [PACK]: 1 }, '2026-11-01', '2026-11-30')).toEqual({ refused: 'price_not_set', code: PACK });
    expect(planAllowsAddon({ ...LEARNING, billable: false }, { requiresEntitlement: null })).toBe(false);
    expect(planAllowsAddon(BASIC, { requiresEntitlement: null })).toBe(true);
  });
});

describe('the lines of a change (saasProrate → lines.ts changeLines), the plan\'s §3.7 examples', () => {
  const change = (today: string, start: string, end: string, from: typeof BASIC | typeof LEARNING, to: typeof BASIC | typeof LEARNING, have: number, want: number, paid = P.stdM, target = P.lrnM) => {
    const r = saasProrate(today, [{ start, end, period: paid.period, planCode: from.code, planGross: paid.amountGross, addons: { [PACK]: have } }], {
      planCode: to.code, planPrices: { [target.period]: target.amountGross }, addons: { [PACK]: want }, addonPrices: { [PACK]: { month: 150, year: 1500 } },
    });
    if (!r.ok) return r;
    return { ...r, lines: changeLines(r.items, to, target, catalog()) };
  };

  it('Basic → Learning on 2026-11-19 of [11-01, 11-30]: 200.00; + 2 packs: 120.00 (320.00)', () => {
    const r = change('2026-11-19', '2026-11-01', '2026-11-30', BASIC, LEARNING, 0, 2);
    if (!('lines' in r)) throw new Error(JSON.stringify(r));
    expect(r.lines.map((l) => [l.kind, l.productCode, l.quantity, l.unitGross, l.amountGross, l.listGross, l.days, l.periodDays, l.prorated])).toEqual([
      ['plan', 'ECMS-LRN-M', 1, 200, 200, 500, 12, 30, true], ['addon', 'ECMS-STG5-M', 2, 60, 120, 150, 12, 30, true],
    ]);
    expect(linesTotal(r.lines)).toBe(320);
    expect(r.lines[0]!.description).toEqual(L('ترقية إلى باقة التعلّم — 12 يومًا من 2026-11-19 إلى 2026-11-30', 'Upgrade to the Learning plan — 12 days, 2026-11-19 to 2026-11-30'));
    expect(r.lines[1]!.description.ar).toBe('مساحة تعلّم إضافية 5 جيجابايت × 2 — 12 يومًا من 2026-11-19 إلى 2026-11-30');
  });

  it('packs on the 1st (300.00); Basic → Learning + 3 packs on 12-25 of a 31-day month (112.90 + 101.61 = 214.51); the last day (16.67); yearly ÷ 365', () => {
    const a = change('2026-11-01', '2026-11-01', '2026-11-30', LEARNING, LEARNING, 0, 2, P.lrnM, P.lrnM);
    expect('lines' in a && linesTotal(a.lines)).toBe(300);
    const b = change('2026-12-25', '2026-12-01', '2026-12-31', BASIC, LEARNING, 0, 3);
    if (!('lines' in b)) throw new Error('b');
    expect(b.lines.map((l) => [l.unitGross, l.amountGross])).toEqual([[112.9, 112.9], [33.87, 101.61]]);
    expect(linesTotal(b.lines)).toBe(214.51);
    const c = change('2026-11-30', '2026-11-01', '2026-11-30', BASIC, LEARNING, 0, 0);
    expect('lines' in c && c.lines.map((l) => [l.unitGross, l.days])).toEqual([[16.67, 1]]);
    const y = change('2026-11-19', '2026-01-01', '2026-12-31', BASIC, LEARNING, 0, 0, P.stdY, P.lrnY);
    expect('lines' in y && y.lines.map((l) => [l.productCode, l.unitGross, l.periodDays])).toEqual([['ECMS-LRN-Y', Math.round(500000 * 43 / 365) / 100, 365]]);
  });

  it('a downgrade or fewer packs is refused (a renewal choice), never a negative line', () => {
    expect(change('2026-11-19', '2026-11-01', '2026-11-30', LEARNING, BASIC, 0, 0, P.lrnM, P.stdM)).toEqual({ ok: false, refusal: 'downgrade' });
    expect(change('2026-11-19', '2026-11-01', '2026-11-30', LEARNING, LEARNING, 2, 1, P.lrnM, P.lrnM)).toEqual({ ok: false, refusal: 'downgrade' });
    expect(change('2026-11-19', '2026-11-01', '2026-11-30', LEARNING, LEARNING, 2, 2, P.lrnM, P.lrnM)).toEqual({ ok: false, refusal: 'nothing_to_change' });
    expect(change('2026-12-01', '2026-11-01', '2026-11-30', BASIC, LEARNING, 0, 1)).toEqual({ ok: false, refusal: 'no_days' });
  });
});

describe('products, codes and the per-product totals', () => {
  it('every plan names its product (the Basic product is renamed); the pack per period (§24.2)', () => {
    expect(productName(BASIC, 'month')).toEqual(L('اشتراك ECMS Pro (الباقة الأساسية) الشهري', 'ECMS Pro (Basic plan) monthly subscription'));
    expect(productName(LEARNING, 'year')).toEqual(L('اشتراك ECMS Pro (باقة التعلّم) السنوي', 'ECMS Pro (Learning plan) yearly subscription'));
    expect(addonProductName({ code: PACK, name: L('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB') }, 'month'))
      .toEqual(L('مساحة تعلّم إضافية 5 جيجابايت — شهري', 'Extra learning storage 5 GB — monthly'));
    expect(addonProductName({ code: PACK, name: L('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB') }, 'year').ar).toBe('مساحة تعلّم إضافية 5 جيجابايت — سنوي');
  });

  it('the products a create_order names (v1.4 lines, distinct, in order; v1.3 product_code); totals per product in piastres; packs of a document', () => {
    expect(productCodesOf({ lines: [{ product_code: 'ECMS-LRN-M' }, { product_code: 'ECMS-STG5-M' }, { product_code: 'ECMS-LRN-M' }] })).toEqual(['ECMS-LRN-M', 'ECMS-STG5-M']);
    expect(productCodesOf({ product_code: 'ECMS-STD-M' })).toEqual(['ECMS-STD-M']);
    expect(productCodesOf({})).toEqual([]);
    expect([...totalsByProduct([{ productCode: 'A', amountGross: 0.1 }, { productCode: 'A', amountGross: 0.2 }, { productCode: 'B', amountGross: 1438.6 }])]).toEqual([['A', 30], ['B', 143860]]);
    expect(addonQuantitiesOf([{ kind: 'plan', code: 'learning', quantity: 1 }, { kind: 'addon', code: PACK, quantity: 2 }])).toEqual({ [PACK]: 2 });
  });
});

describe('the Phase 10 reminders (reminder-plan.ts)', () => {
  const base = (o: Partial<ReminderInput['plans']> & { state?: ReminderInput['sub']['state']; end?: string } = {}): ReminderInput => ({
    sub: { state: o.state ?? 'active', billingMode: 'invoice', trialEndsAt: null, currentPeriodEnd: o.end ?? '2026-11-30', graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null },
    live: null, paid: [], checkoutPossible: false,
    plans: { planLearning: false, renewalLearning: false, renewalPlan: 'standard', renewalStart: '2026-12-01', graceUntil: null, changes: [], byPlan: true, ...o },
  });
  const kinds = (i: ReminderInput, today: string) => dueReminders(i, today).map((r) => [r.key, r.kind, r.params]);

  it('the grace ends: 14 and 3 days before its last day, only while the renewal has no «التعلّم»', () => {
    const g = base({ graceUntil: '2026-11-30' });
    expect(kinds(g, '2026-11-15')).toEqual([]);
    const renewal = { ar: 'عند التجديد', en: 'at the renewal' };
    expect(kinds(g, '2026-11-16')).toEqual([['learning_grace_ending:2026-11-30:14', 'subscription.learning_grace_ending', { date: '2026-11-30', when: renewal }]]);
    expect(kinds(g, '2026-11-27')).toEqual([['learning_grace_ending:2026-11-30:3', 'subscription.learning_grace_ending', { date: '2026-11-30', when: renewal }]]);
    expect(kinds(g, '2026-11-30')).toEqual([['learning_grace_ending:2026-11-30:3', 'subscription.learning_grace_ending', { date: '2026-11-30', when: renewal }]]);
    expect(kinds(g, '2026-12-01')).toEqual([]);
    // the Learning plan chosen for the renewal: nothing to warn about
    expect(kinds(base({ graceUntil: '2026-11-30', renewalLearning: true, renewalPlan: 'learning' }), '2026-11-27')).toEqual([]);
    // learning.byPlan OFF (the lead's decision): nobody loses «التعلّم» — no grace and no downgrade notices
    expect(kinds(base({ graceUntil: '2026-11-30', byPlan: false }), '2026-11-27')).toEqual([]);
    expect(kinds(base({ planLearning: true, byPlan: false }), '2026-11-20')).toEqual([]);
    // the second review (F2): a trial's grace too — the «حسب الباقة» switch gives one to a trial kept on the Basic plan
    const trial = base({ graceUntil: '2026-11-08', state: 'trialing', end: undefined });
    trial.sub = { ...trial.sub, trialEndsAt: '2026-11-01', currentPeriodEnd: null };
    // re-review #2: no paid period — «عند الاشتراك» (`when`, bilingual; mediafish ignores the extra param)
    const subscribe = { ar: 'عند الاشتراك', en: 'when you subscribe' };
    expect(kinds(trial, '2026-10-25').filter(([k]) => String(k).startsWith('learning_grace'))).toEqual([['learning_grace_ending:2026-11-08:14', 'subscription.learning_grace_ending', { date: '2026-11-08', when: subscribe }]]);
    expect(kinds({ ...trial, sub: { ...trial.sub, state: 'past_due' } }, '2026-11-06').filter(([k]) => String(k).startsWith('learning_grace'))).toEqual([['learning_grace_ending:2026-11-08:3', 'subscription.learning_grace_ending', { date: '2026-11-08', when: subscribe }]]);
    expect(reminderWireParams(dueReminders(trial, '2026-10-25').find((r) => r.kind === 'subscription.learning_grace_ending')!, 'مركز النور', 'ar')).toEqual({ center: 'مركز النور', date: '2026-11-08', when: 'عند الاشتراك' });
    // an ended / locked center is told nothing about «التعلّم»
    expect(kinds({ ...trial, sub: { ...trial.sub, state: 'locked' } }, '2026-11-06').filter(([k]) => String(k).startsWith('learning_grace'))).toEqual([]);
  });

  it('a downgrade scheduled (the renewal plan without «التعلّم»), an upgrade and packs paid', () => {
    expect(kinds(base({ planLearning: true }), '2026-11-20')).toEqual([['downgrade_scheduled:2026-12-01:standard', 'subscription.downgrade_scheduled', { date: '2026-12-01' }]]);
    expect(kinds(base({ planLearning: true }), '2026-12-01')).toEqual([]);
    expect(kinds(base({ planLearning: true, renewalLearning: true, renewalPlan: 'learning' }), '2026-11-20')).toEqual([]);
    const c = base({ planLearning: true, renewalLearning: true, renewalPlan: 'learning', changes: [{ key: '41', plan: L('باقة التعلّم', 'Learning plan'), addonsAfter: null }, { key: '41', plan: null, addonsAfter: 3 }] });
    expect(kinds(c, '2026-11-20')).toEqual([
      ['plan_upgraded:41', 'subscription.plan_upgraded', { plan: L('باقة التعلّم', 'Learning plan') }],
      ['addons_added:41', 'subscription.addons_added', { quantity: 3 }],
    ]);
    // mediafish: {center, plan} with the plan's name in the recipient's language
    const spec = dueReminders(c, '2026-11-20')[0]!;
    expect(reminderWireParams(spec, 'مركز النور', 'ar')).toEqual({ center: 'مركز النور', plan: 'باقة التعلّم' });
    expect(reminderWireParams(spec, 'Al Nour', 'en')).toEqual({ center: 'Al Nour', plan: 'Learning plan' });
    expect(reminderWireParams(dueReminders(c, '2026-11-20')[1]!, 'Al Nour', 'en')).toEqual({ center: 'Al Nour', quantity: 3 });
  });
});

describe('property: the money of a change, to the piastre', () => {
  for (const seed of seedsFromEnv([10, 11, 12])) {
    it(`seed ${seed}: Σ lines = the total; each line within its full-period figure; a later day never costs more`, () => {
      forAll(seed, stepsFromEnv(200), (r) => {
        const period: SaasPeriod = r.pick(['month', 'year']);
        const start = randomDate(r, '2026-01-01', '2028-12-31');
        const end = saasPeriodEnd(start, period);
        const days = saasDaysInclusive(start, end);
        const today = addDays(start, r.int(0, days - 1));
        const paid = { month: r.int(100, 3000), year: r.int(1000, 30000) }[period] + r.int(0, 99) / 100;
        const target = paid + r.int(0, 2000) + r.int(0, 99) / 100;
        const have = r.int(0, 5);
        const want = have + r.int(0, 5);
        const unit = { month: 150, year: 1500 }[period];
        const seg = [{ start, end, period, planCode: 'a', planGross: paid, addons: { p: have } }];
        const tgt = (t: string) => ({ planCode: target > paid ? 'b' : 'a', planPrices: { [period]: target }, addons: { p: want }, addonPrices: { p: { [period]: unit } } });
        const res = saasProrate(today, seg, tgt(today));
        if (!res.ok) {
          expect(['nothing_to_change']).toContain(res.refusal);
          return;
        }
        expect(toPiastres(res.totalGross)).toBe(res.items.reduce((s, i) => s + toPiastres(i.amountGross), 0));
        for (const i of res.items) {
          expect(i.unitGross).toBeGreaterThan(0);
          expect(toPiastres(i.unitGross)).toBeLessThanOrEqual(toPiastres(i.listGross));
          expect(i.end).toBe(end);
          expect(i.days).toBe(saasDaysInclusive(today, end));
        }
        if (today < end) {
          const later = saasProrate(addDays(today, 1), seg, tgt(addDays(today, 1)));
          if (later.ok) expect(toPiastres(later.totalGross)).toBeLessThanOrEqual(toPiastres(res.totalGross));
        }
      });
    });
  }
});
