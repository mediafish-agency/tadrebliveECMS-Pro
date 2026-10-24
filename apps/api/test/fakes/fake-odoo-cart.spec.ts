/**
 * The fake Odoo's cart (docs/ODOO-ECMS-API.md v1.2 §16–§22, v1.3 §23; T1), over real HTTP: B1's order core, B2's payment
 * endpoints and the PCI spec trust it, so it is pinned here against the contract — create_order and its natural key, the
 * methods, v1.3's card (start_card_tokenization, the fake Fawry plugin page and its multipart post, Odoo's card return
 * controller and every reason it answers, then init_payment with the saved token only: 3DS through the Fawry page and
 * the return route, frictionless, declined; card data refused `card_data_not_accepted`), the shape errors, the two-phase
 * 409 and the rebuilt replay, poll's display, reset / cancel (paid, refused by Fawry, paid after cancel), late /
 * unbooked bookings, a booking drift, expiries, the order events and their signed callbacks, saved cards — and that no
 * card data ever reaches the fake Odoo. v1.4 (§24, Phase 10): order lines — create_order with `lines` and every refusal,
 * the split per line, the natural key with lines, the lines of the order and of the invoice booked at payment, a
 * `change` order paid / expired / cancelled `repriced`, `/__env {lines: false}` (a v1.3 Odoo), `linesDrift` and the
 * products of §24.2; O1's settled points (cart doc/API.md §9 items 12–18: the key order, `quantity` a JSON integer, the
 * natural key — since cart 19.0.1.2.1 a v1.3 request compares its one line too) and the invoice product (api addon §7A;
 * on by default, as production); api 19.0.1.5.1: a company not in EGP is not configured.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  OdooCancelOrderData, OdooCreateOrderData, OdooGetConfigData, OdooGetOrdersData, OdooInitPaymentData, OdooListEventsData, OdooListPaymentMethodsData,
  OdooListSavedCardsData, OdooOrder, OdooPollPaymentData, OdooResetPaymentData,
  OdooGetInvoicesData, OdooInvoice,
} from '@ecms/shared';
import { FakeOdoo, odooCallbackBody, parseMultipart, signOdooCallback, startFakeOdooServer } from './fake-odoo-server.js';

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
const getOrder = async (ref: string) => (await rpc<{ order: OdooOrder }>('get_order', { ecms_order_ref: ref })).data.order;
const CARD_PAGE = 'http://nour.ecms.localhost:4391/admin/subscription/pay/';

/** start_card_tokenization for the order (ECMS's card page as its return URL). */
const startPlugin = (ref: string, o: Record<string, unknown> = {}) =>
  rpc<{ plugin_url: string; expires_at: string }>('start_card_tokenization', { ecms_order_ref: ref, return_url: `${CARD_PAGE}${ref}/card`, lang: 'ar', ...o });

/** The fake Fawry plugin page's submit (as the browser posts it): the auto-post page's form action and its fields. */
async function pluginSubmit(pluginUrl: string, number: string): Promise<{ action: string; fields: Record<string, string> }> {
  const q = new URL(pluginUrl).searchParams;
  const form = new URLSearchParams({ accNo: q.get('accNo') ?? '', customerProfileId: q.get('customerProfileId') ?? '', returnUrl: q.get('returnUrl') ?? '', locale: q.get('locale') ?? '', cardNumber: number, expiry: '09/39', cvv: '123' });
  const html = await (await fetch(`${base}/atfawry/plugin/card-token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).text();
  const action = /<form id="back" method="post" action="([^"]+)" enctype="multipart\/form-data">/.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? '';
  const fields: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
    fields[m[1]!] = m[2]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  return { action, fields };
}

/** POST the plugin's fields to Odoo's card return (multipart, as Fawry does): the 303's Location. */
async function postReturn(action: string, fields: Record<string, string>, as: 'multipart' | 'urlencoded' = 'multipart'): Promise<{ status: number; location: string | null }> {
  let body: FormData | URLSearchParams;
  if (as === 'multipart') {
    body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
  } else body = new URLSearchParams(fields);
  const r = await fetch(action, { method: 'POST', body, redirect: 'manual' });
  return { status: r.status, location: r.headers.get('location') };
}

/** A card added through the plugin, end to end (start → page → post → return): the token id of the redirect. */
async function addCard(ref: string, number = '4000000000000002'): Promise<number> {
  const s = await startPlugin(ref);
  expect(s.code, JSON.stringify(s)).toBe(200);
  const { action, fields } = await pluginSubmit(s.data.plugin_url, number);
  const r = await postReturn(action, fields);
  expect(r.status).toBe(303);
  const back = new URL(r.location!);
  expect(back.searchParams.get('card')).toBe('added');
  return Number(back.searchParams.get('token_id'));
}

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
    expect(c.data.cart).toEqual({ available: true, card_entry: 'fawry_plugin', saved_cards: true, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'], reference_hours: 48, card_mode: 'server_side', lines: true, max_lines: 10 });
    // a v1.2 Odoo (the card typed in ECMS): card_entry native, and no start_card_tokenization
    fake.fake.env.cardEntry = 'native';
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ card_entry: 'native' });
    expect(await rpc('start_card_tokenization', { ecms_order_ref: randomUUID(), return_url: `${CARD_PAGE}x/card`, lang: 'ar' })).toMatchObject({ code: 404, error: 'unknown_call_name' });
    fake.fake.env.cardEntry = 'fawry_plugin';
    fake.fake.env.cardMode = 'express_checkout';
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ methods: ['pay_at_fawry', 'wallet', 'myfawry'], card_mode: 'express_checkout' });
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
    expect(await init(ref, 'card', { token_id: 1 })).toMatchObject({ code: 400, error: 'method_unavailable' });
    expect(await startPlugin(ref)).toMatchObject({ code: 400, error: 'method_unavailable' });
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

describe('v1.3: the card by Fawry\'s plugin (§23)', () => {
  it('start_card_tokenization → the plugin page → its multipart post → Odoo\'s return 303s to ECMS\'s card page; the token is saved', async () => {
    const { ref, customer } = await order();
    const s = await startPlugin(ref);
    expect(s.code).toBe(200);
    const plugin = new URL(s.data.plugin_url);
    expect(plugin.origin + plugin.pathname).toBe(`${base}/atfawry/plugin/card-token`);
    expect(plugin.searchParams.get('accNo')).toBeTruthy();
    expect(plugin.searchParams.get('locale')).toBe('ar');
    expect(plugin.searchParams.get('customerProfileId')).toBe(String(fake.fake.customers.get(customer)!.partnerId));
    // the plugin's returnUrl is Odoo's own controller with a nonce — never ECMS's page
    const returnUrl = plugin.searchParams.get('returnUrl')!;
    expect(returnUrl).toMatch(new RegExp(`^${base}/ecms/fawry/card/return/[A-Za-z0-9_-]{43}$`));
    expect(Date.parse(s.data.expires_at) - fake.fake.now()).toBeGreaterThan(14 * 60_000);
    expect(JSON.stringify(fake.fake.cardSessionList())).not.toContain(returnUrl.split('/').at(-1)!); // only the nonce's hash is kept
    const page = await (await fetch(s.data.plugin_url)).text();
    expect(page).toContain('fawry-plugin-number');
    const { action, fields } = await pluginSubmit(s.data.plugin_url, '4000000000000002');
    expect(action).toBe(returnUrl);
    const posted = JSON.parse(fields['card']!) as Record<string, unknown>;
    expect(posted).toMatchObject({ token: expect.stringMatching(/^[0-9a-f]{64}$/), lastFourDigits: '0002', firstSixDigits: '400000', brand: 'Visa Card' });
    expect(fields['statusCode']).toBe('200');
    const r = await postReturn(action, fields);
    expect(r.status).toBe(303);
    const back = new URL(r.location!);
    expect(back.origin + back.pathname).toBe(`http://nour.ecms.localhost:4391/admin/subscription/pay/${ref}/card`);
    expect([...back.searchParams.keys()].sort()).toEqual(['card', 'token_id']);
    expect(back.searchParams.get('card')).toBe('added');
    // Fawry's token, the first six digits and its text never on the URL
    expect(r.location).not.toContain(String(posted['token']));
    expect(r.location).not.toMatch(/400000|Operation/);
    const cards = (await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards;
    expect(cards).toEqual([{ token_id: Number(back.searchParams.get('token_id')), brand: 'visa', last_four: '0002', label: '•••• 0002' }]);
    expect(JSON.stringify(cards)).not.toContain(String(posted['token']));
    // the session is single use: the same post again → session_expired
    const again = await postReturn(action, fields);
    expect(new URL(again.location!).searchParams.get('reason')).toBe('session_expired');
    // the same Fawry token posted on a new session is reused, never a second payment.token
    const s2 = await startPlugin(ref);
    const nonce2 = new URL(s2.data.plugin_url).searchParams.get('returnUrl')!;
    const r2 = await postReturn(nonce2, fields, 'urlencoded');
    expect(new URL(r2.location!).searchParams.get('token_id')).toBe(back.searchParams.get('token_id'));
    expect(fake.fake.tokens.filter((t) => t.customerRef === customer)).toHaveLength(1);
  });

  it('every reason: declined by the plugin, cancelled, unverified, provider_error, session_expired; an unknown nonce is a plain page; card[token] keys', async () => {
    const { ref, customer } = await order();
    const reason = async (fn: (pluginUrl: string, returnUrl: string) => Promise<{ location: string | null; status: number }>) => {
      const s = await startPlugin(ref);
      const r = await fn(s.data.plugin_url, new URL(s.data.plugin_url).searchParams.get('returnUrl')!);
      expect(r.status).toBe(303);
      const u = new URL(r.location!);
      expect(u.searchParams.get('card')).toBe('failed');
      return u.searchParams.get('reason');
    };
    // the plugin refuses the card: statusCode ≠ 200
    expect(await reason(async (p) => {
      const { action, fields } = await pluginSubmit(p, '4000000000000069');
      expect(fields['card']).toBeUndefined();
      return postReturn(action, fields);
    })).toBe('declined');
    // «Cancel»: a GET of returnUrl with no data
    expect(await reason(async (_p, ret) => {
      const r = await fetch(ret, { redirect: 'manual' });
      return { status: r.status, location: r.headers.get('location') };
    })).toBe('cancelled');
    // a token Fawry does not list for the profile
    expect(await reason(async (_p, ret) => postReturn(ret, { card: JSON.stringify({ token: 'f'.repeat(64), lastFourDigits: '1111' }), statusCode: '200' }))).toBe('unverified');
    fake.fake.env.pluginVerify = 'unlisted';
    expect(await reason(async (p) => {
      const { action, fields } = await pluginSubmit(p, '4111111111111111');
      return postReturn(action, fields);
    })).toBe('unverified');
    fake.fake.env.pluginVerify = 'down';
    expect(await reason(async (p) => {
      const { action, fields } = await pluginSubmit(p, '4111111111111111');
      return postReturn(action, fields);
    })).toBe('provider_error');
    fake.fake.env.pluginVerify = 'ok';
    // 15 minutes of the fake clock: the session expired
    expect(await reason(async (p) => {
      const { action, fields } = await pluginSubmit(p, '4111111111111111');
      await control('/__clock', { advanceSec: 16 * 60 });
      try {
        return await postReturn(action, fields);
      } finally {
        await control('/__clock', { advanceSec: -16 * 60 });
      }
    })).toBe('session_expired');
    // card[token] keys, urlencoded; and the GET case with statusCode=200 takes the newest token since the session began
    const s = await startPlugin(ref);
    const { action, fields } = await pluginSubmit(s.data.plugin_url, '5123450000000008');
    const token = (JSON.parse(fields['card']!) as { token: string }).token;
    const ok = await postReturn(action, { 'card[token]': token, statusCode: '200' }, 'urlencoded');
    expect(new URL(ok.location!).searchParams.get('card')).toBe('added');
    const s3 = await startPlugin(ref);
    await pluginSubmit(s3.data.plugin_url, '4111111111111111');
    const get = await fetch(`${new URL(s3.data.plugin_url).searchParams.get('returnUrl')!}?statusCode=200&statusDescription=Operation%20done`, { redirect: 'manual' });
    expect(new URL(get.headers.get('location')!).searchParams.get('card')).toBe('added');
    expect((await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards.map((c) => c.brand).sort()).toEqual(['mastercard', 'visa']);
    // an unknown nonce: a plain error page, never a redirect
    const unknown = await fetch(`${base}/ecms/fawry/card/return/${'A'.repeat(43)}`, { method: 'POST', body: new URLSearchParams({ statusCode: '200' }), redirect: 'manual' });
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('location')).toBeNull();
    // the Return URL Pattern tightened during the session: a plain 410 page, the verified card saved all the same
    const s4 = await startPlugin(ref);
    const sub = await pluginSubmit(s4.data.plugin_url, '4000000000000002');
    fake.fake.env.returnUrlPattern = '^https://nowhere\\.example/';
    const gone = await postReturn(sub.action, sub.fields);
    expect(gone.status).toBe(410);
    expect(gone.location).toBeNull();
    fake.fake.env.returnUrlPattern = FakeOdoo.defaultEnv().returnUrlPattern;
    expect((await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards.map((c) => c.last_four)).toContain('0002');
    // the multipart reader
    expect(parseMultipart('--b\r\nContent-Disposition: form-data; name="card"\r\n\r\n{"token":"x"}\r\n--b--\r\n', 'multipart/form-data; boundary=b').get('card')).toBe('{"token":"x"}');
  });

  it('start_card_tokenization: lang optional; refuses a bad ref / lang / return URL, an unknown, paid or closed order, a provider without its keys; a dry run', async () => {
    const { ref } = await order();
    expect(await startPlugin('NOT-A-REF')).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'ecms_order_ref' } });
    expect(await startPlugin(ref, { lang: 'fr' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'lang' } });
    expect(await startPlugin(ref, { return_url: '' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'return_url' } });
    expect(await startPlugin(ref, { return_url: 'not a url' })).toMatchObject({ code: 400, error: 'invalid_return_url' });
    expect(await startPlugin(ref, { return_url: 'https://evil.example/?u=https://x.ecms.tadreb.live/' })).toMatchObject({ code: 400, error: 'invalid_return_url' });
    expect(await startPlugin(randomUUID())).toMatchObject({ code: 404, error: 'order_not_found' });
    // without lang: the order's language
    const noLang = await rpc<{ plugin_url: string }>('start_card_tokenization', { ecms_order_ref: ref, return_url: `${CARD_PAGE}${ref}/card` });
    expect(new URL(noLang.data.plugin_url).searchParams.get('locale')).toBe('ar');
    fake.fake.env.pluginConfigured = false;
    expect(await startPlugin(ref)).toMatchObject({ code: 503, error: 'environment_not_configured' });
    fake.fake.env.pluginConfigured = true;
    // a running attempt does not prevent it (adding a card charges nothing)
    await init(ref, 'pay_at_fawry');
    expect((await startPlugin(ref)).code).toBe(200);
    await control('/__order_pay', { ref });
    expect(await startPlugin(ref)).toMatchObject({ code: 409, error: 'order_paid' });
    const c = await order();
    await rpc('cancel_order', { idempotency_key: key('cancel_order', c.ref), ecms_order_ref: c.ref, reason: 'admin' });
    expect(await startPlugin(c.ref)).toMatchObject({ code: 409, error: 'order_closed' });
    fake.fake.env.sandbox = false;
    expect(await startPlugin(randomUUID())).toMatchObject({ code: 404, error: 'order_not_found', dry_run: true });
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ available: false, card_entry: 'fawry_plugin' });
  });

  it('init_payment pays a saved token without a CVV: 3DS through the Fawry page → 303 to the order → paid; frictionless; declined', async () => {
    const { ref, invoiceRef } = await order();
    const tokenId = await addCard(ref, '4000000000000002');
    const r = await init(ref, 'card', { token_id: tokenId });
    expect(r.code).toBe(200);
    expect(r.data.status).toBe('redirect_3ds');
    const redirect = (r.data as Extract<OdooInitPaymentData, { status: 'redirect_3ds' }>).redirect_url;
    expect(redirect).toMatch(new RegExp(`^${base}/__fawry/3ds/\\d+$`));
    expect(r.data.order).toMatchObject({ state: 'pending', method: 'card', attempts: 1, attempt: { state: 'pending', reference: null, error: null, token_id: tokenId, card_saved_needs_cvv: false } });
    const page = await (await fetch(redirect)).text();
    expect(page).toContain('fawry-3ds-approve');
    const tx = /\/(\d+)$/.exec(redirect)![1]!;
    const back = await fetch(`${base}/payment/fawry/return`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `tx=${tx}&decision=approve&fawryRef=123&signature=abc` });
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe(`${RETURN}${ref}`); // Fawry's parameters are never forwarded
    const o = await getOrder(ref);
    expect(o).toMatchObject({ state: 'paid', attempt: { state: 'done', booked: true, token_id: tokenId }, booking_error: null, paid_after_cancel: false });
    expect(o.invoice).toMatchObject({ ecms_invoice_ref: invoiceRef, payment_state: 'paid', amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 });
    expect(fake.fake.events.filter((e) => e.ecms_invoice_ref === invoiceRef).map((e) => e.type)).toEqual(['order.pending', 'invoice.paid', 'order.paid']);
    expect(await init(ref, 'pay_at_fawry')).toMatchObject({ code: 409, error: 'order_paid' });

    const a = await order();
    const declined = await addCard(a.ref, '4000000000000010');
    expect(await init(a.ref, 'card', { token_id: declined })).toMatchObject({ code: 402, error: 'payment_declined', data: { reason: 'declined' } });
    expect(await getOrder(a.ref)).toMatchObject({ state: 'open', attempt: { state: 'error', error: 'declined' } });
    const three = await addCard(a.ref, '5123450000000008');
    const r3 = await init(a.ref, 'card', { token_id: three });
    const tx3 = /\/(\d+)$/.exec((r3.data as { redirect_url: string }).redirect_url)![1]!;
    expect((await fetch(`${base}/payment/fawry/return?tx=${tx3}&decision=decline`, { redirect: 'manual' })).status).toBe(303);
    expect(await getOrder(a.ref)).toMatchObject({ state: 'open', attempts: 2, attempt: { error: 'three_ds_failed' } });
    const fr = await addCard(a.ref, '4111111111111111');
    expect(await init(a.ref, 'card', { token_id: fr })).toMatchObject({ code: 200, data: { status: 'paid', order: { state: 'paid' } } });

    // Fawry answers the charge without PAID and no 3DS page: 502 provider_error, the attempt stays pending until settled
    const u = await order();
    const unanswered = await addCard(u.ref, '4000000000000101');
    const uk = key('init_payment', u.ref);
    expect(await init(u.ref, 'card', { token_id: unanswered }, uk)).toMatchObject({ code: 502, error: 'provider_error' });
    expect(await getOrder(u.ref)).toMatchObject({ state: 'pending', attempt: { state: 'pending', method: 'card', token_id: unanswered } });
    expect(await init(u.ref, 'card', { token_id: unanswered }, uk)).toMatchObject({ code: 502, error: 'provider_error', replayed: true });
    await control('/__order_pay', { ref: u.ref });
    expect((await getOrder(u.ref)).state).toBe('paid');
  });

  it('card data is never accepted: any card field, any method → 400 card_data_not_accepted before anything else; a bad / foreign token → 404', async () => {
    const { ref } = await order();
    const other = await order();
    const foreign = await addCard(other.ref, '4111111111111111');
    const k = key('init_payment', ref);
    const pan = { card: { number: '4111111111111111', expiry_month: '09', expiry_year: '39', cvv: '123' } };
    expect(await init(ref, 'card', pan, k)).toMatchObject({ code: 400, error: 'card_data_not_accepted', message: "Card data is not accepted: the card is added on Fawry's page.", data: {} });
    expect(await init(ref, 'card', { token_id: foreign, cvv: '123' }, k)).toMatchObject({ code: 400, error: 'card_data_not_accepted' });
    for (const extra of [{ cvc: '1' }, { pan: '1' }, { card_number: '1' }, { number: '1' }, { expiry: '1' }, { expiry_month: '09' }, { expiry_year: '39' }, { card: null }]) {
      expect(await init(ref, 'pay_at_fawry', extra, k), JSON.stringify(extra)).toMatchObject({ code: 400, error: 'card_data_not_accepted' });
    }
    // before the key is even read
    expect(await rpc('init_payment', { ecms_order_ref: ref, method: 'card', cvv: '123' })).toMatchObject({ code: 400, error: 'card_data_not_accepted' });
    expect(await init(ref, 'card', {}, k)).toMatchObject({ code: 404, error: 'token_not_found' });
    expect(await init(ref, 'card', { token_id: '7' }, k)).toMatchObject({ code: 404, error: 'token_not_found' });
    expect(await init(ref, 'wallet', { wallet: { subtype: 'r2p', phone: '0123' } }, k)).toMatchObject({ code: 400, error: 'invalid_card', data: { field: 'wallet' } });
    expect(await rpc('init_payment', { idempotency_key: k, ecms_order_ref: 'NOT-A-REF', method: 'card' })).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'ecms_order_ref' } });
    expect(await init(ref, 'bank', {}, k)).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'method' } });
    // another customer's token: refused under its key (a state check), nothing created
    expect(await init(ref, 'card', { token_id: foreign })).toMatchObject({ code: 404, error: 'token_not_found' });
    expect((await getOrder(ref)).attempts).toBe(0);
    // the key k was never claimed: it pays now
    const mine = await addCard(ref, '4111111111111111');
    expect(await init(ref, 'card', { token_id: mine }, k)).toMatchObject({ code: 200, data: { status: 'paid' } });
    // no card ever reached the fake Odoo: the call log holds token ids only, /__card_seen is empty
    for (const c of fake.fake.callsOf('init_payment')) {
      expect(JSON.stringify(c)).not.toMatch(/4111111111111111|"123"/);
      for (const f of ['card', 'cvv', 'cvc', 'pan', 'card_number', 'number', 'expiry', 'expiry_month', 'expiry_year']) expect(['[dropped]', undefined]).toContain(c.data[f]);
    }
    expect(await control<string[]>('/__card_seen')).toEqual([]);
    const w = await order();
    await init(w.ref, 'wallet', { wallet: { subtype: 'r2p', phone: '01012345678' } });
    expect(fake.fake.callsOf('init_payment').at(-1)!.data['wallet']).toBe('[dropped]');
    expect(JSON.stringify(fake.fake.orderList())).not.toMatch(/01012345678|4111111111111111/);
  });

  it('a replay of the same key is rebuilt from the transaction: never a second charge', async () => {
    const { ref } = await order();
    const t = await addCard(ref, '4000000000000002');
    const k = key('init_payment', ref);
    const first = await init(ref, 'card', { token_id: t }, k);
    const again = await init(ref, 'card', { token_id: t }, k);
    expect(again).toMatchObject({ code: 200, replayed: true, data: { status: 'redirect_3ds' } });
    expect((again.data as { redirect_url: string }).redirect_url).toBe((first.data as { redirect_url: string }).redirect_url);
    expect((await getOrder(ref)).attempts).toBe(1);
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
    await init(c.ref, 'card', { token_id: await addCard(c.ref, '4111111111111111') });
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
    const declining = await addCard(d.ref, '4000000000000010');
    await init(d.ref, 'card', { token_id: declining }, dk);
    expect(await init(d.ref, 'card', { token_id: declining }, dk)).toMatchObject({ code: 402, error: 'payment_declined', replayed: true, data: { reason: 'declined' } });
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
    await addCard(ref, '5555555555554444');
    const list = (await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards;
    expect(list).toEqual([{ token_id: expect.any(Number), brand: 'mastercard', last_four: '4444', label: '•••• 4444' }]);
    expect(await rpc('delete_saved_card', { idempotency_key: key('delete_saved_card'), customer_ref: 'ecms:dev:test:999998', token_id: list[0]!.token_id })).toMatchObject({ code: 404, error: 'token_not_found' });
    expect(await rpc('delete_saved_card', { idempotency_key: key('delete_saved_card'), customer_ref: customer, token_id: list[0]!.token_id })).toMatchObject({ code: 200, data: { deleted: true } });
    expect((await rpc<OdooListSavedCardsData>('list_saved_cards', { customer_ref: customer })).data.saved_cards).toEqual([]);
    expect(await rpc('list_saved_cards', { customer_ref: 'ecms:dev:test:999997' })).toMatchObject({ code: 404, error: 'customer_not_found' });
  });
});

/* ------------------------------------------------------------------ v1.4: order lines (§24, Phase 10) */

/** §24.2's products: code, Arabic and English names, period. */
const PRODUCTS_V14: [string, string, string, 'month' | 'year'][] = [
  ['ECMS-STD-M', 'اشتراك ECMS Pro (الباقة الأساسية) الشهري', 'ECMS Pro (Basic plan) monthly subscription', 'month'],
  ['ECMS-STD-Y', 'اشتراك ECMS Pro (الباقة الأساسية) السنوي', 'ECMS Pro (Basic plan) yearly subscription', 'year'],
  ['ECMS-LRN-M', 'اشتراك ECMS Pro (باقة التعلّم) الشهري', 'ECMS Pro (Learning plan) monthly subscription', 'month'],
  ['ECMS-LRN-Y', 'اشتراك ECMS Pro (باقة التعلّم) السنوي', 'ECMS Pro (Learning plan) yearly subscription', 'year'],
  ['ECMS-STG5-M', 'مساحة تعلّم إضافية 5 جيجابايت — شهري', 'Extra learning storage 5 GB — monthly', 'month'],
  ['ECMS-STG5-Y', 'مساحة تعلّم إضافية 5 جيجابايت — سنوي', 'Extra learning storage 5 GB — yearly', 'year'],
];
const LRN_AR = 'باقة التعلّم — اشتراك شهري من 2026-11-01 إلى 2026-11-30';
const LRN_EN = 'Learning plan — monthly subscription, 2026-11-01 to 2026-11-30';
const PACK_AR = 'مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك شهري من 2026-11-01 إلى 2026-11-30';
const PACK_EN = 'Extra learning storage 5 GB × 2 — monthly subscription, 2026-11-01 to 2026-11-30';

/** A line of a create_order request. */
const line = (product_code: string, quantity: number, price_unit_gross: number, ar = `${product_code} ar`, en = `${product_code} en`): Record<string, unknown> =>
  ({ product_code, description: { ar, en }, quantity, price_unit_gross });
/** The Learning plan + 2 packs for November (§24.1's first example): 1,640 + 2 × 150 = 1,940. */
const LEARNING_2_PACKS = () => [line('ECMS-LRN-M', 1, 1640, LRN_AR, LRN_EN), line('ECMS-STG5-M', 2, 150, PACK_AR, PACK_EN)];
const piastreSum = (lines: Record<string, unknown>[]) => lines.reduce((s, l) => s + Math.round(Number(l['price_unit_gross']) * 100) * Number(l['quantity']), 0) / 100;

/**
 * A customer (its language) with every product of §24.2 upserted AS PRODUCTS (the upserts run without an invoice product,
 * so the 404 path can be tested by switching it off; with it on — the default — no code is looked up anyway).
 */
async function linesCustomer(lang: 'ar' | 'en' = 'ar'): Promise<string> {
  const customer = `ecms:dev:test:${++tenant}`;
  expect((await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: customer, name: 'مركز التعلّم', phone_e164: '+201012345678', lang })).code).toBe(200);
  const invoiceProduct = fake.fake.env.invoiceProduct;
  fake.fake.env.invoiceProduct = false;
  try {
    for (const [code, ar, en, period] of PRODUCTS_V14) {
      expect((await rpc('upsert_product', { idempotency_key: key('upsert_product', code), code, name: { ar, en }, period })).code).toBe(200);
    }
  } finally {
    fake.fake.env.invoiceProduct = invoiceProduct;
  }
  return customer;
}

/** A v1.4 create_order data: §18.1's fields without product_code, with `lines` (price_gross = Σ unless given). */
function linesData(ref: string, invoiceRef: string, customer: string, lines: unknown, o: Record<string, unknown> = {}): Record<string, unknown> {
  const { product_code: _drop, ...v13 } = createData(ref, invoiceRef, customer);
  const listOfLines = Array.isArray(lines) && lines.every((l) => typeof l === 'object' && l !== null);
  return { ...v13, lines, price_gross: listOfLines ? piastreSum(lines as Record<string, unknown>[]) : 1940, ...o };
}

/** An open v1.4 order (fresh refs): its refs and the reply. */
async function linesOrder(customer: string, lines: Record<string, unknown>[], o: Record<string, unknown> = {}) {
  const ref = randomUUID();
  const invoiceRef = randomUUID();
  const data = linesData(ref, invoiceRef, customer, lines, o);
  const reply = await rpc<OdooCreateOrderData>('create_order', data);
  return { ref, invoiceRef, data, reply };
}

/** The Cairo day of the fake's clock, `days` later. */
const cairoDay = (days = 0) => new Date(fake.fake.now() + 2 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

describe('v1.4 order lines: get_config.cart and the v1.3 fallback (§24.0, §24.4)', () => {
  it('cart announces lines and max_lines (a dry run too: validation only); a v1.3 Odoo leaves both out', async () => {
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ lines: true, max_lines: 10 });
    fake.fake.env.maxLines = 3;
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ lines: true, max_lines: 3 });
    fake.fake.env.lines = false;
    const v13 = (await rpc<OdooGetConfigData>('get_config')).data.cart!;
    expect('lines' in v13 || 'max_lines' in v13).toBe(false);
    fake.fake.env = { ...fake.fake.env, lines: true, maxLines: 10, sandbox: false };
    expect((await rpc<OdooGetConfigData>('get_config')).data.cart).toMatchObject({ available: false, lines: true, max_lines: 10 });
  });

  it('a v1.3 Odoo: a request with lines → 400 invalid_field product_code (never booked at the total); orders and invoices carry no lines', async () => {
    const customer = await linesCustomer();
    fake.fake.env.lines = false;
    const r = await linesOrder(customer, LEARNING_2_PACKS());
    expect(r.reply).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'product_code' } });
    expect(await rpc('get_order', { ecms_order_ref: r.ref })).toMatchObject({ code: 404, error: 'order_not_found' });
    // a v1.3 request works exactly as before: no `lines` on the order nor on its invoice
    const { ref, reply } = await order();
    expect(reply.code).toBe(200);
    expect('lines' in reply.data.order).toBe(false);
    await control('/__order_pay', { ref });
    const paid = await getOrder(ref);
    expect(paid).toMatchObject({ state: 'paid', invoice: { amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 } });
    expect('lines' in paid || 'lines' in paid.invoice!).toBe(false);
    // the fake still keeps them (GET /__orders, /__invoices: assertions)
    const listed = (await control<{ ecms_order_ref: string; lines: unknown[]; viaLines: boolean }[]>('/__orders')).find((o) => o.ecms_order_ref === ref)!;
    expect(listed).toMatchObject({ viaLines: false, lines: [{ product_code: 'ECMS-STD-M', quantity: 1, price_unit_gross: 1140, amount_gross: 1140, amount_untaxed: 1000, amount_tax: 140 }] });
    // the addons upgraded: the same v1.3 order now reads as its one line
    fake.fake.env.lines = true;
    expect((await getOrder(ref)).lines).toEqual([{ product_code: 'ECMS-STD-M', description: { ar: 'اشتراك', en: 'Subscription' }, quantity: 1, price_unit_gross: 1140, amount_gross: 1140, amount_untaxed: 1000, amount_tax: 140 }]);
    expect((await getOrder(ref)).invoice!.lines).toEqual([{ product_code: 'ECMS-STD-M', description: 'اشتراك', quantity: 1, price_unit_gross: 1140, amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 }]);
  });
});

describe('v1.4 create_order with lines (§24.1, §24.3, §24.6)', () => {
  it('the Learning plan + 2 packs: Odoo\'s split per line, the order\'s amounts are their sums, its product the first line\'s; a v1.3 request is one line', async () => {
    const customer = await linesCustomer();
    const { ref, invoiceRef, reply } = await linesOrder(customer, LEARNING_2_PACKS());
    expect(reply.code, JSON.stringify(reply)).toBe(200);
    expect(reply.data.created).toBe(true);
    expect(reply.data.order).toMatchObject({ ecms_order_ref: ref, ecms_invoice_ref: invoiceRef, state: 'open', price_gross: 1940, amount_untaxed: 1701.76, amount_tax: 238.24, invoice: null });
    expect(reply.data.order.lines).toEqual([
      { product_code: 'ECMS-LRN-M', description: { ar: LRN_AR, en: LRN_EN }, quantity: 1, price_unit_gross: 1640, amount_gross: 1640, amount_untaxed: 1438.6, amount_tax: 201.4 },
      { product_code: 'ECMS-STG5-M', description: { ar: PACK_AR, en: PACK_EN }, quantity: 2, price_unit_gross: 150, amount_gross: 300, amount_untaxed: 263.16, amount_tax: 36.84 },
    ]);
    expect((await getOrder(ref)).lines).toEqual(reply.data.order.lines);
    expect(fake.fake.orders.get(ref)).toMatchObject({ productCode: 'ECMS-LRN-M', viaLines: true });
    // a single line is lines too (ECMS always sends lines to a v1.4 Odoo); the same product may appear twice
    const one = await linesOrder(await linesCustomer(), [line('ECMS-STD-M', 1, 1140)]);
    expect(one.reply.data.order.lines).toMatchObject([{ product_code: 'ECMS-STD-M', quantity: 1, amount_gross: 1140, amount_untaxed: 1000, amount_tax: 140 }]);
    const twice = await linesOrder(await linesCustomer(), [line('ECMS-STG5-M', 1, 150), line('ECMS-STG5-M', 3, 50)]);
    expect(twice.reply).toMatchObject({ code: 200, data: { order: { price_gross: 300, lines: [{ amount_gross: 150 }, { amount_gross: 150 }] } } });
    // ten lines (max_lines) are taken
    const ten = await linesOrder(await linesCustomer(), Array.from({ length: 10 }, () => line('ECMS-STG5-M', 1, 150)));
    expect(ten.reply).toMatchObject({ code: 200, data: { order: { price_gross: 1500 } } });
    expect(ten.reply.data.order.lines).toHaveLength(10);
    // a v1.3 request against a v1.4 Odoo: ONE line of its product at price_gross, the order's description
    const v13 = await order();
    expect(v13.reply.data.order.lines).toEqual([{ product_code: 'ECMS-STD-M', description: { ar: 'اشتراك', en: 'Subscription' }, quantity: 1, price_unit_gross: 1140, amount_gross: 1140, amount_untaxed: 1000, amount_tax: 140 }]);
  });

  it('piastre-exact (§3.7\'s 214.51): prorated unit prices × quantities add up to price_gross exactly, else refused', async () => {
    const customer = await linesCustomer();
    const lines = [line('ECMS-LRN-M', 1, 112.9), line('ECMS-STG5-M', 3, 33.87)];
    expect((await linesOrder(customer, lines, { price_gross: 214.5 })).reply).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'lines' } });
    expect((await linesOrder(customer, lines, { price_gross: 214.52 })).reply).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'lines' } });
    const ok = await linesOrder(customer, lines, { price_gross: 214.51 });
    expect(ok.reply.code).toBe(200);
    expect(ok.reply.data.order.lines).toMatchObject([
      { amount_gross: 112.9, amount_untaxed: 99.04, amount_tax: 13.86 },
      { quantity: 3, price_unit_gross: 33.87, amount_gross: 101.61, amount_untaxed: 89.13, amount_tax: 12.48 },
    ]);
    expect(ok.reply.data.order).toMatchObject({ price_gross: 214.51, amount_untaxed: 188.17, amount_tax: 26.34 });
    // 0.1 + 0.2 never drifts: 3 × 0.1 + 0.2 = 0.5 exactly
    const tiny = await linesOrder(await linesCustomer(), [line('ECMS-STG5-M', 3, 0.1), line('ECMS-STG5-M', 1, 0.2)], { price_gross: 0.5 });
    expect(tiny.reply).toMatchObject({ code: 200, data: { order: { lines: [{ amount_gross: 0.3 }, { amount_gross: 0.2 }] } } });
  });

  it('refusals: both / neither, the list\'s shape and size, each field of a line (lines[i].<key>), Σ ≠ price_gross — none claims the key; an unknown product is named', async () => {
    const customer = await linesCustomer();
    const k = key('create_order');
    const ref = randomUUID();
    const invoiceRef = randomUUID();
    const bad = (lines: unknown, o: Record<string, unknown> = {}) => rpc('create_order', { ...linesData(ref, invoiceRef, customer, lines, o), idempotency_key: k });
    const field = (f: string) => ({ code: 400, error: 'invalid_field', data: { field: f } });
    // exactly one of product_code and lines
    expect(await bad(LEARNING_2_PACKS(), { product_code: 'ECMS-LRN-M' })).toMatchObject(field('lines'));
    const { lines: _l, ...neither } = linesData(ref, invoiceRef, customer, LEARNING_2_PACKS());
    expect(await rpc('create_order', { ...neither, idempotency_key: k })).toMatchObject(field('lines'));
    // the list: 1–10 objects with exactly the four keys
    for (const shape of [[], 'lines', { 0: line('ECMS-LRN-M', 1, 1640) }, ['ECMS-LRN-M'], [null], Array.from({ length: 11 }, () => line('ECMS-STG5-M', 1, 150)),
      [{ ...line('ECMS-LRN-M', 1, 1640), tax: 14 }], [{ product_code: 'ECMS-LRN-M', quantity: 1, price_unit_gross: 1640 }]]) {
      expect(await bad(shape, { price_gross: 1640 }), JSON.stringify(shape)).toMatchObject(field('lines'));
    }
    // each field of a line, in order: product_code, description, quantity, price_unit_gross
    const two = (second: Record<string, unknown>) => [line('ECMS-LRN-M', 1, 1640), { ...line('ECMS-STG5-M', 2, 150), ...second }];
    for (const [second, f] of [
      [{ product_code: 'ecms-stg5-m' }, 'lines[1].product_code'], [{ product_code: '' }, 'lines[1].product_code'], [{ product_code: 'X'.repeat(33) }, 'lines[1].product_code'],
      [{ description: { ar: '', en: '' } }, 'lines[1].description'], [{ description: { ar: 'x'.repeat(513), en: 'y' } }, 'lines[1].description'], [{ description: 'مساحة' }, 'lines[1].description'],
      [{ quantity: 0 }, 'lines[1].quantity'], [{ quantity: 101 }, 'lines[1].quantity'], [{ quantity: 1.5 }, 'lines[1].quantity'], [{ quantity: '2' }, 'lines[1].quantity'],
      [{ price_unit_gross: 0 }, 'lines[1].price_unit_gross'], [{ price_unit_gross: -150 }, 'lines[1].price_unit_gross'], [{ price_unit_gross: 150.001 }, 'lines[1].price_unit_gross'],
      [{ price_unit_gross: '150' }, 'lines[1].price_unit_gross'], [{ price_unit_gross: 1_000_000_001 }, 'lines[1].price_unit_gross'],
    ] as [Record<string, unknown>, string][]) {
      expect(await bad(two(second), { price_gross: 1940 }), JSON.stringify(second)).toMatchObject(field(f));
    }
    expect(await bad([{ ...line('ECMS-LRN-M', 1, 1640), quantity: 0 }, line('ECMS-STG5-M', 2, 150)], { price_gross: 1940 })).toMatchObject(field('lines[0].quantity'));
    // Σ line totals ≠ price_gross (one piastre is enough)
    expect(await bad(LEARNING_2_PACKS(), { price_gross: 1940.01 })).toMatchObject(field('lines'));
    expect(await bad(LEARNING_2_PACKS(), { price_gross: 1640 })).toMatchObject(field('lines'));
    // §18.1's own checks still run (the order name before the lines, the return URL after)
    expect(await bad(LEARNING_2_PACKS(), { order_name: 'SUB-2026-000001' })).toMatchObject(field('order_name'));
    expect(await bad(LEARNING_2_PACKS(), { period: 'week' })).toMatchObject(field('period'));
    // max_lines is the client's: 3 lines refused when Odoo takes 2
    fake.fake.env.maxLines = 2;
    expect(await bad([...LEARNING_2_PACKS(), line('ECMS-STG5-M', 1, 150)])).toMatchObject(field('lines'));
    fake.fake.env.maxLines = 10;
    // without an invoice product, an unknown product (a state check, under its own key): 404 product_not_found naming the
    // FIRST unknown one, nothing stored; a v1.3 request keeps v1.3's answer (no data) — O1 item 17
    fake.fake.env.invoiceProduct = false;
    const u = await rpc('create_order', linesData(randomUUID(), randomUUID(), customer, [line('ECMS-LRN-M', 1, 1640), line('ECMS-NOPE-M', 1, 10), line('ECMS-GONE-M', 1, 10)]));
    expect(u).toMatchObject({ code: 404, error: 'product_not_found', data: { product_code: 'ECMS-NOPE-M' } });
    expect(await rpc('create_order', createData(randomUUID(), randomUUID(), customer, { product_code: 'ECMS-NOPE-M' }))).toMatchObject({ code: 404, error: 'product_not_found', data: {} });
    fake.fake.env.invoiceProduct = true;
    // the tax computes another total: nothing stored
    fake.fake.env.amountDrift = 0.01;
    expect(await rpc('create_order', linesData(randomUUID(), randomUUID(), customer, LEARNING_2_PACKS()))).toMatchObject({ code: 503, error: 'environment_not_configured' });
    fake.fake.env.amountDrift = 0;
    // none of the invalid requests claimed k: the valid one creates the order under it
    expect(await bad(LEARNING_2_PACKS())).toMatchObject({ code: 200, data: { created: true, order: { ecms_order_ref: ref, price_gross: 1940 } } });
  });

  it('the natural key compares the lines (product, quantity, unit price, in order); a replay answers the first reply', async () => {
    const customer = await linesCustomer();
    const ref = randomUUID();
    const invoiceRef = randomUUID();
    const k1 = key('create_order', ref);
    const firstData = { ...linesData(ref, invoiceRef, customer, LEARNING_2_PACKS()), idempotency_key: k1 };
    const first = await rpc<OdooCreateOrderData>('create_order', firstData);
    expect(first.data.created).toBe(true);
    // another key, the same ref and the same lines (descriptions may differ: not part of the key)
    const same = [line('ECMS-LRN-M', 1, 1640, 'نص آخر', 'other text'), line('ECMS-STG5-M', 2, 150)];
    expect((await rpc<OdooCreateOrderData>('create_order', linesData(ref, invoiceRef, customer, same))).data).toMatchObject({ created: false, order: { ecms_order_ref: ref } });
    // the same total, other lines → 409 order_ref_conflict
    for (const other of [
      [line('ECMS-LRN-M', 1, 1640), line('ECMS-STG5-M', 1, 300)],
      [line('ECMS-STG5-M', 2, 150), line('ECMS-LRN-M', 1, 1640)],
      [line('ECMS-LRN-M', 1, 1640), line('ECMS-STG5-Y', 2, 150)],
      [line('ECMS-LRN-M', 1, 1940)],
    ]) {
      expect(await rpc('create_order', linesData(ref, invoiceRef, customer, other)), JSON.stringify(other)).toMatchObject({ code: 409, error: 'order_ref_conflict' });
    }
    // cart 19.0.1.2.1 (the second Phase 10 review): a v1.3 repeat compares too, as its one line — of a two-line order → conflict
    expect(await rpc('create_order', { ...createData(ref, invoiceRef, customer), price_gross: 1940 })).toMatchObject({ code: 409, error: 'order_ref_conflict' });
    // the replay of the first key: the first reply, nothing runs again
    const replay = await rpc<OdooCreateOrderData>('create_order', firstData);
    expect(replay).toMatchObject({ code: 200, replayed: true });
    expect(replay.data).toEqual(first.data);
    // the same key with other lines: idempotency_key_conflict
    expect(await rpc('create_order', { ...firstData, lines: [line('ECMS-LRN-M', 1, 1940)] })).toMatchObject({ code: 409, error: 'idempotency_key_conflict' });
    expect([...fake.fake.orders.values()].filter((o) => o.ref === ref)).toHaveLength(1);
  });

  it('cart 19.0.1.2.1: a v1.3 repeat compares its one line (product_code, 1, price_gross) with the order\'s lines', async () => {
    const customer = await linesCustomer();
    // a v1.3 order (one line ECMS-STD-M × 1 at 1140): the same product and price → the order; another product → conflict
    const a = randomUUID();
    const ai = randomUUID();
    expect((await rpc<OdooCreateOrderData>('create_order', createData(a, ai, customer))).data.created).toBe(true);
    expect((await rpc<OdooCreateOrderData>('create_order', createData(a, ai, customer))).data).toMatchObject({ created: false, order: { ecms_order_ref: a } });
    expect(await rpc('create_order', createData(a, ai, customer, { product_code: 'ECMS-LRN-M' }))).toMatchObject({ code: 409, error: 'order_ref_conflict' });
    // a single-line v1.4 order repeated as v1.3 with its line → the order (created: false)
    fake.fake.orders.get(a)!.state = 'cancelled';
    const b = randomUUID();
    const bi = randomUUID();
    expect((await rpc<OdooCreateOrderData>('create_order', linesData(b, bi, customer, [line('ECMS-LRN-M', 1, 1640)]))).data.created).toBe(true);
    expect((await rpc<OdooCreateOrderData>('create_order', createData(b, bi, customer, { product_code: 'ECMS-LRN-M', price_gross: 1640 }))).data).toMatchObject({ created: false, order: { ecms_order_ref: b } });
    expect(await rpc('create_order', createData(b, bi, customer, { product_code: 'ECMS-STD-M', price_gross: 1640 }))).toMatchObject({ code: 409, error: 'order_ref_conflict' });
    // a v1.3 Odoo never compared lines
    fake.fake.env.lines = false;
    expect((await rpc<OdooCreateOrderData>('create_order', createData(a, ai, customer, { product_code: 'ECMS-LRN-M' }))).data).toMatchObject({ created: false });
    fake.fake.env.lines = true;
  });

  it('api 19.0.1.5.1: a company that does not keep its books in EGP is not configured (503) and the cart is not available', async () => {
    const customer = await linesCustomer();
    fake.fake.env.currency = 'USD';
    try {
      const cfg = await rpc<OdooGetConfigData>('get_config', {});
      expect(cfg.data).toMatchObject({ currency: 'USD', cart: { available: false } });
      expect(await rpc('create_order', linesData(randomUUID(), randomUUID(), customer, LEARNING_2_PACKS()))).toMatchObject({ code: 503, error: 'environment_not_configured' });
    } finally {
      fake.fake.env.currency = 'EGP';
    }
    expect((await rpc<OdooGetConfigData>('get_config', {})).data).toMatchObject({ currency: 'EGP', cart: { available: true } });
  });

  it('a dry run echoes the lines with their split computed locally and stores nothing', async () => {
    fake.fake.env.sandbox = false;
    const ref = randomUUID();
    const r = await rpc<OdooCreateOrderData>('create_order', linesData(ref, randomUUID(), 'ecms:dev:test:1', LEARNING_2_PACKS()));
    expect(r).toMatchObject({ code: 200, dry_run: true, data: { created: true, order: { order_id: 0, state: 'open', price_gross: 1940, amount_untaxed: 1701.76, amount_tax: 238.24 } } });
    expect(r.data.order.lines).toMatchObject([{ product_code: 'ECMS-LRN-M', amount_untaxed: 1438.6 }, { product_code: 'ECMS-STG5-M', amount_untaxed: 263.16 }]);
    expect(await rpc('get_order', { ecms_order_ref: ref })).toMatchObject({ code: 404, error: 'order_not_found', dry_run: true });
  });
});

describe('v1.4 the invoice at payment (§24.5) and the drifts (§24.8)', () => {
  it('paid: one invoice line per order line in the partner\'s language, Σ = the total, Odoo\'s split per line; get_invoice(s) answer them; a v1.1 invoice has one line', async () => {
    const en = await linesCustomer('en');
    const { ref, invoiceRef } = await linesOrder(en, LEARNING_2_PACKS());
    await init(ref, 'pay_at_fawry');
    await control('/__fawry/kiosk', { reference: (await getOrder(ref)).attempt!.reference });
    const o = await getOrder(ref);
    expect(o).toMatchObject({ state: 'paid', booking_error: null, invoice: { ecms_invoice_ref: invoiceRef, payment_state: 'paid', amount_total: 1940, amount_untaxed: 1701.76, amount_tax: 238.24 } });
    const expected = [
      { product_code: 'ECMS-LRN-M', description: LRN_EN, quantity: 1, price_unit_gross: 1640, amount_total: 1640, amount_untaxed: 1438.6, amount_tax: 201.4 },
      { product_code: 'ECMS-STG5-M', description: PACK_EN, quantity: 2, price_unit_gross: 150, amount_total: 300, amount_untaxed: 263.16, amount_tax: 36.84 },
    ];
    expect(o.invoice!.lines).toEqual(expected);
    expect((await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: invoiceRef })).data.lines).toEqual(expected);
    expect((await rpc<OdooGetInvoicesData>('get_invoices', { refs: [invoiceRef] })).data.invoices[0]!.lines).toEqual(expected);
    // an Arabic partner reads Arabic; an empty text falls back to the other language
    const ar = await linesCustomer('ar');
    const a = await linesOrder(ar, [line('ECMS-LRN-M', 1, 1640, LRN_AR, LRN_EN), line('ECMS-STG5-M', 2, 150, '', PACK_EN)]);
    await control('/__order_pay', { ref: a.ref });
    expect((await getOrder(a.ref)).invoice!.lines!.map((l) => l.description)).toEqual([LRN_AR, PACK_EN]);
    // invoice mode (create_invoice v1.1, §10.4): ONE line
    const inv = randomUUID();
    const c = await rpc('create_invoice', {
      idempotency_key: key('create_invoice', inv), ecms_invoice_ref: inv, customer_ref: ar, product_code: 'ECMS-STD-M', description: { ar: 'اشتراك ECMS Pro', en: 'ECMS Pro' },
      price_gross: 1140, period_start: '2026-11-01', period_end: '2026-11-30', invoice_date: '2026-11-01', due_date: '2026-11-08', return_url: `${RETURN}x`, lang: 'ar',
    });
    expect(c.code, JSON.stringify(c)).toBe(200);
    expect((await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: inv })).data.lines).toEqual([
      { product_code: 'ECMS-STD-M', description: 'اشتراك ECMS Pro', quantity: 1, price_unit_gross: 1140, amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 },
    ]);
  });

  it('linesDrift: a product\'s line booked off → the total drifts (amount_mismatch); compensate → the total matches, the products do not; a product not on the order → nothing', async () => {
    const customer = await linesCustomer('en');
    fake.fake.env.linesDrift = { product_code: 'ECMS-STG5-M', delta: 0.01 };
    const a = await linesOrder(customer, LEARNING_2_PACKS());
    await control('/__order_pay', { ref: a.ref });
    const oa = await getOrder(a.ref);
    expect(oa).toMatchObject({ state: 'paid', booking_error: 'amount_mismatch', invoice: { amount_total: 1940.01, amount_residual: 0.01, payment_state: 'partial' } });
    expect(oa.invoice!.lines!.map((l) => [l.product_code, l.amount_total])).toEqual([['ECMS-LRN-M', 1640], ['ECMS-STG5-M', 300.01]]);
    expect(oa.invoice!.lines!.every((l) => Math.round((l.amount_untaxed + l.amount_tax) * 100) === Math.round(l.amount_total * 100))).toBe(true);

    fake.fake.env.linesDrift = { product_code: 'ECMS-STG5-M', delta: 1, compensate: true };
    const b = await linesOrder(await linesCustomer('en'), LEARNING_2_PACKS());
    await control('/__order_pay', { ref: b.ref });
    const ob = await getOrder(b.ref);
    expect(ob).toMatchObject({ state: 'paid', booking_error: null, invoice: { amount_total: 1940, payment_state: 'paid' } });
    expect(ob.invoice!.lines!.map((l) => [l.product_code, l.amount_total])).toEqual([['ECMS-LRN-M', 1639], ['ECMS-STG5-M', 301]]);

    fake.fake.env.linesDrift = { product_code: 'ECMS-STG5-Y', delta: 5 };
    const c = await linesOrder(await linesCustomer('en'), LEARNING_2_PACKS());
    await control('/__order_pay', { ref: c.ref });
    expect((await getOrder(c.ref)).invoice).toMatchObject({ amount_total: 1940, payment_state: 'paid' });
  });

  it('bookingDrift keeps acting on the total: an accountant\'s line without a product', async () => {
    fake.fake.env.bookingDrift = 1;
    const a = await linesOrder(await linesCustomer('en'), LEARNING_2_PACKS());
    await control('/__order_pay', { ref: a.ref });
    const o = await getOrder(a.ref);
    expect(o).toMatchObject({ booking_error: 'amount_mismatch', invoice: { amount_total: 1941, payment_state: 'partial' } });
    expect(o.invoice!.lines!.at(-1)).toEqual({ product_code: '', description: 'Adjustment', quantity: 1, price_unit_gross: 1, amount_total: 1, amount_untaxed: 0.88, amount_tax: 0.12 });
  });
});

describe('v1.4 a mid-period `change` order (§24.1 second example, §24.7)', () => {
  /** An upgrade on the 19th of a 30-day month: the Learning plan's difference for 12 days + 2 packs × 60 = 320. */
  const changeLines = (from: string, to: string) => [
    line('ECMS-LRN-M', 1, 200, `ترقية إلى باقة التعلّم — 12 يومًا من ${from} إلى ${to}`, `Upgrade to the Learning plan — 12 days, ${from} to ${to}`),
    line('ECMS-STG5-M', 2, 60, `مساحة تعلّم إضافية 5 جيجابايت × 2 — 12 يومًا من ${from} إلى ${to}`, `Extra learning storage 5 GB × 2 — 12 days, ${from} to ${to}`),
  ];
  const changeDates = () => ({ period: 'month', period_start: cairoDay(), period_end: cairoDay(11), due_date: cairoDay(), expires_at: `${cairoDay(2)}T21:59:59Z` });

  it('paid with its prorated lines: the invoice books the target plan\'s and the pack\'s products at the prorated unit prices', async () => {
    const customer = await linesCustomer('ar');
    const d = changeDates();
    const { ref, reply } = await linesOrder(customer, changeLines(d.period_start, d.period_end), d);
    expect(reply).toMatchObject({ code: 200, data: { order: { price_gross: 320, period_start: d.period_start, due_date: d.due_date, expires_at: d.expires_at, amount_untaxed: 280.7, amount_tax: 39.3 } } });
    await init(ref, 'myfawry');
    await control('/__fawry/myfawry', { ref });
    const o = await getOrder(ref);
    expect(o).toMatchObject({ state: 'paid', booking_error: null, invoice: { amount_total: 320, payment_state: 'paid', period_start: d.period_start, period_end: d.period_end } });
    expect(o.invoice!.lines).toEqual([
      { product_code: 'ECMS-LRN-M', description: `ترقية إلى باقة التعلّم — 12 يومًا من ${d.period_start} إلى ${d.period_end}`, quantity: 1, price_unit_gross: 200, amount_total: 200, amount_untaxed: 175.44, amount_tax: 24.56 },
      { product_code: 'ECMS-STG5-M', description: `مساحة تعلّم إضافية 5 جيجابايت × 2 — 12 يومًا من ${d.period_start} إلى ${d.period_end}`, quantity: 2, price_unit_gross: 60, amount_total: 120, amount_untaxed: 105.26, amount_tax: 14.74 },
    ]);
    expect(fake.fake.events.filter((e) => e.ecms_order_ref === ref).map((e) => e.type)).toEqual(['order.pending', 'order.paid']);
  });

  it('unpaid past its Cairo day + 2: the reconcile cron expires it (order.expired); paying it then is refused (order_closed)', async () => {
    const customer = await linesCustomer('ar');
    const d = changeDates();
    const { ref } = await linesOrder(customer, changeLines(d.period_start, d.period_end), d);
    await control('/__cron', {});
    expect((await getOrder(ref)).state).toBe('open');
    const back = 3 * 86_400;
    await control('/__clock', { advanceSec: back });
    await control('/__cron', {});
    try {
      expect(await getOrder(ref)).toMatchObject({ state: 'expired', lines: [{ amount_gross: 200 }, { amount_gross: 120 }] });
      expect(fake.fake.events.filter((e) => e.ecms_order_ref === ref).map((e) => e.type)).toEqual(['order.expired']);
      expect(await init(ref, 'pay_at_fawry')).toMatchObject({ code: 409, error: 'order_closed' });
      // the customer may order again (no open order left)
      const again = await linesOrder(customer, changeLines(cairoDay(), cairoDay(8)), { ...changeDates(), period_end: cairoDay(8) });
      expect(again.reply.code, JSON.stringify(again.reply)).toBe(200);
    } finally {
      await control('/__clock', { advanceSec: -back });
    }
  });

  it('voided by ECMS after its day: cancel_order with reason `repriced` (written as sent); a reference live at Fawry is cancelled with it', async () => {
    const customer = await linesCustomer('ar');
    const d = changeDates();
    const { ref } = await linesOrder(customer, changeLines(d.period_start, d.period_end), d);
    await init(ref, 'pay_at_fawry');
    const c = await rpc<OdooCancelOrderData>('cancel_order', { idempotency_key: key('cancel_order', ref), ecms_order_ref: ref, reason: 'repriced' });
    expect(c.data).toMatchObject({ outcome: 'cancelled', order: { state: 'cancelled', attempt: { state: 'cancel', error: 'cancelled' } } });
    expect(fake.fake.callsOf('cancel_order').at(-1)!.data['reason']).toBe('repriced');
    // the money of the old reference still lands: paid_after_cancel, booked with the order's lines
    await control('/__order_pay', { ref });
    expect(await getOrder(ref)).toMatchObject({ state: 'paid', paid_after_cancel: true, invoice: { amount_total: 320, lines: [{ amount_total: 200 }, { amount_total: 120 }] } });
  });
});

describe('v1.4 products, the call log and GET /__orders (§24.2, §22.3)', () => {
  it('the products of §24.2 are listed with their names; the Basic product is renamed in place (one op key, the same product)', async () => {
    fake.fake.env.invoiceProduct = false; // the per-code products (an environment without an invoice product)
    const k = key('upsert_product', 'ECMS-STD-M');
    const old = await rpc<{ product_id: number; created: boolean }>('upsert_product', { idempotency_key: k, code: 'ECMS-STD-M', name: { ar: 'اشتراك ECMS Pro الشهري', en: 'ECMS Pro monthly subscription' }, period: 'month' });
    await linesCustomer();
    const listed = await control<{ environment: string; code: string; productId: number; name: { ar: string; en: string }; period: string }[]>('/__products');
    for (const [code, ar, en, period] of PRODUCTS_V14) {
      expect(listed.find((p) => p.environment === 'test' && p.code === code), code).toMatchObject({ name: { ar, en }, period });
    }
    expect(listed.find((p) => p.code === 'ECMS-STD-M')!.productId).toBe(old.data.product_id);
  });

  it('the call log keeps each line as sent (no card data exists in it); /__orders lists the lines', async () => {
    const customer = await linesCustomer();
    const { ref, data } = await linesOrder(customer, LEARNING_2_PACKS());
    const call = fake.fake.callsOf('create_order').at(-1)!;
    expect(call).toMatchObject({ code: 200, replayed: false });
    expect(call.data['lines']).toEqual(data['lines']);
    expect('product_code' in call.data).toBe(false);
    const listed = (await control<{ ecms_order_ref: string; lines: unknown[]; viaLines: boolean; txs: unknown[] }[]>('/__orders')).find((o) => o.ecms_order_ref === ref)!;
    expect(listed).toMatchObject({ viaLines: true, lines: [{ product_code: 'ECMS-LRN-M', amount_gross: 1640 }, { product_code: 'ECMS-STG5-M', quantity: 2, amount_gross: 300 }], txs: [] });
    // card data stays dropped from init_payment's log (v1.3), whatever else the order carries
    await init(ref, 'wallet', { wallet: { subtype: 'r2p', phone: '01198765432' } });
    expect(fake.fake.callsOf('init_payment').at(-1)!.data['wallet']).toBe('[dropped]');
    expect(JSON.stringify(fake.fake.calls)).not.toMatch(/01198765432/);
  });
});

describe('v1.4 O1\'s settled points (cart doc/API.md §9 items 12–18)', () => {
  /** An RPC whose body is sent as written (a JSON number's own spelling, e.g. `2.0`). */
  async function rpcText<T = Record<string, unknown>>(dataJson: string): Promise<Env<T>> {
    const res = await fetch(fake.url, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer cart-secret-cart-secret' },
      body: `{"jsonrpc":"2.0","id":1,"method":"call","params":{"publickey":"${PK}","callname":"create_order","environment":"test","data":${dataJson}}}`,
    });
    return ((await res.json()) as { result: Env<T> }).result;
  }

  it('the first wrong key of the first wrong line, in the order product_code, quantity, price_unit_gross, description (from 0)', async () => {
    const customer = await linesCustomer();
    const field = (f: string) => ({ code: 400, error: 'invalid_field', data: { field: f } });
    const send = (lines: Record<string, unknown>[]) => rpc('create_order', linesData(randomUUID(), randomUUID(), customer, lines, { price_gross: 1940 }));
    const bad = { description: { ar: '', en: '' }, quantity: 0, price_unit_gross: 0 };
    expect(await send([line('ECMS-LRN-M', 1, 1640), { ...line('ECMS-STG5-M', 2, 150), ...bad }])).toMatchObject(field('lines[1].quantity'));
    expect(await send([line('ECMS-LRN-M', 1, 1640), { ...line('ECMS-STG5-M', 2, 150), description: { ar: '', en: '' }, price_unit_gross: 0 }])).toMatchObject(field('lines[1].price_unit_gross'));
    expect(await send([{ ...line('ECMS-LRN-M', 1, 1640), product_code: 'x', quantity: 0 }, { ...line('ECMS-STG5-M', 2, 150), ...bad }])).toMatchObject(field('lines[0].product_code'));
    expect(await send([{ ...line('ECMS-LRN-M', 1, 1640), description: { ar: '', en: '' } }, { ...line('ECMS-STG5-M', 2, 150), quantity: 0 }])).toMatchObject(field('lines[0].description'));
    // neither product_code nor lines: field `lines` (the «both» message)
    const { lines: _l, ...neither } = linesData(randomUUID(), randomUUID(), customer, LEARNING_2_PACKS());
    expect(await rpc('create_order', neither)).toMatchObject(field('lines'));
    // a v1.3 request with a bad product_code keeps v1.3's field
    expect(await rpc('create_order', createData(randomUUID(), randomUUID(), customer, { product_code: 'bad code' }))).toMatchObject(field('product_code'));
  });

  it('quantity must be a JSON integer: 2.0 (and 2e0) refused, 2 taken', async () => {
    const customer = await linesCustomer();
    const data = linesData(randomUUID(), randomUUID(), customer, LEARNING_2_PACKS());
    const json = JSON.stringify(data);
    expect(json).toContain('"quantity":2,');
    for (const spelling of ['2.0', '2e0', '2.00']) {
      expect(await rpcText(json.replace('"quantity":2,', `"quantity":${spelling},`)), spelling).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'lines[1].quantity' } });
    }
    const ok = await rpcText<OdooCreateOrderData>(json);
    expect(ok).toMatchObject({ code: 200, data: { created: true, order: { price_gross: 1940 } } });
    expect(ok.data.order.lines![1]).toMatchObject({ quantity: 2, amount_gross: 300 });
  });

  it('an empty text comes back as "" (the order line keeps both languages as sent; the invoice line takes the other)', async () => {
    const customer = await linesCustomer('ar');
    const { ref, reply } = await linesOrder(customer, [line('ECMS-LRN-M', 1, 1640, '', LRN_EN)]);
    expect(reply.data.order.lines![0]!.description).toEqual({ ar: '', en: LRN_EN });
    await control('/__order_pay', { ref });
    expect((await getOrder(ref)).invoice!.lines![0]!.description).toBe(LRN_EN);
  });
});

describe('v1.4 the invoice product (api addon §7A; production: ONE per environment)', () => {
  it('on (the default): announced; upsert_product creates nothing; no code is looked up; every line keeps its ECMS code', async () => {
    expect((await rpc<Record<string, unknown>>('get_config')).data['invoice_product']).toEqual({ configured: true, name: 'ECMS Pro subscription' });
    expect((await rpc<Record<string, unknown>>('ping')).data['invoice_product']).toEqual({ configured: true, name: 'ECMS Pro subscription' });
    const k = key('upsert_product', 'ECMS-IP1-M');
    const up = await rpc('upsert_product', { idempotency_key: k, code: 'ECMS-IP1-M', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, period: 'month' });
    expect(up).toMatchObject({ code: 200, data: { product_id: 61, created: false } });
    expect(await rpc('upsert_product', { idempotency_key: k, code: 'ECMS-IP1-M', name: { ar: 'باقة التعلّم', en: 'Learning plan' }, period: 'month' })).toMatchObject({ code: 200, replayed: true });
    expect(await rpc('upsert_product', { idempotency_key: k, code: 'ECMS-IP1-M', name: { ar: 'أخرى', en: 'Other' }, period: 'month' })).toMatchObject({ code: 409, error: 'idempotency_key_conflict' });
    expect(await rpc('upsert_product', { idempotency_key: key('upsert_product'), code: 'bad code', name: { ar: 'x', en: 'x' }, period: 'month' })).toMatchObject({ code: 400, data: { field: 'code' } });
    expect(fake.fake.productList().filter((p) => p.code === 'ECMS-IP1-M')).toEqual([]);
    // an order of codes no product carries: taken, booked, each invoice line keeping its ECMS code
    const customer = `ecms:dev:test:${++tenant}`;
    await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: customer, name: 'مركز', phone_e164: '+201012345678', lang: 'ar' });
    const { ref, reply } = await linesOrder(customer, [line('ECMS-IP1-M', 1, 1640), line('ECMS-IP2-M', 2, 150)]);
    expect(reply.code, JSON.stringify(reply)).toBe(200);
    await control('/__order_pay', { ref });
    expect((await getOrder(ref)).invoice!.lines!.map((l) => [l.product_code, l.amount_total])).toEqual([['ECMS-IP1-M', 1640], ['ECMS-IP2-M', 300]]);
    // invoice mode too: the request's code is kept (19.0.1.5.0)
    const inv = randomUUID();
    const c = await rpc('create_invoice', {
      idempotency_key: key('create_invoice', inv), ecms_invoice_ref: inv, customer_ref: customer, product_code: 'ECMS-IP3-M', description: { ar: 'اشتراك', en: 'Subscription' },
      price_gross: 1140, period_start: '2026-11-01', period_end: '2026-11-30', invoice_date: '2026-11-01', due_date: '2026-11-08', return_url: `${RETURN}x`, lang: 'ar',
    });
    expect(c.code, JSON.stringify(c)).toBe(200);
    expect((await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: inv })).data.lines).toMatchObject([{ product_code: 'ECMS-IP3-M', amount_total: 1140 }]);
    // a dry run: not configured
    fake.fake.env.sandbox = false;
    expect((await rpc<Record<string, unknown>>('get_config')).data['invoice_product']).toEqual({ configured: false, name: null });
  });

  it('an invoice-mode invoice of an earlier module version (booked on the invoice product before 19.0.1.5.0) reports product_code ""', async () => {
    const customer = `ecms:dev:test:${++tenant}`;
    await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: customer, name: 'مركز', phone_e164: '+201012345678', lang: 'ar' });
    const issue = async (ref: string) => rpc('create_invoice', {
      idempotency_key: key('create_invoice', ref), ecms_invoice_ref: ref, customer_ref: customer, product_code: 'ECMS-OLD-M', description: { ar: 'اشتراك', en: 'Subscription' },
      price_gross: 1140, period_start: '2026-11-01', period_end: '2026-11-30', invoice_date: '2026-11-01', due_date: '2026-11-08', return_url: `${RETURN}x`, lang: 'ar',
    });
    fake.fake.env.lines = false; // the api addon before 19.0.1.5.0
    const old = randomUUID();
    expect((await issue(old)).code).toBe(200);
    expect('lines' in (await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: old })).data).toBe(false);
    fake.fake.env.lines = true; // upgraded: the old invoice reads as one line without a code
    expect((await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: old })).data.lines).toEqual([
      { product_code: '', description: 'اشتراك', quantity: 1, price_unit_gross: 1140, amount_total: 1140, amount_untaxed: 1000, amount_tax: 140 },
    ]);
    // without an invoice product, the per-code product's code (and the 404 path)
    fake.fake.env.invoiceProduct = false;
    expect((await rpc<Record<string, unknown>>('get_config')).data['invoice_product']).toEqual({ configured: false, name: null });
    expect(await issue(randomUUID())).toMatchObject({ code: 404, error: 'product_not_found' });
    await rpc('upsert_product', { idempotency_key: key('upsert_product'), code: 'ECMS-OLD-M', name: { ar: 'شهري', en: 'Monthly' }, period: 'month' });
    const per = randomUUID();
    expect((await issue(per)).code).toBe(200);
    expect((await rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: per })).data.lines).toMatchObject([{ product_code: 'ECMS-OLD-M' }]);
  });
});
