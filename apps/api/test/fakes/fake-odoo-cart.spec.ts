/**
 * The fake Odoo's cart (docs/ODOO-ECMS-API.md v1.2 §16–§22, v1.3 §23; T1), over real HTTP: B1's order core, B2's payment
 * endpoints and the PCI spec trust it, so it is pinned here against the contract — create_order and its natural key, the
 * methods, v1.3's card (start_card_tokenization, the fake Fawry plugin page and its multipart post, Odoo's card return
 * controller and every reason it answers, then init_payment with the saved token only: 3DS through the Fawry page and
 * the return route, frictionless, declined; card data refused `card_data_not_accepted`), the shape errors, the two-phase
 * 409 and the rebuilt replay, poll's display, reset / cancel (paid, refused by Fawry, paid after cancel), late /
 * unbooked bookings, a booking drift, expiries, the order events and their signed callbacks, saved cards — and that no
 * card data ever reaches the fake Odoo.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  OdooCancelOrderData, OdooCreateOrderData, OdooGetConfigData, OdooGetOrdersData, OdooInitPaymentData, OdooListEventsData, OdooListPaymentMethodsData,
  OdooListSavedCardsData, OdooOrder, OdooPollPaymentData, OdooResetPaymentData,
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
    expect(c.data.cart).toEqual({ available: true, card_entry: 'fawry_plugin', saved_cards: true, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'], reference_hours: 48, card_mode: 'server_side' });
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
