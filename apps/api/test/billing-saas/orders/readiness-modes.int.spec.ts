/**
 * The billing gate in both `billing.mode`s (cart payments integration; docs/CART-PAYMENTS-PLAN.md §B.5 «readiness»):
 * odooBillingReady() is mode-aware — the portal payment is required in invoice mode only; cart mode needs
 * `get_config.cart` available with at least one method instead. Every ping records both checklists in billing_cursor
 * (`last_ping_ok` invoice, `last_ping_cart_ok` cart) and every caller of the gate reads the one of the CURRENT mode:
 *  - the checkout (CenterBillingService.context → the invoice checkout and the cart's blocks / POST orders);
 *  - the restrictions (LifecycleService.context().billingReady → RESTRICT_OK);
 *  - the reminders / renewals (OdooService.billingReady), the worker's probe (ping().billingReady);
 *  - the console readiness (portal_payment informative in cart mode, cart_api / cart_methods required).
 * A mode switch needs no new ping: the console's readiness check (which B4's switch runs first) records both; an
 * invoice-mode ping adds no Odoo call (the cart checklist from the cached get_config), a cart-mode ping reads it fresh.
 */
import { startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_LIFECYCLE, addDays, cairoToday } from '@ecms/shared';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { BillingReadinessService } from '../../../src/commerce/billing/readiness.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { SubscriptionsService, type DueStepResult } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { tenants } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const LC = DEFAULT_LIFECYCLE;
const DAY = 86_400_000;

describe.skipIf(!h.up)('the billing gate in invoice and cart mode (integration)', () => {
  let odoo: OdooService;
  let lifecycle: LifecycleService;
  let subs: SubscriptionsService;
  let lb: SubscriptionBilling;
  const today = cairoToday();
  const at = (date: string): Date => new Date(`${date}T10:00:00Z`);
  const cursor = async () => (await platformDb().execute(sql`select last_ping_ok as inv, last_ping_cart_ok as cart from billing_cursor where id = 1`)).rows[0] as { inv: boolean | null; cart: boolean | null };
  /** the recorded ping moved to `now` — its two checklists kept as the real ping wrote them */
  const pingMovedTo = (now: Date) => platformDb().execute(sql`update billing_cursor set last_ping_at = ${now} where id = 1`);
  const tickOne = async (id: number, now: Date): Promise<DueStepResult[]> => {
    await pingMovedTo(now);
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
  /** the required readiness items that fail (totp_enrolled aside: the harness has no console account) */
  const failing = (r: { items: { key: string; ok: boolean; required: boolean }[] }) => r.items.filter((i) => i.required && !i.ok && i.key !== 'totp_enrolled').map((i) => i.key);
  const access = async (tenantId: number) => (await platformDb().select({ a: tenants.access }).from(tenants).where(eq(tenants.id, tenantId)))[0]!.a;
  /** a center whose paid month ended yesterday, its renewal order offered `offeredDaysAgo` before its grace ends */
  const pastDueWithOffer = async () => {
    const E = addDays(today, -1);
    const prices = await h.prices();
    const c = await t.center({ state: 'active', currentPeriodEnd: E, trialEndsAt: null });
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month', current_period_start = ${addDays(E, -27)}::date where id = ${c.subscriptionId}`);
    await t.settle();
    const r = await lb.renew(c.subscriptionId);
    if (r.kind !== 'offered') throw new Error(`renewal not offered: ${JSON.stringify(r)}`);
    expect(await tickOne(c.subscriptionId, new Date())).toEqual([{ kind: 'move', from: 'active', to: 'past_due' }]);
    const grace = at(addDays(E, 1 + LC.paidGraceDays));
    await platformDb().execute(sql`update billing_orders set offered_at = ${new Date(grace.getTime() - 4 * DAY)} where id = ${r.orderId}`);
    return { ...c, grace };
  };

  beforeAll(async () => {
    await t.boot();
    odoo = h.app.get(OdooService);
    lifecycle = h.app.get(LifecycleService);
    subs = h.app.get(SubscriptionsService);
    lb = h.app.get(SubscriptionBilling);
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    await putSetting('enforcement', 'on', platformDb());
  });

  it('portal payment OFF: invoice mode not ready, cart mode ready — the checkout, RESTRICT_OK and the probe follow the mode, no new ping on a switch', async () => {
    h.odoo.fake.env.portalPaymentEnabled = false;
    await t.mode('invoice');
    // the console's readiness (B4's switch asks it first) pings WITH the cart checklist; an invoice-mode ping alone adds
    // no Odoo call (its cart checklist comes from the cached get_config)
    await h.app.get(BillingReadinessService).check();
    expect(await cursor()).toEqual({ inv: false, cart: true });
    const before = h.odoo.fake.callsOf('get_config').length;
    const p = await odoo.ping();
    expect(h.odoo.fake.callsOf('get_config').length).toBe(before);
    expect(p).toMatchObject({ ok: true, portalPaymentEnabled: false, billingReady: false, cartReady: true, cart: { available: true, methods: ['card', 'pay_at_fawry', 'wallet', 'myfawry'] } });
    expect(await cursor()).toEqual({ inv: false, cart: true });
    const c = await t.center();

    // invoice mode: the gate is closed exactly as before (the portal payment is required)
    expect(await odoo.billingReady()).toBe(false);
    expect(await odoo.pingReady()).toBe(false);
    expect((await lifecycle.context()).billingReady).toBe(false);
    expect((await h.app.get(CenterBillingService).view(c.tenantId)).checkout).toMatchObject({ available: false, blockedBy: 'billing_not_ready' });
    await expect(h.app.get(CenterBillingService).checkout(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'checkout_blocked', details: { blockedBy: 'billing_not_ready' } } });

    // cart mode: open — WITHOUT a new ping (the cart checklist was recorded by the same ping)
    const calls = h.odoo.fake.callsOf('ping').length;
    await t.mode('cart');
    expect(await odoo.billingReady()).toBe(true);
    expect(await odoo.pingReady()).toBe(true);
    expect((await lifecycle.context()).billingReady).toBe(true);
    const view = await h.app.get(CenterBillingService).view(c.tenantId);
    expect(view.cart).toMatchObject({ available: true, blockedBy: null });
    const order = await t.pay.create(c.tenantId, 1, 'month');
    expect(order.order.state).toBe('awaiting_payment');
    expect(h.odoo.fake.callsOf('ping').length).toBe(calls);

    // the worker's probe and the console's «اختبار الاتصال» read the current mode's checklist
    expect(await odoo.ping()).toMatchObject({ billingReady: true, cartReady: true });
    const r = await h.app.get(BillingReadinessService).check();
    expect(failing(r)).toEqual([]);
    expect(r.items.find((i) => i.key === 'portal_payment')).toMatchObject({ ok: false, required: false });
    expect(r.items.filter((i) => i.key === 'cart_api' || i.key === 'cart_methods').map((i) => [i.key, i.ok, i.required])).toEqual([['cart_api', true, true], ['cart_methods', true, true]]);
    await t.mode('invoice');
    const ri = await h.app.get(BillingReadinessService).check();
    expect(failing(ri)).toEqual(['portal_payment']);
    expect(ri.items.find((i) => i.key === 'portal_payment')).toMatchObject({ ok: false, required: true });
  });

  it('the cart addon missing (or no method): cart mode not ready — no order, no restriction — while invoice mode is unchanged', async () => {
    for (const set of [() => { h.odoo.fake.env.cart = false; }, () => { h.odoo.fake.env.cartMethods = []; }]) {
      await t.reset();
      set();
      const calls = h.odoo.fake.callsOf('get_config').length;
      const p = await odoo.ping();
      // cart mode: get_config read fresh with the ping
      expect(h.odoo.fake.callsOf('get_config').length).toBe(calls + 1);
      expect(p).toMatchObject({ ok: true, cartReady: false, billingReady: false });
      expect(await cursor()).toEqual({ inv: true, cart: false });
      expect(await odoo.billingReady()).toBe(false);
      expect((await lifecycle.context()).billingReady).toBe(false);
      const c = await t.center();
      await expect(t.pay.create(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'checkout_blocked', details: { blockedBy: 'billing_not_ready' } } });
      expect((await h.app.get(CenterBillingService).view(c.tenantId)).cart).toMatchObject({ available: false, blockedBy: 'billing_not_ready' });
      const r = await h.app.get(BillingReadinessService).check();
      expect(failing(r)).toEqual(expect.arrayContaining(['cart_methods']));
      expect(failing(r).every((k) => k === 'cart_api' || k === 'cart_methods')).toBe(true);
      // invoice mode: ready as before (the cart is informative there)
      await t.mode('invoice');
      expect(await odoo.billingReady()).toBe(true);
      expect(failing(await h.app.get(BillingReadinessService).check())).toEqual([]);
    }
  });

  it('restrictions in cart mode apply with the portal payment off (RESTRICT_OK reads the cart checklist), and never while the cart is not ready', async () => {
    h.odoo.fake.env.portalPaymentEnabled = false;
    await odoo.ping();
    const a = await pastDueWithOffer();
    expect(await tickOne(a.subscriptionId, a.grace)).toEqual([{ kind: 'move', from: 'past_due', to: 'read_only' }]);
    expect(await access(a.tenantId)).toBe('read_only');

    // the same center shape while the cart is not ready (no method): billing not ready → no restriction
    await t.reset();
    await putSetting('enforcement', 'on', platformDb());
    h.odoo.fake.env.cartMethods = [];
    await odoo.ping();
    const b = await pastDueWithOffer();
    const [blocked] = await tickOne(b.subscriptionId, b.grace);
    expect(blocked).toMatchObject({ kind: 'blocked', from: 'past_due', to: 'read_only' });
    expect(await access(b.tenantId)).toBe('full');
  });
});
