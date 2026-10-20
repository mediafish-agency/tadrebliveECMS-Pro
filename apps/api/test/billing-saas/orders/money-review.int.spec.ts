/**
 * Cart payments — the integration's adversarial money review (CONTRACTS «Cart payments — integration QA»): the four
 * findings it fixed, each reproduced against the fake Odoo v1.2 with the real order core.
 *  M1  an attempt Odoo never saw (ECMS settled it locally after Odoo refused it: 409 payment_in_progress) no longer
 *      hides the attempt Odoo IS running (a stale `starting` attempt that landed late): Odoo's live attempt is adopted,
 *      so the owner sees its reference instead of starting attempt after attempt that Odoo refuses;
 *  M2  a snapshot older than ECMS's final state (the owner's poll answered before the payment's pull, applied after it:
 *      both wait for the order lock) is ignored — no false `ecms_paid_odoo_unpaid` / `odoo_open_ecms_void`, the mirror
 *      not rewritten — and a real regression past the window is still alerted;
 *  M3  money Odoo took after IT cancelled the order (the accountant, its expiry cron: `paid_after_cancel`) while ECMS,
 *      which missed the close, still had the order live: never applied (v1.2 §16.2), voided, mirrored, alerted;
 *  M4  voiding a draft whose create_order the worker has just claimed: the order is cancelled in Odoo after the create
 *      lands, never withdrawn locally while Odoo creates it.
 * And what the review found untested (docs/PCI.md §3 control 6): the per-tenant card limits — 5 declines or 10 card
 * attempts within the hour → 429 too_many_attempts (no Odoo call) + ops_alert billing_card_abuse; other methods go on.
 */
import { CARDS, startCartHarness } from './order-harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday, type OdooOrder, type OdooOrderAttempt, type SaasOrderAttempt } from '@ecms/shared';
import { STALE_SNAPSHOT_MS, applyOrderPulled, mergeAttempt } from '../../../src/commerce/billing/orders/order-apply.js';
import { CardInput } from '../../../src/commerce/billing/orders/card-input.js';
import { lockOrder } from '../../../src/commerce/billing/orders/order-rows.js';
import { saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';

const t = await startCartHarness();
const h = t.h;
const REF = '6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11';
const key = (n: number) => `ecms-test-init_payment-${REF}-${n}`;
const ours = (n: number, state: SaasOrderAttempt['state'], startedAgoSec = 5): SaasOrderAttempt => ({
  key: key(n), n, method: 'pay_at_fawry', state, reference: null, expires_at: null, error: state === 'error' ? 'unknown' : null, needs_cvv: false,
  token_id: null, started_at: new Date(Date.now() - startedAgoSec * 1000).toISOString(),
});
const theirs = (n: number, state: OdooOrderAttempt['state']): OdooOrderAttempt => ({
  attempt_key: key(n), method: 'pay_at_fawry', state, reference: '9100000001', expires_at: new Date(Date.now() + 86_400_000).toISOString(), error: null,
  card_saved_needs_cvv: false, token_id: null, booked: state === 'done', started_at: new Date().toISOString(),
});
const alertSubjects = async (kind: string) => (await t.alerts(kind)).map((a) => a.subject);
const opsOf = async (orderId: number, kind: string) =>
  (await platformDb().execute(sql`select id, state, attempts from billing_ops where order_id = ${orderId} and kind = ${kind} order by id`)).rows as { id: number; state: string; attempts: number }[];
/** an Odoo order object applied the way a poll / the init reply / a pull does */
const applyAs = (orderId: number, odoo: OdooOrder, opt: { now?: Date; source?: 'return' | 'reconcile' } = {}) => runInPlatformTx(async (tx) => {
  const o = await lockOrder(tx, orderId);
  return applyOrderPulled(tx, o!, odoo, { sink: h.app.get(SinkResolver) }, { source: opt.source ?? 'return', eventType: 'poll', now: opt.now });
}, platformDb());

describe('M1 mergeAttempt (pure): Odoo\'s running attempt wins over one Odoo never saw', () => {
  const now = Date.now();
  it('ECMS settled n+1 locally (refused before Odoo claimed it) while Odoo runs n: n is adopted — pending, draft or its money in', () => {
    for (const s of ['pending', 'draft', 'done'] as const) {
      expect(mergeAttempt(ours(3, 'error'), theirs(2, s), now), s).toMatchObject({ key: key(2), n: 2, state: s, reference: '9100000001' });
    }
    // a stale `starting` one (its init never answered) too
    expect(mergeAttempt(ours(3, 'starting', 600), theirs(2, 'pending'), now)).toMatchObject({ key: key(2), state: 'pending' });
  });
  it('unchanged: ECMS\'s fresh `starting` attempt is in flight (Odoo has not seen it yet); an ended Odoo attempt never hides a newer ECMS one', () => {
    expect(mergeAttempt(ours(3, 'starting'), theirs(2, 'pending'), now)).toMatchObject({ key: key(3), state: 'starting' });
    for (const s of ['error', 'cancel'] as const) expect(mergeAttempt(ours(3, 'error'), theirs(2, s), now), s).toMatchObject({ key: key(3), state: 'error' });
    expect(mergeAttempt(ours(3, 'starting', 600), theirs(2, 'error'), now)).toMatchObject({ key: key(3), state: 'error', error: 'unknown' });
    // the same key: Odoo's state; a newer Odoo attempt: Odoo's
    expect(mergeAttempt(ours(3, 'starting'), theirs(3, 'pending'), now)).toMatchObject({ key: key(3), state: 'pending' });
    expect(mergeAttempt(ours(2, 'error'), theirs(3, 'pending'), now)).toMatchObject({ key: key(3), state: 'pending' });
  });
});

describe.skipIf(!h.up)('cart payments — the money review\'s findings (integration, fake Odoo v1.2)', () => {
  beforeAll(async () => {
    await t.boot();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  it('M1: attempt 1 lands in Odoo AFTER ECMS settled it and started attempt 2 — Odoo refuses 2, ECMS adopts 1 and its reference; paid once', async () => {
    const c = await t.ready();
    // attempt 1: Odoo never saw it (a timeout that was not applied) → «checking», then stale
    h.odoo.fake.faults.push({ callname: 'init_payment', kind: 'timeout', applied: false });
    expect((await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).step).toBe('checking');
    await platformDb().execute(sql`update billing_orders set attempt = jsonb_set(attempt, '{started_at}', to_jsonb(${new Date(Date.now() - 600_000).toISOString()}::text))
      where ref = ${c.ref}::uuid`);
    // attempt 1's request reaches Odoo late — right when ECMS sends attempt 2 (after settling 1 as never landed)
    const fake = h.odoo.fake as unknown as { initPayment: (d: Record<string, unknown>, e: string) => unknown };
    const original = fake.initPayment.bind(h.odoo.fake);
    let late = false;
    fake.initPayment = (d, e) => {
      if (!late && String(d['idempotency_key']).endsWith('-2')) {
        late = true;
        original({ ...d, idempotency_key: String(d['idempotency_key']).replace(/-2$/, '-1') }, e);
      }
      return original(d, e);
    };
    try {
      await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    } finally {
      fake.initPayment = original;
    }
    expect(late).toBe(true);
    const o = await t.order(c.ref);
    const reference = h.odoo.fake.orders.get(c.ref)!.txs.find((x) => x.attemptKey.endsWith('-1'))!.reference!;
    expect(o.attempt).toMatchObject({ n: 1, state: 'pending', reference });
    expect(o.attemptNo).toBe(2);
    // the owner sees attempt 1's reference; another start is refused locally (no attempt 3 is sent)
    const calls = h.odoo.fake.callsOf('init_payment').length;
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).rejects.toMatchObject({ response: { code: 'payment_in_progress' } });
    expect(h.odoo.fake.callsOf('init_payment').length).toBe(calls);
    expect((await t.pay.view(c.tenantId, c.ref)).order.attempt).toMatchObject({ reference });
    h.odoo.fake.kioskPay(reference);
    await t.settle();
    const paid = await t.order(c.ref);
    expect(paid.state).toBe('paid');
    expect(t.sinkCalls(paid.id)).toBe(1);
  }, 30_000);

  it('M2: a poll snapshot answered before the payment and applied after it is ignored; a regression past the window is still alerted', async () => {
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    // the owner's poll_payment answer (pending) — then the outlet payment, its doorbell and pull win the order lock
    const stale = structuredClone(h.odoo.fake.orderWire(h.odoo.fake.orders.get(c.ref)!));
    expect(stale.state).toBe('pending');
    h.odoo.fake.kioskPay(step.reference);
    await t.settle();
    const paid = await t.order(c.ref);
    expect(paid).toMatchObject({ state: 'paid', odooState: 'paid' });
    const r = await applyAs(paid.id, stale);
    expect(r.outcome).toBe('stale');
    const after = await t.order(c.ref);
    expect(after).toMatchObject({ state: 'paid', odooState: 'paid', invoiceId: paid.invoiceId });
    expect(after.attempt).toEqual(paid.attempt);
    expect(await alertSubjects('billing_reconcile')).not.toContain(`ecms_paid_odoo_unpaid:${paid.number}`);
    expect(t.sinkCalls(paid.id)).toBe(1);
    expect(await opsOf(paid.id, 'pull_order')).toContainEqual(expect.objectContaining({ state: 'pending' }));
    // the same non-paid answer past the window: a real regression (alerted, never moved back); the nightly run alerts at once
    const late = await applyAs(paid.id, stale, { now: new Date(paid.paidAt!.getTime() + STALE_SNAPSHOT_MS + 1_000) });
    expect(late.outcome).toBe('regressed');
    expect(await alertSubjects('billing_reconcile')).toContain(`ecms_paid_odoo_unpaid:${paid.number}`);
    expect((await t.order(c.ref)).state).toBe('paid');

    // a void: the cancel's answer applied, then an older pending poll — no odoo_open_ecms_void
    const d = await t.ready();
    const ds = await t.pay.pay(d.tenantId, 1, d.ref, { method: 'pay_at_fawry' });
    if (ds.step !== 'reference') throw new Error(ds.step);
    const before = structuredClone(h.odoo.fake.orderWire(h.odoo.fake.orders.get(d.ref)!));
    h.odoo.fake.cancelOrderInOdoo(d.ref);
    await t.settle();
    const voided = await t.order(d.ref);
    expect(voided.state).toBe('cancelled');
    expect((await applyAs(voided.id, before)).outcome).toBe('stale');
    expect(await alertSubjects('billing_reconcile')).not.toContain(`odoo_open_ecms_void:${voided.number}`);
    expect((await t.order(d.ref)).odooState).toBe('cancelled');
  }, 30_000);

  it('M3: Odoo cancelled the order (ECMS missed it) and the old reference was paid afterwards: never applied — voided, mirrored, paid_after_void, alerted', async () => {
    const c = await t.ready();
    const step = await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' });
    if (step.step !== 'reference') throw new Error(step.step);
    h.odoo.fake.env.callbackUrl = null; // every doorbell lost: ECMS keeps the order live
    h.odoo.fake.cancelOrderInOdoo(c.ref);
    h.odoo.fake.orderPay(c.ref);
    expect(h.odoo.fake.orderWire(h.odoo.fake.orders.get(c.ref)!)).toMatchObject({ state: 'paid', paid_after_cancel: true });
    expect((await t.order(c.ref)).state).toBe('pending');
    // the result page's poll learns it
    await t.pay.poll(c.tenantId, c.ref, true);
    await t.settle();
    const o = await t.order(c.ref);
    expect(o).toMatchObject({ state: 'cancelled', cancelReason: 'odoo', paidAfterVoid: true, reconcileStatus: 'mismatch' });
    expect(await t.mirrors(o.id)).toMatchObject([{ state: 'paid', reconcile_status: 'mismatch' }]);
    expect(t.sinkCalls(o.id)).toBe(0);
    expect(await alertSubjects('billing_reconcile')).toContain(`paid_after_void:${o.number}`);
    // a human may still apply it from the console (apply-late-payment)
    expect(h.sink.voided.filter((v) => v.orderId === o.id)).toHaveLength(1);
  }, 30_000);

  it('the per-tenant card limits: the 6th card after 5 declines and the 11th card attempt within the hour → 429, no Odoo call, billing_card_abuse; other methods go on', async () => {
    const card = (number: string) => CardInput.of({ number, expMonth: '09', expYear: '39', cvv: '123' });
    const c = await t.ready();
    for (let i = 0; i < 5; i++) {
      await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: card(CARDS.declined) })).rejects.toMatchObject({ response: { code: 'payment_declined' } });
    }
    const calls = h.odoo.fake.callsOf('init_payment').length;
    await expect(t.pay.pay(c.tenantId, 1, c.ref, { method: 'card', card: card(CARDS.frictionless) })).rejects.toMatchObject({ response: { code: 'too_many_attempts', details: { retryAfterSec: 3600 } } });
    expect(h.odoo.fake.callsOf('init_payment').length).toBe(calls);
    expect(await alertSubjects('billing_card_abuse')).toContain(`tenant:${c.tenantId}`);
    // another method is not a card attempt
    expect((await t.pay.pay(c.tenantId, 1, c.ref, { method: 'pay_at_fawry' })).step).toBe('reference');

    // 10 card attempts (none declined) within the hour: the 11th refused; an hour later it may run again
    const d = await t.ready();
    const od = await t.order(d.ref);
    for (let n = 1; n <= 10; n++) {
      await platformDb().execute(sql`insert into billing_events (source, type, environment, invoice_ref, order_ref, outcome)
        values ('return', 'init_payment:start', ${od.environment}, ${od.invoiceRef}, ${od.ref}, ${`card:${n}`})`);
    }
    await expect(t.pay.pay(d.tenantId, 1, d.ref, { method: 'card', card: card(CARDS.frictionless) })).rejects.toMatchObject({ response: { code: 'too_many_attempts' } });
    await platformDb().execute(sql`update billing_events set received_at = now() - interval '61 minutes' where order_ref = ${od.ref} and type = 'init_payment:start'`);
    expect((await t.pay.pay(d.tenantId, 1, d.ref, { method: 'card', card: card(CARDS.frictionless) })).step).toBe('paid');
  }, 30_000);

  it('M4: voiding a draft whose create_order the worker just claimed — cancelled in Odoo after the create lands, never withdrawn under it', async () => {
    const c = await t.center();
    const prices = await h.prices();
    const start = addDays(cairoToday(), 5);
    const r = await runInPlatformTx((tx) => t.issuer.offer({
      subscriptionId: c.subscriptionId, kind: 'initial', priceId: prices.month, periodStart: start, periodEnd: saasPeriodEnd(start, 'month'), dueDate: start, actor: 'owner:1',
    }, tx), platformDb());
    if (!r.ok) throw new Error(r.reason);
    const ids = await runInPlatformTx(async (tx) => t.issuer.ensureCreateOp(tx, (await lockOrder(tx, r.orderId))!), platformDb());
    const createId = ids.at(-1)!;
    // the worker claimed it (in flight, attempts + 1) without the order lock
    await platformDb().execute(sql`update billing_ops set state = 'in_flight', attempts = attempts + 1, lease_until = now() + interval '1 minute' where id = ${createId}`);
    expect(await runInPlatformTx((tx) => t.issuer.void(r.orderId, 'plan_change', 'owner:1', tx), platformDb())).toBe('queued');
    const o = await t.order(r.ref);
    expect(o.state).toBe('draft'); // not withdrawn under the worker
    expect((await opsOf(o.id, 'create_order'))[0]).toMatchObject({ state: 'in_flight' });
    expect(await opsOf(o.id, 'cancel_order')).toHaveLength(1);
    // the create lands (its lease expired: the worker takes it again), then the cancel
    await platformDb().execute(sql`update billing_ops set state = 'pending', lease_until = null, lock_token = null, next_attempt_at = now() where id = ${createId}`);
    await t.settle();
    expect((await t.order(r.ref)).state).toBe('awaiting_payment');
    // the cancel waited for the create (deferred a few seconds): due now
    await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where order_id = ${o.id} and kind = 'cancel_order' and state = 'pending'`);
    await t.settle();
    const after = await t.order(r.ref);
    expect(after.state).toBe('cancelled');
    expect(h.odoo.fake.orders.get(r.ref)!.state).toBe('cancelled');
  }, 30_000);
});
