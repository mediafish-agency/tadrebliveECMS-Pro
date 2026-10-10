/**
 * Phase 2 (billing ON) lifecycle rules as pure functions (commerce/lifecycle/lifecycle.ts, reminder-plan.ts): when a
 * renewal is due (T-7 monthly / T-14 yearly, never for founding / trials / cancelling / locked), what counts as an
 * offer to pay for RESTRICT_OK (the open invoice while it can be paid; a lapsed trial's pay_offered_at only while a
 * checkout is possible; nothing after a paid period without an invoice), a payment under way, and the §4.5 reminder
 * windows with their stable keys.
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LIFECYCLE, addDays } from '@ecms/shared';
import {
  PAY_CLICK_GRACE_MS, invoiceOfferable, offeredSince, paymentInProgress, renewalLeadDays, renewalStart, type InvoiceOfferFacts, type RenewalFacts,
} from '../../src/commerce/lifecycle/lifecycle.js';
import { dueReminders, reminderTemplateCode, reminderWireParams, type ReminderInput } from '../../src/commerce/lifecycle/reminder-plan.js';

const LC = DEFAULT_LIFECYCLE;
const active: RenewalFacts = { billingMode: 'invoice', state: 'active', period: 'month', currentPeriodEnd: '2026-11-30', cancelAtPeriodEnd: false };

describe('renewals (§4.4)', () => {
  it('a monthly period renews from the day after its end, issued from T-7; a yearly one from T-14', () => {
    expect(renewalLeadDays('month', LC)).toBe(7);
    expect(renewalLeadDays('year', LC)).toBe(14);
    expect(renewalStart(active, '2026-11-22', LC)).toBeNull();
    expect(renewalStart(active, '2026-11-23', LC)).toBe('2026-12-01');
    expect(renewalStart(active, '2026-12-05', LC)).toBe('2026-12-01'); // late tick: still the same period start
    const yearly: RenewalFacts = { ...active, period: 'year', currentPeriodEnd: '2027-10-31' };
    expect(renewalStart(yearly, '2027-10-16', LC)).toBeNull();
    expect(renewalStart(yearly, '2027-10-17', LC)).toBe('2027-11-01');
  });

  it('overdue renewals (past_due / read_only) still have one; founding, trials, cancelling, cancelled, locked and ended never', () => {
    expect(renewalStart({ ...active, state: 'past_due' }, '2026-12-03', LC)).toBe('2026-12-01');
    expect(renewalStart({ ...active, state: 'read_only' }, '2026-12-10', LC)).toBe('2026-12-01');
    expect(renewalStart({ ...active, billingMode: 'free' }, '2026-11-30', LC)).toBeNull();
    expect(renewalStart({ ...active, currentPeriodEnd: null, state: 'trialing' }, '2026-11-30', LC)).toBeNull();
    expect(renewalStart({ ...active, cancelAtPeriodEnd: true }, '2026-11-30', LC)).toBeNull();
    for (const state of ['cancelled', 'locked', 'ended'] as const) expect(renewalStart({ ...active, state }, '2026-12-10', LC)).toBeNull();
  });
});

describe('offers and payments under way (RESTRICT_OK)', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  const open: InvoiceOfferFacts = { state: 'open', reconcileStatus: null, payUrl: 'https://odoo/pay/1?access_token=x', offeredAt: new Date('2026-12-05T10:00:00Z'), payClickedAt: null, pendingReference: null };

  it('the open invoice is the offer only while it can be paid (open, amount checked, a link)', () => {
    expect(invoiceOfferable(open)).toBe(true);
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, open, false)).toEqual(open.offeredAt);
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, { ...open, reconcileStatus: 'mismatch' }, true)).toBeNull();
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: null }, { ...open, payUrl: null }, true)).toBeNull();
    expect(offeredSince({ currentPeriodEnd: null, payOfferedAt: new Date('2026-12-01') }, { ...open, state: 'pending', offeredAt: null }, true)).toBeNull();
  });

  it('a lapsed trial: pay_offered_at, only while a checkout is possible; after a paid period with no invoice: nothing', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    expect(offeredSince({ currentPeriodEnd: null, payOfferedAt: at }, null, true)).toEqual(at);
    expect(offeredSince({ currentPeriodEnd: null, payOfferedAt: at }, null, false)).toBeNull();
    expect(offeredSince({ currentPeriodEnd: '2026-11-30', payOfferedAt: at }, null, true)).toBeNull();
  });

  it('a live Pay-at-Fawry reference or a recent «الدفع الآن» click is a payment under way', () => {
    expect(paymentInProgress(null, now)).toBe(false);
    expect(paymentInProgress(open, now)).toBe(false);
    expect(paymentInProgress({ ...open, pendingReference: { expires_at: '2026-12-11T00:00:00Z' } }, now)).toBe(true);
    expect(paymentInProgress({ ...open, pendingReference: { expires_at: '2026-12-09T00:00:00Z' } }, now)).toBe(false);
    expect(paymentInProgress({ ...open, pendingReference: { expires_at: null } }, now)).toBe(true);
    expect(paymentInProgress({ ...open, payClickedAt: new Date(now.getTime() - PAY_CLICK_GRACE_MS + 60_000) }, now)).toBe(true);
    expect(paymentInProgress({ ...open, payClickedAt: new Date(now.getTime() - PAY_CLICK_GRACE_MS - 1) }, now)).toBe(false);
    expect(paymentInProgress({ ...open, state: 'cancelled', pendingReference: { expires_at: null } }, now)).toBe(false);
  });
});

describe('reminders (§4.5)', () => {
  const base: ReminderInput = {
    sub: { state: 'trialing', billingMode: 'invoice', trialEndsAt: '2026-10-22', currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null },
    live: null, paid: [], checkoutPossible: true,
  };
  const keys = (i: ReminderInput, today: string) => dueReminders(i, today).map((r) => r.key);

  it('trial: 7, 3 and 1 day(s) before the end, one per window (a late start sends the current one), then at the end', () => {
    expect(keys(base, '2026-10-14')).toEqual([]);
    expect(keys(base, '2026-10-15')).toEqual(['trial_ending:2026-10-22:7']);
    expect(keys(base, '2026-10-18')).toEqual(['trial_ending:2026-10-22:7']);
    expect(keys(base, '2026-10-19')).toEqual(['trial_ending:2026-10-22:3']);
    expect(keys(base, '2026-10-21')).toEqual(['trial_ending:2026-10-22:1']);
    const r = dueReminders(base, '2026-10-20')[0]!;
    expect(r).toMatchObject({ kind: 'subscription.trial_ending', params: { days: 2, endsAt: '2026-10-22' }, offer: 'trial' });
    const ended = { ...base, sub: { ...base.sub, state: 'past_due' as const, graceEndsAt: '2026-10-25' } };
    expect(dueReminders(ended, '2026-10-22')).toEqual([expect.objectContaining({ key: 'trial_ended:2026-10-22', kind: 'subscription.trial_ended', params: { graceEndsAt: '2026-10-25' }, offer: 'trial' })]);
    expect(keys(ended, '2026-10-25')).toEqual([]);
    // no checkout possible: the reminder goes out but offers nothing
    expect(dueReminders({ ...base, checkoutPossible: false }, '2026-10-21')[0]!.offer).toBeNull();
  });

  const renewal = {
    id: 9, number: 'SUB-2026-000009', kind: 'renewal', state: 'open', amount: 1140, invoiceDate: '2026-11-23', dueDate: '2026-12-01', offerable: true, reference: null,
  };
  const paidSub = { ...base.sub, state: 'active' as const, trialEndsAt: '2026-10-22', currentPeriodEnd: '2026-11-30' };

  it('renewal: issued, 3 days before due (only when issued earlier), on the due date; 3 days into the grace', () => {
    const i: ReminderInput = { ...base, sub: paidSub, live: renewal };
    expect(keys(i, '2026-11-23')).toEqual(['invoice_issued:9']);
    expect(keys(i, '2026-11-28')).toEqual(['invoice_issued:9', 'payment_due:9:before']);
    expect(dueReminders(i, '2026-11-28')[1]).toMatchObject({ kind: 'subscription.payment_due', params: { invoiceNo: 'SUB-2026-000009', amount: 1140, dueDate: '2026-12-01' }, offer: 'invoice', invoiceId: 9 });
    const due = { ...i, sub: { ...paidSub, state: 'past_due' as const, graceEndsAt: '2026-12-08' } };
    expect(keys(due, '2026-12-01')).toEqual(['invoice_issued:9', 'payment_due:9:due']);
    expect(keys(due, '2026-12-04')).toEqual(['invoice_issued:9', 'past_due:2026-11-30']);
    expect(keys(due, '2026-12-08')).toEqual(['invoice_issued:9']);
    // issued late (inside the 3 days): no separate «3 days before»
    expect(keys({ ...i, live: { ...renewal, invoiceDate: '2026-11-29' } }, '2026-11-29')).toEqual(['invoice_issued:9']);
    // an invoice that cannot be paid (pending, mismatch, a reference under way) is never announced as payable
    expect(keys({ ...i, live: { ...renewal, offerable: false } }, '2026-11-28')).toEqual([]);
  });

  it('state changes, the Pay-at-Fawry reference and the payment', () => {
    const s = { ...paidSub, currentPeriodEnd: '2026-11-30' };
    expect(dueReminders({ ...base, sub: { ...s, state: 'read_only', readOnlyEndsAt: '2026-12-15' }, live: renewal }, '2026-12-08'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ key: 'read_only:2026-12-15', params: { endsAt: '2026-12-15' }, offer: 'invoice' })]));
    expect(keys({ ...base, sub: { ...s, state: 'locked', lockedEndsAt: '2027-01-14' } }, '2026-12-15')).toEqual(['locked:2027-01-14']);
    expect(dueReminders({ ...base, sub: { ...s, state: 'cancelled', readOnlyEndsAt: '2026-12-31' } }, '2026-12-01'))
      .toEqual([expect.objectContaining({ key: 'cancelled:2026-12-31', kind: 'subscription.cancelled', params: { endsAt: '2026-12-31' } })]);
    const ref = { ...renewal, offerable: false, reference: { reference: '9876543210', expiresAt: '2026-11-25T10:00:00Z' } };
    expect(dueReminders({ ...base, sub: s, live: ref }, '2026-11-24')).toEqual([expect.objectContaining({
      key: 'reference_issued:9:2026-11-25T10:00:00Z', kind: 'subscription.reference_issued', params: { reference: '9876543210', amount: 1140, expiresAt: '2026-11-25T10:00:00Z' }, offer: null,
    })]);
    const paid = dueReminders({ ...base, sub: { ...s, currentPeriodEnd: '2026-12-31' }, paid: [{ invoiceId: 9, number: 'SUB-2026-000009', amount: 1140, periodEnd: '2026-12-31', reactivated: true }] }, '2026-12-01');
    expect(paid.map((r) => [r.key, r.kind])).toEqual([['paid:9', 'subscription.paid'], ['reactivated:9', 'subscription.reactivated']]);
  });

  it('founding never gets one; Odoo template codes and wire params', () => {
    expect(dueReminders({ ...base, sub: { ...base.sub, billingMode: 'free', state: 'active' } }, '2026-10-21')).toEqual([]);
    expect(reminderTemplateCode('subscription.payment_due')).toBe('subscription_payment_due');
    const spec = dueReminders({ ...base, sub: paidSub, live: renewal }, '2026-11-28')[1]!;
    expect(reminderWireParams(spec, 'مركز النور')).toEqual({ center: 'مركز النور', invoice_no: 'SUB-2026-000009', amount: 1140, due_date: '2026-12-01' });
    for (const k of Object.keys(reminderWireParams(spec, 'x'))) expect(k).toMatch(/^[a-z][a-z0-9_]{0,31}$/);
    expect(addDays('2026-10-22', -7)).toBe('2026-10-15');
  });
});
