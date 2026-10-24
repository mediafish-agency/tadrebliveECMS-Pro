/**
 * Phase 10 — the second review's money and billing-security findings (F1, 2026-10-24), each pinned against the fake
 * mediafish v1.4 in cart mode (the reviewers' proofs `_rev2_money/rev2-money.int.spec.ts` and `_rev2_sec/sec-proofs`
 * P4, made real):
 *  #1  an add-on (or its last active price of a period) is never archived while a center holds its packs; a refused
 *      renewal raises `billing_renewal_refused` once per subscription per day;
 *  #2  any applied period document consumes the renewal choice (next_price_id cleared, like the packs' next choices);
 *  #4  set-founding / set-plan «now» refused while a paid period is pending (`renewal_paid`), the tick never rolls a
 *      pending period over on a free subscription, the console's issue refuses a period overlapping the pending one,
 *      set-plan «now» to Basic / founding takes the packs the target plan cannot hold to 0;
 *  #5  undoing a downgrade at the renewal restores the packs held;
 *  #6  a live `change` order is voided by the overrides and the lock / cancellation; a change paid on a subscription no
 *      longer active is recorded, not applied;
 *  #7  «تطبيق دفعة متأخرة» runs the per-product check;
 *  #8  the console's initial / reactivation bill the packs held and the renewal's plan;
 *  #9  a non-public add-on is never sold to the owner by code (the packs a center holds keep renewing);
 *  #11 support extends a trial only up to 44 days in all and never revives a lapsed one;
 *  #12 an order sent with lines whose invoice comes back without lines is never applied;
 *  #13 mediafish's currency must be EGP; create_order's echoed lines must be ours; get_config.cart.max_lines bounds an order.
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday,
  type SaasAdminOrderActionResponse, type SaasBillingReadiness, type SaasCenterBillingView, type SaasSubscriptionDetail,
} from '@ecms/shared';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../../../src/auth/password.js';
import { setBillingDeploymentForTests } from '../../../src/commerce/billing/deployment.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { storedLines } from '../../../src/commerce/billing/lines.js';
import { applyOrderPulled, applyOrderVoided } from '../../../src/commerce/billing/orders/order-apply.js';
import { lockOrder } from '../../../src/commerce/billing/orders/order-rows.js';
import { BillingReadinessService } from '../../../src/commerce/billing/readiness.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { SubscriptionsService } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { getSetting } from '../../../src/commerce/settings/platform-settings.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { platformAdmins, platformAudit } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const PACK = 'learning_storage_5gb';
const PROMO = 'promo_pack_100gb';
const today = cairoToday();
/** noon UTC of a Cairo date (always that Cairo day) */
const at = (day: string) => new Date(`${day}T10:00:00Z`);
const monthEnd = (start: string): string => saasPeriodEnd(start, 'month');
const voidLocally = (orderId: number) => runInPlatformTx(async (tx) => {
  const o = await lockOrder(tx, orderId);
  await applyOrderVoided(tx, o!, 'cancelled', 'lock', { sink: h.app.get(SinkResolver) }, { source: 'admin', local: true });
}, platformDb());

describe.skipIf(!h.up)('Phase 10 review 2 (F1): money and billing security', () => {
  let plans: { standard: number; learning: number; founding: number };
  let prices: { std: { month: number; year: number }; lrn: { month: number; year: number } };
  let packId: number;
  let admin: { id: number; token: string };
  let supportToken = '';
  let accountingToken = '';
  const subs = () => h.app.get(SubscriptionsService);
  const lb = () => h.app.get(SubscriptionBilling);
  const hooks = () => lb().overrideHooks((why) => Object.assign(new Error(why), { why }));

  beforeAll(async () => {
    await t.boot();
    admin = await h.adminToken();
    const mk = async (role: 'support' | 'accounting') => {
      const [a] = await platformDb().insert(platformAdmins).values({
        email: `rev2-${role}-${Date.now().toString(36)}@test.local`, name: `rev2 ${role}`, role, passwordHash: await hashPassword('Platform-pw-123'),
      }).returning();
      return h.tokens.signAccess(a!.id, 0, 'platform');
    };
    supportToken = await mk('support');
    accountingToken = await mk('accounting');
    const p = (await platformDb().execute(sql`select id, code from plans where code in ('standard', 'learning', 'founding')`)).rows as { id: number; code: string }[];
    const id = (c: string) => Number(p.find((x) => x.code === c)!.id);
    plans = { standard: id('standard'), learning: id('learning'), founding: id('founding') };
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
  const center = async (o: { plan: 'standard' | 'learning'; state?: 'trialing' | 'active' | 'past_due' | 'locked'; trialEndsAt?: string | null; start?: string; end?: string; period?: 'month' | 'year'; packs?: number }) => {
    const c = await t.center({ state: o.state ?? 'trialing', trialEndsAt: o.trialEndsAt === undefined ? addDays(today, 5) : o.trialEndsAt, currentPeriodEnd: o.end ?? null });
    const period = o.period ?? 'month';
    const priceId = o.end ? (o.plan === 'learning' ? prices.lrn : prices.std)[period] : null;
    await platformDb().execute(sql`update subscriptions set plan_id = ${plans[o.plan]}, price_id = ${priceId}, period = ${o.end ? period : null},
      current_period_start = ${o.start ?? null}::date where id = ${c.subscriptionId}`);
    if (o.packs) await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${c.subscriptionId}, ${c.tenantId}, ${packId}, ${o.packs})`);
    return c;
  };
  const sub = (id: number) => h.subscriptionOf(id);
  const packs = async (subscriptionId: number, addonId = packId) => (await platformDb().execute(sql`select quantity, next_quantity as next, pending_quantity as pending
    from subscription_addons where subscription_id = ${subscriptionId} and addon_id = ${addonId}`)).rows[0] as { quantity: number; next: number | null; pending: number | null } | undefined;
  const linesOf = async (orderId: number) => (await storedLines(platformDb(), { orderId })).map((l) => [l.code, l.quantity, l.amountGross]);
  const payCard = async (tenantId: number, ref: string) => {
    const step = await t.pay.pay(tenantId, 1, ref, t.card(ref, CARDS.frictionless));
    expect(step.step).toBe('paid');
    await t.settle();
  };
  const override = (tenantId: number, action: 'set-founding' | 'set-plan' | 'force-state' | 'extend-trial', body: Record<string, unknown>, token = admin.token) =>
    h.call<SaasSubscriptionDetail & { code?: string; details?: Record<string, unknown> }>('POST', API.platform.subscriptions.action(tenantId, action), { token, body: { reason: 'قرار الإدارة', ...body } });
  const issue = (tenantId: number, body: Record<string, unknown>) =>
    h.call<SaasAdminOrderActionResponse & { code?: string; details?: Record<string, unknown> }>('POST', API.platform.billing.issue(tenantId), { token: admin.token, body: { reason: 'إصدار يدوي', ...body } });
  const orderState = async (ref: string) => (await t.order(ref)).state;
  /** a trial on Learning that paid Basic for the period starting at its end (pending from T) */
  const prepaidTrial = async () => {
    const T = addDays(today, 5);
    const c = await center({ plan: 'learning', trialEndsAt: T });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'standard' });
    await payCard(c.tenantId, view.order.ref);
    expect(await sub(c.subscriptionId)).toMatchObject({ pendingPlanId: plans.standard, pendingFrom: T });
    return { ...c, T };
  };

  /* ------------------------------------------------------------------ #2 */

  it('#2 a renewal paid with another plan than the renewal choice consumes the choice: next_price_id cleared; the following renewal bills what was paid (Learning + 2 packs)', async () => {
    const start = addDays(today, -10);
    const end = monthEnd(start);
    const c = await center({ plan: 'learning', state: 'active', start, end, packs: 2 });
    await subs().renewalChoice(c.tenantId, 1, { planCode: 'standard' }, await lb().renewalHooks());
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: prices.std.month });
    // the owner changes their mind at the checkout and pays the renewal early as Learning + 2 packs
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } });
    expect(view.order).toMatchObject({ kind: 'renewal', planCode: 'learning', amountGross: 1940 });
    await payCard(c.tenantId, view.order.ref);
    const S = addDays(end, 1);
    const E = monthEnd(S);
    expect(await sub(c.subscriptionId)).toMatchObject({ priceId: prices.lrn.month, nextPriceId: null, pendingPlanId: plans.learning, pendingFrom: S });
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: 2 });
    await subs().rolloverDue(c.subscriptionId, at(S));
    const r = await lb().renew(c.subscriptionId, at(addDays(E, -3)));
    if (r.kind !== 'offered') throw new Error(`renewal ${JSON.stringify(r)}`);
    expect(r.priceId).toBe(prices.lrn.month);
    expect(await linesOf(r.orderId)).toEqual([['learning', 1, 1640], [PACK, 2, 300]]);
  });

  /* ------------------------------------------------------------------ #5 */

  it('#5 undoing a downgrade at the renewal restores the packs held (next_quantity null): the renewal bills them; an explicit quantity still wins', async () => {
    const start = addDays(today, -10);
    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 3 });
    await subs().renewalChoice(c.tenantId, 1, { planCode: 'standard' }, await lb().renewalHooks());
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: 0, pending: null });
    await subs().renewalChoice(c.tenantId, 1, { planCode: 'learning' }, await lb().renewalHooks());
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: null, pending: null });
    expect((await sub(c.subscriptionId)).nextPriceId).toBeNull();
    const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysMonthly: 40 };
    const r = await lb().renew(c.subscriptionId, new Date(), lc);
    if (r.kind !== 'offered') throw new Error(`renewal ${JSON.stringify(r)}`);
    expect(await linesOf(r.orderId)).toEqual([['learning', 1, 1640], [PACK, 3, 450]]);

    // the same undo naming the packs: the request's quantity is the choice
    const d = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 3 });
    await subs().renewalChoice(d.tenantId, 1, { planCode: 'standard' }, await lb().renewalHooks());
    await subs().renewalChoice(d.tenantId, 1, { planCode: 'learning', addons: { [PACK]: 1 } }, await lb().renewalHooks());
    expect(await packs(d.subscriptionId)).toEqual({ quantity: 3, next: 1, pending: null });
  });

  /* ------------------------------------------------------------------ #4 */

  it('#4 set-founding and set-plan «now» are refused while a paid period is pending (renewal_paid); set-plan at the renewal still works', async () => {
    const c = await prepaidTrial();
    const before = await sub(c.subscriptionId);
    const f = await override(c.tenantId, 'set-founding', { founding: true });
    expect(f.status).toBe(409);
    expect(f.body).toMatchObject({ code: 'subscription_override_invalid', details: { action: 'set-founding', why: 'renewal_paid' } });
    const p = await override(c.tenantId, 'set-plan', { planCode: 'learning', period: 'month', when: 'now' });
    expect(p.body).toMatchObject({ code: 'subscription_override_invalid', details: { action: 'set-plan', why: 'renewal_paid' } });
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: before.planId, billingMode: 'invoice', priceId: before.priceId, pendingPlanId: plans.standard, pendingFrom: c.T });
    // the renewal after the pending period may still be chosen by the console
    const r = await override(c.tenantId, 'set-plan', { planCode: 'learning', period: 'month', when: 'renewal' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await sub(c.subscriptionId)).toMatchObject({ nextPriceId: prices.lrn.month, pendingFrom: c.T });
  });

  it('#4 the tick never rolls a pending period over on a free (founding) subscription', async () => {
    const c = await t.center({ free: true });
    await platformDb().execute(sql`update subscriptions set pending_plan_id = ${plans.standard}, pending_from = ${today}::date where id = ${c.subscriptionId}`);
    expect(await subs().rolloverDue(c.subscriptionId, new Date())).toBe(false);
    await h.app.get(LifecycleService).tick(new Date());
    expect(await sub(c.subscriptionId)).toMatchObject({ planId: plans.founding, billingMode: 'free', pendingPlanId: plans.standard });
    await platformDb().execute(sql`update subscriptions set pending_plan_id = null, pending_from = null where id = ${c.subscriptionId}`);
  });

  it('#4 the console\'s issue refuses a period overlapping the pending one (renewal_paid)', async () => {
    const c = await prepaidTrial();
    // the default start of a trial's initial is its end — the pending period's own first day
    const a = await issue(c.tenantId, { kind: 'initial', period: 'month' });
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'renewal_paid' } });
    const b = await issue(c.tenantId, { kind: 'manual', period: 'month', periodStart: today });
    expect(b.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'renewal_paid' } });
    expect((await platformDb().execute(sql`select count(*)::int as n from billing_orders where subscription_id = ${c.subscriptionId} and state <> 'paid'`)).rows[0]).toEqual({ n: 0 });
  });

  it('#4 set-plan «now» to Basic, and to founding, takes the packs the target plan cannot hold to 0 (recorded on the override); the same plan keeps them', async () => {
    const start = addDays(today, -10);
    const a = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 2 });
    await platformDb().execute(sql`update subscription_addons set next_quantity = 4 where subscription_id = ${a.subscriptionId}`);
    const r = await override(a.tenantId, 'set-plan', { planCode: 'standard', when: 'now' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await sub(a.subscriptionId)).toMatchObject({ planId: plans.standard });
    expect(await packs(a.subscriptionId)).toEqual({ quantity: 0, next: null, pending: null });
    const ev = (await platformDb().execute(sql`select details from subscription_events where subscription_id = ${a.subscriptionId} and kind = 'admin_override' order by id desc limit 1`)).rows[0] as { details: Record<string, unknown> };
    expect(ev.details).toMatchObject({ action: 'set-plan', packsRemoved: { [PACK]: 2 } });

    const b = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 3 });
    expect((await override(b.tenantId, 'set-founding', { founding: true })).status).toBe(200);
    expect(await sub(b.subscriptionId)).toMatchObject({ planId: plans.founding, billingMode: 'free' });
    expect(await packs(b.subscriptionId)).toEqual({ quantity: 0, next: null, pending: null });

    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 2 });
    expect((await override(c.tenantId, 'set-plan', { planCode: 'learning', when: 'now' })).status).toBe(200);
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: null });
  });

  /* ------------------------------------------------------------------ #6 */

  it('#6 a forced cancellation voids a live change order (never paid then); so does a forced lock', async () => {
    const start = addDays(today, -10);
    for (const state of ['cancelled', 'locked'] as const) {
      const c = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
      const q = await t.pay.quote(c.tenantId, { planCode: 'learning' });
      expect(q.available).toBe(true);
      const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: q.totalGross });
      const r = await override(c.tenantId, 'force-state', { state });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await t.settle();
      expect(await orderState(view.order.ref)).toBe('cancelled');
      await expect(t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless))).rejects.toMatchObject({ response: { code: 'order_not_payable' } });
      expect(await sub(c.subscriptionId)).toMatchObject({ state, planId: plans.standard });
    }
  });

  it('#6 a change paid on a subscription that is no longer active is recorded, not applied (billing_refund_manual)', async () => {
    const start = addDays(today, -10);
    const c = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    const q = await t.pay.quote(c.tenantId, { planCode: 'learning' });
    const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: q.totalGross });
    // the state moved without the hooks (a payment landing while the lifecycle moves it)
    await platformDb().execute(sql`update subscriptions set state = 'past_due' where id = ${c.subscriptionId}`);
    await payCard(c.tenantId, view.order.ref);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'past_due', planId: plans.standard, priceId: prices.std.month });
    const paid = (await platformDb().execute(sql`select details from subscription_events where subscription_id = ${c.subscriptionId} and kind = 'paid' order by id desc limit 1`)).rows[0] as { details: Record<string, unknown> };
    expect(paid.details).toMatchObject({ applied: false, why: 'change_not_active' });
    expect((await t.alerts('billing_refund_manual')).map((a) => a.details)).toContainEqual(expect.objectContaining({ why: 'change_not_active', kind: 'change' }));
  });

  /* ------------------------------------------------------------------ #1 */

  it('#1 an add-on, or the last active price of a period, is never archived while a center holds its packs (now, pending or chosen); allowed once none is held', async () => {
    const start = addDays(today, -10);
    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 2 });
    const yearly = Number(((await platformDb().execute(sql`select id from addon_prices where addon_id = ${packId} and period = 'year' and active`)).rows[0] as { id: number }).id);
    const call = <T>(method: string, path: string, body?: unknown) => h.call<T & { code?: string; details?: Record<string, unknown> }>(method, path, { token: admin.token, body });
    const held = { code: 'price_immutable', details: { field: 'active', why: 'addon_held' } };
    // the console archives through the engine's bulk action (its «أرشفة»; a PATCH never writes `active`)
    const archive = (model: 'saas-addon' | 'saas-addon-price', id: number, action: 'archive' | 'unarchive' = 'archive') => call('POST', API.bulk(model), { ids: [id], action });
    expect((await archive('saas-addon-price', yearly)).body).toMatchObject(held);
    expect((await archive('saas-addon', packId)).body).toMatchObject(held);
    // moving the price to another period would leave the yearly one without a price too
    expect((await call('PATCH', API.record('saas-addon-price', yearly), { period: 'month' })).body).toMatchObject(held);
    // a new price for the slot is fine: the period keeps an active price
    const repriced = await call<{ id: number }>('PATCH', API.record('saas-addon-price', yearly), { amountGross: 1400 });
    expect(repriced.status, JSON.stringify(repriced.body)).toBe(200);
    const active = (await platformDb().execute(sql`select id, amount_gross::float8 as amount from addon_prices where addon_id = ${packId} and period = 'year' and active`)).rows as { id: number; amount: number }[];
    expect(active.map((x) => x.amount)).toEqual([1400]);
    // a pack only chosen for the renewal, or paid for a later period, holds it too
    await platformDb().execute(sql`update subscription_addons set quantity = 0, next_quantity = 1 where subscription_id = ${c.subscriptionId}`);
    expect((await archive('saas-addon-price', Number(active[0]!.id))).body).toMatchObject(held);
    await platformDb().execute(sql`update subscription_addons set next_quantity = null, pending_quantity = 1 where subscription_id = ${c.subscriptionId}`);
    expect((await archive('saas-addon', packId)).body).toMatchObject(held);
    // nobody holds a pack: allowed (and put back)
    const saved = (await platformDb().execute(sql`select id, quantity, next_quantity, pending_quantity from subscription_addons where addon_id = ${packId}
      and (quantity > 0 or next_quantity > 0 or pending_quantity > 0)`)).rows as { id: number; quantity: number; next_quantity: number | null; pending_quantity: number | null }[];
    await platformDb().execute(sql`update subscription_addons set quantity = 0, next_quantity = null, pending_quantity = null where addon_id = ${packId}`);
    try {
      expect((await archive('saas-addon-price', Number(active[0]!.id))).status).toBe(200);
      expect((await archive('saas-addon-price', Number(active[0]!.id), 'unarchive')).status).toBe(200);
      expect((await archive('saas-addon', packId)).status).toBe(200);
      expect((await archive('saas-addon', packId, 'unarchive')).status).toBe(200);
    } finally {
      for (const r of saved) {
        await platformDb().execute(sql`update subscription_addons set quantity = ${r.quantity}, next_quantity = ${r.next_quantity}, pending_quantity = ${r.pending_quantity} where id = ${r.id}`);
      }
      // the yearly price back to its list figure (later specs bill 1500)
      await platformDb().execute(sql`update addon_prices set active = false where addon_id = ${packId} and period = 'year' and amount_gross <> 1500`);
      await platformDb().execute(sql`update addon_prices set active = true where id = ${yearly}`);
    }
  });

  it('#1 a refused renewal raises billing_renewal_refused once per subscription per day (not only a log line)', async () => {
    const start = addDays(today, -340);
    const c = await center({ plan: 'learning', state: 'active', start, end: saasPeriodEnd(start, 'year'), period: 'year', packs: 2 });
    const yearly = Number(((await platformDb().execute(sql`select id from addon_prices where addon_id = ${packId} and period = 'year' and active`)).rows[0] as { id: number }).id);
    // a price archived behind the hooks' back (an earlier release, a hand edit)
    await platformDb().execute(sql`update addon_prices set active = false where id = ${yearly}`);
    try {
      const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysYearly: 40 };
      expect(await lb().renew(c.subscriptionId, new Date(), lc)).toEqual({ kind: 'refused', why: 'no_price' });
      expect(await lb().renew(c.subscriptionId, new Date(), lc)).toEqual({ kind: 'refused', why: 'no_price' });
      const alerts = (await platformDb().execute(sql`select subject, severity, count, details from ops_alerts where kind = 'billing_renewal_refused' and subject = ${`t:${c.tenantId}`}`)).rows as {
        subject: string; severity: string; count: number; details: Record<string, unknown>;
      }[];
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ severity: 'critical', count: 1, details: { why: 'no_price' } });
    } finally {
      await platformDb().execute(sql`update addon_prices set active = true where id = ${yearly}`);
    }
  });

  /* ------------------------------------------------------------------ #8 */

  it('#8 the console\'s reactivation bills the packs held and the renewal\'s plan (its next price), as renew() does', async () => {
    const ended = addDays(today, -60);
    const a = await center({ plan: 'learning', state: 'locked', trialEndsAt: null, start: addDays(ended, -30), end: ended, packs: 2 });
    const r = await issue(a.tenantId, { kind: 'reactivation', period: 'month' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.order).toMatchObject({ kind: 'reactivation', amountGross: 1940 });
    expect(await linesOf(r.body.order.id)).toEqual([['learning', 1, 1640], [PACK, 2, 300]]);

    // a downgrade chosen for the renewal: the reactivation bills Basic, and so no pack
    const b = await center({ plan: 'learning', state: 'locked', trialEndsAt: null, start: addDays(ended, -30), end: ended, packs: 2 });
    await platformDb().execute(sql`update subscriptions set next_price_id = ${prices.std.month} where id = ${b.subscriptionId}`);
    await platformDb().execute(sql`update subscription_addons set next_quantity = 0 where subscription_id = ${b.subscriptionId}`);
    const s = await issue(b.tenantId, { kind: 'reactivation', period: 'month' });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(await linesOf(s.body.order.id)).toEqual([['standard', 1, 1140]]);
  });

  /* ------------------------------------------------------------------ #9 */

  it('#9 a non-public add-on is never sold to the owner by code (quote, checkout, renewal choice, the issuer\'s owner path); packs a center holds keep renewing', async () => {
    const [promo] = (await platformDb().execute(sql`insert into addons (code, name, limit_key, unit_value, requires_entitlement, max_quantity, is_public)
      values (${PROMO}, '{"ar":"حزمة خاصة","en":"Private pack"}'::jsonb, 'learningStorageBytes', ${100 * 1024 ** 3}, 'learning', 20, false) returning id`)).rows as { id: number }[];
    const promoId = Number(promo!.id);
    await platformDb().execute(sql`insert into addon_prices (addon_id, period, amount_gross, currency, active, odoo_product_code) values
      (${promoId}, 'month', 1, 'EGP', true, 'PROMO-1-M'), (${promoId}, 'year', 10, 'EGP', true, 'PROMO-1-Y')`);
    try {
      const notFound = { response: { code: 'addon_not_found' } };
      const start = addDays(today, -10);
      const a = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start) });
      await expect(t.pay.quote(a.tenantId, { addons: { [PROMO]: 1 } })).rejects.toMatchObject(notFound);
      await expect(subs().renewalChoice(a.tenantId, 1, { addons: { [PROMO]: 1 } }, await lb().renewalHooks())).rejects.toMatchObject(notFound);
      const trial = await center({ plan: 'learning' });
      await expect(t.pay.create(trial.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PROMO]: 1 } })).rejects.toMatchObject(notFound);
      // the issuer itself: an owner's order never carries more of it than the center holds
      const own = await runInPlatformTx((tx) => t.issuer.offer({
        subscriptionId: trial.subscriptionId, kind: 'initial', priceId: prices.lrn.month, periodStart: addDays(today, 5), periodEnd: monthEnd(addDays(today, 5)),
        dueDate: today, actor: 'owner:1', addons: { [PROMO]: 1 },
      }, tx), platformDb());
      expect(own).toMatchObject({ ok: false, reason: 'addon_refused', why: 'addon_not_found', addon: PROMO });

      // a center the operator gave the private pack to: it keeps renewing it (owner and lifecycle), never more
      const b = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start) });
      await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${b.subscriptionId}, ${b.tenantId}, ${promoId}, 1)`);
      await expect(subs().renewalChoice(b.tenantId, 1, { addons: { [PROMO]: 2 } }, await lb().renewalHooks())).rejects.toMatchObject(notFound);
      await subs().renewalChoice(b.tenantId, 1, { addons: { [PROMO]: 1 } }, await lb().renewalHooks());
      await expect(t.pay.quote(b.tenantId, { addons: { [PROMO]: 2 } })).rejects.toMatchObject(notFound);
      const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysMonthly: 40 };
      const r = await lb().renew(b.subscriptionId, new Date(), lc);
      if (r.kind !== 'offered') throw new Error(`renewal ${JSON.stringify(r)}`);
      expect(await linesOf(r.orderId)).toEqual([['learning', 1, 1640], [PROMO, 1, 1]]);
      // the owner pays that renewal with the pack it holds
      const view = await t.pay.create(b.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PROMO]: 1 } });
      expect(view.order).toMatchObject({ kind: 'renewal', amountGross: 1641 });
    } finally {
      await platformDb().execute(sql`delete from billing_lines where addon_id = ${promoId}`);
      await platformDb().execute(sql`delete from billing_orders where id not in (select order_id from billing_lines where order_id is not null) and state in ('draft', 'awaiting_payment', 'pending')`);
      await platformDb().execute(sql`delete from subscription_addons where addon_id = ${promoId}`);
      await platformDb().execute(sql`update addon_prices set active = false where addon_id = ${promoId}`);
      await platformDb().execute(sql`update addons set active = false where id = ${promoId}`);
    }
  });

  /* ------------------------------------------------------------------ #11 */

  it('#11 support extends a trial only while it stays within 44 days in all and never revives a lapsed trial; accounting and the owner may (audited)', async () => {
    const a = await center({ plan: 'learning', trialEndsAt: addDays(today, 5) });
    const ok = await override(a.tenantId, 'extend-trial', { days: 30 }, supportToken);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await sub(a.subscriptionId)).toMatchObject({ trialEndsAt: addDays(today, 35) });
    const more = await override(a.tenantId, 'extend-trial', { days: 10 }, supportToken);
    expect(more.status).toBe(409);
    expect(more.body).toMatchObject({ code: 'subscription_override_invalid', details: { action: 'extend-trial', why: 'trial_cap' } });
    expect(await sub(a.subscriptionId)).toMatchObject({ trialEndsAt: addDays(today, 35) });
    expect((await override(a.tenantId, 'extend-trial', { days: 10 }, accountingToken)).status).toBe(200);
    expect(await sub(a.subscriptionId)).toMatchObject({ trialEndsAt: addDays(today, 45) });
    const audit = await platformDb().select().from(platformAudit).where(and(eq(platformAudit.action, 'subscription.extend-trial'), eq(platformAudit.tenantId, a.tenantId))).orderBy(desc(platformAudit.id));
    expect(audit.map((x) => (x.details as { days?: number }).days)).toEqual([10, 30]);

    // a lapsed trial that never paid: support cannot bring it back; the owner role can
    const b = await center({ plan: 'learning', state: 'past_due', trialEndsAt: addDays(today, -3) });
    const revive = await override(b.tenantId, 'extend-trial', { days: 7 }, supportToken);
    expect(revive.body).toMatchObject({ code: 'subscription_override_invalid', details: { why: 'trial_cap' } });
    expect(await sub(b.subscriptionId)).toMatchObject({ state: 'past_due' });
    expect((await override(b.tenantId, 'extend-trial', { days: 7 })).status).toBe(200);
    expect(await sub(b.subscriptionId)).toMatchObject({ state: 'trialing', trialEndsAt: addDays(today, 7) });
  });

  /* ------------------------------------------------------------------ #7 */

  it('#7 «تطبيق دفعة متأخرة» runs the per-product check: money booked on other products than the order\'s is refused (amount_mismatch), never applied', async () => {
    const c = await center({ plan: 'learning' });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } });
    const o = await t.order(view.order.ref);
    await voidLocally(o.id);
    // the money comes after the void, booked with the same total on other products (an accountant's edit)
    h.odoo.fake.env.linesDrift = { product_code: 'ECMS-STG5-M', delta: -100, compensate: true };
    h.odoo.fake.orderPay(view.order.ref);
    await t.settle();
    const before = await h.call<{ order: { paidAfterVoid: boolean }; lateApplyBlockedBy: string | null }>('GET', API.platform.billing.order(o.id), { token: admin.token });
    expect(before.body.order.paidAfterVoid).toBe(true);
    const r = await h.call<{ code?: string; details?: Record<string, unknown> }>('POST', API.platform.billing.orderAction(o.id, 'apply-late-payment'), { token: admin.token, body: { reason: 'قرار الإدارة' } });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'order_state_conflict', details: { why: 'amount_mismatch' } });
    expect(t.sinkCalls(o.id)).toBe(0);
    expect(await orderState(view.order.ref)).toBe('cancelled');
  });

  /* ------------------------------------------------------------------ #12 */

  it('#12 an order sent with lines whose invoice comes back without lines is never applied (billing_amount_mismatch at lines)', async () => {
    const c = await center({ plan: 'learning' });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 1 } });
    // mediafish answers as v1.3 from now on (its invoice object without lines)
    h.odoo.fake.env.lines = false;
    await t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless)).catch(() => undefined);
    await t.settle();
    const o = await t.order(view.order.ref);
    expect(o.state).not.toBe('paid');
    expect(o.reconcileStatus).toBe('mismatch');
    expect(t.sinkCalls(o.id)).toBe(0);
    expect((await t.alerts('billing_amount_mismatch')).filter((a) => a.subject === o.number).map((a) => a.details)).toContainEqual(expect.objectContaining({ at: 'lines', missing: true }));
  });

  /* ------------------------------------------------------------------ #13 */

  it('#13a mediafish\'s currency must be EGP: readiness `currency_egp` (mediafish 19.0.1.5.1 then refuses and closes its cart too); an order answered in another currency is never offered; money in another currency is never applied', async () => {
    const ready = await h.app.get(BillingReadinessService).check();
    expect(ready.items.find((i) => i.key === 'currency_egp')).toMatchObject({ ok: true, required: true });
    h.odoo.fake.env.currency = 'USD';
    await h.app.get(OdooService).config(0);
    const r: SaasBillingReadiness = await h.app.get(BillingReadinessService).check();
    expect(r.items.find((i) => i.key === 'currency_egp')).toMatchObject({ ok: false, required: true, detail: 'USD' });
    // mediafish (cart 19.0.1.2.1) is «not configured» then: its cart is not available — the checkout is not offered
    expect(r.items.find((i) => i.key === 'cart_api')).toMatchObject({ ok: false, required: true });
    expect(r.ready).toBe(false);
    const a = await center({ plan: 'learning' });
    await expect(t.pay.create(a.tenantId, 1, 'month', new Date(), { planCode: 'learning' })).rejects.toMatchObject({ response: { code: 'checkout_blocked', details: { blockedBy: 'billing_not_ready' } } });

    // ECMS's own check, whatever mediafish does: a create answer in another currency marks the order, never payable
    h.odoo.fake.env.currency = 'EGP';
    await h.app.get(OdooService).ping();
    const b = await center({ plan: 'learning' });
    const vb = await t.pay.create(b.tenantId, 1, 'month', new Date(), { planCode: 'learning' });
    await platformDb().execute(sql`update billing_orders set state = 'draft' where ref = ${vb.order.ref}::uuid`);
    await runInPlatformTx(async (tx) => {
      const o = (await lockOrder(tx, (await t.order(vb.order.ref)).id))!;
      const wire = { ...h.odoo.fake.orderWire(t.fakeOrder(vb.order.ref)), currency: 'USD' };
      expect((await applyOrderPulled(tx, o, wire, { sink: h.app.get(SinkResolver) }, { source: 'poll' })).outcome).toBe('amount_mismatch');
    }, platformDb());
    const ob = await t.order(vb.order.ref);
    expect(ob.reconcileStatus).toBe('mismatch');
    expect((await t.alerts('billing_amount_mismatch')).filter((x) => x.subject === ob.number).map((x) => x.details)).toContainEqual(expect.objectContaining({ at: 'currency', currency: 'USD' }));
    await expect(t.pay.pay(b.tenantId, 1, vb.order.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'order_not_payable' } });

    // a Fawry reference taken in EGP, paid after the company's currency changed: booked in USD → never applied
    const c = await center({ plan: 'learning' });
    const vc = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning' });
    const step = await t.pay.pay(c.tenantId, 1, vc.order.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    h.odoo.fake.env.currency = 'USD';
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    const oc = await t.order(vc.order.ref);
    expect(oc.state).not.toBe('paid');
    expect(t.sinkCalls(oc.id)).toBe(0);
    expect((await t.alerts('billing_amount_mismatch')).filter((x) => x.subject === oc.number).map((x) => x.details)).toContainEqual(expect.objectContaining({ at: 'currency', currency: 'USD' }));
  });

  it('#13b create_order\'s echoed lines are compared with ours before the payment is offered: a drift marks the order, alerts, and it is never payable', async () => {
    h.odoo.fake.env.linesEchoDrift = { product_code: 'ECMS-STG5-M', quantity: 3 };
    const c = await center({ plan: 'learning' });
    const view = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } });
    const o = await t.order(view.order.ref);
    expect(o.reconcileStatus).toBe('mismatch');
    expect(view.order.payable).toBe(false);
    const alert = (await t.alerts('billing_amount_mismatch')).find((a) => a.subject === o.number);
    expect(alert?.details).toMatchObject({ at: 'create', lines: expect.arrayContaining([expect.objectContaining({ product_code: 'ECMS-STG5-M' })]) });
    await expect(t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless))).rejects.toMatchObject({ response: { code: 'order_not_payable' } });
    // an echo that matches: payable as usual
    h.odoo.fake.env.linesEchoDrift = null;
    const d = await center({ plan: 'learning' });
    const ok = await t.pay.create(d.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } });
    expect((await t.order(ok.order.ref)).reconcileStatus).toBeNull();
  });

  it('#13c get_config.cart.max_lines below ECMS\'s 10 bounds an order\'s lines (checkout: lines_unsupported; a quote: blocked)', async () => {
    h.odoo.fake.env.maxLines = 1;
    await h.app.get(OdooService).config(0);
    const c = await center({ plan: 'learning' });
    await expect(t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning', addons: { [PACK]: 2 } })).rejects.toMatchObject({ response: { code: 'lines_unsupported' } });
    // one line still sells
    const one = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning' });
    expect(one.order.lines).toHaveLength(1);
    const start = addDays(today, -10);
    const b = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    const q = await t.pay.quote(b.tenantId, { planCode: 'learning', addons: { [PACK]: 1 } });
    expect(q).toMatchObject({ available: false, blockedBy: 'addon_max' });
    expect((await t.pay.quote(b.tenantId, { planCode: 'learning' })).available).toBe(true);
  });

  /* ------------------------------------------------------------------ the re-review (N1, N3, N4, N6, N7) */

  /** The owner's renewal dialog (web plans.view.ts, pure: imported at run time — the API's tsconfig keeps to its own tree). */
  type RenewalDraft = { planCode: string; period: 'month' | 'year'; packs: number };
  const dialog = async () => (await import(fileURLToPath(new URL('../../../../web/src/app/features/subscription/plans.view.ts', import.meta.url)))) as {
    renewalDraftOf(v: unknown): RenewalDraft;
    renewalDraftForPlan(v: unknown, d: RenewalDraft, planCode: string, plans: unknown, addon: unknown): RenewalDraft;
    renewalRequest(d: RenewalDraft, plans: unknown, addon: unknown): { planCode?: string; period?: 'month' | 'year'; addons?: Record<string, number> };
  };

  it('N1 #5 through the owner\'s dialog: Learning + 3 → Basic at the renewal → back to Learning sends the 3 packs held; the renewal bills them', async () => {
    const ui = await dialog();
    const start = addDays(today, -10);
    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 3 });
    const billing = (await t.billing.view(c.tenantId)) as SaasCenterBillingView;
    const plansOpt = billing.checkout.plans;
    const addon = billing.checkout.addons?.find((a) => a.code === PACK) ?? null;
    const d0 = ui.renewalDraftOf(await subs().centerView(c.tenantId));
    expect(d0).toMatchObject({ planCode: 'learning', packs: 3 });
    await subs().renewalChoice(c.tenantId, 1, ui.renewalRequest(ui.renewalDraftForPlan(await subs().centerView(c.tenantId), d0, 'standard', plansOpt, addon), plansOpt, addon), await lb().renewalHooks());
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: 0, pending: null });
    // reopened: the draft is Basic with 0 packs; the owner picks Learning again
    const v1 = await subs().centerView(c.tenantId);
    const d1 = ui.renewalDraftOf(v1);
    expect(d1).toMatchObject({ planCode: 'standard', packs: 0 });
    const body = ui.renewalRequest(ui.renewalDraftForPlan(v1, d1, 'learning', plansOpt, addon), plansOpt, addon);
    expect(body.addons).toEqual({ [PACK]: 3 });
    await subs().renewalChoice(c.tenantId, 1, body, await lb().renewalHooks());
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 3, next: null, pending: null });
    const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysMonthly: 40 };
    const r = await lb().renew(c.subscriptionId, new Date(), lc);
    if (r.kind !== 'offered') throw new Error(`renewal ${JSON.stringify(r)}`);
    expect(await linesOf(r.orderId)).toEqual([['learning', 1, 1640], [PACK, 3, 450]]);
  });

  it('N1 the console\'s set-plan «at the renewal» back to a plan that holds the packs restores them (a forced 0 → null); an owner\'s own 0 on Learning stays', async () => {
    const start = addDays(today, -10);
    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 2 });
    expect((await override(c.tenantId, 'set-plan', { planCode: 'standard', period: 'month', when: 'renewal' })).status).toBe(200);
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: 0, pending: null });
    const r = await override(c.tenantId, 'set-plan', { planCode: 'learning', period: 'month', when: 'renewal' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await packs(c.subscriptionId)).toEqual({ quantity: 2, next: null, pending: null });
    // the owner chose 0 packs while staying on Learning: not the plan's doing — kept
    const d = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start), packs: 2 });
    await subs().renewalChoice(d.tenantId, 1, { addons: { [PACK]: 0 } }, await lb().renewalHooks());
    expect((await override(d.tenantId, 'set-plan', { planCode: 'learning', period: 'year', when: 'renewal' })).status).toBe(200);
    expect(await packs(d.subscriptionId)).toEqual({ quantity: 2, next: 0, pending: null });
  });

  it('N3 a renewal refused for a center outside the test allowlist is a skip (no alert); `details_required` alerts once per subscription, as a warning', async () => {
    const start = addDays(today, -25);
    const c = await center({ plan: 'learning', state: 'active', start, end: monthEnd(start) });
    const lc = { ...(await getSetting('lifecycle', platformDb())), renewalLeadDaysMonthly: 40 };
    setBillingDeploymentForTests('production');
    try {
      expect(await lb().renew(c.subscriptionId, new Date(), lc)).toEqual({ kind: 'skip', why: 'not_test_tenant' });
    } finally {
      setBillingDeploymentForTests(null);
    }
    const alerts = async (tenantId: number) => (await platformDb().execute(sql`select severity, count, details from ops_alerts
      where kind = 'billing_renewal_refused' and subject = ${`t:${tenantId}`}`)).rows as { severity: string; count: number; details: Record<string, unknown> }[];
    expect(await alerts(c.tenantId)).toEqual([]);
    // no billing details (a center never asked for them; or an environment switch): warned once, never again
    const n = await h.center({ state: 'active', currentPeriodEnd: monthEnd(start) });
    // the issuer builds the customer from the center's owner when it has none: an owner phone it cannot read leaves none
    await platformDb().execute(sql`update tenants set owner_phone = '000' where id = ${n.tenantId}`);
    await platformDb().execute(sql`update subscriptions set plan_id = ${plans.learning}, price_id = ${prices.lrn.month}, period = 'month',
      current_period_start = ${start}::date where id = ${n.subscriptionId}`);
    for (const day of [0, 1, 2]) {
      expect(await lb().renew(n.subscriptionId, new Date(Date.now() + day * 86_400_000), lc)).toEqual({ kind: 'refused', why: 'details_required' });
    }
    expect(await alerts(n.tenantId)).toEqual([expect.objectContaining({ severity: 'warning', count: 1, details: { why: 'details_required' } })]);
    await platformDb().execute(sql`update ops_alerts set acked_at = now() where kind = 'billing_renewal_refused' and subject = ${`t:${n.tenantId}`}`);
    expect(await lb().renew(n.subscriptionId, new Date(Date.now() + 3 * 86_400_000), lc)).toEqual({ kind: 'refused', why: 'details_required' });
    expect(await alerts(n.tenantId)).toHaveLength(1);
  });

  it('N4 the console\'s issue names its refusals in words: a held pack without a price for the period → price_not_set', async () => {
    const ended = addDays(today, -60);
    const c = await center({ plan: 'learning', state: 'locked', trialEndsAt: null, start: addDays(ended, -30), end: ended, packs: 2 });
    const yearly = (await platformDb().execute(sql`select id from addon_prices where addon_id = ${packId} and period = 'year' and active`)).rows as { id: number }[];
    await platformDb().execute(sql`update addon_prices set active = false where addon_id = ${packId} and period = 'year'`);
    try {
      const r = await issue(c.tenantId, { kind: 'reactivation', period: 'year' });
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'price_not_set' } });
    } finally {
      for (const y of yearly) await platformDb().execute(sql`update addon_prices set active = true where id = ${y.id}`);
    }
  });

  it('N6 a forced past_due or read_only voids a live change order too (its prorated period is no longer running)', async () => {
    const start = addDays(today, -10);
    for (const state of ['past_due', 'read_only'] as const) {
      const c = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
      const q = await t.pay.quote(c.tenantId, { planCode: 'learning' });
      const view = await t.pay.change(c.tenantId, 1, { planCode: 'learning', expectedGross: q.totalGross });
      const r = await override(c.tenantId, 'force-state', { state });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await t.settle();
      expect(await orderState(view.order.ref)).toBe('cancelled');
    }
  });

  it('N7 a lifecycle move (a trial\'s end), a forced state and a reactivation by payment mark the center\'s site for a refresh', async () => {
    const dirty = async (tenantId: number) => (await platformDb().execute(sql`select reason from site_refresh_queue where tenant_id = ${tenantId}`)).rows as { reason: string }[];
    const published = async (tenantId: number) => platformDb().execute(sql`insert into site_publications (tenant_id, published, payload) values (${tenantId}, true, '{}'::jsonb)`);
    // a trial that ended yesterday: the tick moves it (trialing → past_due)
    const a = await center({ plan: 'learning', trialEndsAt: addDays(today, -1) });
    await published(a.tenantId);
    const ctx = await h.app.get(LifecycleService).context(new Date());
    const moved = await subs().applyDueEvent(a.subscriptionId, { ...ctx, enforcement: 'off' }, new Date());
    expect(moved).toMatchObject({ kind: 'move', from: 'trialing', to: 'past_due' });
    // the mark is written after the commit (markSiteDirtyAfterCommit): polled
    await expect.poll(() => dirty(a.tenantId)).toEqual([{ reason: 'learning' }]);
    // a forced state (active → past_due)
    const start = addDays(today, -10);
    const b = await center({ plan: 'standard', state: 'active', start, end: monthEnd(start) });
    await published(b.tenantId);
    expect((await override(b.tenantId, 'force-state', { state: 'past_due' })).status).toBe(200);
    await expect.poll(() => dirty(b.tenantId)).toHaveLength(1);
    // a locked center reactivated by its payment
    const ended = addDays(today, -60);
    const c = await center({ plan: 'learning', state: 'locked', trialEndsAt: null, start: addDays(ended, -30), end: ended });
    await published(c.tenantId);
    const v = await t.pay.create(c.tenantId, 1, 'month', new Date(), { planCode: 'learning' });
    await payCard(c.tenantId, v.order.ref);
    expect(await sub(c.subscriptionId)).toMatchObject({ state: 'active' });
    await expect.poll(() => dirty(c.tenantId)).toHaveLength(1);
  });

  /* ------------------------------------------------------------------ #3b */

  it('#3b the checkout\'s preferred plan is the signup\'s choice only for a center that never had a paid period', async () => {
    const c = await center({ plan: 'learning' });
    const [s] = (await platformDb().execute(sql`insert into signups (phone_e164, plan_code) values ('+201055566677', 'standard') returning id`)).rows as { id: number }[];
    await platformDb().execute(sql`update tenants set signup_id = ${s!.id} where id = ${c.tenantId}`);
    const pref = async () => ((await t.billing.view(c.tenantId)) as SaasCenterBillingView).checkout.plans!.find((p) => p.preferred)?.code;
    expect(await pref()).toBe('standard');
    // a paid period (lapsed since): the plan it paid for is the default again, not the signup's choice
    const ended = addDays(today, -20);
    await platformDb().execute(sql`update subscriptions set state = 'locked', trial_ends_at = null, current_period_start = ${addDays(ended, -30)}::date,
      current_period_end = ${ended}::date, price_id = ${prices.lrn.month}, period = 'month' where id = ${c.subscriptionId}`);
    expect(await pref()).toBe('learning');
  });
});
