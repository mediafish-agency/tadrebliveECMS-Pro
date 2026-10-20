/**
 * B1 units (no database): the v1.1 client over the fake (envelopes, typed data, the in-doubt rules — a JSON-RPC error
 * on a write is in doubt, on a read it is not —, the 2 MB cap, dry runs, an unknown payment method read as `other`),
 * the doorbell's HMAC and ±300 s window (the worked example of docs/ODOO-ECMS-API.md §11), the period math, the op
 * keys, the reconciliation's comparison and schedule, and the reports' month / aging helpers.
 */
import '../core/test-env.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { saasBillingOpKey, SAAS_BILLING_OP_KEY_RE, type OdooInvoice } from '@ecms/shared';
import { OdooClient, OdooTransportError } from '../../src/commerce/odoo/odoo-client.js';
import { parseOdooCallbackSecret } from '../../src/commerce/odoo/credentials.js';
import { odooCallbackSignature, parseOdooCallbackBody, verifyOdooCallback } from '../../src/commerce/billing/callback.js';
import { canonicalJson, createInvoiceOpKey, customerOpKey, customerSyncHash, productOpKey, pullOpKey } from '../../src/commerce/billing/keys.js';
import { addMonthsClamped, checkoutPlan, dueDateFor, saasPeriodEnd } from '../../src/commerce/billing/period.js';
import { cairoClock, compareInvoice, reconcileDue } from '../../src/commerce/billing/reconcile.js';
import { agingBucket, monthsBetween, shiftMonth } from '../../src/commerce/billing/reports.js';
import { backoffSec } from '../../src/commerce/billing/billing-worker.js';
import { closeMissingVerdict } from '../../src/commerce/billing/console-billing.service.js';
import { signOdooCallback, startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const fake = await startFakeOdooServer(0);
const PK = `pk_ecms_${'ab12'.repeat(8)}`;
const client = (o: { environment?: 'test' | 'production'; maxBytes?: number } = {}) =>
  new OdooClient({ publicKey: PK, secret: 'secret-value-0123456789abcdef', environment: o.environment ?? 'test' }, { url: fake.url, readTimeoutMs: 2_000, writeTimeoutMs: 2_000, maxBytes: o.maxBytes });
const REF = '7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11';

afterAll(() => new Promise<void>((r) => fake.server.close(() => r())));
beforeEach(() => fake.fake.reset());

const createData = (ref = REF, key = createInvoiceOpKey('test', ref)) => ({
  idempotency_key: key, ecms_invoice_ref: ref, customer_ref: 'ecms:dev-mo:test:42', product_code: 'ECMS-STD-M',
  description: { ar: 'اشتراك', en: 'Subscription' }, price_gross: 999, period_start: '2026-11-01', period_end: '2026-11-30', invoice_date: '2026-10-25',
  due_date: '2026-11-01', return_url: `https://nour.ecms.tadreb.live/admin/subscription?inv=${ref}`, lang: 'ar', send_email: false,
});

async function seedCustomerAndProduct(): Promise<void> {
  const c = client();
  await c.billing('upsert_customer', { idempotency_key: 'ecms-test-upsert_customer-42-aaaaaaaaaaaa', ecms_ref: 'ecms:dev-mo:test:42', name: 'مركز', phone_e164: '+201012345678', lang: 'ar' });
  await c.billing('upsert_product', { idempotency_key: 'ecms-test-upsert_product-ECMS-STD-M-bbbbbbbbbbbb', code: 'ECMS-STD-M', name: { ar: 'اشتراك', en: 'Subscription' }, period: 'month' });
}

describe('the v1.1 client (envelopes and typed data)', () => {
  it('create_invoice → get_invoice: VAT-included totals (999 → 876.32 + 122.68), the pay link, the invoice object', async () => {
    await seedCustomerAndProduct();
    const r = await client().billing('create_invoice', createData());
    expect(r.outcome).toEqual({ kind: 'ok', code: 200 });
    expect(r.data).toMatchObject({ ecms_invoice_ref: REF, state: 'posted', amount_total: 999, amount_untaxed: 876.32, amount_tax: 122.68, payment_state: 'not_paid', created: true });
    expect(r.data!.pay_url).toMatch(/\/ecms\/pay\/\d+\?access_token=/);
    const g = await client().getInvoice(REF);
    expect(g.data).toMatchObject({ ecms_invoice_ref: REF, environment: 'test', overpaid_amount: 0, payments: [], pending_transactions: [], credit_notes: [] });
    // the same ref under another key: the natural key returns the existing move (created: false)
    const again = await client().billing('create_invoice', createData(REF, createInvoiceOpKey('test', REF).replace(/-1$/, '-2')));
    expect(again.data).toMatchObject({ move_id: r.data!.move_id, created: false });
    // the other environment does not see it
    expect((await client({ environment: 'production' }).getInvoice(REF)).outcome).toMatchObject({ code: 404, error: 'invoice_not_found' });
  });

  it('an unknown payment method code is read as `other` (a pull carrying a payment never fails on it)', async () => {
    await seedCustomerAndProduct();
    await client().billing('create_invoice', createData());
    const inv = fake.fake.pay(REF, { method: 'card' });
    (inv.payments[0] as { method: string }).method = 'crypto';
    const g = await client().getInvoice(REF);
    expect(g.data!.payments[0]!.method).toBe('other');
  });

  it('in doubt: a write that fails at the transport level, a JSON-RPC error on a write; a read is never in doubt', async () => {
    await seedCustomerAndProduct();
    fake.fake.faults.push({ callname: 'create_invoice', kind: 'rpc_error', applied: true });
    const e = await client().billing('create_invoice', createData()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(OdooTransportError);
    expect(e).toMatchObject({ kind: 'rpc', inDoubt: true, callname: 'create_invoice' });
    fake.fake.faults.push({ callname: 'get_invoice', kind: 'rpc_error' });
    expect(await client().getInvoice(REF).catch((x: unknown) => x)).toMatchObject({ kind: 'rpc', inDoubt: false });
    fake.fake.faults.push({ callname: 'get_invoice', kind: 'envelope' });
    expect(await client().getInvoice(REF).catch((x: unknown) => x)).toMatchObject({ kind: 'envelope', inDoubt: false });
    fake.fake.faults.push({ callname: 'cancel_invoice', kind: 'http500' });
    expect(await client().billing('cancel_invoice', { idempotency_key: 'ecms-test-cancel_invoice-x-1', ecms_invoice_ref: REF }).catch((x: unknown) => x))
      .toMatchObject({ kind: 'http', httpStatus: 500, inDoubt: true });
    // the error never carries the secret
    expect(JSON.stringify(e)).not.toContain('secret-value');
  });

  it('the 2 MB cap is a transport failure; a write without its key is refused before any call', async () => {
    await seedCustomerAndProduct();
    await client().billing('create_invoice', createData());
    expect(await client({ maxBytes: 200 }).getInvoice(REF).catch((x: unknown) => x)).toMatchObject({ kind: 'size' });
    expect(() => client().billing('cancel_invoice', { ecms_invoice_ref: REF })).toThrow(/idempotency key/);
  });

  it('dry run (test without a sandbox company): fixtures, `dry_run: true`, invoice reads 404', async () => {
    fake.fake.env.sandbox = false;
    const r = await client().billing('create_invoice', createData());
    expect(r.dryRun).toBe(true);
    expect(r.data).toMatchObject({ move_id: 0, pay_url: null, name: `DRYRUN/${REF.slice(0, 8)}` });
    const g = await client().getInvoice(REF);
    expect(g).toMatchObject({ dryRun: true, outcome: { code: 404, error: 'invoice_not_found' } });
    const cfg = await client().getConfig();
    expect(cfg.data).toMatchObject({ pay_page_base_url: null, payment_methods: [{ code: 'card', provider: 'demo', provider_state: 'test' }] });
  });

  it('an Odoo on the Phase 1 addon answers 501 not_implemented to every Phase 2 call (§14 D2)', async () => {
    fake.fake.env.phase2 = false;
    expect((await client().getConfig()).outcome).toMatchObject({ code: 501, error: 'not_implemented' });
  });

  it('list_events: pages with an opaque cursor, the type read as text', async () => {
    await seedCustomerAndProduct();
    await client().billing('create_invoice', createData());
    fake.fake.pending(REF);
    fake.fake.pay(REF);
    const p1 = await client().listEvents(null, 1);
    expect(p1.data).toMatchObject({ has_more: true, events: [{ type: 'payment.pending', ecms_invoice_ref: REF }] });
    const p2 = await client().listEvents(p1.data!.next_cursor, 100);
    expect(p2.data).toMatchObject({ has_more: false, events: [{ type: 'invoice.paid' }] });
    expect((await client().listEvents(p2.data!.next_cursor, 100)).data).toMatchObject({ events: [], next_cursor: p2.data!.next_cursor });
  });

  it('cancel_invoice: the two reply shapes', async () => {
    await seedCustomerAndProduct();
    await client().billing('create_invoice', createData());
    const r = await client().billing('cancel_invoice', { idempotency_key: 'ecms-test-cancel_invoice-r-1', ecms_invoice_ref: REF, reason: 'plan_change' });
    expect(r.data).toEqual({ state: 'cancel', method: 'cancelled', credit_note: null });
    const ref2 = '7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b12';
    await client().billing('create_invoice', createData(ref2));
    fake.fake.env.hashLocked = true;
    const c = await client().billing('cancel_invoice', { idempotency_key: 'ecms-test-cancel_invoice-r2-1', ecms_invoice_ref: ref2 });
    expect(c.data).toMatchObject({ state: 'posted', payment_state: 'reversed', method: 'credit_note', credit_note: { move_id: expect.any(Number) } });
  });
});

describe('the doorbell: HMAC over the raw bytes, ±300 s', () => {
  // docs/ODOO-ECMS-API.md §11 worked example
  const BODY = '{"event_id":"0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10","type":"invoice.paid","occurred_at":"2026-10-08T10:15:30Z","environment":"test","data":{"ecms_invoice_ref":"7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11"}}';
  const SIG = 'v1=44f68e73ccfeb8abc8068d26deff627fc8c23f5a0600f793d185adca634d1d18';
  const headers = (o: Partial<Record<'id' | 'ts' | 'sig', string>> = {}) => ({
    'x-ecms-event-id': o.id ?? '0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', 'x-ecms-timestamp': o.ts ?? '1791454530', 'x-ecms-signature': o.sig ?? SIG,
  });

  it('the worked example: our signer and the fake agree on it', () => {
    expect(Buffer.byteLength(BODY)).toBe(198);
    expect(odooCallbackSignature('test-callback-secret', '1791454530', BODY)).toBe(SIG);
    expect(signOdooCallback('test-callback-secret', '1791454530', BODY)).toBe(SIG);
  });

  it('accepts it within the window; refuses outside ±300 s, a wrong key, other bytes, missing headers', () => {
    const raw = Buffer.from(BODY);
    expect(verifyOdooCallback(headers(), raw, 'test-callback-secret', 1791454530)).toEqual({ ok: true, eventId: '0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', timestamp: 1791454530 });
    expect(verifyOdooCallback(headers(), raw, 'test-callback-secret', 1791454530 + 300).ok).toBe(true);
    expect(verifyOdooCallback(headers(), raw, 'test-callback-secret', 1791454530 - 300).ok).toBe(true);
    expect(verifyOdooCallback(headers(), raw, 'test-callback-secret', 1791454530 + 301)).toEqual({ ok: false, reason: 'skew' });
    expect(verifyOdooCallback(headers(), raw, 'test-callback-secret', 1791454530 - 301)).toEqual({ ok: false, reason: 'skew' });
    expect(verifyOdooCallback(headers(), raw, 'other-secret', 1791454530)).toEqual({ ok: false, reason: 'bad_signature' });
    // the secret is the TEXT: its hex-decoded bytes are another key
    expect(verifyOdooCallback(headers(), Buffer.from(BODY.replace('{"event_id"', '{ "event_id"')), 'test-callback-secret', 1791454530).ok).toBe(false);
    expect(verifyOdooCallback(headers({ sig: 'v1=00' }), raw, 'test-callback-secret', 1791454530)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyOdooCallback(headers({ sig: SIG.replace('v1=', 'v2=') }), raw, 'test-callback-secret', 1791454530)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verifyOdooCallback(headers({ ts: '17914545.30' }), raw, 'test-callback-secret', 1791454530)).toEqual({ ok: false, reason: 'bad_timestamp' });
    expect(verifyOdooCallback({ 'x-ecms-timestamp': '1791454530', 'x-ecms-signature': SIG }, raw, 'test-callback-secret', 1791454530)).toEqual({ ok: false, reason: 'missing_headers' });
    // the signature is over the timestamp too: a replayed body with a fresh timestamp needs a fresh signature
    expect(verifyOdooCallback(headers({ ts: '1791454531' }), raw, 'test-callback-secret', 1791454531).ok).toBe(false);
  });

  it('the body parses as OdooCallbackBody (any event type is a doorbell); a bad one does not', () => {
    expect(parseOdooCallbackBody(Buffer.from(BODY))).toMatchObject({ eventId: '0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', type: 'invoice.paid', environment: 'test', invoiceRef: REF });
    expect(parseOdooCallbackBody(Buffer.from(BODY.replace('invoice.paid', 'invoice.future_kind')))?.type).toBe('invoice.future_kind');
    expect(parseOdooCallbackBody(Buffer.from(BODY.replace(REF, REF.toUpperCase())))).toBeNull();
    expect(parseOdooCallbackBody(Buffer.from(BODY.replace('"test"', '"staging"')))).toBeNull();
    expect(parseOdooCallbackBody(Buffer.from('not json'))).toBeNull();
  });

  it('the callback-secret parser of cli/odoo-credentials.ts --callback-only', () => {
    const hex = 'a'.repeat(64);
    expect(parseOdooCallbackSecret(`Callback secret: ${hex}\n`)).toBe(hex);
    expect(parseOdooCallbackSecret(`\n  ${hex}  \n`)).toBe(hex);
    expect(parseOdooCallbackSecret('nothing here')).toBeNull();
  });
});

describe('period math (Cairo dates, the end inclusive)', () => {
  it('months clamp to the target month; a period ends the day before the next one starts', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsClamped('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonthsClamped('2026-03-31', -1)).toBe('2026-02-28');
    expect(saasPeriodEnd('2026-11-01', 'month')).toBe('2026-11-30');
    expect(saasPeriodEnd('2026-01-31', 'month')).toBe('2026-02-27');
    expect(saasPeriodEnd('2026-10-15', 'year')).toBe('2027-10-14');
    expect(saasPeriodEnd('2028-02-29', 'year')).toBe('2029-02-27');
  });

  it('what a checkout covers by state (§4.1) and the due dates', () => {
    const today = '2026-10-10';
    expect(checkoutPlan({ state: 'trialing', trialEndsAt: '2026-10-20', currentPeriodEnd: null }, today)).toEqual({ kind: 'initial', periodStart: '2026-10-20' }); // the trial covers [start, 2026-10-20) (R1-F6)
    expect(checkoutPlan({ state: 'trialing', trialEndsAt: '2026-10-10', currentPeriodEnd: null }, today)).toEqual({ kind: 'initial', periodStart: '2026-10-10' });
    expect(checkoutPlan({ state: 'trialing', trialEndsAt: '2026-10-01', currentPeriodEnd: null }, today)).toEqual({ kind: 'initial', periodStart: today });
    expect(checkoutPlan({ state: 'past_due', trialEndsAt: '2026-10-01', currentPeriodEnd: null }, today)).toEqual({ kind: 'initial', periodStart: today });
    expect(checkoutPlan({ state: 'past_due', trialEndsAt: null, currentPeriodEnd: '2026-10-05' }, today)).toEqual({ kind: 'renewal', periodStart: '2026-10-06' });
    expect(checkoutPlan({ state: 'active', trialEndsAt: null, currentPeriodEnd: '2026-10-31' }, today)).toEqual({ kind: 'renewal', periodStart: '2026-11-01' });
    expect(checkoutPlan({ state: 'read_only', trialEndsAt: null, currentPeriodEnd: null }, today)).toEqual({ kind: 'initial', periodStart: today });
    for (const state of ['locked', 'ended', 'cancelled'] as const) {
      expect(checkoutPlan({ state, trialEndsAt: null, currentPeriodEnd: '2026-08-31' }, today)).toEqual({ kind: 'reactivation', periodStart: today });
    }
    expect(dueDateFor('renewal', '2026-11-01', today)).toBe('2026-11-01');
    expect(dueDateFor('renewal', '2026-10-06', today)).toBe(today);
    expect(dueDateFor('initial', '2026-10-21', today)).toBe(today);
  });
});

describe('op keys (docs/ODOO-ECMS-API.md §15)', () => {
  const wire = { ecms_ref: 'ecms:dev-mo:test:42', name: 'مركز', name_en: null, phone_e164: '+201012345678', email: null, vat: null, national_id: null, address: null, lang: 'ar' as const };

  it('carry the environment, fit 128 characters and the shared pattern; same data → same key', () => {
    const ck = customerOpKey('test', 42, customerSyncHash(wire));
    expect(ck).toMatch(/^ecms-test-upsert_customer-42-[0-9a-f]{12}$/);
    expect(customerOpKey('production', 42, customerSyncHash(wire))).toMatch(/^ecms-production-upsert_customer-42-/);
    expect(customerSyncHash({ ...wire })).toBe(customerSyncHash(wire));
    expect(customerSyncHash({ ...wire, email: 'a@b.c' })).not.toBe(customerSyncHash(wire));
    const pk = productOpKey('test', 'ECMS-STD-M', { ar: 'أ', en: 'a' }, 'month');
    expect(pk).toBe(productOpKey('test', 'ECMS-STD-M', { en: 'a', ar: 'أ' }, 'month'));
    expect(pk).not.toBe(productOpKey('test', 'ECMS-STD-M', { ar: 'أ', en: 'b' }, 'month'));
    expect(createInvoiceOpKey('production', REF)).toBe(`ecms-production-create_invoice-${REF}-1`);
    const p1 = pullOpKey('test', REF);
    expect(p1).not.toBe(pullOpKey('test', REF));
    for (const k of [ck, pk, createInvoiceOpKey('production', REF), p1]) {
      expect(k.length).toBeLessThanOrEqual(128);
      expect(SAAS_BILLING_OP_KEY_RE.test(k)).toBe(true);
    }
    expect(() => saasBillingOpKey('test', 'create_invoice', 'x'.repeat(130), 1)).toThrow();
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"x":2,"y":1}]},"b":1}');
  });

  it('the retry backoff grows and is capped', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map(backoffSec)).toEqual([5, 15, 30, 60, 300, 900, 3600, 10_800, 10_800]);
  });
});

describe('the nightly reconciliation (pure parts)', () => {
  const inv = (o: Partial<OdooInvoice>): OdooInvoice => ({
    ecms_invoice_ref: REF, move_id: 1, name: 'ECMS/1', environment: 'test', state: 'posted', payment_state: 'not_paid', currency: 'EGP', amount_total: 1140,
    amount_untaxed: 1000, amount_tax: 140, amount_residual: 1140, overpaid_amount: 0, invoice_date: '2026-10-01', due_date: '2026-10-01', period_start: '2026-10-01',
    period_end: '2026-10-31', payments: [], pending_transactions: [], credit_notes: [], pdf_url: null, ...o,
  });
  const ecms = (state: 'open' | 'paid' | 'cancelled' | 'credited') => ({ state, expectedGross: 1140, environment: 'test' as const });

  it('only «Odoo paid, ECMS open» is fixed; everything else is a finding', () => {
    expect(compareInvoice(ecms('open'), inv({ payment_state: 'paid' }))).toEqual({ fix: true, findings: [] });
    expect(compareInvoice(ecms('open'), inv({ payment_state: 'in_payment' }))).toEqual({ fix: true, findings: [] });
    expect(compareInvoice(ecms('open'), inv({ payment_state: 'paid', amount_total: 1000 }))).toEqual({ fix: false, findings: ['amount_mismatch'] });
    expect(compareInvoice(ecms('paid'), inv({ payment_state: 'not_paid' }))).toEqual({ fix: false, findings: ['ecms_paid_odoo_unpaid'] });
    expect(compareInvoice(ecms('open'), inv({ state: 'cancel' }))).toEqual({ fix: false, findings: ['cancelled_in_odoo'] });
    expect(compareInvoice(ecms('open'), inv({ payment_state: 'reversed' }))).toEqual({ fix: false, findings: ['credited_in_odoo'] });
    expect(compareInvoice(ecms('paid'), inv({ payment_state: 'paid', overpaid_amount: 10 }))).toEqual({ fix: false, findings: ['overpaid'] });
    expect(compareInvoice(ecms('open'), inv({ environment: 'production' }))).toEqual({ fix: false, findings: ['environment_mismatch'] });
    expect(compareInvoice(ecms('open'), null)).toEqual({ fix: false, findings: ['missing_in_odoo'] });
    expect(compareInvoice(ecms('cancelled'), null)).toEqual({ fix: false, findings: [] });
    expect(compareInvoice(ecms('open'), inv({}))).toEqual({ fix: false, findings: [] });
  });

  it('runs once a Cairo day after 03:00', () => {
    // 2026-10-10 00:30 UTC = 03:30 Cairo (UTC+3 in October 2026)
    const at = new Date('2026-10-10T00:30:00Z');
    expect(cairoClock(at)).toEqual({ date: '2026-10-10', time: '03:30' });
    expect(reconcileDue(at, null)).toBe(true);
    expect(reconcileDue(at, new Date('2026-10-09T01:00:00Z'))).toBe(true);
    expect(reconcileDue(at, new Date('2026-10-10T00:05:00Z'))).toBe(false);
    expect(reconcileDue(new Date('2026-10-09T23:50:00Z'), null)).toBe(false); // 02:50 Cairo
  });
});

describe('«إغلاق محليًا»: what a get_invoice answer proves (closeMissingVerdict)', () => {
  const missing = { outcome: { kind: 'error' as const, code: 404, error: 'invoice_not_found', message: 'Invoice not found.', data: {} }, dryRun: false, environment: 'test' };

  it('only exactly 404 invoice_not_found, from the invoice\'s environment, not a dry run', () => {
    expect(closeMissingVerdict(missing, 'test')).toBe('missing');
    expect(closeMissingVerdict({ ...missing, dryRun: true }, 'test')).toBe('dry_run');
    expect(closeMissingVerdict({ ...missing, environment: 'production' }, 'test')).toBe('environment');
    expect(closeMissingVerdict({ ...missing, environment: null }, 'test')).toBe('environment');
    expect(closeMissingVerdict(missing, 'production')).toBe('environment');
    expect(closeMissingVerdict({ ...missing, outcome: { kind: 'ok', code: 200 } }, 'test')).toBe('in_odoo');
    for (const [code, error] of [[404, 'unknown_call_name'], [400, 'invoice_not_found'], [401, 'invalid_credentials'], [403, 'client_suspended'], [500, 'http_500']] as const) {
      expect(closeMissingVerdict({ ...missing, outcome: { ...missing.outcome, code, error } }, 'test'), `${code} ${error}`).toBe('odoo_error');
    }
  });

  it('over the fake: a deleted move is missing; a dry run, another environment and a live move are not', async () => {
    await seedCustomerAndProduct();
    expect((await client().billing('create_invoice', createData())).outcome).toEqual({ kind: 'ok', code: 200 });
    expect(closeMissingVerdict(await client().getInvoice(REF), 'test')).toBe('in_odoo');
    // the other environment answers 404 too — but for itself, never for the invoice's
    expect(closeMissingVerdict(await client({ environment: 'production' }).getInvoice(REF), 'test')).toBe('environment');
    fake.fake.env.sandbox = false;
    expect(closeMissingVerdict(await client().getInvoice(REF), 'test')).toBe('dry_run');
    fake.fake.env.sandbox = true;
    fake.fake.deleteInOdoo(REF);
    expect(closeMissingVerdict(await client().getInvoice(REF), 'test')).toBe('missing');
  });
});

describe('report helpers', () => {
  it('months and aging buckets', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(shiftMonth('2026-10', -11)).toBe('2025-11');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect([-3, 0, 1, 30, 31, 60, 61, 90, 91].map(agingBucket)).toEqual(['current', 'current', '1_30', '1_30', '31_60', '31_60', '61_90', '61_90', '90_plus']);
  });
});
