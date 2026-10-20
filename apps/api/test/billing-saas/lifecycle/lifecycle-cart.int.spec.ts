/**
 * B3's lifecycle in CART mode (docs/CART-PAYMENTS-PLAN.md §B.6), end to end on the cart harness (a throw-away platform
 * DB, the fake Odoo v1.2 in process, the real Nest app, B3's REAL SubscriptionPaymentSink behind the recording stub).
 * The cart variant of lifecycle-states: time travels by passing `now` to the lifecycle (the Odoo ping moved along);
 * the owner's checkout and payments run at the real time. Covered:
 *  - a renewal is offered T-7 (monthly) / T-14 (yearly) as a local DRAFT order with ZERO Odoo calls, once; the owner's
 *    checkout creates it in Odoo; paid → extended from end + 1, once (the sink's `paid` event carries the order);
 *  - unpaid → past_due → read_only only with an order offer ≥ 3 days old → locked: the draft voided locally (`lock`,
 *    still no Odoo call); an order already in Odoo is cancelled through cancel_order; then a reactivation order;
 *  - RESTRICT_OK with orders: each condition alone blocks (no offer, too recent, a mismatched or Odoo-cancelled order;
 *    a live reference, a starting attempt, money in but not booked); an old card attempt does not;
 *  - the cancellation at the period end while a reference is live (payment_pending), the sweep after it expired;
 *    monthly → yearly at the renewal (the draft voided `plan_change`, re-offered yearly); founding voids the order;
 *    an override refused while a payment is pending; offers forgotten while the center cannot pay.
 */
import { startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { DEFAULT_LIFECYCLE, addDays, cairoToday } from '@ecms/shared';
import { setBillingDeploymentForTests } from '../../../src/commerce/billing/deployment.js';
import { orderById, type OrderRow } from '../../../src/commerce/billing/orders/order-rows.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { SubscriptionsService, type DueStepResult } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const LC = DEFAULT_LIFECYCLE;
const DAY = 86_400_000;

describe.skipIf(!h.up)('B3 lifecycle in cart mode (integration, orders, the real sink)', () => {
  let lifecycle: LifecycleService;
  let subs: SubscriptionsService;
  let lb: SubscriptionBilling;
  let price: { month: number; year: number };
  const today = cairoToday();
  /** a moment of a Cairo date (noon there) */
  const at = (date: string): Date => new Date(`${date}T10:00:00Z`);
  const later = (sec: number) => new Date(Date.now() + sec * 1000);

  // cart mode reads last_ping_cart_ok (the cart-mode checklist); last_ping_ok is the invoice-mode one
  const pingAt = (now: Date, ok = true) => platformDb().execute(sql`update billing_cursor set last_ping_at = ${now}, last_ping_ok = ${ok}, last_ping_cart_ok = ${ok} where id = 1`);
  /** the tick's step 1 for ONE subscription */
  const tickOne = async (id: number, now: Date, ping = true): Promise<DueStepResult[]> => {
    if (ping) await pingAt(now);
    const ctx = await lifecycle.context(now);
    const hooks = ctx.billingOn ? lb.dueHooks(ctx.lifecycle, ctx.billingReady) : undefined;
    const out: DueStepResult[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await subs.applyDueEvent(id, ctx, now, hooks);
      if (!r) break;
      out.push(r);
      if (r.kind !== 'move') break;
    }
    return out;
  };
  const sub = (id: number) => h.subscriptionOf(id);
  const access = async (tenantId: number) => (await platformDb().select({ a: tenants.access }).from(tenants).where(eq(tenants.id, tenantId)))[0]!.a;
  const events = (subscriptionId: number, kind?: string) => platformDb().select().from(subscriptionEvents)
    .where(kind ? and(eq(subscriptionEvents.subscriptionId, subscriptionId), eq(subscriptionEvents.kind, kind)) : eq(subscriptionEvents.subscriptionId, subscriptionId))
    .orderBy(subscriptionEvents.id);
  const order = async (id: number): Promise<OrderRow> => (await orderById(platformDb(), id))!;
  /** every Odoo call naming this order */
  const odooCallsOf = (ref: string) => h.odoo.fake.callsOf().filter((c) => c.data['ecms_order_ref'] === ref || (Array.isArray(c.data['refs']) && (c.data['refs'] as string[]).includes(ref)));
  const opsOf = async (orderId: number) => (await platformDb().execute(sql`select kind, state from billing_ops where order_id = ${orderId} order by id`)).rows as { kind: string; state: string }[];
  /** an active center with a paid monthly (or yearly) period ending on `end`, billing details entered (synced) */
  const paidCenter = async (end: string, period: 'month' | 'year' = 'month') => {
    const c = await t.center({ state: 'active', currentPeriodEnd: end, trialEndsAt: null });
    await platformDb().execute(sql`update subscriptions set price_id = ${price[period]}, period = ${period}, current_period_start = ${addDays(end, -27)}::date where id = ${c.subscriptionId}`);
    await t.settle();
    return c;
  };
  /** its renewal offered (a draft order) */
  const offered = async (c: { subscriptionId: number }, now: Date = new Date()) => {
    const r = await lb.renew(c.subscriptionId, now);
    if (r.kind !== 'offered') throw new Error(`renewal not offered: ${JSON.stringify(r)}`);
    return { ...r, order: await order(r.orderId) };
  };
  const offerAt = (orderId: number, when: Date) => platformDb().execute(sql`update billing_orders set offered_at = ${when} where id = ${orderId}`);
  /** the owner opens the renewal's checkout (create_order now) and takes a Pay-at-Fawry reference */
  const reference = async (c: { tenantId: number }, period: 'month' | 'year' = 'month') => {
    const view = await t.pay.create(c.tenantId, 1, period);
    const step = await t.pay.pay(c.tenantId, 1, view.order.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(`no reference: ${step.step}`);
    return { ref: view.order.ref, reference: step.reference };
  };
  const payByKiosk = async (c: { tenantId: number }, period: 'month' | 'year' = 'month') => {
    const r = await reference(c, period);
    h.odoo.fake.kioskPay(r.reference);
    await t.settle();
    return r;
  };

  beforeAll(async () => {
    await t.boot();
    lifecycle = h.app.get(LifecycleService);
    subs = h.app.get(SubscriptionsService);
    lb = h.app.get(SubscriptionBilling);
    price = await h.prices();
  }, 60_000);

  afterAll(async () => {
    setBillingDeploymentForTests(null);
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    setBillingDeploymentForTests(null);
    await putSetting('enforcement', 'on', platformDb());
    await h.app.get(OdooService).ping();
  });

  /* ------------------------------------------------------------------ renewals */

  it('renewal: offered T-7 (monthly) / T-14 (yearly) as a local draft — zero Odoo calls, no op — once; the checkout creates it; paid → extended once', async () => {
    const early = await paidCenter(addDays(today, 8));
    expect(await lb.renew(early.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });

    const E = addDays(today, 7);
    const c = await paidCenter(E);
    const calls = h.odoo.fake.callsOf().length;
    const r = await offered(c);
    expect(r).toMatchObject({ periodStart: addDays(E, 1), periodEnd: saasPeriodEnd(addDays(E, 1), 'month'), priceId: price.month });
    expect(r.order).toMatchObject({ state: 'draft', kind: 'renewal', dueDate: addDays(E, 1), expectedGross: 1140, createdBy: 'system', offeredAt: null, odooOrderId: null });
    await t.settle();
    // a renewal is a local draft: nothing was sent to Odoo, nothing was queued
    expect(h.odoo.fake.callsOf().length).toBe(calls);
    expect(odooCallsOf(r.order.ref)).toEqual([]);
    expect(await opsOf(r.orderId)).toEqual([]);
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'exists' });
    expect((await events(c.subscriptionId, 'note')).filter((e) => e.reason === 'order_offered')).toHaveLength(1);
    expect(await events(c.subscriptionId, 'invoice_issued')).toHaveLength(0);
    // the lifecycle tick's renewal step counts it and offers nothing twice
    expect(await lb.renewalCandidates(platformDb(), today, LC)).not.toContain(c.subscriptionId);

    // the owner opens the checkout: the SAME order is created in Odoo then, and paid at an outlet
    const paid = await payByKiosk(c);
    expect(paid.ref).toBe(r.order.ref);
    expect(odooCallsOf(r.order.ref).map((x) => x.callname)).toContain('create_order');
    const o = await order(r.orderId);
    expect(o.state).toBe('paid');
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', currentPeriodStart: addDays(E, 1), currentPeriodEnd: r.periodEnd });
    const [ev] = await events(c.subscriptionId, 'paid');
    expect(ev!.details).toMatchObject({ invoiceId: o.invoiceId, orderId: o.id, applied: true, kind: 'renewal', amount: 1140 });
    expect(await events(c.subscriptionId, 'period_extended')).toHaveLength(1);
    // the next renewal is not due before its own T-7
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });

    const y = await paidCenter(addDays(today, 14), 'year');
    const ry = await offered(y);
    expect(ry).toMatchObject({ periodStart: addDays(today, 15), periodEnd: saasPeriodEnd(addDays(today, 15), 'year'), priceId: price.year });
    expect(ry.order.expectedGross).toBe(11400);
    expect(await lb.renew((await paidCenter(addDays(today, 15), 'year')).subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });
  });

  it('the tick offers it (renewals counted) and nothing twice; invoice mode issues an invoice instead', async () => {
    const c = await paidCenter(addDays(today, 3));
    const r1 = await lifecycle.tick();
    expect(r1.renewals).toBeGreaterThanOrEqual(1);
    const [o] = (await platformDb().execute(sql`select id, state from billing_orders where subscription_id = ${c.subscriptionId}`)).rows as { id: number; state: string }[];
    expect(o).toMatchObject({ state: 'draft' });
    await lifecycle.tick();
    expect((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${c.subscriptionId}`)).rows[0]).toEqual({ n: 1 });
    // invoice mode (the default): a renewal invoice, no order
    await t.mode('invoice');
    const d = await paidCenter(addDays(today, 3));
    const ri = await lb.renew(d.subscriptionId);
    expect(ri.kind).toBe('issued');
    expect((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${d.subscriptionId}`)).rows[0]).toEqual({ n: 0 });
  }, 60_000);

  it('unpaid → past_due → read_only (only with an order offer ≥ 3 days) → locked: the draft voided locally (no Odoo call) → a reactivation order from the issue date', async () => {
    const E = addDays(today, -1);
    const c = await paidCenter(E);
    const r = await offered(c);
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'active', to: 'past_due' }]);
    const grace = addDays(E, 1 + LC.paidGraceDays);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'past_due', graceEndsAt: grace });
    expect(await access(c.tenantId)).toBe('full');

    const g = at(grace);
    expect(await tickOne(c.subscriptionId, at(addDays(grace, -1)))).toEqual([]);
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' }]);
    await offerAt(r.orderId, new Date(g.getTime() - 2 * DAY));
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' }]);
    await offerAt(r.orderId, new Date(g.getTime() - 3 * DAY));
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'move', from: 'past_due', to: 'read_only' }]);
    const roEnd = addDays(grace, LC.readOnlyDays);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'read_only', readOnlyEndsAt: roEnd });
    expect(await access(c.tenantId)).toBe('read_only');

    // the lock: billing_only for 30 days; the draft renewal is cancelled LOCALLY (it never reached Odoo)
    expect(await tickOne(c.subscriptionId, at(roEnd))).toEqual([{ kind: 'move', from: 'read_only', to: 'locked' }]);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'locked', lockedEndsAt: addDays(roEnd, LC.lockedDays) });
    expect(await access(c.tenantId)).toBe('billing_only');
    const [locked] = (await events(c.subscriptionId, 'state_changed')).filter((e) => e.toState === 'locked');
    expect(locked!.details).toMatchObject({ event: 'read_only_end', voids: [{ orderId: r.orderId, kind: 'renewal', result: 'queued' }] });
    expect(await order(r.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'lock' });
    expect(h.sink.voided).toEqual([expect.objectContaining({ invoiceId: null, orderId: r.orderId, reason: 'lock', kind: 'renewal' })]);
    await t.settle();
    expect(odooCallsOf(r.order.ref)).toEqual([]);
    expect(await lb.renew(c.subscriptionId, at(roEnd))).toEqual({ kind: 'skip', why: 'not_due' });

    // the owner pays a reactivation ORDER (from the issue date)
    const paid = await payByKiosk(c);
    const re = (await platformDb().execute(sql`select id, kind, period_start::text as ps from billing_orders where ref = ${paid.ref}::uuid`)).rows[0] as { id: number; kind: string; ps: string };
    expect(re).toMatchObject({ kind: 'reactivation', ps: today });
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', currentPeriodStart: today, currentPeriodEnd: saasPeriodEnd(today, 'month'), lockedEndsAt: null, readOnlyEndsAt: null, graceEndsAt: null,
    });
    expect(await access(c.tenantId)).toBe('full');
    expect((await events(c.subscriptionId, 'paid')).at(-1)!.details).toMatchObject({ kind: 'reactivation', reactivated: true, applied: true, orderId: Number(re.id) });
  });

  it('the lock cancels a renewal already created in Odoo through cancel_order (Fawry first); Odoo confirms', async () => {
    const E = addDays(today, -(LC.paidGraceDays + LC.readOnlyDays + 2));
    const c = await paidCenter(E);
    const r = await offered(c);
    await t.pay.create(c.tenantId, 1, 'month');
    expect((await order(r.orderId)).state).toBe('awaiting_payment');
    // the lock reduces access too: it waits for an offer ≥ 3 days old like read_only did
    await offerAt(r.orderId, new Date(Date.now() - 4 * DAY));
    await platformDb().execute(sql`update subscriptions set state = 'read_only', grace_ends_at = ${addDays(today, -LC.readOnlyDays - 1)}::date,
      read_only_ends_at = ${addDays(today, -1)}::date where id = ${c.subscriptionId}`);
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'read_only', to: 'locked' }]);
    expect(await opsOf(r.orderId)).toContainEqual({ kind: 'cancel_order', state: 'pending' });
    await t.settle();
    expect(await order(r.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'lock' });
    expect(t.fakeOrder(r.order.ref).state).toBe('cancelled');
    expect(h.sink.voided).toEqual([expect.objectContaining({ orderId: r.orderId, reason: 'lock' })]);
  });

  /* ------------------------------------------------------------------ RESTRICT_OK with orders */

  /** past_due after an unpaid renewal whose grace ended yesterday, the renewal ORDER live (offered 4 days ago unless told otherwise) */
  const overdue = async (o: { offered?: boolean; created?: boolean } = {}) => {
    const c = await paidCenter(addDays(today, -(LC.paidGraceDays + 2)));
    const r = await offered(c);
    if (o.created) await t.pay.create(c.tenantId, 1, 'month');
    if (o.offered !== false) await offerAt(r.orderId, new Date(Date.now() - 4 * DAY));
    return { ...c, orderId: r.orderId, ref: r.order.ref };
  };
  const restrictedBy = async (id: number, now: Date = new Date()) => (await tickOne(id, now)).at(-1);
  const attempt = (state: string, o: { reference?: string | null; expiresAt?: string | null; startedAt?: Date } = {}) => JSON.stringify({
    key: 'ecms-test-init_payment-x-1', n: 1, method: o.reference ? 'pay_at_fawry' : 'card', state, reference: o.reference ?? null, expires_at: o.expiresAt ?? null,
    error: null, needs_cvv: false, token_id: null, started_at: (o.startedAt ?? new Date()).toISOString(),
  });

  it('baseline: an order offered ≥ 3 days, no payment under way → read_only', async () => {
    const c = await overdue();
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'active', to: 'past_due' }, { kind: 'move', from: 'past_due', to: 'read_only' }]);
    expect(await access(c.tenantId)).toBe('read_only');
  });

  it('RESTRICT_OK with orders: each condition alone blocks the restriction; an old card attempt does not', async () => {
    const cases: [string, () => Promise<number>, string | null][] = [
      ['never offered', async () => (await overdue({ offered: false })).subscriptionId, 'no_way_to_pay'],
      ['offered less than 3 days ago', async () => {
        const c = await overdue();
        await offerAt(c.orderId, new Date(Date.now() - 2.5 * DAY));
        return c.subscriptionId;
      }, 'no_way_to_pay'],
      ['the order cannot be paid (amount mismatch)', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_orders set reconcile_status = 'mismatch' where id = ${c.orderId}`);
        return c.subscriptionId;
      }, 'no_way_to_pay'],
      ['no order after a paid period (the accountant cancelled it in Odoo)', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_orders set state = 'cancelled', cancel_reason = 'odoo' where id = ${c.orderId}`);
        return c.subscriptionId;
      }, 'no_way_to_pay'],
      ['a Pay-at-Fawry reference not expired', async () => {
        const c = await overdue({ created: true });
        await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
        expect((await order(c.orderId)).state).toBe('pending');
        return c.subscriptionId;
      }, 'payment_pending'],
      ['an attempt ECMS is starting (an hour ago)', async () => {
        const c = await overdue({ created: true });
        await platformDb().execute(sql`update billing_orders set attempt = ${attempt('starting')}::jsonb, pay_started_at = ${new Date(Date.now() - 3_600_000)} where id = ${c.orderId}`);
        return c.subscriptionId;
      }, 'payment_pending'],
      ['money in, booking pending (attempt done, not booked) — even started long ago', async () => {
        const c = await overdue({ created: true });
        await platformDb().execute(sql`update billing_orders set state = 'pending', attempt = ${attempt('done', { startedAt: new Date(Date.now() - 5 * 3_600_000) })}::jsonb,
          pay_started_at = ${new Date(Date.now() - 5 * 3_600_000)} where id = ${c.orderId}`);
        return c.subscriptionId;
      }, 'payment_pending'],
      ['a card attempt on its 3DS page started 3 hours ago (no reference): not a payment under way', async () => {
        const c = await overdue({ created: true });
        await platformDb().execute(sql`update billing_orders set state = 'pending', attempt = ${attempt('pending', { startedAt: new Date(Date.now() - 3 * 3_600_000) })}::jsonb,
          pay_started_at = ${new Date(Date.now() - 3 * 3_600_000)} where id = ${c.orderId}`);
        return c.subscriptionId;
      }, null],
      ['a reference that expired (pay_started_at 3 hours ago)', async () => {
        const c = await overdue({ created: true });
        await platformDb().execute(sql`update billing_orders set state = 'pending',
          attempt = ${attempt('pending', { reference: '9100200301', expiresAt: new Date(Date.now() - 60_000).toISOString(), startedAt: new Date(Date.now() - 3 * 3_600_000) })}::jsonb,
          pay_started_at = ${new Date(Date.now() - 3 * 3_600_000)} where id = ${c.orderId}`);
        return c.subscriptionId;
      }, null],
      ['billing disabled', async () => {
        const c = await overdue();
        await putSetting('billing', { enabled: false, testTenantIds: [], mode: 'cart' }, platformDb());
        return c.subscriptionId;
      }, 'billing_not_ready'],
    ];
    for (const [name, setup, reason] of cases) {
      await t.mode('cart');
      await putSetting('enforcement', 'on', platformDb());
      await h.app.get(OdooService).ping();
      const id = await setup();
      const last = await restrictedBy(id);
      if (reason) expect(last, name).toMatchObject({ kind: 'blocked', from: 'past_due', to: 'read_only', reason });
      else expect(last, name).toEqual({ kind: 'move', from: 'past_due', to: 'read_only' });
    }
  }, 180_000);

  /* ------------------------------------------------------------------ voids, the sweep, overrides */

  it('cancel while a Pay-at-Fawry reference is live: the renewal order stays (payment_pending); once it expired the sweep cancels it (`owner`) through cancel_order', async () => {
    const c = await paidCenter(addDays(today, 5));
    const r = await offered(c);
    const live = await reference(c);
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true }, lb.cancelHooks());
    const [note] = (await events(c.subscriptionId, 'note')).filter((e) => e.reason === 'cancel_at_period_end');
    expect(note!.details).toMatchObject({ billing: { voids: [{ orderId: r.orderId, result: 'payment_pending' }] } });
    expect((await order(r.orderId)).state).toBe('pending');
    // still live: the sweep leaves it
    expect(await lb.voidSweep()).toMatchObject({ queued: 0 });
    expect((await order(r.orderId)).state).toBe('pending');
    // the reference expires at Fawry; ECMS learns it (the result page / a pull): the order is payable again
    h.odoo.fake.expireReference(live.ref);
    await t.pay.poll(c.tenantId, live.ref, false, later(30));
    expect(await order(r.orderId)).toMatchObject({ state: 'awaiting_payment', attempt: { state: 'cancel' } });
    expect(await lb.voidSweep()).toMatchObject({ queued: 1 });
    await t.settle();
    expect(await order(r.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'owner' });
    expect(t.fakeOrder(live.ref).state).toBe('cancelled');
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', cancelAtPeriodEnd: true });
  });

  it('cancel at the period end voids the draft renewal (`owner`, locally); «keep» offers it again', async () => {
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const r1 = await offered(c);
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true }, lb.cancelHooks());
    expect(await order(r1.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'owner' });
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: false }, lb.cancelHooks());
    const r2 = await offered(c);
    expect(r2.orderId).not.toBe(r1.orderId);
    expect(r2.periodStart).toBe(addDays(E, 1));
  });

  it('monthly → yearly at the renewal: the draft voided (`plan_change`) and re-offered yearly; paid → yearly period and price', async () => {
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const r1 = await offered(c);
    const admin = await h.adminToken();
    const hooks = lb.overrideHooks((why) => new Error(why));
    await subs.override(c.tenantId, 'set-plan', { reason: 'طلب المالك', planCode: 'standard', period: 'year', when: 'renewal' }, admin.id, hooks);
    expect(await order(r1.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'plan_change' });
    expect(h.sink.voided).toEqual([expect.objectContaining({ orderId: r1.orderId, reason: 'plan_change', kind: 'renewal' })]);
    const r2 = await offered(c);
    expect(r2).toMatchObject({ periodStart: addDays(E, 1), periodEnd: saasPeriodEnd(addDays(E, 1), 'year'), priceId: price.year });
    expect(r2.order.expectedGross).toBe(11400);
    await payByKiosk(c, 'year');
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', period: 'year', priceId: price.year, nextPriceId: null, currentPeriodEnd: r2.periodEnd });
  });

  it('founding voids the live order (`admin`); an override is refused while a payment is pending on the order', async () => {
    const c = await paidCenter(addDays(today, 3));
    const r = await offered(c);
    const admin = await h.adminToken();
    await subs.override(c.tenantId, 'set-founding', { reason: 'مركز مؤسس', founding: true }, admin.id, lb.overrideHooks((why) => new Error(why)));
    expect(await order(r.orderId)).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    expect(await sub(c.subscriptionId)).toMatchObject({ billingMode: 'free', state: 'active', currentPeriodEnd: null });

    const d = await paidCenter(addDays(today, 3));
    const rd = await offered(d);
    await reference(d);
    await expect(subs.override(d.tenantId, 'set-founding', { reason: 'x', founding: true }, admin.id, lb.overrideHooks((why) => new Error(`refused:${why}`))))
      .rejects.toThrow('refused:payment_pending');
    expect(await sub(d.subscriptionId)).toMatchObject({ billingMode: 'invoice' });
    expect((await order(rd.orderId)).state).toBe('pending');
  });

  it('an order offer never ages while the center cannot pay: billing off / outside the test allowlist forgets billing_orders.offered_at', async () => {
    const c = await paidCenter(addDays(today, 3));
    const r = await offered(c);
    await offerAt(r.orderId, new Date(Date.now() - 4 * DAY));
    // billing usable: kept
    expect(await lb.forgetUnusableOffers(true)).toBe(0);
    expect((await order(r.orderId)).offeredAt).not.toBeNull();
    // a production deployment on ODOO_ENV=test, the center outside the allowlist
    setBillingDeploymentForTests('production');
    expect(await lb.forgetUnusableOffers(true)).toBeGreaterThanOrEqual(1);
    expect((await order(r.orderId)).offeredAt).toBeNull();
    setBillingDeploymentForTests(null);
    await offerAt(r.orderId, new Date(Date.now() - 4 * DAY));
    // billing off
    expect(await lb.forgetUnusableOffers(false)).toBeGreaterThanOrEqual(1);
    expect((await order(r.orderId)).offeredAt).toBeNull();
  });

  it('a renewal voided by the mode switch (either kind) is offered again for the same period in the new mode', async () => {
    // invoice mode: a renewal invoice; switched to cart, it is voided (`mode_switch`) — the same period as an order
    await t.mode('invoice');
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const ri = await lb.renew(c.subscriptionId);
    if (ri.kind !== 'issued') throw new Error(ri.kind);
    await t.settle();
    await platformDb().execute(sql`update billing_invoices set state = 'cancelled', cancel_reason = 'mode_switch' where id = ${ri.invoiceId}`);
    await t.mode('cart');
    const ro = await offered(c);
    expect(ro.periodStart).toBe(addDays(E, 1));
    // a human's void blocks it (the accountant cancelled the order in Odoo)
    await platformDb().execute(sql`update billing_orders set state = 'cancelled', cancel_reason = 'odoo' where id = ${ro.orderId}`);
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'exists' });
    expect(await lb.renewalCandidates(platformDb(), today, LC)).not.toContain(c.subscriptionId);
  });
});
