/**
 * The fake Odoo's v1.2 cart (docs/ODOO-ECMS-API.md §16–§22; T1), over real HTTP: B1's order core, B2's payment endpoints
 * and the PCI spec trust it, so it is pinned here against the contract — create_order and its natural key, the methods,
 * init_payment by method and test card (3DS through the Fawry page and the return route, declined, tokenize-3DS →
 * needs_cvv, frictionless, a saved card + CVV), the shape errors, the two-phase 409 and the rebuilt replay, poll's
 * display, reset / cancel (paid, refused by Fawry, paid after cancel), late / unbooked bookings, a booking drift,
 * expiries, the order events and their signed callbacks, saved cards — and that card data never reaches the call log.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  OdooCancelOrderData, OdooCreateOrderData, OdooGetConfigData, OdooGetOrdersData, OdooInitPaymentData, OdooListEventsData, OdooListPaymentMethodsData,
  OdooListSavedCardsData, OdooOrder, OdooPollPaymentData, OdooResetPaymentData,
} from '@ecms/shared';
import { FakeOdoo, odooCallbackBody, signOdooCallback, startFakeOdooServer } from './fake-odoo-server.js';

const PK = `pk_ecms_${'b'.repeat(32)}`;
const fake = await startFakeOdooServer(0, new FakeOdoo());
const base = `http://127.0.0.1:${fake.port}`;

interface Env<T = Record<string, unknown>> {
  code: number;
  error: string | null;
  message: string;
  data: T;
  replayed: boolean;
  dry_run: boolean;
}

async function rpc<T = Record<string, unknown>>(callname: string, data: Record<string, unknown> = {}, environment = 'test'): Promise<Env<T>> {
  const res = await fetch(fake.url, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer cart-secret-cart-secret' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: { publickey: PK, callname, environment, data } }),
  });
  return ((await res.json()) as { result: Env<T> }).result;
}
const control = async <T = unknown>(path: string, body?: unknown): Promise<T> =>
  (await (await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as T;

let n = 0;
const key = (kind: string, ref = 'x') => `ecms-test-${kind}-${ref}-${++n}`;
let tenant = 100;
const RETURN = 'http://nour.ecms.localhost:4391/admin/subscription/result/';

/** A customer and the product, then an open order of 1140: its ref and the create reply. */
async function order(o: Record<string, unknown> = {}): Promise<{ ref: string; invoiceRef: string; customer: string; reply: Env<OdooCreateOrderData> }> {
  const t = ++tenant;
  const customer = `ecms:dev:test:${t}`;
  expect((await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: customer, name: 'مركز', phone_e164: '+201012345678', lang: 'ar' })).code).toBe(200);
  expect((await rpc('upsert_product', { idempotency_key: key('upsert_product'), code: 'ECMS-STD-M', name: { ar: 'شهري', en: 'Monthly' }, period: 'month' })).code).toBe(200);
  const ref = randomUUID();
  const invoiceRef = randomUUID();
  const reply = await rpc<OdooCreateOrderData>('create_order', createData(ref, invoiceRef, customer, o));
  return { ref, invoiceRef, customer, reply };
}
const createData = (ref: string, invoiceRef: string, customer: string, o: Record<string, unknown> = {}) => ({
  idempotency_key: key('create_order', ref), ecms_order_ref: ref, ecms_invoice_ref: invoiceRef, order_name: `ORD-2026-${String(++n).padStart(6, '0')}`, customer_ref: customer,
  product_code: 'ECMS-STD-M', description: { ar: 'اشتراك', en: 'Subscription' }, price_gross: 1140, period: 'month', period_start: '2026-11-01', period_end: '2026-11-30',
  due_date: '2026-11-01', expires_at: '2027-01-30T21:59:59Z', return_url: `${RETURN}${ref}`, lang: 'ar', ...o,
});
const init = <T = OdooInitPaymentData>(ref: string, method: string, extra: Record<string, unknown> = {}, k = key('init_payment', ref)) =>
  rpc<T>('init_payment', { idempotency_key: k, ecms_order_ref: ref, method, ...extra });
const card = (number: string, o: Record<string, unknown> = {}) => ({ card: { number, expiry_month: '09', expiry_year: '39', cvv: '123', holder: 'TEST HOLDER', ...o } });
const getOrder = async (ref: string) => (await rpc<{ order: OdooOrder }>('get_order', { ecms_order_ref: ref })).data.order;

/** a tiny receiver of the callbacks */
let hook: Server;
const received: { headers: IncomingMessage['headers']; body: string }[] = [];

beforeAll(async () => {
  hook = createServer((req, res) => {
    let b = '';
    req.on('data', (c: Buffer) => (b += c.toString('utf8')));
    req.on('end', () => {
      received.push({ headers: req.headers, body: b });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
});

afterAll(async () => {
  await new Promise<void>((r) => fake.server.close(() => r()));
  await new Promise<void>((r) => hook.close(() => r()));
});

beforeEach(() => {
  fake.fake.env = { ...FakeOdoo.defaultEnv(), callbackUrl: `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`, callbackSecret: 'cart-callback-secret' };
  fake.fake.faults = [];
});

describe('get_config.cart and the v1.2 switch (§19.6)', () => {
  it('the cart is announced with its methods; without the addon the v1.2 names are unknown', async () => {
    const c = await rpc<OdooGetConfigData>('get_config');
    expect(c.data.cart).toEqual({ available: true, card_entry: 'native', saved_cards: true, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'], reference_hours: 48, card_mode: 'server_side' });
    fake.fake.env.cardMode = 'express_checkout';
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ methods: ['pay_at_fawry', 'wallet', 'myfawry'], card_mode: null });
    fake.fake.env.cart = false;
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toBeUndefined();
    expect(await rpc('get_order', { ecms_order_ref: randomUUID() })).toMatchObject({ code: 404, error: 'unknown_call_name' });
  });
});

describe('create_order (§18.1)', () => {
  it('VAT included from the snapshot tax; open, no attempt; the natural key answers created: false; conflicts', async () => {
    const { ref, invoiceRef, customer, reply } = await order();
    expect(reply.code).toBe(200);
    expect(reply.data.created).toBe(true);
    expect(reply.data.order).toMatchObject({
      ecms_order_ref: ref, ecms_invoice_ref: invoiceRef, state: 'open', price_gross: 1140, amount_untaxed: 1000, amount_tax: 140, attempt: null, attempts: 0, invoice: null,
      method: null, booking_error: null, paid_after_cancel: false,
    });
    const again = await rpc<OdooCreateOrderData>('create_order', createData(ref, invoiceRef, customer));
    expect(again.data).toMatchObject({ created: false, order: { ecms_order_ref: ref } });
    expect(await rpc('create_order', createData(ref, invoiceRef, customer, { price_gross: 999 }))).toMatchObject({ code: 409, error: 'order_ref_conflict' });
    // one open order per customer: a second one names the first
    expect(await rpc('create_order', createData(randomUUID(), randomUUID(), customer))).toMatchObject({ code: 409, error: 'order_open', data: { ecms_order_ref: ref } });
    // an invoice ref already used by an order
    const other = await order();
    expect(await rpc('create_order', createData(randomUUID(), invoiceRef, other.customer))).toMatchObject({ code: 409, error: 'invoice_ref_conflict' });
  });

  it('refusals: the return URL, an unknown customer, a total the tax computes differently; invalid fields claim no key', async () => {
    const { customer } = await order();
    await rpc('cancel_order', { idempotency_key: key('cancel_order'), ecms_order_ref: (await order()).ref, reason: 'admin' });
    const k = key('create_order');
    const bad = { ...createData(randomUUID(), randomUUID(), customer), idempotency_key: k };
    expect(await rpc('create_order', { ...bad, order_name: 'SUB-2026-000001' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'order_name' } });
    expect(await rpc('create_order', { ...bad, expires_at: '2026-10-01T00:00:00Z' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'expires_at' } });
    // a state check under the key (it claims the key: another payload under it would be a conflict)
    expect(await rpc('create_order', { ...bad, idempotency_key: key('create_order'), return_url: 'https://evil.example/?u=https://x.ecms.tadreb.live/' })).toMatchObject({ code: 400, error: 'invalid_return_url' });
    expect(await rpc('create_order', { ...bad, idempotency_key: key('create_order'), customer_ref: 'ecms:dev:test:999999' })).toMatchObject({ code: 404, error: 'customer_not_found' });
    fake.fake.env.amountDrift = 0.01;
    expect(await rpc('create_order', { ...bad, idempotency_key: key('create_order') })).toMatchObject({ code: 503, error: 'environment_not_configured' });
    fake.fake.env.amountDrift = 0;
    // the key k was never claimed by the invalid requests: it creates the order now (the customer's other order is open: cancel it first)
    for (const o of fake.fake.orders.values()) if (o.customerRef === customer && o.state === 'open') o.state = 'cancelled';
    expect((await rpc<OdooCreateOrderData>('create_order', bad)).data.created).toBe(true);
  });

  it('a dry run answers the fixture and stores nothing', async () => {
    fake.fake.env.sandbox = false;
    const ref = randomUUID();
    const r = await rpc<OdooCreateOrderData>('create_order', createData(ref, randomUUID(), 'ecms:dev:test:1'));
    expect(r).toMatchObject({ code: 200, dry_run: true, data: { created: true, order: { order_id: 0, state: 'open', amount_untaxed: 1000, amount_tax: 140 } } });
    expect(await rpc('get_order', { ecms_order_ref: ref })).toMatchObject({ code: 404, error: 'order_not_found', dry_run: true });
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ available: false, methods: [] });
  });
});

describe('list_payment_methods and get_orders (§19.1, §18.2)', () => {
  it('the four methods in order; an express_checkout card is never one; a closed order has none', async () => {
    const { ref } = await order();
    const m = await rpc<OdooListPaymentMethodsData>('list_payment_methods', { ecms_order_ref: ref });
    expect(m.data.methods).toEqual([
      { code: 'card', rail: 'creditcard', provider: 'fawry', provider_state: 'test', mode: 'server_side', saved_cards: true }, { code: 'pay_at_fawry', reference_hours: 48 },
      { code: 'wallet', subtypes: ['r2p', 'qr'] }, { code: 'myfawry' },
    ]);
    fake.fake.env.cardMode = 'express_checkout';
    expect((await rpc<OdooListPaymentMethodsData>('list_payment_methods', { ecms_order_ref: ref })).data.methods.map((x) => x.code)).toEqual(['pay_at_fawry', 'wallet', 'myfawry']);
    expect(await init(ref, 'card', card('4111111111111111'))).toMatchObject({ code: 400, error: 'method_unavailable' });
    fake.fake.env.cardMode = 'server_side';
    await rpc('cancel_order', { idempotency_key: key('cancel_order', ref), ecms_order_ref: ref, reason: 'admin' });
    expect((await rpc<OdooListPaymentMethodsData>('list_payment_methods', { ecms_order_ref: ref })).data.methods).toEqual([]);
    const missing = randomUUID();
    const g = await rpc<OdooGetOrdersData>('get_orders', { refs: [ref, missing, ref] });
    expect(g.data.orders.map((o) => o.ecms_order_ref)).toEqual([ref]);
    expect(g.data.missing).toEqual([missing]);
    expect(await rpc('get_orders', { refs: [] })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'refs' } });
  });
});

describe('init_payment: cards (§19.2)', () => {
  it('3DS: redirect_3ds with the attempt and the order pending; the Fawry page and its return → 303 to the order; paid, booked, the card saved', async () => {
    const { ref, invoiceRef, customer } = await order();
    const r = await init(ref, 'card', card('4000000000000002'));
    expect(r.code).toBe(200);
    expect(r.data.status).toBe('redirect_3ds');
    const redirect = (r.data as Extract<OdooInitPaymentData, { status: 'redirect_3ds' }>).redirect_url;
    expect(redirect).toMatch(new RegExp(`^${base}/__fawry/3ds/\\d+$`));
    expect(r.data.order).toMatchObject({ state: 'pending', method: 'card', attempts: 1, attempt: { state: 'pending', reference: null, error: null } });
    const page = await (await fetch(redirect)).text();
    expect(page).toContain('fawry-3ds-approve');
    const tx = /\/(\d+)$/.exec(redirect)![1]!;
    const back = await fetch(`${base}/payment/fawry/return`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `tx=${tx}&decision=approve&fawryRef=123&signature=abc` });
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe(`${RETURN}${ref}`); // Fawry's parameters are never forwarded
    const o = await getOrder(ref);
    expect(o).toMatchObject({ state: 'paid', attempt: { state: 'done', booked: true }, booking_error: null, paid_after_cancel: false });
    expect(o.invoice).toMatchObject({ ecms_invoice_ref: invoiceRef, payment_state: 'paid', amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 });
    expect(o.invoice!.payments).toHaveLength(1);
    expect(o.invoice!.invoice_date).toBe(o.invoice!.due_date);
    const types = fake.fake.events.filter((e) => e.ecms_invoice_ref === invoiceRef).map((e) => e.type);
    expect(types).toEqual(['order.pending', 'invoice.paid', 'order.paid']);
    const cards = await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer });
    expect(cards.data.saved_cards).toEqual([{ token_id: expect.any(Number), brand: 'visa', last_four: '0002', label: '•••• 0002' }]);
    expect(await init(ref, 'pay_at_fawry')).toMatchObject({ code: 409, error: 'order_paid' });
  });

  it('declined: 402 with the reason, the order open again; 3DS declined; frictionless; tokenize-3DS → needs_cvv, then the saved card + CVV pays', async () => {
    const a = await order();
    expect(await init(a.ref, 'card', card('4000000000000010'))).toMatchObject({ code: 402, error: 'payment_declined', data: { reason: 'declined' } });
    expect(await getOrder(a.ref)).toMatchObject({ state: 'open', attempt: { state: 'error', error: 'declined' } });
    const r3 = await init(a.ref, 'card', card('4000000000000002'));
    const tx3 = /\/(\d+)$/.exec((r3.data as { redirect_url: string }).redirect_url)![1]!;
    expect((await fetch(`${base}/payment/fawry/return?tx=${tx3}&decision=decline`, { redirect: 'manual' })).status).toBe(303);
    expect(await getOrder(a.ref)).toMatchObject({ state: 'open', attempts: 2, attempt: { error: 'three_ds_failed' } });
    // refused at tokenization (O2's test card)
    expect(await init(a.ref, 'card', card('4000000000000069'))).toMatchObject({ code: 402, error: 'payment_declined', data: { reason: 'card_rejected' } });
    expect(await getOrder(a.ref)).toMatchObject({ state: 'open', attempt: { error: 'card_rejected' } });
    expect(await init(a.ref, 'card', card('4111111111111111'))).toMatchObject({ code: 200, data: { status: 'paid', order: { state: 'paid' } } });

    const b = await order();
    const t = await init(b.ref, 'card', card('4000000000003063'));
    const tx = /\/(\d+)$/.exec((t.data as { redirect_url: string }).redirect_url)![1]!;
    await fetch(`${base}/payment/fawry/return?tx=${tx}&decision=approve`, { redirect: 'manual' });
    const after = await getOrder(b.ref);
    expect(after).toMatchObject({ state: 'open', attempt: { state: 'error', error: 'card_saved_needs_cvv', card_saved_needs_cvv: true, token_id: expect.any(Number) } });
    const paid = await init(b.ref, 'card', { token_id: after.attempt!.token_id, cvv: '321' });
    expect(paid).toMatchObject({ code: 200, data: { status: 'paid', order: { state: 'paid', attempt: { token_id: after.attempt!.token_id } } } });
  });

  it('shape errors claim no key: neither or both card inputs, a bad CVV, a non-integer token, another customer\'s token, a bad ref', async () => {
    const { ref } = await order();
    const other = await order();
    await init(other.ref, 'card', card('4111111111111111'));
    const foreignToken = fake.fake.tokens.find((t) => t.customerRef === other.customer)!.tokenId;
    const k = key('init_payment', ref);
    expect(await init(ref, 'card', {}, k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'number' } });
    expect(await init(ref, 'card', { ...card('4111111111111111'), token_id: 1, cvv: '123' }, k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'number' } });
    expect(await init(ref, 'card', card('4111111111111112'), k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'number' } });
    expect(await init(ref, 'card', card('4111111111111111', { expiry_year: '20' }), k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'expiry' } });
    expect(await init(ref, 'card', card('4111111111111111', { cvv: '12' }), k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'cvv' } });
    expect(await init(ref, 'card', { token_id: foreignToken, cvv: '1' }, k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'cvv' } });
    expect(await init(ref, 'card', { token_id: '7', cvv: '123' }, k)).toMatchObject({ code: 404, error: 'token_not_found' });
    expect(await init(ref, 'wallet', { wallet: { subtype: 'r2p', phone: '0123' } }, k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'wallet' } });
    expect(await rpc('init_payment', { idempotency_key: k, ecms_order_ref: 'NOT-A-REF', method: 'card' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'ecms_order_ref' } });
    expect(await init(ref, 'bank', {}, k)).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'method' } });
    // another customer's token: refused under its key (a state check), nothing created
    expect(await init(ref, 'card', { token_id: foreignToken, cvv: '123' })).toMatchObject({ code: 404, error: 'token_not_found' });
    expect((await getOrder(ref)).attempts).toBe(0);
    expect(await init(ref, 'card', card('4111111111111111'), k)).toMatchObject({ code: 200, data: { status: 'paid' } });
  });

  it('PCI: the call log drops card, cvv and wallet; only the last 4 digits are seen; the hash leaves the card out', async () => {
    const { ref } = await order();
    const k = key('init_payment', ref);
    const first = await init(ref, 'card', card('4000000000000002'), k);
    // the same key with another card is a replay of the transaction (F5: the card is not in the hash), never a second charge
    const again = await init(ref, 'card', card('4111111111111111'), k);
    expect(again).toMatchObject({ code: 200, replayed: true, data: { status: 'redirect_3ds' } });
    expect((again.data as { redirect_url: string }).redirect_url).toBe((first.data as { redirect_url: string }).redirect_url);
    expect((await getOrder(ref)).attempts).toBe(1);
    const calls = fake.fake.callsOf('init_payment').filter((c) => c.data['ecms_order_ref'] === ref);
    for (const c of calls) {
      expect(c.data['card']).toBe('[dropped]');
      expect(JSON.stringify(c)).not.toMatch(/4000000000000002|4111111111111111|"123"/);
    }
    const w = await order();
    await init(w.ref, 'wallet', { wallet: { subtype: 'r2p', phone: '01012345678' } });
    const wc = fake.fake.callsOf('init_payment').at(-1)!;
    expect(wc.data['wallet']).toBe('[dropped]');
    expect(JSON.stringify(fake.fake.orderList())).not.toMatch(/01012345678|4000000000000002/);
    expect(await control<string[]>('/__card_seen')).toEqual(expect.arrayContaining(['0002']));
    for (const s of await control<string[]>('/__card_seen')) expect(s).toMatch(/^\d{4}$/);
  });
});

describe('init_payment: references, wallets, myFawry; poll_payment (§19.2, §19.3)', () => {
  it('Pay at Fawry: a reference with its expiry and amount; paid at a kiosk; a second payment is a credit', async () => {
    const { ref, invoiceRef } = await order();
    const r = await init(ref, 'pay_at_fawry');
    expect(r.data).toMatchObject({ status: 'awaiting_offline_payment', amount: 1140, reference: expect.stringMatching(/^\d{10}$/), expires_at: expect.stringMatching(/Z$/) });
    expect(r.data.order).toMatchObject({ state: 'pending', attempt: { state: 'pending', method: 'pay_at_fawry' } });
    expect(await init(ref, 'myfawry')).toMatchObject({ code: 409, error: 'payment_in_progress' });
    await control('/__fawry/kiosk', { reference: (r.data as { reference: string }).reference });
    expect(await getOrder(ref)).toMatchObject({ state: 'paid', invoice: { ecms_invoice_ref: invoiceRef, payment_state: 'paid' } });
    await control('/__order_pay', { ref });
    expect((await getOrder(ref)).invoice).toMatchObject({ overpaid_amount: 1140, payment_state: 'paid' });
  });

  it('wallets (R2P and QR) and myFawry; poll answers the display only when asked for a live QR / myFawry attempt', async () => {
    const a = await order();
    expect((await init(a.ref, 'wallet', { wallet: { subtype: 'r2p', phone: '01012345678' } })).data).toMatchObject({ status: 'awaiting_wallet_approval' });
    expect((await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: a.ref, display: true })).data.display).toBeNull();
    await control('/__fawry/wallet', { ref: a.ref });
    expect((await getOrder(a.ref)).state).toBe('paid');

    const b = await order();
    const q = await init(b.ref, 'wallet', { wallet: { subtype: 'qr' } });
    expect(q.data).toMatchObject({ status: 'awaiting_wallet_scan', wallet_qr: expect.stringMatching(/^data:image\/png;base64,/) });
    expect((await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: b.ref })).data.display).toBeNull();
    expect((await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: b.ref, display: true })).data.display).toMatchObject({ wallet_qr: expect.stringMatching(/^data:/), deep_link: null });
    await control('/__fawry/wallet', { ref: b.ref, approve: false });
    expect(await getOrder(b.ref)).toMatchObject({ state: 'open', attempt: { error: 'declined' } });

    const c = await order();
    const m = await init(c.ref, 'myfawry');
    expect(m.data).toMatchObject({ status: 'awaiting_myfawry', deep_link: expect.stringMatching(/^myfawry:\/\/pay\?ref=\d+$/), qr: expect.stringMatching(/^data:/) });
    expect((await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: c.ref, display: true })).data.display).toMatchObject({ deep_link: expect.stringMatching(/^myfawry:/) });
    await control('/__fawry/myfawry', { ref: c.ref });
    expect((await getOrder(c.ref)).state).toBe('paid');
  });

  it('expiries: a reference expires (order.failed), an order past expires_at expires (order.expired)', async () => {
    const { ref } = await order();
    await init(ref, 'pay_at_fawry');
    await control('/__clock', { advanceSec: 49 * 3600 });
    const p = await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: ref });
    expect(p.data.order).toMatchObject({ state: 'open', attempt: { state: 'cancel', error: 'expired' } });
    await control('/__clock', { advanceSec: 120 * 86_400 });
    await control('/__cron', {});
    expect((await getOrder(ref)).state).toBe('expired');
    expect(fake.fake.events.filter((e) => e.ecms_order_ref === ref).map((e) => e.type)).toEqual(['order.pending', 'order.failed', 'order.expired']);
    await control('/__clock', { advanceSec: -(49 * 3600 + 120 * 86_400) });
  });

  it('a late booking is booked by the next poll; an unbooked paid order has no invoice until the cron; a booking drift is amount_mismatch', async () => {
    const a = await order();
    await init(a.ref, 'pay_at_fawry');
    await control('/__order_pay', { ref: a.ref, late: true });
    expect(await getOrder(a.ref)).toMatchObject({ state: 'pending', attempt: { state: 'done', booked: false }, invoice: null });
    expect((await rpc<OdooPollPaymentData>('poll_payment', { ecms_order_ref: a.ref })).data.order).toMatchObject({ state: 'paid', attempt: { booked: true } });

    const b = await order();
    await init(b.ref, 'myfawry');
    await control('/__order_pay', { ref: b.ref, unbooked: true });
    // O2: the money is in, the booking is not: the order stays pending, attempt done / booked false, and nothing else may start
    expect(await getOrder(b.ref)).toMatchObject({ state: 'pending', attempt: { state: 'done', booked: false }, invoice: null });
    expect(await init(b.ref, 'pay_at_fawry')).toMatchObject({ code: 409, error: 'order_paid' });
    expect((await rpc<OdooResetPaymentData>('reset_payment', { idempotency_key: key('reset_payment', b.ref), ecms_order_ref: b.ref })).data.outcome).toBe('paid_not_reset');
    expect((await rpc<OdooCancelOrderData>('cancel_order', { idempotency_key: key('cancel_order', b.ref), ecms_order_ref: b.ref, reason: 'lock' })).data.outcome).toBe('paid_not_cancelled');
    expect((await getOrder(b.ref)).state).toBe('pending');
    await control('/__cron', {});
    expect(await getOrder(b.ref)).toMatchObject({ state: 'paid', invoice: { payment_state: 'paid' } });

    fake.fake.env.bookingDrift = 1;
    const c = await order();
    await init(c.ref, 'card', card('4111111111111111'));
    expect(await getOrder(c.ref)).toMatchObject({ state: 'paid', booking_error: 'amount_mismatch', invoice: { amount_total: 1141, payment_state: 'partial' } });
  });
});

describe('two-phase and replays (§16.2, §19.2)', () => {
  it('a lost answer while Odoo still runs: 409 request_in_progress for 5 minutes, then the reply rebuilt from the transaction', async () => {
    const { ref } = await order();
    const k = key('init_payment', ref);
    fake.fake.faults.push({ callname: 'init_payment', kind: 'timeout', applied: true, processing: true, delayMs: 50 });
    await expect(init(ref, 'pay_at_fawry', {}, k)).rejects.toThrow();
    expect(await init(ref, 'pay_at_fawry', {}, k)).toMatchObject({ code: 409, error: 'request_in_progress' });
    await control('/__clock', { advanceSec: 301 });
    const r = await init(ref, 'pay_at_fawry', {}, k);
    expect(r).toMatchObject({ code: 200, replayed: true, data: { status: 'awaiting_offline_payment' } });
    expect((r.data as { reference: string }).reference).toBe((await getOrder(ref)).attempt!.reference);
    expect((await getOrder(ref)).attempts).toBe(1);
    await control('/__clock', { advanceSec: -301 });
    // a declined attempt's replay answers the decline again; another method under the key is a conflict
    const d = await order();
    const dk = key('init_payment', d.ref);
    await init(d.ref, 'card', card('4000000000000010'), dk);
    expect(await init(d.ref, 'card', card('4000000000000010'), dk)).toMatchObject({ code: 402, error: 'payment_declined', replayed: true, data: { reason: 'declined' } });
    expect(await init(d.ref, 'myfawry', {}, dk)).toMatchObject({ code: 409, error: 'idempotency_key_conflict' });
  });
});

describe('reset_payment and cancel_order (§18.3, §18.4)', () => {
  it('reset: the live attempt cancelled at Fawry, the order open; refused by Fawry → 502 and nothing changes; nothing live; paid → 409', async () => {
    const { ref } = await order();
    await init(ref, 'pay_at_fawry');
    await control('/__fawry/refuse', { ref });
    expect(await rpc('reset_payment', { idempotency_key: key('reset_payment', ref), ecms_order_ref: ref })).toMatchObject({ code: 502, error: 'provider_error' });
    expect((await getOrder(ref)).state).toBe('pending');
    fake.fake.orders.get(ref)!.txs.at(-1)!.refusing = false;
    const r = await rpc<OdooResetPaymentData>('reset_payment', { idempotency_key: key('reset_payment', ref), ecms_order_ref: ref });
    expect(r.data).toMatchObject({ outcome: 'reset', order: { state: 'open', attempt: { state: 'cancel', error: 'cancelled' } } });
    expect((await rpc<OdooResetPaymentData>('reset_payment', { idempotency_key: key('reset_payment', ref), ecms_order_ref: ref })).data.outcome).toBe('nothing_to_reset');
    await init(ref, 'myfawry');
    await control('/__order_pay', { ref, late: true });
    expect((await rpc<OdooResetPaymentData>('reset_payment', { idempotency_key: key('reset_payment', ref), ecms_order_ref: ref })).data).toMatchObject({ outcome: 'paid_not_reset', order: { state: 'paid' } });
    expect(await rpc('reset_payment', { idempotency_key: key('reset_payment', ref), ecms_order_ref: ref })).toMatchObject({ code: 409, error: 'order_paid' });
  });

  it('cancel: cancelled (idempotent on the state); a paid order is paid_not_cancelled, never a 409; money after a cancel → paid_after_cancel', async () => {
    const { ref } = await order();
    await init(ref, 'pay_at_fawry');
    const c = await rpc<OdooCancelOrderData>('cancel_order', { idempotency_key: key('cancel_order', ref), ecms_order_ref: ref, reason: 'lock' });
    expect(c.data).toMatchObject({ outcome: 'cancelled', order: { state: 'cancelled' } });
    expect((await rpc<OdooCancelOrderData>('cancel_order', { idempotency_key: key('cancel_order', ref), ecms_order_ref: ref, reason: 'lock' })).data.outcome).toBe('already_cancelled');
    expect(await init(ref, 'myfawry')).toMatchObject({ code: 409, error: 'order_closed' });
    await control('/__order_pay', { ref });
    expect(await getOrder(ref)).toMatchObject({ state: 'paid', paid_after_cancel: true });
    expect((await rpc<OdooCancelOrderData>('cancel_order', { idempotency_key: key('cancel_order', ref), ecms_order_ref: ref, reason: 'lock' })).data).toMatchObject({ outcome: 'paid_not_cancelled', order: { state: 'paid' } });
  });
});

describe('order events, callbacks and saved cards (§21, §19.4, §19.5)', () => {
  it('order events carry both refs, are signed like Odoo and served by list_events; invoice events keep their v1.1 bytes', async () => {
    received.length = 0;
    const { ref, invoiceRef } = await order();
    await init(ref, 'pay_at_fawry');
    await fake.fake.settle();
    const pending = received.find((r) => JSON.parse(r.body).type === 'order.pending')!;
    expect(JSON.parse(pending.body)).toMatchObject({ type: 'order.pending', environment: 'test', data: { ecms_invoice_ref: invoiceRef, ecms_order_ref: ref } });
    const ts = String(pending.headers['x-ecms-timestamp']);
    expect(pending.headers['x-ecms-signature']).toBe(signOdooCallback('cart-callback-secret', ts, pending.body));
    expect(odooCallbackBody({ event_id: 'e', type: 'invoice.paid', occurred_at: 't', environment: 'test', ecms_invoice_ref: 'r' })).toBe('{"event_id":"e","type":"invoice.paid","occurred_at":"t","environment":"test","data":{"ecms_invoice_ref":"r"}}');
    const feed = await rpc<OdooListEventsData>('list_events', { cursor: null, limit: 200 });
    const item = feed.data.events.find((e) => e.ecms_order_ref === ref);
    expect(item).toMatchObject({ type: 'order.pending', ecms_invoice_ref: invoiceRef, ecms_order_ref: ref });
  });

  it('saved cards: listed per customer with a normalized brand; delete archives; an unknown customer or token → 404 token_not_found', async () => {
    const { ref, customer } = await order();
    await init(ref, 'card', card('5555555555554444'));
    const tx = fake.fake.orders.get(ref)!.txs.at(-1)!;
    fake.fake.threeDs(tx.id, true);
    const list = (await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards;
    expect(list).toEqual([{ token_id: expect.any(Number), brand: 'mastercard', last_four: '4444', label: '•••• 4444' }]);
    expect(await rpc('delete_saved_card', { idempotency_key: key('delete_saved_card'), customer_ref: 'ecms:dev:test:999998', token_id: list[0]!.token_id })).toMatchObject({ code: 404, error: 'token_not_found' });
    expect(await rpc('delete_saved_card', { idempotency_key: key('delete_saved_card'), customer_ref: customer, token_id: list[0]!.token_id })).toMatchObject({ code: 200, data: { deleted: true } });
    expect((await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards).toEqual([]);
    expect(await rpc('list_saved_cards', { customer_ref: 'ecms:dev:test:999997' })).toMatchObject({ code: 404, error: 'customer_not_found' });
  });
});
