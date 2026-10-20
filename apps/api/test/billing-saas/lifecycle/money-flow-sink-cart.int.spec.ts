/**
 * The cart money path end to end with B3's REAL SubscriptionPaymentSink (the cart variant of money-flow-sink;
 * docs/CART-PAYMENTS-PLAN.md §B.6): the cart harness, the fake Odoo v1.2 behind its HTTP control endpoints, the real
 * Nest app whose doorbell the fake's SIGNED callbacks reach over HTTP, real center databases with their owners. Nothing
 * is short-circuited: the worker wakes itself and the lifecycle's post-commit kicks run.
 *  - a renewal ORDER offered by the lifecycle tick (T-7) as a local draft — no Odoo call —, offered to the owner by the
 *    DELIVERED `renewal_due:o<id>` reminder (billing_orders.offered_at), then «الاستمرار إلى الدفع» over HTTP (create_order),
 *    a Pay-at-Fawry reference (its `reference_issued:o<id>:<expiry>` reminder), paid at a kiosk while the callbacks arrive
 *    duplicated and newest first and the result page polls → ONE `paid` event (with the order), ONE extension, ONE mirror
 *    invoice; the owner told once; a replayed sink call changes nothing;
 *  - a trial paid through an order: active from trial_ends_at; GET /api/subscription.
 */
import { startCartHarness } from '../orders/order-harness.js';
import { eventually } from '../harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday, type CenterSubscriptionView, type SaasOrderView, type SaasPayStep } from '@ecms/shared';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { orderById, orderByRef } from '../../../src/commerce/billing/orders/order-rows.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleKicks } from '../../../src/commerce/lifecycle/kicks.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { LifecyclePaymentSink } from '../../../src/commerce/lifecycle/payment-sink.js';
import { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import { saasPayments, subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour Center', phone: '01012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar',
};

describe.skipIf(!h.up)('B3 cart money flow end to end (HTTP, signed callbacks, the real sink)', () => {
  let worker: BillingWorker;
  let kicks: LifecycleKicks;
  const today = cairoToday();

  const fakeCtl = async (path: string, body: unknown = {}) => {
    const r = await fetch(`http://127.0.0.1:${h.odoo.port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(r.status, path).toBe(200);
    return r.json() as Promise<unknown>;
  };
  const drainAll = async () => {
    await worker.drain();
    const r = await platformDb().execute(sql`select id from billing_ops where state in ('pending', 'in_doubt') order by next_attempt_at, id`);
    const ids = (r.rows as { id: number }[]).map((x) => Number(x.id));
    if (ids.length) await worker.runNow(ids, 10_000);
  };
  const quiet = async () => {
    await h.odoo.fake.settle();
    await drainAll();
    await kicks.idle();
  };
  const sub = (id: number) => h.subscriptionOf(id);
  const events = (subscriptionId: number, kind: string) => platformDb().select().from(subscriptionEvents)
    .where(and(eq(subscriptionEvents.subscriptionId, subscriptionId), eq(subscriptionEvents.kind, kind))).orderBy(subscriptionEvents.id);
  const ownerNotes = async (tenantId: number) => {
    const [tn] = await platformDb().select().from(tenants).where(eq(tenants.id, tenantId));
    return withClient(tn!.dbName, 'b3-test', async (c) => (await c.query<{ kind: string; dedupe_key: string; params: Record<string, unknown> }>(
      `select n.kind, n.dedupe_key, n.params from notifications n where n.kind like 'subscription.%' order by n.id`)).rows);
  };

  beforeAll(async () => {
    await t.boot();
    worker = h.app.get(BillingWorker);
    worker.autoWake = true;
    kicks = h.app.get(LifecycleKicks);
    kicks.enabled = true;
    await putSetting('enforcement', 'on', platformDb());
  }, 60_000);

  afterAll(async () => {
    kicks.enabled = false;
    await kicks.idle();
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    worker.autoWake = true;
    await h.app.get(OdooService).ping();
  });

  it('a renewal order (tick T-7, a draft: no Odoo call), offered by the DELIVERED renewal_due reminder, paid by reference with duplicated, reordered callbacks → ONE extension', async () => {
    const c = await h.provisionCenter('01033300031');
    const as = { host: c.host, token: c.ownerToken };
    expect((await h.call('PUT', API.saas.subscriptionBilling.details, { ...as, body: details })).status).toBe(200);
    const E = addDays(today, 5);
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set state = 'active', trial_ends_at = null, price_id = ${prices.month}, period = 'month',
      current_period_start = ${addDays(E, -29)}::date, current_period_end = ${E}::date where id = ${c.subscriptionId}`);
    await eventually(async () => (await platformDb().execute(sql`select 1 from billing_customers where tenant_id = ${c.tenantId} and synced_at is not null`)).rows.length > 0);

    // the tick offers the renewal as a draft order — and, in the same tick, the reminder about it is delivered
    const calls = h.odoo.fake.callsOf().length;
    const lifecycle = h.app.get(LifecycleService);
    expect((await lifecycle.tick()).renewals).toBe(1);
    await quiet();
    const [offered] = (await events(c.subscriptionId, 'note')).filter((e) => e.reason === 'order_offered');
    const orderId = Number(offered!.details['orderId']);
    const draft = (await orderById(platformDb(), orderId))!;
    expect(draft).toMatchObject({ state: 'draft', kind: 'renewal', periodStart: addDays(E, 1), dueDate: addDays(E, 1) });
    expect(h.odoo.fake.callsOf().filter((x) => x.callname !== 'send_notification').length).toBe(calls);
    expect(draft.offeredAt).not.toBeNull();
    const sent = (await events(c.subscriptionId, 'reminder_sent')).map((e) => e.details);
    expect(sent).toEqual([expect.objectContaining({ key: `renewal_due:o${orderId}`, kind: 'subscription.renewal_due', inApp: true, offer: 'order', orderId })]);
    expect((await ownerNotes(c.tenantId)).filter((n) => n.kind === 'subscription.renewal_due')).toEqual([
      expect.objectContaining({ dedupe_key: `sub:renewal_due:o${orderId}`, params: expect.objectContaining({ orderNo: draft.number, amount: 1140, dueDate: addDays(E, 1) }) }),
    ]);
    expect(await lifecycle.tick()).toMatchObject({ renewals: 0 });

    // «الاستمرار إلى الدفع» (HTTP): the SAME order is created in Odoo; «إصدار الرقم المرجعي»
    const created = await h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { ...as, body: { period: 'month' } });
    expect(created.status).toBe(200);
    expect(created.body.order).toMatchObject({ ref: draft.ref, state: 'awaiting_payment', kind: 'renewal' });
    const step = await h.call<SaasPayStep>('POST', API.saas.subscriptionOrders.payReference(draft.ref), as);
    expect(step.status).toBe(200);
    if (step.body.step !== 'reference') throw new Error(step.body.step);
    const reference = step.body.reference;
    // the reference reminder (in-app) — while the payment is under way nothing else about the order is announced
    expect(await h.app.get(SubscriptionReminders).forSubscription(c.subscriptionId)).toBe(1);
    const refNote = (await events(c.subscriptionId, 'reminder_sent')).map((e) => String(e.details['key'])).find((k) => k.startsWith('reference_issued:'));
    expect(refNote).toMatch(new RegExp(`^reference_issued:o${orderId}:`));

    // paid at an outlet — callbacks held, then delivered duplicated and newest first while the result page polls
    await fakeCtl('/__callbacks', { duplicate: true, reorder: true, hold: true });
    await fakeCtl('/__fawry/kiosk', { reference });
    const [poll] = await Promise.all([
      h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.poll(draft.ref), as),
      fakeCtl('/__callbacks/flush'),
      fakeCtl('/__callbacks/flush'),
    ]);
    expect(poll.status).toBe(200);
    await eventually(async () => {
      await quiet();
      return (await sub(c.subscriptionId)).currentPeriodEnd === draft.periodEnd;
    });
    await fakeCtl('/__callbacks/flush');
    await quiet();

    const paid = (await orderByRef(platformDb(), draft.ref))!;
    expect(paid.state).toBe('paid');
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', currentPeriodStart: draft.periodStart, currentPeriodEnd: draft.periodEnd, priceId: prices.month });
    expect((await events(c.subscriptionId, 'paid')).map((e) => e.details)).toEqual([expect.objectContaining({ invoiceId: paid.invoiceId, orderId, applied: true })]);
    expect((await events(c.subscriptionId, 'period_extended')).filter((e) => e.details['orderId'] === orderId)).toHaveLength(1);
    expect(h.sink.paid.filter((p) => p.orderId === orderId)).toHaveLength(1);
    expect(await platformDb().select().from(saasPayments).where(eq(saasPayments.invoiceId, paid.invoiceId!))).toHaveLength(1);
    expect((await ownerNotes(c.tenantId)).filter((n) => n.kind === 'subscription.paid')).toEqual([expect.objectContaining({ dedupe_key: `sub:paid:${paid.invoiceId}` })]);

    // a late replay of the same facts changes nothing
    const version = (await sub(c.subscriptionId)).version;
    await runInPlatformTx((tx) => h.app.get(LifecyclePaymentSink).onInvoicePaid(h.sink.paid.find((p) => p.orderId === orderId)!, tx));
    expect((await sub(c.subscriptionId)).version).toBe(version);
  }, 120_000);

  it('a trial paid through an order: active from trial_ends_at; the owner is told once; GET /api/subscription', async () => {
    const c = await h.provisionCenter('01033300032');
    const as = { host: c.host, token: c.ownerToken };
    const T = (await sub(c.subscriptionId)).trialEndsAt!;
    expect((await h.call('PUT', API.saas.subscriptionBilling.details, { ...as, body: details })).status).toBe(200);
    const created = await h.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { ...as, body: { period: 'month' } });
    expect(created.status).toBe(200);
    expect(created.body.order).toMatchObject({ kind: 'initial', periodStart: T, state: 'awaiting_payment', amountGross: 1140 });
    const ref = created.body.order.ref;
    // the shell banner's facts (integration): the mode and the live order with its amount — no invoice exists yet
    const due = await h.call<CenterSubscriptionView>('GET', API.saas.subscription, as);
    expect(due.body).toMatchObject({ mode: 'cart', cartOrder: { number: created.body.order.number, amountGross: 1140, dueDate: created.body.order.dueDate } });
    const step = await h.call<SaasPayStep>('POST', API.saas.subscriptionOrders.payReference(ref), as);
    if (step.body.step !== 'reference') throw new Error(step.body.step);
    await fakeCtl('/__fawry/kiosk', { reference: step.body.reference });
    await eventually(async () => {
      await quiet();
      return (await sub(c.subscriptionId)).state === 'active';
    });
    await quiet();
    const periodEnd = saasPeriodEnd(T, 'month');
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', currentPeriodStart: T, currentPeriodEnd: periodEnd, trialEndsAt: T });
    const o = (await orderByRef(platformDb(), ref))!;
    expect((await ownerNotes(c.tenantId)).filter((n) => n.kind === 'subscription.paid')).toEqual([
      expect.objectContaining({ dedupe_key: `sub:paid:${o.invoiceId}`, params: expect.objectContaining({ amount: 1140, periodEnd }) }),
    ]);
    const view = await h.call<CenterSubscriptionView>('GET', API.saas.subscription, as);
    expect(view.body).toMatchObject({ state: 'active', access: 'full', currentPeriodStart: T, currentPeriodEnd: periodEnd, cancellable: true, mode: 'cart', cartOrder: null });
  }, 90_000);
});
