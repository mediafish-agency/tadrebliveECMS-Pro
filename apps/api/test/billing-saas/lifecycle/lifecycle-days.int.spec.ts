/**
 * Time travel, one Cairo day at a time: the REAL lifecycle tick (LifecycleService.tick(now) — timers, renewals, the
 * void sweep, the reminders) runs at noon Cairo of each day for 54 days over four real centers (their databases and
 * owners: the reminders are DELIVERED in-app, and only a delivered one counts as a pay offer), with billing ON,
 * enforcement `on`, a healthy Odoo ping moved along with the clock, B1's worker draining after every tick, the fake
 * Odoo, and B3's real sink. The app is restarted in the middle (nothing in memory matters). Checked:
 *  - every transition happens on its exact Cairo date and never earlier (docs/SAAS-DESIGN.md §4.1): a renewal T-7, the
 *    period end → past_due, grace end → read_only, read-only end → locked (the unpaid renewal voided `lock`), 30 days →
 *    ended; a trial's end → past_due → read_only → locked → ended; a renewal paid on time keeps the center active
 *    and its next renewal goes out T-7 of the NEW end; a founding center never moves and is never invoiced;
 *  - tenants.access always equals accessFor(state);
 *  - every §4.5 reminder goes out once, on its day (reminder_sent + the owner's notification), and nothing is issued,
 *    voided or sent twice across 54 ticks and a restart.
 */
import { eventually, startBillingHarness } from '../harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DEFAULT_LIFECYCLE, accessFor, addDays, cairoToday, type SubscriptionState } from '@ecms/shared';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import { saasInvoices, subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};
const LC = DEFAULT_LIFECYCLE;
const DAYS = 54;

type Center = Awaited<ReturnType<typeof h.provisionCenter>>;

describe.skipIf(!h.up)('B3 lifecycle, day by day (time travel, the real tick)', () => {
  const today = cairoToday();
  const day = (n: number) => addDays(today, n);
  /** noon in Cairo on day n */
  const at = (n: number): Date => new Date(`${day(n)}T10:00:00Z`);
  /** per center: the state on each day (after that day's tick) and the reminders that day's tick sent */
  const states = new Map<number, SubscriptionState[]>();
  const reminders = new Map<number, { day: number; key: string; offer: string | null; inApp: boolean }[]>();
  const accessErrors: string[] = [];
  let A: Center; // a paid month, renewal never paid
  let B: Center; // a paid month, renewal paid on day 5
  let D: Center; // a trial ending on day 7, never paid
  let F: Center; // founding
  const E = day(7);

  const worker = () => h.app.get(BillingWorker);
  /**
   * The callbacks answered and every billing op finished. A slow machine (the whole suite in parallel) can time an
   * Odoo call out and put its op on a backoff: those are run now (runNow ignores the backoff), so the clock never waits.
   */
  const settleAll = async () => {
    const left = async () => (await platformDb().execute(sql`select id, kind, state, attempts, last_error from billing_ops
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
  const invoicesOf = (c: Center) => platformDb().select().from(saasInvoices).where(eq(saasInvoices.subscriptionId, c.subscriptionId)).orderBy(saasInvoices.id);
  const firstDayIn = (c: Center, s: SubscriptionState) => states.get(c.subscriptionId)!.indexOf(s);
  const remindersOf = (c: Center) => reminders.get(c.subscriptionId)!;

  beforeAll(async () => {
    worker().autoWake = false;
    const prices = await h.prices();
    await h.enableBilling();
    await putSetting('enforcement', 'on', platformDb());
    h.resetOdoo();

    const billing = h.app.get(CenterBillingService);
    A = await h.provisionCenter('01033300021');
    B = await h.provisionCenter('01033300022');
    D = await h.provisionCenter('01033300023');
    F = await h.provisionCenter('01033300024');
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

  it(`${DAYS} days of ticks (a restart on day 20)`, async () => {
    const all = [A, B, D, F];
    const seen = new Set<number>();
    for (let n = 0; n < DAYS; n++) {
      if (n === 20) {
        await h.restart();
        worker().autoWake = false;
      }
      const now = at(n);
      await platformDb().execute(sql`update billing_cursor set last_ping_at = ${now}, last_ping_ok = true where id = 1`);
      await h.app.get(LifecycleService).tick(now);
      await settleAll();
      // B pays its renewal on day 5 (three days before it is due)
      if (n === 5) {
        const [renewal] = (await invoicesOf(B)).filter((i) => i.kind === 'renewal');
        h.odoo.fake.pay(renewal!.ref, { method: 'card' });
        await settleAll();
        await eventually(async () => (await subOf(B)).currentPeriodEnd !== E);
      }
      for (const c of all) {
        const s = await subOf(c);
        states.get(c.subscriptionId)!.push(s.state);
        const [t] = await platformDb().select({ access: tenants.access }).from(tenants).where(eq(tenants.id, c.tenantId));
        if (t!.access !== accessFor(s.state)) accessErrors.push(`day ${n} ${c.slug}: ${s.state} with access ${t!.access}`);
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

  it('A — renewal unpaid: T-7 issue, past_due the day after the period, read_only at the grace end, locked (renewal voided) at the read-only end, ended 30 days later', async () => {
    const graceEnd = 8 + LC.paidGraceDays; // E + 1 + grace
    const roEnd = graceEnd + LC.readOnlyDays;
    const lockedEnd = roEnd + LC.lockedDays;
    expect(firstDayIn(A, 'past_due')).toBe(8);
    expect(firstDayIn(A, 'read_only')).toBe(graceEnd);
    expect(firstDayIn(A, 'locked')).toBe(roEnd);
    expect(firstDayIn(A, 'ended')).toBe(lockedEnd);
    const s = await subOf(A);
    expect(s).toMatchObject({ state: 'ended', currentPeriodEnd: E, graceEndsAt: day(graceEnd), readOnlyEndsAt: day(roEnd), lockedEndsAt: day(lockedEnd) });
    // one renewal over 54 ticks and a restart, issued on day 0 (T-7), voided at the lock
    const inv = await invoicesOf(A);
    expect(inv.map((i) => [i.kind, i.invoiceDate, i.periodStart, i.dueDate, i.state, i.cancelReason])).toEqual([
      ['renewal', day(0), day(8), day(8), 'cancelled', 'lock'],
    ]);
    expect(inv[0]!.offeredAt).not.toBeNull();
    // the reminders, each once, on its day
    expect(remindersOf(A).map((r) => [r.day, r.key])).toEqual([
      [1, `invoice_issued:${inv[0]!.id}`],
      [5, `payment_due:${inv[0]!.id}:before`],
      [8, `payment_due:${inv[0]!.id}:due`],
      [11, `past_due:${E}`],
      [graceEnd, `read_only:${day(roEnd)}`],
      [roEnd, `locked:${day(lockedEnd)}`],
    ]);
    expect(remindersOf(A).every((r) => r.inApp)).toBe(true);
    expect(remindersOf(A)[0]!.offer).toBe('invoice'); // the delivered «invoice_issued» is the offer RESTRICT_OK waited for
  });

  it('B — renewal paid on day 5: active throughout, the period extended once, the next renewal T-7 of the new end, then the same dunning', async () => {
    const E2 = saasPeriodEnd(day(8), 'month');
    const e2 = Math.round((Date.parse(E2) - Date.parse(today)) / 86_400_000);
    const st = states.get(B.subscriptionId)!;
    expect(st.slice(0, e2 + 1).every((s) => s === 'active')).toBe(true);
    expect(firstDayIn(B, 'past_due')).toBe(e2 + 1);
    expect(firstDayIn(B, 'read_only')).toBe(e2 + 1 + LC.paidGraceDays);
    // locked (and its renewal voided) only if the read-only week ended inside the horizon
    const bLock = e2 + 1 + LC.paidGraceDays + LC.readOnlyDays;
    expect(firstDayIn(B, 'locked')).toBe(bLock < DAYS ? bLock : -1);
    const inv = await invoicesOf(B);
    expect(inv.map((i) => [i.kind, i.invoiceDate, i.periodStart, i.state, i.cancelReason])).toEqual([
      ['renewal', day(0), day(8), 'paid', null],
      ['renewal', day(e2 - 7), addDays(E2, 1), ...(bLock < DAYS ? ['cancelled', 'lock'] : ['open', null])],
    ]);
    expect(await platformDb().select().from(subscriptionEvents).where(and(eq(subscriptionEvents.subscriptionId, B.subscriptionId), eq(subscriptionEvents.kind, 'period_extended')))).toHaveLength(1);
    expect((await subOf(B)).currentPeriodEnd).toBe(E2);
    const keys = remindersOf(B).map((r) => r.key);
    expect(keys).toContain(`paid:${inv[0]!.id}`);
    expect(keys.filter((k) => k.startsWith('payment_due:'))).toEqual([`payment_due:${inv[0]!.id}:before`, `payment_due:${inv[1]!.id}:before`, `payment_due:${inv[1]!.id}:due`]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('D — a trial: reminders 7 / 3 / 1 days before (the first delivered one is the offer), past_due at the end, read_only at the grace end, then locked and ended', async () => {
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
    expect((await subOf(D)).payOfferedAt).not.toBeNull();
    expect(await invoicesOf(D)).toEqual([]);
    // the owner's notifications in the center's database: one per reminder
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, D.tenantId));
    const notes = await withClient(t!.dbName, 'b3-test', async (c) => (await c.query<{ kind: string }>(`select kind from notifications where kind like 'subscription.%' order by id`)).rows);
    expect(notes.map((x) => x.kind)).toEqual([
      'subscription.trial_ending', 'subscription.trial_ending', 'subscription.trial_ending', 'subscription.trial_ended', 'subscription.read_only', 'subscription.locked',
    ]);
  });

  it('F — founding: always active, never invoiced, never reminded', async () => {
    expect(states.get(F.subscriptionId)!.every((s) => s === 'active')).toBe(true);
    expect(await invoicesOf(F)).toEqual([]);
    expect(remindersOf(F)).toEqual([]);
  });
});
