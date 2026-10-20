/**
 * Phase 2 shared billing contracts (saas-billing.ts; docs/ODOO-ECMS-API.md v1.1): the state mapping of a pulled invoice,
 * op keys, ecms_ref, invoice numbers and refs, the error-handling table, the production provider rule of
 * odooBillingReady() (§14 D4), and the registry options that mirror the shared lists.
 */
import { describe, expect, it } from 'vitest';
import {
  ODOO_BILLING_ERRORS, ODOO_ERROR_ACTIONS, ODOO_EVENT_TYPES, ODOO_PAYMENT_STATES, ODOO_PHASE2_CALLS, SAAS_BILLING_OP_KEY_MAX, SAAS_BILLING_OP_KINDS,
  SAAS_BILLING_WRITE_OPS, SAAS_INVOICE_CANCEL_REASONS, SAAS_INVOICE_KINDS, SAAS_INVOICE_OPEN_STATES, SAAS_INVOICE_STATES, SAAS_INVOICE_VOID_STATES,
  SAAS_PAYMENT_METHODS, isSaasInvoiceRef, odooErrorAction, parseSaasEcmsRef, saasBillingOpKey, saasDefaultOdooProductCode, saasEcmsRef,
  saasInvoiceNumber, saasInvoiceStateFromOdoo, SAAS_INVOICE_NUMBER_RE, ODOO_BILLING_WRITE_CALLS,
} from '../src/saas-billing.js';
import { odooBillingReady, type OdooPingResult } from '../src/commerce.js';
import { ODOO_V12_WRITE_CALLS } from '../src/saas-orders.js';
import {
  ODOO_ENVIRONMENT_OPTIONS, PLATFORM_MODELS, SAAS_INVOICE_CANCEL_REASON_OPTIONS, SAAS_INVOICE_KIND_OPTIONS, SAAS_INVOICE_STATE_OPTIONS,
  SAAS_PAYMENT_METHOD_OPTIONS,
} from '../src/registry/index.js';
import { API } from '../src/routes.js';

const REF = '7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11';

describe('saasInvoiceStateFromOdoo (the one mapping of a pulled invoice)', () => {
  it('paid and in_payment are paid, whatever the move state says', () => {
    expect(saasInvoiceStateFromOdoo({ state: 'posted', payment_state: 'paid' })).toBe('paid');
    expect(saasInvoiceStateFromOdoo({ state: 'posted', payment_state: 'in_payment' })).toBe('paid');
  });
  it('cancel → cancelled, reversed → credited, everything else is open', () => {
    expect(saasInvoiceStateFromOdoo({ state: 'cancel', payment_state: 'not_paid' })).toBe('cancelled');
    expect(saasInvoiceStateFromOdoo({ state: 'posted', payment_state: 'reversed' })).toBe('credited');
    for (const ps of ['not_paid', 'partial', 'blocked'] as const) expect(saasInvoiceStateFromOdoo({ state: 'posted', payment_state: ps })).toBe('open');
    expect(saasInvoiceStateFromOdoo({ state: 'draft', payment_state: 'not_paid' })).toBe('open');
  });
  it('covers every Odoo payment state', () => {
    for (const ps of ODOO_PAYMENT_STATES) expect(SAAS_INVOICE_STATES).toContain(saasInvoiceStateFromOdoo({ state: 'posted', payment_state: ps }));
  });
});

describe('op keys (the Odoo idempotency keys of the writes)', () => {
  it('carry the environment, the kind, the subject and the part (docs §15 examples)', () => {
    expect(saasBillingOpKey('test', 'create_invoice', REF, 1)).toBe(`ecms-test-create_invoice-${REF}-1`);
    expect(saasBillingOpKey('production', 'upsert_customer', 42, '9c1e5b7a2f10')).toBe('ecms-production-upsert_customer-42-9c1e5b7a2f10');
    expect(saasBillingOpKey('test', 'upsert_product', 'ECMS-STD-M', '1a2b3c4d5e6f')).toBe('ecms-test-upsert_product-ECMS-STD-M-1a2b3c4d5e6f');
    expect(saasBillingOpKey('production', 'send_notification', '42.subscription.payment_due.2026-11-01', 1))
      .toBe('ecms-production-send_notification-42.subscription.payment_due.2026-11-01-1');
  });
  it('the longest real key fits Odoo\'s 128 characters; a bad one throws', () => {
    for (const kind of SAAS_BILLING_OP_KINDS) expect(saasBillingOpKey('production', kind, REF, 999).length).toBeLessThanOrEqual(SAAS_BILLING_OP_KEY_MAX);
    expect(() => saasBillingOpKey('test', 'create_invoice', 'a b', 1)).toThrow();
    expect(() => saasBillingOpKey('test', 'create_invoice', 'x'.repeat(130), 1)).toThrow();
    expect(() => saasBillingOpKey('test', 'create_invoice', REF, '')).toThrow();
  });
  it('the write ops are exactly the Odoo writes; pull_invoice is a read', () => {
    // v1.2 (cart payments, C0): create_order, cancel_order and reset_payment are ops too; init_payment and
    // delete_saved_card are synchronous writes that never go through the outbox
    const v12Ops = ODOO_V12_WRITE_CALLS.filter((c) => c !== 'init_payment' && c !== 'delete_saved_card');
    expect([...SAAS_BILLING_WRITE_OPS].sort()).toEqual([...ODOO_BILLING_WRITE_CALLS, ...v12Ops].sort());
    expect(SAAS_BILLING_WRITE_OPS as readonly string[]).not.toContain('pull_invoice');
    expect(SAAS_BILLING_WRITE_OPS as readonly string[]).not.toContain('pull_order');
    expect(SAAS_BILLING_OP_KINDS as readonly string[]).not.toContain('init_payment');
    for (const w of ODOO_BILLING_WRITE_CALLS) expect(ODOO_PHASE2_CALLS).toContain(w);
  });
});

describe('references and numbers', () => {
  it('ecms_ref round-trips and names its environment', () => {
    const ref = saasEcmsRef('dev-mo', 'test', 42);
    expect(ref).toBe('ecms:dev-mo:test:42');
    expect(parseSaasEcmsRef(ref)).toEqual({ instance: 'dev-mo', environment: 'test', tenantId: 42 });
    expect(parseSaasEcmsRef('ecms:Dev:test:42')).toBeNull();
    expect(parseSaasEcmsRef('ecms:dev:staging:42')).toBeNull();
  });
  it('invoice refs are lowercase uuids only; numbers are SUB-<year>-<6 digits>', () => {
    expect(isSaasInvoiceRef(REF)).toBe(true);
    expect(isSaasInvoiceRef(REF.toUpperCase())).toBe(false);
    expect(isSaasInvoiceRef('42')).toBe(false);
    expect(saasInvoiceNumber(2026, 123)).toBe('SUB-2026-000123');
    expect(SAAS_INVOICE_NUMBER_RE.test(saasInvoiceNumber(2026, 1_234_567))).toBe(true);
    expect(saasDefaultOdooProductCode('month')).toBe('ECMS-STD-M');
    expect(saasDefaultOdooProductCode('year')).toBe('ECMS-STD-Y');
  });
  it('the open / void states partition the non-paid states', () => {
    expect([...SAAS_INVOICE_OPEN_STATES, 'paid', ...SAAS_INVOICE_VOID_STATES].sort()).toEqual([...SAAS_INVOICE_STATES].sort());
  });
});

describe('error handling table', () => {
  it('names an action for every v1 and v1.1 code', () => {
    const v1 = [
      'missing_credentials', 'invalid_call_name', 'invalid_credentials', 'client_suspended', 'invalid_environment', 'production_disabled', 'ip_not_allowed',
      'invalid_data', 'unknown_call_name', 'invalid_field', 'missing_idempotency_key', 'idempotency_key_conflict', 'request_in_progress', 'invalid_request',
      'internal_error', 'otp_not_installed', 'not_implemented',
    ];
    for (const code of [...v1, ...ODOO_BILLING_ERRORS]) expect(ODOO_ERROR_ACTIONS[code], code).toBeTruthy();
    expect(ODOO_BILLING_ERRORS).toHaveLength(15);
  });
  it('state answers pull, configuration pauses, conflicts fail, transients retry; an unknown code fails', () => {
    for (const c of ['invoice_paid', 'payment_pending', 'invoice_cancelled', 'invoice_not_posted', 'no_pending_reference', 'invoice_not_found']) expect(odooErrorAction(c), c).toBe('pull');
    for (const c of ['environment_not_configured', 'customer_ref_conflict', 'invalid_credentials', 'production_disabled']) expect(odooErrorAction(c), c).toBe('pause');
    for (const c of ['invoice_ref_conflict', 'invalid_return_url', 'idempotency_key_conflict']) expect(odooErrorAction(c), c).toBe('fail');
    for (const c of ['provider_error', 'internal_error', 'request_in_progress', 'customer_not_found', 'product_not_found']) expect(odooErrorAction(c), c).toBe('retry');
    expect(odooErrorAction('not_implemented')).toBe('unavailable');
    expect(odooErrorAction('something_new')).toBe('fail');
  });
  it('five callback event types', () => {
    expect([...ODOO_EVENT_TYPES]).toEqual(['invoice.paid', 'invoice.in_payment', 'payment.pending', 'invoice.cancelled', 'invoice.credited']);
  });
});

describe('odooBillingReady (v1.1 §14 D4)', () => {
  const ping = (environment: 'test' | 'production', providers: OdooPingResult['providers']) => ({
    ok: true, journalOk: true, taxOk: true, outstandingAccountOk: true, portalPaymentEnabled: true, environment, providers,
  });
  it('production needs providers, every one enabled', () => {
    expect(odooBillingReady(ping('production', [{ code: 'fawry', name: 'Fawry', state: 'enabled' }]))).toBe(true);
    expect(odooBillingReady(ping('production', [{ code: 'fawry', name: 'Fawry', state: 'enabled' }, { code: 'demo', name: 'Demo', state: 'test' }]))).toBe(false);
    expect(odooBillingReady(ping('production', [{ code: 'fawry', name: 'Fawry', state: 'disabled' }]))).toBe(false);
    expect(odooBillingReady(ping('production', []))).toBe(false);
  });
  it('test accepts test providers; the v1 conditions still apply', () => {
    expect(odooBillingReady(ping('test', [{ code: 'demo', name: 'Demo', state: 'test' }]))).toBe(true);
    expect(odooBillingReady({ ...ping('test', []), portalPaymentEnabled: false })).toBe(false);
    expect(odooBillingReady({ ...ping('production', [{ code: 'fawry', name: 'Fawry', state: 'enabled' }]), ok: false })).toBe(false);
  });
  it('cart mode (cart payments): get_config.cart available with a method instead of the portal payment', () => {
    const fawry = [{ code: 'fawry', name: 'Fawry', state: 'enabled' as const }];
    const cart = { available: true, methods: ['card' as const, 'pay_at_fawry' as const] };
    // the portal payment is not needed in cart mode — and is still needed in invoice mode
    expect(odooBillingReady({ ...ping('production', fawry), portalPaymentEnabled: false, cart }, 'cart')).toBe(true);
    expect(odooBillingReady({ ...ping('production', fawry), portalPaymentEnabled: false, cart }, 'invoice')).toBe(false);
    expect(odooBillingReady({ ...ping('production', fawry), portalPaymentEnabled: false, cart })).toBe(false);
    // the cart part is required in cart mode only
    expect(odooBillingReady({ ...ping('production', fawry), cart: null }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('production', fawry) }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('production', fawry), cart: { available: false, methods: ['card'] } }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('production', fawry), cart: { available: true, methods: [] } }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('production', fawry), cart: null }, 'invoice')).toBe(true);
    // the rest of the checklist (D4 included) applies in both modes
    expect(odooBillingReady({ ...ping('production', [...fawry, { code: 'demo', name: 'Demo', state: 'test' }]), cart }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('production', []), cart }, 'cart')).toBe(false);
    expect(odooBillingReady({ ...ping('test', []), cart }, 'cart')).toBe(true);
    for (const k of ['ok', 'journalOk', 'taxOk', 'outstandingAccountOk'] as const) {
      expect(odooBillingReady({ ...ping('production', fawry), cart, [k]: false }, 'cart'), k).toBe(false);
    }
  });
});

describe('registry and routes mirror the shared lists', () => {
  const values = (o: { value: unknown }[]) => o.map((x) => x.value);
  it('the saas-invoice / saas-payment options are the shared lists, in order', () => {
    expect(values(SAAS_INVOICE_STATE_OPTIONS)).toEqual([...SAAS_INVOICE_STATES]);
    expect(values(SAAS_INVOICE_KIND_OPTIONS)).toEqual([...SAAS_INVOICE_KINDS]);
    expect(values(SAAS_INVOICE_CANCEL_REASON_OPTIONS)).toEqual([...SAAS_INVOICE_CANCEL_REASONS]);
    expect(values(SAAS_PAYMENT_METHOD_OPTIONS)).toEqual([...SAAS_PAYMENT_METHODS]);
    expect(values(ODOO_ENVIRONMENT_OPTIONS)).toEqual(['test', 'production']);
  });
  it('both models are read-only platform models that never expose a pay or PDF link', () => {
    for (const name of ['saas-invoice', 'saas-payment']) {
      const m = PLATFORM_MODELS[name]!;
      expect(m.scope).toBe('platform');
      expect(m.crud).toEqual({ create: false, update: false, delete: false });
      for (const f of Object.keys(m.fields)) expect(f, `${name}.${f}`).not.toMatch(/url|pendingReference|token/i);
    }
  });
  it('routes: the center billing routes take the uuid ref, the console routes the engine id', () => {
    expect(API.saas.subscriptionBilling.pay(REF)).toBe(`/api/subscription/invoices/${REF}/pay`);
    expect(API.saas.subscriptionBilling.cancelReference(REF)).toBe(`/api/subscription/invoices/${REF}/cancel-reference`);
    expect(API.platform.billing.invoiceAction(7, 'refresh-link')).toBe('/api/platform/billing/invoices/7/refresh-link');
    expect(API.platform.billing.issue(3)).toBe('/api/platform/billing/subscriptions/3/issue');
    expect(API.saas.odooEvents).toBe('/api/public/billing/odoo-events');
  });
});
