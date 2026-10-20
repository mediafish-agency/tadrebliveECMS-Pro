/**
 * Time travel in CART mode, one Cairo day at a time (the cart variant of lifecycle-days; docs/CART-PAYMENTS-PLAN.md
 * §B.6): the REAL lifecycle tick (timers, renewals, the void sweep, the reminders) at noon Cairo of each day for 54 days
 * over four real centers (their databases and owners: the reminders are DELIVERED in-app, and only a delivered one counts
 * as a pay offer), billing ON in cart mode, enforcement `on`, a healthy Odoo ping moved along with the clock, B1's worker
 * draining after every tick, the fake Odoo v1.2, B3's real sink, and a restart in the middle. Checked:
 *  - every transition on its exact Cairo date, exactly as with invoices (DEFAULT_LIFECYCLE): a renewal ORDER offered
 *    T-7 as a local draft (zero Odoo calls — A's order never reaches Odoo, even when the lock voids it), the period end →
 *    past_due, grace end → read_only (the delivered `renewal_due` reminder is the offer), read-only end → locked (the
 *    draft voided `lock`), 30 days → ended; a trial; a renewal paid through its order keeps the center active and the
 *    next order goes out T-7 of the NEW end; founding never moves, is never offered anything;
 *  - tenants.access always equals accessFor(state);
 *  - every reminder once, on its day, keyed on the order (`renewal_due:o<id>`, `payment_due:o<id>:before|due`).
 */
import { startCartHarness } from '../orders/order-harness.js';
import { eventually } from '../harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DEFAULT_LIFECYCLE, accessFor, addDays, cairoToday, type SubscriptionState } from '@ecms/shared';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { OrderPaymentService } from '../../../src/commerce/billing/orders/order-payment.service.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import { saasInvoices, saasOrders, subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};
const LC = DEFAULT_LIFECYCLE;
const DAYS = 54;

type Center = Awaited<ReturnType<typeof h.provisionCenter>>;

describe.skipIf(!h.up)('B3 lifecycle in cart mode, day by day (time travel, the real tick)', () => {
  const today = cairoToday();
  const day = (n: number) => addDays(today, n);
  const at = (n: number): Date => new Date(`${day(n)}T10:00:00Z`);
  const states = new Map<number, SubscriptionState[]>();
  const reminders = new Map<number, { day: number; key: string; offer: string | null; inApp: boolean }[]>();
  const accessErrors: string[] = [];
  let A: Center; // a paid month, its renewal order never paid
  let B: Center; // a paid month, its renewal order paid on day 5
  let D: Center; // a trial ending on day 7, never paid
  let F: Center; // founding
  const E = day(7);

  const worker = () => h.app.get(BillingWorker);
  const settleAll = async () => {
    const left = async () => (await platformDb().execute(sql`select id, kind, state from billing_ops
      where state in ('pending', 'in_flight', 'in_doubt') order by next_attempt_at, id`)).rows as { id: number; kind: string; state: string }[];
    try {
      await eventually(async () => {
        await h.odoo.fake.settle();
        await worker().drain();
        const ops = await left();
        if (!ops.length) return true;
        await worker().runNow(ops.map((o) => Number(o.id)), 10_000);
        return false;
      }, 60_000, 100);
    } catch (e) {
      throw new Error(`billing ops not settled: ${JSON.stringify(await left())}`, { cause: e });
    }
  };
  const subOf = (c: Center) => h.subscriptionOf(c.subscriptionId);
  const ordersOf = (c: Center) => platformDb().select().from(saasOrders).where(eq(saasOrders.subscriptionId, c.subscriptionId)).orderBy(saasOrders.id);
  const invoicesOf = (c: Center) => platformDb().select().from(saasInvoices).where(eq(saasInvoices.subscriptionId, c.subscriptionId)).orderBy(saasInvoices.id);
  const firstDayIn = (c: Center, s: SubscriptionState) => states.get(c.subscriptionId)!.indexOf(s);
  const remindersOf = (c: Center) => reminders.get(c.subscriptionId)!;
  const odooCallsOf = (ref: string) => h.odoo.fake.callsOf().filter((x) => x.data['ecms_order_ref'] === ref || (Array.isArray(x.data['refs']) && (x.data['refs'] as string[]).includes(ref)));

  beforeAll(async () => {
    await t.boot();
    const prices = await h.prices();
    await putSetting('enforcement', 'on', platformDb());
    h.resetOdoo();

    const billing = h.app.get(CenterBillingService);
    A = await h.provisionCenter('01033300041');
    B = await h.provisionCenter('01033300042');
    D = await h.provisionCenter('01033300043');
    F = await h.provisionCenter('01033300044');
    for (const c of [A, B, D]) await billing.saveDetails(c.tenantId, c.ownerId, details);
    for (const c of [A, B]) {
      await platformDb().execute(sql`update subscriptions set state = 'active', trial_ends_at = null, price_id = ${prices.month}, period = 'month',
        current_period_start = ${addDays(E, -29)}::date, current_period_end = ${E}::date where id = ${c.subscriptionId}`);
    }
    await platformDb().execute(sql`update subscriptions set trial_ends_at = ${day(7)}::date where id = ${D.subscriptionId}`);
    await platformDb().execute(sql`update subscriptions set billing_mode = 'free', state = 'active', trial_ends_at = null,
      plan_id = (select id from plans where code = 'founding') where id = ${F.subscriptionId}`);
    await settleAll();
    for (const c of [A, B, D, F]) {
      states.set(c.subscriptionId, []);
      reminders.set(c.subscriptionId, []);
    }
  }, 180_000);

  afterAll(async () => {
    await h.dropAll();
  }, 180_000);

  it(`${DAYS} days of ticks in cart mode (a restart on day 20)`, async () => {
    const all = [A, B, D, F];
    const seen = new Set<number>();
    for (let n = 0; n < DAYS; n++) {
      if (n === 20) {
        await h.restart();
        worker().autoWake = false;
      }
      const now = at(n);
      await platformDb().execute(sql`update billing_cursor set last_ping_at = ${now}, last_ping_ok = true, last_ping_cart_ok = true where id = 1`);
      await h.app.get(LifecycleService).tick(now);
      await settleAll();
      // B pays its renewal order on day 5 (three days before it is due): «الاستمرار إلى الدفع», a reference, a kiosk
      if (n === 5) {
        const pay = h.app.get(OrderPaymentService);
        const view = await pay.create(B.tenantId, B.ownerId, 'month');
        const step = await pay.pay(B.tenantId, B.ownerId, view.order.ref, { method: 'pay_at_fawry' });
        if (step.step !== 'reference') throw new Error(step.step);
        h.odoo.fake.kioskPay(step.reference);
        await settleAll();
        await eventually(async () => (await subOf(B)).currentPeriodEnd !== E);
      }
      for (const c of all) {
        const s = await subOf(c);
        states.get(c.subscriptionId)!.push(s.state);
        const [tn] = await platformDb().select({ access: tenants.access }).from(tenants).where(eq(tenants.id, c.tenantId));
        if (tn!.access !== accessFor(s.state)) accessErrors.push(`day ${n} ${c.slug}: ${s.state} with access ${tn!.access}`);
      }
      const sent = await platformDb().select().from(subscriptionEvents).where(and(
        inArray(subscriptionEvents.subscriptionId, all.map((c) => c.subscriptionId)), eq(subscriptionEvents.kind, 'reminder_sent')));
      for (const e of sent) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        reminders.get(e.subscriptionId)!.push({ day: n, key: String(e.details['key']), offer: (e.details['offer'] as string | null) ?? null, inApp: e.details['inApp'] === true });
      }
    }
    expect(accessErrors).toEqual([]);
  }, 600_000);

  it('A — renewal order unpaid: offered T-7 as a draft (never sent to Odoo), past_due, read_only, locked (voided locally), ended — the invoice dates exactly', async () => {
    const graceEnd = 8 + LC.paidGraceDays;
    const roEnd = graceEnd + LC.readOnlyDays;
    const lockedEnd = roEnd + LC.lockedDays;
    expect(firstDayIn(A, 'past_due')).toBe(8);
    expect(firstDayIn(A, 'read_only')).toBe(graceEnd);
    expect(firstDayIn(A, 'locked')).toBe(roEnd);
    expect(firstDayIn(A, 'ended')).toBe(lockedEnd);
    expect(await subOf(A)).toMatchObject({ state: 'ended', currentPeriodEnd: E, graceEndsAt: day(graceEnd), readOnlyEndsAt: day(roEnd), lockedEndsAt: day(lockedEnd) });
    // one renewal ORDER over 54 ticks and a restart, offered on day 0 (T-7), voided at the lock — no invoice at all
    const ord = await ordersOf(A);
    expect(ord.map((o) => [o.kind, o.periodStart, o.dueDate, o.state, o.cancelReason])).toEqual([['renewal', day(8), day(8), 'cancelled', 'lock']]);
    expect(ord[0]!.offeredAt).not.toBeNull();
    expect(ord[0]!.odooOrderId).toBeNull();
    expect(odooCallsOf(ord[0]!.ref)).toEqual([]);
    expect(await invoicesOf(A)).toEqual([]);
    const o = ord[0]!.id;
    expect(remindersOf(A).map((r) => [r.day, r.key])).toEqual([
      [0, `renewal_due:o${o}`],
      [5, `payment_due:o${o}:before`],
      [8, `payment_due:o${o}:due`],
      [11, `past_due:${E}`],
      [graceEnd, `read_only:${day(roEnd)}`],
      [roEnd, `locked:${day(lockedEnd)}`],
    ]);
    expect(remindersOf(A).every((r) => r.inApp)).toBe(true);
    // the delivered «renewal_due» is the offer RESTRICT_OK waited for
    expect(remindersOf(A)[0]!.offer).toBe('order');
    const [tn] = await platformDb().select().from(tenants).where(eq(tenants.id, A.tenantId));
    const notes = await withClient(tn!.dbName, 'b3-test', async (c) => (await c.query<{ kind: string }>(`select kind from notifications where kind like 'subscription.%' order by id`)).rows);
    expect(notes.map((x) => x.kind)).toEqual([
      'subscription.renewal_due', 'subscription.renewal_due', 'subscription.renewal_due', 'subscription.past_due', 'subscription.read_only', 'subscription.locked',
    ]);
  });

  it('B — renewal order paid on day 5: active throughout, extended once, the next order T-7 of the new end, then the same dunning', async () => {
    const E2 = saasPeriodEnd(day(8), 'month');
    const e2 = Math.round((Date.parse(E2) - Date.parse(today)) / 86_400_000);
    const st = states.get(B.subscriptionId)!;
    expect(st.slice(0, e2 + 1).every((s) => s === 'active')).toBe(true);
    expect(firstDayIn(B, 'past_due')).toBe(e2 + 1);
    expect(firstDayIn(B, 'read_only')).toBe(e2 + 1 + LC.paidGraceDays);
    const bLock = e2 + 1 + LC.paidGraceDays + LC.readOnlyDays;
    expect(firstDayIn(B, 'locked')).toBe(bLock < DAYS ? bLock : -1);
    const ord = await ordersOf(B);
    expect(ord.map((o) => [o.kind, o.periodStart, o.state, o.cancelReason])).toEqual([
      ['renewal', day(8), 'paid', null],
      ['renewal', addDays(E2, 1), ...(bLock < DAYS ? ['cancelled', 'lock'] : ['draft', null])],
    ]);
    // the second order was offered on its own T-7
    const [, second] = ord;
    const offeredOn = remindersOf(B).find((r) => r.key === `renewal_due:o${second!.id}`)!.day;
    expect(offeredOn).toBe(e2 - 7);
    // the paid order wrote ONE mirror invoice and ONE extension
    const inv = await invoicesOf(B);
    expect(inv.map((i) => [i.state, i.orderId])).toEqual([['paid', ord[0]!.id]]);
    expect(await platformDb().select().from(subscriptionEvents).where(and(eq(subscriptionEvents.subscriptionId, B.subscriptionId), eq(subscriptionEvents.kind, 'period_extended')))).toHaveLength(1);
    expect((await subOf(B)).currentPeriodEnd).toBe(E2);
    const keys = remindersOf(B).map((r) => r.key);
    expect(keys).toContain(`paid:${inv[0]!.id}`);
    expect(keys.filter((k) => k.startsWith('payment_due:'))).toEqual([`payment_due:o${ord[0]!.id}:before`, `payment_due:o${second!.id}:before`, `payment_due:o${second!.id}:due`]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('D — a trial in cart mode: the same reminders and dates as with invoices; F — founding never moves, never offered', async () => {
    const graceEnd = 7 + LC.trialGraceDays;
    const roEnd = graceEnd + LC.readOnlyDays;
    const lockedEnd = roEnd + LC.lockedDays;
    expect(firstDayIn(D, 'past_due')).toBe(7);
    expect(firstDayIn(D, 'read_only')).toBe(graceEnd);
    expect(firstDayIn(D, 'locked')).toBe(roEnd);
    expect(firstDayIn(D, 'ended')).toBe(lockedEnd);
    expect(remindersOf(D).map((r) => [r.day, r.key, r.offer])).toEqual([
      [0, `trial_ending:${day(7)}:7`, 'trial'],
      [4, `trial_ending:${day(7)}:3`, 'trial'],
      [6, `trial_ending:${day(7)}:1`, 'trial'],
      [7, `trial_ended:${day(7)}`, 'trial'],
      [graceEnd, `read_only:${day(roEnd)}`, null],
      [roEnd, `locked:${day(lockedEnd)}`, null],
    ]);
    expect(await ordersOf(D)).toEqual([]);
    expect(states.get(F.subscriptionId)!.every((s) => s === 'active')).toBe(true);
    expect(await ordersOf(F)).toEqual([]);
    expect(remindersOf(F)).toEqual([]);
  });
});
