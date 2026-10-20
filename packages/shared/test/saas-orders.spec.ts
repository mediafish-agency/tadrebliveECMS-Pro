/**
 * Cart payments, the step-0 shared contract (saas-orders.ts; docs/ODOO-ECMS-API.md v1.2 §16–§22, v1.3 §23): order
 * numbers and states, the v1.2 / v1.3 call lists, the error tables, the Fawry redirect and plugin allowlists, the card
 * return query, the attempt-key shape, the registry model and the routes that mirror the lists, and the cart error
 * codes being billing error codes with fixed texts.
 */
import { describe, expect, it } from 'vitest';
import {
  FAWRY_PLUGIN_PATH, FAWRY_REDIRECT_HOSTS, MYFAWRY_DEEP_LINK_RE, ODOO_CARD_ENTRIES, ODOO_CART_ERRORS, ODOO_CART_ERROR_ACTIONS, ODOO_CART_ERROR_MESSAGES,
  ODOO_INIT_STATUSES, ODOO_ORDER_EVENT_TYPES, ODOO_ORDER_STATES, ODOO_PAYMENT_ATTEMPT_ERRORS, ODOO_V12_CALLS, ODOO_V12_WRITE_CALLS, ODOO_V13_CALLS,
  SAAS_BILLING_MODES, SAAS_CARD_RETURN_REASONS, SAAS_CART_METHODS, SAAS_ORDER_CANCEL_REASONS, SAAS_ORDER_LIMITS, SAAS_ORDER_LIVE_STATES,
  SAAS_ORDER_NUMBER_RE, SAAS_ORDER_STATES, SAAS_ORDER_VOID_STATES, SAAS_PAY_ERRORS, isFawryPluginUrl, isFawryRedirectUrl, isSaasOrderLive,
  parseCardReturn, saasOrderNumber,
} from '../src/saas-orders.js';
import {
  ODOO_EVENT_TYPES, ODOO_PHASE2_CALLS, SAAS_BILLING_ERROR_CODES, SAAS_BILLING_OP_KEY_MAX, SAAS_BILLING_OP_KEY_RE, SAAS_CHECKOUT_BLOCKS,
  SAAS_INVOICE_CANCEL_REASONS, SAAS_PAYMENT_METHODS, SAAS_READINESS_KEYS, saasBillingOpKey,
} from '../src/saas-billing.js';
import { PLATFORM_MODELS, SAAS_CART_METHOD_OPTIONS, SAAS_ORDER_CANCEL_REASON_OPTIONS, SAAS_ORDER_STATE_OPTIONS } from '../src/registry/index.js';
import { hasPerm } from '../src/perms.js';
import { platformPermsFor } from '../src/platform-perms.js';
import { API } from '../src/routes.js';

const REF = '6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11';

describe('orders: vocabulary', () => {
  it('numbers ORD-<year>-<6 digits>', () => {
    expect(saasOrderNumber(2026, 12)).toBe('ORD-2026-000012');
    expect(saasOrderNumber(2026, 1234567)).toBe('ORD-2026-1234567');
    expect(SAAS_ORDER_NUMBER_RE.test(saasOrderNumber(2027, 1))).toBe(true);
    expect(SAAS_ORDER_NUMBER_RE.test('SUB-2026-000001')).toBe(false);
  });
  it('live and void states partition the states with paid', () => {
    expect([...SAAS_ORDER_LIVE_STATES, ...SAAS_ORDER_VOID_STATES, 'paid'].sort()).toEqual([...SAAS_ORDER_STATES].sort());
    expect(isSaasOrderLive('pending')).toBe(true);
    expect(isSaasOrderLive('paid')).toBe(false);
  });
  it('the cart methods are the four Fawry methods of the payment methods, in their order', () => {
    expect([...SAAS_CART_METHODS]).toEqual(SAAS_PAYMENT_METHODS.slice(0, 4));
  });
  it('the order cancel reasons extend the invoice ones (mode_switch on both) — but «إغلاق محليًا», an invoice-only console action', () => {
    for (const r of SAAS_INVOICE_CANCEL_REASONS.filter((x) => x !== 'missing_in_odoo')) expect(SAAS_ORDER_CANCEL_REASONS).toContain(r);
    expect(SAAS_INVOICE_CANCEL_REASONS).toContain('mode_switch');
    expect(SAAS_INVOICE_CANCEL_REASONS).toContain('missing_in_odoo');
    expect(SAAS_ORDER_CANCEL_REASONS as readonly string[]).not.toContain('missing_in_odoo');
    expect(SAAS_ORDER_CANCEL_REASONS).toContain('expired');
  });
  it('billing modes: invoice (default) and cart', () => {
    expect([...SAAS_BILLING_MODES]).toEqual(['invoice', 'cart']);
  });
});

describe('orders: the v1.2 wire', () => {
  it('the v1.2 callnames are new, the writes among them', () => {
    for (const c of ODOO_V12_CALLS) expect(ODOO_PHASE2_CALLS as readonly string[]).not.toContain(c);
    for (const w of ODOO_V12_WRITE_CALLS) expect(ODOO_V12_CALLS).toContain(w);
    expect([...ODOO_V12_WRITE_CALLS].sort()).toEqual(['cancel_order', 'create_order', 'delete_saved_card', 'init_payment', 'reset_payment']);
  });
  it('order states, init statuses, attempt errors and event types are the documented lists', () => {
    expect([...ODOO_ORDER_STATES]).toEqual(['open', 'pending', 'paid', 'cancelled', 'expired']);
    expect([...ODOO_INIT_STATUSES]).toEqual(['redirect_3ds', 'paid', 'awaiting_offline_payment', 'awaiting_wallet_approval', 'awaiting_wallet_scan', 'awaiting_myfawry']);
    expect([...ODOO_PAYMENT_ATTEMPT_ERRORS]).toEqual(['declined', 'card_rejected', 'three_ds_failed', 'card_saved_needs_cvv', 'expired', 'cancelled', 'provider_error', 'unknown']);
    expect([...ODOO_ORDER_EVENT_TYPES]).toEqual(['order.paid', 'order.pending', 'order.failed', 'order.cancelled', 'order.expired']);
    for (const t of ODOO_ORDER_EVENT_TYPES) expect(ODOO_EVENT_TYPES as readonly string[]).not.toContain(t);
  });
  it('every cart error has a fixed message and an action; user errors are never retried', () => {
    for (const e of ODOO_CART_ERRORS) {
      expect(ODOO_CART_ERROR_MESSAGES[e], e).toMatch(/^[A-Z][^{}]*\.$/);
      expect(ODOO_CART_ERROR_ACTIONS[e], e).toBeDefined();
    }
    expect(ODOO_CART_ERROR_ACTIONS['order_ref_conflict']).toBe('fail');
    for (const e of ['method_unavailable', 'invalid_card', 'payment_declined', 'token_not_found']) expect(ODOO_CART_ERROR_ACTIONS[e]).toBe('user');
    for (const e of ['order_not_found', 'order_open', 'order_paid', 'order_closed', 'payment_in_progress', 'request_in_progress']) expect(ODOO_CART_ERROR_ACTIONS[e]).toBe('pull');
  });
  it('the keys of every v1.2 write fit the op-key shape (init_payment included) within 128 characters', () => {
    for (const kind of ['create_order', 'cancel_order', 'reset_payment', 'init_payment', 'pull_order'] as const) {
      const k = saasBillingOpKey('production', kind, REF, 999_999);
      expect(k.length).toBeLessThanOrEqual(SAAS_BILLING_OP_KEY_MAX);
      expect(SAAS_BILLING_OP_KEY_RE.test(k)).toBe(true);
    }
    expect(saasBillingOpKey('test', 'init_payment', REF, 2)).toBe(`ecms-test-init_payment-${REF}-2`);
  });
});

describe('orders: the v1.3 wire (card by Fawry\'s tokenization plugin)', () => {
  it('start_card_tokenization is new, a read-like call without a key; card_entry knows the plugin', () => {
    expect([...ODOO_V13_CALLS]).toEqual(['start_card_tokenization']);
    for (const c of ODOO_V13_CALLS) {
      expect(ODOO_V12_CALLS as readonly string[]).not.toContain(c);
      expect(ODOO_PHASE2_CALLS as readonly string[]).not.toContain(c);
      expect(ODOO_V12_WRITE_CALLS as readonly string[]).not.toContain(c);
    }
    expect([...ODOO_CARD_ENTRIES]).toEqual(['native', 'fawry_plugin']);
    expect(SAAS_ORDER_LIMITS.cardTokenizationTimeoutMs).toBeLessThan(SAAS_ORDER_LIMITS.initTimeoutMs);
    expect(SAAS_ORDER_LIMITS.cardSessionMin).toBe(15);
  });
  it('card_data_not_accepted: an Odoo cart error with its message, and the ECMS refusal of a body with card data', () => {
    expect(ODOO_CART_ERRORS).toContain('card_data_not_accepted');
    expect(ODOO_CART_ERROR_ACTIONS['card_data_not_accepted']).toBe('user');
    expect(SAAS_PAY_ERRORS).toContain('card_data_not_accepted');
    expect(SAAS_BILLING_ERROR_CODES).toContain('card_data_not_accepted');
    // the card form is gone: no field codes any more
    for (const gone of ['card_number', 'card_expiry', 'card_cvv']) expect(SAAS_BILLING_ERROR_CODES as readonly string[]).not.toContain(gone);
  });
  it('the plugin page: https on a Fawry host, exactly its path, never a fragment; the fake only with allowLocal', () => {
    expect(FAWRY_PLUGIN_PATH).toBe('/atfawry/plugin/card-token');
    const q = '?accNo=is0N%2BYQzlE4%3D&customerProfileId=812&returnUrl=https%3A%2F%2Fapi.tadreb.live%2Fecms%2Ffawry%2Fcard%2Freturn%2Fabc&locale=ar';
    for (const ok of [`https://atfawry.fawrystaging.com${FAWRY_PLUGIN_PATH}${q}`, `https://www.atfawry.com${FAWRY_PLUGIN_PATH}${q}`, `https://www.atfawry.com${FAWRY_PLUGIN_PATH}`]) {
      expect(isFawryPluginUrl(ok), ok).toBe(true);
    }
    for (const bad of [
      `http://www.atfawry.com${FAWRY_PLUGIN_PATH}${q}`, `https://www.atfawry.com/atfawry/plugin/card-token/x${q}`, `https://www.atfawry.com/ECommercePlugin/addCard/creatCardToken.jsp${q}`,
      `https://www.atfawry.com${FAWRY_PLUGIN_PATH}${q}#frag`, `https://evil.example${FAWRY_PLUGIN_PATH}${q}`, `https://www.atfawry.com.evil.example${FAWRY_PLUGIN_PATH}`,
      `https://user@www.atfawry.com${FAWRY_PLUGIN_PATH}`, `https://www.atfawry.com/ATFAWRY/PLUGIN/CARD-TOKEN`, `https://www.atfawry.com/`, `https://www.atfawry.com/../atfawry/plugin/card-token`,
      `http://127.0.0.1:3496${FAWRY_PLUGIN_PATH}${q}`,
    ]) {
      expect(isFawryPluginUrl(bad), bad).toBe(false);
    }
    expect(isFawryPluginUrl(`http://127.0.0.1:3496${FAWRY_PLUGIN_PATH}${q}`, { allowLocal: true })).toBe(true);
    expect(isFawryPluginUrl('http://127.0.0.1:3496/__fawry/3ds/1', { allowLocal: true })).toBe(false);
  });
  it('the card return query: added with a token id, failed with a reason; anything else is no return', () => {
    const of = (q: string) => parseCardReturn((k) => new URLSearchParams(q).get(k));
    expect(of('card=added&token_id=31')).toEqual({ kind: 'added', tokenId: 31 });
    for (const r of SAAS_CARD_RETURN_REASONS) expect(of(`card=failed&reason=${r}`)).toEqual({ kind: 'failed', reason: r });
    expect([...SAAS_CARD_RETURN_REASONS]).toEqual(['declined', 'cancelled', 'unverified', 'provider_error', 'session_expired']);
    expect(of('card=failed&reason=<script>')).toEqual({ kind: 'failed', reason: 'unknown' });
    expect(of('card=failed')).toEqual({ kind: 'failed', reason: 'unknown' });
    for (const none of ['', 'card=added', 'card=added&token_id=0', 'card=added&token_id=-1', 'card=added&token_id=1e3', 'card=added&token_id=99999999999', 'card=ok&token_id=3', 'token_id=3']) {
      expect(of(none), none).toBeNull();
    }
  });
});

describe('orders: the Fawry 3DS redirect allowlist', () => {
  it('https on Fawry hosts only', () => {
    expect([...FAWRY_REDIRECT_HOSTS]).toEqual(['atfawry.com', '*.atfawry.com', 'atfawry.fawrystaging.com']);
    for (const ok of ['https://atfawry.com/3ds?x=1', 'https://www.atfawry.com/ECommercePlugin/3ds', 'https://atfawry.fawrystaging.com/pay', 'https://a.b.atfawry.com:443/x']) {
      expect(isFawryRedirectUrl(ok), ok).toBe(true);
    }
    for (const bad of [
      'http://atfawry.com/3ds', 'https://atfawry.com.evil.example/', 'https://evilatfawry.com/', 'https://atfawry.com@evil.example/', 'https://evil.example/?u=https://atfawry.com',
      'javascript:alert(1)', 'https://atfawry.com:8443/', 'https://user:pw@atfawry.com/', ' https://atfawry.com/', 'https://atfawry.com/\\@evil', 'https://.atfawry.com/',
      'http://127.0.0.1:3491/__fawry/3ds/1',
    ]) {
      expect(isFawryRedirectUrl(bad), bad).toBe(false);
    }
  });
  it('the local fake host only with allowLocal (development and tests)', () => {
    expect(isFawryRedirectUrl('http://127.0.0.1:3491/__fawry/3ds/1', { allowLocal: true })).toBe(true);
    expect(isFawryRedirectUrl('http://localhost:3491/__fawry/3ds/1', { allowLocal: true })).toBe(true);
    expect(isFawryRedirectUrl('http://127.0.0.2/__fawry', { allowLocal: true })).toBe(false);
  });
  it('myFawry deep links: myfawry:// or fawry:// only', () => {
    expect(MYFAWRY_DEEP_LINK_RE.test('myfawry://pay?ref=9876543210')).toBe(true);
    expect(MYFAWRY_DEEP_LINK_RE.test('javascript://alert(1)')).toBe(false);
    expect(MYFAWRY_DEEP_LINK_RE.test('https://myfawry.com/pay')).toBe(false);
  });
});

describe('orders: limits, errors, readiness, registry, routes', () => {
  it('the limits of the plan (F8, §B.4)', () => {
    expect(SAAS_ORDER_LIMITS.initTimeoutMs).toBe(90_000);
    expect(SAAS_ORDER_LIMITS.paymentSlots).toBe(4);
    expect(SAAS_ORDER_LIMITS.cardAttemptsPerHour).toBe(10);
    expect(SAAS_ORDER_LIMITS.declinesPerHour).toBe(5);
  });
  it('the cart error codes are billing error codes; the blocks and readiness keys are extended', () => {
    for (const e of SAAS_PAY_ERRORS) expect(SAAS_BILLING_ERROR_CODES).toContain(e);
    expect(SAAS_CHECKOUT_BLOCKS).toContain('order_open');
    expect(SAAS_READINESS_KEYS).toContain('cart_api');
    expect(SAAS_READINESS_KEYS).toContain('cart_methods');
  });
  it('the saas-order model: read-only, the shared lists, no attempt / ref / link fields; read by support and accounting', () => {
    const values = (o: { value: unknown }[]) => o.map((x) => x.value);
    expect(values(SAAS_ORDER_STATE_OPTIONS)).toEqual([...SAAS_ORDER_STATES]);
    expect(values(SAAS_ORDER_CANCEL_REASON_OPTIONS)).toEqual([...SAAS_ORDER_CANCEL_REASONS]);
    expect(values(SAAS_CART_METHOD_OPTIONS)).toEqual([...SAAS_CART_METHODS]);
    const m = PLATFORM_MODELS['saas-order']!;
    expect(m.scope).toBe('platform');
    expect(m.table).toBe('saasOrders');
    expect(m.crud).toEqual({ create: false, update: false, delete: false });
    for (const f of Object.keys(m.fields)) expect(f).not.toMatch(/url|attempt$|ref|token|phone|card/i);
    const can = (role: 'support' | 'accounting' | 'sales' | 'content', perm: string) => hasPerm(platformPermsFor(role), perm);
    expect(can('support', 'saas-order:read')).toBe(true);
    expect(can('accounting', 'saas-order:read')).toBe(true);
    expect(can('sales', 'saas-order:read')).toBe(false);
    expect(can('content', 'saas-order:read')).toBe(false);
  });
  it('routes: the center cart routes take the order uuid, the console routes the engine id', () => {
    expect(API.saas.subscriptionOrders.create).toBe('/api/subscription/orders');
    expect(API.saas.subscriptionOrders.payCard(REF)).toBe(`/api/subscription/orders/${REF}/pay/card`);
    expect(API.saas.subscriptionOrders.addCard(REF)).toBe(`/api/subscription/orders/${REF}/pay/card/add`);
    expect(API.saas.subscriptionOrders.poll(REF)).toBe(`/api/subscription/orders/${REF}/poll`);
    expect(API.saas.subscriptionOrders.deleteSavedCard(7)).toBe('/api/subscription/saved-cards/7');
    expect(API.platform.billing.order(5)).toBe('/api/platform/billing/orders/5');
    expect(API.platform.billing.orderAction(5, 'apply-late-payment')).toBe('/api/platform/billing/orders/5/apply-late-payment');
  });
});
