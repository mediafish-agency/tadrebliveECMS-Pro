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
import { addDays, type LifecycleTimers, type SubscriptionEvent, type SubscriptionState } from '@ecms/shared';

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
