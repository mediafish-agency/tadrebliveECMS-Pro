import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import type { CenterSubscriptionView, SaasCenterBillingView, SaasInvoiceDto, SaasOrderDto } from '@ecms/shared';
import {
  CART_NOTES, INVOICE_STATE_TONE, billingErrorText, billingPanel, checkoutBlockKey, checkoutOffer, defaultPeriod, isPayUrl, liveOrder, periodChangeable,
  periodOptions, referenceActive, statusNotice,
} from './billing.view';
import { detailsRequest, governorateCode, governorateText } from './billing-details.form';
import { groupReference } from './open-invoice.card';

const TODAY = '2026-10-10';

function view(patch: Partial<CenterSubscriptionView> = {}): CenterSubscriptionView {
  return {
    state: 'trialing', access: 'full', plan: { code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional' } }, billingMode: 'invoice', period: null,
    trialEndsAt: '2026-10-24', currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null, cancelAtPeriodEnd: false,
    daysLeft: 14, billingEnabled: true, contactWhatsApp: '201012345678', currentPeriodStart: null, nextPeriod: null, cancellable: false, ...patch,
  };
}

function invoice(patch: Partial<SaasInvoiceDto> = {}): SaasInvoiceDto {
  return {
    ref: '0b5c2e1a-3c1d-4f5e-9a7b-1c2d3e4f5a6b', number: 'SUB-2026-000001', odooName: 'ECMS/2026/00001', kind: 'initial', state: 'open', period: 'month',
    periodStart: '2026-10-24', periodEnd: '2026-11-23', amountGross: 1140, amountTotal: 1140, amountResidual: 1140, currency: 'EGP', invoiceDate: TODAY,
    dueDate: TODAY, paidAt: null, pendingReference: null, cancelReason: null, payable: true, pdfUrl: 'https://odoo.example/my/invoices/1?access_token=x',
    createdAt: '2026-10-10T10:00:00Z', ...patch,
  };
}

function billing(patch: Partial<SaasCenterBillingView> = {}, checkout: Partial<SaasCenterBillingView['checkout']> = {}): SaasCenterBillingView {
  return {
    environment: 'test',
    checkout: {
      available: true, blockedBy: null, periodStart: '2026-10-24',
      periods: [{ period: 'month', amountGross: 1140, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }], ...checkout,
    },
    details: null, openInvoice: null, invoices: [], payMethods: ['card', 'pay_at_fawry'], mode: 'invoice', openOrder: null, cart: null, ...patch,
  };
}

describe('billingPanel: the one action area of the page', () => {
  it('billing OFF keeps Phase 1: «التواصل معنا» while a subscription is due, nothing when active or founding', () => {
    expect(billingPanel(view({ billingEnabled: false }), null)).toBe('contact');
    expect(billingPanel(view({ billingEnabled: false, state: 'past_due' }), billing())).toBe('contact');
    expect(billingPanel(view({ billingEnabled: false, state: 'active' }), null)).toBe('none');
    expect(billingPanel(view({ billingMode: 'free', state: 'active' }), billing())).toBe('none');
  });

  it('billing ON: the checkout (also when only the details are missing), the open invoice first, else why not', () => {
    expect(billingPanel(view(), null)).toBe('none'); // still loading
    expect(billingPanel(view(), billing())).toBe('checkout');
    expect(billingPanel(view(), billing({}, { available: false, blockedBy: 'details_required' }))).toBe('checkout');
    expect(billingPanel(view(), billing({ openInvoice: invoice() }))).toBe('invoice');
    expect(billingPanel(view(), billing({ openInvoice: invoice({ state: 'pending', payable: false }) }))).toBe('invoice');
    for (const block of ['billing_disabled', 'kill_switch', 'billing_not_ready', 'test_tenant_only', 'price_not_set', 'plan_not_billable'] as const) {
      expect(billingPanel(view(), billing({}, { available: false, blockedBy: block })), block).toBe('blocked');
    }
  });

  it('an active subscription renews by itself: nothing, unless its renewal invoice is open', () => {
    const active = view({ state: 'active', currentPeriodEnd: '2026-11-24', trialEndsAt: null });
    expect(billingPanel(active, billing())).toBe('none');
    expect(billingPanel(active, billing({ openInvoice: invoice({ kind: 'renewal' }) }))).toBe('invoice');
  });

  it('read-only, cancelled and locked centers pay through the checkout (the reactivation)', () => {
    for (const state of ['past_due', 'read_only', 'cancelled', 'locked', 'ended'] as const) expect(billingPanel(view({ state }), billing()), state).toBe('checkout');
  });

  it('checkoutBlockKey names the reason', () => {
    expect(checkoutBlockKey('test_tenant_only')).toBe('subscription.blocked.test_tenant_only');
    expect(checkoutBlockKey(null)).toBe('subscription.blocked.billing_disabled');
  });
});

describe('periods: the prices, the yearly saving, the default choice, the change before payment', () => {
  it('monthly then yearly with the saving against 12 months and the price per month', () => {
    expect(periodOptions(billing())).toEqual([
      { period: 'month', amountGross: 1140, savingPct: 0, perMonth: null },
      { period: 'year', amountGross: 11400, savingPct: 17, perMonth: 950 },
    ]);
    expect(periodOptions(billing({}, { periods: [{ period: 'year', amountGross: 11400, currency: 'EGP' }] }))).toEqual([
      { period: 'year', amountGross: 11400, savingPct: 0, perMonth: 950 },
    ]);
    expect(periodOptions(null)).toEqual([]);
  });

  it('the default: the open invoice\'s period, else the subscription\'s, else monthly', () => {
    const opts = periodOptions(billing());
    expect(defaultPeriod(opts, { period: null }, null)).toBe('month');
    expect(defaultPeriod(opts, { period: 'year' }, null)).toBe('year');
    expect(defaultPeriod(opts, { period: 'month' }, invoice({ period: 'year' }))).toBe('year');
    expect(defaultPeriod(opts.slice(1), { period: 'month' }, null)).toBe('year'); // monthly not offered
    expect(defaultPeriod([], { period: 'month' }, null)).toBeNull();
  });

  it('only an unpaid initial / reactivation invoice without a pending payment may change its period', () => {
    expect(periodChangeable(invoice(), billing())).toBe(true);
    expect(periodChangeable(invoice({ kind: 'reactivation' }), billing())).toBe(true);
    expect(periodChangeable(invoice({ kind: 'renewal' }), billing())).toBe(false);
    expect(periodChangeable(invoice({ state: 'pending' }), billing())).toBe(false);
    expect(periodChangeable(invoice({ pendingReference: { method: 'pay_at_fawry', reference: '123456789', expiresAt: null } }), billing())).toBe(false);
    expect(periodChangeable(invoice(), billing({}, { available: false, blockedBy: 'invoice_open' }))).toBe(false);
    expect(periodChangeable(invoice(), billing({}, { periods: [{ period: 'month', amountGross: 1140, currency: 'EGP' }] }))).toBe(false);
    expect(periodChangeable(null, billing())).toBe(false);
  });
});

describe('the pay page and the reference', () => {
  it('isPayUrl: an absolute http(s) URL only (a top-level navigation, never script or data)', () => {
    expect(isPayUrl('https://api.tadreb.live/ecms/pay/17?access_token=abc')).toBe(true);
    expect(isPayUrl('http://127.0.0.1:3426/ecms/pay/1201?access_token=aa')).toBe(true);
    for (const u of ['javascript:alert(1)', 'data:text/html,x', '/ecms/pay/1', '//evil.example/x', '', null, undefined, 'https://a b']) expect(isPayUrl(u), String(u)).toBe(false);
  });

  it('referenceActive: a pending reference blocks until it expires', () => {
    const now = Date.parse('2026-10-10T12:00:00Z');
    expect(referenceActive(invoice(), now)).toBe(false);
    expect(referenceActive(invoice({ pendingReference: { method: 'pay_at_fawry', reference: '1', expiresAt: '2026-10-11T12:00:00Z' } }), now)).toBe(true);
    expect(referenceActive(invoice({ pendingReference: { method: 'pay_at_fawry', reference: '1', expiresAt: '2026-10-10T11:00:00Z' } }), now)).toBe(false);
    expect(referenceActive(invoice({ pendingReference: { method: 'wallet', reference: null, expiresAt: null } }), now)).toBe(true);
  });

  it('groupReference: groups of three to read out at the outlet, a lone last digit joins the group before', () => {
    expect(groupReference('987654321')).toBe('987 654 321');
    expect(groupReference('9876543210')).toBe('987 654 3210');
    expect(groupReference('98765432101')).toBe('987 654 321 01');
    expect(groupReference(' 987 654 321 ')).toBe('987 654 321');
    expect(groupReference('ABC-123')).toBe('ABC-123');
    expect(groupReference('12345')).toBe('12345');
  });

  it('invoice state chips: open warns, paid is positive, a failed issue is negative', () => {
    expect(INVOICE_STATE_TONE).toEqual({ pending: 'info', open: 'warning', paid: 'positive', cancelled: 'neutral', credited: 'neutral', failed: 'negative' });
  });
});

function order(patch: Partial<SaasOrderDto> = {}): SaasOrderDto {
  return {
    ref: 'o1', number: 'ORD-2026-000012', kind: 'initial', state: 'awaiting_payment', period: 'month', periodStart: '2026-10-24', periodEnd: '2026-11-23',
    dueDate: '2026-10-24', amountGross: 1140, amountUntaxed: 1000, amountTax: 140, currency: 'EGP', method: null, attemptNo: 0, attempt: null, payable: true,
    paymentInProgress: false, expiresAt: null, paidAt: null, cancelReason: null, invoice: null, createdAt: '2026-10-10T10:00:00Z', ...patch,
  };
}
const cartBilling = (patch: Partial<SaasCenterBillingView> = {}, cart: Partial<NonNullable<SaasCenterBillingView['cart']>> = {}) =>
  billing({ mode: 'cart', openOrder: null, cart: { available: true, blockedBy: null, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'], cardEntry: 'fawry_plugin', ...cart }, ...patch });

describe('cart mode (docs/CART-PAYMENTS-PLAN.md §C): the open order, the offer, the wording', () => {
  it('the live order is the action area (a renewal too, on an active subscription); a settled one is not', () => {
    expect(billingPanel(view(), cartBilling({ openOrder: order() }))).toBe('order');
    expect(billingPanel(view(), cartBilling({ openOrder: order({ state: 'pending', paymentInProgress: true }) }))).toBe('order');
    const active = view({ state: 'active', currentPeriodEnd: '2026-11-24', trialEndsAt: null });
    expect(billingPanel(active, cartBilling({ openOrder: order({ kind: 'renewal', state: 'draft' }) }))).toBe('order');
    expect(billingPanel(active, cartBilling())).toBe('none');
    expect(billingPanel(view(), cartBilling({ openOrder: order({ state: 'cancelled' }) }))).toBe('checkout');
    expect(liveOrder(cartBilling({ openOrder: order({ state: 'paid' }) }))).toBeNull();
    // invoice mode never reads an order (exactly as before)
    expect(billingPanel(view(), billing({ mode: 'invoice', openOrder: order() }))).toBe('checkout');
    expect(liveOrder(billing({ mode: 'invoice', openOrder: order() }))).toBeNull();
  });

  it('the offer: cart mode reads `cart` (when sent), invoice mode `checkout`', () => {
    expect(checkoutOffer(cartBilling({}, { available: false, blockedBy: 'order_open' }))).toEqual({ available: false, blockedBy: 'order_open' });
    expect(billingPanel(view(), cartBilling({}, { available: false, blockedBy: 'details_required' }))).toBe('checkout');
    expect(billingPanel(view(), cartBilling({}, { available: false, blockedBy: 'kill_switch' }))).toBe('blocked');
    expect(checkoutOffer(billing({}, { available: false, blockedBy: 'price_not_set' }))).toEqual({ available: false, blockedBy: 'price_not_set' });
    expect(checkoutOffer(billing({ mode: 'cart', cart: null }, { available: true }))).toEqual({ available: true, blockedBy: null });
  });

  it('no invoice before the payment: the lines speak of paying (the order, the renewal), invoice mode unchanged', () => {
    const N = (v: CenterSubscriptionView, b: SaasCenterBillingView) => statusNotice(v, b, TODAY);
    expect(N(view(), cartBilling({ openOrder: order() }))?.key).toBe('subscription.notes.trialOrder');
    const afterTrial = view({ state: 'past_due', trialEndsAt: '2026-10-08', graceEndsAt: '2026-10-11' });
    expect(N(afterTrial, cartBilling({ openOrder: order() }))?.key).toBe('subscription.notes.trialEndedOrder');
    const active = view({ state: 'active', trialEndsAt: null, currentPeriodEnd: '2026-11-24' });
    expect(N(active, cartBilling())?.key).toBe('subscription.notes.activeCart');
    expect(N(active, cartBilling({ openOrder: order({ kind: 'renewal', dueDate: '2026-11-25' }) }))).toMatchObject({ key: 'subscription.notes.renewalOrder', params: { due: '2026-11-25' } });
    const afterPeriod = view({ state: 'past_due', trialEndsAt: '2026-09-01', currentPeriodEnd: '2026-10-05', graceEndsAt: '2026-10-13' });
    expect(N(afterPeriod, cartBilling())?.key).toBe('subscription.notes.pastDueCart');
    expect(N({ ...afterPeriod, graceEndsAt: null }, cartBilling())?.key).toBe('subscription.notes.pastDueNoDateCart');
    // invoice mode: the same lines as before
    expect(N(active, billing())?.key).toBe('subscription.notes.active');
    expect(N(afterPeriod, billing())?.key).toBe('subscription.notes.pastDue');
    expect(Object.keys(CART_NOTES)).toHaveLength(5);
  });

  it('the order endpoints\' refusals on the page (create, change method)', () => {
    for (const code of ['order_not_found', 'order_not_payable', 'order_state_conflict', 'payment_in_progress', 'method_unavailable', 'too_many_attempts', 'cart_mode_off', 'order_paid']) {
      expect(billingErrorText(new HttpErrorResponse({ status: 409, error: { code } })), code).toEqual({ key: `subscription.cart.errors.${code}`, reload: true });
    }
  });
});

describe('statusNotice: the line under the plan, with the exact last days (Cairo)', () => {
  const N = (v: CenterSubscriptionView, b: SaasCenterBillingView | null = billing()) => statusNotice(v, b, TODAY);

  it('billing OFF: the Phase 1 lines, unchanged', () => {
    expect(N(view({ billingEnabled: false }))?.key).toBe('subscription.trialNote');
    expect(N(view({ billingEnabled: false, state: 'past_due' }))?.key).toBe('subscription.trialEndedNote');
    expect(N(view({ billingEnabled: false, state: 'active', trialEndsAt: null }))?.key).toBe('subscription.activeNote');
    expect(N(view({ billingEnabled: false, cancelAtPeriodEnd: true, state: 'active' }))?.key).toBe('subscription.cancelAtPeriodEnd');
    expect(N(view({ billingMode: 'free', state: 'active' }))?.key).toBe('subscription.founding');
  });

  it('trialing: the trial\'s LAST day (the day before trial_ends_at); «ادفع» once an invoice waits', () => {
    expect(N(view())).toEqual({ tone: 'info', icon: '@tui.info', key: 'subscription.notes.trial', params: { date: '2026-10-23' } });
    expect(N(view(), billing({ openInvoice: invoice() }))?.key).toBe('subscription.notes.trialInvoice');
  });

  it('active: the paid period\'s last day (inclusive), the renewal invoice, a cancellation', () => {
    const active = view({ state: 'active', trialEndsAt: null, currentPeriodStart: '2026-10-25', currentPeriodEnd: '2026-11-24' });
    expect(N(active)).toMatchObject({ tone: 'ok', key: 'subscription.notes.active', params: { date: '2026-11-24' } });
    expect(N(active, billing({ openInvoice: invoice({ kind: 'renewal', dueDate: '2026-11-25' }) }))).toMatchObject({ key: 'subscription.notes.renewalOpen', params: { due: '2026-11-25' } });
    expect(N({ ...active, cancelAtPeriodEnd: true })).toMatchObject({ tone: 'warn', key: 'subscription.notes.cancelling', params: { date: '2026-11-24' } });
  });

  it('past_due: the grace\'s last day after a trial or a paid period; once it passed, «انتهت مهلة السداد»', () => {
    const afterTrial = view({ state: 'past_due', trialEndsAt: '2026-10-08', graceEndsAt: '2026-10-11', daysLeft: 1 });
    expect(N(afterTrial)).toMatchObject({ tone: 'warn', key: 'subscription.notes.trialEnded', params: { date: '2026-10-10' } });
    expect(N(afterTrial, billing({ openInvoice: invoice() }))?.key).toBe('subscription.notes.trialEndedInvoice');
    const afterPeriod = view({ state: 'past_due', trialEndsAt: '2026-09-01', currentPeriodEnd: '2026-10-05', graceEndsAt: '2026-10-13' });
    expect(N(afterPeriod)).toMatchObject({ key: 'subscription.notes.pastDue', params: { periodEnd: '2026-10-05', date: '2026-10-12' } });
    expect(N({ ...afterTrial, graceEndsAt: '2026-10-10' })?.key).toBe('subscription.notes.graceOver'); // over today: held by the enforcement
    expect(N({ ...afterTrial, graceEndsAt: null })?.key).toBe('subscription.notes.trialEndedNoDate');
  });

  it('read-only, cancelled, locked, ended', () => {
    expect(N(view({ state: 'read_only', access: 'read_only', readOnlyEndsAt: '2026-10-17' }))).toMatchObject({ tone: 'bad', key: 'subscription.notes.readOnly', params: { date: '2026-10-16' } });
    expect(N(view({ state: 'read_only', readOnlyEndsAt: '2026-10-09' }))?.key).toBe('subscription.notes.readOnlyNoDate');
    expect(N(view({ state: 'cancelled', readOnlyEndsAt: '2026-11-09' }))).toMatchObject({ tone: 'muted', key: 'subscription.notes.cancelled', params: { date: '2026-11-08' } });
    expect(N(view({ state: 'locked', access: 'billing_only', lockedEndsAt: '2026-11-09' }))).toMatchObject({ tone: 'bad', key: 'subscription.notes.locked', params: { date: '2026-11-08' } });
    expect(N(view({ state: 'ended', access: 'billing_only' }))?.key).toBe('subscription.notes.ended');
  });
});

describe('billingErrorText: every refusal in the page\'s own words', () => {
  const err = (status: number, code?: string, details?: Record<string, unknown>) =>
    new HttpErrorResponse({ status, error: code ? { code, message: { ar: 'x', en: 'x' }, ...(details ? { details } : {}) } : null });

  it('the checkout names its block (details.blockedBy)', () => {
    expect(billingErrorText(err(409, 'checkout_blocked', { blockedBy: 'test_tenant_only' }))).toEqual({ key: 'subscription.errors.blocked.test_tenant_only', reload: true });
    expect(billingErrorText(err(409, 'checkout_blocked'))).toEqual({ key: 'subscription.errors.checkout_blocked', reload: true });
  });

  it('B1\'s codes, commerce\'s billing_unavailable / owner_only', () => {
    for (const code of ['invoice_not_found', 'invoice_not_payable', 'invoice_state_conflict', 'payment_pending', 'no_pending_reference']) {
      expect(billingErrorText(err(409, code)), code).toEqual({ key: `subscription.errors.${code}`, reload: true });
    }
    for (const code of ['details_required', 'details_invalid', 'billing_unavailable', 'owner_only']) {
      expect(billingErrorText(err(422, code)), code).toEqual({ key: `subscription.errors.${code}`, reload: false });
    }
  });

  it('B3\'s cancel refusals (details.why); an unknown why keeps the general text', () => {
    for (const why of ['not_active', 'no_paid_period', 'already_cancelled', 'free_plan']) {
      expect(billingErrorText(err(409, 'subscription_override_invalid', { action: 'cancel', why })), why).toEqual({ key: `subscription.errors.cancel.${why}`, reload: true });
    }
    expect(billingErrorText(err(409, 'subscription_override_invalid', { why: 'other' }))?.key).toBe('subscription.errors.subscription_override_invalid');
  });

  it('a refused form, the network, the throttle; anything else is the API\'s own message (null)', () => {
    expect(billingErrorText(err(422, 'validation'))).toEqual({ key: 'subscription.errors.details_invalid', reload: false });
    expect(billingErrorText(new HttpErrorResponse({ status: 0 }))).toEqual({ key: 'subscription.errors.network', reload: false });
    expect(billingErrorText(err(429))).toEqual({ key: 'subscription.errors.rate_limited', reload: false });
    expect(billingErrorText(err(500, 'internal'))).toBeNull();
    expect(billingErrorText(null)).toBeNull();
  });
});

describe('«بيانات الفاتورة»: the form → the request', () => {
  const base = {
    legalName: '  مركز النخبة  ', legalNameEn: '', phone: '+201012345678', email: ' ', taxId: '', nationalId: '', governorate: null as string | null,
    city: '', street: '', lang: 'ar' as const,
  };

  it('trims, empty → null, no address when every part is empty', () => {
    expect(detailsRequest(base)).toEqual({
      legalName: 'مركز النخبة', legalNameEn: null, phone: '+201012345678', email: null, taxId: null, nationalId: null, address: null, lang: 'ar',
    });
  });

  it('the governorate goes in the invoice\'s language; digits become Latin; the tax id upper-case', () => {
    const r = detailsRequest({ ...base, governorate: 'giza', city: 'الدقي', street: '١٢ شارع التحرير', taxId: 'ab-١٢٣', nationalId: '٢٩٠٠١٠١٠١٢٣٤٥٦', lang: 'en' });
    expect(r.address).toEqual({ governorate: 'Giza', city: 'الدقي', street: '١٢ شارع التحرير' });
    expect(r.taxId).toBe('AB-123');
    expect(r.nationalId).toBe('29001010123456');
    expect(r.lang).toBe('en');
  });

  it('governorateCode / governorateText: either language or an alias, back to its code', () => {
    expect(governorateCode('الجيزة')).toBe('giza');
    expect(governorateCode('Giza')).toBe('giza');
    expect(governorateCode('giza')).toBe('giza');
    expect(governorateCode('اسكندرية')).toBe('alexandria');
    expect(governorateCode('مكان ما')).toBeNull();
    expect(governorateCode(null)).toBeNull();
    expect(governorateText('cairo', 'ar')).toBe('القاهرة');
    expect(governorateText('cairo', 'en')).toBe('Cairo');
    expect(governorateText('nowhere', 'ar')).toBeNull();
  });
});

describe('the page\'s words exist in both languages (subscription scope)', () => {
  it('every block, refusal, invoice state, kind, method, note and countdown', async () => {
    const { readFileSync } = await import('node:fs');
    const { SAAS_CHECKOUT_BLOCKS, SAAS_INVOICE_STATES, SAAS_INVOICE_KINDS, SAAS_PAYMENT_METHODS } = await import('@ecms/shared');
    const { CANCEL_REFUSALS } = await import('./billing.view');
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    const keys = [
      ...SAAS_CHECKOUT_BLOCKS.flatMap((b) => [`blocked.${b}`, `errors.blocked.${b}`]),
      ...CANCEL_REFUSALS.map((w) => `errors.cancel.${w}`),
      ...SAAS_INVOICE_STATES.map((s) => `invoiceStates.${s}`), ...SAAS_INVOICE_KINDS.map((k) => `kinds.${k}`), ...SAAS_PAYMENT_METHODS.map((m) => `methods.${m}`),
      ...['trial', 'trialInvoice', 'cancelling', 'renewalOpen', 'active', 'graceOver', 'trialEnded', 'trialEndedInvoice', 'trialEndedNoDate', 'pastDue', 'pastDueNoDate',
        'readOnly', 'readOnlyNoDate', 'cancelled', 'cancelledNoDate', 'locked', 'lockedNoDate', 'ended', 'trialOrder', 'trialEndedOrder', 'activeCart', 'pastDueCart',
        'pastDueNoDateCart', 'renewalOrder'].map((n) => `notes.${n}`),
      ...['trial', 'trialLastDay', 'grace', 'graceLastDay', 'readOnly', 'readOnlyLastDay', 'cancelled', 'cancelledLastDay', 'locked', 'lockedLastDay'].map((d) => `days.${d}`),
      ...['trialEndedUntil', 'pastDueUntil', 'graceOver', 'readOnlyUntil', 'cancelled', 'cancelledUntil', 'locked', 'pay', 'resubscribe', 'open', 'subscribe'].map((b) => `banner.${b}`),
      ...['invoice_not_found', 'invoice_not_payable', 'invoice_state_conflict', 'payment_pending', 'no_pending_reference', 'details_required', 'details_invalid',
        'billing_unavailable', 'owner_only', 'network', 'rate_limited', 'generic'].map((e) => `errors.${e}`),
    ];
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../public/i18n/subscription/${lang}.json`, import.meta.url), 'utf8'));
      for (const k of keys) expect(get(texts, k), `${lang}: subscription.${k}`).toEqual(expect.any(String));
    }
  });
});
