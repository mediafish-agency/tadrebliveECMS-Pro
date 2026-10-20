/**
 * The `billing.mode` switch (cart payments, B4; docs/CART-PAYMENTS-PLAN.md §B.5, §F) through the console's settings PUT
 * (API.platform.settings('billing')) on the cart harness:
 *  - a PUT without `mode` keeps the stored mode (the schema's default would read it as `invoice`);
 *  - invoice → cart: refused while the cart is not ready (readiness `cart_api` / `cart_methods`, named) or an open
 *    invoice has a live Pay-at-Fawry reference; otherwise every open invoice is voided (`mode_switch`; Odoo confirms, a
 *    never-sent one locally), audited, and a renewal is then offered as an ORDER for the same period;
 *  - cart → invoice: drafts cancelled locally (no Odoo call), created orders through cancel_order (Fawry first); refused
 *    while an attempt is live unless `force` — then Fawry cancels it, and a payment that raced it is still applied once;
 *  - without the billing module's switch registered a mode change is refused (fail closed).
 */
import { startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { desc, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday, type PlatformSettingDto } from '@ecms/shared';
import { invoiceById } from '../../../src/commerce/billing/apply.js';
import { SaasInvoiceIssuerService } from '../../../src/commerce/billing/issuer.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { ModeSwitch } from '../../../src/commerce/billing/mode-switch.js';
import { LifecycleKicks } from '../../../src/commerce/lifecycle/kicks.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { getSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { platformAudit } from '../../../src/db/platform.schema.js';
import { registerBillingModeSwitch } from '../../../src/platform/settings/billing-rule.js';

const t = await startCartHarness();
const h = t.h;
const today = cairoToday();

describe.skipIf(!h.up)('the billing.mode switch (HTTP settings PUT)', () => {
  let admin: { id: number; token: string };
  const current = async () => (await h.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'), { token: admin.token })).body;
  const put = async (value: Record<string, unknown>, force?: boolean) => {
    const cur = await current();
    return h.call<PlatformSettingDto<'billing'> & { code?: string; details?: Record<string, unknown> }>('PUT', API.platform.settings('billing'), {
      token: admin.token, body: { value, version: cur.version, ...(force !== undefined ? { force } : {}) },
    });
  };
  const mode = async () => (await getSetting('billing', platformDb())).mode;
  /** nothing live left by an earlier case (the switch acts on every center of the environment) */
  const clean = async () => {
    await platformDb().execute(sql`update billing_orders set state = 'cancelled', cancel_reason = 'admin' where state in ('draft', 'awaiting_payment', 'pending')`);
    await platformDb().execute(sql`update billing_invoices set state = 'cancelled', cancel_reason = 'admin' where state in ('pending', 'open')`);
  };
  const lastAudit = async (action: string) => (await platformDb().select().from(platformAudit).where(eq(platformAudit.action, action)).orderBy(desc(platformAudit.id)).limit(1))[0];
  /** a center with an open invoice-mode invoice (checkout, created in Odoo) */
  const openInvoice = async () => {
    const c = await t.center();
    const co = await t.billing.checkout(c.tenantId, 1, 'month');
    expect(co.invoice.state).toBe('open');
    return { ...c, invoiceId: (await platformDb().execute(sql`select id from billing_invoices where ref = ${co.invoice.ref}::uuid`)).rows.map((r) => Number((r as { id: number }).id))[0]!, ref: co.invoice.ref };
  };

  beforeAll(async () => {
    await t.boot();
    admin = await h.adminToken();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
    await clean();
  });

  it('a PUT without `mode` keeps the stored mode (cart stays cart); an unchanged mode needs no switch', async () => {
    expect(await mode()).toBe('cart');
    const r = await put({ enabled: true, testTenantIds: [] });
    expect(r.status).toBe(200);
    expect(r.body.value.mode).toBe('cart');
    expect(await mode()).toBe('cart');
    await t.mode('invoice');
    expect((await put({ enabled: true, testTenantIds: [] })).body.value.mode).toBe('invoice');
  });

  it('invoice → cart is refused while the cart is not ready (the items named) or an open invoice has a live reference', async () => {
    await t.mode('invoice');
    h.odoo.fake.env.cart = false;
    const notReady = await put({ enabled: true, testTenantIds: [], mode: 'cart' });
    expect(notReady.status).toBe(422);
    expect(notReady.body).toMatchObject({ code: 'mode_switch_refused', details: { why: 'cart_not_ready', failed: expect.arrayContaining(['cart_api', 'cart_methods']) } });
    expect(await mode()).toBe('invoice');
    h.odoo.fake.env.cart = true;

    const c = await openInvoice();
    await platformDb().execute(sql`update billing_invoices set pending_reference = ${JSON.stringify({ method: 'pay_at_fawry', reference: '9100200300', expires_at: new Date(Date.now() + 86_400_000).toISOString() })}::jsonb
      where id = ${c.invoiceId}`);
    const live = await put({ enabled: true, testTenantIds: [], mode: 'cart' });
    expect(live.status).toBe(422);
    expect(live.body).toMatchObject({ code: 'mode_switch_refused', details: { why: 'reference_live', count: 1 } });
    expect(await mode()).toBe('invoice');
    expect((await invoiceById(platformDb(), c.invoiceId))!.state).toBe('open');
  });

  it('invoice → cart voids every open invoice (`mode_switch`, Odoo confirms; a never-sent one locally), audited; the renewal is then an ORDER', async () => {
    await t.mode('invoice');
    const a = await openInvoice();
    // a renewal invoice of a paid center
    const r = await t.center({ state: 'active', currentPeriodEnd: addDays(today, 5), trialEndsAt: null });
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month' where id = ${r.subscriptionId}`);
    await t.settle();
    const lb = h.app.get(SubscriptionBilling);
    const ren = await lb.renew(r.subscriptionId);
    if (ren.kind !== 'issued') throw new Error(ren.kind);
    await t.settle();
    // a third one never sent (stored, the worker has not run): voided locally
    const p = await t.center();
    const pi = await runInPlatformTx((tx) => h.app.get(SaasInvoiceIssuerService).issue({
      subscriptionId: p.subscriptionId, kind: 'initial', priceId: prices.month, periodStart: addDays(today, 5), periodEnd: addDays(today, 34),
      invoiceDate: today, dueDate: today, actor: 'admin:1',
    }, tx), platformDb());
    if (!pi.ok) throw new Error(pi.reason);
    expect((await invoiceById(platformDb(), pi.invoiceId))!.state).toBe('pending');

    const ok = await put({ enabled: true, testTenantIds: [], mode: 'cart' });
    expect(ok.status).toBe(200);
    expect(ok.body.value.mode).toBe('cart');
    expect((await lastAudit('billing.mode_switch'))?.details).toMatchObject({ from: 'invoice', to: 'cart', invoicesVoided: expect.any(Number), forced: false });
    await t.settle();
    expect(await invoiceById(platformDb(), a.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'mode_switch' });
    expect(h.odoo.fake.invoices.get(a.ref)?.state).toBe('cancel');
    expect(await invoiceById(platformDb(), ren.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'mode_switch' });
    expect(await invoiceById(platformDb(), pi.invoiceId)).toMatchObject({ state: 'cancelled', cancelReason: 'mode_switch' });
    expect(h.odoo.fake.callsOf('cancel_invoice').filter((x) => x.data['ecms_invoice_ref'] === pi.ref)).toEqual([]);
    expect(h.sink.voided.filter((v) => v.reason === 'mode_switch').map((v) => v.invoiceId)).toEqual(expect.arrayContaining([a.invoiceId, ren.invoiceId]));
    // in cart mode the same period's renewal is offered as an order (a local draft)
    const again = await lb.renew(r.subscriptionId);
    expect(again).toMatchObject({ kind: 'offered', periodStart: addDays(today, 6) });
    // the kick the sink queued after the commit does the same (kicks are off in tests: run directly)
    expect(h.app.get(LifecycleKicks).enabled).toBe(false);
  });

  it('cart → invoice: drafts cancelled locally, created orders through cancel_order; refused while an attempt is live unless forced — a raced payment still applied once', async () => {
    // a draft renewal order, never sent
    const d = await t.center({ state: 'active', currentPeriodEnd: addDays(today, 5), trialEndsAt: null });
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month' where id = ${d.subscriptionId}`);
    const lb = h.app.get(SubscriptionBilling);
    const draft = await lb.renew(d.subscriptionId);
    if (draft.kind !== 'offered') throw new Error(draft.kind);
    // an order created in Odoo, no attempt
    const created = await t.ready();
    // an order with a live Pay-at-Fawry reference
    const live = await t.ready();
    const step = await t.pay.pay(live.tenantId, 1, live.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);

    const refused = await put({ enabled: true, testTenantIds: [], mode: 'invoice' });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'mode_switch_refused', details: { why: 'attempt_live', count: 1 } });
    expect(await mode()).toBe('cart');
    expect((await t.order(created.ref)).state).toBe('awaiting_payment');

    // forced, while the reference is paid at a kiosk and its doorbell is lost: Odoo answers the cancel paid_not_cancelled
    h.odoo.fake.env.callbackUrl = null;
    h.odoo.fake.kioskPay(step.reference);
    const forced = await put({ enabled: true, testTenantIds: [], mode: 'invoice' }, true);
    expect(forced.status).toBe(200);
    expect(forced.body.value.mode).toBe('invoice');
    expect((await lastAudit('billing.mode_switch'))?.details).toMatchObject({ from: 'cart', to: 'invoice', forced: true, ordersCancelled: expect.any(Number), ordersQueued: expect.any(Number) });
    // the draft: locally, never in Odoo
    expect((await platformDb().execute(sql`select state, cancel_reason from billing_orders where id = ${draft.orderId}`)).rows[0]).toEqual({ state: 'cancelled', cancel_reason: 'mode_switch' });
    const draftRef = ((await platformDb().execute(sql`select ref::text as ref from billing_orders where id = ${draft.orderId}`)).rows[0] as { ref: string }).ref;
    await t.settle();
    expect(await t.order(created.ref)).toMatchObject({ state: 'cancelled', cancelReason: 'mode_switch' });
    expect(t.fakeOrder(created.ref).state).toBe('cancelled');
    const paid = await t.order(live.ref);
    expect(paid.state).toBe('paid');
    expect(t.sinkCalls(paid.id)).toBe(1);
    expect(h.sink.voided.filter((v) => v.orderId && v.reason === 'mode_switch').map((v) => v.orderId)).toEqual(expect.arrayContaining([draft.orderId]));
    expect(h.odoo.fake.callsOf().filter((x) => x.data['ecms_order_ref'] === draftRef)).toEqual([]);
  });

  it('without the billing module\'s switch registered, a mode change is refused (fail closed)', async () => {
    registerBillingModeSwitch(null);
    try {
      const r = await put({ enabled: true, testTenantIds: [], mode: 'invoice' });
      expect(r.status).toBe(503);
      expect(await mode()).toBe('cart');
      // the rest of the setting still saves (mode unchanged)
      expect((await put({ enabled: true, testTenantIds: [] })).status).toBe(200);
    } finally {
      registerBillingModeSwitch(h.app.get(ModeSwitch));
    }
  });
});
