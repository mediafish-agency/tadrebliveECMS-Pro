/**
 * B3's pure cart-mode rules (docs/CART-PAYMENTS-PLAN.md §B.6): an order's offer and payment-in-progress facts
 * (lifecycle.ts OfferFacts / orderOffer, in step with B1's order-rows.ts orderPaymentInProgress over random attempts),
 * offeredSince with an order, and the reminder plan keyed on orders (renewal_due:o<id>, payment_due:o<id>:before|due,
 * reference_issued:o<id>:<expiry>), its offer (`order`) and its wire params.
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import type { SaasOrderAttempt } from '@ecms/shared';
import { orderPaymentInProgress } from '../../src/commerce/billing/orders/order-rows.js';
import {
  PAY_CLICK_GRACE_MS, invoiceOffer, offeredSince, orderOffer, orderOfferable, paymentInProgress, type OrderOfferFacts,
} from '../../src/commerce/lifecycle/lifecycle.js';
import { dueReminders, reminderTemplateCode, reminderWireParams, type ReminderInput, type ReminderOffer } from '../../src/commerce/lifecycle/reminder-plan.js';

const now = new Date('2026-12-10T10:00:00Z');
const att = (state: SaasOrderAttempt['state'], o: Partial<SaasOrderAttempt> = {}): SaasOrderAttempt => ({
  key: 'ecms-test-init_payment-6f1c2a7e-9b10-4c38-9a51-2f7a1c0e5b11-1', n: 1, method: 'pay_at_fawry', state, reference: null, expires_at: null, error: null,
  needs_cvv: false, token_id: null, started_at: now.toISOString(), ...o,
});
const order = (o: Partial<OrderOfferFacts> & { attempt?: SaasOrderAttempt | null } = {}): OrderOfferFacts & { attempt: SaasOrderAttempt | null } => ({
  state: 'awaiting_payment', reconcileStatus: null, offeredAt: new Date('2026-12-05T10:00:00Z'), payStartedAt: null, attempt: null, ...o,
} as OrderOfferFacts & { attempt: SaasOrderAttempt | null });

describe('order offers (§B.6 OfferFacts)', () => {
  it('an order is offerable when draft / awaiting_payment / pending and not mismatched; offeredSince reads its offered_at', () => {
    for (const state of ['draft', 'awaiting_payment', 'pending']) expect(orderOfferable({ state, reconcileStatus: null }), state).toBe(true);
    for (const state of ['paid', 'failed', 'cancelled', 'expired']) expect(orderOfferable({ state, reconcileStatus: null }), state).toBe(false);
    expect(orderOfferable({ state: 'awaiting_payment', reconcileStatus: 'mismatch' })).toBe(false);
    const o = order();
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, orderOffer(o), false)).toEqual(o.offeredAt);
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, orderOffer({ ...o, reconcileStatus: 'mismatch' }), true)).toBeNull();
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, orderOffer({ ...o, offeredAt: null }), true)).toBeNull();
    // a lapsed trial with a live order: the order is the offer, never pay_offered_at
    expect(offeredSince({ currentPeriodEnd: null, payOfferedAt: new Date('2026-12-01') }, orderOffer({ ...o, offeredAt: null }), true)).toBeNull();
  });

  it('payment in progress: done-but-unbooked, a live reference, a recent starting / pending attempt — never a draft, a failed or an old attempt', () => {
    const recent = new Date(now.getTime() - PAY_CLICK_GRACE_MS + 60_000);
    const old = new Date(now.getTime() - PAY_CLICK_GRACE_MS - 1);
    const future = '2026-12-11T00:00:00Z';
    const past = '2026-12-10T09:00:00Z';
    expect(paymentInProgress(orderOffer(order()), now)).toBe(false);
    expect(paymentInProgress(orderOffer(order({ state: 'pending', attempt: att('done'), payStartedAt: old })), now)).toBe(true);
    expect(paymentInProgress(orderOffer(order({ state: 'pending', attempt: att('pending', { reference: '987', expires_at: future }), payStartedAt: old })), now)).toBe(true);
    expect(paymentInProgress(orderOffer(order({ state: 'pending', attempt: att('pending', { reference: '987', expires_at: past }), payStartedAt: old })), now)).toBe(false);
    expect(paymentInProgress(orderOffer(order({ state: 'pending', attempt: att('pending', { method: 'card' }), payStartedAt: recent })), now)).toBe(true);
    expect(paymentInProgress(orderOffer(order({ state: 'pending', attempt: att('pending', { method: 'card' }), payStartedAt: old })), now)).toBe(false);
    expect(paymentInProgress(orderOffer(order({ attempt: att('starting'), payStartedAt: recent })), now)).toBe(true);
    expect(paymentInProgress(orderOffer(order({ attempt: att('error', { error: 'declined' }), payStartedAt: recent })), now)).toBe(false);
    expect(paymentInProgress(orderOffer(order({ state: 'draft', attempt: att('done') })), now)).toBe(false);
    expect(paymentInProgress(orderOffer(order({ state: 'cancelled', attempt: att('pending', { reference: '1', expires_at: future }) })), now)).toBe(false);
    // the invoice rules are unchanged (the old shape and its OfferFacts agree)
    const inv = { state: 'open', reconcileStatus: null, payUrl: 'https://odoo/pay/1', offeredAt: null, payClickedAt: recent, pendingReference: null };
    expect(paymentInProgress(inv, now)).toBe(true);
    expect(paymentInProgress(invoiceOffer(inv), now)).toBe(true);
    expect(paymentInProgress({ ...inv, payClickedAt: old, pendingReference: { expires_at: null } }, now)).toBe(true);
  });

  it('agrees with B1\'s orderPaymentInProgress over random orders and attempts', () => {
    const states = ['draft', 'awaiting_payment', 'pending', 'paid', 'cancelled'];
    const attemptStates: SaasOrderAttempt['state'][] = ['starting', 'draft', 'pending', 'done', 'cancel', 'error'];
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 2000; i++) {
      const expires = [null, '2026-12-09T00:00:00Z', '2026-12-11T00:00:00Z'][rnd(3)]!;
      const started = [null, new Date(now.getTime() - 30 * 60_000), new Date(now.getTime() - 3 * 3_600_000)][rnd(3)]!;
      const o = order({
        state: states[rnd(states.length)]!, payStartedAt: started,
        attempt: rnd(5) === 0 ? null : att(attemptStates[rnd(attemptStates.length)]!, { reference: expires ? '9100' : null, expires_at: expires }),
      });
      expect(paymentInProgress(orderOffer(o), now), JSON.stringify(o)).toBe(orderPaymentInProgress(o as Parameters<typeof orderPaymentInProgress>[0], now.getTime()));
    }
  });
});

describe('reminders keyed on orders (cart mode)', () => {
  const sub = { state: 'active' as const, billingMode: 'invoice' as const, trialEndsAt: '2026-10-22', currentPeriodEnd: '2026-11-30', graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null };
  const renewal: ReminderOffer = {
    source: 'order', id: 41, number: 'ORD-2026-000041', kind: 'renewal', state: 'draft', amount: 1140, invoiceDate: '2026-11-23', dueDate: '2026-12-01', offerable: true, reference: null,
  };
  const base: ReminderInput = { sub, live: renewal, paid: [], checkoutPossible: true };
  const keys = (i: ReminderInput, today: string) => dueReminders(i, today).map((r) => r.key);

  it('offered, 3 days before due (only when offered earlier), on the due date — every one subscription.renewal_due, naming the order', () => {
    expect(keys(base, '2026-11-23')).toEqual(['renewal_due:o41']);
    expect(dueReminders(base, '2026-11-23')[0]).toEqual({
      key: 'renewal_due:o41', kind: 'subscription.renewal_due', params: { orderNo: 'ORD-2026-000041', amount: 1140, dueDate: '2026-12-01' }, offer: 'order', invoiceId: null, orderId: 41,
    });
    expect(keys(base, '2026-11-28')).toEqual(['renewal_due:o41', 'payment_due:o41:before']);
    expect(dueReminders(base, '2026-11-28')[1]).toMatchObject({ kind: 'subscription.renewal_due', offer: 'order', orderId: 41 });
    const due = { ...base, sub: { ...sub, state: 'past_due' as const, graceEndsAt: '2026-12-08' } };
    expect(keys(due, '2026-12-01')).toEqual(['renewal_due:o41', 'payment_due:o41:due']);
    expect(dueReminders(due, '2026-12-04').find((r) => r.key === 'past_due:2026-11-30')).toMatchObject({ offer: 'order', orderId: 41, invoiceId: null });
    expect(keys({ ...base, live: { ...renewal, invoiceDate: '2026-11-29' } }, '2026-11-29')).toEqual(['renewal_due:o41']);
    // a payment under way / a mismatch: never announced as payable
    expect(keys({ ...base, live: { ...renewal, offerable: false } }, '2026-11-28')).toEqual([]);
    // never an invoice reminder for an order
    for (const d of ['2026-11-23', '2026-11-28', '2026-12-01']) expect(dueReminders(due, d).map((r) => r.kind)).not.toContain('subscription.invoice_issued');
  });

  it('the Pay-at-Fawry reference of the order\'s attempt; read_only offers the order; the receipt is the mirror invoice\'s', () => {
    const ref = { ...renewal, state: 'pending', offerable: false, reference: { reference: '9876543210', expiresAt: '2026-11-25T10:00:00Z' } };
    expect(dueReminders({ ...base, live: ref }, '2026-11-24')).toEqual([{
      key: 'reference_issued:o41:2026-11-25T10:00:00Z', kind: 'subscription.reference_issued', params: { reference: '9876543210', amount: 1140, expiresAt: '2026-11-25T10:00:00Z' },
      offer: null, invoiceId: null,
    }]);
    expect(dueReminders({ ...base, sub: { ...sub, state: 'read_only', readOnlyEndsAt: '2026-12-15' } }, '2026-12-08'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ key: 'read_only:2026-12-15', offer: 'order', orderId: 41 })]));
    const paid = dueReminders({ ...base, live: null, paid: [{ invoiceId: 90, number: 'SUB-2026-000090', amount: 1140, periodEnd: '2026-12-31', reactivated: false }] }, '2026-12-01');
    expect(paid.map((r) => r.key)).toEqual(['paid:90']);
  });

  it('the Odoo template and the wire params of renewal_due', () => {
    expect(reminderTemplateCode('subscription.renewal_due')).toBe('subscription_renewal_due');
    const spec = dueReminders(base, '2026-11-23')[0]!;
    expect(reminderWireParams(spec, 'مركز النور')).toEqual({ center: 'مركز النور', order_no: 'ORD-2026-000041', amount: 1140, due_date: '2026-12-01' });
  });
});
