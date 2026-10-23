/**
 * Phase 10 — the faults of B1's new paths (cart mode, fake mediafish v1.4): a lost create_order answer for an order of
 * lines (the same key and the SAME lines again → one order), a change paid by its Fawry reference after its quote day
 * (the repriced sweep waits for a live reference; the payment applies once), a paid change applied twice (exactly once:
 * the packs never double), the kill switch / billing off / invoice mode refusing changes, a v1.3 → v1.4 upgrade between
 * the quote and the order.
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import type { PaidInvoiceFacts } from '../../../src/commerce/billing/contracts.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { SubscriptionsService } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { env } from '../../../src/config/env.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';

const t = await startCartHarness();
const h = t.h;
const PACK = 'learning_storage_5gb';
const today = cairoToday();
const at = (day: string) => new Date(`${day}T10:00:00Z`);

describe.skipIf(!h.up)('Phase 10 faults (integration, fake mediafish v1.4)', () => {
  let learning: number;
  let lrnMonth: number;
  let packId: number;

  beforeAll(async () => {
    await t.boot();
    learning = Number(((await platformDb().execute(sql`select id from plans where code = 'learning'`)).rows[0] as { id: number }).id);
    lrnMonth = Number(((await platformDb().execute(sql`select id from plan_prices where plan_id = ${learning} and period = 'month' and active`)).rows[0] as { id: number }).id);
    packId = Number(((await platformDb().execute(sql`select id from addons where code = ${PACK}`)).rows[0] as { id: number }).id);
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    h.odoo.fake.env.lines = true;
    await h.app.get(OdooService).config(0);
  });

  /** a Learning center in a running paid month (today its 1st; the dates one period of its price), with billing details */
  const learningCenter = async () => {
    const c = await t.center({ state: 'active', currentPeriodEnd: saasPeriodEnd(today, 'month') });
    await platformDb().execute(sql`update subscriptions set plan_id = ${learning}, price_id = ${lrnMonth}, period = 'month', current_period_start = ${today}::date where id = ${c.subscriptionId}`);
    return c;
  };
  const packs = async (id: number) => ((await platformDb().execute(sql`select quantity from subscription_addons where subscription_id = ${id} and addon_id = ${packId}`)).rows[0] as { quantity: number } | undefined)?.quantity ?? 0;

  it('a lost create_order answer of an order of lines: 503, then the same key with the same lines → one order (replayed)', async () => {
    const c = await t.center({ trialEndsAt: addDays(today, 6) });
    await platformDb().execute(sql`update subscriptions set plan_id = ${learning} where id = ${c.subscriptionId}`);
    h.odoo.fake.faults.push({ callname: 'create_order', kind: 'drop_response' });
    await expect(t.pay.create(c.tenantId, 1, 'month', new Date(), { addons: { [PACK]: 3 } })).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    const [o] = (await platformDb().execute(sql`select id, ref::text as ref from billing_orders where tenant_id = ${c.tenantId}`)).rows as { id: number; ref: string }[];
    const [op] = (await platformDb().execute(sql`select id, state, params from billing_ops where order_id = ${o!.id} and kind = 'create_order'`)).rows as { id: number; state: string; params: Record<string, unknown> }[];
    expect(op!.state).toBe('in_doubt');
    expect((op!.params['lines'] as unknown[]).length).toBe(2);
    await t.worker.runNow([Number(op!.id)]);
    expect((await t.order(o!.ref)).state).toBe('awaiting_payment');
    const calls = h.odoo.fake.callsOf('create_order').filter((x) => x.data['ecms_order_ref'] === o!.ref);
    expect(calls.map((x) => x.replayed)).toEqual([false, true]);
    expect(JSON.stringify(calls[1]!.data['lines'])).toBe(JSON.stringify(calls[0]!.data['lines']));
    // the retried checkout reuses the order (the same period, price and packs)
    const again = await t.pay.create(c.tenantId, 1, 'month', new Date(), { addons: { [PACK]: 3 } });
    expect(again.order.ref).toBe(o!.ref);
    expect(again.order.amountGross).toBe(1640 + 450);
  });

  it('a change paid at a Fawry outlet the next day: the repriced sweep waits for its live reference; paid → applied once', async () => {
    const c = await learningCenter();
    const view = await t.pay.change(c.tenantId, 1, { addons: { [PACK]: 1 }, expectedGross: 150 });
    const step = await t.pay.pay(c.tenantId, 1, view.order.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    // the next day: the reference is live → not voided
    expect(await h.app.get(SubscriptionBilling).repricedSweep(at(addDays(today, 1)))).toBe(0);
    expect((await t.order(view.order.ref)).state).toBe('pending');
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    await t.pay.poll(c.tenantId, view.order.ref, false, new Date(Date.now() + 60_000));
    await t.settle();
    const o = await t.order(view.order.ref);
    expect(o.state).toBe('paid');
    expect(t.sinkCalls(o.id)).toBe(1);
    expect(await packs(c.subscriptionId)).toBe(1);
  });

  it('a paid change handed to the lifecycle twice: applied once (the packs never double)', async () => {
    const c = await learningCenter();
    const view = await t.pay.change(c.tenantId, 1, { addons: { [PACK]: 2 }, expectedGross: 300 });
    await t.pay.pay(c.tenantId, 1, view.order.ref, t.card(view.order.ref, CARDS.frictionless));
    await t.settle();
    const o = await t.order(view.order.ref);
    expect(await packs(c.subscriptionId)).toBe(2);
    const f: PaidInvoiceFacts = {
      invoiceId: o.invoiceId!, ref: o.invoiceRef, tenantId: c.tenantId, subscriptionId: c.subscriptionId, kind: 'change', environment: 'test', priceId: o.priceId,
      period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, amountTotal: 300, paidAt: new Date(), orderId: o.id, orderRef: o.ref,
    };
    expect(await runInPlatformTx((tx) => h.app.get(SubscriptionsService).applyPaid(tx, f, null))).toEqual({ kind: 'duplicate' });
    expect(await packs(c.subscriptionId)).toBe(2);
    expect(await h.subscriptionOf(c.subscriptionId)).toMatchObject({ currentPeriodEnd: saasPeriodEnd(today, 'month') });
  });

  it('changes refused: the kill switch / billing off (billing_unavailable), invoice mode (cart_required), a trial (trial), founding (free_plan)', async () => {
    const c = await learningCenter();
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = true;
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ available: false, blockedBy: 'billing_unavailable' });
    await expect(t.pay.change(c.tenantId, 1, { addons: { [PACK]: 1 }, expectedGross: 150 })).rejects.toMatchObject({ response: { code: 'plan_change_blocked', details: { why: 'billing_unavailable' } } });
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
    await putSetting('billing', { enabled: false, testTenantIds: [], mode: 'cart' }, platformDb());
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ blockedBy: 'billing_unavailable' });
    await t.mode('invoice');
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ blockedBy: 'cart_required' });
    await t.mode('cart');
    await h.app.get(OdooService).ping();
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ available: true });
    const trial = await t.center({ trialEndsAt: addDays(today, 3) });
    expect(await t.pay.quote(trial.tenantId, { planCode: 'learning' })).toMatchObject({ blockedBy: 'trial' });
    const free = await h.center({ free: true });
    expect(await t.pay.quote(free.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ blockedBy: 'free_plan' });
    // an unknown plan / add-on / a quantity out of range: the contract's errors
    await expect(t.pay.quote(c.tenantId, { planCode: 'founding' })).rejects.toMatchObject({ response: { code: 'plan_not_available' } });
    await expect(t.pay.quote(c.tenantId, { addons: { nope: 1 } })).rejects.toMatchObject({ response: { code: 'addon_not_found' } });
    await expect(t.pay.quote(c.tenantId, { addons: { [PACK]: 1.5 } })).rejects.toMatchObject({ response: { code: 'addon_quantity_invalid' } });
  });

  it('mediafish upgraded to v1.4 between a page view (v1.3) and the order: the order goes out with lines', async () => {
    h.odoo.fake.env.lines = false;
    await h.app.get(OdooService).config(0);
    const c = await learningCenter();
    expect(await t.pay.quote(c.tenantId, { addons: { [PACK]: 1 } })).toMatchObject({ blockedBy: 'lines_unsupported' });
    h.odoo.fake.env.lines = true;
    await h.app.get(OdooService).config(0);
    const view = await t.pay.change(c.tenantId, 1, { addons: { [PACK]: 1 }, expectedGross: 150 });
    expect(h.odoo.fake.callsOf('create_order').filter((x) => x.data['ecms_order_ref'] === view.order.ref).at(-1)!.data['lines']).toHaveLength(1);
  });
});
