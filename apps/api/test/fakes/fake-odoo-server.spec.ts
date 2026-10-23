/**
 * The fake Odoo of the Phase 2 billing channel (docs/ODOO-ECMS-API.md v1.1 §10–§13), over real HTTP: B1's client, the
 * worker and R1's property / fault suites trust it, so it is pinned here against the contract — the worked HMAC
 * example, totals, the natural key, replays and conflicts, the cancel / credit rules, the pending reference, the event
 * feed and its cursor, the dry run, send_notification, and signed callbacks with duplicates, reordering, bad signatures
 * and retries. (The Phase 1 callnames are covered by test/commerce/odoo-client.spec.ts.)
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  OdooCancelInvoiceData, OdooCreateInvoiceData, OdooCreditInvoiceData, OdooGetConfigData, OdooGetInvoicesData, OdooInvoice, OdooListEventsData,
} from '@ecms/shared';
import { FakeOdoo, odooCallbackBody, signOdooCallback, startFakeOdooServer } from './fake-odoo-server.js';

const PK = `pk_ecms_${'a'.repeat(32)}`;
const fake = await startFakeOdooServer(0, new FakeOdoo());

interface Env<T = Record<string, unknown>> {
  code: number;
  status: string;
  error: string | null;
  message: string;
  data: T;
  environment: string | null;
  schema_version: string;
  replayed: boolean;
  dry_run: boolean;
}

async function rpc<T = Record<string, unknown>>(callname: string, data: Record<string, unknown> = {}, environment = 'test'): Promise<Env<T>> {
  const res = await fetch(fake.url, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer s3cret-secret-secret-secret' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: { publickey: PK, callname, environment, data } }),
  });
  const j = (await res.json()) as { result: Env<T> };
  return j.result;
}
const control = async <T = unknown>(path: string, body?: unknown): Promise<T> =>
  (await (await fetch(`http://127.0.0.1:${fake.port}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as T;

let n = 0;
const key = (kind: string) => `ecms-test-${kind}-k${++n}-1`;
const customer = async (tenantId: number, environment = 'test') => {
  const r = await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: `ecms:dev:${environment}:${tenantId}`, name: 'مركز النور', phone_e164: '+201012345678', lang: 'ar' }, environment);
  expect(r.code).toBe(200);
  return `ecms:dev:${environment}:${tenantId}`;
};
const product = async (environment = 'test') =>
  expect((await rpc('upsert_product', { idempotency_key: key('upsert_product'), code: 'ECMS-STD-M', name: { ar: 'اشتراك شهري', en: 'Monthly' }, period: 'month' }, environment)).code).toBe(200);
const invoiceData = (o: Record<string, unknown> = {}) => ({
  idempotency_key: key('create_invoice'), ecms_invoice_ref: randomUUID(), customer_ref: 'ecms:dev:test:42', product_code: 'ECMS-STD-M',
  description: { ar: 'اشتراك', en: 'Subscription' }, price_gross: 1140, period_start: '2026-11-01', period_end: '2026-11-30', invoice_date: '2026-10-25',
  due_date: '2026-11-01', return_url: 'http://nour.ecms.localhost:4400/admin/subscription?inv=x', lang: 'ar', ...o,
});
async function issue(o: Record<string, unknown> = {}): Promise<{ ref: string; reply: Env<OdooCreateInvoiceData> }> {
  const d = invoiceData(o);
  const reply = await rpc<OdooCreateInvoiceData>('create_invoice', d, String(o['environment'] ?? 'test'));
  return { ref: String(d.ecms_invoice_ref), reply };
}
const get = (ref: string, environment = 'test') => rpc<OdooInvoice>('get_invoice', { ecms_invoice_ref: ref }, environment);

beforeAll(async () => {
  await customer(42);
  await product();
});

afterAll(async () => {
  await new Promise<void>((r) => fake.server.close(() => r()));
});

describe('callback signing (§11 worked example)', () => {
  it('the body is the compact JSON in Odoo\'s key order and the signature matches the example', () => {
    const body = odooCallbackBody({
      event_id: '0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', type: 'invoice.paid', occurred_at: '2026-10-08T10:15:30Z', environment: 'test',
      ecms_invoice_ref: '7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11',
    });
    expect(Buffer.byteLength(body)).toBe(198);
    expect(signOdooCallback('test-callback-secret', '1791454530', body)).toBe('v1=44f68e73ccfeb8abc8068d26deff627fc8c23f5a0600f793d185adca634d1d18');
  });
});

describe('get_config (§10.1)', () => {
  it('test: the demo card; production: the four Fawry methods; a dry run answers the fixture', async () => {
    const t = await rpc<OdooGetConfigData>('get_config');
    expect(t.data).toMatchObject({ environment: 'test', currency: 'EGP', portal_payment_enabled: true, payment_methods: [{ code: 'card', provider: 'demo', provider_state: 'test' }] });
    expect(t.data.pay_page_base_url).toBe(`http://127.0.0.1:${fake.port}/ecms/pay/`);
    const p = await rpc<OdooGetConfigData>('get_config', {}, 'production');
    expect(p.data.payment_methods.map((m) => m.code)).toEqual(['card', 'pay_at_fawry', 'wallet', 'myfawry']);
    fake.fake.env.sandbox = false;
    try {
      const d = await rpc<OdooGetConfigData>('get_config');
      expect(d.dry_run).toBe(true);
      expect(d.data).toMatchObject({ pay_page_base_url: null, company: { id: 0, name: 'ECMS Dry Run', vat: null }, payment_methods: [{ code: 'card', provider: 'demo', provider_state: 'test' }] });
    } finally {
      fake.fake.env.sandbox = true;
    }
  });

  it('an Odoo still on the Phase 1 addon answers 501 not_implemented (ping still works)', async () => {
    fake.fake.env.phase2 = false;
    try {
      expect(await rpc('get_config')).toMatchObject({ code: 501, error: 'not_implemented', message: 'This call is not available on this server yet.' });
      expect((await rpc('ping')).code).toBe(200);
    } finally {
      fake.fake.env.phase2 = true;
    }
  });
});

describe('create_invoice (§10.4)', () => {
  it('posts with VAT 14 % included: 1140 → 1000 + 140, 999 → 876.32 + 122.68; a secret-bearing pay link', async () => {
    const a = await issue();
    expect(a.reply.data).toMatchObject({ state: 'posted', currency: 'EGP', amount_total: 1140, amount_untaxed: 1000, amount_tax: 140, amount_residual: 1140, payment_state: 'not_paid', created: true });
    expect(a.reply.data.pay_url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${fake.port}/ecms/pay/\\d+\\?access_token=[0-9a-f]{32}$`));
    const b = await issue({ price_gross: 999 });
    expect(b.reply.data).toMatchObject({ amount_total: 999, amount_untaxed: 876.32, amount_tax: 122.68 });
  });

  it('a replay answers the first reply (same pay link); another payload under the key is a conflict; the natural key returns the move', async () => {
    const d = invoiceData();
    const first = await rpc<OdooCreateInvoiceData>('create_invoice', d);
    const again = await rpc<OdooCreateInvoiceData>('create_invoice', d);
    expect(again.replayed).toBe(true);
    expect(again.data).toEqual(first.data);
    expect(await rpc('create_invoice', { ...d, lang: 'en' })).toMatchObject({ code: 409, error: 'idempotency_key_conflict' });
    const natural = await rpc<OdooCreateInvoiceData>('create_invoice', { ...d, idempotency_key: key('create_invoice') });
    expect(natural.data).toMatchObject({ move_id: first.data.move_id, created: false, pay_url: first.data.pay_url });
    expect(await rpc('create_invoice', { ...d, idempotency_key: key('create_invoice'), price_gross: 999 })).toMatchObject({ code: 409, error: 'invoice_ref_conflict' });
    // the same ref in the other environment: another client's data for Odoo
    await customer(42, 'production');
    await product('production');
    expect(await rpc('create_invoice', { ...d, idempotency_key: key('create_invoice'), customer_ref: 'ecms:dev:production:42' }, 'production')).toMatchObject({ code: 409, error: 'invoice_ref_conflict' });
  });

  it('refusals: unknown customer / product, a total that differs (nothing booked), an unanchored return URL, invalid fields claim no key', async () => {
    expect((await issue({ customer_ref: 'ecms:dev:test:777' })).reply).toMatchObject({ code: 404, error: 'customer_not_found' });
    // an unknown product: 404 only without an invoice product (§7A: with one, no code is looked up)
    expect((await issue({ product_code: 'ECMS-NONE' })).reply).toMatchObject({ code: 200 });
    fake.fake.env.invoiceProduct = false;
    try {
      expect((await issue({ product_code: 'ECMS-NONE' })).reply).toMatchObject({ code: 404, error: 'product_not_found' });
    } finally {
      fake.fake.env.invoiceProduct = true;
    }
    fake.fake.env.amountDrift = 0.01;
    try {
      const x = await issue();
      expect(x.reply).toMatchObject({ code: 503, error: 'environment_not_configured' });
      expect((await get(x.ref)).error).toBe('invoice_not_found');
    } finally {
      fake.fake.env.amountDrift = 0;
    }
    expect((await issue({ return_url: 'https://evil.example/?next=http://nour.ecms.localhost:4400/' })).reply).toMatchObject({ code: 400, error: 'invalid_return_url' });
    const bad = invoiceData({ ecms_invoice_ref: randomUUID().toUpperCase() });
    expect(await rpc('create_invoice', bad)).toMatchObject({ code: 400, error: 'invalid_field', data: { field: 'ecms_invoice_ref' } });
    // the key was not claimed: the same key with valid data runs
    expect((await rpc('create_invoice', { ...bad, ecms_invoice_ref: randomUUID() })).code).toBe(200);
    expect(await rpc('create_invoice', invoiceData({ period_end: '2026-10-01' }))).toMatchObject({ data: { field: 'period_end' } });
    expect(await rpc('create_invoice', invoiceData({ price_gross: 10.005 }))).toMatchObject({ data: { field: 'price_gross' } });
    expect(await rpc('create_invoice', { ...invoiceData(), idempotency_key: '' })).toMatchObject({ code: 400, error: 'missing_idempotency_key' });
  });
});

describe('payments, pending references, the event feed (§10.5–10.8)', () => {
  it('a payment makes the invoice paid with its payment entry; list_events pages with an opaque cursor', async () => {
    const { ref } = await issue();
    await control('/__pay', { ref, method: 'card' });
    const inv = (await get(ref)).data;
    expect(inv).toMatchObject({ payment_state: 'paid', amount_residual: 0, payments: [{ amount: 1140, method: 'card' }] });
    expect(inv.payments[0]!.ref).toMatch(/^PBNK1\/2026\/\d{5}$/);
    let cursor: string | null = null;
    const seen: string[] = [];
    for (;;) {
      const page: Env<OdooListEventsData> = await rpc<OdooListEventsData>('list_events', { cursor, limit: 2 });
      seen.push(...page.data.events.map((e) => `${e.type}:${e.ecms_invoice_ref}`));
      cursor = page.data.next_cursor;
      if (!page.data.has_more) break;
    }
    expect(seen).toContain(`invoice.paid:${ref}`);
    const empty = await rpc<OdooListEventsData>('list_events', { cursor });
    expect(empty.data).toEqual({ events: [], next_cursor: cursor, has_more: false });
    expect(await rpc('list_events', { cursor: 'nope' })).toMatchObject({ code: 400, data: { field: 'cursor' } });
    expect(await rpc('list_events', { limit: 201 })).toMatchObject({ code: 400, data: { field: 'limit' } });
    // the other environment's feed is separate
    expect((await rpc<OdooListEventsData>('list_events', {}, 'production')).data.events.some((e) => e.ecms_invoice_ref === ref)).toBe(false);
  });

  it('a pending reference blocks cancel_invoice; cancel_pending_reference clears it (a new reference needs a new key); Fawry may refuse', async () => {
    const { ref } = await issue();
    await control('/__pending', { ref });
    const inv = (await get(ref)).data;
    expect(inv.pending_transactions).toEqual([{ method: 'pay_at_fawry', reference: expect.any(String), expires_at: expect.stringMatching(/Z$/) }]);
    expect(await rpc('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: ref })).toMatchObject({ code: 409, error: 'payment_pending' });
    expect((await rpc('refresh_pay_link', { ecms_invoice_ref: ref })).code).toBe(200);
    const k1 = key('cancel_pending_reference');
    expect((await rpc('cancel_pending_reference', { idempotency_key: k1, ecms_invoice_ref: ref })).data).toMatchObject({ cancelled: true, method: 'pay_at_fawry' });
    expect((await get(ref)).data.pending_transactions).toEqual([]);
    expect(await rpc('cancel_pending_reference', { idempotency_key: key('cancel_pending_reference'), ecms_invoice_ref: ref })).toMatchObject({ code: 409, error: 'no_pending_reference' });
    await control('/__pending', { ref, refuse: true });
    expect(await rpc('cancel_pending_reference', { idempotency_key: key('cancel_pending_reference'), ecms_invoice_ref: ref })).toMatchObject({ code: 502, error: 'provider_error' });
    // a payment settles it: then the answer is invoice_paid
    await control('/__pay', { ref, method: 'pay_at_fawry' });
    expect(await rpc('cancel_pending_reference', { idempotency_key: key('cancel_pending_reference'), ecms_invoice_ref: ref })).toMatchObject({ code: 409, error: 'invoice_paid' });
    expect(await rpc('refresh_pay_link', { ecms_invoice_ref: ref })).toMatchObject({ code: 409, error: 'invoice_paid' });
  });

  it('in_payment, then settled; a double payment keeps the state and counts the overpayment', async () => {
    const { ref } = await issue();
    await control('/__pay', { ref, method: 'bank', inPayment: true });
    expect((await get(ref)).data.payment_state).toBe('in_payment');
    await control('/__pay', { ref, settle: true });
    expect((await get(ref)).data.payment_state).toBe('paid');
    await control('/__pay', { ref, amount: 1140 });
    expect((await get(ref)).data).toMatchObject({ payment_state: 'paid', overpaid_amount: 1140 });
  });

  it('get_invoices: the request order, duplicates ignored, other environments and unknown refs missing', async () => {
    const a = await issue();
    const b = await issue();
    const unknown = randomUUID();
    const r = await rpc<OdooGetInvoicesData>('get_invoices', { refs: [b.ref, unknown, a.ref, b.ref] });
    expect(r.data.invoices.map((i) => i.ecms_invoice_ref)).toEqual([b.ref, a.ref]);
    expect(r.data.missing).toEqual([unknown]);
    expect((await rpc<OdooGetInvoicesData>('get_invoices', { refs: [a.ref] }, 'production')).data.missing).toEqual([a.ref]);
    expect(await rpc('get_invoices', { refs: [] })).toMatchObject({ code: 400, data: { field: 'refs' } });
  });
});

describe('cancel_invoice and credit_invoice (§10.9–10.10)', () => {
  it('cancels (idempotent on the state); a hash-locked journal credits instead; a paid invoice is refused', async () => {
    const a = await issue();
    const c1 = await rpc<OdooCancelInvoiceData>('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: a.ref, reason: 'plan_change' });
    expect(c1.data).toEqual({ state: 'cancel', method: 'cancelled', credit_note: null });
    expect((await rpc<OdooCancelInvoiceData>('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: a.ref })).data).toEqual(c1.data);
    expect(await rpc('refresh_pay_link', { ecms_invoice_ref: a.ref })).toMatchObject({ code: 409, error: 'invoice_cancelled' });
    expect(await rpc('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref })).toMatchObject({ code: 409, error: 'invoice_not_posted' });
    fake.fake.env.hashLocked = true;
    try {
      const b = await issue();
      const c2 = await rpc<OdooCancelInvoiceData>('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: b.ref, reason: 'lock' });
      expect(c2.data).toMatchObject({ state: 'posted', payment_state: 'reversed', method: 'credit_note', credit_note: { name: expect.stringMatching(/^RECMS\/2026\/\d{5}$/) } });
      expect((await get(b.ref)).data).toMatchObject({ payment_state: 'reversed', amount_residual: 0 });
    } finally {
      fake.fake.env.hashLocked = false;
    }
    const p = await issue();
    await control('/__pay', { ref: p.ref, amount: 100 });
    expect(await rpc('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: p.ref })).toMatchObject({ code: 409, error: 'invoice_paid' });
  });

  it('a partial credit, then cancel_invoice credits what is left (never a reset to draft); amounts are bounded', async () => {
    const a = await issue();
    const c = await rpc<OdooCreditInvoiceData>('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref, amount: 570 });
    expect(c.data).toMatchObject({ credit_note: { amount_total: 570, state: 'posted' }, invoice: { payment_state: 'partial', amount_residual: 570 } });
    expect(await rpc('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref, amount: 600 })).toMatchObject({ code: 400, error: 'invalid_amount' });
    expect(await rpc('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref, amount: -1 })).toMatchObject({ code: 400, error: 'invalid_amount' });
    const x = await rpc<OdooCancelInvoiceData>('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: a.ref });
    expect(x.data).toMatchObject({ state: 'posted', payment_state: 'reversed', method: 'credit_note' });
    expect((await get(a.ref)).data.credit_notes.map((cn) => cn.amount_total)).toEqual([570, 570]);
    expect(await rpc('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref })).toMatchObject({ code: 400, error: 'invalid_amount' });
  });

  it('/__delete: the accountant deletes the move by hand — every call of its ref answers 404 invoice_not_found, no event', async () => {
    const a = await issue();
    const events = (await control<unknown[]>('/__events')).length;
    expect(await control('/__delete', { ref: a.ref })).toEqual({ deleted: true, ref: a.ref });
    expect(await get(a.ref)).toMatchObject({ code: 404, error: 'invoice_not_found', environment: 'test', dry_run: false });
    expect(await rpc('cancel_invoice', { idempotency_key: key('cancel_invoice'), ecms_invoice_ref: a.ref, reason: 'mode_switch' })).toMatchObject({ code: 404, error: 'invoice_not_found' });
    expect(await rpc('credit_invoice', { idempotency_key: key('credit_invoice'), ecms_invoice_ref: a.ref })).toMatchObject({ code: 404, error: 'invoice_not_found' });
    expect((await rpc<{ missing: string[] }>('get_invoices', { refs: [a.ref] })).data.missing).toEqual([a.ref]);
    expect((await control<{ ecms_invoice_ref: string }[]>('/__invoices')).some((i) => i.ecms_invoice_ref === a.ref)).toBe(false);
    expect((await control<unknown[]>('/__events')).length).toBe(events);
  });
});

describe('the dry run (test without a sandbox company)', () => {
  afterEach(() => {
    fake.fake.env.sandbox = true;
  });
  it('writes answer their fixtures, nothing is stored, every envelope says dry_run', async () => {
    fake.fake.env.sandbox = false;
    const d = invoiceData();
    const r = await rpc<OdooCreateInvoiceData>('create_invoice', d);
    expect(r.dry_run).toBe(true);
    expect(r.data).toEqual({
      move_id: 0, name: `DRYRUN/${String(d.ecms_invoice_ref).slice(0, 8)}`, ecms_invoice_ref: d.ecms_invoice_ref, state: 'posted', currency: 'EGP', amount_total: 1140,
      amount_untaxed: 1000, amount_tax: 140, amount_residual: 1140, payment_state: 'not_paid', pay_url: null, created: true,
    });
    expect(await get(String(d.ecms_invoice_ref))).toMatchObject({ code: 404, error: 'invoice_not_found', dry_run: true });
    expect(await rpc('cancel_pending_reference', { idempotency_key: key('cancel_pending_reference'), ecms_invoice_ref: d.ecms_invoice_ref })).toMatchObject({ code: 409, error: 'no_pending_reference', dry_run: true });
    expect((await rpc('upsert_customer', { idempotency_key: key('upsert_customer'), ecms_ref: 'ecms:dev:test:9', name: 'x', phone_e164: '+201012345678', lang: 'ar' })).data).toEqual({ partner_id: 0, created: true });
    expect((await rpc('send_notification', { idempotency_key: key('send_notification'), phone_e164: '+201012345678', template_code: 'invoice_due', lang: 'ar', params: { amount: '1,140.00' } })).data)
      .toEqual({ sent: false, channel: null, reason_code: 'dry_run' });
  });
});

describe('send_notification (§10.11)', () => {
  afterEach(() => {
    fake.fake.env.templates = null;
    fake.fake.env.otpInstalled = true;
  });
  it('delivers through the channel order, checks the template and its parameters, never records the params in the call log', async () => {
    fake.fake.env.templates = { invoice_due: ['center', 'amount', 'due_date'] };
    const base = { phone_e164: '+201012345678', template_code: 'invoice_due', lang: 'ar', params: { center: 'مركز النور', amount: '1,140.00', due_date: '2026-11-01' } };
    const ok = await rpc('send_notification', { idempotency_key: key('send_notification'), ...base });
    expect(ok.data).toEqual({ sent: true, channel: 'whatsapp', reason_code: null });
    expect(fake.fake.notifications.at(-1)).toMatchObject({ templateCode: 'invoice_due', channel: 'whatsapp', params: base.params });
    expect(fake.fake.callsOf('send_notification').at(-1)!.data['params']).toBe('[redacted]');
    expect(await rpc('send_notification', { idempotency_key: key('send_notification'), ...base, params: { center: 'x' } })).toMatchObject({ code: 400, data: { field: 'params' } });
    expect(await rpc('send_notification', { idempotency_key: key('send_notification'), ...base, template_code: 'nothing_here' })).toMatchObject({ code: 404, error: 'template_not_found' });
    await control('/__faults', { callname: 'send_notification', kind: 'not_sent' });
    expect((await rpc('send_notification', { idempotency_key: key('send_notification'), ...base })).data).toEqual({ sent: false, channel: null, reason_code: 'sms_failed' });
    fake.fake.env.otpInstalled = false;
    expect(await rpc('send_notification', { idempotency_key: key('send_notification'), ...base })).toMatchObject({ code: 501, error: 'otp_not_installed' });
  });
});

describe('faults', () => {
  it('request_in_progress is never applied: the same key then runs', async () => {
    await control('/__faults', { callname: 'create_invoice', kind: 'in_progress' });
    const d = invoiceData();
    expect(await rpc('create_invoice', d)).toMatchObject({ code: 409, error: 'request_in_progress' });
    expect(await rpc('create_invoice', d)).toMatchObject({ code: 200, replayed: false });
  });
  it('an applied timeout acts in Odoo: the resend with the same key is a replay (the in-doubt path)', async () => {
    await control('/__faults', { callname: 'create_invoice', kind: 'drop_response' });
    const d = invoiceData();
    await expect(rpc('create_invoice', d)).rejects.toThrow();
    const again = await rpc<OdooCreateInvoiceData>('create_invoice', d);
    expect(again).toMatchObject({ code: 200, replayed: true });
    expect(again.data.created).toBe(true);
  });
});

describe('signed callbacks (§11)', () => {
  let receiver: Server;
  const got: { headers: IncomingMessage['headers']; body: Buffer }[] = [];
  let answer = 204;
  const SECRET = 'a'.repeat(64);

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        got.push({ headers: req.headers, body: Buffer.concat(chunks) });
        res.writeHead(answer).end();
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', () => r()));
    fake.fake.env.callbackUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/api/public/billing/odoo-events`;
    fake.fake.env.callbackSecret = SECRET;
    // the events of the tests above failed (no callback URL yet): deliver that backlog first
    await fake.fake.flushCallbacks();
    await fake.fake.settle();
    got.length = 0;
  });

  afterEach(async () => {
    await fake.fake.settle();
    got.length = 0;
    answer = 204;
    fake.fake.callbackSettings = FakeOdoo.defaultCallbacks();
  });

  afterAll(async () => {
    fake.fake.env.callbackUrl = null;
    fake.fake.env.callbackSecret = null;
    await new Promise<void>((r) => receiver.close(() => r()));
  });

  const verifies = (g: (typeof got)[number]): boolean => {
    const ts = String(g.headers['x-ecms-timestamp']);
    const expected = Buffer.from(`v1=${createHmac('sha256', SECRET).update(`${ts}.`).update(g.body).digest('hex')}`);
    const sig = Buffer.from(String(g.headers['x-ecms-signature']));
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  };

  it('each event is POSTed once, signed over the exact bytes with the secret\'s text, timestamped with the fake clock', async () => {
    const { ref } = await issue();
    await control('/__pay', { ref });
    await fake.fake.settle();
    expect(got).toHaveLength(1);
    const body = JSON.parse(got[0]!.body.toString('utf8')) as { event_id: string; type: string; data: { ecms_invoice_ref: string } };
    expect(body).toMatchObject({ type: 'invoice.paid', environment: 'test', data: { ecms_invoice_ref: ref } });
    expect(Object.keys(body)).toEqual(['event_id', 'type', 'occurred_at', 'environment', 'data']);
    expect(got[0]!.headers['x-ecms-event-id']).toBe(body.event_id);
    expect(verifies(got[0]!)).toBe(true);
    expect(Math.abs(Number(got[0]!.headers['x-ecms-timestamp']) - Date.now() / 1000)).toBeLessThan(5);
    // the same event from list_events carries the same id (at-least-once: dedupe on event_id)
    const feed = await rpc<OdooListEventsData>('list_events', { limit: 200 });
    expect(feed.data.events.some((e) => e.event_id === body.event_id)).toBe(true);
  });

  it('duplicates, a bad signature, held + reordered delivery, retries after a failure', async () => {
    fake.fake.callbackSettings = { ...FakeOdoo.defaultCallbacks(), duplicate: true };
    const a = await issue();
    await control('/__pay', { ref: a.ref });
    await fake.fake.settle();
    expect(got.map((g) => g.headers['x-ecms-event-id'])).toEqual([got[0]!.headers['x-ecms-event-id'], got[0]!.headers['x-ecms-event-id']]);
    got.length = 0;

    fake.fake.callbackSettings = { ...FakeOdoo.defaultCallbacks(), badSignature: true };
    const b = await issue();
    await control('/__pending', { ref: b.ref });
    await fake.fake.settle();
    expect(got).toHaveLength(1);
    expect(verifies(got[0]!)).toBe(false);
    got.length = 0;

    fake.fake.callbackSettings = { ...FakeOdoo.defaultCallbacks(), hold: true, reorder: true };
    const c = await issue();
    await control('/__pending', { ref: c.ref });
    await control('/__pay', { ref: c.ref });
    await fake.fake.settle();
    expect(got).toHaveLength(0);
    await control('/__callbacks/flush', {});
    const types = got.map((g) => (JSON.parse(g.body.toString('utf8')) as { type: string }).type);
    expect(types).toEqual(['invoice.paid', 'payment.pending']); // newest first
    got.length = 0;

    fake.fake.callbackSettings = FakeOdoo.defaultCallbacks();
    answer = 500;
    const d = await issue();
    await control('/__pay', { ref: d.ref });
    await fake.fake.settle();
    expect(got).toHaveLength(1);
    answer = 204;
    await control('/__callbacks/flush', {});
    expect(got).toHaveLength(2);
    expect(got[1]!.headers['x-ecms-event-id']).toBe(got[0]!.headers['x-ecms-event-id']);
    const attempts = await control<{ eventId: string; status: number }[]>('/__callbacks');
    expect(attempts.filter((x) => x.eventId === got[0]!.headers['x-ecms-event-id']).map((x) => x.status)).toEqual([500, 204]);
  });

  it('the timestamp follows the fake clock (a skewed Odoo)', async () => {
    await control('/__clock', { advanceSec: 600 });
    try {
      const { ref } = await issue();
      await control('/__cancel', { ref });
      await fake.fake.settle();
      expect(Number(got[0]!.headers['x-ecms-timestamp']) - Date.now() / 1000).toBeGreaterThan(590);
      expect(JSON.parse(got[0]!.body.toString('utf8'))).toMatchObject({ type: 'invoice.cancelled' });
    } finally {
      await control('/__clock', { advanceSec: -600 });
    }
  });
});
