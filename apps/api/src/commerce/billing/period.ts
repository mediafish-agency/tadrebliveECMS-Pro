/**
 * Invoice period math (pure; Cairo dates `YYYY-MM-DD`, the period end inclusive — docs/SAAS-DESIGN.md §4.1):
 *  - a period of `month` / `year` starting on S ends the day before S + 1 / 12 months, the month end clamped
 *    (2026-01-31 + 1 month = 2026-02-28, so [2026-01-31, 2026-02-27]);
 *  - what a checkout or a console issue would invoice now (checkoutPlan): the kind and the first day it covers —
 *    trialing → `initial` from trial_ends_at (issued during the trial: the trial covers [start, trial_ends_at), so its
 *    first uncovered day — R1-F6, no free day between the two) or today (a trial that already ended);
 *    a subscription with a paid period (active, past_due, read_only) → `renewal` from the current period end + 1;
 *    past_due / read_only without one (a lapsed trial) → `initial` from today; cancelled / locked / ended →
 *    `reactivation` from today (the issue date);
 *  - the due date: a renewal is due on its first day (never before the invoice date); every other kind on the invoice
 *    date.
 * B3 (renewals T-7 / T-14, reactivations) issues through SaasInvoiceIssuer with dates it computes; it may reuse these.
 */
import { addDays, type SaasInvoiceKind, type SaasPeriod, type SubscriptionState } from '@ecms/shared';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `date` + `months`, the day clamped to the target month's length (Jan 31 + 1 → Feb 28/29). */
export function addMonthsClamped(date: string, months: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`not a date: ${date}`);
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1 + months;
  const d = Number(m[3]);
  const ty = y + Math.floor(mo / 12);
  const tm = ((mo % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const out = new Date(Date.UTC(ty, tm, Math.min(d, last)));
  return out.toISOString().slice(0, 10);
}

/** The last day (inclusive) of a `period` starting on `start`. */
export function saasPeriodEnd(start: string, period: SaasPeriod): string {
  return addDays(addMonthsClamped(start, period === 'year' ? 12 : 1), -1);
}

/** The subscription facts the plan needs (a subscriptions row). */
export interface PeriodFacts {
  state: SubscriptionState;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

export interface CheckoutPlan {
  kind: Extract<SaasInvoiceKind, 'initial' | 'renewal' | 'reactivation'>;
  periodStart: string;
}

/** What a checkout issued `today` would cover (see the file comment). */
export function checkoutPlan(s: PeriodFacts, today: string): CheckoutPlan {
  switch (s.state) {
    case 'trialing':
      // the trial covers [start, trial_ends_at) (lifecycle.ts): the paid period starts on trial_ends_at itself
      return { kind: 'initial', periodStart: s.trialEndsAt && s.trialEndsAt >= today ? s.trialEndsAt : today };
    case 'active':
    case 'past_due':
    case 'read_only':
      return s.currentPeriodEnd ? { kind: 'renewal', periodStart: addDays(s.currentPeriodEnd, 1) } : { kind: 'initial', periodStart: today };
    case 'cancelled':
    case 'locked':
    case 'ended':
      return { kind: 'reactivation', periodStart: today };
  }
}

/** The due date of an invoice issued on `invoiceDate` (renewal: its first day, never before the invoice date). */
export function dueDateFor(kind: SaasInvoiceKind, periodStart: string, invoiceDate: string): string {
  return kind === 'renewal' && periodStart > invoiceDate ? periodStart : invoiceDate;
}

/** The Cairo year of a date (the invoice number's year). */
export const yearOf = (date: string): number => Number(date.slice(0, 4));
