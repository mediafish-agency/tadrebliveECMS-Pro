import '@angular/compiler'; // JIT for the partially compiled Angular packages (the pipes' decorators in plan-format.ts)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import {
  SAAS_CHANGE_BLOCKS, SAAS_PLAN_ERRORS, SAAS_RENEWAL_BLOCKS, SAAS_STORAGE_ADDON,
  type CenterSubscriptionView, type SaasCenterBillingView, type SaasCenterPlanState, type SaasCheckoutAddonOption, type SaasCheckoutPlanOption,
} from '@ecms/shared';
import { billingErrorText } from './billing.view';
import { countedKey, storageText } from './plan-format';
import {
  changeDraftOf, changeRequest, changedQuote, checkoutPlans, checkoutSummary, clampPacks, initialPlan, orderPacks, packsOffered, pageIntent, planActions, planErrorKey,
  planNotes, quotaUpsellTarget, renewalDraftForPlan, renewalDraftOf, renewalPaidFrom, renewalRequest, renewalTotal, renewalWarnings, sameRenewal, storageFacts, storageUpsell, upsellQuery,
  zeroTotalChange,
} from './plans.view';
import { subscriptionBanner } from './subscription.view';

const TODAY = '2026-11-19';
const GiB = 1024 ** 3;
const L = (ar: string, en: string) => ({ ar, en });
const BASIC: SaasCheckoutPlanOption = {
  code: 'standard', name: L('الباقة الأساسية', 'Basic plan'), tagline: L('', ''), entitlements: { learning: false, video: false }, includedStorageBytes: null,
  prices: [{ period: 'month', amountGross: 1140 }, { period: 'year', amountGross: 11400 }], current: false, preferred: false,
};
const LEARNING: SaasCheckoutPlanOption = {
  code: 'learning', name: L('باقة التعلّم', 'Learning plan'), tagline: L('', ''), entitlements: { learning: true, video: true }, includedStorageBytes: 5 * GiB,
  prices: [{ period: 'month', amountGross: 1640 }, { period: 'year', amountGross: 16400 }], current: false, preferred: false,
};
const PACK: SaasCheckoutAddonOption = {
  code: SAAS_STORAGE_ADDON, name: L('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB'), description: L('', ''), limitKey: 'learningStorageBytes', unitValue: 5 * GiB,
  requires: 'learning', maxQuantity: 20, prices: [{ period: 'month', amountGross: 150, currency: 'EGP' }, { period: 'year', amountGross: 1500, currency: 'EGP' }], quantity: 0,
};
const row = (quantity: number, patch: Partial<SaasCenterPlanState['addons'][number]> = {}) => ({
  code: SAAS_STORAGE_ADDON, name: PACK.name, limitKey: 'learningStorageBytes' as const, unitValue: 5 * GiB, quantity, nextQuantity: null, pendingQuantity: null, pendingFrom: null, ...patch,
});

function planState(patch: Partial<SaasCenterPlanState> = {}): SaasCenterPlanState {
  return {
    entitlements: { learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null }, learningGraceUntil: null, pendingPlan: null, nextPlan: null,
    addons: [], learningStorage: null, change: { available: true, blockedBy: null }, ...patch,
  };
}
const ON = { learning: true, video: true, source: { learning: 'plan' as const, video: 'plan' as const }, graceUntil: null };

function view(patch: Partial<CenterSubscriptionView> = {}): CenterSubscriptionView {
  return {
    state: 'active', access: 'full', plan: { code: 'standard', name: BASIC.name }, billingMode: 'invoice', period: 'month', trialEndsAt: null, currentPeriodEnd: '2026-11-30',
    graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null, cancelAtPeriodEnd: false, daysLeft: null, billingEnabled: true, contactWhatsApp: null,
    currentPeriodStart: '2026-11-01', nextPeriod: null, cancellable: true, mode: 'cart', cartOrder: null, planState: planState(), ...patch,
  };
}
function billing(patch: Partial<SaasCenterBillingView['checkout']> = {}, mode: 'cart' | 'invoice' = 'cart'): SaasCenterBillingView {
  return {
    environment: 'test', details: null, openInvoice: null, invoices: [], payMethods: [], mode, openOrder: null, cart: null,
    checkout: { available: true, blockedBy: null, periods: [], periodStart: null, plans: [BASIC, LEARNING], addons: [PACK], linesSupported: true, ...patch },
  } as SaasCenterBillingView;
}

describe('the checkout: the plans, the packs and the live total (piastre-exact)', () => {
  it('only priced plans; Phase 9 API (no plans) → none, so the card stays as it was', () => {
    expect(checkoutPlans(billing()).map((p) => p.code)).toEqual(['standard', 'learning']);
    expect(checkoutPlans(billing({ plans: [{ ...LEARNING, prices: [] }, BASIC] })).map((p) => p.code)).toEqual(['standard']);
    expect(checkoutPlans(billing({ plans: undefined }))).toEqual([]);
    expect(checkoutPlans(null)).toEqual([]);
  });

  it('the plan chosen first: the open order\'s, then the signup\'s choice, then the plan in force, then the first', () => {
    const plans = [{ ...BASIC, preferred: true }, { ...LEARNING, current: true }];
    expect(initialPlan(plans, 'learning')).toBe('learning');
    expect(initialPlan(plans, 'gone')).toBe('standard');
    expect(initialPlan([BASIC, { ...LEARNING, current: true }])).toBe('learning');
    expect(initialPlan([BASIC, LEARNING])).toBe('standard');
    expect(initialPlan([])).toBeNull();
  });

  it('packs: cart mode with order lines, a plan that includes «التعلّم», a price for the period', () => {
    expect(packsOffered(billing(), LEARNING, 'month')?.code).toBe(SAAS_STORAGE_ADDON);
    expect(packsOffered(billing(), BASIC, 'month')).toBeNull();
    expect(packsOffered(billing({ linesSupported: false }), LEARNING, 'month')).toBeNull();
    expect(packsOffered(billing({ linesSupported: undefined }), LEARNING, 'month')).toBeNull();
    expect(packsOffered(billing({}, 'invoice'), LEARNING, 'month')).toBeNull();
    expect(packsOffered(billing({ addons: [{ ...PACK, prices: [{ period: 'month', amountGross: 150, currency: 'EGP' }] }] }), LEARNING, 'year')).toBeNull();
  });

  it('the total: plan + packs × the pack\'s price for the period; the lines', () => {
    expect(checkoutSummary({ plan: LEARNING, period: 'month', packs: 2, addon: PACK })).toEqual({
      lines: [
        { kind: 'plan', code: 'learning', name: LEARNING.name, quantity: 1, unitGross: 1640, amountGross: 1640 },
        { kind: 'addon', code: SAAS_STORAGE_ADDON, name: PACK.name, quantity: 2, unitGross: 150, amountGross: 300 },
      ],
      totalGross: 1940,
    });
    expect(checkoutSummary({ plan: LEARNING, period: 'year', packs: 3, addon: PACK }).totalGross).toBe(20900);
    expect(checkoutSummary({ plan: BASIC, period: 'year', packs: 0, addon: null }).totalGross).toBe(11400);
    // a price with piasters stays exact (0.1 + 0.2 never shows)
    expect(checkoutSummary({ plan: { ...LEARNING, prices: [{ period: 'month', amountGross: 0.1 }] }, period: 'month', packs: 1, addon: { ...PACK, prices: [{ period: 'month', amountGross: 0.2, currency: 'EGP' }] } }).totalGross).toBe(0.3);
    expect(checkoutSummary({ plan: null, period: 'month', packs: 0, addon: null })).toEqual({ lines: [], totalGross: null });
  });

  it('packs are whole, within [min, max]; an open order\'s packs come from its lines', () => {
    expect(clampPacks('3', 20)).toBe(3);
    expect(clampPacks(25, 20)).toBe(20);
    expect(clampPacks(-1, 20)).toBe(0);
    expect(clampPacks(null, 20, 2)).toBe(2);
    expect(clampPacks(2.7, 20)).toBe(2);
    expect(orderPacks(undefined)).toBeNull();
    expect(orderPacks([{ kind: 'plan', code: 'learning', quantity: 1 }])).toBe(0);
    expect(orderPacks([{ kind: 'plan', code: 'learning', quantity: 1 }, { kind: 'addon', code: SAAS_STORAGE_ADDON, quantity: 3 }])).toBe(3);
  });
});

describe('«باقتك»: what may change now, and why not', () => {
  it('Basic with a running period: «ترقية إلى باقة التعلّم» and the renewal choice; no packs on Basic', () => {
    expect(planActions(view(), billing(), TODAY)).toEqual({ upgrade: true, storage: false, renewal: true, blocked: null });
  });

  it('the Learning plan: «زيادة المساحة» below the maximum; at the maximum the card says so', () => {
    const v = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, addons: [row(1)] }) });
    expect(planActions(v, billing(), TODAY)).toEqual({ upgrade: false, storage: true, renewal: true, blocked: null });
    const full = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, addons: [row(20)] }) });
    expect(planActions(full, billing(), TODAY)).toMatchObject({ storage: false, blocked: { why: 'addon_max' } });
  });

  it('renewal_paid names the day: the pending plan\'s, else a pack\'s pendingFrom, else the paid period\'s start', () => {
    const blocked = { change: { available: false, blockedBy: 'renewal_paid' as const } };
    expect(planActions(view({ planState: planState({ ...blocked, pendingPlan: { code: 'learning', name: LEARNING.name, from: '2026-12-01' } }) }), billing(), TODAY).blocked)
      .toEqual({ why: 'renewal_paid', date: '2026-12-01' });
    expect(planActions(view({ planState: planState({ ...blocked, addons: [row(1, { pendingQuantity: 1, pendingFrom: '2026-12-02' })] }) }), billing(), TODAY).blocked)
      .toEqual({ why: 'renewal_paid', date: '2026-12-02' });
    expect(planActions(view({ currentPeriodStart: '2026-12-03', planState: planState(blocked) }), billing(), TODAY).blocked).toEqual({ why: 'renewal_paid', date: '2026-12-03' });
    expect(renewalPaidFrom(view({ currentPeriodStart: '2026-11-01', planState: planState(blocked) }), TODAY)).toBeNull();
  });

  it('founding: «التعلّم» included, packs not sold (contact); the checkout\'s business (trial) says nothing here; no planState → nothing', () => {
    expect(planActions(view({ billingMode: 'free' }), billing(), TODAY)).toEqual({ upgrade: false, storage: false, renewal: false, blocked: { why: 'free_plan', date: null } });
    expect(planActions(view({ state: 'trialing', planState: planState({ change: { available: false, blockedBy: 'trial' } }) }), billing(), TODAY))
      .toEqual({ upgrade: false, storage: false, renewal: false, blocked: null });
    expect(planActions(view({ planState: undefined }), billing(), TODAY)).toEqual({ upgrade: false, storage: false, renewal: false, blocked: null });
    // a cancellation scheduled: no renewal choice, and the reason
    expect(planActions(view({ cancelAtPeriodEnd: true, planState: planState({ change: { available: false, blockedBy: 'cancel_scheduled' } }) }), billing(), TODAY))
      .toEqual({ upgrade: false, storage: false, renewal: false, blocked: { why: 'cancel_scheduled', date: null } });
    // mediafish v1.3: the renewal choice stays, the reason is said
    expect(planActions(view({ planState: planState({ change: { available: false, blockedBy: 'lines_unsupported' } }) }), billing(), TODAY))
      .toEqual({ upgrade: false, storage: false, renewal: true, blocked: { why: 'lines_unsupported', date: null } });
    // billing off: nothing to buy here (no billing view)
    expect(planActions(view({ billingEnabled: false }), null, TODAY)).toEqual({ upgrade: false, storage: false, renewal: false, blocked: null });
  });

  it('the storage facts: used of the limit, the plan\'s and the packs\' parts, the level (90 % warns, 100 % full)', () => {
    const ps = planState({ addons: [row(2)], learningStorage: { usedBytes: 13.5 * GiB, limitBytes: 15 * GiB, baseBytes: 5 * GiB, addonBytes: 10 * GiB } });
    expect(storageFacts(ps)).toMatchObject({ packs: 2, ratio: 0.9, level: 'warn' });
    expect(storageFacts({ ...ps, learningStorage: { ...ps.learningStorage!, usedBytes: 15 * GiB } })?.level).toBe('full');
    expect(storageFacts({ ...ps, learningStorage: { ...ps.learningStorage!, usedBytes: GiB } })?.level).toBe('ok');
    expect(storageFacts(planState())).toBeNull();
  });
});

describe('«باقتك»: the statements', () => {
  const keys = (v: CenterSubscriptionView) => planNotes(v, [BASIC, LEARNING], TODAY).map((n) => n.key.replace('subscription.plans.notes.', ''));

  it('a trial paid early: the plan and the packs start when the trial ends', () => {
    const v = view({ state: 'trialing', plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      entitlements: ON, pendingPlan: { code: 'learning', name: LEARNING.name, from: '2026-11-25' }, addons: [row(0, { pendingQuantity: 2, pendingFrom: '2026-11-25' })],
    }) });
    const notes = planNotes(v, [BASIC, LEARNING], TODAY);
    expect(notes.map((n) => n.key)).toEqual(['subscription.plans.notes.pendingTrial', 'subscription.plans.notes.pendingPacks']);
    expect(notes[0]).toMatchObject({ params: { date: '2026-11-25' }, plan: LEARNING.name });
    expect(notes[1]).toMatchObject({ params: { date: '2026-11-25' }, packs: 2 });
    // its first day has come (before the tick): nothing pending is said any more
    expect(planNotes(v, [BASIC, LEARNING], '2026-11-25')).toEqual([]);
  });

  it('the renewal: Learning → Basic warns «التعلّم» stops; Basic → Learning says it; packs leaving / coming', () => {
    const learning = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, nextPlan: { code: 'standard', name: BASIC.name }, addons: [row(2, { nextQuantity: 0 })] }) });
    expect(keys(learning)).toEqual(['nextPlanStops', 'packsLeaving']);
    expect(planNotes(learning, [BASIC, LEARNING], TODAY)[0]).toMatchObject({ tone: 'warn', params: { date: '2026-12-01' }, plan: BASIC.name });
    expect(keys(view({ planState: planState({ nextPlan: { code: 'learning', name: LEARNING.name } }) }))).toEqual(['nextPlan']);
    expect(keys(view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, addons: [row(1, { nextQuantity: 3 })] }) }))).toEqual(['packsComing']);
    // a cancellation scheduled: no renewal, so nothing about it
    expect(keys({ ...learning, cancelAtPeriodEnd: true })).toEqual([]);
  });

  it('the grace: «يستمر التعلّم في باقتك حتى …» (chosen for the renewal: said so), and after it ended', () => {
    const grace = { learning: true, video: true, source: { learning: 'grace' as const, video: 'grace' as const }, graceUntil: '2026-11-30' };
    expect(keys(view({ planState: planState({ entitlements: grace, learningGraceUntil: '2026-11-30' }) }))).toEqual(['grace']);
    expect(keys(view({ planState: planState({ entitlements: grace, learningGraceUntil: '2026-11-30', nextPlan: { code: 'learning', name: LEARNING.name } }) })))
      .toEqual(['nextPlan', 'graceChosen']);
    expect(keys(view({ planState: planState({ learningGraceUntil: '2026-11-10' }) }))).toEqual(['graceEnded']);
    // F2: a trial's grace (the «حسب الباقة» switch's notice to a trial on the Basic plan) is chosen at the checkout
    expect(keys(view({ state: 'trialing', currentPeriodEnd: null, planState: planState({ entitlements: grace, learningGraceUntil: '2026-11-30' }) }))).toEqual(['graceTrial']);
    // F2: «حسب الباقة» OFF — every center has «التعلّم»: a running grace is a minimum («على الأقل»), never a stop; an
    // ended one is not announced; the Learning plan chosen for the renewal: nothing to say
    const off = (patch: Partial<SaasCenterPlanState>) => view({ planState: planState({ learningByPlan: false, ...patch }) });
    expect(keys(off({ learningGraceUntil: '2026-11-30' }))).toEqual(['graceAtLeast']);
    expect(planNotes(off({ learningGraceUntil: '2026-11-30' }), [BASIC, LEARNING], TODAY)[0]).toMatchObject({ tone: 'info', params: { date: '2026-11-30' } });
    expect(keys(off({ learningGraceUntil: TODAY }))).toEqual(['graceAtLeast']);
    expect(keys(off({ learningGraceUntil: '2026-11-10' }))).toEqual([]);
    expect(keys(off({ learningGraceUntil: null }))).toEqual([]);
    expect(keys(off({ learningGraceUntil: '2026-11-30', nextPlan: { code: 'learning', name: LEARNING.name } }))).toEqual(['nextPlan']);
    // re-review #2: a trial (no paid period) chooses «عند الاشتراك», not «عند التجديد» — with the switch OFF too
    expect(keys(view({ state: 'trialing', currentPeriodEnd: null, planState: planState({ learningByPlan: false, learningGraceUntil: '2026-11-30' }) }))).toEqual(['graceAtLeastTrial']);
    expect(keys(view({ state: 'past_due', currentPeriodEnd: null, planState: planState({ entitlements: grace, learningGraceUntil: '2026-11-30' }) }))).toEqual(['graceTrial']);
  });

  it('a full storage: nothing deleted, uploads refused until it fits', () => {
    const v = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, learningStorage: { usedBytes: 5 * GiB, limitBytes: 5 * GiB, baseBytes: 5 * GiB, addonBytes: 0 } }) });
    expect(keys(v)).toEqual(['storageFull']);
  });
});

describe('the change dialog (prorated, now) and the renewal choice', () => {
  const learning = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON, addons: [row(1)] }) });

  it('the upgrade keeps the packs; «زيادة المساحة» starts at one more; the request carries the WHOLE quantity', () => {
    expect(changeDraftOf(view(), 'upgrade', 20)).toEqual({ planCode: 'learning', packs: 0 });
    expect(changeDraftOf(learning, 'storage', 20)).toEqual({ planCode: 'learning', packs: 2 });
    expect(changeDraftOf(view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ addons: [row(20)] }) }), 'storage', 20).packs).toBe(20);
    expect(changeRequest({ planCode: 'learning', packs: 2 })).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    expect(changeRequest({ planCode: 'learning', packs: 2 }, 320)).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: 320 });
  });

  it('a change that costs nothing for the days left (nothing_to_change on an asked change) offers the renewal; the packs in force set back do not', () => {
    const none = { available: false, blockedBy: 'nothing_to_change' as const };
    // Basic → Learning at an equal price, or a difference that rounds to 0.00
    expect(zeroTotalChange(none, { planCode: 'learning', packs: 0 }, view())).toBe(true);
    // one more pack on the Learning plan
    expect(zeroTotalChange(none, { planCode: 'learning', packs: 2 }, learning)).toBe(true);
    // the packs set back to those in force: «اختيارك مطبّق بالفعل»
    expect(zeroTotalChange(none, { planCode: 'learning', packs: 1 }, learning)).toBe(false);
    // any other refusal, an available quote, no quote yet
    expect(zeroTotalChange({ available: false, blockedBy: 'renewal_paid' }, { planCode: 'learning', packs: 2 }, learning)).toBe(false);
    expect(zeroTotalChange({ available: true, blockedBy: null }, { planCode: 'learning', packs: 2 }, learning)).toBe(false);
    expect(zeroTotalChange(null, { planCode: 'learning', packs: 2 }, learning)).toBe(false);
  });

  it('409 change_quote_changed carries the fresh quote (anything else: none)', () => {
    const quote = { available: true, blockedBy: null, periodStart: TODAY, periodEnd: '2026-11-30', lines: [], totalGross: 183.33, renewalReoffered: false, after: { planCode: 'learning', addons: {}, learningStorageBytes: null } };
    expect(changedQuote(new HttpErrorResponse({ status: 409, error: { code: 'change_quote_changed', details: { quote } } }))).toEqual(quote);
    expect(changedQuote(new HttpErrorResponse({ status: 409, error: { code: 'change_quote_changed' } }))).toBeNull();
    expect(changedQuote(new HttpErrorResponse({ status: 409, error: { code: 'plan_change_blocked', details: { quote } } }))).toBeNull();
  });

  it('the renewal draft: the scheduled plan / period / packs, else those in force; Basic sends no packs', () => {
    expect(renewalDraftOf(learning)).toEqual({ planCode: 'learning', period: 'month', packs: 1 });
    const scheduled = view({ nextPeriod: 'year', plan: { code: 'learning', name: LEARNING.name }, planState: planState({ nextPlan: { code: 'standard', name: BASIC.name }, addons: [row(2, { nextQuantity: 0 })] }) });
    expect(renewalDraftOf(scheduled)).toEqual({ planCode: 'standard', period: 'year', packs: 0 });
    expect(renewalRequest({ planCode: 'standard', period: 'year', packs: 3 }, [BASIC, LEARNING], PACK)).toEqual({ planCode: 'standard', period: 'year', addons: { [SAAS_STORAGE_ADDON]: 0 } });
    expect(renewalRequest({ planCode: 'learning', period: 'month', packs: 3 }, [BASIC, LEARNING], PACK)).toEqual({ planCode: 'learning', period: 'month', addons: { [SAAS_STORAGE_ADDON]: 3 } });
    expect(sameRenewal({ planCode: 'learning', period: 'month', packs: 1 }, renewalDraftOf(learning))).toBe(true);
  });

  it('re-review N1: back to a plan that holds the packs, the dialog proposes the packs held (the 0 was the earlier plan\'s), never an explicit 0', () => {
    // Learning + 3 packs whose renewal was set to Basic (next_quantity forced to 0): the dialog opens on Basic, 0 packs
    const downgraded = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      nextPlan: { code: 'standard', name: BASIC.name }, addons: [row(3, { nextQuantity: 0 })],
    }) });
    const d = renewalDraftOf(downgraded);
    expect(d).toEqual({ planCode: 'standard', period: 'month', packs: 0 });
    const back = renewalDraftForPlan(downgraded, d, 'learning', [BASIC, LEARNING], PACK);
    expect(back).toEqual({ planCode: 'learning', period: 'month', packs: 3 });
    expect(renewalRequest(back, [BASIC, LEARNING], PACK)).toEqual({ planCode: 'learning', period: 'month', addons: { [SAAS_STORAGE_ADDON]: 3 } });
    // the packs paid ahead (pending) are the ones held
    const prepaid = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      nextPlan: { code: 'standard', name: BASIC.name }, addons: [row(1, { nextQuantity: 0, pendingQuantity: 4, pendingFrom: '2026-12-01' })],
    }) });
    expect(renewalDraftForPlan(prepaid, renewalDraftOf(prepaid), 'learning', [BASIC, LEARNING], PACK).packs).toBe(4);
    // a choice the owner made on a plan that holds the packs stays as it is; to a plan without them: kept in the draft (sent as 0)
    expect(renewalDraftForPlan(downgraded, { planCode: 'learning', period: 'month', packs: 1 }, 'learning', [BASIC, LEARNING], PACK).packs).toBe(1);
    expect(renewalDraftForPlan(downgraded, { planCode: 'learning', period: 'month', packs: 2 }, 'standard', [BASIC, LEARNING], PACK)).toEqual({ planCode: 'standard', period: 'month', packs: 2 });
    // nothing held: 0 stays 0
    const none = view({ plan: { code: 'standard', name: BASIC.name }, planState: planState({ addons: [] }) });
    expect(renewalDraftForPlan(none, renewalDraftOf(none), 'learning', [BASIC, LEARNING], PACK).packs).toBe(0);
  });

  it('review 2: during a period paid ahead the renewal draft is the pending plan (what the renewal after it bills), not the trial\'s', () => {
    // a Learning trial that prepaid Basic: the period starting at the trial's end is Basic
    const prepaid = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      pendingPlan: { code: 'standard', name: BASIC.name, from: '2026-11-24' }, addons: [row(0, { pendingQuantity: 0, pendingFrom: '2026-11-24' })],
    }) });
    expect(renewalDraftOf(prepaid)).toEqual({ planCode: 'standard', period: 'month', packs: 0 });
    // a renewal chosen after it still wins
    const chosen = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      pendingPlan: { code: 'standard', name: BASIC.name, from: '2026-11-24' }, nextPlan: { code: 'learning', name: LEARNING.name },
    }) });
    expect(renewalDraftOf(chosen).planCode).toBe('learning');
  });

  it('the warnings: Basic stops «التعلّم»; fewer packs than the files need (the base kept when the plan stays)', () => {
    const used = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({
      entitlements: ON, addons: [row(2)], learningStorage: { usedBytes: 12 * GiB, limitBytes: 15 * GiB, baseBytes: 5 * GiB, addonBytes: 10 * GiB },
    }) });
    expect(renewalWarnings(used, { planCode: 'learning', period: 'month', packs: 2 }, [BASIC, LEARNING], PACK)).toEqual({ learningStops: false, overLimit: null });
    expect(renewalWarnings(used, { planCode: 'learning', period: 'month', packs: 1 }, [BASIC, LEARNING], PACK)).toEqual({ learningStops: false, overLimit: { usedBytes: 12 * GiB, limitBytes: 10 * GiB } });
    expect(renewalWarnings(used, { planCode: 'standard', period: 'month', packs: 0 }, [BASIC, LEARNING], PACK)).toEqual({ learningStops: true, overLimit: null });
    // a center's own base (an override of 8 GB) is kept while the plan stays
    const own = { ...used, planState: { ...used.planState!, learningStorage: { usedBytes: 12 * GiB, limitBytes: 18 * GiB, baseBytes: 8 * GiB, addonBytes: 10 * GiB } } };
    expect(renewalWarnings(own, { planCode: 'learning', period: 'month', packs: 1 }, [BASIC, LEARNING], PACK).overLimit).toBeNull();
    // Basic in its grace choosing Learning: the Learning plan's 5 GB + the packs chosen
    const grace = view({ planState: planState({ entitlements: { ...ON, source: { learning: 'grace', video: 'grace' } }, learningStorage: { usedBytes: 7 * GiB, limitBytes: 5 * GiB, baseBytes: 5 * GiB, addonBytes: 0 } }) });
    expect(renewalWarnings(grace, { planCode: 'learning', period: 'month', packs: 0 }, [BASIC, LEARNING], PACK).overLimit).toEqual({ usedBytes: 7 * GiB, limitBytes: 5 * GiB });
    expect(renewalWarnings(grace, { planCode: 'learning', period: 'month', packs: 1 }, [BASIC, LEARNING], PACK).overLimit).toBeNull();
  });

  it('the renewal price: the plan + the packs for the period (none on Basic)', () => {
    expect(renewalTotal({ planCode: 'learning', period: 'month', packs: 1 }, [BASIC, LEARNING], PACK)).toBe(1790);
    expect(renewalTotal({ planCode: 'learning', period: 'year', packs: 2 }, [BASIC, LEARNING], PACK)).toBe(19400);
    expect(renewalTotal({ planCode: 'standard', period: 'year', packs: 2 }, [BASIC, LEARNING], PACK)).toBe(11400);
  });
});

describe('the learning pages\' upsell target and the page intent', () => {
  it('owner: a pack (Learning), the upgrade (Basic in its grace), the checkout (a trial), contact (founding)', () => {
    const learning = view({ plan: { code: 'learning', name: LEARNING.name }, planState: planState({ entitlements: ON }) });
    expect(storageUpsell(learning)).toBe('storage');
    expect(storageUpsell(view())).toBe('upgrade');
    expect(storageUpsell(view({ state: 'trialing' }))).toBe('checkout');
    expect(storageUpsell(view({ billingMode: 'free' }))).toBe('contact');
    expect(storageUpsell(view({ planState: undefined }))).toBe('page');
    expect(storageUpsell(null)).toBe('page');
    expect(quotaUpsellTarget('addon', null)).toBe('storage');
    // the second review (F2 item 6): from a refusal, the upgrade alone frees nothing (Basic's 5 GB = the Learning plan's)
    expect(quotaUpsellTarget('upgrade', null)).toBe('upgradeStorage');
    expect(quotaUpsellTarget('upgrade', view())).toBe('upgradeStorage');
    expect(quotaUpsellTarget(undefined, view())).toBe('upgradeStorage');
    expect(upsellQuery('upgradeStorage')).toEqual({ change: 'upgrade-storage' });
    expect(pageIntent('upgrade-storage')).toBe('upgradeStorage');
    expect(changeDraftOf(view(), 'upgrade', 20, { morePacks: true })).toEqual({ planCode: 'learning', packs: 1 });
    expect(changeDraftOf(view(), 'upgrade', 0, { morePacks: true })).toEqual({ planCode: 'learning', packs: 0 }); // no pack sold
    // out of standing (a lapsed never-paid trial, locked…): the checkout chooses the plan and the packs again
    const lapsed = view({ state: 'past_due', currentPeriodEnd: null, currentPeriodStart: null, plan: { code: 'learning', name: LEARNING.name } });
    expect(storageUpsell(lapsed)).toBe('checkout');
    expect(quotaUpsellTarget('upgrade', lapsed)).toBe('checkout');
    expect(storageUpsell(view({ state: 'locked' }))).toBe('checkout');
    expect(storageUpsell(view({ state: 'past_due' }))).toBe('upgrade'); // the payment grace after a paid period
    expect(quotaUpsellTarget('contact', learning)).toBe('contact');
    expect(quotaUpsellTarget('addon', view({ state: 'trialing' }))).toBe('checkout');
    expect(quotaUpsellTarget(undefined, learning)).toBe('storage');
    expect(upsellQuery('storage')).toEqual({ change: 'storage' });
    expect(upsellQuery('upgrade')).toEqual({ change: 'upgrade' });
    expect(upsellQuery('checkout')).toBeNull();
    expect(pageIntent('renewal')).toBe('renewal');
    expect(pageIntent('storage')).toBe('storage');
    expect(pageIntent('<script>')).toBeNull();
    expect(pageIntent(null)).toBeNull();
  });
});

describe('the refusals of the Phase 10 endpoints in the page\'s words', () => {
  const err = (code: string, details?: Record<string, unknown>) => new HttpErrorResponse({ status: 409, error: { code, details } });

  it('plan_change_blocked / renewal_choice_blocked name their reason; the rest their code; they reload but a bad pack count', () => {
    expect(planErrorKey(err('plan_change_blocked', { why: 'renewal_paid' }))).toBe('subscription.plans.blocked.renewal_paid');
    expect(planErrorKey(err('plan_change_blocked', { why: 'nonsense' }))).toBe('subscription.errors.plan_change_blocked');
    expect(planErrorKey(err('renewal_choice_blocked', { why: 'payment_in_progress' }))).toBe('subscription.plans.renewalBlocked.payment_in_progress');
    expect(planErrorKey(err('lines_unsupported'))).toBe('subscription.errors.lines_unsupported');
    expect(planErrorKey(err('change_order_stale'))).toBe('subscription.errors.change_order_stale');
    expect(planErrorKey(err('owner_only'))).toBeNull();
    expect(billingErrorText(err('plan_change_blocked', { why: 'payment_in_progress' }))).toEqual({ key: 'subscription.plans.blocked.payment_in_progress', reload: true });
    expect(billingErrorText(err('addon_quantity_invalid', { max: 20 }))).toEqual({ key: 'subscription.errors.addon_quantity_invalid', reload: false });
    // Phase 9's mapping unchanged
    expect(billingErrorText(err('payment_pending'))).toEqual({ key: 'subscription.errors.payment_pending', reload: true });
  });
});

describe('the grace banner (Phase 10, the shell)', () => {
  const grace = (until: string, patch: Partial<SaasCenterPlanState> = {}) => view({
    planState: planState({ entitlements: { learning: true, video: true, source: { learning: 'grace', video: 'grace' }, graceUntil: until }, learningGraceUntil: until, ...patch }),
  });
  const owner = (v: CenterSubscriptionView) => subscriptionBanner({ isPlatform: false, access: 'full', isOwner: true, view: v, today: TODAY });

  it('the last 14 days of the grace: info (dismissible), the last 3 warn; «اختيار الباقة» → the renewal choice', () => {
    expect(owner(grace('2026-12-03'))).toBeNull(); // 14 days away
    expect(owner(grace('2026-12-02'))).toEqual({
      kind: 'learningGrace', text: 'learningGraceUntil', tone: 'info', days: null, date: '2026-12-02', action: { kind: 'route', label: 'plan' }, dismissible: true,
    });
    expect(owner(grace('2026-11-21'))).toMatchObject({ tone: 'warn', dismissible: false });
    expect(owner(grace(TODAY))).toMatchObject({ tone: 'warn', date: TODAY });
  });

  it('nothing once the Learning plan is chosen (renewal or paid ahead), when cancelling, for staff, without planState', () => {
    expect(owner(grace('2026-11-25', { nextPlan: { code: 'learning', name: LEARNING.name } }))).toBeNull();
    expect(owner(grace('2026-11-25', { pendingPlan: { code: 'learning', name: LEARNING.name, from: '2026-12-01' } }))).toBeNull();
    expect(owner({ ...grace('2026-11-25'), cancelAtPeriodEnd: true })).toBeNull();
    expect(subscriptionBanner({ isPlatform: false, access: 'full', isOwner: false, view: grace('2026-11-25'), today: TODAY })).toBeNull();
    expect(owner(view({ planState: undefined }))).toBeNull();
    // an active center without the grace: no banner, as before
    expect(owner(view())).toBeNull();
  });
});

describe('formats: storage sizes and the counted nouns (docs/ARABIC-STYLE.md rule 10)', () => {
  it('GiB with one decimal; MB below 1 GB', () => {
    expect(storageText(5 * GiB, 'ar')).toBe('5 جيجابايت');
    expect(storageText(5 * GiB, 'en')).toBe('5 GB');
    expect(storageText(9.6 * GiB, 'en')).toBe('9.6 GB');
    expect(storageText(512 * 1024 ** 2, 'ar')).toBe('512 ميجابايت');
    expect(storageText(0, 'en')).toBe('0 GB');
    expect(storageText(5 * GiB, 'ar', 'arab')).toBe('٥ جيجابايت');
  });

  it('packs: «بدون مساحة إضافية»، «حزمة واحدة»، «حزمتان»، «3 حزم»، «11 حزمة»; days: «12 يومًا»', () => {
    expect(countedKey('packs', 0, 'ar')).toBe('subscription.plans.packs.none');
    expect(countedKey('packs', 1, 'ar')).toBe('subscription.plans.packs.one');
    expect(countedKey('packs', 2, 'ar')).toBe('subscription.plans.packs.two');
    expect(countedKey('packs', 3, 'ar')).toBe('subscription.plans.packs.few');
    expect(countedKey('packs', 11, 'ar')).toBe('subscription.plans.packs.many');
    expect(countedKey('days', 12, 'ar')).toBe('subscription.plans.days.many');
    expect(countedKey('packs', 2, 'en')).toBe('subscription.plans.packs.other');
  });
});

describe('the words exist in both languages (subscription, learning, signup scopes)', () => {
  it('every key the Phase 10 code names, every block and refusal, the counted forms', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    const dir = new URL('.', import.meta.url);
    const mine = ['plans.view.ts', 'plan-state.card.ts', 'plan-picker.ts', 'change.dialog.ts', 'renewal.dialog.ts', 'lines.list.ts', 'checkout.card.ts', 'open-order.card.ts',
      'subscription.actions.ts', 'invoices.list.ts', 'plan-format.ts'];
    const literal = new Set<string>();
    for (const f of mine) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/'subscription\.(plans\.[A-Za-z0-9_.]+[A-Za-z0-9_])'/g)) literal.add(m[1]!);
    expect(literal.size).toBeGreaterThan(60);
    const forms = ['one', 'two', 'few', 'many', 'other'];
    const sub = [
      ...[...literal].filter((k) => !k.endsWith('.')),
      ...SAAS_CHANGE_BLOCKS.map((b) => `plans.blocked.${b}`), ...SAAS_RENEWAL_BLOCKS.map((b) => `plans.renewalBlocked.${b}`),
      // learning_grace_invalid / learning_grace_too_far are the console's (W2, platform scope)
      ...Object.keys(SAAS_PLAN_ERRORS).filter((c) => c !== 'learning_grace_invalid' && c !== 'learning_grace_too_far').map((c) => `errors.${c}`), ...forms.map((f) => `plans.packs.${f}`), 'plans.packs.none', ...forms.map((f) => `plans.days.${f}`),
      'kinds.change', 'banner.learningGraceUntil', 'banner.plan',
      // re-review #2: the storage hint names the cases where an original counts
      'plans.storage.hint',
    ];
    const lrnFiles = readdirSync(new URL('../learning/', dir)).filter((f: string) => /^lrn-(quota|storage-upsell)\.ts$/.test(f));
    const lrn = new Set<string>(['overview.source.addon']);
    for (const f of lrnFiles) for (const m of readFileSync(new URL(`../learning/${f}`, dir), 'utf8').matchAll(/'learning\.((?:storage)\.[A-Za-z0-9_.]+)'/g)) lrn.add(m[1]!);
    expect(lrn.size).toBeGreaterThan(6);
    const signup = ['summary.trialLearning', 'summary.includesLearning', 'summary.includesBasic', 'summary.choose', 'summary.defaultPlan'];
    for (const lang of ['ar', 'en']) {
      const load = (scope: string) => JSON.parse(readFileSync(new URL(`../../../../public/i18n/${scope}/${lang}.json`, import.meta.url), 'utf8'));
      const s = load('subscription');
      for (const k of sub) expect(get(s, k), `${lang}: subscription.${k}`).toEqual(expect.any(String));
      const l = load('learning');
      for (const k of lrn) expect(get(l, k), `${lang}: learning.${k}`).toEqual(expect.any(String));
      const g = load('signup');
      for (const k of signup) expect(get(g, k), `${lang}: signup.${k}`).toEqual(expect.any(String));
      // the owner's words (decision 10, the plan's §2): the day changes become possible
      if (lang === 'ar') expect(get(s, 'plans.blocked.renewal_paid')).toContain('يمكنك الترقية أو إضافة مساحة بدءًا من {{date}}');
      // re-review #2: the original counts when its processing never started within 7 days, or failed (a full storage too)
      expect(get(s, 'plans.storage.hint')).toContain(lang === 'ar' ? '7 أيام' : '7 days');
      // the grace is never «فترة السماح» (that is the payment grace «مهلة السداد»)
      if (lang === 'ar') expect(JSON.stringify(s.plans)).not.toContain('فترة السماح');
    }
  });
});
