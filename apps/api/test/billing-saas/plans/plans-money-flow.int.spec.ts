/**
 * Phase 10 «باقتان ومساحة إضافية» — the money paths of B1 end to end against the fake mediafish v1.4 (T1; cart mode):
 * every order has its LINES (billing_lines) and create_order carries them; mediafish books one invoice line per order
 * line; ECMS checks the total AND the money per product; what a paid period buys applies on its first day (now, or the
 * pending plan / packs rolled over that day); a mid-period change is a `change` order of prorated lines, applied at once,
 * never extending the period. Each payment is applied EXACTLY once (one mirror, one sink call, one `paid` event).
 *
 * Paths: trial → Learning + packs (pending until the trial's end) / → Basic; a lapsed trial (a new period at once);
 * upgrade mid-period (+ packs) with the quote to the piastre and a stale quote refused; packs alone on the period's
 * first day; a renewal with its packs; removing packs and downgrading at the renewal (pending, then rolled over); a change
 * racing a live renewal; `renewal_paid`; a v1.3 mediafish; the per-product check; the repriced sweep; the mode switch;
 * the grace's end.
 */
import { randomUUID } from 'node:crypto';
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { API, addDays, cairoToday, fromPiastres, saasDaysInclusive, toPiastres, type SaasChangeQuote, type SaasLineDto } from '@ecms/shared';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import type { PaidInvoiceFacts } from '../../../src/commerce/billing/contracts.js';
import { ModeSwitch } from '../../../src/commerce/billing/mode-switch.js';
import { storedLines } from '../../../src/commerce/billing/lines.js';
import type { OrderRow } from '../../../src/commerce/billing/orders/order-rows.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { LifecycleKicks } from '../../../src/commerce/lifecycle/kicks.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { LifecyclePaymentSink } from '../../../src/commerce/lifecycle/payment-sink.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { SubscriptionsService } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { getSetting, putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { invalidateLearningSetting } from '../../../src/learning/learning-state.js';

const t = await startCartHarness();
const h = t.h;
const PACK = 'learning_storage_5gb';
const today = cairoToday();
/** noon UTC of a Cairo date (always that Cairo day) */
const at = (day: string) => new Date(`${day}T10:00:00Z`);
/** `list` prorated over [from, end] of the period [start, end] — saasProrate's rule (per unit, to the piastre, half up) */
/** the last day of the month period starting on `start` — a paid segment is always ONE period of its price (review #4) */
const monthEnd = (start: string): string => saasPeriodEnd(start, 'month');
const prorated = (list: number, from: string, start: string, end: string): number =>
  fromPiastres(Math.round((toPiastres(list) * saasDaysInclusive(from, end)) / saasDaysInclusive(start, end)));

describe.skipIf(!h.up)('Phase 10 money flow: plans, packs and changes (integration, fake mediafish v1.4, cart mode)', () => {
  let plans: { standard: number; learning: number };
  let prices: { std: { month: number; year: number }; lrn: { month: number; year: number } };
  let packId: number;
  const subs = () => h.app.get(SubscriptionsService);
  const lb = () => h.app.get(SubscriptionBilling);

  beforeAll(async () => {
    await t.boot();
    const p = (await platformDb().execute(sql`select id, code from plans where code in ('standard', 'learning')`)).rows as { id: number; code: string }[];
    plans = { standard: Number(p.find((x) => x.code === 'standard')!.id), learning: Number(p.find((x) => x.code === 'learning')!.id) };
    const pr = (await platformDb().execute(sql`select id, plan_id, period from plan_prices where active`)).rows as { id: number; plan_id: number; period: 'month' | 'year' }[];
    const of = (plan: number, period: 'month' | 'year') => Number(pr.find((x) => Number(x.plan_id) === plan && x.period === period)!.id);
    prices = { std: { month: of(plans.standard, 'month'), year: of(plans.standard, 'year') }, lrn: { month: of(plans.learning, 'month'), year: of(plans.learning, 'year') } };
    packId = Number(((await platformDb().execute(sql`select id from addons where code = ${PACK}`)).rows[0] as { id: number }).id);
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    h.odoo.fake.env.lines = true;
    h.odoo.fake.env.linesDrift = null;
    h.odoo.fake.env.linesMalformed = false;
    await h.app.get(OdooService).config(0);
  });

  /** A center with billing details on `plan`, in `state`, its paid period [start, end] when given, `packs` in force. */
  const center = async (o: { plan: 'standard' | 'learning'; state?: 'trialing' | 'active' | 'past_due'; trialEndsAt?: string | null; start?: string; end?: string; period?: 'month' | 'year'; packs?: number }) => {
    const c = await t.center({ state: o.state ?? 'trialing', trialEndsAt: o.trialEndsAt === undefined ? addDays(today, 5) : o.trialEndsAt, currentPeriodEnd: o.end ?? null });
    const period = o.period ?? 'month';
    const priceId = o.end ? (o.plan === 'learning' ? prices.lrn : prices.std)[period] : null;
    await platformDb().execute(sql`update subscriptions set plan_id = ${plans[o.plan]}, price_id = ${priceId}, period = ${o.end ? period : null},
      current_period_start = ${o.start ?? null}::date where id = ${c.subscriptionId}`);
    if (o.packs) await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${c.subscriptionId}, ${c.tenantId}, ${packId}, ${o.packs})`);
    return c;
  };
  const sub = (id: number) => h.subscriptionOf(id);
  const packs = async (subscriptionId: number) => (await platformDb().execute(sql`select quantity, next_quantity as next, pending_quantity as pending
    from subscription_addons where subscription_id = ${subscriptionId} and addon_id = ${packId}`)).rows[0] as { quantity: number; next: number | null; pending: number | null } | undefined;
  const notes = async (subscriptionId: number, reason: string) => (await platformDb().execute(sql`select details from subscription_events
    where subscription_id = ${subscriptionId} and kind = 'note' and reason = ${reason} order by id`)).rows.map((r) => (r as { details: Record<string, unknown> }).details);
  /** paid by a frictionless card, the callbacks delivered */
  const payCard = async (tenantId: number, ref: string) => {
    const step = await t.pay.pay(tenantId, 1, ref, t.card(ref, CARDS.frictionless));
    expect(step.step).toBe('paid');
    await t.settle();
  };
  const exactlyOnce = async (ref: string, subscriptionId: number) => {
    const o = await t.order(ref);
    expect(o.state).toBe('paid');
    expect(await t.mirrors(o.id)).toHaveLength(1);
    expect(t.sinkCalls(o.id)).toBe(1);
    const paid = (await platformDb().execute(sql`select count(*)::int as n from subscription_events where subscription_id = ${subscriptionId} and kind = 'paid'
      and (details->>'applied')::boolean and details->>'orderId' = ${String(o.id)}`)).rows[0] as { n: number };
    expect(Number(paid.n)).toBe(1);
    return o;
  };
  /** a lifecycle renewal (a local draft) created in mediafish, as when the owner opens its checkout */
  const openInOdoo = async (orderId: number): Promise<string> => {
    const ref = ((await platformDb().execute(sql`select ref::text as ref from billing_orders where id = ${orderId}`)).rows[0] as { ref: string }).ref;
    await (t.pay as unknown as { ensureCreated(o: OrderRow): Promise<OrderRow> }).ensureCreated(await t.order(ref));
    return ref;
  };
  const createCall = (ref: string) => h.odoo.fake.callsOf('create_order').filter((x) => x.data['ecms_order_ref'] === ref).at(-1)!.data;
  const lineShape = (l: SaasLineDto) => ({ kind: l.kind, code: l.code, productCode: l.productCode, quantity: l.quantity, unitGross: l.unitGross, amountGross: l.amountGross, prorated: l.prorated });

  it('a trial pays the Learning plan + 2 packs: ONE order of two lines (1640 + 2 × 150 = 1940) sent as v1.4 lines; paid during the trial → the plan and packs are PENDING until its end; the rollover that day puts them in force', async () => {
    const T = addDays(today, 5);
    const c = await center({ plan: 'learning', trialEndsAt: T });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } });
    expect(view.order).toMatchObject({ kind: 'initial', amountGross: 1940, periodStart: T, planCode: 'learning' });
    expect(view.order.lines!.map(lineShape)).toEqual([
      { kind: 'plan', code: 'learning', productCode: 'ECMS-LRN-M', quantity: 1, unitGross: 1640, amountGross: 1640, prorated: false },
      { kind: 'addon', code: PACK, productCode: 'ECMS-STG5-M', quantity: 2, unitGross: 150, amountGross: 300, prorated: false },
    ]);
    expect(view.order.lines![1]!.description.ar).toContain('مساحة تعلّم إضافية 5 جيجابايت × 2 — اشتراك شهري من');
    // the wire: lines (never product_code), Σ = price_gross; the products upserted with their §24.2 names
    const data = createCall(view.order.ref);
    expect(data['product_code']).toBeUndefined();
    expect(data['price_gross']).toBe(1940);
    expect((data['lines'] as { product_code: string; quantity: number; price_unit_gross: number }[]).map((l) => [l.product_code, l.quantity, l.price_unit_gross]))
      .toEqual([['ECMS-LRN-M', 1, 1640], ['ECMS-STG5-M', 2, 150]]);
    const products = h.odoo.fake.callsOf('upsert_product').map((x) => [x.data['code'], (x.data['name'] as { ar: string }).ar]);
    expect(products).toEqual(expect.arrayContaining([['ECMS-LRN-M', 'اشتراك ECMS Pro (باقة التعلّم) الشهري'], ['ECMS-STG5-M', 'مساحة تعلّم إضافية 5 جيجابايت — شهري']]));
    expect(t.fakeOrder(view.order.ref)).toMatchObject({ viaLines: true, priceGross: 1940 });

    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    // Odoo's invoice: one line per order line (the per-product check passed)
    expect(h.odoo.fake.invoices.get((await t.order(view.order.ref)).invoiceRef)!.amount_total).toBe(1940);
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', planId: plans.learning, priceId: prices.lrn.month, pendingPlanId: plans.learning, pendingFrom: T, currentPeriodStart: T,
    });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 0, next: null, pending: 2 });
    // the owner's page: the pack pending from the trial's end; nothing changes mid-period meanwhile (renewal_paid)
    const v = await subs().centerView(c.tenantId, { change: (s) => lb().changeState(platformDb(), s) });
    // the pending period names its first day (the page: «يمكنك الترقية أو إضافة مساحة بدءًا من …»)
    expect(v.planState).toMatchObject({ addons: [{ code: PACK, quantity: 0, pendingQuantity: 2, pendingFrom: T }], pendingPlan: { code: 'learning', from: T }, change: { available: false, blockedBy: 'renewal_paid' } });
    expect(await subs().rolloverDue(c.subscriptionId, at(addDays(T, -1)))).toBe(false);
    expect(await subs().rolloverDue(c.subscriptionId, at(T))).toBe(true);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, pendingPlanId: null, pendingFrom: null });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: null });
    expect(await notes(c.subscriptionId, 'addons_changed')).toEqual([expect.objectContaining({ addons: { [PACK]: [0, 2] }, source: 'pending' })]);
    // a second rollover changes nothing
    expect(await subs().rolloverDue(c.subscriptionId, at(addDays(T, 1)))).toBe(false);
  });

  it('a trial picks the Basic plan: one plan line (1140); the Learning trial stays in force until its end, then Basic (plan_changed)', async () => {
    const T = addDays(today, 3);
    const c = await center({ plan: 'learning', trialEndsAt: T });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'standard' });
    expect(view.order.lines!.map(lineShape)).toEqual([{ kind: 'plan', code: 'standard', productCode: 'ECMS-STD-M', quantity: 1, unitGross: 1140, amountGross: 1140, prorated: false }]);
    expect((createCall(view.order.ref)['lines'] as unknown[]).length).toBe(1);
    // the Basic product is renamed with its plan (a new upsert key)
    expect(h.odoo.fake.callsOf('upsert_product').some((x) => x.data['code'] === 'ECMS-STD-M' && (x.data['name'] as { ar: string }).ar === 'اشتراك ECMS Pro (الباقة الأساسية) الشهري')).toBe(true);
    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, pendingPlanId: plans.standard, pendingFrom: T, priceId: prices.std.month });
    expect(await packs(c.subscriptionId)).toBeUndefined();
    const v = await subs().centerView(c.tenantId);
    expect(v.planState).toMatchObject({ pendingPlan: { code: 'standard', from: T }, entitlements: { learning: true } });
    await subs().rolloverDue(c.subscriptionId, at(T));
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard, pendingPlanId: null });
    expect(await notes(c.subscriptionId, 'plan_changed')).toEqual([expect.objectContaining({ from: 'learning', to: 'standard', fromDay: T })]);
  });

  it('a lapsed trial (no paid period) pays Learning + 1 pack: a new period from today — the plan and the pack at once', async () => {
    const c = await center({ plan: 'standard', state: 'past_due', trialEndsAt: addDays(today, -4) });
    const view = await t.pay.create(c.tenantId, 1, 'year', new Date(), { planCode: 'learning', addons: { [PACK]: 1 } });
    expect(view.order).toMatchObject({ kind: 'initial', periodStart: today, amountGross: 17900 });
    expect(view.order.lines!.map((l) => [l.productCode, l.amountGross])).toEqual([['ECMS-LRN-Y', 16400], ['ECMS-STG5-Y', 1500]]);
    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active', planId: plans.learning, priceId: prices.lrn.year, period: 'year', pendingPlanId: null, currentPeriodStart: today });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 1, next: null, pending: null });
    expect(await notes(c.subscriptionId, 'plan_changed')).toEqual([expect.objectContaining({ from: 'standard', to: 'learning', source: 'initial' })]);
  });

  it('upgrade mid-period Basic → Learning + 2 packs: (1640 − 1140) and 2 × 150 prorated over the days left of the month, to the piastre; a stale total is refused with the new quote; paid → at once, no extension, the next price re-pointed', async () => {
    const start = addDays(today, -18);
    const end = monthEnd(start);
    const days = saasDaysInclusive(today, end);
    const periodDays = saasDaysInclusive(start, end);
    const planUnit = prorated(500, today, start, end);
    const packUnit = prorated(150, today, start, end);
    const total = fromPiastres(toPiastres(planUnit) + 2 * toPiastres(packUnit));
    const c = await center({ plan: 'standard', state: 'active', start, end });
    await platformDb().execute(sql`update subscriptions set next_price_id = ${prices.std.year} where id = ${c.subscriptionId}`);
    const req = { planCode: 'learning', addons: { [PACK]: 2 } };
    const q: SaasChangeQuote = await t.pay.quote(c.tenantId, req);
    expect(q).toMatchObject({ available: true, blockedBy: null, periodStart: today, periodEnd: end, totalGross: total, renewalReoffered: false, after: { planCode: 'learning', addons: { [PACK]: 2 } } });
    expect(q.lines.map(lineShape)).toEqual([
      { kind: 'plan', code: 'learning', productCode: 'ECMS-LRN-M', quantity: 1, unitGross: planUnit, amountGross: planUnit, prorated: true },
      { kind: 'addon', code: PACK, productCode: 'ECMS-STG5-M', quantity: 2, unitGross: packUnit, amountGross: fromPiastres(2 * toPiastres(packUnit)), prorated: true },
    ]);
    expect(q.lines[0]).toMatchObject({ days, periodDays, listGross: 500, lineNo: 1 });
    expect(q.lines[0]!.description.ar).toBe(`ترقية إلى باقة التعلّم — ${days <= 10 ? `${days} أيام` : `${days} يومًا`} من ${today} إلى ${end}`);
    expect(q.after.learningStorageBytes).toBe(15 * 1024 ** 3);
    // a stale page total: 409 change_quote_changed with the server's quote, nothing created
    await expect(t.pay.change(c.tenantId, 1, { ...req, expectedGross: total - 20 })).rejects.toMatchObject({ response: { code: 'change_quote_changed', details: { quote: { totalGross: total } } } });
    await expect(t.pay.change(c.tenantId, 1, req)).rejects.toMatchObject({ response: { code: 'change_quote_changed' } });
    expect(Number(((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${c.subscriptionId}`)).rows[0] as { n: number }).n)).toBe(0);

    h.odoo.fake.callbackSettings.duplicate = true;
    const view = await t.pay.change(c.tenantId, 1, { ...req, expectedGross: total });
    expect(view.order).toMatchObject({ kind: 'change', amountGross: total, periodStart: today, periodEnd: end, dueDate: today, planCode: 'learning' });
    const o = await t.order(view.order.ref);
    // valid for its Cairo day + 2 (a Fawry reference may finish)
    expect(o.expiresAt!.getTime()).toBeGreaterThan(at(addDays(today, 2)).getTime());
    expect(o.expiresAt!.getTime()).toBeLessThan(at(addDays(today, 3)).getTime());
    expect((createCall(view.order.ref)['lines'] as { price_unit_gross: number }[]).map((l) => l.price_unit_gross)).toEqual([planUnit, packUnit]);
    await payCard(c.tenantId, view.order.ref);
    await t.pay.poll(c.tenantId, view.order.ref, false, new Date(Date.now() + 60_000));
    await t.settle();
    await exactlyOnce(view.order.ref, c.subscriptionId);
    expect(await sub(c.subscriptionId)).toMatchObject({
      state: 'active', planId: plans.learning, priceId: prices.lrn.month, currentPeriodStart: start, currentPeriodEnd: end, nextPriceId: prices.lrn.year, pendingPlanId: null,
    });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: null });
    // never an extension, never a refund alert
    const ext = (await platformDb().execute(sql`select count(*)::int as n from subscription_events where subscription_id = ${c.subscriptionId} and kind = 'period_extended'`)).rows[0] as { n: number };
    expect(Number(ext.n)).toBe(0);
    expect(await t.alerts('billing_refund_manual')).toEqual([]);
    expect(await notes(c.subscriptionId, 'plan_changed')).toEqual([expect.objectContaining({ from: 'standard', to: 'learning', source: 'change' })]);
    // a second quote now: nothing to change (the packs and the plan are in force)
    expect(await t.pay.quote(c.tenantId, req)).toMatchObject({ available: false, blockedBy: 'nothing_to_change' });
    // fewer packs or the Basic plan: a renewal choice, never a negative line
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ available: false, blockedBy: 'downgrade' });
    expect(await t.pay.quote(c.tenantId, { planCode: 'standard' })).toMatchObject({ available: false, blockedBy: 'downgrade' });
  });

  it('review #4: a segment is prorated by its OWN period — the console switches the period at the renewal only, and a yearly price on a monthly segment is refused (period_mismatch), never 2,000.00 for 200.00', async () => {
    const start = addDays(today, -18);
    const end = saasPeriodEnd(start, 'month');
    const c = await center({ plan: 'standard', state: 'active', start, end });
    const admin = await h.adminToken();
    const hooks = lb().overrideHooks((why) => new Error(why));
    // the console: set-plan «now» with another period would re-price the running month as a year — refused
    for (const planCode of ['standard', 'learning']) {
      await expect(subs().override(c.tenantId, 'set-plan', { reason: 'سنوي', planCode, period: 'year', when: 'now' }, admin.id, hooks))
        .rejects.toMatchObject({ response: { code: 'subscription_override_invalid', details: { action: 'set-plan', why: 'period_at_renewal' } } });
    }
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard, priceId: prices.std.month, period: 'month', currentPeriodStart: start, currentPeriodEnd: end });
    // a row an earlier release left so (a yearly price over the monthly dates): no quote, no order, the page says why
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.std.year}, period = 'year' where id = ${c.subscriptionId}`);
    const q = await t.pay.quote(c.tenantId, { planCode: 'learning' });
    expect(q).toMatchObject({ available: false, blockedBy: 'period_mismatch', lines: [], totalGross: 0 });
    await expect(t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: prorated(16400 - 11400, today, start, end) }))
      .rejects.toMatchObject({ response: { code: 'plan_change_blocked', details: { why: 'period_mismatch' } } });
    expect((await subs().centerView(c.tenantId, { change: (s) => lb().changeState(platformDb(), s) })).planState)
      .toMatchObject({ change: { available: false, blockedBy: 'period_mismatch' } });
    expect(Number(((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${c.subscriptionId}`)).rows[0] as { n: number }).n)).toBe(0);
    // the monthly price over the same dates: (1640 − 1140) × days ÷ periodDays
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.std.month}, period = 'month' where id = ${c.subscriptionId}`);
    expect(await t.pay.quote(c.tenantId, { planCode: 'learning' })).toMatchObject({ available: true, totalGross: prorated(500, today, start, end) });
    // a yearly segment priced yearly is fine (the dates are a calendar year)
    const y = await center({ plan: 'standard', state: 'active', start, end: saasPeriodEnd(start, 'year'), period: 'year' });
    expect(await t.pay.quote(y.tenantId, { planCode: 'learning' })).toMatchObject({ available: true, totalGross: prorated(5000, today, start, saasPeriodEnd(start, 'year')) });
  });

  it('review #7: an upgrade keeps what the plan in force includes — a pricier plan without «التعلّم» is refused (entitlement_loss); a pack in force the target plan cannot hold is refused (addon_needs_plan)', async () => {
    const pro = Number(((await platformDb().execute(sql`insert into plans (code, name, billable, is_public, entitlements)
      values ('p10_no_learning', '{"ar":"باقة بلا تعلّم","en":"No learning"}'::jsonb, true, true, '{}'::jsonb) returning id`)).rows[0] as { id: number }).id);
    await platformDb().execute(sql`insert into plan_prices (plan_id, period, amount_gross, odoo_product_code) values (${pro}, 'month', 2000, 'ECMS-NOL-M')`);
    try {
      const l = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 2 });
      expect(await t.pay.quote(l.tenantId, { planCode: 'p10_no_learning' })).toMatchObject({ available: false, blockedBy: 'entitlement_loss', lines: [], totalGross: 0 });
      await expect(t.pay.change(l.tenantId, 1, { planCode: 'p10_no_learning', expectedGross: 360 }))
        .rejects.toMatchObject({ response: { code: 'plan_change_blocked', details: { why: 'entitlement_loss' } } });
      // a Basic center still holding a pack (the console moved it to Basic «now»): the pricier plan cannot hold the pack
      const b = await center({ plan: 'standard', state: 'active', start: today, end: monthEnd(today), packs: 1 });
      expect(await t.pay.quote(b.tenantId, { planCode: 'p10_no_learning' })).toMatchObject({ available: false, blockedBy: 'addon_needs_plan' });
      await expect(t.pay.change(b.tenantId, 1, { planCode: 'p10_no_learning', expectedGross: 860 }))
        .rejects.toMatchObject({ response: { code: 'plan_change_blocked', details: { why: 'addon_needs_plan' } } });
      // the Learning plan includes more and holds the pack: an upgrade as before
      expect(await t.pay.quote(b.tenantId, { planCode: 'learning' })).toMatchObject({ available: true, totalGross: 500 });
      expect(Number(((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id in (${l.subscriptionId}, ${b.subscriptionId})`)).rows[0] as { n: number }).n)).toBe(0);
      // the page: a Learning center at the 20-pack ceiling has nothing to buy — the pricier plan would take «التعلّم» away
      const full = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 20 });
      expect((await subs().centerView(full.tenantId, { change: (x) => lb().changeState(platformDb(), x) })).planState!.change).toEqual({ available: false, blockedBy: 'addon_max' });
    } finally {
      await platformDb().execute(sql`delete from plan_prices where plan_id = ${pro}`);
      await platformDb().execute(sql`delete from plans where id = ${pro}`);
    }
  });

  it('review #6: a paid change must still fit — the pay routes refuse a change order after its Cairo day (re-quoted); one paid after the period moved, or for what is already in force, is recorded and alerted, never applied', async () => {
    const end = monthEnd(today);
    const c = await center({ plan: 'standard', state: 'active', start: today, end });
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: 500 });
    expect(view.order).toMatchObject({ kind: 'change', dueDate: today });
    // the next Cairo day: its proration counted today — no payment starts, the owner asks for a new quote
    const tomorrow = at(addDays(today, 1));
    await expect(t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless), tomorrow))
      .rejects.toMatchObject({ response: { code: 'change_order_stale' } });
    await expect(t.pay.addCard(c.tenantId, 1, view.order.ref, 'ar', tomorrow)).rejects.toMatchObject({ response: { code: 'change_order_stale' } });
    expect((await t.order(view.order.ref)).attemptNo).toBe(0);

    // the period moved before the money came in (a reference paid at an outlet after the renewal started): the change
    // prorated days of a period no longer in force — recorded, alerted, the plan untouched
    const next = addDays(end, 1);
    await platformDb().execute(sql`update subscriptions set current_period_start = ${next}::date, current_period_end = ${monthEnd(next)}::date where id = ${c.subscriptionId}`);
    await payCard(c.tenantId, view.order.ref);
    const o = await t.order(view.order.ref);
    expect(o.state).toBe('paid');
    expect(t.sinkCalls(o.id)).toBe(1);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard, priceId: prices.std.month, currentPeriodEnd: monthEnd(next) });
    const stale = (await platformDb().execute(sql`select details from subscription_events where subscription_id = ${c.subscriptionId} and kind = 'paid'
      and details->>'orderId' = ${String(o.id)}`)).rows.map((r) => (r as { details: Record<string, unknown> }).details);
    expect(stale).toEqual([expect.objectContaining({ applied: false, why: 'change_stale' })]);
    const [mirror] = await t.mirrors(o.id);
    expect((await t.alerts('billing_refund_manual')).at(-1)).toMatchObject({ subject: mirror!.number, details: { why: 'change_stale', kind: 'change' } });

    // a double-paid upgrade: the same change's lines paid a second time — Learning is already in force
    const d = await center({ plan: 'standard', state: 'active', start: today, end });
    const first = await t.pay.change(d.tenantId, 1, { planCode: 'learning', expectedGross: 500 });
    await payCard(d.tenantId, first.order.ref);
    const a = await exactlyOnce(first.order.ref, d.subscriptionId);
    expect(await sub(d.subscriptionId)).toMatchObject({ planId: plans.learning });
    const again: PaidInvoiceFacts = {
      invoiceId: 990_000_101, ref: randomUUID(), tenantId: d.tenantId, subscriptionId: d.subscriptionId, kind: 'change', environment: 'test', priceId: a.priceId,
      period: 'month', periodStart: today, periodEnd: end, amountTotal: 500, paidAt: new Date(), lines: await storedLines(platformDb(), { orderId: a.id }),
    };
    await runInPlatformTx((tx) => h.app.get(LifecyclePaymentSink).onInvoicePaid(again, tx));
    expect(await sub(d.subscriptionId)).toMatchObject({ planId: plans.learning, priceId: prices.lrn.month });
    expect((await t.alerts('billing_refund_manual')).at(-1)).toMatchObject({ subject: 'invoice:990000101', details: { why: 'change_in_force' } });
    expect(await notes(d.subscriptionId, 'plan_changed')).toHaveLength(1);
  });

  it('review #11: a paid change keeps the owner\'s renewal choices — packs it did not touch keep their next quantity; the renewal\'s period maps to the new plan\'s price, or is kept (named in the quote and the event) when the new plan has none', async () => {
    const plus = Number(((await platformDb().execute(sql`insert into plans (code, name, billable, is_public, entitlements)
      values ('p10_plus', '{"ar":"باقة أكبر","en":"Plus"}'::jsonb, true, true, '{"learning":true,"video":true}'::jsonb) returning id`)).rows[0] as { id: number }).id);
    await platformDb().execute(sql`insert into plan_prices (plan_id, period, amount_gross, odoo_product_code) values (${plus}, 'month', 2500, 'ECMS-PLS-M')`);
    const choose = async (subscriptionId: number, nextPack: number) => {
      await platformDb().execute(sql`update subscriptions set next_price_id = ${prices.lrn.year} where id = ${subscriptionId}`);
      await platformDb().execute(sql`update subscription_addons set next_quantity = ${nextPack} where subscription_id = ${subscriptionId}`);
    };
    try {
      // Learning + 2 packs, the renewal chosen yearly with 1 pack; the upgrade to a plan sold monthly only
      const c = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 2 });
      await choose(c.subscriptionId, 1);
      const q = await t.pay.quote(c.tenantId, { planCode: 'p10_plus' });
      expect(q).toMatchObject({ available: true, totalGross: 860, renewalPeriodKept: 'month' });
      const view = await t.pay.change(c.tenantId, 1, { planCode: 'p10_plus', expectedGross: 860 });
      await payCard(c.tenantId, view.order.ref);
      const o = await exactlyOnce(view.order.ref, c.subscriptionId);
      expect(await sub(c.subscriptionId)).toMatchObject({ planId: plus, nextPriceId: null });
      expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: 1, pending: null });
      const ev = (await platformDb().execute(sql`select details from subscription_events where subscription_id = ${c.subscriptionId} and kind = 'paid'
        and details->>'orderId' = ${String(o.id)}`)).rows[0] as { details: Record<string, unknown> };
      expect(ev.details).toMatchObject({ applied: true, renewalPeriodKept: 'month' });

      // the new plan sold yearly too: the yearly choice follows it; the pack the change adds drops its next choice
      const plusYear = Number(((await platformDb().execute(sql`insert into plan_prices (plan_id, period, amount_gross, odoo_product_code)
        values (${plus}, 'year', 25000, 'ECMS-PLS-Y') returning id`)).rows[0] as { id: number }).id);
      const d = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 2 });
      await choose(d.subscriptionId, 1);
      const q2 = await t.pay.quote(d.tenantId, { planCode: 'p10_plus', addons: { [PACK]: 3 } });
      expect(q2).toMatchObject({ available: true, totalGross: 1010 });
      expect(q2.renewalPeriodKept ?? null).toBeNull();
      const v2 = await t.pay.change(d.tenantId, 1, { planCode: 'p10_plus', addons: { [PACK]: 3 }, expectedGross: 1010 });
      await payCard(d.tenantId, v2.order.ref);
      await exactlyOnce(v2.order.ref, d.subscriptionId);
      expect(await sub(d.subscriptionId)).toMatchObject({ planId: plus, nextPriceId: plusYear });
      expect(await packs(d.subscriptionId)).toEqual({ quantity: 3, next: null, pending: null });
    } finally {
      // centers stay on it: the plan and its prices are withdrawn, not deleted
      await platformDb().execute(sql`update plan_prices set active = false where plan_id = ${plus}`);
      await platformDb().execute(sql`update plans set active = false, is_public = false where id = ${plus}`);
    }
  });

  it('packs alone on the first day of a month period: 150 × days ÷ days × 2 = 300.00; the Basic plan cannot hold packs', async () => {
    const c = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today) });
    const q = await t.pay.quote(c.tenantId, { addons: { [PACK]: 2 } });
    expect(q).toMatchObject({ available: true, totalGross: 300 });
    expect(q.lines.map(lineShape)).toEqual([{ kind: 'addon', code: PACK, productCode: 'ECMS-STG5-M', quantity: 2, unitGross: 150, amountGross: 300, prorated: true }]);
    const view = await t.pay.change(c.tenantId, 1, { addons: { [PACK]: 2 }, expectedGross: 300 });
    expect(view.order).toMatchObject({ kind: 'change', planCode: 'learning', amountGross: 300 });
    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, priceId: prices.lrn.month, currentPeriodEnd: monthEnd(today) });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: null });
    // above the add-on's maximum (20)
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 21 } })).toMatchObject({ available: false, blockedBy: 'addon_max' });

    const b = await center({ plan: 'standard', state: 'active', start: today, end: monthEnd(today) });
    expect(await t.pay.quote(b.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ available: false, blockedBy: 'addon_needs_plan' });
    await expect(t.pay.create(b.tenantId, 1, 'month', new Date(), { addons: { [PACK]: 1 } })).rejects.toMatchObject({ response: { code: 'addon_needs_learning_plan' } });
  });

  it('a change racing a live unpaid renewal: the renewal is voided first (plan_change, mediafish confirms), the change paid, the renewal re-offered with the new plan and packs', async () => {
    const start = addDays(today, -25);
    const end = monthEnd(start);
    const c = await center({ plan: 'standard', state: 'active', start, end });
    const r = await lb().renew(c.subscriptionId);
    expect(r).toMatchObject({ kind: 'offered', priceId: prices.std.month });
    if (r.kind !== 'offered') throw new Error('renewal');
    // the renewal is created in mediafish (the owner opened its checkout)
    const rref = await openInOdoo(r.orderId);
    expect(t.fakeOrder(rref)).toMatchObject({ state: 'open' });
    const q = await t.pay.quote(c.tenantId, { planCode: 'learning' });
    expect(q).toMatchObject({ available: true, renewalReoffered: true });
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: q.totalGross });
    expect((await platformDb().execute(sql`select state, cancel_reason from billing_orders where id = ${r.orderId}`)).rows[0]).toMatchObject({ state: 'cancelled', cancel_reason: 'plan_change' });
    expect(t.fakeOrder(rref)).toMatchObject({ state: 'cancelled' });
    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, priceId: prices.lrn.month, currentPeriodEnd: end });
    // the renewal again: the Learning plan (its price is now the subscription's)
    const again = await lb().renew(c.subscriptionId);
    expect(again).toMatchObject({ kind: 'offered', priceId: prices.lrn.month, periodStart: addDays(end, 1) });
    if (again.kind !== 'offered') throw new Error('renewal');
    expect((await storedLines(platformDb(), { orderId: again.orderId })).map((l) => [l.code, l.amountGross])).toEqual([['learning', 1640]]);
  });

  it('the same race with the lifecycle\'s kicks on (production): the renewal re-offered by the void\'s kick is withdrawn in the change\'s transaction; re-offered once the change is paid', async () => {
    const kicks = h.app.get(LifecycleKicks);
    const end = monthEnd(addDays(today, -25));
    const c = await center({ plan: 'standard', state: 'active', start: addDays(today, -25), end });
    const r = await lb().renew(c.subscriptionId);
    if (r.kind !== 'offered') throw new Error('renewal');
    await openInOdoo(r.orderId);
    kicks.enabled = true;
    try {
      const q = await t.pay.quote(c.tenantId, { planCode: 'learning', addons: { [PACK]: 1 } });
      const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', addons: { [PACK]: 1 }, expectedGross: q.totalGross });
      await kicks.idle();
      expect(view.order).toMatchObject({ kind: 'change', state: 'awaiting_payment' });
      const live = (await platformDb().execute(sql`select kind, state from billing_orders where subscription_id = ${c.subscriptionId} and state in ('draft', 'awaiting_payment', 'pending')`)).rows;
      expect(live).toEqual([{ kind: 'change', state: 'awaiting_payment' }]);
      await payCard(c.tenantId, view.order.ref);
      await kicks.idle();
      await exactlyOnce(view.order.ref, c.subscriptionId);
      // the kick re-offered the renewal: the Learning plan and its pack
      const [renewal] = (await platformDb().execute(sql`select id from billing_orders where subscription_id = ${c.subscriptionId} and kind = 'renewal'
        and state in ('draft', 'awaiting_payment', 'pending')`)).rows as { id: number }[];
      expect(renewal).toBeTruthy();
      expect((await storedLines(platformDb(), { orderId: Number(renewal!.id) })).map((l) => [l.code, l.quantity])).toEqual([['learning', 1], [PACK, 1]]);
    } finally {
      kicks.enabled = false;
      await kicks.idle();
    }
  });

  it('a renewal bills its packs; paid before its first day → `renewal_paid` (changes refused until then, the page names the day); the rollover keeps the packs', async () => {
    const end = monthEnd(addDays(today, -25));
    const c = await center({ plan: 'learning', state: 'active', start: addDays(today, -25), end, packs: 3 });
    const r = await lb().renew(c.subscriptionId);
    if (r.kind !== 'offered') throw new Error(`renewal ${JSON.stringify(r)}`);
    expect((await storedLines(platformDb(), { orderId: r.orderId })).map((l) => [l.code, l.quantity, l.amountGross])).toEqual([['learning', 1, 1640], [PACK, 3, 450]]);
    const ref = await openInOdoo(r.orderId);
    await payCard(c.tenantId, ref);
    const o = await exactlyOnce(ref, c.subscriptionId);
    expect(o.expectedGross).toBe(2090);
    const S = addDays(end, 1);
    expect(await sub(c.subscriptionId)).toMatchObject({ pendingPlanId: plans.learning, pendingFrom: S, currentPeriodStart: S });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: null, pending: 3 });
    const v = await subs().centerView(c.tenantId, { change: (s) => lb().changeState(platformDb(), s) });
    expect(v.planState!.change).toEqual({ available: false, blockedBy: 'renewal_paid' });
    expect(v.planState!.addons[0]).toMatchObject({ quantity: 3, pendingQuantity: 3, pendingFrom: S });
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 4 } })).toMatchObject({ available: false, blockedBy: 'renewal_paid' });
    await expect(t.pay.change(c.tenantId, 1, { addons: { [PACK]: 4 }, expectedGross: 1 })).rejects.toMatchObject({ response: { code: 'plan_change_blocked', details: { why: 'renewal_paid' } } });
    await subs().rolloverDue(c.subscriptionId, at(S));
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: null, pending: null });
    // the rollover recorded nothing changed for the packs (3 → 3)
    expect(await notes(c.subscriptionId, 'addons_changed')).toEqual([]);
  });

  it('review #1: a second prepaid period never overwrites the first — the owner\'s checkout, the console and the lifecycle refuse it (renewal_paid); a payment of one anyway is recorded and alerted, the pending period untouched', async () => {
    const start = addDays(today, -25);
    const end = monthEnd(start);
    const S1 = addDays(end, 1);
    const E1 = monthEnd(S1);
    const c = await center({ plan: 'standard', state: 'active', start, end });
    // the first prepaid period: Learning + 3 packs from S1
    const first = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 3 } });
    expect(first.order).toMatchObject({ kind: 'renewal', periodStart: S1, planCode: 'learning' });
    await payCard(c.tenantId, first.order.ref);
    await exactlyOnce(first.order.ref, c.subscriptionId);
    const pending = { planId: plans.standard, pendingPlanId: plans.learning, pendingFrom: S1, currentPeriodStart: S1, currentPeriodEnd: E1, priceId: prices.lrn.month };
    expect(await sub(c.subscriptionId)).toMatchObject(pending);
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 0, next: null, pending: 3 });

    // the owner: the page offers no second period, and the API refuses one
    const page = await t.billing.view(c.tenantId);
    expect(page.checkout).toMatchObject({ available: false, blockedBy: 'renewal_paid' });
    expect(page.cart).toMatchObject({ available: false, blockedBy: 'renewal_paid' });
    await expect(t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'standard' }))
      .rejects.toMatchObject({ response: { code: 'checkout_blocked', details: { blockedBy: 'renewal_paid' } } });
    // the console's «إصدار فاتورة» of the period after
    const admin = await h.adminToken();
    const issued = await h.call<{ code: string; details: { blockedBy: string } }>('POST', API.platform.billing.issue(c.tenantId), { token: admin.token, body: { kind: 'manual', period: 'month', reason: 'فترة أخرى' } });
    expect(issued.status).toBe(409);
    expect(issued.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'renewal_paid' } });
    // the lifecycle, even with a lead that reaches E1 (28 days before a 28-day period does)
    const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysMonthly: 90 };
    expect(await lb().renewalCandidates(platformDb(), today, lc)).not.toContain(c.subscriptionId);
    expect(await lb().renew(c.subscriptionId, new Date(), lc)).toEqual({ kind: 'skip', why: 'renewal_paid' });
    expect(Number(((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${c.subscriptionId} and period_start > ${S1}::date`)).rows[0] as { n: number }).n)).toBe(0);

    // a document of the period after paid anyway (issued before this release): recorded, alerted, nothing overwritten
    const S2 = addDays(E1, 1);
    const facts = (invoiceId: number): PaidInvoiceFacts => ({
      invoiceId, ref: randomUUID(), tenantId: c.tenantId, subscriptionId: c.subscriptionId, kind: 'renewal', environment: 'test', priceId: prices.std.month,
      period: 'month', periodStart: S2, periodEnd: monthEnd(S2), amountTotal: 1140, paidAt: new Date(), lines: [],
    });
    await runInPlatformTx((tx) => h.app.get(LifecyclePaymentSink).onInvoicePaid(facts(990_000_001), tx));
    expect(await runInPlatformTx((tx) => subs().applyPaid(tx, facts(990_000_002), null))).toEqual({ kind: 'not_applied', tenantId: c.tenantId, why: 'renewal_paid' });
    expect(await sub(c.subscriptionId)).toMatchObject(pending);
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 0, next: null, pending: 3 });
    const paidEvents = (await platformDb().execute(sql`select details from subscription_events where subscription_id = ${c.subscriptionId} and kind = 'paid'
      and details->>'invoiceId' in ('990000001', '990000002') order by id`)).rows.map((r) => (r as { details: Record<string, unknown> }).details);
    expect(paidEvents).toEqual([expect.objectContaining({ applied: false, why: 'renewal_paid' }), expect.objectContaining({ applied: false, why: 'renewal_paid' })]);
    expect((await t.alerts('billing_refund_manual')).at(-1)).toMatchObject({ severity: 'critical', details: { why: 'renewal_paid', periodStart: S2 } });

    // S1: the FIRST prepaid period comes into force as paid
    expect(await subs().rolloverDue(c.subscriptionId, at(S1))).toBe(true);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, pendingPlanId: null, pendingFrom: null, currentPeriodEnd: E1 });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: null, pending: null });
  });

  it('remove packs and downgrade at the renewal (PUT renewal): the live renewal of other lines voided and re-offered; paid early → pending Basic, 0 packs; rolled over on its first day; nothing deleted', async () => {
    const end = monthEnd(addDays(today, -25));
    const c = await center({ plan: 'learning', state: 'active', start: addDays(today, -25), end, packs: 2 });
    const r1 = await lb().renew(c.subscriptionId);
    if (r1.kind !== 'offered') throw new Error('renewal');
    // remove one pack: the renewal of 2 packs is voided (a local draft) and offered again with 1
    await subs().renewalChoice(c.tenantId, 1, { addons: { [PACK]: 1 } }, await lb().renewalHooks());
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: 1, pending: null });
    expect((await platformDb().execute(sql`select state, cancel_reason from billing_orders where id = ${r1.orderId}`)).rows[0]).toMatchObject({ state: 'cancelled', cancel_reason: 'plan_change' });
    const r2 = await lb().renew(c.subscriptionId);
    if (r2.kind !== 'offered') throw new Error('renewal 2');
    expect((await storedLines(platformDb(), { orderId: r2.orderId })).map((l) => [l.code, l.quantity])).toEqual([['learning', 1], [PACK, 1]]);
    // downgrade to Basic: the packs are not renewed (Basic holds none)
    await subs().renewalChoice(c.tenantId, 1, { planCode: 'standard' }, await lb().renewalHooks());
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: prices.std.month, planId: plans.learning });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: 0, pending: null });
    const view = await subs().centerView(c.tenantId);
    expect(view.planState).toMatchObject({ nextPlan: { code: 'standard' }, addons: [{ quantity: 2, nextQuantity: 0 }] });
    const r3 = await lb().renew(c.subscriptionId);
    if (r3.kind !== 'offered') throw new Error('renewal 3');
    expect((await storedLines(platformDb(), { orderId: r3.orderId })).map((l) => [l.code, l.productCode, l.amountGross])).toEqual([['standard', 'ECMS-STD-M', 1140]]);
    const ref = await openInOdoo(r3.orderId);
    await payCard(c.tenantId, ref);
    await exactlyOnce(ref, c.subscriptionId);
    const S = addDays(end, 1);
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.learning, pendingPlanId: plans.standard, pendingFrom: S, priceId: prices.std.month, nextPriceId: null });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: 0 });
    // the packs stay in force until the paid period's end
    expect((await subs().centerView(c.tenantId)).planState!.entitlements).toMatchObject({ learning: true });
    await subs().rolloverDue(c.subscriptionId, at(S));
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard, pendingPlanId: null });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 0, next: null, pending: null });
    expect(await notes(c.subscriptionId, 'addons_changed')).toEqual([expect.objectContaining({ addons: { [PACK]: [2, 0] } })]);
    // refused choices
    const trial = await center({ plan: 'learning' });
    await expect(subs().renewalChoice(trial.tenantId, 1, { planCode: 'standard' }, await lb().renewalHooks())).rejects.toMatchObject({ response: { code: 'renewal_choice_blocked', details: { why: 'not_renewing' } } });
    const l = await center({ plan: 'learning', state: 'active', start: addDays(today, -5), end: monthEnd(addDays(today, -5)) });
    await expect(subs().renewalChoice(l.tenantId, 1, { addons: { [PACK]: 21 } }, await lb().renewalHooks())).rejects.toMatchObject({ response: { code: 'renewal_choice_blocked', details: { why: 'addon_max', max: 20 } } });
    await expect(subs().renewalChoice(l.tenantId, 1, { planCode: 'standard', addons: { [PACK]: 1 } }, await lb().renewalHooks())).rejects.toMatchObject({ response: { code: 'renewal_choice_blocked', details: { why: 'addon_needs_plan' } } });
    await expect(subs().renewalChoice(l.tenantId, 1, { addons: { nope_pack: 1 } }, await lb().renewalHooks())).rejects.toMatchObject({ response: { code: 'addon_not_found' } });
    await expect(subs().renewalChoice(l.tenantId, 1, { planCode: 'founding' }, await lb().renewalHooks())).rejects.toMatchObject({ response: { code: 'plan_not_available' } });
  });

  it('a v1.3 mediafish (no lines): a plan alone is a v1.3 create_order (product_code); packs and changes are refused (lines_unsupported)', async () => {
    h.odoo.fake.env.lines = false;
    await h.app.get(OdooService).config(0);
    const c = await center({ plan: 'learning' });
    await expect(t.pay.create(c.tenantId, 1, 'month', new Date(), { addons: { [PACK]: 1 } })).rejects.toMatchObject({ response: { code: 'lines_unsupported' } });
    const view = await t.pay.create(c.tenantId, 1, 'month');
    const data = createCall(view.order.ref);
    expect(data['product_code']).toBe('ECMS-LRN-M');
    expect(data['lines']).toBeUndefined();
    expect(view.order.lines!.map(lineShape)).toEqual([{ kind: 'plan', code: 'learning', productCode: 'ECMS-LRN-M', quantity: 1, unitGross: 1640, amountGross: 1640, prorated: false }]);
    await payCard(c.tenantId, view.order.ref);
    await exactlyOnce(view.order.ref, c.subscriptionId);
    const b = await center({ plan: 'standard', state: 'active', start: addDays(today, -3), end: monthEnd(addDays(today, -3)) });
    expect(await t.pay.quote(b.tenantId, { planCode: 'learning' })).toMatchObject({ available: false, blockedBy: 'lines_unsupported' });
    await expect(t.pay.change(b.tenantId, 1, { planCode: 'learning', expectedGross: 1 })).rejects.toMatchObject({ response: { code: 'lines_unsupported' } });
    expect((await t.billing.view(b.tenantId)).checkout).toMatchObject({ linesSupported: false });
  });

  it('the per-product check (§24.5): a pack line booked 5.00 off with the total compensated → billing_amount_mismatch (at: lines), never applied', async () => {
    const c = await center({ plan: 'standard', state: 'active', start: today, end: monthEnd(today) });
    h.odoo.fake.env.linesDrift = { product_code: 'ECMS-STG5-M', delta: 5, compensate: true };
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', addons: { [PACK]: 1 }, expectedGross: 650 });
    await t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless)).catch(() => undefined);
    await t.settle();
    const o = await t.order(view.order.ref);
    expect(o.state).not.toBe('paid');
    expect(o.reconcileStatus).toBe('mismatch');
    expect(t.sinkCalls(o.id)).toBe(0);
    expect(await packs(c.subscriptionId)).toBeUndefined();
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard });
    const alerts = await t.alerts('billing_amount_mismatch');
    expect(alerts.at(-1)).toMatchObject({ subject: o.number, details: { at: 'lines' } });
  });

  it('review #8: an invoice whose lines are sent but cannot be read is a per-product mismatch (at: lines) — never read as a v1.3 invoice without lines, never applied', async () => {
    const c = await center({ plan: 'standard', state: 'active', start: today, end: monthEnd(today) });
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', addons: { [PACK]: 1 }, expectedGross: 650 });
    h.odoo.fake.env.linesMalformed = true;
    try {
      await t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless)).catch(() => undefined);
      await t.settle();
      const o = await t.order(view.order.ref);
      expect(o.state).not.toBe('paid');
      expect(o.reconcileStatus).toBe('mismatch');
      expect(t.sinkCalls(o.id)).toBe(0);
      expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard });
      expect(await packs(c.subscriptionId)).toBeUndefined();
      expect((await t.alerts('billing_amount_mismatch')).at(-1)).toMatchObject({ subject: o.number, details: { at: 'lines', malformed: true } });
    } finally {
      h.odoo.fake.env.linesMalformed = false;
    }
  });

  it('the repriced sweep: an unpaid change order of yesterday is voided (`repriced`); the renewal it had voided is offered again', async () => {
    const end = monthEnd(addDays(today, -25));
    const c = await center({ plan: 'standard', state: 'active', start: addDays(today, -25), end });
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: (await t.pay.quote(c.tenantId, { planCode: 'learning' })).totalGross });
    expect(await lb().repricedSweep()).toBe(0);
    // a day later
    expect(await lb().repricedSweep(at(addDays(today, 1)))).toBe(1);
    await t.settle();
    expect(await t.order(view.order.ref)).toMatchObject({ state: 'cancelled', cancelReason: 'repriced' });
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.standard });
    expect(await lb().renew(c.subscriptionId)).toMatchObject({ kind: 'offered', priceId: prices.std.month });
  });

  it('the mode switch cart → invoice is refused while packs are in force, pending or chosen (addons, with the count)', async () => {
    const c = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 1 });
    await expect(h.app.get(ModeSwitch).precheck('cart', 'invoice', { force: true })).rejects.toMatchObject({ response: { code: 'mode_switch_refused', details: { why: 'addons' } } });
    await platformDb().execute(sql`update subscription_addons set quantity = 0 where subscription_id = ${c.subscriptionId}`);
    const n = Number(((await platformDb().execute(sql`select count(*)::int as n from subscription_addons where quantity > 0 or coalesce(pending_quantity, 0) > 0 or coalesce(next_quantity, 0) > 0`)).rows[0] as { n: number }).n);
    if (n === 0) await expect(h.app.get(ModeSwitch).precheck('cart', 'invoice', { force: true })).resolves.toBeUndefined();
  });

  it('the grace ends: the day after learning_grace_until is recorded once (an entitlement edge); the owner sees the grace as a stop only with learning.byPlan on', async () => {
    const c = await center({ plan: 'standard', state: 'active', start: addDays(today, -20), end: monthEnd(addDays(today, -20)) });
    const learning = await getSetting('learning', platformDb());
    await putSetting('learning', { ...learning, byPlan: true }, platformDb());
    invalidateLearningSetting();
    await platformDb().execute(sql`update subscriptions set learning_grace_until = ${addDays(today, -1)}::date where id = ${c.subscriptionId}`);
    expect((await subs().centerView(c.tenantId)).planState!.entitlements).toMatchObject({ learning: false, graceUntil: null });
    expect(await subs().graceEdge(c.subscriptionId)).toBe(true);
    expect(await subs().graceEdge(c.subscriptionId)).toBe(false);
    expect(await notes(c.subscriptionId, 'learning_grace_ended')).toEqual([{ until: addDays(today, -1), learning: false }]);
    await platformDb().execute(sql`update subscriptions set learning_grace_until = ${addDays(today, 3)}::date where id = ${c.subscriptionId}`);
    expect((await subs().centerView(c.tenantId)).planState).toMatchObject({ learningGraceUntil: addDays(today, 3), entitlements: { learning: true, source: { learning: 'grace' }, graceUntil: addDays(today, 3) } });
    // byPlan OFF (the deploy's default): nobody loses «التعلّم» — the owner's view announces no stop (no grace in the
    // entitlements); since the second review (F2) a RUNNING grace is reported as the day «التعلّم» stays at least until
    // (learningByPlan false), an ended one not at all
    await putSetting('learning', { ...learning, byPlan: false }, platformDb());
    invalidateLearningSetting();
    expect((await subs().centerView(c.tenantId)).planState).toMatchObject({ learningGraceUntil: addDays(today, 3), learningByPlan: false, entitlements: { learning: false, graceUntil: null } });
    await platformDb().execute(sql`update subscriptions set learning_grace_until = ${addDays(today, -1)}::date where id = ${c.subscriptionId}`);
    expect((await subs().centerView(c.tenantId)).planState).toMatchObject({ learningGraceUntil: null, learningByPlan: false, entitlements: { learning: false, graceUntil: null } });
  });

  it('review #10: the tick\'s rollover and grace steps go on past a failing row (logged, alerted lifecycle_failed); a grace that ended more than 7 days ago is still recorded, once', async () => {
    const start = addDays(today, -3);
    const a = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    const b = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    await platformDb().execute(sql`update subscriptions set pending_plan_id = ${plans.learning}, pending_from = ${today}::date where id in (${a.subscriptionId}, ${b.subscriptionId})`);
    // a grace that ended 10 days ago, never recorded (the tick was down; the step looked back 7 days only)
    const g = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    await platformDb().execute(sql`update subscriptions set learning_grace_until = ${addDays(today, -10)}::date where id = ${g.subscriptionId}`);
    const svc = subs();
    const rollover = svc.rolloverDue.bind(svc);
    const spy = vi.spyOn(svc, 'rolloverDue').mockImplementation(async (id: number, now?: Date) => {
      if (id === a.subscriptionId) throw new Error('a row that cannot roll over');
      return rollover(id, now);
    });
    try {
      const r = await h.app.get(LifecycleService).tick(new Date());
      expect(r.failed).toBeGreaterThanOrEqual(1);
      expect(r.rollovers).toBeGreaterThanOrEqual(1);
      expect(r.graces).toBeGreaterThanOrEqual(1);
    } finally {
      spy.mockRestore();
    }
    expect(await sub(a.subscriptionId)).toMatchObject({ planId: plans.standard, pendingFrom: today });
    expect(await sub(b.subscriptionId)).toMatchObject({ planId: plans.learning, pendingFrom: null });
    expect(await notes(g.subscriptionId, 'learning_grace_ended')).toEqual([expect.objectContaining({ until: addDays(today, -10) })]);
    expect(await t.alerts('lifecycle_failed')).toContainEqual(expect.objectContaining({ subject: `rollover:${a.subscriptionId}`, details: expect.objectContaining({ at: 'rollover' }) }));
    // the next tick: the row rolls over; the grace is not recorded twice
    await h.app.get(LifecycleService).tick(new Date());
    expect(await sub(a.subscriptionId)).toMatchObject({ planId: plans.learning, pendingFrom: null });
    expect(await notes(g.subscriptionId, 'learning_grace_ended')).toHaveLength(1);
  });

  it('20 packs in force on the Learning plan: nothing left to buy → planState.change.blockedBy addon_max', async () => {
    const c = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 20 });
    expect((await subs().centerView(c.tenantId, { change: (s) => lb().changeState(platformDb(), s) })).planState!.change).toEqual({ available: false, blockedBy: 'addon_max' });
    const b = await center({ plan: 'learning', state: 'active', start: today, end: monthEnd(today), packs: 19 });
    expect((await subs().centerView(b.tenantId, { change: (s) => lb().changeState(platformDb(), s) })).planState!.change).toEqual({ available: true, blockedBy: null });
  });
});
