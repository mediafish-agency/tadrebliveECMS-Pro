/**
 * R1 — the review's findings as executable repros (the adversarial review of the money paths; the report lists them):
 *  R1-F1  a void of an invoice whose dead create_invoice was re-queued («مزامنة») was taken for "never sent" and done
 *         LOCALLY, although Odoo may hold the invoice (in doubt): an open receivable orphaned in Odoo's books — FIXED;
 *  R1-F2  the nightly reconciliation now reports Odoo paid on an ECMS-voided invoice (the unit is in the pure suite) —
 *         FIXED, checked end to end here;
 *  R1-F3  a doorbell of the other environment burned its event id: back in that environment, list_events served it as a
 *         duplicate and the payment was never pulled — FIXED;
 *  R1-F5  billing details A → B → A: the key of A was done, so nothing was sent and Odoo kept B on every new tax invoice
 *         — FIXED;
 *  R1-F7  the console's default credit ("everything not credited yet") on a partly paid open invoice made Odoo answer
 *         `paid` (money + credit note): ECMS granted the whole period for part of the price — FIXED: the console caps a
 *         credit on an open invoice with money received at the residual (its default), and apply.ts extends only when
 *         the money received covers the total (else a critical `odoo_paid_ecms_open` alert, reconcile_status mismatch);
 *  R1-F8  retention: a failed / dead upsert_customer or send_notification kept the center's personal data for 400 days
 *         (only done ops were scrubbed after 30) — FIXED: every finished one after 30 days; a re-queued upsert is rebuilt
 *         from the current billing_customers row;
 *  R1-F9  an offer interrupted by billing off / the kill switch / the allowlist kept its age: back on, a center was
 *         restricted at once although it could not pay during the interruption — FIXED: the tick forgets the offers
 *         while billing is unusable for the center (the 3 days start over from the next reminder / page view);
 *  R1-F10 a failed billing / lifecycle job logged the error's whole message — a DrizzleQueryError carries the query's
 *         parameters: the invoice PDF link's access token, the owner's phone and details — FIXED (loggableError);
 *  B3 residual "a renewal paid after its whole period elapsed": applied as invoiced (full access meant no lost days), the
 *         subscription is past_due again at once with the next renewal issued, and NOT restricted before that renewal was
 *         offered 3 days — documented, safe.
 */
import { CALLBACK_SECRET, CLIENT_SECRET, PUBLIC_KEY, startBillingHarness } from '../harness.js';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday, type OdooEnvironment } from '@ecms/shared';
import { invoiceById, invoiceByRef } from '../../../src/commerce/billing/apply.js';
import { BillingJobs } from '../../../src/commerce/billing/billing-jobs.js';
import { purgeBillingTables } from '../../../src/commerce/billing/billing-retention.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { EnvSwitch } from '../../../src/commerce/billing/env-switch.js';
import { BillingPoller } from '../../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { env } from '../../../src/config/env.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { opsAlerts, saasBillingOps } from '../../../src/db/platform.schema.js';
import { jobStatuses } from '../../../src/platform/job-status.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};

describe.skipIf(!h.up)('R1 findings (repros)', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;
  let admin: { id: number; token: string };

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
  const alert = async (kind: string, subject: string) => (await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, kind), eq(opsAlerts.subject, subject))))[0];
  const switchTo = async (to: OdooEnvironment) => {
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = to;
    const r = await h.app.get(EnvSwitch).run();
    await h.app.get(OdooService).ping();
    return r;
  };

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    h.app.get(SubscriptionReminders, { strict: false }).run = async () => ({ checked: 0, sent: 0, failed: 0 });
    await h.prices();
    await h.app.get(EnvSwitch).run(); // the boot's switch: the cursor records ODOO_ENV=test
    await h.enableBilling();
    admin = await h.adminToken();
  }, 60_000);

  afterAll(async () => {
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = 'test';
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await putSetting('enforcement', 'on', platformDb());
    await h.app.get(OdooService).ping();
  });

  it('R1-F1: a void after «مزامنة» re-queued a dead create_invoice is sent to Odoo, never done locally (Odoo may hold the invoice)', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    // Odoo creates the invoice on the first attempt, every answer is lost: 8 attempts → dead (in doubt all along)
    h.odoo.fake.faults.push({ callname: 'create_invoice', kind: 'http500', applied: true, times: 50 });
    await billing.checkout(c.tenantId, 1, 'month').catch(() => undefined);
    for (let i = 0; i < 10; i++) {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
    }
    const [create] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, c.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    expect(create!.state).toBe('dead');
    const inv = (await invoiceById(platformDb(), create!.invoiceId!))!;
    expect(h.odoo.fake.invoices.get(inv.ref)?.state).toBe('posted'); // the receivable exists in Odoo
    // billing is paused (credentials refused a moment ago): «مزامنة» re-queues the op, its run-now does nothing yet
    await worker.pause('invalid_credentials');
    expect((await h.call('POST', API.platform.billing.invoiceAction(inv.id, 'resync'), { token: admin.token, body: { reason: 'Odoo is back' } })).status).toBe(200);
    expect((await worker.opById(create!.id))!).toMatchObject({ state: 'pending', attempts: 0 });
    // the admin cancels the invoice before the worker resumes
    const cancel = await h.call('POST', API.platform.billing.invoiceAction(inv.id, 'cancel'), { token: admin.token, body: { reason: 'wrong period' } });
    expect(cancel.status).toBe(200);
    worker.resume();
    h.odoo.fake.faults = [];
    await settleOps();
    // Odoo's invoice is cancelled too: no orphan receivable
    expect(h.odoo.fake.invoices.get(inv.ref)!.state).toBe('cancel');
    expect((await invoiceById(platformDb(), inv.id))!).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    // a create_invoice that never reached Odoo is still voided locally, with no call at all
    const n = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(n.tenantId, 1, details);
    await worker.pause('invalid_credentials');
    await billing.checkout(n.tenantId, 1, 'month').catch(() => undefined);
    const [nc] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, n.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    expect((await h.call('POST', API.platform.billing.invoiceAction(nc!.invoiceId!, 'cancel'), { token: admin.token, body: { reason: 'x' } })).status).toBe(200);
    expect((await worker.opById(nc!.id))!).toMatchObject({ state: 'failed', lastError: 'voided_before_send' });
    worker.resume();
  }, 60_000);

  it('R1-F2: the nightly reconciliation reports money Odoo received for an invoice ECMS voided (the doorbell lost)', async () => {
    const c = await openInvoice();
    // ECMS voids it locally (here: the environment switch, there and back), the payer pays the old link meanwhile
    await switchTo('production');
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('cancelled');
    h.odoo.fake.callbackSettings.hold = true; // and the doorbell is lost for good
    h.odoo.fake.pay(c.ref);
    (h.odoo.fake as unknown as { held: unknown[] }).held = [];
    await switchTo('test');
    const run = await h.app.get(BillingReconciler).run();
    expect(run.mismatches).toContainEqual({ kind: 'odoo_paid_ecms_open', number: (await invoiceById(platformDb(), c.id))!.number });
    const inv = (await invoiceById(platformDb(), c.id))!;
    expect(inv).toMatchObject({ state: 'cancelled', reconcileStatus: 'mismatch' });
    expect((await alert('billing_reconcile', `odoo_paid_ecms_open:${inv.number}`))?.severity).toBe('critical');
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(0); // never applied automatically
  }, 60_000);

  it('R1-F3: a doorbell of the other environment does not burn its event id — back in that environment, list_events pulls it', async () => {
    const c = await openInvoice();
    await switchTo('production');
    // the payer pays the test invoice's old link; Odoo (test) rings ECMS, which now runs production
    h.odoo.fake.pay(c.ref);
    await h.odoo.fake.settle();
    const [paidEvent] = h.odoo.fake.events.filter((e) => e.ecms_invoice_ref === c.ref && e.type === 'invoice.paid');
    expect(h.odoo.fake.callbackAttempts.filter((a) => a.eventId === paidEvent!.event_id).map((a) => a.status)).toEqual([204]);
    await switchTo('test');
    await h.app.get(BillingPoller).pollEvents();
    await settleOps();
    const inv = (await invoiceById(platformDb(), c.id))!;
    expect(inv.state).toBe('cancelled'); // voided by the switch: never applied automatically…
    expect((await alert('billing_reconcile', `odoo_paid_ecms_open:${inv.number}`))?.severity).toBe('critical'); // …but reported at once
  }, 60_000);

  it('R1-F5: billing details A → B → A: Odoo gets A again (the invoice is made out to the current details)', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    const ref = `ecms:test-b1:test:${c.tenantId}`;
    await billing.saveDetails(c.tenantId, 1, details);
    await settleOps();
    expect(h.odoo.fake.customers.get(ref)?.data['name']).toBe(details.legalName);
    await billing.saveDetails(c.tenantId, 1, { ...details, legalName: 'شركة النور للتدريب', taxId: '123-456-789' });
    await settleOps();
    expect(h.odoo.fake.customers.get(ref)?.data['name']).toBe('شركة النور للتدريب');
    await billing.saveDetails(c.tenantId, 1, details); // back to A
    await settleOps();
    expect(h.odoo.fake.customers.get(ref)?.data['name']).toBe(details.legalName);
    const view = await billing.view(c.tenantId);
    expect(view.details?.syncedAt).not.toBeNull();
    // and an invoice issued now goes out after that sync
    const r = await billing.checkout(c.tenantId, 1, 'month');
    expect(r.invoice.state).toBe('open');
    expect(h.odoo.fake.invoices.get(r.invoice.ref)?.customerRef).toBe(ref);
  }, 60_000);

  /**
   * R1-F7 (FIXED): on an OPEN invoice with money received (partial), the console's credit with no amount credited
   * "everything not credited yet", Odoo reconciled the residual with the credit note and answered `payment_state: paid`
   * (money + credit note), and ECMS applied it like a payment: the whole period for half the price. Now the console's
   * credit is capped at the residual (and is the residual by default), and apply.ts extends only when Σ payments ≥ the
   * total — a credit-settled invoice stays open with reconcile_status `mismatch` and a critical alert for a human.
   */
  it('R1-F7: a credit note the admin asks for never grants a period by itself (partly paid invoice, default credit)', async () => {
    const c = await openInvoice();
    h.odoo.fake.pay(c.ref, { method: 'bank', amount: 570 }); // a partial payment rings no doorbell: ECMS does not know yet
    await settleOps();
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'open', amountResidual: 1140 });
    const before = (await h.subscriptionOf(c.subscriptionId)).currentPeriodEnd;
    // more than the residual is refused (the cap is in the answer): the credit pulls the invoice first
    const over = await h.call<{ code: string; details: { max: number } }>('POST', API.platform.billing.invoiceAction(c.id, 'credit'), {
      token: admin.token, body: { reason: 'refund all', amount: 1140 },
    });
    expect(over.status).toBe(422);
    expect(over.body).toMatchObject({ code: 'credit_amount_invalid', details: { max: 570 } });
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'open', amountResidual: 570 });
    // the default credit: the residual (570), never "everything"
    const res = await h.call('POST', API.platform.billing.invoiceAction(c.id, 'credit'), { token: admin.token, body: { reason: 'cancel and refund' } });
    expect(res.status).toBeLessThan(500);
    await settleOps();
    expect(h.odoo.fake.invoices.get(c.ref)!.credit_notes.map((x) => x.amount_total)).toEqual([570]);
    expect(h.odoo.fake.invoices.get(c.ref)!.payment_state).toBe('paid'); // Odoo: 570 money + 570 credit note
    expect((await h.subscriptionOf(c.subscriptionId)).currentPeriodEnd).toBe(before);
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'open', reconcileStatus: 'mismatch' });
    const inv = (await invoiceById(platformDb(), c.id))!;
    expect((await alert('billing_reconcile', `odoo_paid_ecms_open:${inv.number}`))?.severity).toBe('critical');
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(0);
    // the nightly run reports it, never fixes it
    const run = await h.app.get(BillingReconciler).run();
    expect(run.mismatches).toContainEqual({ kind: 'odoo_paid_ecms_open', number: inv.number });
    expect((await h.subscriptionOf(c.subscriptionId)).currentPeriodEnd).toBe(before);
  }, 60_000);

  it('R1-F7: an accountant\'s credit note on a partly paid invoice in Odoo never extends either (apply.ts: Σ payments < total)', async () => {
    const c = await openInvoice();
    h.odoo.fake.pay(c.ref, { method: 'bank', amount: 1000 });
    h.odoo.fake.creditInOdoo(c.ref, 140); // a "discount" posted in Odoo: money 1000 + credit 140 → paid
    await settleOps();
    await h.app.get(BillingPoller).pollEvents();
    await settleOps();
    expect(h.odoo.fake.invoices.get(c.ref)!.payment_state).toBe('paid');
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'open', reconcileStatus: 'mismatch' });
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('trialing');
    // a full payment still applies (the money covers the total)
    const d = await openInvoice();
    h.odoo.fake.pay(d.ref);
    await settleOps();
    expect((await invoiceById(platformDb(), d.id))!.state).toBe('paid');
  }, 60_000);

  /** R1-F8 (FIXED, docs/BILLING.md §8): every FINISHED upsert_customer / send_notification loses its personal data after 30 days. */
  it('R1-F8: a failed upsert_customer loses its personal data after 30 days like a done one; re-queued, it is rebuilt from the current details', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, { ...details, nationalId: '29001011234567' });
    await platformDb().execute(sql`update billing_ops set state = 'failed', last_error = 'invalid_field', updated_at = now() - interval '31 days'
      where kind = 'upsert_customer' and tenant_id = ${c.tenantId}`);
    await purgeBillingTables();
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, c.tenantId), eq(saasBillingOps.kind, 'upsert_customer')));
    expect(JSON.stringify(op!.params)).not.toContain('29001011234567');
    expect(JSON.stringify(op!.params)).not.toContain('+201012345678');
    expect(op!.params).toMatchObject({ scrubbed: true });
    // a dead one too
    await platformDb().execute(sql`update billing_ops set state = 'dead', params = ${JSON.stringify({ idempotency_key: op!.opKey, phone_e164: '+201000000001' })}::jsonb,
      updated_at = now() - interval '31 days' where id = ${op!.id}`);
    await purgeBillingTables();
    expect(JSON.stringify((await worker.opById(op!.id))!.params)).not.toContain('+201000000001');
    // the same details saved again: the op runs again under its key with the data rebuilt from billing_customers
    await billing.saveDetails(c.tenantId, 1, { ...details, nationalId: '29001011234567' });
    const again = (await worker.opById(op!.id))!;
    expect(again).toMatchObject({ state: 'pending', opKey: op!.opKey });
    expect(again.params).toMatchObject({ idempotency_key: op!.opKey, national_id: '29001011234567', phone_e164: '+201012345678' });
    expect(again.params['scrubbed']).toBeUndefined();
    await settleOps();
    expect((await worker.opById(op!.id))!.state).toBe('done');
    expect(h.odoo.fake.customers.get(`ecms:test-b1:test:${c.tenantId}`)?.data['national_id']).toBe('29001011234567');
    // a scrubbed op is never sent as it is
    const [scrubbed] = await platformDb().select().from(saasBillingOps).where(eq(saasBillingOps.id, op!.id));
    await platformDb().execute(sql`update billing_ops set state = 'pending', attempts = 0, next_attempt_at = now(),
      params = ${JSON.stringify({ idempotency_key: scrubbed!.opKey, scrubbed: true })}::jsonb where id = ${op!.id}`);
    const calls = h.odoo.fake.callsOf('upsert_customer').length;
    await worker.drain();
    expect((await worker.opById(op!.id))!).toMatchObject({ state: 'failed', lastError: 'scrubbed' });
    expect(h.odoo.fake.callsOf('upsert_customer')).toHaveLength(calls);
  }, 60_000);

  it('B3 residual: a renewal paid after its whole period elapsed — applied as invoiced, past_due again with the next renewal, no restriction before a new 3-day offer', async () => {
    const lc = h.app.get(LifecycleService, { strict: false });
    const { month } = await h.prices();
    const c = await h.center({ state: 'active', currentPeriodEnd: addDays(cairoToday(), 3) });
    await billing.saveDetails(c.tenantId, 1, details);
    await platformDb().execute(sql`update subscriptions set price_id = ${month}, period = 'month', trial_ends_at = null where id = ${c.subscriptionId}`);
    await putSetting('enforcement', 'shadow', platformDb()); // nothing restricts: the renewal stays open for months
    await lc.tick(new Date());
    await settleOps();
    const [renewal] = (await platformDb().execute(sql`select id, ref::text as ref, period_end::text as pe from billing_invoices where subscription_id = ${c.subscriptionId}
      and kind = 'renewal' and state = 'open'`)).rows as { id: number; ref: string; pe: string }[];
    expect(renewal).toBeTruthy();
    // 70 days later the owner pays that renewal; enforcement is `on` by then
    const later = new Date(Date.now() + 70 * 86_400_000);
    await platformDb().execute(sql`update billing_cursor set last_ping_at = ${later}, last_ping_ok = true where id = 1`);
    await putSetting('enforcement', 'on', platformDb());
    h.odoo.fake.pay(renewal!.ref);
    await settleOps();
    let s = await h.subscriptionOf(c.subscriptionId);
    expect(s).toMatchObject({ state: 'active', currentPeriodEnd: renewal!.pe });
    // the tick: the paid period is over → past_due at once; the next renewal is issued; no restriction yet
    await lc.tick(later);
    await settleOps();
    await lc.tick(later);
    s = await h.subscriptionOf(c.subscriptionId);
    expect(s.state).toBe('past_due');
    const next = (await platformDb().execute(sql`select period_start::text as ps, state, offered_at from billing_invoices where subscription_id = ${c.subscriptionId}
      and kind = 'renewal' and id <> ${renewal!.id}`)).rows as { ps: string; state: string; offered_at: Date | null }[];
    expect(next).toEqual([{ ps: addDays(renewal!.pe, 1), state: 'open', offered_at: null }]);
    // offered now, the restriction waits 3 days
    await billing.view(c.tenantId, later);
    await lc.tick(new Date(later.getTime() + 86_400_000));
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('past_due');
    await platformDb().execute(sql`update billing_cursor set last_ping_at = ${new Date(later.getTime() + 3.1 * 86_400_000)} where id = 1`);
    await lc.tick(new Date(later.getTime() + 3.1 * 86_400_000));
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('read_only');
  }, 60_000);

  it('the doorbell secret: a callback signed with the previous secret after a rotation is refused; the poll still delivers', async () => {
    const c = await openInvoice();
    const { saveOdooCredentials } = await import('../../../src/commerce/odoo/credentials.js');
    await saveOdooCredentials({ publicKey: PUBLIC_KEY, secret: CLIENT_SECRET, callbackSecret: `${CALLBACK_SECRET}-rotated` }, platformDb());
    try {
      h.odoo.fake.pay(c.ref); // Odoo still signs with the old one
      await h.odoo.fake.settle();
      expect(h.odoo.fake.callbackAttempts.map((a) => a.status)).toEqual([401]);
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
      await h.app.get(BillingPoller).pollEvents();
      await settleOps();
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    } finally {
      await saveOdooCredentials({ publicKey: PUBLIC_KEY, secret: CLIENT_SECRET, callbackSecret: CALLBACK_SECRET }, platformDb());
    }
  }, 60_000);

  /**
   * R1-F9 (FIXED): RESTRICT_OK counted the offer's age from `offered_at` only, also while billing was off (or the kill
   * switch on, or the center outside billing.testTenantIds) and the owner had no way to pay. Now every tick forgets the
   * offers of a center that cannot pay: back on, the 3 days start over from the next reminder / page view.
   */
  it('R1-F9: billing off for 4 days, back on: no restriction before the invoice was offered again for 3 days', async () => {
    const lc = h.app.get(LifecycleService, { strict: false });
    const c = await openInvoice();
    const today = cairoToday();
    await platformDb().execute(sql`update subscriptions set state = 'past_due', trial_ends_at = ${addDays(today, -6)}::date, grace_ends_at = ${addDays(today, -1)}::date
      where id = ${c.subscriptionId}`);
    await platformDb().execute(sql`update billing_invoices set offered_at = now() - interval '5 days', pay_clicked_at = null where id = ${c.id}`);
    // billing was switched off from 4 days ago until now: the owner saw «التواصل معنا», no way to pay
    await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    expect((await billing.view(c.tenantId)).openInvoice?.payable).toBe(false);
    await lc.tick(new Date());
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('past_due');
    // switched on again now
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await h.app.get(OdooService).ping();
    await lc.tick(new Date());
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('past_due'); // today: read_only at once
  }, 60_000);

  it('R1-F10: a failed billing job never logs a query\'s parameters (the PDF link\'s token) nor keeps them in /admin/health', async () => {
    const lines: string[] = [];
    const cap = (...a: unknown[]) => lines.push(JSON.stringify(a));
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
    Logger.overrideLogger({ log: cap, error: cap, warn: cap, debug: cap, verbose: cap });
    const c = await openInvoice();
    const other = await openInvoice();
    h.odoo.fake.callbackSettings.hold = true; // the nightly run finds the payments
    h.odoo.fake.pay(c.ref);
    h.odoo.fake.pay(other.ref);
    const token = h.odoo.fake.invoices.get(c.ref)!.token;
    await platformDb().execute(sql.raw(`
      create or replace function r1_fail() returns trigger language plpgsql as $$
      begin raise exception 'r1 injected' using errcode = '40001'; end $$;
      drop trigger if exists r1_fail on billing_invoices;
      create trigger r1_fail before update on billing_invoices for each row when (new.pdf_url is distinct from old.pdf_url and new.id = ${c.id})
        execute function r1_fail();`));
    let run;
    try {
      run = await h.app.get(BillingReconciler).run();
    } finally {
      await platformDb().execute(sql`drop trigger if exists r1_fail on billing_invoices`);
    }
    // one invoice failing never ends the night: the other one is compared and fixed; the run is not clean
    expect(run).toMatchObject({ ok: false, error: 'invoices_failed:1', fixed: 1 });
    expect((await invoiceById(platformDb(), other.id))!.state).toBe('paid');
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
    expect(lines.join('\n')).toContain('invoice not compared');
    // a job whose query fails with the token as a bound parameter (a DrizzleQueryError carries it in its message)
    const jobs = h.app.get(BillingJobs);
    try {
      (jobs as unknown as { every(name: string, ms: number, fn: () => Promise<unknown>): void })
        .every('r1-fail', 10, () => platformDb().execute(sql`select ${`https://odoo.example/my/invoices/1?access_token=${token}`}::int`));
      for (let i = 0; i < 100 && !jobStatuses().find((j) => j.name === 'r1-fail')?.lastRunAt; i++) await new Promise((r) => setTimeout(r, 20));
    } finally {
      jobs.onModuleDestroy();
    }
    const status = jobStatuses().find((j) => j.name === 'r1-fail');
    expect(status?.ok).toBe(false); // it did fail…
    expect(lines.join('\n')).toContain('billing job failed');
    expect(lines.join('\n')).not.toContain(token); // …without the token
    expect(lines.join('\n')).not.toMatch(/access_token/);
    expect(status?.error ?? '').not.toMatch(/access_token/);
  }, 60_000);

  it('R1-F10: a failed renewal never logs the owner\'s phone / details (the upsert_customer op\'s parameters)', async () => {
    const lines: string[] = [];
    const cap = (...a: unknown[]) => lines.push(JSON.stringify(a));
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']);
    Logger.overrideLogger({ log: cap, error: cap, warn: cap, debug: cap, verbose: cap });
    const { month } = await h.prices();
    // no billing details: the renewal makes them out of the center's names and the owner's phone (an upsert_customer op)
    const c = await h.center({ state: 'active', currentPeriodEnd: addDays(cairoToday(), 3), phone: '01077788899' });
    await platformDb().execute(sql`update subscriptions set price_id = ${month}, period = 'month', trial_ends_at = null where id = ${c.subscriptionId}`);
    await platformDb().execute(sql.raw(`
      create or replace function r1_fail() returns trigger language plpgsql as $$
      begin raise exception 'r1 injected' using errcode = '40001'; end $$;
      drop trigger if exists r1_fail on billing_ops;
      create trigger r1_fail before insert on billing_ops for each row when (new.kind = 'upsert_customer') execute function r1_fail();`));
    try {
      await h.app.get(LifecycleService, { strict: false }).tick(new Date());
    } finally {
      await platformDb().execute(sql`drop trigger if exists r1_fail on billing_ops`);
    }
    const text = lines.join('\n');
    expect(text).toContain('renewal failed');
    expect(text).not.toContain('+201077788899');
    expect(text).not.toContain('01077788899');
  }, 60_000);
  /* ------------------------------------------------------------------ the review's cheap Low / Info items */

  it('R1 low: a cancel waiting on a create_invoice that gave up (dead) ends dead with an alert, never deferred forever; «مزامنة» brings both back', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    h.odoo.fake.faults.push({ callname: 'create_invoice', kind: 'http500', applied: false, times: 50 });
    await billing.checkout(c.tenantId, 1, 'month').catch(() => undefined);
    for (let i = 0; i < 10; i++) {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
    }
    const [create] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, c.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    expect(create!.state).toBe('dead');
    const inv = (await invoiceById(platformDb(), create!.invoiceId!))!;
    const cancel = await h.call('POST', API.platform.billing.invoiceAction(inv.id, 'cancel'), { token: admin.token, body: { reason: 'wrong period' } });
    expect(cancel.status).toBe(200);
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, inv.id), eq(saasBillingOps.kind, 'cancel_invoice')));
    expect(await worker.opById(op!.id)).toMatchObject({ state: 'dead', lastError: 'create_invoice_dead' });
    expect((await alert('billing_op_dead', `cancel_invoice:${inv.ref}`))?.severity).toBe('critical');
    // Odoo is fine again: «مزامنة» re-queues both, the create first, then the cancel reaches Odoo
    h.odoo.fake.faults = [];
    expect((await h.call('POST', API.platform.billing.invoiceAction(inv.id, 'resync'), { token: admin.token, body: { reason: 'Odoo is back' } })).status).toBe(200);
    await settleOps();
    expect((await invoiceById(platformDb(), inv.id))!).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    expect(h.odoo.fake.invoices.get(inv.ref)!.state).toBe('cancel');
  }, 60_000);

  it('R1 low: a lock void Odoo refuses because money was received (a partial payment) raises an alert for a human', async () => {
    const c = await openInvoice();
    h.odoo.fake.pay(c.ref, { method: 'bank', amount: 500 });
    expect((await h.call('POST', API.platform.billing.invoiceAction(c.id, 'resync'), { token: admin.token, body: { reason: 'pull' } })).status).toBe(200);
    expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'open', amountResidual: 640 });
    const { SaasInvoiceIssuerService } = await import('../../../src/commerce/billing/issuer.js');
    const { runInPlatformTx } = await import('../../../src/core/tenancy/tenant-context.js');
    expect(await runInPlatformTx((tx) => h.app.get(SaasInvoiceIssuerService).void(c.id, 'lock', 'system', tx), platformDb())).toBe('queued');
    await settleOps();
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
    const inv = (await invoiceById(platformDb(), c.id))!;
    const a = await alert('billing_refund_manual', inv.number);
    expect(a).toMatchObject({ severity: 'critical', details: { why: 'void_refused_money_received', reason: 'lock', received: 500 } });
  }, 60_000);

  it('R1 low: a flood of forged doorbells keeps a bounded count and does not write an alert per request', async () => {
    const { DoorbellService } = await import('../../../src/commerce/billing/doorbell.js');
    const doorbell = h.app.get(DoorbellService);
    const raw = Buffer.from('{"event_id":"x"}');
    const ts = String(Math.floor(Date.now() / 1000));
    for (let i = 0; i < 260; i++) {
      await doorbell.receive({ 'x-ecms-event-id': `e${i}`, 'x-ecms-timestamp': ts, 'x-ecms-signature': 'v1=00' }, raw).catch(() => undefined);
    }
    expect((doorbell as unknown as { forgedAt: number[] }).forgedAt.length).toBeLessThanOrEqual(200);
    const a = await alert('billing_callback_forged', 'invalid_signature');
    expect(a?.severity).toBe('critical');
    expect(a!.count).toBeLessThan(220);
  }, 60_000);
});
