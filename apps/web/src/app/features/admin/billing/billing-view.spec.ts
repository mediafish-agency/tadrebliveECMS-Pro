import '@angular/compiler'; // JIT for the partially compiled Angular packages (HttpErrorResponse's module)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { PLATFORM_ROLES, platformPermsFor, type SaasBillingReadiness, type SaasInvoiceAdminDto, type SaasOrderAdminDto } from '@ecms/shared';
import { PLATFORM_MENU, platformNavCan, visibleMenu } from '../../../core/layout/menu';
import {
  AGING_TONE, CONSOLE_CHECKOUT_BLOCKS, MODE_SWITCH_REFUSALS, READINESS_KEYS, attemptStatusKey, barPct, billingAdminErrorKey, cartReadiness,
  creditAmountError, creditCapped, creditCeiling, defaultRevenueRange, eventOutcomeText, invoiceActions, isReadinessKey, linesView, modeSwitchRefusal, orderActions,
  readinessBlockers, readinessFailed, readinessRows, shiftMonth,
} from './billing-view';
import { SAAS_INVOICE_KIND_OPTIONS, SAAS_ORDER_CANCEL_REASON_OPTIONS, SAAS_READINESS_KEYS_P10, saasLegacyPlanLine, type SaasLineDto } from '@ecms/shared';
import { BILLING_NAV } from './billing-layout';

const inv = (patch: Partial<SaasInvoiceAdminDto> = {}) =>
  ({ state: 'open', pendingReference: null, odooMoveId: 17, amountTotal: 1140, amountGross: 1140, ...patch }) as SaasInvoiceAdminDto;
const all = () => true;
const keyed = (opts: ReturnType<typeof invoiceActions>) => Object.fromEntries(opts.map((o) => [o.action, o.disabledWhy]));

describe('invoiceActions: what the console offers on an invoice (saas-invoice:manage)', () => {
  it('nothing without saas-invoice:manage (support reads, accounting and the owner act)', () => {
    expect(invoiceActions(inv(), (p) => p === 'saas-invoice:read')).toEqual([]);
    const can = (role: (typeof PLATFORM_ROLES)[number]) => platformNavCan({ id: 1, roles: [role], perms: [...platformPermsFor(role)], isOwner: role === 'owner' } as never);
    expect(invoiceActions(inv(), can('support'))).toEqual([]);
    expect(invoiceActions(inv(), can('accounting')).map((a) => a.action)).toEqual(['resync', 'refresh-link', 'cancel-reference', 'cancel', 'credit', 'close-missing']);
    expect(invoiceActions(inv(), can('owner'))).toHaveLength(6);
  });

  it('an open invoice: everything but cancel-reference (no payment pending)', () => {
    expect(keyed(invoiceActions(inv(), all))).toEqual({ resync: null, 'refresh-link': null, 'cancel-reference': 'noReference', cancel: null, credit: null, 'close-missing': null });
  });

  it('«إغلاق محليًا» is shown for a live invoice only (pending / open), always enabled — the API asks mediafish first', () => {
    for (const state of ['pending', 'open'] as const) {
      expect(keyed(invoiceActions(inv({ state, odooMoveId: state === 'pending' ? null : 17 }), all)), state).toMatchObject({ 'close-missing': null });
    }
    // a pending reference does not hide it: mediafish has no invoice to pay any more
    expect(keyed(invoiceActions(inv({ pendingReference: { method: 'pay_at_fawry', reference: '987654321', expiresAt: null } }), all))).toMatchObject({ 'close-missing': null });
    for (const state of ['paid', 'cancelled', 'credited', 'failed'] as const) {
      expect(invoiceActions(inv({ state }), all).map((a) => a.action), state).not.toContain('close-missing');
    }
    expect(invoiceActions(inv({ state: 'paid', orderId: 7 }), all).map((a) => a.action)).not.toContain('close-missing');
    expect(invoiceActions(inv(), all).find((a) => a.action === 'close-missing')).toMatchObject({ icon: 'file-x', danger: true });
  });

  it('a pending Pay-at-Fawry reference: cancel the reference first, the invoice cannot be cancelled meanwhile', () => {
    const pending = inv({ pendingReference: { method: 'pay_at_fawry', reference: '987654321', expiresAt: null } });
    expect(keyed(invoiceActions(pending, all))).toMatchObject({ 'cancel-reference': null, cancel: 'paymentPending' });
  });

  it('paid: credit only (the refund stays manual); void: resync only; not posted: no credit', () => {
    expect(keyed(invoiceActions(inv({ state: 'paid' }), all))).toEqual({ resync: null, 'refresh-link': 'notOpen', 'cancel-reference': 'notOpen', cancel: 'paid', credit: null });
    for (const state of ['cancelled', 'credited', 'failed'] as const) {
      expect(keyed(invoiceActions(inv({ state }), all)), state).toMatchObject({ resync: null, cancel: 'void', credit: 'void' });
    }
    expect(keyed(invoiceActions(inv({ state: 'pending', odooMoveId: null }), all))).toMatchObject({ cancel: null, credit: 'notPosted', 'refresh-link': 'notOpen' });
  });

  it('cancel, credit and close-missing are the destructive ones', () => {
    expect(invoiceActions(inv(), all).filter((a) => a.danger).map((a) => a.action)).toEqual(['cancel', 'credit', 'close-missing']);
  });
});

describe('the credit amount', () => {
  it('ceiling: Odoo\'s total, else the list price', () => {
    expect(creditCeiling(inv())).toBe(1140);
    expect(creditCeiling(inv({ amountTotal: null, amountGross: 11400 }))).toBe(11400);
  });

  it('an open invoice with money received: at most the residual (R1-F7); a paid one or no money: the total', () => {
    expect(creditCapped(inv(), 570)).toBe(true);
    expect(creditCeiling(inv({ amountResidual: 570 }), 570)).toBe(570);
    expect(creditCeiling(inv({ amountResidual: null }), 600)).toBe(540);
    expect(creditCapped(inv(), 0)).toBe(false);
    expect(creditCeiling(inv({ amountResidual: 1140 }), 0)).toBe(1140);
    expect(creditCapped(inv({ state: 'paid' }), 1140)).toBe(false);
    expect(creditCeiling(inv({ state: 'paid', amountResidual: 0 }), 1140)).toBe(1140);
    expect(creditAmountError(600, creditCeiling(inv({ amountResidual: 570 }), 570))).toBe('ceiling');
  });

  it('empty = all; positive, two decimals, at most the ceiling', () => {
    expect(creditAmountError(null, 1140)).toBeNull();
    expect(creditAmountError(500, 1140)).toBeNull();
    expect(creditAmountError(1140, 1140)).toBeNull();
    expect(creditAmountError(0.01, 1140)).toBeNull();
    expect(creditAmountError(100.25, 1140)).toBeNull();
    expect(creditAmountError(0, 1140)).toBe('positive');
    expect(creditAmountError(-5, 1140)).toBe('positive');
    expect(creditAmountError(10.005, 1140)).toBe('decimals');
    expect(creditAmountError(1140.01, 1140)).toBe('ceiling');
  });
});

describe('reports', () => {
  it('months: shift across years; the default range is the 12 Cairo months ending with this one', () => {
    expect(shiftMonth('2026-10', -11)).toBe('2025-11');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(defaultRevenueRange('2026-10-10')).toEqual({ from: '2025-11', to: '2026-10' });
  });

  it('barPct: each month against the period\'s best one', () => {
    const rows = [{ collectedGross: 3420 }, { collectedGross: 1140 }, { collectedGross: 0 }];
    expect(rows.map((r) => barPct(r, rows))).toEqual([100, 33, 0]);
    expect(barPct({ collectedGross: 0 }, [{ collectedGross: 0 }])).toBe(0);
  });

  it('aging tones grow with the delay', () => {
    expect(AGING_TONE).toEqual({ current: 'ok', '1_30': 'info', '31_60': 'warn', '61_90': 'bad', '90_plus': 'bad' });
  });
});

describe('readiness «جاهزية الفوترة»', () => {
  const r: SaasBillingReadiness = {
    environment: 'production', ready: false, checkedAt: '2026-10-10T10:00:00Z',
    items: [
      { key: 'totp_enrolled', ok: false, required: true, detail: '0/1' },
      { key: 'callback_seen', ok: true, required: false, detail: '2026-10-10T09:59:00.000Z' },
      { key: 'odoo_configured', ok: true, required: true, detail: 'api.tadreb.live' },
      { key: 'products_synced', ok: false, required: false, detail: '2' },
      { key: 'prices_set', ok: false, required: true, detail: 'standard' },
    ],
  };

  it('rows in the shared order: ok / fail (required) / info (informative), the fix link, timestamps as dates', () => {
    expect(readinessRows(r)).toEqual([
      { key: 'odoo_configured', status: 'ok', required: true, detail: 'api.tadreb.live', detailAt: null, link: null },
      { key: 'prices_set', status: 'fail', required: true, detail: 'standard', detailAt: null, link: '/plans' },
      { key: 'products_synced', status: 'info', required: false, detail: '2', detailAt: null, link: null },
      { key: 'totp_enrolled', status: 'fail', required: true, detail: '0/1', detailAt: null, link: '/security' },
      { key: 'callback_seen', status: 'ok', required: false, detail: null, detailAt: '2026-10-10T09:59:00.000Z', link: null },
    ]);
    expect(readinessBlockers(r)).toEqual(['totp_enrolled', 'prices_set']);
  });

  it('a refused «تفعيل التحصيل» (422 readiness_failed) names its failing items (known keys only)', () => {
    const e = new HttpErrorResponse({ status: 422, error: { code: 'readiness_failed', message: { ar: 'x', en: 'x' }, details: { failed: ['totp_enrolled', 'billing_module'] } } });
    expect(readinessFailed(e)).toEqual(['totp_enrolled']);
    expect(readinessFailed(new HttpErrorResponse({ status: 403, error: { code: 'owner_only' } }))).toEqual([]);
  });
});

describe('billingAdminErrorKey: B1\'s refusals in the console\'s words', () => {
  const err = (status: number, code: string, details?: Record<string, unknown>) => new HttpErrorResponse({ status, error: { code, message: { ar: 'x', en: 'x' }, details } });

  it('the action codes, the issue blocks, the settings rule', () => {
    expect(billingAdminErrorKey(err(422, 'billing_reason_required'))).toBe('platform.billing.errors.billing_reason_required');
    expect(billingAdminErrorKey(err(422, 'credit_amount_invalid'))).toBe('platform.billing.errors.credit_amount_invalid');
    expect(billingAdminErrorKey(err(409, 'payment_pending'))).toBe('platform.billing.errors.payment_pending');
    expect(billingAdminErrorKey(err(503, 'billing_unavailable'))).toBe('platform.billing.errors.billing_unavailable');
    expect(billingAdminErrorKey(err(409, 'checkout_blocked', { blockedBy: 'founding' }))).toBe('platform.billing.errors.blocked.founding');
    expect(billingAdminErrorKey(err(422, 'readiness_failed'))).toBe('platform.billing.errors.readiness_failed');
    expect(billingAdminErrorKey(err(403, 'owner_only'))).toBe('platform.billing.errors.owner_only');
  });

  it('«إغلاق محليًا» refused (409 invoice_close_refused): each why in words; an unknown why: the fixed text', () => {
    for (const why of ['not_live', 'environment', 'in_odoo', 'unreachable', 'odoo_error', 'dry_run', 'busy', 'changed']) {
      expect(billingAdminErrorKey(err(409, 'invoice_close_refused', { why }))).toBe(`platform.billing.errors.closeMissing.${why}`);
    }
    expect(billingAdminErrorKey(err(409, 'invoice_close_refused', { why: 'other' }))).toBe('platform.billing.errors.invoice_close_refused');
    expect(billingAdminErrorKey(err(409, 'invoice_close_refused'))).toBe('platform.billing.errors.invoice_close_refused');
  });

  it('anything else: the API\'s own message (null); no answer: the network', () => {
    expect(billingAdminErrorKey(err(500, 'internal'))).toBeNull();
    expect(billingAdminErrorKey(new HttpErrorResponse({ status: 0 }))).toBe('platform.billing.errors.network');
  });
});

describe('the console menu «الفواتير» (saas-invoice:read)', () => {
  const menuOf = (role: (typeof PLATFORM_ROLES)[number]) =>
    visibleMenu(PLATFORM_MENU, platformNavCan({ id: 1, roles: [role], perms: [...platformPermsFor(role)], isOwner: role === 'owner' } as never))
      .find((s) => s.key === 'billing')?.items.map((i) => i.key) ?? [];

  it('the owner and accounting see every billing screen; support reads them too; sales and content none', () => {
    const every = ['billing-invoices', 'billing-orders', 'billing-payments', 'billing-revenue', 'billing-aging', 'billing-reconciliation'];
    expect(menuOf('owner')).toEqual(every);
    expect(menuOf('accounting')).toEqual(every);
    expect(menuOf('support')).toEqual(every);
    expect(menuOf('sales')).toEqual([]);
    expect(menuOf('content')).toEqual([]);
  });

  it('«طلبات الاشتراكات» (cart payments) needs saas-order:read on top of the section\'s saas-invoice:read, like its route', () => {
    const items = (perms: string[]) => visibleMenu(PLATFORM_MENU, platformNavCan({ id: 2, roles: [], perms, isOwner: false } as never))
      .find((s) => s.key === 'billing')?.items.map((i) => i.key) ?? [];
    expect(items(['saas-invoice:read', 'saas-order:read'])).toContain('billing-orders');
    expect(items(['saas-invoice:read'])).not.toContain('billing-orders');
    expect(items(['saas-order:read'])).toEqual([]);
    const item = PLATFORM_MENU.find((s) => s.key === 'billing')!.items.find((i) => i.key === 'billing-orders')!;
    expect(item).toMatchObject({ link: '/billing/orders', label: 'nav.billingOrders' });
  });
});

describe('the console\'s words exist in both languages (platform scope)', () => {
  it('every readiness item, reconciliation finding, action and its hints, refusal, issue block', async () => {
    const {
      SAAS_READINESS_KEYS, SAAS_RECONCILE_MISMATCHES, SAAS_ADMIN_INVOICE_ACTIONS, SAAS_AGING_BUCKETS, SAAS_BILLING_OP_STATES, SAAS_CLOSE_MISSING_REFUSALS,
    } = await import('@ecms/shared');
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    const keys = [
      ...SAAS_READINESS_KEYS.map((k) => `billing.readiness.items.${k}`), ...SAAS_RECONCILE_MISMATCHES.map((k) => `billing.reconcile.kinds.${k}`),
      ...SAAS_ADMIN_INVOICE_ACTIONS.flatMap((a) => [`billing.actions.${a}`, `billing.actions.${a}Hint`, `billing.actions.${a}Short`]),
      ...CONSOLE_CHECKOUT_BLOCKS.map((b) => `billing.errors.blocked.${b}`), ...SAAS_AGING_BUCKETS.map((b) => `billing.aging.buckets.${b}`),
      ...SAAS_BILLING_OP_STATES.map((s) => `billing.opStates.${s}`),
      ...['notOpen', 'noReference', 'paid', 'void', 'paymentPending', 'notPosted'].map((w) => `billing.why.${w}`),
      // «إغلاق محليًا»: the dialog's note, the toast, every refusal
      'billing.actions.close-missingCheck', 'billing.actions.closedLocally', 'billing.errors.invoice_close_refused',
      ...SAAS_CLOSE_MISSING_REFUSALS.map((w) => `billing.errors.closeMissing.${w}`),
      'settings.sections.billing', 'settings.hints.billing', 'subscription.refused.payment_pending', 'subscription.refused.renewal_same_plan',
    ];
    for (const lang of ['ar', 'en']) {
      const texts = await platformTexts(lang);
      for (const k of keys) expect(get(texts, k), `${lang}: platform.${k}`).toEqual(expect.any(String));
    }
  });
});

/* ------------------------------------------------------------------ cart payments (W2) */

describe('cart payments: mirror invoices and the order actions', () => {
  const order = (patch: Partial<SaasOrderAdminDto> = {}) =>
    ({ state: 'awaiting_payment', attempt: null, paymentInProgress: false, paidAfterVoid: false, ...patch }) as SaasOrderAdminDto;
  const att = (state: string) => ({ n: 1, method: 'pay_at_fawry', state, reference: '9100', expiresAt: null, error: null, tokenId: null, startedAt: '2026-10-20T10:00:00Z' }) as SaasOrderAdminDto['attempt'];
  const keyedO = (opts: ReturnType<typeof orderActions>) => Object.fromEntries(opts.map((o) => [o.action, o.disabledWhy]));

  it('a mirror invoice (written for a paid order) offers no refresh-link / cancel-reference', () => {
    expect(invoiceActions(inv({ state: 'paid', orderId: 7 }), all).map((a) => a.action)).toEqual(['resync', 'cancel', 'credit']);
    expect(invoiceActions(inv({ orderId: null }), all).map((a) => a.action)).toEqual(['resync', 'refresh-link', 'cancel-reference', 'cancel', 'credit', 'close-missing']);
  });

  it('nothing without saas-invoice:manage; the late payment only on money that came after a void', () => {
    expect(orderActions(order(), null, (p) => p === 'saas-order:read')).toEqual([]);
    expect(orderActions(order(), null, all).map((a) => a.action)).toEqual(['resync', 'reset-payment', 'cancel']);
    expect(orderActions(order({ state: 'cancelled', paidAfterVoid: true }), null, all).map((a) => a.action)).toEqual(['resync', 'reset-payment', 'cancel', 'apply-late-payment']);
    expect(orderActions(order(), null, all).filter((a) => a.danger).map((a) => a.action)).toEqual(['reset-payment', 'cancel']);
  });

  it('why each one is disabled', () => {
    expect(keyedO(orderActions(order(), null, all))).toEqual({ resync: null, 'reset-payment': 'noAttempt', cancel: null });
    expect(keyedO(orderActions(order({ state: 'draft' }), null, all))).toMatchObject({ 'reset-payment': 'notLive', cancel: null });
    expect(keyedO(orderActions(order({ state: 'pending', attempt: att('pending'), paymentInProgress: true }), null, all))).toMatchObject({ 'reset-payment': null, cancel: 'paymentInProgress' });
    expect(keyedO(orderActions(order({ state: 'pending', attempt: att('done'), paymentInProgress: true }), null, all))).toMatchObject({ 'reset-payment': 'moneyIn' });
    expect(keyedO(orderActions(order({ attempt: att('error') }), null, all))).toMatchObject({ 'reset-payment': 'noAttempt' });
    expect(keyedO(orderActions(order({ state: 'paid' }), null, all))).toMatchObject({ 'reset-payment': 'notLive', cancel: 'paid' });
    expect(keyedO(orderActions(order({ state: 'expired', paidAfterVoid: true }), 'sibling_live', all))).toMatchObject({ cancel: 'void', 'apply-late-payment': 'late.sibling_live' });
  });

  it('a refused mode switch, the cart readiness, the order refusals in the console\'s words', () => {
    const err = (status: number, code: string, details?: Record<string, unknown>) => new HttpErrorResponse({ status, error: { code, message: { ar: 'x', en: 'x' }, details } });
    expect(modeSwitchRefusal(err(422, 'mode_switch_refused', { why: 'cart_not_ready', failed: ['cart_api', 'nope'] }))).toEqual({ why: 'cart_not_ready', failed: ['cart_api'], count: null });
    expect(modeSwitchRefusal(err(422, 'mode_switch_refused', { why: 'attempt_live', count: 2 }))).toEqual({ why: 'attempt_live', failed: [], count: 2 });
    expect(modeSwitchRefusal(err(422, 'mode_switch_refused', { why: 'other' }))).toBeNull();
    expect(modeSwitchRefusal(err(422, 'readiness_failed'))).toBeNull();
    expect(billingAdminErrorKey(err(422, 'mode_switch_refused', { why: 'reference_live' }))).toBe('platform.settings.billing.mode.refused.reference_live');
    expect(billingAdminErrorKey(err(409, 'order_state_conflict', { why: 'sibling_paid' }))).toBe('platform.billing.orders.why.late.sibling_paid');
    expect(billingAdminErrorKey(err(409, 'order_state_conflict', { why: 'no_attempt' }))).toBe('platform.billing.orders.why.noAttempt');
    expect(billingAdminErrorKey(err(409, 'order_state_conflict'))).toBe('platform.billing.errors.order_state_conflict');
    expect(billingAdminErrorKey(err(409, 'payment_in_progress'))).toBe('platform.billing.errors.payment_in_progress');
    expect(billingAdminErrorKey(err(409, 'invoice_state_conflict', { why: 'order_mirror' }))).toBe('platform.billing.errors.order_mirror');
    expect(billingAdminErrorKey(err(409, 'checkout_blocked', { blockedBy: 'order_open' }))).toBe('platform.billing.errors.blocked.order_open');
    // re-review N4: the issuer's addon_refused and the console's period_start have their words; anything else is the generic refusal
    expect(billingAdminErrorKey(err(409, 'checkout_blocked', { blockedBy: 'addon_refused' }))).toBe('platform.billing.errors.blocked.addon_refused');
    expect(billingAdminErrorKey(err(409, 'checkout_blocked', { blockedBy: 'period_start' }))).toBe('platform.billing.errors.blocked.period_start');
    expect(billingAdminErrorKey(err(409, 'checkout_blocked', { blockedBy: 'no_price' }))).toBe('platform.billing.errors.checkout_blocked');
    const ready = (ok: boolean) => ({
      environment: 'test', ready: ok, checkedAt: '', items: [{ key: 'cart_api', ok, required: false, detail: null }, { key: 'cart_methods', ok: true, required: false, detail: 'card' }],
    }) as SaasBillingReadiness;
    expect(cartReadiness(null)).toEqual({ known: false, ready: false, failed: [] });
    expect(cartReadiness(ready(true))).toEqual({ known: true, ready: true, failed: [] });
    expect(cartReadiness(ready(false))).toEqual({ known: true, ready: false, failed: ['cart_api'] });
    expect(attemptStatusKey('awaiting_offline_payment')).toBe('platform.billing.orders.statuses.awaiting_offline_payment');
    expect(attemptStatusKey('x y')).toBeNull();
  });

  it('an event outcome that names a reconciliation finding reads in words; other outcomes stay codes', () => {
    expect(eventOutcomeText('missing_in_odoo', 'invoice')).toEqual({ key: 'platform.billing.reconcile.kinds.missing_in_odoo', fixed: false });
    expect(eventOutcomeText('missing_in_odoo', 'order')).toEqual({ key: 'platform.billing.reconcile.orderKinds.missing_in_odoo', fixed: false });
    expect(eventOutcomeText('odoo_paid_ecms_open:fixed', 'invoice')).toEqual({ key: 'platform.billing.reconcile.kinds.odoo_paid_ecms_open', fixed: true });
    expect(eventOutcomeText('order_void_in_odoo:fixed', 'order')).toEqual({ key: 'platform.billing.reconcile.orderKinds.order_void_in_odoo', fixed: true });
    // an order finding on the mirror invoice's timeline still has its words
    expect(eventOutcomeText('unbooked', 'invoice')).toEqual({ key: 'platform.billing.reconcile.orderKinds.unbooked', fixed: false });
    for (const o of ['queued', 'dry_run', 'failed:timeout', 'missing_in_odoo:x', 'test->production:2']) expect(eventOutcomeText(o, 'invoice'), o).toBeNull();
  });

  it('«الطلبات» is a billing screen of its own', () => {
    expect(BILLING_NAV.map((n) => n.key)).toEqual(['invoices', 'orders', 'payments', 'revenue', 'aging', 'reconciliation']);
  });

  it('every order action, step, status, refusal, finding and the mode switch\'s words exist in both languages', async () => {
    const {
      SAAS_ADMIN_ORDER_ACTIONS, SAAS_LATE_APPLY_BLOCKS, SAAS_ORDER_RECONCILE_FINDINGS, SAAS_MODE_SWITCH_REFUSALS, SAAS_ORDER_ATTEMPT_STATES, ODOO_INIT_STATUSES,
      ODOO_PAYMENT_ATTEMPT_ERRORS, SAAS_BILLING_MODES,
    } = await import('@ecms/shared');
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    const keys = [
      ...SAAS_ADMIN_ORDER_ACTIONS.flatMap((a) => [`billing.orders.actions.${a}`, `billing.orders.actions.${a}Hint`, `billing.orders.actions.${a}Short`]),
      ...SAAS_LATE_APPLY_BLOCKS.map((b) => `billing.orders.why.late.${b}`), ...SAAS_ORDER_RECONCILE_FINDINGS.map((k) => `billing.reconcile.orderKinds.${k}`),
      ...SAAS_MODE_SWITCH_REFUSALS.map((w) => `settings.billing.mode.refused.${w}`), ...SAAS_ORDER_ATTEMPT_STATES.map((s) => `billing.orders.attemptStates.${s}`),
      ...ODOO_INIT_STATUSES.map((s) => `billing.orders.statuses.${s}`), ...ODOO_PAYMENT_ATTEMPT_ERRORS.map((s) => `billing.orders.statuses.${s}`),
      ...['start', 'result', 'checking', 'reset'].map((s) => `billing.orders.steps.${s}`),
      ...['notLive', 'noAttempt', 'moneyIn', 'paid', 'void', 'paymentInProgress'].map((w) => `billing.orders.why.${w}`),
      ...SAAS_BILLING_MODES.flatMap((m) => [`settings.billing.mode.modes.${m}.name`, `settings.billing.mode.modes.${m}.hint`, `settings.billing.mode.confirm.${m}.title`,
        `settings.billing.mode.confirm.${m}.message`, `settings.billing.mode.confirm.${m}.ok`, `settings.billing.mode.switched.${m}`]),
      'billing.nav.orders', 'billing.aging.sources.invoice', 'billing.aging.sources.order', 'billing.cols.document', 'billing.errors.order_mirror',
      'billing.errors.order_state_conflict', 'billing.errors.payment_in_progress', 'billing.errors.order_not_found', 'billing.issue.doneOrder',
      'settings.billing.mode.force.title', 'settings.billing.mode.force.message', 'settings.billing.mode.force.ok',
    ];
    for (const lang of ['ar', 'en']) {
      const texts = await platformTexts(lang);
      for (const k of keys) expect(get(texts, k), `${lang}: platform.${k}`).toEqual(expect.any(String));
    }
  });
});

/** The platform scope's texts of one language (public/i18n/platform/<lang>.json). */
async function platformTexts(lang: string): Promise<unknown> {
  const { readFileSync } = await import('node:fs');
  return JSON.parse(readFileSync(new URL(`../../../../../public/i18n/platform/${lang}.json`, import.meta.url), 'utf8'));
}

/* ------------------------------------------------------------------ Phase 10 (W2): lines, kinds, readiness */

describe('Phase 10: the lines of an order / invoice, the new kinds and readiness items', () => {
  const line = (p: Partial<SaasLineDto>): SaasLineDto => ({
    lineNo: 1, kind: 'plan', code: 'learning', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, productCode: 'ECMS-LRN-M', period: 'month', quantity: 1,
    unitGross: 200, amountGross: 200, listGross: 500, prorated: true, periodStart: '2026-11-19', periodEnd: '2026-11-30', days: 12, periodDays: 30,
    description: { ar: 'x', en: 'x' }, ...p,
  });

  it('the plan\'s §3.7 upgrade: 200.00 + 2 packs 120.00 = 320.00, in line order; a mismatch with the document is flagged', () => {
    const lines = [line({ lineNo: 2, kind: 'addon', code: 'learning_storage_5gb', quantity: 2, unitGross: 60, amountGross: 120, listGross: 150, productCode: 'ECMS-STG5-M' }), line({})];
    const v = linesView(lines, 320)!;
    expect(v.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(v.total).toBe(320);
    expect(v.matches).toBe(true);
    expect(linesView(lines, 320.01)!.matches).toBe(false);
    // the 31-day month: 112.90 + 3 × 33.87 = 214.51, piastre-exact
    expect(linesView([line({ amountGross: 112.9 }), line({ lineNo: 2, kind: 'addon', quantity: 3, unitGross: 33.87, amountGross: 101.61 })], 214.51)!.matches).toBe(true);
  });

  it('a document of an earlier release reads as its one plan line; none at all (an API before Phase 10) renders nothing', () => {
    const legacy = saasLegacyPlanLine({ planCode: 'standard', planName: { ar: 'الباقة الأساسية', en: 'Basic plan' }, productCode: 'ECMS-STD-M', period: 'month',
      periodStart: '2026-11-01', periodEnd: '2026-11-30', expectedGross: 1140 });
    expect(linesView([legacy], 1140)).toMatchObject({ total: 1140, matches: true });
    expect(linesView(undefined, 1140)).toBeNull();
    expect(linesView([], 1140)).toBeNull();
  });

  it('the kind `change` and the cancel reason `repriced` are the registry\'s own labels (B1\'s merge), each once', () => {
    const kinds = SAAS_INVOICE_KIND_OPTIONS.map((o) => o.value);
    expect(kinds.filter((v) => v === 'change')).toHaveLength(1);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(SAAS_ORDER_CANCEL_REASON_OPTIONS.filter((o) => o.value === 'repriced')).toHaveLength(1);
  });

  it('readiness: the three Phase 10 items after the others, each once; the product codes and add-on prices fixed on the plans page', () => {
    expect(READINESS_KEYS.slice(-3)).toEqual([...SAAS_READINESS_KEYS_P10]);
    expect(new Set(READINESS_KEYS).size).toBe(READINESS_KEYS.length);
    for (const k of SAAS_READINESS_KEYS_P10) expect(isReadinessKey(k)).toBe(true);
    const r: SaasBillingReadiness = {
      environment: 'production', ready: false, checkedAt: '2026-10-23T10:00:00Z',
      items: [
        { key: 'cart_lines' as never, ok: false, required: false, detail: null },
        { key: 'product_codes' as never, ok: false, required: true, detail: '1' },
        { key: 'odoo_configured', ok: true, required: true, detail: null },
        { key: 'addon_prices_set' as never, ok: true, required: true, detail: null },
      ],
    };
    expect(readinessRows(r).map((x) => [x.key, x.status, x.link])).toEqual([
      ['odoo_configured', 'ok', null], ['product_codes', 'fail', '/plans'], ['addon_prices_set', 'ok', null], ['cart_lines', 'info', null],
    ]);
    const e = new HttpErrorResponse({ status: 422, error: { code: 'readiness_failed', details: { failed: ['product_codes', 'nope'] } } });
    expect(readinessFailed(e)).toEqual(['product_codes']);
  });

  it('a mode switch refused because centers have packs (`addons`, with the count)', () => {
    const e = new HttpErrorResponse({ status: 422, error: { code: 'mode_switch_refused', details: { why: 'addons', count: 3 } } });
    expect(modeSwitchRefusal(e)).toEqual({ why: 'addons', failed: [], count: 3 });
    expect(MODE_SWITCH_REFUSALS).toContain('addons');
  });

  it('their words exist in both languages', async () => {
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    const keys = [
      ...SAAS_READINESS_KEYS_P10.map((k) => `billing.readiness.items.${k}`), 'billing.readiness.fix.product_codes', 'billing.readiness.fix.addon_prices_set',
      ...MODE_SWITCH_REFUSALS.map((w) => `settings.billing.mode.refused.${w}`),
      ...['title', 'prorated', 'unit', 'list', 'total', 'mismatch'].map((k) => `billing.lines.${k}`),
    ];
    for (const lang of ['ar', 'en']) {
      const texts = await platformTexts(lang);
      for (const k of keys) expect(get(texts, k), `${lang}: platform.${k}`).toEqual(expect.any(String));
    }
  });
});
