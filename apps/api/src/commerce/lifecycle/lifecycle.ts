/**
 * The date side of the subscription lifecycle (docs/SAAS-DESIGN.md §4.1), as pure functions over a subscription row;
 * the state side is @ecms/shared nextSubscriptionState() (§4.1 table + §4.2 RESTRICT_OK). All dates are Africa/Cairo
 * calendar dates ('YYYY-MM-DD'):
 *  - a trial covers [start, trial_ends_at): it is over ON trial_ends_at (start + trial days);
 *  - grace, read-only and locked windows end ON their `*_ends_at` date the same way;
 *  - a paid period's end is INCLUSIVE (current_period_end is its last day): it is over the day after.
 * The grace after an unpaid trial / period is anchored on the scheduled end (a late tick never lengthens it); the
 * read-only and locked windows start on the day the move happens (a restriction is never shortened by a late tick).
 */
import { addDays, type LifecycleTimers, type SaasPeriod, type SubscriptionEvent, type SubscriptionState } from '@ecms/shared';

export interface LifecycleDates {
  state: SubscriptionState;
  billingMode: 'free' | 'invoice';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  lockedEndsAt: string | null;
}

/** Whole days from `from` to `to` (Cairo dates; negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const ms = (d: string) => {
    const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, dd);
  };
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

/** The timer event that is due today for this subscription, or null. Free (founding) subscriptions have none. */
export function dueEvent(s: LifecycleDates, today: string): SubscriptionEvent | null {
  if (s.billingMode === 'free') return null;
  switch (s.state) {
    case 'trialing': return s.trialEndsAt && today >= s.trialEndsAt ? 'trial_end' : null;
    case 'active': return s.currentPeriodEnd && today > s.currentPeriodEnd ? 'period_end' : null;
    case 'past_due': return s.graceEndsAt && today >= s.graceEndsAt ? 'grace_end' : null;
    case 'read_only':
    case 'cancelled': return s.readOnlyEndsAt && today >= s.readOnlyEndsAt ? 'read_only_end' : null;
    case 'locked': return s.lockedEndsAt && today >= s.lockedEndsAt ? 'locked_end' : null;
    default: return null;
  }
}

export type TimerPatch = Partial<Pick<LifecycleDates, 'graceEndsAt' | 'readOnlyEndsAt' | 'lockedEndsAt' | 'trialEndsAt'>>;

/** The timers a move to `to` sets (the other windows are left as they are, for the record). */
export function timersOnMove(s: LifecycleDates, to: SubscriptionState, today: string, lc: LifecycleTimers): TimerPatch {
  switch (to) {
    case 'past_due':
      if (s.state === 'trialing') return { graceEndsAt: addDays(s.trialEndsAt ?? today, lc.trialGraceDays) };
      return { graceEndsAt: addDays(s.currentPeriodEnd ? addDays(s.currentPeriodEnd, 1) : today, lc.paidGraceDays) };
    case 'read_only': return { readOnlyEndsAt: addDays(today, lc.readOnlyDays) };
    case 'cancelled': return { readOnlyEndsAt: addDays(today, lc.cancelledReadOnlyDays) };
    case 'locked': return { lockedEndsAt: addDays(today, lc.lockedDays) };
    default: return {};
  }
}

/** Whole days left in the running window (trial, grace, read-only, locked), never negative; null when none runs. */
export function daysLeft(s: LifecycleDates, today: string): number | null {
  if (s.billingMode === 'free') return null;
  const end = s.state === 'trialing' ? s.trialEndsAt
    : s.state === 'past_due' ? s.graceEndsAt
      : s.state === 'read_only' || s.state === 'cancelled' ? s.readOnlyEndsAt
        : s.state === 'locked' ? s.lockedEndsAt : null;
  return end ? Math.max(0, daysBetween(today, end)) : null;
}

/** A way to pay was offered at least `offeredMinDays` ago (Phase 1: a trial's pay_offered_at; Phase 2 adds invoices). */
export function payOffered(payOfferedAt: Date | null, now: Date, lc: Pick<LifecycleTimers, 'offeredMinDays'>): boolean {
  return !!payOfferedAt && now.getTime() - payOfferedAt.getTime() >= lc.offeredMinDays * 86_400_000;
}

/** `exempt_until` is unset or has passed. */
export const exemptOver = (exemptUntil: string | null, today: string): boolean => !exemptUntil || exemptUntil < today;

/* ------------------------------------------------------------------ Phase 2 (billing ON): renewals and offers */

/** Days before the period end a renewal invoice goes out: T-7 for a monthly period, T-14 for a yearly one (§4.4). */
export const renewalLeadDays = (period: SaasPeriod | null, lc: Pick<LifecycleTimers, 'renewalLeadDaysMonthly' | 'renewalLeadDaysYearly'>): number =>
  period === 'year' ? lc.renewalLeadDaysYearly : lc.renewalLeadDaysMonthly;

/** The facts of a subscription a renewal depends on. */
export interface RenewalFacts {
  billingMode: 'free' | 'invoice';
  state: SubscriptionState;
  period: SaasPeriod | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

/**
 * The first day of the renewal that is due for issue `today`, or null. A paid period (current_period_end) that has not
 * been cancelled renews from current_period_end + 1 once `today` reaches the period end − the lead days; the subscription
 * is still running (active), or its renewal is overdue (past_due / read_only, e.g. after an environment switch voided it).
 * Founding, trials (no paid period), cancelling, cancelled, locked and ended subscriptions never get one (a locked center
 * pays a reactivation invoice, from the checkout).
 */
export function renewalStart(s: RenewalFacts, today: string, lc: LifecycleTimers): string | null {
  if (s.billingMode !== 'invoice' || !s.currentPeriodEnd || s.cancelAtPeriodEnd) return null;
  if (s.state !== 'active' && s.state !== 'past_due' && s.state !== 'read_only') return null;
  if (today < addDays(s.currentPeriodEnd, -renewalLeadDays(s.period, lc))) return null;
  return addDays(s.currentPeriodEnd, 1);
}

/** After a click on «الدفع الآن» the payer may be on the pay page: no restriction meanwhile (B1 pulls every 60 s for 2 h). */
export const PAY_CLICK_GRACE_MS = 2 * 3_600_000;

/** What the lifecycle reads of a pending / open invoice (billing_invoices; B1's row). */
export interface InvoiceOfferFacts {
  state: string;
  reconcileStatus: string | null;
  payUrl: string | null;
  offeredAt: Date | null;
  payClickedAt: Date | null;
  pendingReference: { expires_at: string | null } | null;
}

/**
 * What the lifecycle reads of the live ORDER of cart mode (billing_orders; B1's row; docs/CART-PAYMENTS-PLAN.md §B.6):
 * its state, the amount check, when a delivered reminder or the owner's page offered it, when ECMS started a payment
 * (`pay_started_at`), and the current attempt (`attempt` jsonb: never card data — only its state and reference expiry
 * are read here).
 */
export interface OrderOfferFacts {
  state: string;
  reconcileStatus: string | null;
  offeredAt: Date | null;
  payStartedAt: Date | null;
  attempt: { state: string; expires_at: string | null } | null;
}

/**
 * The live offer as RESTRICT_OK and the reminders see it, invoice or order alike (§B.6 `OfferFacts`):
 *  - `offerable`    it can be paid from the owner's page now (invoice: invoiceOfferable; order: orderOfferable);
 *  - `payStartedAt` invoice: the last «الدفع الآن» click; order: `pay_started_at` (the last attempt ECMS started);
 *  - `attempt`      invoice: its pending Pay-at-Fawry reference as `{state: 'pending', expires_at}`; order: its attempt.
 */
export interface OfferFacts {
  kind: 'invoice' | 'order';
  state: string;
  reconcileStatus: string | null;
  offerable: boolean;
  offeredAt: Date | null;
  payStartedAt: Date | null;
  attempt: { state: string; expires_at: string | null } | null;
}

/** The invoice can be paid from the owner's page: open in Odoo, its amount checked, a pay link (dto.ts invoicePayable, minus the pending reference). */
export const invoiceOfferable = (i: InvoiceOfferFacts): boolean => i.state === 'open' && i.reconcileStatus !== 'mismatch' && !!i.payUrl;

/**
 * The order can be paid from the owner's page: live (a draft is created in Odoo when the owner opens its checkout,
 * awaiting payment, or a payment pending) and its amount not mismatched (order-apply.ts marks a drifted total).
 */
export const orderOfferable = (o: Pick<OrderOfferFacts, 'state' | 'reconcileStatus'>): boolean =>
  (o.state === 'draft' || o.state === 'awaiting_payment' || o.state === 'pending') && o.reconcileStatus !== 'mismatch';

/** An invoice's OfferFacts. */
export const invoiceOffer = (i: InvoiceOfferFacts): OfferFacts => ({
  kind: 'invoice', state: i.state, reconcileStatus: i.reconcileStatus, offerable: invoiceOfferable(i), offeredAt: i.offeredAt, payStartedAt: i.payClickedAt,
  attempt: i.pendingReference ? { state: 'pending', expires_at: i.pendingReference.expires_at } : null,
});

/** An order's OfferFacts. */
export const orderOffer = (o: OrderOfferFacts): OfferFacts => ({
  kind: 'order', state: o.state, reconcileStatus: o.reconcileStatus, offerable: orderOfferable(o), offeredAt: o.offeredAt, payStartedAt: o.payStartedAt,
  attempt: o.attempt ? { state: o.attempt.state, expires_at: o.attempt.expires_at } : null,
});

const isOfferFacts = (x: InvoiceOfferFacts | OfferFacts): x is OfferFacts => 'offerable' in x;
const asOffer = (x: InvoiceOfferFacts | OfferFacts | null): OfferFacts | null => (x ? (isOfferFacts(x) ? x : invoiceOffer(x)) : null);

/**
 * A payment may be under way. A restriction waits (B1 refuses a void meanwhile too: `payment_pending`).
 *  - invoice: a Pay-at-Fawry reference that has not expired, or a click on «الدفع الآن» less than PAY_CLICK_GRACE_MS ago;
 *  - order (cart mode; order-rows.ts orderPaymentInProgress): the money is in and Odoo has not booked it yet (`done` on an
 *    order not paid — «paid, booking pending»); a pending attempt whose reference has not expired; or a starting / draft /
 *    pending attempt whose payment ECMS started less than PAY_CLICK_GRACE_MS (2 h) ago.
 */
export function paymentInProgress(i: InvoiceOfferFacts | OfferFacts | null, now: Date): boolean {
  const f = asOffer(i);
  if (!f) return false;
  const t = now.getTime();
  const recent = !!f.payStartedAt && t - f.payStartedAt.getTime() < PAY_CLICK_GRACE_MS;
  const a = f.attempt;
  if (f.kind === 'invoice') {
    if (f.state !== 'open' && f.state !== 'pending') return false;
    if (a && (!a.expires_at || Date.parse(a.expires_at) > t)) return true;
    return recent;
  }
  if (f.state !== 'awaiting_payment' && f.state !== 'pending') return false;
  if (!a) return false;
  if (a.state === 'done') return true;
  if (a.state === 'pending' && a.expires_at && Date.parse(a.expires_at) > t) return true;
  return (a.state === 'starting' || a.state === 'draft' || a.state === 'pending') && recent;
}

/**
 * When a way to pay was offered (§4.2 rule 1), for RESTRICT_OK:
 *  - an invoice is pending / open, or (cart mode) an order is live (at most one per environment): it IS the way to pay —
 *    its `offered_at` counts only while it can be paid (an invoice open, amount checked, a link; an order live and not
 *    mismatched); a pending invoice, or anything with an amount mismatch, offers nothing;
 *  - none, after a paid period (a renewal is due but missing, e.g. voided by the accountant): nothing was offered;
 *  - none, for a lapsed trial: `pay_offered_at` (a delivered reminder or a page view while a checkout was possible), and
 *    only while a checkout is possible now (`checkoutPossible`).
 */
export function offeredSince(
  s: { currentPeriodEnd: string | null; payOfferedAt: Date | null }, live: InvoiceOfferFacts | OfferFacts | null, checkoutPossible: boolean,
): Date | null {
  const f = asOffer(live);
  if (f) return f.offerable ? f.offeredAt : null;
  if (s.currentPeriodEnd) return null;
  return checkoutPossible ? s.payOfferedAt : null;
}
