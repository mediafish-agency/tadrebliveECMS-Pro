/**
 * R1 — a callback storm and Odoo outages:
 *  - a storm of concurrent doorbells over many paid invoices — duplicates of every real event, fresh event ids for the
 *    same invoices, forged signatures, stale timestamps, the other environment, garbage bodies — while two workers drain:
 *    every payment applied once, never two pending pulls of one invoice, one billing_events row per real event, no 5xx,
 *    the forged ones refused (401) and reported (critical from the 5th in an hour);
 *  - Odoo down in the middle of a checkout (the customer synced, then nothing): 503 billing_unavailable, the invoice
 *    queued, completed later under the same keys; one invoice in Odoo;
 *  - Odoo down (or answering errors) during the nightly reconciliation: the run is `failed`, never counted clean,
 *    nothing changed; the next run applies the payment once;
 *  - the kill switch: nothing new reaches Odoo, payments already made are still applied;
 *  - R1-F4 (fixed): a pause whose cause the ping does not see (Odoo's total ≠ the price on another center's invoice)
 *    stopped every pull while RESTRICT_OK still passed — now the reads go on in a write pause, billingReady() is false
 *    while the pause is fresh, and the pausing op ends dead after maxAttempts probe cycles.
 */
import { CALLBACK_SECRET, startBillingHarness } from '../harness.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import { invoiceById, invoiceByRef } from '../../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { BillingPoller } from '../../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import { OdooService, setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { env } from '../../../src/config/env.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { opsAlerts, saasBillingEvents, saasBillingOps } from '../../../src/db/platform.schema.js';
import { odooCallbackBody, signOdooCallback } from '../../fakes/fake-odoo-server.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};

/** ECMS → Odoo: up, down (refused), or failing after `failAfter` more calls */
let failAfter: number | null = null;
const flakyFetch: typeof fetch = async (input, init) => {
  if (failAfter !== null) {
    if (failAfter <= 0) throw new TypeError('fetch failed: connect ECONNREFUSED');
    failAfter--;
  }
  return fetch(input, init);
};

describe.skipIf(!h.up)('R1 faults: a callback storm and Odoo outages', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;

  const settleOps = async () => {
    for (let i = 0; i < 10; i++) {
      await h.odoo.fake.settle();
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
      const left = await platformDb().execute(sql`select 1 from billing_ops where state in ('pending', 'in_doubt', 'in_flight') limit 1`);
      if (!left.rows.length) return;
    }
  };
  const openInvoice = async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    const r = await billing.checkout(c.tenantId, 1, 'month');
    return { ...c, ref: r.invoice.ref, id: (await invoiceByRef(platformDb(), r.invoice.ref))!.id };
  };
  const post = (body: string, eventId: string, ts: string, secret = CALLBACK_SECRET) =>
    h.call('POST', '/api/public/billing/odoo-events', { raw: body, headers: { 'x-ecms-event-id': eventId, 'x-ecms-timestamp': ts, 'x-ecms-signature': signOdooCallback(secret, ts, body) } });
  const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    h.app.get(SubscriptionReminders, { strict: false }).run = async () => ({ checked: 0, sent: 0, failed: 0 });
    await h.prices();
    await h.enableBilling();
    setOdooClientOptionsForTests({ url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000, fetch: flakyFetch });
  }, 60_000);

  afterAll(async () => {
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    failAfter = null;
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await putSetting('enforcement', 'on', platformDb());
    await h.app.get(OdooService).ping();
  });

  it('a callback storm while two workers drain: every payment applied once, one pending pull per invoice, forged ones refused', async () => {
    const cs: Awaited<ReturnType<typeof openInvoice>>[] = [];
    for (let i = 0; i < 12; i++) cs.push(await openInvoice());
    h.odoo.fake.callbackSettings.hold = true; // the real deliveries are part of the storm
    for (const c of cs) {
      h.odoo.fake.pending(c.ref);
      h.odoo.fake.pay(c.ref, { method: 'pay_at_fawry' });
    }
    const real = h.odoo.fake.events.filter((e) => cs.some((c) => c.ref === e.ecms_invoice_ref));
    const ts = () => String(Math.floor(Date.now() / 1000));
    const requests: Promise<{ status: number; kind: string }>[] = [];
    const send = (kind: string, p: Promise<{ status: number }>) => requests.push(p.then((r) => ({ status: r.status, kind })));
    for (const e of real) {
      const body = odooCallbackBody({ event_id: e.event_id, type: e.type, occurred_at: e.occurred_at, environment: 'test', ecms_invoice_ref: e.ecms_invoice_ref });
      for (let k = 0; k < 4; k++) send('duplicate', post(body, e.event_id, ts()));
      const fresh = randomUUID();
      send('fresh', post(odooCallbackBody({ event_id: fresh, type: 'invoice.paid', occurred_at: iso(), environment: 'test', ecms_invoice_ref: e.ecms_invoice_ref }), fresh, ts()));
      const forged = randomUUID();
      send('forged', post(odooCallbackBody({ event_id: forged, type: 'invoice.paid', occurred_at: iso(), environment: 'test', ecms_invoice_ref: e.ecms_invoice_ref }), forged, ts(), 'not-the-secret-0123456789'));
      send('stale', post(body, e.event_id, String(Math.floor(Date.now() / 1000) - 3600)));
      const other = randomUUID();
      send('other_env', post(odooCallbackBody({ event_id: other, type: 'invoice.paid', occurred_at: iso(), environment: 'production', ecms_invoice_ref: e.ecms_invoice_ref }), other, ts()));
      send('garbage', post('{"event_id":"x","type":1}', 'x', ts()));
    }
    const other = new BillingWorker(h.app.get(OdooService), h.app.get(SinkResolver));
    other.autoWake = false;
    const drains: Promise<unknown>[] = [];
    let maxPending = 0;
    const watch = (async () => {
      for (let i = 0; i < 30; i++) {
        const r = await platformDb().execute(sql`select subject_ref, count(*)::int as n from billing_ops where kind = 'pull_invoice' and state = 'pending' group by 1 order by 2 desc limit 1`);
        maxPending = Math.max(maxPending, (r.rows[0] as { n?: number } | undefined)?.n ?? 0);
        drains.push(worker.drain(), other.drain());
        await new Promise((res) => setTimeout(res, 20));
      }
    })();
    const res = await Promise.all(requests);
    await watch;
    await Promise.all(drains);
    for (let i = 0; i < 6; i++) {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await Promise.all([worker.drain(), other.drain()]);
    }
    const by = (k: string) => res.filter((r) => r.kind === k).map((r) => r.status);
    expect(new Set(by('duplicate'))).toEqual(new Set([204]));
    expect(new Set(by('fresh'))).toEqual(new Set([204]));
    expect(new Set(by('other_env'))).toEqual(new Set([204]));
    expect(new Set(by('forged'))).toEqual(new Set([401]));
    expect(new Set(by('stale'))).toEqual(new Set([401]));
    expect(new Set(by('garbage'))).toEqual(new Set([400])); // signed, but not an OdooCallbackBody
    expect(res.some((r) => r.status >= 500)).toBe(false);
    expect(maxPending).toBeLessThanOrEqual(1);
    for (const c of cs) {
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
      const sub = await h.subscriptionOf(c.subscriptionId);
      expect(sub.state).toBe('active');
    }
    // one row per real event id (the 4 duplicates and the stale one deduped / refused)
    for (const e of real) expect(await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.eventId, e.event_id))).toHaveLength(1);
    const [forged] = await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'billing_callback_forged'), eq(opsAlerts.subject, 'invalid_signature')));
    expect(forged?.severity).toBe('critical');
    // Odoo's own (late) deliveries change nothing
    h.odoo.fake.callbackSettings.hold = false;
    await h.odoo.fake.flushCallbacks();
    await settleOps();
    expect(h.sink.paid).toHaveLength(cs.length);
  }, 120_000);

  it('Odoo down in the middle of a checkout: 503, the invoice queued, completed later under the same keys — one invoice', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    failAfter = 1; // upsert_customer goes through, then Odoo is unreachable
    await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    const [inv] = (await platformDb().execute(sql`select id, ref::text as ref, state from billing_invoices where tenant_id = ${c.tenantId}`)).rows as { id: number; ref: string; state: string }[];
    expect(inv!.state).toBe('pending');
    expect(h.odoo.fake.invoices.get(inv!.ref)).toBeUndefined();
    const ops = await platformDb().select().from(saasBillingOps).where(eq(saasBillingOps.tenantId, c.tenantId));
    expect(ops.find((o) => o.kind === 'upsert_customer')?.state).toBe('done');
    // a second checkout while Odoo is still down: the same invoice, still nothing sent twice
    await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    expect((await platformDb().execute(sql`select count(*)::int as n from billing_invoices where tenant_id = ${c.tenantId}`)).rows[0]).toEqual({ n: 1 });
    failAfter = null;
    await settleOps();
    const after = (await invoiceById(platformDb(), Number(inv!.id)))!;
    expect(after.state).toBe('open');
    expect([...h.odoo.fake.invoices.values()].filter((x) => x.ecms_invoice_ref === inv!.ref)).toHaveLength(1);
    const keys = new Set(h.odoo.fake.callsOf('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === inv!.ref).map((x) => x.data['idempotency_key']));
    expect(keys).toEqual(new Set([`ecms-test-create_invoice-${inv!.ref}-1`]));
    expect((await billing.checkout(c.tenantId, 1, 'month')).invoice.ref).toBe(inv!.ref);
  }, 60_000);

  it('Odoo down / failing during the nightly reconciliation: the run fails, is never counted clean, changes nothing; the next one applies once', async () => {
    const c = await openInvoice();
    h.odoo.fake.callbackSettings.hold = true; // the doorbell is lost
    h.odoo.fake.pay(c.ref);
    const rec = h.app.get(BillingReconciler);
    const lastRun = async () => ((await platformDb().execute(sql`select outcome from billing_events where type = 'reconcile.run' order by id desc limit 1`)).rows[0] as { outcome: string }).outcome;
    failAfter = 0;
    const down = await rec.run();
    expect(down).toMatchObject({ ok: false, fixed: 0, error: 'transport:network' });
    expect(await lastRun()).toMatch(/^failed:transport:network/);
    failAfter = null;
    h.odoo.fake.faults.push({ callname: 'get_invoices', kind: 'http500' });
    const err = await rec.run();
    expect(err).toMatchObject({ ok: false, fixed: 0 });
    h.odoo.fake.faults.push({ callname: 'get_invoices', kind: 'rpc_error' });
    expect((await rec.run()).ok).toBe(false);
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
    const cur = (await platformDb().execute(sql`select last_reconcile_ok from billing_cursor where id = 1`)).rows[0] as { last_reconcile_ok: boolean };
    expect(cur.last_reconcile_ok).toBe(false);
    const ok = await rec.run();
    expect(ok.ok).toBe(true);
    expect(ok.fixed).toBeGreaterThanOrEqual(1);
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'paid', reconcileStatus: 'fixed' });
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    h.odoo.fake.callbackSettings.hold = false;
    await h.odoo.fake.flushCallbacks();
    await settleOps();
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
  }, 60_000);

  it('the kill switch: nothing new reaches Odoo, a payment already made is still applied; off again → sent once', async () => {
    const paid = await openInvoice();
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    const { month } = await h.prices();
    const { SaasInvoiceIssuerService } = await import('../../../src/commerce/billing/issuer.js');
    const { runInPlatformTx } = await import('../../../src/core/tenancy/tenant-context.js');
    const sub = await h.subscriptionOf(c.subscriptionId);
    const r = await runInPlatformTx((tx) => h.app.get(SaasInvoiceIssuerService).issue({
      subscriptionId: sub.id, kind: 'initial', priceId: month, periodStart: addDays(cairoToday(), 5), periodEnd: addDays(cairoToday(), 34),
      invoiceDate: cairoToday(), dueDate: cairoToday(), actor: 'owner:1',
    }, tx), platformDb());
    if (!r.ok) throw new Error(r.reason);
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = true;
    h.odoo.fake.pay(paid.ref);
    await settleOps();
    expect((await invoiceById(platformDb(), paid.id))!.state).toBe('paid');
    expect((await invoiceById(platformDb(), r.invoiceId))!.state).toBe('pending');
    expect(h.odoo.fake.callsOf('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === r.ref)).toHaveLength(0);
    await expect(billing.checkout(c.tenantId, 1, 'year')).rejects.toMatchObject({ response: { details: { blockedBy: 'kill_switch' } } });
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
    await settleOps();
    expect((await invoiceById(platformDb(), r.invoiceId))!.state).toBe('open');
    expect(h.odoo.fake.callsOf('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === r.ref)).toHaveLength(1);
  }, 60_000);

  /**
   * R1-F4 (FIXED): BillingWorker's pause lived in memory only and was not part of RESTRICT_OK; a pause whose cause the
   * ping does not see (create_invoice answering environment_not_configured because Odoo's total ≠ price_gross — a
   * rounding / price mistake on ONE center's invoice — or customer_ref_conflict) stopped every pull for 5 minutes at a
   * time, forever (never counted as an attempt), while billingReady() — the ping, still healthy — kept RESTRICT_OK true: a
   * center whose bank transfer was booked meanwhile was restricted although it paid. Now: such a WRITE pause lets the
   * reads go on (pulls, the poll, the reconciliation), billingReady() is false while the pause's alert is fresh (any
   * process sees it), and the pausing op counts an attempt per probe cycle → `dead` after maxAttempts cycles.
   */
  it('R1-F4: a center that paid is never restricted while billing is paused; reads go on in a write pause; the pausing op ends dead', async () => {
    const a = await openInvoice();
    const today = cairoToday();
    const lc = h.app.get(LifecycleService, { strict: false });
    // A: a lapsed trial whose grace ends today; the open invoice was offered 4 days ago; no click, no reference
    await platformDb().execute(sql`update subscriptions set state = 'past_due', trial_ends_at = ${addDays(today, -3)}::date, grace_ends_at = ${today}::date
      where id = ${a.subscriptionId}`);
    await platformDb().execute(sql`update billing_invoices set offered_at = now() - interval '4 days', pay_clicked_at = null where id = ${a.id}`);
    // C: the same, unpaid
    const c = await openInvoice();
    await platformDb().execute(sql`update subscriptions set state = 'past_due', trial_ends_at = ${addDays(today, -3)}::date, grace_ends_at = ${today}::date
      where id = ${c.subscriptionId}`);
    await platformDb().execute(sql`update billing_invoices set offered_at = now() - interval '4 days', pay_clicked_at = null where id = ${c.id}`);
    // B's checkout meets a price Odoo computes differently: environment_not_configured → the WRITES are paused
    const b = await h.center({ trialEndsAt: addDays(today, 4) });
    await billing.saveDetails(b.tenantId, 1, details);
    h.odoo.fake.env.amountDrift = 0.01;
    await expect(billing.checkout(b.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    expect(worker.paused).toMatchObject({ reason: 'environment_not_configured', writesOnly: true });
    // A pays by bank transfer: Odoo books it and rings the doorbell; the pull is a read — it runs during the write pause
    h.odoo.fake.pay(a.ref, { method: 'bank' });
    await h.odoo.fake.settle();
    await worker.drain();
    expect((await invoiceById(platformDb(), a.id))!.state).toBe('paid');
    expect((await h.subscriptionOf(a.subscriptionId)).state).toBe('active');
    // the ping is healthy, yet billing is not ready while the pause's alert is fresh: no restriction anywhere meanwhile
    expect(await h.app.get(OdooService).pingReady()).toBe(true);
    expect(await h.app.get(OdooService).billingReady()).toBe(false);
    await lc.tick(new Date());
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('past_due');
    // the poll and the reconciliation read during a write pause
    expect((await h.app.get(BillingPoller).pollEvents()).skipped).toBeNull();
    expect((await h.app.get(BillingReconciler).run()).error).toBeUndefined();
    // every probe cycle: the ping passes, the same op pauses billing again — counted; after maxAttempts cycles it is dead
    const [create] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, b.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    for (let i = 0; i < 12 && (await worker.opById(create!.id))!.state !== 'dead'; i++) {
      (worker as unknown as { lastProbe: number }).lastProbe = 0; // 5 minutes passed: the probe is due
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where id = ${create!.id}`);
      await worker.drain();
    }
    expect(await worker.opById(create!.id)).toMatchObject({ state: 'dead', lastError: 'environment_not_configured' });
    expect((await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'billing_op_dead'), eq(opsAlerts.subject, `create_invoice:${create!.subjectRef}`))))[0]?.severity).toBe('critical');
    (worker as unknown as { lastProbe: number }).lastProbe = 0;
    await worker.drain();
    expect(worker.paused).toBeNull(); // nothing pauses it again
    // a FULL pause (a read refused): pulls wait, and still no restriction while it is fresh
    h.odoo.fake.env.amountDrift = 0;
    await worker.pause('invalid_credentials', { op: 'pull_invoice' });
    expect(worker.readsPaused).toBe(true);
    expect((await h.app.get(BillingPoller).pollEvents()).skipped).toBe('paused');
    expect(await h.app.get(OdooService).billingReady()).toBe(false);
    await lc.tick(new Date());
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('past_due');
    // once the alert is acknowledged (or 10 minutes old) and the worker resumed, RESTRICT_OK holds again: C is restricted
    worker.resume();
    await platformDb().execute(sql`update ops_alerts set acked_at = now() where kind = 'billing_paused' and acked_at is null`);
    expect(await h.app.get(OdooService).billingReady()).toBe(true);
    await lc.tick(new Date());
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('read_only');
  }, 120_000);
});
