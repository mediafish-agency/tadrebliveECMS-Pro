/**
 * The money path end to end with B3's REAL SubscriptionPaymentSink (B1's harness: a throw-away platform DB, the fake
 * Odoo behind its HTTP control endpoints, the real Nest app whose doorbell the fake's SIGNED callbacks reach over
 * HTTP, real center databases with their owners). Nothing is short-circuited: the worker wakes itself (autoWake) and
 * the lifecycle's post-commit kicks run (the `subscription.*` notification lands in the center's database):
 *  - «الاشتراك الآن» → the fake's /__pay → callback → doorbell → pull → apply → sink → active (the period as invoiced,
 *    from the trial end + 1), tenants.access, `subscription.paid` to the owner once, GET /api/subscription;
 *  - a renewal issued by the lifecycle tick (T-7), offered by the DELIVERED «invoice_issued» reminder (offered_at), paid
 *    at Fawry while the callbacks arrive duplicated and newest first, the owner's return page pulls at the same time,
 *    and the flush is repeated → ONE `paid` event, ONE extension, ONE payment row; a replayed sink call changes nothing;
 *  - POST /api/subscription/cancel (B3's route): the owner only, validated, cancel / keep, refused without a paid period.
 */
import { eventually, startBillingHarness } from '../harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday, type SaasCheckoutResponse, type SaasInvoiceRefreshResponse } from '@ecms/shared';
import { invoiceByRef } from '../../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleKicks } from '../../../src/commerce/lifecycle/kicks.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { LifecyclePaymentSink } from '../../../src/commerce/lifecycle/payment-sink.js';
import { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import type { CenterSubscriptionViewB3 } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import { saasBillingEvents, saasPayments, subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour Center', phone: '01012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar',
};

describe.skipIf(!h.up)('B3 money flow end to end (HTTP, signed callbacks, the real sink)', () => {
  let worker: BillingWorker;
  let kicks: LifecycleKicks;
  const today = cairoToday();

  /** a control endpoint of the fake Odoo (docs/ODOO-ECMS-API.md §13), over HTTP */
  const fakeCtl = async (path: string, body: unknown = {}) => {
    const r = await fetch(`http://127.0.0.1:${h.odoo.port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(r.status, path).toBe(200);
    return r.json() as Promise<unknown>;
  };
  /** the worker's due ops, then any op a timeout put on a backoff (a slow machine): runNow ignores the backoff */
  const drainAll = async () => {
    await worker.drain();
    const r = await platformDb().execute(sql`select id from billing_ops where state in ('pending', 'in_doubt') order by next_attempt_at, id`);
    const ids = (r.rows as { id: number }[]).map((x) => Number(x.id));
    if (ids.length) await worker.runNow(ids, 10_000);
  };
  /** every callback in flight answered, the worker's due ops done, the post-commit kicks finished */
  const quiet = async () => {
    await h.odoo.fake.settle();
    await drainAll();
    await kicks.idle();
  };
  const sub = (id: number) => h.subscriptionOf(id);
  const events = (subscriptionId: number, kind: string) => platformDb().select().from(subscriptionEvents)
    .where(and(eq(subscriptionEvents.subscriptionId, subscriptionId), eq(subscriptionEvents.kind, kind))).orderBy(subscriptionEvents.id);
  const access = async (tenantId: number) => (await platformDb().select({ a: tenants.access }).from(tenants).where(eq(tenants.id, tenantId)))[0]!.a;
  /** the owner's `subscription.*` notifications in the center's database (kind, dedupe key, receipts) */
  const ownerNotes = async (tenantId: number) => {
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, tenantId));
    return withClient(t!.dbName, 'b3-test', async (c) => (await c.query<{ kind: string; dedupe_key: string; link: string; receipts: number; params: Record<string, unknown> }>(
      `select n.kind, n.dedupe_key, n.link, n.params, (select count(*)::int from notification_receipts r where r.notification_id = n.id) as receipts
         from notifications n where n.kind like 'subscription.%' order by n.id`)).rows);
  };

  beforeAll(async () => {
    worker = h.app.get(BillingWorker);
    worker.autoWake = true;
    kicks = h.app.get(LifecycleKicks);
    kicks.enabled = true;
    await h.prices();
    await h.enableBilling();
    await putSetting('enforcement', 'on', platformDb());
  }, 60_000);

  afterAll(async () => {
    kicks.enabled = false;
    await kicks.idle();
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await h.app.get(OdooService).ping();
  });

  it('«الاشتراك الآن» → /__pay → signed callback → pull → apply → the real sink → active from the trial end + 1; the owner is told once', async () => {
    const c = await h.provisionCenter('01033300011');
    const s0 = await sub(c.subscriptionId);
    expect(s0.state).toBe('trialing');
    const T = s0.trialEndsAt!;
    const as = { host: c.host, token: c.ownerToken };
    expect((await h.call('PUT', API.saas.subscriptionBilling.details, { ...as, body: details })).status).toBe(200);
    const co = await h.call<SaasCheckoutResponse>('POST', API.saas.subscriptionBilling.checkout, { ...as, body: { period: 'month' } });
    expect(co.status).toBe(200);
    expect(co.body.invoice).toMatchObject({ state: 'open', kind: 'initial', periodStart: addDays(T, 1), amountGross: 1140 });
    const ref = co.body.invoice.ref;
    const before = await h.call<CenterSubscriptionViewB3>('GET', API.saas.subscription, as);
    expect(before.body).toMatchObject({ state: 'trialing', access: 'full', billingEnabled: true, cancellable: false, currentPeriodStart: null });

    // the payer pays on Odoo's page; Odoo rings the doorbell (signed, over HTTP); the worker pulls and applies
    await fakeCtl('/__pay', { ref, method: 'card' });
    await eventually(async () => {
      await h.odoo.fake.settle();
      await drainAll();
      return (await sub(c.subscriptionId)).state === 'active';
    });
    await quiet();

    const periodEnd = saasPeriodEnd(addDays(T, 1), 'month');
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', currentPeriodStart: addDays(T, 1), currentPeriodEnd: periodEnd, period: 'month', trialEndsAt: T, graceEndsAt: null, cancelAtPeriodEnd: false,
    });
    expect(await access(c.tenantId)).toBe('full');
    expect(h.sink.paid).toEqual([expect.objectContaining({ ref, kind: 'initial', amountTotal: 1140, periodStart: addDays(T, 1), periodEnd })]);
    const inv = (await invoiceByRef(platformDb(), ref))!;
    expect(inv.state).toBe('paid');
    const ev = await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.invoiceRef, ref));
    expect(ev.filter((e) => e.source === 'callback' && e.eventId).map((e) => e.type)).toContain('invoice.paid');
    expect(ev.filter((e) => e.type === 'pull' && e.outcome === 'applied')).toHaveLength(1);
    expect((await events(c.subscriptionId, 'paid')).map((e) => e.details)).toEqual([expect.objectContaining({ invoiceId: inv.id, applied: true, reactivated: false })]);

    // the post-commit kick told the owner (in the center's database), once; the tick finds nothing more to send
    const notes = await ownerNotes(c.tenantId);
    expect(notes.filter((n) => n.kind === 'subscription.paid')).toEqual([
      expect.objectContaining({ dedupe_key: `sub:paid:${inv.id}`, link: '/subscription', receipts: 1, params: expect.objectContaining({ amount: 1140, periodEnd }) }),
    ]);
    expect((await events(c.subscriptionId, 'reminder_sent')).map((e) => e.details)).toEqual([expect.objectContaining({ key: `paid:${inv.id}`, inApp: true })]);
    expect(await h.app.get(SubscriptionReminders).forSubscription(c.subscriptionId)).toBe(0);

    const after = await h.call<CenterSubscriptionViewB3>('GET', API.saas.subscription, as);
    expect(after.body).toMatchObject({ state: 'active', access: 'full', currentPeriodStart: addDays(T, 1), currentPeriodEnd: periodEnd, cancellable: true, nextPeriod: null });
  }, 90_000);

  it('a renewal (tick, T-7), offered by the DELIVERED reminder, paid at Fawry with duplicated, reordered callbacks and a racing return page → ONE extension', async () => {
    const c = await h.provisionCenter('01033300012');
    const as = { host: c.host, token: c.ownerToken };
    expect((await h.call('PUT', API.saas.subscriptionBilling.details, { ...as, body: details })).status).toBe(200);
    // a paid monthly period ending in 5 days (the renewal is due: T-7)
    const E = addDays(today, 5);
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set state = 'active', trial_ends_at = null, price_id = ${prices.month}, period = 'month',
      current_period_start = ${addDays(E, -29)}::date, current_period_end = ${E}::date where id = ${c.subscriptionId}`);
    await eventually(async () => (await platformDb().execute(sql`select 1 from billing_customers where tenant_id = ${c.tenantId} and synced_at is not null`)).rows.length > 0);

    // the lifecycle tick issues it; the worker creates it in Odoo; the next tick's reminder offers it (delivered → offered_at)
    const lifecycle = h.app.get(LifecycleService);
    expect((await lifecycle.tick()).renewals).toBe(1);
    const [issued] = await events(c.subscriptionId, 'invoice_issued');
    const invoiceId = Number(issued!.details['invoiceId']);
    await eventually(async () => {
      await drainAll();
      return (await platformDb().execute(sql`select 1 from billing_invoices where id = ${invoiceId} and state = 'open'`)).rows.length > 0;
    });
    await lifecycle.tick();
    await quiet();
    const open = (await platformDb().execute(sql`select ref::text as ref, period_start::text as ps, period_end::text as pe, due_date::text as due, offered_at
      from billing_invoices where id = ${invoiceId}`)).rows[0] as { ref: string; ps: string; pe: string; due: string; offered_at: Date | null };
    expect(open).toMatchObject({ ps: addDays(E, 1), pe: saasPeriodEnd(addDays(E, 1), 'month'), due: addDays(E, 1) });
    expect(open.offered_at).not.toBeNull();
    expect((await ownerNotes(c.tenantId)).map((n) => n.kind)).toContain('subscription.invoice_issued');
    expect(await lifecycle.tick()).toMatchObject({ renewals: 0 }); // restart-safe: nothing issued twice

    // Odoo: a Pay-at-Fawry reference, then the payment — callbacks held, then delivered duplicated and newest first
    await fakeCtl('/__callbacks', { duplicate: true, reorder: true, hold: true });
    await fakeCtl('/__pending', { ref: open.ref, method: 'pay_at_fawry', reference: '9100200300' });
    await fakeCtl('/__pay', { ref: open.ref, method: 'pay_at_fawry' });
    // the owner's return page pulls at the same moment the doorbell rings (twice)
    const [refresh] = await Promise.all([
      h.call<SaasInvoiceRefreshResponse>('POST', API.saas.subscriptionBilling.refresh(open.ref), as),
      fakeCtl('/__callbacks/flush'),
      fakeCtl('/__callbacks/flush'),
    ]);
    expect(refresh.status).toBe(200);
    await eventually(async () => {
      await h.odoo.fake.settle();
      await drainAll();
      return (await sub(c.subscriptionId)).currentPeriodEnd === open.pe;
    });
    await quiet();
    await fakeCtl('/__callbacks/flush'); // nothing held any more
    await quiet();

    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', currentPeriodStart: open.ps, currentPeriodEnd: open.pe, priceId: prices.month });
    expect((await events(c.subscriptionId, 'paid')).filter((e) => e.details['invoiceId'] === invoiceId)).toHaveLength(1);
    expect((await events(c.subscriptionId, 'period_extended')).filter((e) => e.details['invoiceId'] === invoiceId)).toHaveLength(1);
    expect(h.sink.paid.filter((p) => p.invoiceId === invoiceId)).toHaveLength(1);
    expect(await platformDb().select().from(saasPayments).where(eq(saasPayments.invoiceId, invoiceId))).toHaveLength(1);
    expect(h.odoo.fake.callbackAttempts.length).toBeGreaterThanOrEqual(4); // pending + paid, each twice
    expect((await ownerNotes(c.tenantId)).filter((n) => n.kind === 'subscription.paid')).toHaveLength(1);

    // a late replay of the same facts (a second worker, a reconciliation) changes nothing
    const version = (await sub(c.subscriptionId)).version;
    await runInPlatformTx((tx) => h.app.get(LifecyclePaymentSink).onInvoicePaid(h.sink.paid.find((p) => p.invoiceId === invoiceId)!, tx));
    expect((await sub(c.subscriptionId)).version).toBe(version);
  }, 120_000);

  it('POST /api/subscription/cancel: the owner only, validated; cancel at the period end and keep; refused during a trial', async () => {
    const c = await h.provisionCenter('01033300013');
    const as = { host: c.host, token: c.ownerToken };
    const url = API.saas.subscriptionBilling.cancel;
    // a trial has no paid period to cancel
    const trial = await h.call<{ code: string; details: { why: string } }>('POST', url, { ...as, body: { cancel: true } });
    expect(trial.status).toBe(409);
    expect(trial.body).toMatchObject({ code: 'subscription_override_invalid', details: { why: 'not_active' } });

    await platformDb().execute(sql`update subscriptions set state = 'active', trial_ends_at = null, period = 'month', current_period_start = ${addDays(today, -10)}::date,
      current_period_end = ${addDays(today, 20)}::date where id = ${c.subscriptionId}`);
    expect((await h.call('POST', url, { host: c.host, body: { cancel: true } })).status).toBe(401);
    const staff = await h.call<{ code: string }>('POST', url, { host: c.host, token: c.staffToken, body: { cancel: true } });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('owner_only');
    expect((await h.call('POST', url, { ...as, body: { cancel: 'yes' } })).status).toBe(422);
    expect((await h.call('POST', url, { ...as, body: {} })).status).toBe(422);

    const cancelled = await h.call<CenterSubscriptionViewB3>('POST', url, { ...as, body: { cancel: true, reason: 'نغلق في الصيف' } });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ state: 'active', cancelAtPeriodEnd: true, cancellable: false, currentPeriodEnd: addDays(today, 20) });
    expect((await h.call('POST', url, { ...as, body: { cancel: true } })).status).toBe(200); // idempotent
    const kept = await h.call<CenterSubscriptionViewB3>('POST', url, { ...as, body: { cancel: false } });
    expect(kept.body).toMatchObject({ state: 'active', cancelAtPeriodEnd: false, cancellable: true });
    const notes = (await events(c.subscriptionId, 'note')).map((e) => [e.reason, e.actor]);
    expect(notes).toEqual([['cancel_at_period_end', `owner:${c.ownerId}`], ['cancel_withdrawn', `owner:${c.ownerId}`]]);
    expect(await access(c.tenantId)).toBe('full');
  }, 90_000);
});
