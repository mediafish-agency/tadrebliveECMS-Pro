/**
 * The console's ORDERS (cart payments, B4; docs/CART-PAYMENTS-PLAN.md §B.7) over HTTP on the cart harness (the fake
 * Odoo v1.2, the real app, B3's real sink): GET API.platform.billing.order(id) — the Odoo mirror, the attempts (never
 * card data), the mirror invoice, the payments, events and ops — and the audited actions (a reason each; platform_audit
 * `billing.order.<action>`, the subscription's timeline, billing_events): resync, cancel, reset-payment,
 * apply-late-payment (refused while a sibling order of the period is paid or live). «إصدار فاتورة» in cart mode offers an
 * ORDER; a mirror invoice refuses refresh-link / cancel-reference. Permissions: support reads, sales does not, actions
 * need saas-invoice:manage.
 */
import { CARDS, startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday,
  type SaasAdminOrderActionResponse, type SaasInvoiceAdminDetail, type SaasOrderAdminDetail,
} from '@ecms/shared';
import { hashPassword } from '../../../src/auth/password.js';
import { CardInput } from '../../../src/commerce/billing/orders/card-input.js';
import { applyOrderVoided } from '../../../src/commerce/billing/orders/order-apply.js';
import { lockOrder } from '../../../src/commerce/billing/orders/order-rows.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { platformAdmins, platformAudit, subscriptionEvents } from '../../../src/db/platform.schema.js';

const t = await startCartHarness();
const h = t.h;
const later = (sec: number) => new Date(Date.now() + sec * 1000);
const voidLocally = (orderId: number) => runInPlatformTx(async (tx) => {
  const o = await lockOrder(tx, orderId);
  await applyOrderVoided(tx, o!, 'cancelled', 'lock', { sink: h.app.get(SinkResolver) }, { source: 'admin', local: true });
}, platformDb());

describe.skipIf(!h.up)('console orders (HTTP, cart mode)', () => {
  let admin: { id: number; token: string };
  let supportToken = '';
  let salesToken = '';
  const get = (id: number, token = admin.token) => h.call<SaasOrderAdminDetail & { code?: string }>('GET', API.platform.billing.order(id), { token });
  const act = (id: number, action: 'resync' | 'cancel' | 'reset-payment' | 'apply-late-payment', reason = 'طلب من المحاسب', token = admin.token) =>
    h.call<SaasAdminOrderActionResponse & { code?: string; details?: Record<string, unknown> }>('POST', API.platform.billing.orderAction(id, action), { token, body: { reason } });
  const audits = async (action: string) => platformDb().select().from(platformAudit).where(eq(platformAudit.action, action)).orderBy(desc(platformAudit.id));

  beforeAll(async () => {
    await t.boot();
    admin = await h.adminToken();
    const mk = async (role: 'support' | 'sales') => {
      const [a] = await platformDb().insert(platformAdmins).values({
        email: `b4-${role}-${Date.now().toString(36)}@test.local`, name: `B4 ${role}`, role, passwordHash: await hashPassword('Platform-pw-123'),
      }).returning();
      return h.tokens.signAccess(a!.id, 0, 'platform');
    };
    supportToken = await mk('support');
    salesToken = await mk('sales');
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  it('the detail: the mirror, the attempts timeline (no card data), the mirror invoice with its order, payments, events, ops; who may read it', async () => {
    const c = await t.ready();
    const o = await t.order(c.ref);
    // a declined card, then a frictionless one: two attempts
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: CardInput.of({ number: CARDS.declined, expMonth: '09', expYear: '39', cvv: '123' }) }))
      .rejects.toMatchObject({ response: { code: 'payment_declined' } });
    const paid = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: CardInput.of({ number: CARDS.frictionless, expMonth: '09', expYear: '39', cvv: '123' }) });
    expect(paid.step).toBe('paid');
    await t.settle();

    const d = await get(o.id);
    expect(d.status).toBe(200);
    expect(d.body.order).toMatchObject({
      id: o.id, number: o.number, ref: o.ref, state: 'paid', kind: 'initial', amountGross: 1140, amountTotal: 1140, amountUntaxed: 1000, amountTax: 140, odooState: 'paid',
      method: 'card', attemptNo: 2, attempt: { n: 2, method: 'card', state: 'done' }, paidAfterVoid: false, paymentInProgress: false, createdBy: 'owner:1',
      odooOrderId: expect.any(Number), invoiceId: expect.any(Number), invoiceNumber: expect.stringMatching(/^SUB-/),
    });
    expect(d.body.order.odooUrl).toMatch(/\/odoo\/mf\.ecms\.billing\.order\/\d+$/);
    const steps = d.body.attempts.map((a) => [a.step, a.n, a.method, a.status]);
    expect(steps).toEqual(expect.arrayContaining([['start', 1, 'card', null], ['start', 2, 'card', null], ['result', 2, 'card', 'paid']]));
    expect(steps.some((s) => s[0] === 'result' && s[1] === 1)).toBe(true);
    expect(d.body.invoice).toMatchObject({ id: d.body.order.invoiceId, state: 'paid', orderId: o.id, orderNumber: o.number });
    expect(d.body.payments).toEqual([expect.objectContaining({ invoiceId: d.body.order.invoiceId, amount: 1140, method: 'card' })]);
    expect(d.body.events.map((e) => e.type)).toEqual(expect.arrayContaining(['offer', 'init_payment:start']));
    expect(d.body.ops.map((x) => x.kind)).toContain('create_order');
    expect(d.body.lateApplyBlockedBy).toBe('not_paid_after_void');
    // never card data (the full number, its last 12, the CVV as a field) in the console's answer
    const raw = JSON.stringify(d.body);
    for (const needle of [CARDS.frictionless, CARDS.frictionless.slice(-12), CARDS.declined, '"cvv":', '"card":', '"number":"4']) expect(raw).not.toContain(needle);

    // the mirror invoice names its order; it has no pay link or reference of its own
    const inv = await h.call<SaasInvoiceAdminDetail>('GET', API.platform.billing.invoice(d.body.order.invoiceId!), { token: admin.token });
    expect(inv.body.invoice).toMatchObject({ orderId: o.id, orderNumber: o.number });
    for (const action of ['refresh-link', 'cancel-reference'] as const) {
      const r = await h.call<{ code: string; details: { why: string } }>('POST', API.platform.billing.invoiceAction(inv.body.invoice.id, action), { token: admin.token, body: { reason: 'x' } });
      expect(r.status, action).toBe(409);
      expect(r.body).toMatchObject({ code: 'invoice_state_conflict', details: { why: 'order_mirror' } });
    }

    expect((await get(o.id, supportToken)).status).toBe(200);
    expect((await get(o.id, salesToken)).status).toBe(403);
    expect((await get(999_999)).status).toBe(404);
    expect((await act(o.id, 'resync', 'x', supportToken)).status).toBe(403);
    const noReason = await act(o.id, 'resync', '  ');
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe('billing_reason_required');
  });

  it('resync: a pull now, audited three ways (platform_audit, the timeline, billing_events)', async () => {
    const c = await t.ready();
    const o = await t.order(c.ref);
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    // the doorbell is lost: the console's «مزامنة» finds the payment
    h.odoo.fake.env.callbackUrl = null;
    h.odoo.fake.kioskPay(step.reference);
    const r = await act(o.id, 'resync', 'تحقق من السداد');
    expect(r.status).toBe(200);
    expect(r.body.order.state).toBe('paid');
    expect(t.sinkCalls(o.id)).toBe(1);
    expect((await audits('billing.order.resync'))[0]).toMatchObject({ tenantId: c.tenantId, details: { orderId: o.id, number: o.number, reason: 'تحقق من السداد' } });
    const [tl] = await platformDb().select().from(subscriptionEvents)
      .where(and(eq(subscriptionEvents.subscriptionId, c.subscriptionId), eq(subscriptionEvents.kind, 'admin_override'))).orderBy(desc(subscriptionEvents.id));
    expect(tl).toMatchObject({ actor: `admin:${admin.id}`, reason: 'تحقق من السداد', details: { action: 'order.resync', orderId: o.id } });
    expect(r.body.events.some((e) => e.source === 'admin' && e.type === 'resync')).toBe(true);
  });

  it('cancel: a draft locally, a created order through cancel_order (Odoo cancels); paid → 409; a live reference → 409 payment_in_progress', async () => {
    // a draft (a renewal offered by the lifecycle, never sent)
    const c0 = await t.center({ state: 'active', currentPeriodEnd: addDays(cairoToday(), 3), trialEndsAt: null });
    const prices = await h.prices();
    await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month' where id = ${c0.subscriptionId}`);
    const r0 = await runInPlatformTx((tx) => t.issuer.offer({
      subscriptionId: c0.subscriptionId, kind: 'renewal', priceId: prices.month, periodStart: addDays(cairoToday(), 4),
      periodEnd: saasPeriodEnd(addDays(cairoToday(), 4), 'month'), dueDate: addDays(cairoToday(), 4), actor: 'system',
    }, tx), platformDb());
    if (!r0.ok) throw new Error(r0.reason);
    const d0 = await act(r0.orderId, 'cancel');
    expect(d0.status).toBe(200);
    expect(d0.body.order).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    expect(h.odoo.fake.callsOf('cancel_order').filter((x) => x.data['ecms_order_ref'] === d0.body.order.ref)).toEqual([]);

    const c = await t.ready();
    const o = await t.order(c.ref);
    const d = await act(o.id, 'cancel', 'طلب المركز');
    expect(d.status).toBe(200);
    expect(d.body.order).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
    expect(t.fakeOrder(c.ref).state).toBe('cancelled');
    expect((await audits('billing.order.cancel'))[0]?.details).toMatchObject({ orderId: o.id, reason: 'طلب المركز' });
    expect((await act(o.id, 'cancel')).body).toMatchObject({ code: 'order_state_conflict' });

    const p = await t.ready();
    await t.pay.pay(p.tenantId, 1, p.ref, { method: 'pay_at_fawry' });
    const live = await act((await t.order(p.ref)).id, 'cancel');
    expect(live.status).toBe(409);
    expect(live.body.code).toBe('payment_in_progress');
  });

  it('reset-payment: Fawry cancels the live reference, the order is payable again; nothing to reset → 409', async () => {
    const c = await t.ready();
    const o = await t.order(c.ref);
    expect((await act(o.id, 'reset-payment')).body).toMatchObject({ code: 'order_state_conflict', details: { why: 'no_attempt' } });
    await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    const r = await act(o.id, 'reset-payment', 'المالك فقد الرقم المرجعي');
    expect(r.status).toBe(200);
    expect(r.body.order).toMatchObject({ state: 'awaiting_payment', paymentInProgress: false, attempt: { state: 'cancel' } });
    expect(r.body.ops.some((x) => x.kind === 'reset_payment' && x.state === 'done')).toBe(true);
    expect(r.body.attempts[0]).toMatchObject({ step: 'reset', outcome: 'admin' });
    expect((await audits('billing.order.reset-payment'))[0]?.details).toMatchObject({ orderId: o.id });
    // payable again by the owner
    const again = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    expect(again.step).toBe('reference');
  });

  it('apply-late-payment: money after an ECMS void, applied once by an admin; refused while a sibling order of the period is live or paid', async () => {
    // A: paid after the void, nothing else for the period → applied
    const a = await t.ready();
    const oa = await t.order(a.ref);
    await voidLocally(oa.id);
    h.odoo.fake.orderPay(a.ref);
    await t.settle();
    const before = await get(oa.id);
    expect(before.body.order).toMatchObject({ state: 'cancelled', paidAfterVoid: true, reconcileStatus: 'mismatch' });
    expect(before.body.lateApplyBlockedBy).toBeNull();
    expect(t.sinkCalls(oa.id)).toBe(0);
    const r = await act(oa.id, 'apply-late-payment', 'قرار الإدارة: احتساب الدفعة');
    expect(r.status).toBe(200);
    expect(r.body.order).toMatchObject({ state: 'paid', reconcileStatus: 'fixed', paidAfterVoid: true });
    expect(r.body.invoice).toMatchObject({ reconcileStatus: 'fixed' });
    expect(t.sinkCalls(oa.id)).toBe(1);
    expect(await h.subscriptionOf(a.subscriptionId)).toMatchObject({ state: 'active', currentPeriodEnd: oa.periodEnd });
    expect((await audits('billing.order.apply-late-payment'))[0]?.details).toMatchObject({ orderId: oa.id, cancelReason: 'lock' });
    // never twice
    expect((await act(oa.id, 'apply-late-payment')).body).toMatchObject({ code: 'order_state_conflict', details: { why: 'not_paid_after_void' } });
    expect(t.sinkCalls(oa.id)).toBe(1);

    // B: voided, then the owner started a NEW order for the same period → the late money waits (sibling live), then paid
    const b = await t.ready();
    const ob = await t.order(b.ref);
    await voidLocally(ob.id);
    // the new create first pulls and cancels the old order in Odoo (it is still open there): let it go through
    await t.pay.create(b.tenantId, 1, 'month').catch(() => undefined);
    await t.settle();
    const [nb] = (await platformDb().execute(sql`select id, ref::text as ref from billing_orders where tenant_id = ${b.tenantId} and id <> ${ob.id}`)).rows as { id: number; ref: string }[];
    await t.worker.runNow((await platformDb().execute(sql`select id from billing_ops where order_id = ${nb!.id} and state in ('pending', 'in_doubt')`)).rows.map((x) => Number((x as { id: number }).id)));
    // Odoo still takes the old reference's money (paid after cancel)
    h.odoo.fake.orderPay(b.ref);
    await t.settle();
    expect((await get(ob.id)).body).toMatchObject({ order: { paidAfterVoid: true }, lateApplyBlockedBy: 'sibling_live' });
    expect((await act(ob.id, 'apply-late-payment')).body).toMatchObject({ code: 'order_state_conflict', details: { why: 'sibling_live' } });
    const step = await t.pay.pay(b.tenantId, 1, nb!.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    await t.pay.poll(b.tenantId, nb!.ref, false, later(30));
    expect((await t.order(nb!.ref)).state).toBe('paid');
    expect((await get(ob.id)).body.lateApplyBlockedBy).toBe('sibling_paid');
    expect((await act(ob.id, 'apply-late-payment')).body).toMatchObject({ code: 'order_state_conflict', details: { why: 'sibling_paid' } });
    expect(t.sinkCalls(ob.id)).toBe(0);
  }, 90_000);

  it('«إصدار فاتورة» in cart mode offers an ORDER and creates it in Odoo now; founding and a live order refuse it', async () => {
    const c = await t.center({ state: 'locked', currentPeriodEnd: addDays(cairoToday(), -60), trialEndsAt: null });
    const r = await h.call<SaasAdminOrderActionResponse & { invoice: unknown }>('POST', API.platform.billing.issue(c.tenantId), {
      token: admin.token, body: { kind: 'reactivation', period: 'month', reason: 'إعادة فتح بقرار الإدارة' },
    });
    expect(r.status).toBe(200);
    expect(r.body.order).toMatchObject({ kind: 'reactivation', state: 'awaiting_payment', periodStart: cairoToday(), createdBy: `admin:${admin.id}`, amountGross: 1140 });
    expect(r.body.queued).toBe(true);
    expect(t.fakeOrder(r.body.order.ref).state).toBe('open');
    expect(await platformDb().execute(sql`select count(*)::int as n from billing_invoices where tenant_id = ${c.tenantId}`).then((x) => x.rows[0])).toEqual({ n: 0 });
    expect((await audits('billing.order.issue'))[0]).toMatchObject({ tenantId: c.tenantId, details: { orderId: r.body.order.id, kind: 'reactivation' } });
    // a second one while it is live
    const again = await h.call<{ code: string; details: { blockedBy: string } }>('POST', API.platform.billing.issue(c.tenantId), {
      token: admin.token, body: { kind: 'manual', period: 'month', reason: 'x' },
    });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'order_open' } });
    const f = await t.center({ free: true });
    const refused = await h.call<{ code: string; details: { blockedBy: string } }>('POST', API.platform.billing.issue(f.tenantId), {
      token: admin.token, body: { kind: 'manual', period: 'month', reason: 'x' },
    });
    expect(refused.body).toMatchObject({ code: 'checkout_blocked', details: { blockedBy: 'founding' } });
  });
});
