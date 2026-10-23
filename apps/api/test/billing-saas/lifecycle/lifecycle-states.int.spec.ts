/**
 * B3's lifecycle with billing ON, end to end on B1's harness (a throw-away platform DB, the fake Odoo in process, the
 * real Nest app) with B3's REAL SubscriptionPaymentSink behind the harness's recording stub. Time travels by passing
 * `now` to the lifecycle (the Odoo ping is moved along with it: RESTRICT_OK needs one within 24 h); B1's checkout and
 * payments run at the real time. Covered (docs/SAAS-DESIGN.md §4):
 *  - the state table: trial paid early (from trial_ends_at: the trial covers [start, T), R1-F6) and late (period as invoiced, timers cleared); renewal
 *    issued T-7 / T-14 and paid (monotonic extension, once); renewal unpaid → past_due → read_only → locked (the renewal
 *    voided `lock`) → reactivation from the issue date; cancel at the period end → cancelled → ended, «keep» re-issues;
 *    monthly → yearly at the renewal (the open renewal voided `plan_change` and re-issued at the new price);
 *  - founding never moves, is never renewed, and a stray payment is recorded + alerted, never applied;
 *  - shadow records (event + alert) without restricting; RESTRICT_OK — each condition alone blocks the restriction;
 *  - the sink: idempotent per invoice, serialized with B1's apply and with the lifecycle (row locks, no deadlock),
 *    an invoice adding no day is never applied.
 */
import { eventually, startBillingHarness } from '../harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { DEFAULT_LIFECYCLE, addDays, cairoToday, type SubscriptionState } from '@ecms/shared';
import { invoiceById } from '../../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import type { PaidInvoiceFacts } from '../../../src/commerce/billing/contracts.js';
import { setBillingDeploymentForTests } from '../../../src/commerce/billing/deployment.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { LifecyclePaymentSink } from '../../../src/commerce/lifecycle/payment-sink.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { SubscriptionsService, dueSubscriptionIds, type DueStepResult } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { opsAlerts, subscriptionEvents, tenants } from '../../../src/db/platform.schema.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};
const LC = DEFAULT_LIFECYCLE;
const DAY = 86_400_000;

describe.skipIf(!h.up)('B3 lifecycle with billing ON (integration, real sink)', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;
  let lifecycle: LifecycleService;
  let subs: SubscriptionsService;
  let lb: SubscriptionBilling;
  let sink: LifecyclePaymentSink;
  let price: { month: number; year: number };
  const today = cairoToday();
  /** a moment of a Cairo date (noon there) */
  const at = (date: string): Date => new Date(`${date}T10:00:00Z`);

  /** the worker's due ops, then any op a timeout put on a backoff (a slow machine): runNow ignores the backoff */
  const drainAll = async () => {
    await worker.drain();
    const r = await platformDb().execute(sql`select id from billing_ops where state in ('pending', 'in_doubt') order by next_attempt_at, id`);
    const ids = (r.rows as { id: number }[]).map((x) => Number(x.id));
    if (ids.length) await worker.runNow(ids, 10_000);
  };
  const settle = async () => {
    await h.odoo.fake.settle();
    await drainAll();
  };
  /** the Odoo ping moved to `now` (RESTRICT_OK: a healthy ping within 24 h of the tick) */
  const pingAt = (now: Date, ok = true) => platformDb().execute(sql`update billing_cursor set last_ping_at = ${now}, last_ping_ok = ${ok} where id = 1`);
  /** the tick's step 1 for ONE subscription (other specs' centers stay out of it) */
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
  const invoice = async (id: number) => (await invoiceById(platformDb(), id))!;
  const payAndApply = async (ref: string) => {
    h.odoo.fake.pay(ref);
    await settle();
    await eventually(async () => (await platformDb().execute(sql`select 1 from billing_invoices where ref = ${ref}::uuid and state = 'paid'`)).rows.length > 0);
  };
  /** an active center with a paid monthly (or yearly) period ending on `end`, billing details entered */
  const paidCenter = async (end: string, period: 'month' | 'year' = 'month') => {
    const c = await h.center({ state: 'active', currentPeriodEnd: end });
    await platformDb().execute(sql`update subscriptions set price_id = ${price[period]}, period = ${period}, current_period_start = ${addDays(end, -27)}::date where id = ${c.subscriptionId}`);
    await billing.saveDetails(c.tenantId, 1, details);
    await drainAll();
    return c;
  };
  /** its renewal issued and created in Odoo (open, with a pay link) */
  const renewed = async (c: { subscriptionId: number }, now: Date = new Date()) => {
    const r = await lb.renew(c.subscriptionId, now);
    if (r.kind !== 'issued') throw new Error(`renewal not issued: ${JSON.stringify(r)}`);
    // the worker defers a create_invoice while the customer / product upsert of the same drain is in flight: drain again
    await eventually(async () => {
      await drainAll();
      return (await invoice(r.invoiceId)).state !== 'pending';
    });
    expect((await invoice(r.invoiceId)).state).toBe('open');
    return r;
  };
  const offer = (invoiceId: number, when: Date) => platformDb().execute(sql`update billing_invoices set offered_at = ${when} where id = ${invoiceId}`);

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    lifecycle = h.app.get(LifecycleService);
    subs = h.app.get(SubscriptionsService);
    lb = h.app.get(SubscriptionBilling);
    sink = h.app.get(LifecyclePaymentSink);
    price = await h.prices();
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
    await putSetting('enforcement', 'on', platformDb());
    await h.app.get(OdooService).ping();
  });

  /* ------------------------------------------------------------------ the state table */

  it('trial paid during the trial: active from trial_ends_at (as invoiced; no free day — R1-F6), exactly once — a replayed sink call changes nothing', async () => {
    const T = addDays(today, 5);
    const c = await h.center({ trialEndsAt: T });
    await billing.saveDetails(c.tenantId, 1, details);
    const co = await billing.checkout(c.tenantId, 1, 'month');
    expect(co.invoice).toMatchObject({ kind: 'initial', periodStart: T });
    await payAndApply(co.invoice.ref);
    const s = await sub(c.subscriptionId);
    expect(s).toMatchObject({
      state: 'active', currentPeriodStart: T, currentPeriodEnd: saasPeriodEnd(T, 'month'), priceId: price.month, period: 'month',
      graceEndsAt: null, cancelAtPeriodEnd: false, trialEndsAt: T,
    });
    expect(await access(c.tenantId)).toBe('full');
    const ev = await events(c.subscriptionId);
    expect(ev.filter((e) => ['paid', 'period_extended', 'state_changed'].includes(e.kind)).map((e) => [e.kind, e.fromState, e.toState, e.actor])).toEqual([
      ['paid', 'trialing', 'active', 'odoo'], ['period_extended', 'trialing', 'active', 'odoo'], ['state_changed', 'trialing', 'active', 'odoo'],
    ]);
    expect(ev.find((e) => e.kind === 'paid')!.details).toMatchObject({ invoiceId: co.invoice.number ? expect.any(Number) : 0, number: co.invoice.number, applied: true, reactivated: false, amount: 1140 });
    expect(h.sink.paid).toHaveLength(1);

    // the same facts again (a replay): the `paid` event makes it a no-op — no second extension, no version bump
    const version = s.version;
    await runInPlatformTx((tx) => sink.onInvoicePaid(h.sink.paid[0]!, tx));
    expect((await sub(c.subscriptionId)).version).toBe(version);
    expect(await events(c.subscriptionId, 'paid')).toHaveLength(1);
    // the trial end is not a timer any more
    expect(await tickOne(c.subscriptionId, at(addDays(T, 2)))).toEqual([]);
  });

  it('trial paid late: issued during the trial, the trial ends (past_due, full access), then paid → active with the period as invoiced, timers cleared', async () => {
    const T = addDays(today, 1);
    const c = await h.center({ trialEndsAt: T });
    await billing.saveDetails(c.tenantId, 1, details);
    const co = await billing.checkout(c.tenantId, 1, 'month');
    expect(await tickOne(c.subscriptionId, at(T))).toEqual([{ kind: 'move', from: 'trialing', to: 'past_due' }]);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'past_due', graceEndsAt: addDays(T, LC.trialGraceDays) });
    expect(await access(c.tenantId)).toBe('full');
    await payAndApply(co.invoice.ref);
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', currentPeriodStart: T, currentPeriodEnd: saasPeriodEnd(T, 'month'), graceEndsAt: null, readOnlyEndsAt: null,
    });
  });

  it('renewal: issued T-7 (monthly) / T-14 (yearly) for [end + 1, next end], due on its first day, once; paid → extended from end + 1', async () => {
    const early = await paidCenter(addDays(today, 8));
    expect(await lb.renew(early.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });

    const E = addDays(today, 7);
    const c = await paidCenter(E);
    const r = await renewed(c);
    expect(r).toMatchObject({ periodStart: addDays(E, 1), periodEnd: saasPeriodEnd(addDays(E, 1), 'month'), priceId: price.month });
    expect(await invoice(r.invoiceId)).toMatchObject({ kind: 'renewal', invoiceDate: today, dueDate: addDays(E, 1), expectedGross: 1140, createdBy: 'system' });
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'exists' });
    expect(await events(c.subscriptionId, 'invoice_issued')).toHaveLength(1);
    await payAndApply((await invoice(r.invoiceId)).ref);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', currentPeriodStart: addDays(E, 1), currentPeriodEnd: r.periodEnd });
    // the next renewal is not due before its own T-7
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });

    const y = await paidCenter(addDays(today, 14), 'year');
    const ry = await renewed(y);
    expect(ry).toMatchObject({ periodStart: addDays(today, 15), periodEnd: saasPeriodEnd(addDays(today, 15), 'year'), priceId: price.year });
    expect(await lb.renew((await paidCenter(addDays(today, 15), 'year')).subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });
  });

  it('renewal unpaid → past_due → read_only (only with an offer ≥ 3 days) → locked (renewal voided `lock`) → reactivation from the issue date', async () => {
    const E = addDays(today, -1);
    const c = await paidCenter(E);
    const r = await renewed(c);
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'active', to: 'past_due' }]);
    const grace = addDays(E, 1 + LC.paidGraceDays);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'past_due', graceEndsAt: grace });
    expect(await access(c.tenantId)).toBe('full');

    const g = at(grace);
    expect(await tickOne(c.subscriptionId, at(addDays(grace, -1)))).toEqual([]);
    // no offer yet / an offer only 2 days old: blocked
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' }]);
    await offer(r.invoiceId, new Date(g.getTime() - 2 * DAY));
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' }]);
    await offer(r.invoiceId, new Date(g.getTime() - 3 * DAY));
    expect(await tickOne(c.subscriptionId, g)).toEqual([{ kind: 'move', from: 'past_due', to: 'read_only' }]);
    const roEnd = addDays(grace, LC.readOnlyDays);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'read_only', readOnlyEndsAt: roEnd });
    expect(await access(c.tenantId)).toBe('read_only');

    // the lock: billing_only for 30 days; the unpaid renewal is voided (`lock`; Odoo confirms)
    expect(await tickOne(c.subscriptionId, at(roEnd))).toEqual([{ kind: 'move', from: 'read_only', to: 'locked' }]);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'locked', lockedEndsAt: addDays(roEnd, LC.lockedDays) });
    expect(await access(c.tenantId)).toBe('billing_only');
    const [locked] = (await events(c.subscriptionId, 'state_changed')).filter((e) => e.toState === 'locked');
    expect(locked!.details).toMatchObject({ event: 'read_only_end', voids: [{ invoiceId: r.invoiceId, kind: 'renewal', result: 'queued' }] });
    await drainAll();
    expect(await invoice(r.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'lock' });
    expect(h.sink.voided).toEqual([expect.objectContaining({ invoiceId: r.invoiceId, reason: 'lock' })]);
    // no renewal while locked
    expect(await lb.renew(c.subscriptionId, at(roEnd))).toEqual({ kind: 'skip', why: 'not_due' });

    // the owner pays a reactivation invoice (B1's checkout: from the issue date)
    const co = await billing.checkout(c.tenantId, 1, 'month');
    expect(co.invoice).toMatchObject({ kind: 'reactivation', periodStart: today });
    await payAndApply(co.invoice.ref);
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', currentPeriodStart: today, currentPeriodEnd: saasPeriodEnd(today, 'month'), lockedEndsAt: null, readOnlyEndsAt: null, graceEndsAt: null,
    });
    expect(await access(c.tenantId)).toBe('full');
    const paid = (await events(c.subscriptionId, 'paid')).at(-1)!;
    expect(paid.details).toMatchObject({ kind: 'reactivation', reactivated: true, applied: true });
  });

  it('locked → ended after 30 days (an archive candidate: nothing is dropped); the tick catches up one window at a time', async () => {
    const c = await h.center({ state: 'locked', currentPeriodEnd: addDays(today, -60) });
    await platformDb().execute(sql`update subscriptions set locked_ends_at = ${addDays(today, -1)}::date where id = ${c.subscriptionId}`);
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'locked', to: 'ended' }]);
    expect(await access(c.tenantId)).toBe('billing_only');
    expect((await platformDb().select().from(tenants).where(eq(tenants.id, c.tenantId)))[0]!.status).toBe('active');
  });

  it('cancel at the period end: the open renewal voided (`owner`), none issued; «keep» issues it again; at the end → cancelled (read-only 30 days) → ended', async () => {
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const r1 = await renewed(c);
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true, reason: 'نغلق المركز في الصيف' }, lb.cancelHooks());
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', cancelAtPeriodEnd: true });
    const [note] = (await events(c.subscriptionId, 'note')).filter((e) => e.reason === 'cancel_at_period_end');
    expect(note).toMatchObject({ actor: 'owner:7', details: { cancel: true, periodEnd: E, feedback: 'نغلق المركز في الصيف', billing: { voids: [{ invoiceId: r1.invoiceId, result: 'queued' }] } } });
    await drainAll();
    expect(await invoice(r1.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'owner' });
    expect(await lb.renew(c.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });
    // idempotent
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true }, lb.cancelHooks());

    // keep: the renewal for the same period is issued again (an `owner` void lets it through)
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: false }, lb.cancelHooks());
    const r2 = await renewed(c);
    expect(r2.periodStart).toBe(addDays(E, 1));
    expect(r2.invoiceId).not.toBe(r1.invoiceId);
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true }, lb.cancelHooks());
    await drainAll();
    expect((await invoice(r2.invoiceId)).state).toBe('cancelled');

    // the period ends: cancelled, read-only for the export
    expect(await tickOne(c.subscriptionId, at(E))).toEqual([]);
    expect(await tickOne(c.subscriptionId, at(addDays(E, 1)))).toEqual([{ kind: 'move', from: 'active', to: 'cancelled' }]);
    const roEnd = addDays(E, 1 + LC.cancelledReadOnlyDays);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'cancelled', readOnlyEndsAt: roEnd });
    expect(await access(c.tenantId)).toBe('read_only');
    // «keep» is too late now
    await expect(subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: false })).rejects.toMatchObject({ response: { code: 'subscription_override_invalid' } });
    expect(await tickOne(c.subscriptionId, at(roEnd))).toEqual([{ kind: 'move', from: 'cancelled', to: 'ended' }]);
    expect(await access(c.tenantId)).toBe('billing_only');
  });

  it('cancel while a Pay-at-Fawry reference is live: the renewal stays (paying it keeps the subscription); once the reference expires the sweep voids it (`owner`)', async () => {
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const r = await renewed(c);
    const ref = (await invoice(r.invoiceId)).ref;
    const live = { method: 'pay_at_fawry', reference: '9100200301', expires_at: new Date(Date.now() + DAY).toISOString() };
    h.odoo.fake.pending(ref, { method: 'pay_at_fawry', reference: live.reference, expiresAt: live.expires_at });
    await platformDb().execute(sql`update billing_invoices set pending_reference = ${JSON.stringify(live)}::jsonb where id = ${r.invoiceId}`);
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true }, lb.cancelHooks());
    const [note] = (await events(c.subscriptionId, 'note')).filter((e) => e.reason === 'cancel_at_period_end');
    expect(note!.details).toMatchObject({ billing: { voids: [{ invoiceId: r.invoiceId, result: 'payment_pending' }] } });
    expect((await invoice(r.invoiceId)).state).toBe('open');
    // still live: the sweep leaves it
    expect(await lb.voidSweep()).toMatchObject({ queued: 0 });
    // the reference expires (Odoo drops the transaction)
    h.odoo.fake.invoices.get(ref)!.pending_transactions.length = 0;
    await platformDb().execute(sql`update billing_invoices set pending_reference = ${JSON.stringify({ ...live, expires_at: new Date(Date.now() - 60_000).toISOString() })}::jsonb where id = ${r.invoiceId}`);
    // «keep» before the sweep: nothing to void any more
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: false }, lb.cancelHooks());
    expect(await lb.voidSweep()).toMatchObject({ queued: 0 });
    expect((await invoice(r.invoiceId)).state).toBe('open');
    // cancelled again — the hook voids it at once now; with the hook missing (a crash in between), the sweep does
    await subs.setCancelAtPeriodEnd(c.tenantId, 7, { cancel: true });
    expect((await sub(c.subscriptionId)).cancelAtPeriodEnd).toBe(true);
    expect(await lb.voidSweep()).toMatchObject({ queued: 1 });
    await drainAll();
    expect(await invoice(r.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'owner' });
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: E });
  });

  it('set-plan at the renewal may name another plan (Phase 10: the renewal bills the price\'s plan) or the same plan\'s other period', async () => {
    const c = await paidCenter(addDays(today, 20));
    const [pro] = await platformDb().execute(sql`insert into plans (code, name, billable, is_public) values ('b3pro', '{"ar":"احترافي","en":"Pro"}'::jsonb, true, false)
      on conflict (code) do update set active = true returning id`).then((x) => x.rows as { id: number }[]);
    await platformDb().execute(sql`insert into plan_prices (plan_id, period, amount_gross) select ${pro!.id}, 'year', 22800
      where not exists (select 1 from plan_prices where plan_id = ${pro!.id} and period = 'year' and active)`);
    const admin = await h.adminToken();
    const hooks = lb.overrideHooks((why) => new Error(why));
    await subs.override(c.tenantId, 'set-plan', { reason: 'ترقية', planCode: 'b3pro', period: 'year', when: 'renewal' }, admin.id, hooks);
    const [proYear] = (await platformDb().execute(sql`select id from plan_prices where plan_id = ${pro!.id} and period = 'year' and active`)).rows as { id: number }[];
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: Number(proYear!.id), planId: (await sub(c.subscriptionId)).planId });
    await subs.override(c.tenantId, 'set-plan', { reason: 'سنوي', planCode: 'standard', period: 'year', when: 'renewal' }, admin.id, hooks);
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: price.year });
  });

  it('cancel is refused without a running paid period (a trial, past_due, founding)', async () => {
    const t = await h.center({ trialEndsAt: addDays(today, 5) });
    await expect(subs.setCancelAtPeriodEnd(t.tenantId, 1, { cancel: true })).rejects.toMatchObject({ response: { code: 'subscription_override_invalid', details: { why: 'not_active' } } });
    const p = await h.center({ state: 'past_due', currentPeriodEnd: addDays(today, -2) });
    await expect(subs.setCancelAtPeriodEnd(p.tenantId, 1, { cancel: true })).rejects.toMatchObject({ response: { code: 'subscription_override_invalid' } });
    const f = await h.center({ free: true });
    await expect(subs.setCancelAtPeriodEnd(f.tenantId, 1, { cancel: true })).rejects.toMatchObject({ response: { details: { why: 'free_plan' } } });
  });

  it('monthly → yearly at the renewal: the open monthly renewal is voided (`plan_change`) and re-issued yearly; paid → yearly period and price', async () => {
    const E = addDays(today, 5);
    const c = await paidCenter(E);
    const r1 = await renewed(c);
    const admin = await h.adminToken();
    const hooks = lb.overrideHooks((why) => new Error(why));
    await subs.override(c.tenantId, 'set-plan', { reason: 'طلب المالك', planCode: 'standard', period: 'year', when: 'renewal' }, admin.id, hooks);
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: price.year, priceId: price.month, period: 'month' });
    await drainAll();
    expect(await invoice(r1.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'plan_change' });
    expect(h.sink.voided).toEqual([expect.objectContaining({ invoiceId: r1.invoiceId, reason: 'plan_change', kind: 'renewal' })]);
    const r2 = await renewed(c);
    expect(r2).toMatchObject({ periodStart: addDays(E, 1), periodEnd: saasPeriodEnd(addDays(E, 1), 'year'), priceId: price.year });
    expect((await invoice(r2.invoiceId)).expectedGross).toBe(11400);
    await payAndApply((await invoice(r2.invoiceId)).ref);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', period: 'year', priceId: price.year, nextPriceId: null, currentPeriodEnd: r2.periodEnd });
  });

  it('founding: never moves, never renewed; a stray payment is recorded and alerted, never applied; set-founding voids what is open', async () => {
    const f = await h.center({ free: true });
    expect(await tickOne(f.subscriptionId, at(addDays(today, 400)))).toEqual([]);
    expect(await lb.renew(f.subscriptionId)).toEqual({ kind: 'skip', why: 'not_due' });

    // a center made founding while its renewal was open: the renewal is voided (`admin`)
    const c = await paidCenter(addDays(today, 3));
    const r = await renewed(c);
    const admin = await h.adminToken();
    await subs.override(c.tenantId, 'set-founding', { reason: 'مركز مؤسس', founding: true }, admin.id, lb.overrideHooks((why) => new Error(why)));
    await drainAll();
    expect(await invoice(r.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    expect(await sub(c.subscriptionId)).toMatchObject({ billingMode: 'free', state: 'active', currentPeriodEnd: null });

    // money still arriving for it is never applied: recorded + billing_refund_manual
    const inv = await invoice(r.invoiceId);
    const facts: PaidInvoiceFacts = {
      invoiceId: inv.id, ref: inv.ref, tenantId: c.tenantId, subscriptionId: c.subscriptionId, kind: 'renewal', environment: 'test', priceId: price.month,
      period: 'month', periodStart: inv.periodStart, periodEnd: inv.periodEnd, amountTotal: 1140, paidAt: new Date(),
    };
    await runInPlatformTx((tx) => sink.onInvoicePaid(facts, tx));
    expect(await sub(c.subscriptionId)).toMatchObject({ billingMode: 'free', state: 'active', currentPeriodEnd: null });
    expect((await events(c.subscriptionId, 'paid'))[0]!.details).toMatchObject({ applied: false, why: 'free_plan' });
    expect(await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'billing_refund_manual'), eq(opsAlerts.subject, inv.number)))).toHaveLength(1);
  });

  it('an override is refused while a payment is pending (a live Pay-at-Fawry reference)', async () => {
    const c = await paidCenter(addDays(today, 3));
    const r = await renewed(c);
    h.odoo.fake.pending((await invoice(r.invoiceId)).ref, { method: 'pay_at_fawry', reference: '9100200300', expiresAt: new Date(Date.now() + DAY).toISOString() });
    await platformDb().execute(sql`update billing_invoices set pending_reference = ${JSON.stringify({ method: 'pay_at_fawry', reference: '9100200300', expires_at: new Date(Date.now() + DAY).toISOString() })}::jsonb where id = ${r.invoiceId}`);
    const admin = await h.adminToken();
    await expect(subs.override(c.tenantId, 'set-founding', { reason: 'x', founding: true }, admin.id, lb.overrideHooks((why) => new Error(`refused:${why}`))))
      .rejects.toThrow('refused:payment_pending');
    expect(await sub(c.subscriptionId)).toMatchObject({ billingMode: 'invoice' });
    expect((await invoice(r.invoiceId)).state).toBe('open');
  });

  /* ------------------------------------------------------------------ shadow and RESTRICT_OK */

  /** past_due after an unpaid renewal whose grace ended yesterday, the renewal open (offered 4 days ago unless told otherwise) */
  const overdue = async (o: { offered?: boolean } = {}) => {
    const c = await paidCenter(addDays(today, -(LC.paidGraceDays + 2)));
    const r = await renewed(c);
    if (o.offered !== false) await offer(r.invoiceId, new Date(Date.now() - 4 * DAY));
    return { ...c, invoiceId: r.invoiceId };
  };
  const restrictedBy = async (id: number, now: Date = new Date(), ping = true) => (await tickOne(id, now, ping)).at(-1);

  it('baseline: every RESTRICT_OK condition met → read_only (access + the resolver), the move recorded', async () => {
    const c = await overdue();
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'active', to: 'past_due' }, { kind: 'move', from: 'past_due', to: 'read_only' }]);
    expect(await access(c.tenantId)).toBe('read_only');
  });

  it('shadow: the restriction is recorded (event + alert, once) and nothing changes', async () => {
    await putSetting('enforcement', 'shadow', platformDb());
    const c = await overdue();
    expect(await restrictedBy(c.subscriptionId)).toEqual({ kind: 'shadow', from: 'past_due', to: 'read_only' });
    expect(await restrictedBy(c.subscriptionId)).toEqual({ kind: 'shadow', from: 'past_due', to: 'read_only' });
    expect((await sub(c.subscriptionId)).state).toBe('past_due');
    expect(await access(c.tenantId)).toBe('full');
    const sh = await events(c.subscriptionId, 'shadow_transition');
    expect(sh.map((e) => [e.fromState, e.toState, e.shadow])).toEqual([['past_due', 'read_only', true]]);
    expect(await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'shadow_transition'), eq(opsAlerts.subject, `t:${c.tenantId}`)))).toHaveLength(1);
    // no void, no lock, the invoice stays payable
    expect((await invoice(c.invoiceId)).state).toBe('open');
  });

  it('RESTRICT_OK: each condition alone blocks the restriction', async () => {
    const cases: [string, () => Promise<{ id: number; now?: Date; ping?: boolean }>, string][] = [
      ['enforcement off', async () => {
        await putSetting('enforcement', 'off', platformDb());
        const c = await overdue();
        return { id: c.subscriptionId };
      }, 'enforcement_off'],
      ['billing disabled', async () => {
        const c = await overdue();
        await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
        return { id: c.subscriptionId };
      }, 'billing_not_ready'],
      ['no healthy Odoo ping within 24 h', async () => {
        const c = await overdue();
        await pingAt(new Date(Date.now() - 25 * 3_600_000));
        return { id: c.subscriptionId, ping: false };
      }, 'billing_not_ready'],
      ['the last ping failed', async () => {
        const c = await overdue();
        await pingAt(new Date(), false);
        return { id: c.subscriptionId, ping: false };
      }, 'billing_not_ready'],
      ['never offered', async () => ({ id: (await overdue({ offered: false })).subscriptionId }), 'no_way_to_pay'],
      ['offered less than 3 days ago', async () => {
        const c = await overdue();
        await offer(c.invoiceId, new Date(Date.now() - 2.5 * DAY));
        return { id: c.subscriptionId };
      }, 'no_way_to_pay'],
      ['the open invoice cannot be paid (amount mismatch)', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_invoices set reconcile_status = 'mismatch' where id = ${c.invoiceId}`);
        return { id: c.subscriptionId };
      }, 'no_way_to_pay'],
      ['no invoice after a paid period (the accountant voided the renewal)', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_invoices set state = 'cancelled', cancel_reason = 'odoo' where id = ${c.invoiceId}`);
        return { id: c.subscriptionId };
      }, 'no_way_to_pay'],
      ['complimentary days (exempt_until)', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update subscriptions set exempt_until = ${today}::date where id = ${c.subscriptionId}`);
        return { id: c.subscriptionId };
      }, 'exempt'],
      ['a production deployment on ODOO_ENV=test, the center not in testTenantIds', async () => {
        const c = await overdue();
        setBillingDeploymentForTests('production');
        await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
        return { id: c.subscriptionId };
      }, 'billing_not_ready'],
      ['a Pay-at-Fawry reference not expired', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_invoices set pending_reference = ${JSON.stringify({ method: 'pay_at_fawry', reference: '123', expires_at: new Date(Date.now() + DAY).toISOString() })}::jsonb where id = ${c.invoiceId}`);
        return { id: c.subscriptionId };
      }, 'payment_pending'],
      ['«الدفع الآن» clicked an hour ago', async () => {
        const c = await overdue();
        await platformDb().execute(sql`update billing_invoices set pay_clicked_at = ${new Date(Date.now() - 3_600_000)} where id = ${c.invoiceId}`);
        return { id: c.subscriptionId };
      }, 'payment_pending'],
    ];
    for (const [name, setup, reason] of cases) {
      await putSetting('enforcement', 'on', platformDb());
      await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
      setBillingDeploymentForTests(null);
      await h.app.get(OdooService).ping();
      const { id, now, ping } = await setup();
      const last = await restrictedBy(id, now ?? new Date(), ping ?? true);
      expect(last, name).toMatchObject({ kind: 'blocked', from: 'past_due', to: 'read_only', reason });
      expect((await platformDb().select().from(tenants).innerJoin(subscriptionEvents, eq(subscriptionEvents.tenantId, tenants.id))
        .where(and(eq(subscriptionEvents.subscriptionId, id), eq(subscriptionEvents.toState, 'read_only' as SubscriptionState)))), name).toHaveLength(0);
    }
    // enforcement off: those timers are not even picked up by the tick
    await putSetting('enforcement', 'off', platformDb());
    const c = await overdue();
    await tickOne(c.subscriptionId, new Date());
    expect(await dueSubscriptionIds(platformDb(), today, { restrictions: false })).not.toContain(c.subscriptionId);
    // the test allowlist: the same center inside it is restricted
    await putSetting('enforcement', 'on', platformDb());
    setBillingDeploymentForTests('production');
    await putSetting('billing', { enabled: true, testTenantIds: [c.tenantId] }, platformDb());
    expect(await restrictedBy(c.subscriptionId)).toEqual({ kind: 'move', from: 'past_due', to: 'read_only' });
  }, 120_000);

  it('a lapsed trial: the pay offer is pay_offered_at (≥ 3 days, only while a checkout is possible) and is forgotten when its invoice is voided', async () => {
    const T = addDays(today, -(LC.trialGraceDays + 1));
    const c = await h.center({ trialEndsAt: T });
    expect(await restrictedBy(c.subscriptionId)).toEqual({ kind: 'blocked', from: 'past_due', to: 'read_only', reason: 'no_way_to_pay' });
    await platformDb().execute(sql`update subscriptions set pay_offered_at = ${new Date(Date.now() - 4 * DAY)} where id = ${c.subscriptionId}`);
    // no price for the plan any more: no checkout, no offer
    await platformDb().execute(sql`update plan_prices set active = false where id in (${price.month}, ${price.year})`);
    try {
      expect(await restrictedBy(c.subscriptionId)).toMatchObject({ kind: 'blocked', reason: 'no_way_to_pay' });
    } finally {
      await platformDb().execute(sql`update plan_prices set active = true where id in (${price.month}, ${price.year})`);
    }
    // an initial invoice voided (e.g. a period change): pay_offered_at is forgotten, a NEW offer is needed
    await billing.saveDetails(c.tenantId, 1, details);
    const co = await billing.checkout(c.tenantId, 1, 'month');
    await billing.checkout(c.tenantId, 1, 'year');
    await drainAll();
    expect(h.sink.voided).toEqual([expect.objectContaining({ ref: co.invoice.ref, reason: 'plan_change' })]);
    expect((await sub(c.subscriptionId)).payOfferedAt).toBeNull();
    expect((await events(c.subscriptionId, 'note')).map((e) => e.reason)).toContain('pay_offer_forgotten');
    expect(await restrictedBy(c.subscriptionId)).toMatchObject({ kind: 'blocked', reason: 'no_way_to_pay' });
  });

  /* ------------------------------------------------------------------ the sink under concurrency */

  it('the sink is serialized with itself, B1\'s apply and the lifecycle: one extension, no deadlock', async () => {
    const E = addDays(today, 6);
    const c = await paidCenter(E);
    const r = await renewed(c);
    const inv = await invoice(r.invoiceId);
    const facts: PaidInvoiceFacts = {
      invoiceId: inv.id, ref: inv.ref, tenantId: c.tenantId, subscriptionId: c.subscriptionId, kind: 'renewal', environment: 'test', priceId: price.month,
      period: 'month', periodStart: inv.periodStart, periodEnd: inv.periodEnd, amountTotal: 1140, paidAt: new Date(),
    };
    // two sink calls at once (two pulls applying the same invoice): the row lock serializes them, the second is a no-op
    await Promise.all([runInPlatformTx((tx) => sink.onInvoicePaid(facts, tx)), runInPlatformTx((tx) => sink.onInvoicePaid(facts, tx))]);
    expect(await events(c.subscriptionId, 'paid')).toHaveLength(1);
    expect(await events(c.subscriptionId, 'period_extended')).toHaveLength(1);
    expect((await sub(c.subscriptionId)).currentPeriodEnd).toBe(inv.periodEnd);
    // an invoice covering no new day is never applied (and alerted)
    await runInPlatformTx((tx) => sink.onInvoicePaid({ ...facts, invoiceId: inv.id + 100_000 }, tx));
    expect((await events(c.subscriptionId, 'paid')).at(-1)!.details).toMatchObject({ applied: false, why: 'no_extension' });

    // B1's apply of a real payment racing the lifecycle tick and a renewal attempt of the same subscription
    const d = await paidCenter(addDays(today, 6));
    const rd = await renewed(d);
    h.odoo.fake.pay((await invoice(rd.invoiceId)).ref);
    await h.odoo.fake.settle();
    await Promise.all([worker.drain(), tickOne(d.subscriptionId, new Date()), lb.renew(d.subscriptionId), lb.renew(d.subscriptionId)]);
    await eventually(async () => {
      await drainAll();
      return (await invoice(rd.invoiceId)).state === 'paid';
    });
    expect(await events(d.subscriptionId, 'paid')).toHaveLength(1);
    expect(await sub(d.subscriptionId)).toMatchObject({ state: 'active', currentPeriodEnd: rd.periodEnd });
    expect(h.sink.paid.filter((p) => p.invoiceId === rd.invoiceId)).toHaveLength(1);
  });

  it('the tick: billing OFF → timers only (a trial ends in past_due, full access; no renewal); billing ON → renewals too', async () => {
    await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    const t = await h.center({ trialEndsAt: addDays(today, -1) });
    const due = await paidCenter(addDays(today, 3));
    const r1 = await lifecycle.tick();
    expect(r1).toMatchObject({ renewals: 0, reminders: 0, voids: 0 });
    expect(await sub(t.subscriptionId)).toMatchObject({ state: 'past_due' });
    expect(await access(t.tenantId)).toBe('full');
    expect(await events(due.subscriptionId, 'invoice_issued')).toHaveLength(0);
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    const r2 = await lifecycle.tick();
    expect(r2.renewals).toBeGreaterThanOrEqual(1);
    expect(await events(due.subscriptionId, 'invoice_issued')).toHaveLength(1);
    // restart-safe: the next tick issues nothing new for it
    await lifecycle.tick();
    expect(await events(due.subscriptionId, 'invoice_issued')).toHaveLength(1);
  }, 60_000);
});
