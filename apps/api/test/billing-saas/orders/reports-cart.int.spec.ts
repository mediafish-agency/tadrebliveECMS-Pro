/**
 * The console's billing figures with cart payments (B4; docs/CART-PAYMENTS-PLAN.md §B.7) on the cart harness:
 *  - aging: invoice mode lists the open invoices only (tagged `invoice`); cart mode adds the live ORDERS past their
 *    due date (tagged `order`, amount = expected_gross), never a paid one or one not due yet;
 *  - revenue is unchanged: a paid order's mirror invoice is invoiced on the payment day, its payment collected;
 *  - reconciliation lists the order findings of the nightly order reconciliation (tagged `order`) next to the
 *    invoice ones, never twice;
 *  - outstanding (metrics rollup + the dashboard KPIs) = the open invoices' residual + Σ expected_gross of live orders.
 */
import { startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday, type PlatformDashboardDto, type SaasAgingReport, type SaasReconciliationReport, type SaasRevenueReport,
} from '@ecms/shared';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { billingDay, billingKpis } from '../../../src/commerce/metrics/metrics.service.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';

const t = await startCartHarness();
const h = t.h;
const today = cairoToday();

describe.skipIf(!h.up)('billing reports with cart payments (HTTP)', () => {
  let admin: { id: number; token: string };
  const aging = async (asOf: string) => (await h.call<SaasAgingReport>('GET', `${API.platform.billing.aging}?asOf=${asOf}`, { token: admin.token })).body;

  beforeAll(async () => {
    await t.boot();
    admin = await h.adminToken();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  it('aging: invoice mode lists open invoices (tagged invoice); cart mode adds live orders past their due date (tagged order)', async () => {
    // an open invoice left from invoice mode, due today
    await t.mode('invoice');
    const ci = await t.center();
    const co = await t.billing.checkout(ci.tenantId, 1, 'month');
    expect(co.invoice.state).toBe('open');
    const inv = (await aging(addDays(today, 2))).rows.filter((r) => r.tenantId === ci.tenantId);
    expect(inv).toEqual([expect.objectContaining({ source: 'invoice', invoiceId: expect.any(Number), orderId: null, number: co.invoice.number, daysOverdue: 2, bucket: '1_30', amountResidual: 1140 })]);

    // cart mode: an order created today (due today) and a renewal offered (due in 4 days)
    await t.mode('cart');
    const a = await t.ready();
    const oa = await t.order(a.ref);
    const r = await t.center({ state: 'active', currentPeriodEnd: addDays(today, 3), trialEndsAt: null });
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month' where id = ${r.subscriptionId}`);
    const offered = await runInPlatformTx((tx) => t.issuer.offer({
      subscriptionId: r.subscriptionId, kind: 'renewal', priceId: prices.month, periodStart: addDays(today, 4), periodEnd: saasPeriodEnd(addDays(today, 4), 'month'),
      dueDate: addDays(today, 4), actor: 'system',
    }, tx), platformDb());
    if (!offered.ok) throw new Error(offered.reason);

    const at2 = await aging(addDays(today, 2));
    expect(at2.rows.filter((x) => x.tenantId === a.tenantId)).toEqual([
      expect.objectContaining({ source: 'order', orderId: oa.id, invoiceId: null, number: oa.number, amountResidual: 1140, daysOverdue: 2, bucket: '1_30', subscriptionState: 'trialing' }),
    ]);
    // the renewal is not due yet on that day; the invoice left from invoice mode is still listed (tagged)
    expect(at2.rows.some((x) => x.orderId === offered.orderId)).toBe(false);
    expect(at2.rows.find((x) => x.tenantId === ci.tenantId)).toMatchObject({ source: 'invoice' });
    const at10 = await aging(addDays(today, 10));
    expect(at10.rows.find((x) => x.orderId === offered.orderId)).toMatchObject({ source: 'order', daysOverdue: 6 });
    // the buckets add the orders
    const b = at10.buckets.find((x) => x.bucket === '1_30')!;
    expect(b.amount).toBeCloseTo(at10.rows.filter((x) => x.bucket === '1_30').reduce((s, x) => s + x.amountResidual, 0), 2);
    // paid: gone from aging
    const step = await t.pay.pay(a.tenantId, 1, a.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    expect((await aging(addDays(today, 2))).rows.some((x) => x.orderId === oa.id)).toBe(false);
    // invoice mode again: orders are never listed
    await t.mode('invoice');
    expect((await aging(addDays(today, 10))).rows.every((x) => x.source === 'invoice')).toBe(true);
  });

  it('revenue is unchanged: a paid order\'s mirror invoice is invoiced on the payment day and its payment collected', async () => {
    const month = today.slice(0, 7);
    const rev = async () => (await h.call<SaasRevenueReport>('GET', `${API.platform.billing.revenue}?from=${month}&to=${month}`, { token: admin.token })).body.rows[0]!;
    const before = await rev();
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    // a live order alone is never invoiced
    expect((await rev()).invoiceCount).toBe(before.invoiceCount);
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    const after = await rev();
    expect(after.invoiceCount).toBe(before.invoiceCount + 1);
    expect(after.invoicedGross).toBe(before.invoicedGross + 1140);
    expect(after.collectedGross).toBe(before.collectedGross + 1140);
    expect(after.paidCount).toBe(before.paidCount + 1);
  });

  it('reconciliation lists order findings (tagged order) next to invoice ones, never twice', async () => {
    const lost = await t.ready();
    const ol = await t.order(lost.ref);
    // Odoo no longer knows the order (a restored backup): missing_in_odoo
    h.odoo.fake.orders.delete(lost.ref);
    const paid = await t.ready();
    const st = await t.pay.pay(paid.tenantId, 1, paid.ref, { method: 'pay_at_fawry' });
    if (st.step !== 'reference') throw new Error(st.step);
    h.odoo.fake.kioskPay(st.reference);
    await t.settle();
    const op = await t.order(paid.ref);
    // ECMS paid, Odoo not any more (the accountant reset it): ecms_paid_odoo_unpaid on the ORDER (its mirror's invoice check is the invoice's)
    h.odoo.fake.orders.get(paid.ref)!.state = 'cancelled';
    const r = await h.app.get(BillingReconciler).run();
    expect(r.compared).toBeGreaterThan(0);
    const rep = (await h.call<SaasReconciliationReport>('GET', `${API.platform.billing.reconciliation}?days=1`, { token: admin.token })).body;
    expect(rep.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'order', orderId: ol.id, invoiceId: null, number: ol.number, kind: 'missing_in_odoo', ecmsState: 'awaiting_payment' }),
      expect.objectContaining({ source: 'order', orderId: op.id, invoiceId: op.invoiceId, number: op.number, kind: 'ecms_paid_odoo_unpaid', ecmsState: 'paid' }),
    ]));
    // one row per finding: an order finding never comes back as an invoice row
    const keys = rep.items.map((i) => `${i.kind}:${i.number}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(rep.items.filter((i) => i.number === op.number && i.source === 'invoice')).toEqual([]);
  });

  it('outstanding = the open invoices\' residual + Σ expected_gross of live orders (metrics rollup and the dashboard)', async () => {
    const before = await billingKpis(platformDb(), today);
    const dayBefore = await billingDay(platformDb(), today);
    const c = await t.ready();
    const k = await billingKpis(platformDb(), today);
    expect(k.outstanding).toBe(before.outstanding + 1140);
    expect((await billingDay(platformDb(), today)).outstanding).toBe(dayBefore.outstanding + 1140);
    const dash = (await h.call<PlatformDashboardDto>('GET', API.platform.dashboard, { token: admin.token })).body;
    expect(dash.kpis.find((x) => x.key === 'outstanding')?.value).toBe(k.outstanding);
    // paid: no longer owed
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    expect((await billingKpis(platformDb(), today)).outstanding).toBe(before.outstanding);
  });
});
