/**
 * B1's money paths end to end with the fake Odoo (docs/ODOO-ECMS-API.md v1.1; docs/SAAS-DESIGN.md §3.9): a throw-away
 * platform DB, the in-process fake, the real Nest app (its doorbell receives the fake's signed callbacks) and the STUB
 * of B3's SubscriptionPaymentSink (harness.ts). Each case asserts what reached Odoo, what ECMS stored, and how many
 * times the sink ran:
 *  - a lost create_invoice answer (drop_response / timeout applied / JSON-RPC error applied) → resent with the SAME key
 *    → exactly one invoice in Odoo, the reply replayed;
 *  - duplicate and reordered callbacks → one pull applied, one extension;
 *  - a forged signature → 401, nothing recorded, an alert;
 *  - Odoo's total ≠ the list price → an alert, no activation (and amountDrift → 503 → billing paused);
 *  - a pending Pay-at-Fawry reference → «إلغاء الرقم المرجعي» → a card payment;
 *  - paid after the lock → the payment still reaches the lifecycle (the sink) exactly once;
 *  - the ODOO_ENV switch cancels the old environment's open invoices and never blocks issuing;
 *  - a test-environment payment never activates a center outside billing.testTenantIds (production deployment);
 *  - a founding center is never invoiced; billing off / the kill switch / the test allowlist refuse checkout;
 *  - a lost callback is recovered by list_events polling and by the nightly reconciliation (the only automatic fix);
 *  - Odoo down at checkout → 503 billing_unavailable, the invoice queued and completed later by the worker;
 *  - a period change before payment voids (plan_change, confirmed by Odoo) and re-issues;
 *  - the worker never has more than 2 Odoo calls in flight.
 */
import { CALLBACK_SECRET, eventually, startBillingHarness } from './harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { addDays, cairoToday, type SaasCheckoutResponse } from '@ecms/shared';
import { invoiceById, invoiceByRef } from '../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../src/commerce/billing/center-billing.service.js';
import { ConsoleBillingService } from '../../src/commerce/billing/console-billing.service.js';
import { setBillingDeploymentForTests } from '../../src/commerce/billing/deployment.js';
import { EnvSwitch } from '../../src/commerce/billing/env-switch.js';
import { SaasInvoiceIssuerService } from '../../src/commerce/billing/issuer.js';
import { BillingPoller } from '../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../src/commerce/billing/reconcile.js';
import { OdooService, setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { runInPlatformTx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { opsAlerts, saasBillingEvents, saasBillingOps, saasInvoices, saasPayments } from '../../src/db/platform.schema.js';
import { signOdooCallback, odooCallbackBody } from '../fakes/fake-odoo-server.js';

const h = await startBillingHarness();

const details = { legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null, address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const };

describe.skipIf(!h.up)('B1 money paths (integration, fake Odoo)', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;
  let issuer: SaasInvoiceIssuerService;

  /** The fake's invoices of one center (its partner key). */
  const odooInvoicesOf = (tenantId: number) => [...h.odoo.fake.invoices.values()].filter((i) => i.customerRef === `ecms:test-b1:test:${tenantId}`);
  const alerts = async (kind: string) => platformDb().select().from(opsAlerts).where(eq(opsAlerts.kind, kind));
  const settle = async () => {
    await h.odoo.fake.settle();
    await worker.drain();
  };
  /** A trialing center with billing details, checked out monthly: its open invoice. */
  const paidReady = async (o: Parameters<typeof h.center>[0] = {}) => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 5), ...o });
    await billing.saveDetails(c.tenantId, 1, details);
    const r = await billing.checkout(c.tenantId, 1, 'month');
    return { ...c, checkout: r, ref: r.invoice.ref };
  };

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    // deterministic: ops run only when a spec drains (or a request runs them now), never from a background wake
    worker.autoWake = false;
    issuer = h.app.get(SaasInvoiceIssuerService);
    await h.prices();
    await h.enableBilling();
  }, 60_000);

  afterAll(async () => {
    setBillingDeploymentForTests(null);
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    setBillingDeploymentForTests(null);
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await h.app.get(OdooService).ping();
  });

  it('checkout: customer → product → create_invoice now; the pay link; VAT-included totals; the period from trial_ends_at (the trial covers [start, T))', async () => {
    const trialEnd = addDays(cairoToday(), 5);
    const c = await paidReady({ trialEndsAt: trialEnd });
    expect(c.checkout.payUrl).toMatch(/\/ecms\/pay\/\d+\?access_token=/);
    expect(c.checkout.invoice).toMatchObject({
      state: 'open', kind: 'initial', period: 'month', periodStart: trialEnd, amountGross: 1140, amountTotal: 1140, payable: true, currency: 'EGP',
    });
    expect(c.checkout.invoice.number).toMatch(/^SUB-\d{4}-\d{6}$/);
    const calls = h.odoo.fake.calls.map((x) => x.callname).filter((n) => n !== 'ping');
    expect(calls).toEqual(['upsert_customer', 'upsert_product', 'create_invoice']);
    const inv = h.odoo.fake.invoices.get(c.ref)!;
    expect(inv).toMatchObject({ amount_total: 1140, amount_untaxed: 1000, amount_tax: 140, customerRef: `ecms:test-b1:test:${c.tenantId}`, productCode: 'ECMS-STD-M' });
    expect(inv.returnUrl).toBe(`http://${c.slug}.ecms.localhost:4321/admin/subscription?inv=${c.ref}`);
    // the pay link lives only in billing_invoices.pay_url: never in an op's result, an event or the call log
    const ops = await platformDb().select().from(saasBillingOps).where(eq(saasBillingOps.tenantId, c.tenantId));
    expect(JSON.stringify(ops.map((o) => o.result))).not.toContain('access_token');
    const calls2 = await platformDb().execute(sql`select * from billing_calls`);
    expect(JSON.stringify(calls2.rows)).not.toContain('access_token');
    // the same period again answers the same invoice; nothing new in Odoo
    const again = await billing.checkout(c.tenantId, 1, 'month');
    expect(again.invoice.ref).toBe(c.ref);
    expect(odooInvoicesOf(c.tenantId)).toHaveLength(1);
  });

  for (const fault of [
    { kind: 'drop_response' as const },
    { kind: 'timeout' as const, applied: true, delayMs: 3_500 },
    { kind: 'rpc_error' as const, applied: true },
  ]) {
    it(`a lost create_invoice answer (${fault.kind}) is resent with the SAME key: exactly one invoice`, async () => {
      const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
      await billing.saveDetails(c.tenantId, 1, details);
      h.odoo.fake.faults.push({ callname: 'create_invoice', ...fault });
      await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
      const [pending] = await platformDb().select().from(saasInvoices).where(eq(saasInvoices.tenantId, c.tenantId));
      expect(pending!.state).toBe('pending');
      const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, pending!.id), eq(saasBillingOps.kind, 'create_invoice')));
      expect(op).toMatchObject({ state: 'in_doubt', attempts: 1 });
      expect(odooInvoicesOf(c.tenantId)).toHaveLength(1); // Odoo acted
      // the retry (a second checkout picks the queued invoice up and sends the same key)
      const r = await billing.checkout(c.tenantId, 1, 'month');
      expect(r.invoice.ref).toBe(pending!.ref);
      expect(r.payUrl).toMatch(/access_token=/);
      const creates = h.odoo.fake.callsOf('create_invoice');
      expect(creates).toHaveLength(2);
      expect(creates[0]!.data['idempotency_key']).toBe(creates[1]!.data['idempotency_key']);
      expect(creates[1]!.replayed).toBe(true);
      expect(odooInvoicesOf(c.tenantId)).toHaveLength(1);
      expect((await invoiceById(platformDb(), pending!.id))!.state).toBe('open');
    }, 30_000);
  }

  it('duplicate and reordered callbacks → one pull applied, one extension (the sink once)', async () => {
    const c = await paidReady();
    h.odoo.fake.callbackSettings.duplicate = true;
    h.odoo.fake.pay(c.ref, { method: 'card' });
    await settle();
    const attempts = h.odoo.fake.callbackAttempts;
    expect(attempts.length).toBe(2);
    expect(attempts.every((a) => a.status === 204)).toBe(true);
    await eventually(async () => (await invoiceByRef(platformDb(), c.ref))!.state === 'paid');
    await settle();
    expect(h.sink.paid).toHaveLength(1);
    expect(h.sink.paid[0]).toMatchObject({ ref: c.ref, kind: 'initial', amountTotal: 1140, environment: 'test', period: 'month' });
    const ev = await platformDb().select().from(saasBillingEvents).where(and(eq(saasBillingEvents.invoiceRef, c.ref), eq(saasBillingEvents.source, 'callback')));
    // one doorbell recorded (the duplicate deduped on event_id), one pull applied
    expect(ev.filter((e) => e.eventId).map((e) => [e.type, e.outcome])).toEqual([['invoice.paid', 'queued']]);
    expect(ev.filter((e) => !e.eventId).map((e) => [e.type, e.outcome])).toEqual([['pull', 'applied']]);
    const pays = await platformDb().select().from(saasPayments).where(eq(saasPayments.invoiceId, (await invoiceByRef(platformDb(), c.ref))!.id));
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ amount: 1140, method: 'card' });
    const sub = await h.subscriptionOf(c.subscriptionId);
    expect(sub).toMatchObject({ state: 'active', currentPeriodEnd: c.checkout.invoice.periodEnd });

    // reordered: a held batch (pending then paid) delivered newest first, then again → still nothing new
    const d = await paidReady();
    h.odoo.fake.callbackSettings = { duplicate: false, reorder: true, badSignature: false, delayMs: 0, hold: true };
    h.odoo.fake.pending(d.ref);
    h.odoo.fake.pay(d.ref, { method: 'pay_at_fawry' });
    await h.odoo.fake.flushCallbacks();
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), d.ref))!.state === 'paid');
    await h.odoo.fake.flushCallbacks(); // nothing held any more
    await settle();
    expect(h.sink.paid.filter((p) => p.ref === d.ref)).toHaveLength(1);
    expect((await invoiceByRef(platformDb(), d.ref))!.pendingReference).toBeNull();
  }, 30_000);

  it('a forged signature is refused (401), nothing recorded or pulled, and an alert is raised', async () => {
    const c = await paidReady();
    h.odoo.fake.callbackSettings.badSignature = true;
    h.odoo.fake.pay(c.ref);
    await settle();
    expect(h.odoo.fake.callbackAttempts.map((a) => a.status)).toEqual([401]);
    expect((await invoiceByRef(platformDb(), c.ref))!.state).toBe('open');
    expect(h.sink.paid).toHaveLength(0);
    const ev = await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.invoiceRef, c.ref));
    expect(ev.filter((e) => e.source === 'callback')).toHaveLength(0);
    expect((await alerts('billing_callback_forged')).length).toBe(1);
    // Odoo retries with the right signature (the poll would too): the payment is applied once
    h.odoo.fake.callbackSettings.badSignature = false;
    await h.odoo.fake.flushCallbacks();
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), c.ref))!.state === 'paid');
    expect(h.sink.paid).toHaveLength(1);
  });

  it('a stale timestamp (> 300 s) is refused like a forged one; the exact raw bytes are what is signed', async () => {
    const c = await paidReady();
    const body = odooCallbackBody({ event_id: '11111111-2222-4333-8444-555555555555', type: 'invoice.paid', occurred_at: '2026-10-10T10:00:00Z', environment: 'test', ecms_invoice_ref: c.ref });
    const post = (ts: string, raw: string, sig = signOdooCallback(CALLBACK_SECRET, ts, raw)) => h.call<{ code?: string }>('POST', '/api/public/billing/odoo-events', {
      host: `127.0.0.1:${h.port}`, raw, headers: { 'x-ecms-event-id': '11111111-2222-4333-8444-555555555555', 'x-ecms-timestamp': ts, 'x-ecms-signature': sig },
    });
    const old = String(Math.floor(Date.now() / 1000) - 301);
    expect((await post(old, body)).status).toBe(401);
    const now = String(Math.floor(Date.now() / 1000));
    // signed over the compact body, sent re-spaced: not the signed bytes
    expect((await post(now, body.replace('{"event_id"', '{ "event_id"'), signOdooCallback(CALLBACK_SECRET, now, body))).status).toBe(401);
    const ok = await post(now, body);
    expect(ok.status).toBe(204);
    // the same event again: a duplicate, still 204
    expect((await post(now, body)).status).toBe(204);
    const ev = await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.eventId, '11111111-2222-4333-8444-555555555555'));
    expect(ev).toHaveLength(1);
    // a body that does not parse once signed → 400; another environment → recorded env_mismatch, 204, nothing pulled
    const bad = '{"event_id":"x"}';
    expect((await h.call('POST', '/api/public/billing/odoo-events', {
      host: 'nowhere.ecms.localhost', raw: bad, headers: { 'x-ecms-event-id': 'x', 'x-ecms-timestamp': now, 'x-ecms-signature': signOdooCallback(CALLBACK_SECRET, now, bad) },
    })).status).toBe(400);
    const prodBody = odooCallbackBody({ event_id: '21111111-2222-4333-8444-555555555555', type: 'invoice.paid', occurred_at: '2026-10-10T10:00:00Z', environment: 'production', ecms_invoice_ref: c.ref });
    const prod = await h.call('POST', '/api/public/billing/odoo-events', {
      host: 'ecms.localhost', raw: prodBody, headers: { 'x-ecms-event-id': '21111111-2222-4333-8444-555555555555', 'x-ecms-timestamp': now, 'x-ecms-signature': signOdooCallback(CALLBACK_SECRET, now, prodBody) },
    });
    expect(prod.status).toBe(204);
    const [mm] = await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.eventId, '21111111-2222-4333-8444-555555555555'));
    expect(mm!.outcome).toBe('env_mismatch');
  });

  it('Odoo total ≠ the list price: an alert and no activation; a misconfigured tax (503) pauses billing', async () => {
    const c = await paidReady();
    // the move's total drifts in Odoo after posting (a manual edit): the paid pull must not be applied
    h.odoo.fake.invoices.get(c.ref)!.amount_total = 1000;
    h.odoo.fake.pay(c.ref, { amount: 1140 });
    await settle();
    await eventually(async () => (await platformDb().select().from(saasBillingEvents).where(and(eq(saasBillingEvents.invoiceRef, c.ref), eq(saasBillingEvents.outcome, 'amount_mismatch')))).length > 0);
    const inv = (await invoiceByRef(platformDb(), c.ref))!;
    expect(inv.state).toBe('open');
    expect(inv.reconcileStatus).toBe('mismatch');
    expect(h.sink.paid).toHaveLength(0);
    expect((await alerts('billing_amount_mismatch')).some((a) => a.subject === inv.number && a.severity === 'critical')).toBe(true);

    // Odoo computes another total than price_gross → 503 environment_not_configured: nothing booked, billing paused
    const d = await h.center({ trialEndsAt: addDays(cairoToday(), 2) });
    await billing.saveDetails(d.tenantId, 1, details);
    h.odoo.fake.env.amountDrift = 0.5;
    await expect(billing.checkout(d.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    expect(worker.paused?.reason).toBe('environment_not_configured');
    expect((await alerts('billing_paused')).some((a) => a.subject === 'environment_not_configured' && a.severity === 'critical')).toBe(true);
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, d.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    expect(op!.state).toBe('pending'); // kept, resent with the same key once Odoo is healthy
    // a pause counts as an attempt (R1-F4): an op that pauses billing after every healthy probe ends dead, never loops
    expect(op!.attempts).toBe(1);
    expect(worker.paused?.writesOnly).toBe(true); // a write's own data: the pulls go on
  });

  it('a pending Pay-at-Fawry reference → «إلغاء الرقم المرجعي» → paid by card', async () => {
    const c = await paidReady();
    h.odoo.fake.pending(c.ref, { reference: '9876543210' });
    await settle();
    await eventually(async () => !!(await invoiceByRef(platformDb(), c.ref))!.pendingReference);
    const view = await billing.view(c.tenantId);
    expect(view.openInvoice).toMatchObject({ payable: false, pendingReference: { method: 'pay_at_fawry', reference: '9876543210' } });
    await expect(billing.pay(c.tenantId, c.ref)).rejects.toMatchObject({ response: { code: 'payment_pending' } });
    // B3's void at the lock is refused while it is pending
    const id = (await invoiceByRef(platformDb(), c.ref))!.id;
    expect(await runInPlatformTx((tx) => issuer.void(id, 'lock', 'system', tx))).toBe('payment_pending');
    const r = await billing.cancelReference(c.tenantId, c.ref, 'owner:1');
    expect(r.invoice.pendingReference).toBeNull();
    expect(h.odoo.fake.callsOf('cancel_pending_reference')[0]!.data['idempotency_key']).toBe(`ecms-test-cancel_pending_reference-${c.ref}-1`);
    const pay = await billing.pay(c.tenantId, c.ref);
    expect(pay.payUrl).toMatch(/access_token=/);
    h.odoo.fake.pay(c.ref, { method: 'card' });
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), c.ref))!.state === 'paid');
    expect(h.sink.paid.map((p) => p.ref)).toEqual([c.ref]);
    // a second reference later needs a new key (the n-th cancellation)
    expect(h.odoo.fake.callsOf('cancel_pending_reference')).toHaveLength(1);
  }, 30_000);

  it('paid after the lock: the open invoice is still applied once and reaches the lifecycle (reactivation by B3)', async () => {
    const c = await paidReady();
    await platformDb().execute(sql`update subscriptions set state = 'locked' where id = ${c.subscriptionId}`);
    h.odoo.fake.pay(c.ref);
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), c.ref))!.state === 'paid');
    expect(h.sink.paid).toHaveLength(1);
    expect(h.sink.paid[0]).toMatchObject({ ref: c.ref, subscriptionId: c.subscriptionId });

    // a locked center pays a reactivation invoice: kind reactivation, the period from the issue date
    const l = await h.center({ state: 'locked', currentPeriodEnd: addDays(cairoToday(), -40) });
    await billing.saveDetails(l.tenantId, 1, details);
    const r: SaasCheckoutResponse = await billing.checkout(l.tenantId, 1, 'year');
    expect(r.invoice).toMatchObject({ kind: 'reactivation', periodStart: cairoToday(), amountGross: 11400 });
    h.odoo.fake.pay(r.invoice.ref);
    await settle();
    await eventually(async () => h.sink.paid.some((p) => p.ref === r.invoice.ref));
    expect(h.sink.paid.find((p) => p.ref === r.invoice.ref)).toMatchObject({ kind: 'reactivation', period: 'year', periodStart: cairoToday() });
    // a lifecycle failure rolls the payment back: retried, applied once
    const m = await paidReady();
    h.sink.failNext = true;
    h.odoo.fake.pay(m.ref);
    await settle();
    expect((await invoiceByRef(platformDb(), m.ref))!.state).toBe('open');
    await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where kind = 'pull_invoice' and state in ('pending', 'in_doubt')`);
    await worker.drain();
    await eventually(async () => (await invoiceByRef(platformDb(), m.ref))!.state === 'paid');
    expect(h.sink.paid.filter((p) => p.ref === m.ref)).toHaveLength(1);
  }, 40_000);

  it('the ODOO_ENV switch cancels the old environment\'s open invoices locally and never blocks issuing', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    // an invoice left open in `production` (as if ECMS ran production before), with an unfinished op
    const { month } = await h.prices();
    const [old] = await platformDb().insert(saasInvoices).values({
      number: `SUB-2026-9${String(c.tenantId).padStart(5, '0')}`, tenantId: c.tenantId, subscriptionId: c.subscriptionId, kind: 'initial',
      planId: (await h.subscriptionOf(c.subscriptionId)).planId, priceId: month, period: 'month', periodStart: addDays(cairoToday(), 4), periodEnd: addDays(cairoToday(), 33),
      expectedGross: 1140, state: 'open', environment: 'production', invoiceDate: cairoToday(), dueDate: cairoToday(), odooMoveId: 999_001,
    }).returning();
    await platformDb().insert(saasBillingOps).values({
      kind: 'pull_invoice', environment: 'production', subjectRef: old!.ref, opKey: `ecms-production-pull_invoice-${old!.ref}-x1`, invoiceId: old!.id, tenantId: c.tenantId,
      params: { ecms_invoice_ref: old!.ref },
    });
    await platformDb().execute(sql`update billing_cursor set environment = 'production', list_events_cursor = 'old', last_ping_ok = true, last_ping_at = now() where id = 1`);
    const r = await h.app.get(EnvSwitch).run();
    expect(r).toMatchObject({ from: 'production', to: 'test', switched: true, cancelledInvoices: 1, failedOps: 1 });
    expect(await invoiceById(platformDb(), old!.id)).toMatchObject({ state: 'cancelled', cancelReason: 'env_switch' });
    expect(h.sink.voided).toEqual([expect.objectContaining({ invoiceId: old!.id, reason: 'env_switch' })]);
    const [cur] = (await platformDb().execute(sql`select environment, list_events_cursor, last_ping_ok from billing_cursor`)).rows as { environment: string; list_events_cursor: string | null; last_ping_ok: boolean | null }[];
    expect(cur).toEqual({ environment: 'test', list_events_cursor: null, last_ping_ok: null });
    expect((await alerts('billing_env_switch')).length).toBeGreaterThan(0);
    // never an Odoo call for the old environment
    expect(h.odoo.fake.calls.filter((x) => x.environment === 'production')).toHaveLength(0);
    // issuing in the new environment works at once (after a fresh ping), for the same subscription and period
    await h.app.get(OdooService).ping();
    const co = await billing.checkout(c.tenantId, 1, 'month');
    expect(co.invoice).toMatchObject({ state: 'open', periodStart: old!.periodStart });
    expect((await h.app.get(EnvSwitch).run()).switched).toBe(false);
  });

  it('a test-environment payment never activates a center outside billing.testTenantIds (production deployment)', async () => {
    const outsider = await paidReady(); // invoiced while the allowlist did not apply
    const insider = await paidReady();
    setBillingDeploymentForTests('production');
    await putSetting('billing', { enabled: true, testTenantIds: [insider.tenantId] }, platformDb());
    h.odoo.fake.pay(outsider.ref);
    h.odoo.fake.pay(insider.ref);
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), insider.ref))!.state === 'paid');
    await eventually(async () => (await platformDb().select().from(saasBillingEvents).where(and(eq(saasBillingEvents.invoiceRef, outsider.ref), eq(saasBillingEvents.outcome, 'not_test_tenant')))).length > 0);
    expect((await invoiceByRef(platformDb(), outsider.ref))!.state).toBe('open');
    expect(h.sink.paid.map((p) => p.ref)).toEqual([insider.ref]);
    // and no checkout / issue outside the allowlist
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    expect((await billing.view(c.tenantId)).checkout).toMatchObject({ available: false, blockedBy: 'test_tenant_only' });
    await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'checkout_blocked', details: { blockedBy: 'test_tenant_only' } } });
    const { month } = await h.prices();
    const res = await runInPlatformTx((tx) => issuer.issue({
      subscriptionId: c.subscriptionId, kind: 'initial', priceId: month, periodStart: cairoToday(), periodEnd: addDays(cairoToday(), 29), invoiceDate: cairoToday(),
      dueDate: cairoToday(), actor: 'system',
    }, tx));
    expect(res).toEqual({ ok: false, reason: 'not_test_tenant' });
  }, 30_000);

  it('a founding center is never invoiced (issuer, checkout, console); billing off and the kill switch refuse', async () => {
    const f = await h.center({ free: true });
    const { month } = await h.prices();
    const issue = () => runInPlatformTx((tx) => issuer.issue({
      subscriptionId: f.subscriptionId, kind: 'manual', priceId: month, periodStart: cairoToday(), periodEnd: addDays(cairoToday(), 29), invoiceDate: cairoToday(),
      dueDate: cairoToday(), actor: 'admin:1',
    }, tx));
    expect(await issue()).toEqual({ ok: false, reason: 'free_plan' });
    await billing.saveDetails(f.tenantId, 1, details);
    expect((await billing.view(f.tenantId)).checkout).toMatchObject({ available: false, blockedBy: 'founding', periodStart: null });
    await expect(billing.checkout(f.tenantId, 1, 'month')).rejects.toMatchObject({ response: { details: { blockedBy: 'founding' } } });
    await expect(h.app.get(ConsoleBillingService).issue(f.tenantId, { kind: 'manual', period: 'month', reason: 'test' }, 1)).rejects.toMatchObject({ response: { code: 'checkout_blocked' } });
    expect(await platformDb().select().from(saasInvoices).where(eq(saasInvoices.tenantId, f.tenantId))).toHaveLength(0);
    // billing off: the checkout is not offered, the issuer refuses
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    expect((await billing.view(c.tenantId)).checkout.blockedBy).toBe('billing_disabled');
    expect(await runInPlatformTx((tx) => issuer.issue({
      subscriptionId: c.subscriptionId, kind: 'initial', priceId: month, periodStart: cairoToday(), periodEnd: addDays(cairoToday(), 29), invoiceDate: cairoToday(),
      dueDate: cairoToday(), actor: 'system',
    }, tx))).toEqual({ ok: false, reason: 'billing_disabled' });
  });

  it('a lost callback: list_events polling recovers it; the nightly reconciliation fixes «Odoo paid, ECMS open» only', async () => {
    const c = await paidReady();
    h.odoo.fake.env.callbackUrl = null; // every callback fails
    h.odoo.fake.pay(c.ref);
    await settle();
    expect((await invoiceByRef(platformDb(), c.ref))!.state).toBe('open');
    const p = await h.app.get(BillingPoller).pollEvents();
    expect(p).toMatchObject({ pages: 1, skipped: null });
    expect(p.queued).toBeGreaterThan(0);
    await worker.drain();
    await eventually(async () => (await invoiceByRef(platformDb(), c.ref))!.state === 'paid');
    expect(h.sink.paid).toHaveLength(1);
    // the same page again: deduped on event_id, nothing pulled twice
    await platformDb().execute(sql`update billing_cursor set list_events_cursor = null`);
    expect((await h.app.get(BillingPoller).pollEvents()).queued).toBe(0);

    // reconciliation: a payment with no doorbell at all (events lost) is fixed; a cancel in Odoo is only reported
    const d = await paidReady();
    const e = await paidReady();
    h.odoo.fake.pay(d.ref);
    h.odoo.fake.cancelInOdoo(e.ref);
    h.odoo.fake.events = [];
    const rec = await h.app.get(BillingReconciler).run();
    expect(rec.ok).toBe(true);
    expect(rec.fixed).toBeGreaterThanOrEqual(1);
    expect(rec.mismatches).toContainEqual({ kind: 'cancelled_in_odoo', number: (await invoiceByRef(platformDb(), e.ref))!.number });
    expect(await invoiceByRef(platformDb(), d.ref)).toMatchObject({ state: 'paid', reconcileStatus: 'fixed' });
    expect(await invoiceByRef(platformDb(), e.ref)).toMatchObject({ state: 'open', reconcileStatus: 'mismatch' });
    expect(h.sink.paid.filter((x) => x.ref === d.ref)).toHaveLength(1);
    expect((await alerts('billing_reconcile')).some((a) => a.subject.startsWith('cancelled_in_odoo:'))).toBe(true);
  }, 30_000);

  it('Odoo down at checkout: 503 billing_unavailable, the invoice stays queued and the worker completes it later', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    h.odoo.fake.faults.push({ kind: 'http500', times: 50 });
    await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable', message: { ar: 'خدمة الدفع غير متاحة الآن. حاول مرة أخرى بعد دقائق.' } } });
    const [inv] = await platformDb().select().from(saasInvoices).where(eq(saasInvoices.tenantId, c.tenantId));
    expect(inv!.state).toBe('pending');
    h.odoo.fake.faults = [];
    await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where tenant_id = ${c.tenantId} and state in ('pending', 'in_doubt')`);
    // the worker's tick (10 s in production) drains until the dependency (the customer upsert) resolved
    await eventually(async () => {
      await worker.drain();
      return (await invoiceById(platformDb(), inv!.id))!.state === 'open';
    }, 20_000, 500);
    expect(h.odoo.fake.invoices.has(inv!.ref)).toBe(true);
    expect(h.odoo.fake.callsOf('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === inv!.ref && x.code === 200)).toHaveLength(1);
  }, 30_000);

  it('a period change before payment: the open invoice is voided (plan_change, by Odoo) and a new one issued', async () => {
    const c = await paidReady();
    const r = await billing.checkout(c.tenantId, 1, 'year');
    expect(r.invoice).toMatchObject({ period: 'year', amountGross: 11400, state: 'open' });
    expect(r.invoice.ref).not.toBe(c.ref);
    expect(await invoiceByRef(platformDb(), c.ref)).toMatchObject({ state: 'cancelled', cancelReason: 'plan_change' });
    expect(h.odoo.fake.invoices.get(c.ref)!.state).toBe('cancel');
    expect(h.sink.voided).toEqual([expect.objectContaining({ ref: c.ref, reason: 'plan_change' })]);
    // a paid invoice can never be voided
    h.odoo.fake.pay(r.invoice.ref);
    await settle();
    await eventually(async () => (await invoiceByRef(platformDb(), r.invoice.ref))!.state === 'paid');
    expect(await runInPlatformTx(async (tx) => issuer.void((await invoiceByRef(tx, r.invoice.ref))!.id, 'lock', 'system', tx))).toBe('paid');
  }, 30_000);

  it('Odoo lost the product (archived, a restored database): a recovery upsert under a new key, then the invoice', async () => {
    // an environment WITHOUT an invoice product (api addon §7A): the fake's default is production's invoice product, whose
    // upserts create nothing (T1, Phase 10) — so the product the earlier upserts made is put in Odoo here
    h.odoo.fake.env.invoiceProduct = false;
    onTestFinished(() => { h.odoo.fake.env.invoiceProduct = true; });
    h.odoo.fake.products.set('test:ECMS-STD-M', { productId: 7001, name: { ar: 'اشتراك ECMS Pro الشهري', en: 'ECMS Pro monthly subscription' }, period: 'month' });
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    expect((await billing.checkout(c.tenantId, 1, 'month')).invoice.state).toBe('open');
    // the product op of ECMS-STD-M is `done` under its key (a resend would only be replayed): Odoo forgets the product
    h.odoo.fake.products.delete('test:ECMS-STD-M');
    const d = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(d.tenantId, 1, details);
    await expect(billing.checkout(d.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    expect(h.odoo.fake.callsOf('create_invoice').at(-1)).toMatchObject({ error: 'product_not_found' });
    await eventually(async () => {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
      const [inv] = await platformDb().select().from(saasInvoices).where(eq(saasInvoices.tenantId, d.tenantId));
      return inv?.state === 'open';
    }, 20_000, 300);
    const ops = await platformDb().select().from(saasBillingOps).where(eq(saasBillingOps.kind, 'upsert_product'));
    expect(ops.some((o) => /-[0-9a-f]{12}r1$/.test(o.opKey) && o.state === 'done')).toBe(true);
    expect(h.odoo.fake.products.has('test:ECMS-STD-M')).toBe(true);
  }, 30_000);

  it('a recovery customer upsert rebuilds the data from billing_customers (an old op\'s params are scrubbed)', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    await worker.drain();
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, c.tenantId), eq(saasBillingOps.kind, 'upsert_customer')));
    expect(op!.state).toBe('done');
    // retention scrubbed it (30 days later) and Odoo lost the partner
    await platformDb().execute(sql`update billing_ops set params = jsonb_build_object('idempotency_key', op_key, 'scrubbed', true) where id = ${op!.id}`);
    h.odoo.fake.customers.delete(`ecms:test-b1:test:${c.tenantId}`);
    await expect(billing.checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    await eventually(async () => {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
      const [inv] = await platformDb().select().from(saasInvoices).where(eq(saasInvoices.tenantId, c.tenantId));
      return inv?.state === 'open';
    }, 20_000, 300);
    const recovered = h.odoo.fake.customers.get(`ecms:test-b1:test:${c.tenantId}`);
    expect(recovered?.data).toMatchObject({ name: details.legalName, phone_e164: details.phoneE164 });
  }, 30_000);

  it('never more than 2 Odoo billing calls in flight (worker, polling, get_config and a request together)', async () => {
    const centers = await Promise.all([1, 2, 3, 4, 5, 6].map(() => h.center({ trialEndsAt: addDays(cairoToday(), 3) })));
    for (const c of centers) await billing.saveDetails(c.tenantId, 1, { ...details, legalName: `مركز ${c.slug}` });
    let inFlight = 0;
    let max = 0;
    let total = 0;
    // slow answers, so that the calls would overlap without the cap
    setOdooClientOptionsForTests({
      url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000,
      fetch: async (u, i) => {
        if (!String((i?.body as string | undefined) ?? '').includes('"callname":"ping"')) {
          inFlight++;
          total++;
          max = Math.max(max, inFlight);
        }
        try {
          await new Promise((r) => setTimeout(r, 40));
          return await fetch(u, i);
        } finally {
          if (!String((i?.body as string | undefined) ?? '').includes('"callname":"ping"')) inFlight--;
        }
      },
    });
    try {
      const ids = (await platformDb().select({ id: saasBillingOps.id }).from(saasBillingOps).where(and(eq(saasBillingOps.kind, 'upsert_customer'), eq(saasBillingOps.state, 'pending')))).map((x) => x.id);
      await Promise.all([worker.drain(), h.app.get(BillingPoller).pollEvents(), h.app.get(OdooService).config(0), worker.runNow(ids.slice(-2)), h.app.get(OdooService).config(0)]);
    } finally {
      setOdooClientOptionsForTests({ url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
    }
    expect(total).toBeGreaterThanOrEqual(6);
    expect(max).toBe(2);
  }, 30_000);
});
