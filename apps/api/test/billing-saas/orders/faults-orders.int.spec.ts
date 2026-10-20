/**
 * Cart payments under faults (B1 + B2; docs/CART-PAYMENTS-PLAN.md §D): lost answers (create_order dropped; init_payment
 * timed out after Odoo acted, or before; the connection dropped → one retry with the same key), Odoo still processing
 * (409 request_in_progress), Odoo down, a reference that expires, a cancel racing a payment, money after an ECMS void, a
 * booking total that drifts, a booking that comes late, lost doorbells (pullWatched, the nightly order reconciliation),
 * an order Odoo keeps open, and the environment / mode / kill switches. Each time: never applied twice, never lost.
 */
import { CARDS, startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { OdooEnvironment } from '@ecms/shared';
import { EnvSwitch } from '../../../src/commerce/billing/env-switch.js';
import { CardInput } from '../../../src/commerce/billing/orders/card-input.js';
import { applyOrderVoided } from '../../../src/commerce/billing/orders/order-apply.js';
import { lockOrder } from '../../../src/commerce/billing/orders/order-rows.js';
import { BillingPoller } from '../../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { env } from '../../../src/config/env.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';

const t = await startCartHarness();
const h = t.h;
const card = (number: string) => CardInput.of({ number, expMonth: '09', expYear: '39', cvv: '123' });
const later = (sec: number) => new Date(Date.now() + sec * 1000);
const opsOf = async (orderId: number, kind: string) =>
  (await platformDb().execute(sql`select id, state, attempts, last_error from billing_ops where order_id = ${orderId} and kind = ${kind} order by id`)).rows as { id: number; state: string; attempts: number; last_error: string | null }[];
/** a local void (what the mode / environment switch does: Odoo is not told) */
const voidLocally = (orderId: number) => runInPlatformTx(async (tx) => {
  const o = await lockOrder(tx, orderId);
  await applyOrderVoided(tx, o!, 'cancelled', 'mode_switch', { sink: h.app.get(SinkResolver) }, { source: 'admin', local: true });
}, platformDb());

describe.skipIf(!h.up)('cart payments under faults (integration, fake Odoo v1.2)', () => {
  beforeAll(async () => {
    await t.boot();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  it('a lost create_order answer: 503, then the same key again → one order in Odoo (replayed)', async () => {
    const c = await t.center();
    h.odoo.fake.faults.push({ callname: 'create_order', kind: 'drop_response' });
    await expect(t.pay.create(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    const [o] = (await platformDb().execute(sql`select id, ref::text as ref, state from billing_orders where tenant_id = ${c.tenantId}`)).rows as { id: number; ref: string; state: string }[];
    expect(o!.state).toBe('draft');
    const [op] = await opsOf(o!.id, 'create_order');
    expect(op).toMatchObject({ state: 'in_doubt', last_error: 'transport:network' });
    await t.worker.runNow([op!.id]);
    expect((await t.order(o!.ref)).state).toBe('awaiting_payment');
    expect([...h.odoo.fake.orders.values()].filter((x) => x.ref === o!.ref)).toHaveLength(1);
    expect(h.odoo.fake.callsOf('create_order').filter((x) => x.data['ecms_order_ref'] === o!.ref).map((x) => x.replayed)).toEqual([false, true]);
  });

  it('init_payment timed out after Odoo acted: «checking»; the result page adopts Odoo\'s attempt; paid once', async () => {
    const c = await t.ready();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'timeout', applied: true, delayMs: 4_000 });
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    expect(step).toMatchObject({ step: 'checking', order: { attempt: { state: 'starting', n: 1 }, paymentInProgress: true } });
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    const v = await t.pay.poll(c.tenantId, c.ref, false, later(30));
    expect(v.order).toMatchObject({ state: 'pending', attempt: { state: 'pending', n: 1, reference: expect.stringMatching(/^\d+$/) } });
    h.odoo.fake.kioskPay(v.order.attempt!.reference!);
    await t.settle();
    const o = await t.order(c.ref);
    expect(o.state).toBe('paid');
    expect(t.sinkCalls(o.id)).toBe(1);
    expect(t.fakeOrder(c.ref).txs).toHaveLength(1);
  });

  it('init_payment timed out before reaching Odoo: «checking», then the stale attempt is settled and a new key pays', async () => {
    const c = await t.ready();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'timeout', delayMs: 4_000 });
    expect((await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).step).toBe('checking');
    // Odoo shows no attempt: still starting while fresh; stale after 2 minutes → `unknown`, payable again
    expect((await t.pay.poll(c.tenantId, c.ref, false, later(30))).order.attempt).toMatchObject({ state: 'starting' });
    const v = await t.pay.poll(c.tenantId, c.ref, false, later(SAAS_STALE + 5));
    expect(v.order).toMatchObject({ state: 'awaiting_payment', payable: true, attempt: { state: 'error', error: 'unknown' } });
    expect(await t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: card(CARDS.frictionless) })).toMatchObject({ step: 'paid', order: { attemptNo: 2 } });
  });

  it('a dropped connection is tried once more with the same key: Odoo replays, one transaction', async () => {
    const c = await t.ready();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'drop_response' });
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    expect(step.step).toBe('reference');
    const calls = h.odoo.fake.callsOf('init_payment').filter((x) => x.data['ecms_order_ref'] === c.ref);
    expect(calls.map((x) => [x.data['idempotency_key'], x.replayed])).toEqual([[`ecms-test-init_payment-${c.ref}-1`, false], [`ecms-test-init_payment-${c.ref}-1`, true]]);
    expect(t.fakeOrder(c.ref).txs).toHaveLength(1);
  });

  it('Odoo still processing (409 request_in_progress) and Odoo down: «checking», nothing lost', async () => {
    const a = await t.ready();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'in_progress' });
    expect((await t.pay.pay(a.tenantId, 1, a.ref, { method: 'pay_at_fawry' })).step).toBe('checking');
    const b = await t.ready();
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'http500', times: 2 });
    expect((await t.pay.pay(b.tenantId, 1, b.ref, { method: 'pay_at_fawry' })).step).toBe('checking');
    expect(await t.order(b.ref)).toMatchObject({ state: 'awaiting_payment', attempt: { state: 'starting' } });
  });

  it('a reference that expires: the order payable again (order.failed applied), a new attempt pays', async () => {
    const c = await t.ready();
    await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    h.odoo.fake.expireReference(c.ref);
    await t.settle();
    expect(await t.order(c.ref)).toMatchObject({ state: 'awaiting_payment', attempt: { state: 'cancel', error: 'expired' } });
    expect((await t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' })).step).toBe('myfawry');
  });

  it('a cancel racing a payment: payment_pending while a reference is live; a cancel_order answered paid_not_cancelled applies the payment', async () => {
    const a = await t.ready();
    await t.pay.pay(a.tenantId, 1, a.ref, { method: 'pay_at_fawry' });
    const oa = await t.order(a.ref);
    expect(await runInPlatformTx((tx) => t.issuer.void(oa.id, 'lock', 'system', tx), platformDb())).toBe('payment_pending');

    const b = await t.ready();
    await t.pay.pay(b.tenantId, 1, b.ref, { method: 'card', card: card(CARDS.threeDs) });
    const ob = await t.order(b.ref);
    expect(await runInPlatformTx((tx) => t.issuer.void(ob.id, 'lock', 'system', tx), platformDb())).toBe('queued');
    h.odoo.fake.env.callbackUrl = null; // the payment's doorbell is lost: only the cancel's answer tells
    t.threeDs(b.ref, true);
    await t.settle();
    const after = await t.order(b.ref);
    expect(after.state).toBe('paid');
    expect(t.sinkCalls(after.id)).toBe(1);
    expect((await opsOf(after.id, 'cancel_order'))[0]).toMatchObject({ state: 'done' });
  });

  it('money after an ECMS void: mirrored with reconcile mismatch, paid_after_void, a critical alert — never applied', async () => {
    const c = await t.ready();
    const o = await t.order(c.ref);
    await voidLocally(o.id);
    h.odoo.fake.orderPay(c.ref);
    await t.settle();
    const after = await t.order(c.ref);
    expect(after).toMatchObject({ state: 'cancelled', paidAfterVoid: true, reconcileStatus: 'mismatch' });
    expect(await t.mirrors(o.id)).toMatchObject([{ state: 'paid', reconcile_status: 'mismatch' }]);
    expect(t.sinkCalls(o.id)).toBe(0);
    expect((await t.alerts('billing_reconcile')).map((a) => a.subject)).toContain(`paid_after_void:${o.number}`);
  });

  it('a booking total that drifts: never applied, billing_amount_mismatch, the order not payable', async () => {
    h.odoo.fake.env.bookingDrift = 1;
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: card(CARDS.frictionless) });
    expect(step.step).toBe('checking');
    const o = await t.order(c.ref);
    expect(o).toMatchObject({ state: 'awaiting_payment', reconcileStatus: 'mismatch' });
    expect(t.sinkCalls(o.id)).toBe(0);
    expect((await t.alerts('billing_amount_mismatch')).map((a) => a.subject)).toContain(o.number);
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' })).rejects.toMatchObject({ response: { code: 'order_not_payable' } });
  });

  it('money in, booking pending (O2: attempt done, booked false): no other payment, never applied before the invoice; pulled again; applied once when booked', async () => {
    const c = await t.ready();
    await t.pay.pay(c.tenantId, 1, c.ref, { method: 'myfawry' });
    h.odoo.fake.orderPay(c.ref, { unbooked: true });
    await t.settle();
    await t.pay.poll(c.tenantId, c.ref, false, later(30));
    const o = await t.order(c.ref);
    expect(o).toMatchObject({ state: 'pending', attempt: { state: 'done' } });
    expect(t.sinkCalls(o.id)).toBe(0);
    expect((await opsOf(o.id, 'pull_order')).some((x) => x.state === 'pending')).toBe(true);
    // «paid, booking pending»: never another payment; a reset or a cancel is answered paid_not_reset / paid_not_cancelled by Odoo
    const v = await t.pay.view(c.tenantId, c.ref);
    expect(v.order).toMatchObject({ payable: false, paymentInProgress: true });
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    expect((await t.pay.reset(c.tenantId, 1, c.ref)).order.state).toBe('pending');
    expect(await runInPlatformTx((tx) => t.issuer.void(o.id, 'lock', 'system', tx), platformDb())).toBe('payment_pending');
    // alerted once it stays unbooked for 30 minutes
    await platformDb().execute(sql`update billing_orders set pay_started_at = now() - interval '31 minutes' where id = ${o.id}`);
    await t.pay.poll(c.tenantId, c.ref, false, later(90));
    expect((await t.alerts('billing_reconcile')).map((a) => a.subject)).toContain(`unbooked:${o.number}`);
    h.odoo.fake.cron();
    const paid = await t.pay.poll(c.tenantId, c.ref, false, later(150));
    expect(paid.order.state).toBe('paid');
    await t.settle();
    expect(t.sinkCalls(o.id)).toBe(1);
  });

  it('lost doorbells: the watched pulls find a payment; the nightly reconciliation fixes the rest', async () => {
    h.odoo.fake.env.callbackUrl = null;
    const a = await t.ready();
    const s = await t.pay.pay(a.tenantId, 1, a.ref, { method: 'pay_at_fawry' });
    if (s.step !== 'reference') throw new Error('step');
    h.odoo.fake.kioskPay(s.reference);
    await h.app.get(BillingPoller).pullWatched();
    await t.settle();
    expect((await t.order(a.ref)).state).toBe('paid');

    const b = await t.ready();
    const s2 = await t.pay.pay(b.tenantId, 1, b.ref, { method: 'pay_at_fawry' });
    if (s2.step !== 'reference') throw new Error('step');
    await platformDb().execute(sql`update billing_orders set pay_started_at = now() - interval '5 hours' where ref = ${b.ref}::uuid`);
    h.odoo.fake.kioskPay(s2.reference);
    const r = await h.app.get(BillingReconciler).run();
    expect(r.ok).toBe(true);
    expect(r.fixed).toBeGreaterThanOrEqual(1);
    const ob = await t.order(b.ref);
    expect(ob).toMatchObject({ state: 'paid', reconcileStatus: 'fixed' });
    expect(t.sinkCalls(ob.id)).toBe(1);
  });

  it('an order Odoo keeps open after ECMS voided it: the new create pulls and cancels it in Odoo, then goes through', async () => {
    const c = await t.ready();
    const first = await t.order(c.ref);
    await voidLocally(first.id);
    await expect(t.pay.create(c.tenantId, 1, 'month')).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    await t.settle();
    expect(t.fakeOrder(c.ref).state).toBe('cancelled');
    const [second] = (await platformDb().execute(sql`select id, ref::text as ref from billing_orders where tenant_id = ${c.tenantId} and id <> ${first.id}`)).rows as { id: number; ref: string }[];
    const [create] = await opsOf(second!.id, 'create_order');
    await t.worker.runNow([create!.id]);
    expect((await t.order(second!.ref)).state).toBe('awaiting_payment');
  });

  it('the switches: kill switch (no payment starts, polls go on), mode back to invoice, the environment switch cancels live orders locally', async () => {
    const c = await t.ready();
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = true;
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'billing_unavailable' } });
    await expect(t.pay.create(c.tenantId, 1, 'year')).rejects.toMatchObject({ response: { code: 'checkout_blocked' } });
    expect((await t.pay.poll(c.tenantId, c.ref, false, later(30))).order.state).toBe('awaiting_payment');
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;

    await t.mode('invoice');
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'cart_mode_off' } });
    await t.mode('cart');

    const o = await t.order(c.ref);
    await h.app.get(EnvSwitch).run(); // the cursor learns `test` (the first boot of this database)
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = 'production';
    const r = await h.app.get(EnvSwitch).run();
    expect(r).toMatchObject({ switched: true, from: 'test', to: 'production' });
    expect(r.cancelledOrders).toBeGreaterThanOrEqual(1);
    expect(await t.order(c.ref)).toMatchObject({ state: 'cancelled', cancelReason: 'env_switch' });
    expect(h.sink.voided.some((v) => v.orderId === o.id && v.reason === 'env_switch')).toBe(true);
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = 'test';
    await h.app.get(EnvSwitch).run();
  });
});

const SAAS_STALE = 120;
