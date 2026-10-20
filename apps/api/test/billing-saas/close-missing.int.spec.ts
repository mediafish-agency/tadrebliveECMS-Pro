/**
 * «إغلاق محليًا» — POST API.platform.billing.invoiceAction(id, 'close-missing') (console-billing.service.ts closeMissing)
 * over HTTP against the FAKE Odoo, on the cart harness (production's case: aboelella's SUB-2026-000006 was issued in
 * invoice mode, the owner deleted the move in Odoo by hand, the switch to cart mode could not void it — its cancel_invoice
 * answered invoice_not_found —, so it stayed open in ECMS and blocked the center's cart order):
 *  - the fake answers 404 invoice_not_found → closed (cancelled, `missing_in_odoo`) through the void path (the sink's
 *    onInvoiceVoided, the billing event), every unfinished op withdrawn and never sent again, the `missing_in_odoo`
 *    alert resolved, platform_audit `billing.invoice_close_missing` + the timeline written, no write sent to Odoo — and
 *    the center's cart order for the same period is then created;
 *  - the fake has the invoice, does not answer, answers another error or a dry run, or the invoice is of another
 *    environment → 409 invoice_close_refused (`why`) and NOTHING changed (rows, ops, events, alerts, audit, sink);
 *  - a write of the invoice in flight → `busy`; the invoice moving while Odoo is asked → `changed`;
 *  - a non-live invoice (paid, cancelled, credited, failed) → `not_live`;
 *  - permissions (`saas-invoice:manage`), a required reason, an unknown invoice;
 *  - a double click: both answer 200, the invoice is closed once (one audit row, one event, one sink call).
 */
import { startCartHarness } from './orders/order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday, type PlatformSettingDto, type SaasAdminInvoiceActionResponse } from '@ecms/shared';
import { hashPassword } from '../../src/auth/password.js';
import { invoiceById } from '../../src/commerce/billing/apply.js';
import { BILLING_MESSAGES } from '../../src/commerce/billing/errors.js';
import { SaasInvoiceIssuerService } from '../../src/commerce/billing/issuer.js';
import { OdooService } from '../../src/commerce/odoo/odoo.service.js';
import { env } from '../../src/config/env.js';
import { runInPlatformTx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, subscriptionEvents } from '../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const REASON = 'حذف المالك الفاتورة من mediafish يدويًا';

type Refusal = { code: string; message: { ar: string; en: string }; details: { why: string } };

describe.skipIf(!h.up)('«إغلاق محليًا» (close-missing): an invoice Odoo no longer has, closed in ECMS only', () => {
  let admin: { id: number; token: string };
  let supportToken = '';
  let salesToken = '';

  const close = (id: number, o: { token?: string; reason?: string } = {}) =>
    h.call<SaasAdminInvoiceActionResponse & Partial<Refusal>>('POST', API.platform.billing.invoiceAction(id, 'close-missing'), {
      token: o.token ?? admin.token, body: { reason: o.reason ?? REASON },
    });
  /** the console's settings PUT (the billing.mode switch runs with it) */
  const switchMode = async (mode: 'invoice' | 'cart') => {
    const cur = (await h.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'), { token: admin.token })).body;
    return h.call<PlatformSettingDto<'billing'>>('PUT', API.platform.settings('billing'), { token: admin.token, body: { value: { ...cur.value, mode }, version: cur.version } });
  };
  /** nothing live left by an earlier case (a mode switch acts on every center of the environment) */
  const clean = async () => {
    await platformDb().execute(sql`update billing_orders set state = 'cancelled', cancel_reason = 'admin' where state in ('draft', 'awaiting_payment', 'pending')`);
    await platformDb().execute(sql`update billing_invoices set state = 'cancelled', cancel_reason = 'admin' where state in ('pending', 'open')`);
    await platformDb().execute(sql`update billing_ops set state = 'failed', last_error = 'test_clean' where state in ('pending', 'in_doubt', 'in_flight')`);
  };
  /** a trial center with an invoice-mode invoice open in Odoo (the owner's checkout) */
  const openInvoice = async () => {
    await t.mode('invoice');
    const c = await t.center();
    const co = await t.billing.checkout(c.tenantId, 1, 'month');
    expect(co.invoice.state).toBe('open');
    const inv = (await invoiceById(platformDb(), (await platformDb().execute(sql`select id from billing_invoices where ref = ${co.invoice.ref}::uuid`)).rows.map((r) => Number((r as { id: number }).id))[0]!))!;
    return { ...c, inv, id: inv.id, ref: inv.ref, number: inv.number };
  };
  /** everything the action may touch, for "nothing changed" */
  const world = async (id: number) => {
    const inv = await invoiceById(platformDb(), id);
    const q = async (s: ReturnType<typeof sql>) => (await platformDb().execute(s)).rows;
    return {
      invoice: inv,
      ops: await q(sql`select id, kind, state, attempts, last_error, result, updated_at from billing_ops where invoice_id = ${id} order by id`),
      events: await q(sql`select id, type, outcome from billing_events where invoice_ref = ${inv!.ref} order by id`),
      alerts: await q(sql`select id, kind, subject, acked_at from ops_alerts where subject like ${`%${inv!.number}%`} order by id`),
      audit: await q(sql`select id from platform_audit where details->>'invoiceId' = ${String(id)} order by id`),
      timeline: await q(sql`select id from subscription_events where subscription_id = ${inv!.subscriptionId} order by id`),
      voided: h.sink.voided.filter((v) => v.invoiceId === id).length,
      orders: await q(sql`select id from billing_orders where subscription_id = ${inv!.subscriptionId} order by id`),
    };
  };
  const writesTo = (ref: string) => h.odoo.fake.calls.filter((c) => c.callname !== 'get_invoice' && c.callname !== 'get_invoices' && c.data && (c.data as Record<string, unknown>)['ecms_invoice_ref'] === ref);
  const getsOf = (ref: string) => h.odoo.fake.callsOf('get_invoice').filter((c) => (c.data as Record<string, unknown>)['ecms_invoice_ref'] === ref).length;

  beforeAll(async () => {
    await t.boot();
    admin = await h.adminToken();
    const mk = async (role: 'support' | 'sales') => {
      const [a] = await platformDb().insert(platformAdmins).values({
        email: `cl-${role}-${Date.now().toString(36)}@test.local`, name: `CL ${role}`, role, passwordHash: await hashPassword('Platform-pw-123'),
      }).returning();
      return h.tokens.signAccess(a!.id, 0, 'platform');
    };
    supportToken = await mk('support');
    salesToken = await mk('sales');
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    await clean();
  });

  it('production\'s case: deleted in Odoo, the mode switch could not void it → closed locally; ops withdrawn, alert resolved, audited; the cart order then goes through', async () => {
    const a = await openInvoice();
    h.odoo.fake.deleteInOdoo(a.ref);
    // the owner switches to cart: the switch's cancel_invoice answers invoice_not_found, its pull raises the alert
    expect((await switchMode('cart')).status).toBe(200);
    await t.settle();
    expect(await invoiceById(platformDb(), a.id)).toMatchObject({ state: 'open', cancelReason: null });
    const cancelOp = (await platformDb().execute(sql`select id, state, last_error from billing_ops where invoice_id = ${a.id} and kind = 'cancel_invoice'`)).rows[0] as { id: number; state: string; last_error: string };
    expect(cancelOp).toMatchObject({ state: 'failed', last_error: 'invoice_not_found' });
    expect(await t.alerts('billing_reconcile')).toEqual(expect.arrayContaining([expect.objectContaining({ subject: `missing_in_odoo:${a.number}`, severity: 'critical' })]));
    // the center's November cart order is blocked by it (order-payment.service.ts: exists → invoice_open)
    await expect(t.pay.create(a.tenantId, 1, 'month')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'checkout_blocked', details: { blockedBy: 'invoice_open' } }) });
    // the console's «إلغاء الفاتورة» goes through Odoo and fails the same way: still open
    const cancel = await h.call<SaasAdminInvoiceActionResponse>('POST', API.platform.billing.invoiceAction(a.id, 'cancel'), { token: admin.token, body: { reason: 'محاولة الإلغاء' } });
    expect(cancel.status).toBe(200);
    expect(cancel.body.invoice.state).toBe('open');
    // a pull is pending again (as the worker's tick would leave it)
    await runInPlatformTx((tx) => tx.execute(sql`insert into billing_ops (kind, environment, subject_ref, op_key, tenant_id, invoice_id, params, state)
      values ('pull_invoice', 'test', ${a.ref}, ${`ecms-test-pull_invoice-${a.ref}-t1`}, ${a.tenantId}, ${a.id}, ${JSON.stringify({ ecms_invoice_ref: a.ref })}::jsonb, 'pending')
      on conflict do nothing`), platformDb());
    const unfinished = (await platformDb().execute(sql`select id, kind, state from billing_ops where invoice_id = ${a.id} and state in ('pending', 'in_doubt', 'failed', 'dead') order by id`)).rows as { id: number; kind: string; state: string }[];
    expect(unfinished.length).toBeGreaterThanOrEqual(2);
    const callsBefore = h.odoo.fake.calls.length;
    const getsBefore = getsOf(a.ref);
    const voidedBefore = h.sink.voided.length;

    const r = await close(a.id);
    expect(r.status).toBe(200);
    expect(r.body.queued).toBe(false);
    expect(r.body.invoice).toMatchObject({ id: a.id, state: 'cancelled', cancelReason: 'missing_in_odoo' });
    // one get_invoice, nothing else sent to Odoo
    expect(getsOf(a.ref)).toBe(getsBefore + 1);
    expect(h.odoo.fake.calls.slice(callsBefore).map((c) => c.callname)).toEqual(['get_invoice']);
    // the void path: the state, the sink, the billing event
    expect(await invoiceById(platformDb(), a.id)).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo', pendingReference: null });
    expect(h.sink.voided.slice(voidedBefore)).toEqual([expect.objectContaining({ invoiceId: a.id, ref: a.ref, reason: 'missing_in_odoo', kind: 'initial' })]);
    const ev = (await platformDb().execute(sql`select source, type, outcome from billing_events where invoice_ref = ${a.ref} and type = 'close_missing'`)).rows;
    expect(ev).toEqual([{ source: 'admin', type: 'close_missing', outcome: 'voided:missing_in_odoo' }]);
    // every unfinished op withdrawn (its old state and error kept)
    const ops = (await platformDb().execute(sql`select id, kind, state, last_error, result from billing_ops where invoice_id = ${a.id} order by id`)).rows as {
      id: number; kind: string; state: string; last_error: string | null; result: Record<string, unknown> | null;
    }[];
    expect(ops.filter((o) => ['pending', 'in_doubt', 'in_flight', 'dead'].includes(o.state))).toEqual([]);
    for (const u of unfinished) {
      const o = ops.find((x) => Number(x.id) === Number(u.id))!;
      expect(o, `${u.kind} ${u.id}`).toMatchObject({ state: 'failed', last_error: 'missing_in_odoo', result: expect.objectContaining({ withdrawn: 'missing_in_odoo', state: u.state }) });
    }
    expect(ops.find((o) => Number(o.id) === Number(cancelOp.id))!.result).toMatchObject({ error: 'invoice_not_found' });
    // the alert resolved by the admin
    const alert = (await platformDb().execute(sql`select acked_at, acked_by from ops_alerts where kind = 'billing_reconcile' and subject = ${`missing_in_odoo:${a.number}`}`)).rows as { acked_at: Date | null; acked_by: number | null }[];
    expect(alert.length).toBeGreaterThanOrEqual(1);
    expect(alert.every((x) => x.acked_at !== null)).toBe(true);
    expect(alert.at(-1)!.acked_by).toBe(admin.id);
    // platform_audit + the subscription's timeline
    const audit = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'billing.invoice_close_missing'));
    expect(audit).toEqual([expect.objectContaining({
      tenantId: a.tenantId, adminId: admin.id,
      details: expect.objectContaining({
        invoiceId: a.id, number: a.number, reason: REASON, from: 'open', odoo: { code: 404, error: 'invoice_not_found' },
        withdrawnOps: unfinished.map((u) => ({ id: Number(u.id), kind: u.kind })), resolvedAlerts: [expect.any(Number)],
      }),
    })]);
    const tl = await platformDb().select().from(subscriptionEvents).where(and(eq(subscriptionEvents.subscriptionId, a.subscriptionId), eq(subscriptionEvents.kind, 'admin_override')));
    expect(tl.filter((e) => (e.details as { action?: string }).action === 'invoice.close_missing')).toEqual([expect.objectContaining({ reason: REASON, actor: `admin:${admin.id}` })]);
    // nothing of it is ever sent again
    await t.settle();
    const sentAfter = h.odoo.fake.calls.slice(callsBefore + 1).filter((c) => (c.data as Record<string, unknown>)['ecms_invoice_ref'] === a.ref);
    expect(sentAfter).toEqual([]);
    // the center's cart order for the same period now goes through
    const view = await t.pay.create(a.tenantId, 1, 'month');
    const order = await t.order(view.order.ref);
    expect(order).toMatchObject({ subscriptionId: a.subscriptionId, periodStart: a.inv.periodStart, state: 'awaiting_payment' });
  });

  it('Odoo has the invoice → refused (in_odoo), nothing changed', async () => {
    const a = await openInvoice();
    const before = await world(a.id);
    const r = await close(a.id);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'invoice_close_refused', details: { why: 'in_odoo' } });
    expect(r.body.message).toEqual(BILLING_MESSAGES.invoice_close_refused.message);
    expect(await world(a.id)).toEqual(before);
    expect(h.odoo.fake.invoices.get(a.ref)?.state).toBe('posted');
    expect(writesTo(a.ref).map((c) => c.callname)).toEqual(['create_invoice']); // the checkout's, nothing since
  });

  it('Odoo unreachable, another error, a dry run, another environment → refused, nothing changed; then the same invoice closes', async () => {
    const a = await openInvoice();
    h.odoo.fake.deleteInOdoo(a.ref);
    const before = await world(a.id);
    const writes = writesTo(a.ref).length;
    const refused = async (why: string) => {
      const r = await close(a.id);
      expect(r.status, why).toBe(409);
      expect(r.body, why).toMatchObject({ code: 'invoice_close_refused', details: { why } });
      expect(await world(a.id), why).toEqual(before);
    };
    // unreachable: HTTP 500, the socket closed, a JSON-RPC error, an envelope Odoo would never send
    for (const kind of ['http500', 'timeout', 'rpc_error', 'envelope'] as const) {
      h.odoo.fake.faults = [{ callname: 'get_invoice', kind, delayMs: 50 }];
      await refused('unreachable');
    }
    h.odoo.fake.faults = [];
    // another error: a suspended client (403), wrong credentials (401)
    h.odoo.fake.env.suspended = true;
    await refused('odoo_error');
    h.odoo.fake.env.suspended = false;
    h.odoo.fake.env.secret = 'another-secret-entirely';
    await refused('odoo_error');
    h.odoo.fake.env.secret = null;
    // a dry run (no sandbox company) answers 404 for everything: proves nothing
    h.odoo.fake.env.sandbox = false;
    await refused('dry_run');
    h.odoo.fake.env.sandbox = true;
    // the deployment talks to another environment now: Odoo is not even asked
    const gets = getsOf(a.ref);
    (env() as { ODOO_ENV: string }).ODOO_ENV = 'production';
    try {
      await refused('environment');
    } finally {
      (env() as { ODOO_ENV: string }).ODOO_ENV = 'test';
    }
    expect(getsOf(a.ref)).toBe(gets);
    expect(writesTo(a.ref)).toHaveLength(writes); // nothing but reads was ever sent for it
    // and the same invoice closes once Odoo answers 404 invoice_not_found
    const ok = await close(a.id);
    expect(ok.status).toBe(200);
    expect(ok.body.invoice).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo' });
  });

  it('a write of the invoice in flight → busy; the invoice moving while Odoo is asked → changed; nothing changed', async () => {
    const a = await openInvoice();
    h.odoo.fake.deleteInOdoo(a.ref);
    // a cancel_invoice being sent right now (claimed by a worker)
    await platformDb().execute(sql`insert into billing_ops (kind, environment, subject_ref, op_key, tenant_id, invoice_id, params, state, attempts, lease_until, lock_token)
      values ('cancel_invoice', 'test', ${a.ref}, ${`ecms-test-cancel_invoice-${a.ref}-busy`}, ${a.tenantId}, ${a.id}, '{}'::jsonb, 'in_flight', 1, now() + interval '3 minutes', gen_random_uuid())`);
    let before = await world(a.id);
    const busy = await close(a.id);
    expect(busy.status).toBe(409);
    expect(busy.body).toMatchObject({ code: 'invoice_close_refused', details: { why: 'busy' } });
    expect(await world(a.id)).toEqual(before);
    await platformDb().execute(sql`update billing_ops set state = 'failed', last_error = 'invoice_not_found', lease_until = null, lock_token = null where op_key = ${`ecms-test-cancel_invoice-${a.ref}-busy`}`);
    // something moves the invoice while get_invoice is on its way
    const odoo = h.app.get(OdooService);
    const slot = odoo.billingSlot.bind(odoo);
    odoo.billingSlot = (async (fn: () => Promise<unknown>) => {
      await platformDb().execute(sql`update billing_invoices set offered_at = now(), updated_at = now() where id = ${a.id}`);
      return slot(fn);
    }) as typeof odoo.billingSlot;
    try {
      const r = await close(a.id);
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ code: 'invoice_close_refused', details: { why: 'changed' } });
    } finally {
      odoo.billingSlot = slot;
    }
    before = await world(a.id);
    expect(before.invoice).toMatchObject({ state: 'open' });
    expect(before.audit).toEqual([]);
    // a pending invoice whose create_invoice is in doubt (sent, no answer) and that Odoo never got: closed, never resent
    const p = await t.center();
    const prices = await h.prices();
    const today = cairoToday();
    const pi = await runInPlatformTx((tx) => h.app.get(SaasInvoiceIssuerService).issue({
      subscriptionId: p.subscriptionId, kind: 'initial', priceId: prices.month, periodStart: addDays(today, 5), periodEnd: addDays(today, 34),
      invoiceDate: today, dueDate: today, actor: 'admin:1',
    }, tx), platformDb());
    if (!pi.ok) throw new Error(pi.reason);
    await platformDb().execute(sql`update billing_ops set state = 'in_doubt', attempts = 1, last_error = 'transport:timeout' where invoice_id = ${pi.invoiceId} and kind = 'create_invoice'`);
    const rp = await close(pi.invoiceId);
    expect(rp.status).toBe(200);
    expect(rp.body.invoice).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo' });
    const audit = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'billing.invoice_close_missing'));
    expect(audit.find((x) => (x.details as { invoiceId?: number }).invoiceId === pi.invoiceId)?.details).toMatchObject({ from: 'pending', resolvedAlerts: [] });
    await t.settle();
    expect(h.odoo.fake.callsOf('create_invoice').filter((c) => (c.data as Record<string, unknown>)['ecms_invoice_ref'] === pi.ref)).toEqual([]);
    expect((await platformDb().execute(sql`select state, last_error from billing_ops where invoice_id = ${pi.invoiceId} and kind = 'create_invoice'`)).rows)
      .toEqual([{ state: 'failed', last_error: 'missing_in_odoo' }]);
  });

  it('a non-live invoice (paid, cancelled, credited, failed) → refused (not_live), Odoo not asked', async () => {
    const a = await openInvoice();
    h.odoo.fake.pay(a.ref, { method: 'card' });
    await t.settle();
    await h.call('POST', API.platform.billing.invoiceAction(a.id, 'resync'), { token: admin.token, body: { reason: 'تحديث' } });
    expect(await invoiceById(platformDb(), a.id)).toMatchObject({ state: 'paid' });
    for (const state of ['paid', 'cancelled', 'credited', 'failed'] as const) {
      await platformDb().execute(sql`update billing_invoices set state = ${state}, cancel_reason = ${state === 'cancelled' || state === 'credited' ? 'admin' : null} where id = ${a.id}`);
      const before = await world(a.id);
      const gets = getsOf(a.ref);
      const r = await close(a.id);
      expect(r.status, state).toBe(409);
      expect(r.body, state).toMatchObject({ code: 'invoice_close_refused', details: { why: 'not_live', state } });
      expect(await world(a.id), state).toEqual(before);
      expect(getsOf(a.ref), state).toBe(gets);
    }
  });

  it('permissions: saas-invoice:manage only; a reason is required; an unknown invoice is 404', async () => {
    const a = await openInvoice();
    h.odoo.fake.deleteInOdoo(a.ref);
    const before = await world(a.id);
    expect((await close(a.id, { token: supportToken })).status).toBe(403); // support reads invoices, never acts
    expect((await close(a.id, { token: salesToken })).status).toBe(403);
    expect((await h.call('POST', API.platform.billing.invoiceAction(a.id, 'close-missing'), { body: { reason: REASON } })).status).toBe(401);
    const noReason = await close(a.id, { reason: '   ' });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe('billing_reason_required');
    expect((await close(999_999)).status).toBe(404);
    expect((await h.call('POST', '/api/platform/billing/invoices/abc/close-missing', { token: admin.token, body: { reason: REASON } })).status).toBe(404);
    expect(await world(a.id)).toEqual(before);
    // a center host never reaches the console route
    expect((await h.call('POST', API.platform.billing.invoiceAction(a.id, 'close-missing'), { host: `${a.slug}.ecms.localhost`, token: admin.token, body: { reason: REASON } })).status)
      .not.toBe(200);
  });

  it('a double click: both answer 200, the invoice is closed once', async () => {
    const a = await openInvoice();
    h.odoo.fake.deleteInOdoo(a.ref);
    const voided = h.sink.voided.length;
    const [r1, r2] = await Promise.all([close(a.id), close(a.id)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    for (const r of [r1, r2]) expect(r.body.invoice).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo' });
    const once = async () => {
      const audit = (await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'billing.invoice_close_missing')))
        .filter((x) => (x.details as { invoiceId?: number }).invoiceId === a.id);
      const events = (await platformDb().execute(sql`select id from billing_events where invoice_ref = ${a.ref} and type = 'close_missing'`)).rows;
      const tl = (await platformDb().select().from(subscriptionEvents).where(eq(subscriptionEvents.subscriptionId, a.subscriptionId)))
        .filter((e) => (e.details as { action?: string }).action === 'invoice.close_missing');
      return { audit: audit.length, events: events.length, timeline: tl.length, voided: h.sink.voided.length - voided };
    };
    expect(await once()).toEqual({ audit: 1, events: 1, timeline: 1, voided: 1 });
    // a later repeat: the detail, nothing written, Odoo not asked
    const gets = getsOf(a.ref);
    const r3 = await close(a.id);
    expect(r3.status).toBe(200);
    expect(r3.body.invoice).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo' });
    expect(await once()).toEqual({ audit: 1, events: 1, timeline: 1, voided: 1 });
    expect(getsOf(a.ref)).toBe(gets);
  });
});
