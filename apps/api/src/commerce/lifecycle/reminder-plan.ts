/**
 * The reminders of docs/SAAS-DESIGN.md §4.5 as a PURE function of what the platform database says now (billing ON
 * only; with billing off nothing is sent — Phase 1 as live). Each reminder has a stable `key` (one row per key ever:
 * `subscription_events` kind `reminder_sent`, and the center's notification dedupe key), so the 15-minute tick, a
 * restart or a second instance never sends one twice; a reminder whose window passed while the tick did not run is
 * skipped, never sent late (the windows below):
 *
 *  | kind                       | when (Cairo dates)                                                  | key                         |
 *  |----------------------------|---------------------------------------------------------------------|-----------------------------|
 *  | trial_ending (7 / 3 / 1)   | trialing, today in [T−7, T−3) / [T−3, T−1) / [T−1, T)                | trial_ending:<T>:<n>        |
 *  | trial_ended                | past_due after a trial (no paid period), before the grace end       | trial_ended:<T>             |
 *  | invoice_issued             | an open renewal that can be paid                                    | invoice_issued:<invoice>    |
 *  | payment_due (3 days before)| that renewal, today in [D−3, D), issued before D−3                  | payment_due:<invoice>:before|
 *  | payment_due (due date)     | that renewal, today in [D, D+3)                                     | payment_due:<invoice>:due   |
 *  | past_due (3 days in grace) | past_due after a paid period, today in [E+1+3, grace end)           | past_due:<E>                |
 *  | read_only / locked         | in that state                                                       | read_only:<end> / locked:<end> |
 *  | cancelled                  | cancelled (read-only for the export until `endsAt`)                 | cancelled:<end>             |
 *  | reference_issued           | a live Pay-at-Fawry reference on the open invoice                   | reference_issued:<invoice>:<expiry> |
 *  | paid / reactivated         | a `paid` event of the last 3 days (reactivated: access was restricted)| paid:<invoice> / reactivated:<invoice> |
 *
 * T = trial_ends_at (the first day without the trial), D = the renewal's due date (= its first day), E = the paid
 * period's last day. `offer` says what a DELIVERED reminder offers (§4.5 «The first delivered reminder sets
 * `offered_at` or `pay_offered_at`»): `invoice` = the open invoice (only while it can be paid), `trial` = a checkout
 * (only while one is possible), null = nothing.
 */
import { addDays, type NotifKind, type SubscriptionState } from '@ecms/shared';
import { daysBetween } from './lifecycle.js';

export interface ReminderSubscription {
  state: SubscriptionState;
  billingMode: 'free' | 'invoice';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  readOnlyEndsAt: string | null;
  lockedEndsAt: string | null;
}

/** The live (pending / open) invoice of the current environment, as the reminders need it. */
export interface ReminderInvoice {
  id: number;
  number: string;
  kind: string;
  state: string;
  amount: number;
  invoiceDate: string;
  dueDate: string;
  /** it can be paid from the owner's page (lifecycle.ts invoiceOfferable) */
  offerable: boolean;
  /** a live Pay-at-Fawry reference */
  reference: { reference: string; expiresAt: string | null } | null;
}

/** A `paid` subscription event of the last days (details written by SubscriptionsService.applyPaid). */
export interface ReminderPaid {
  invoiceId: number;
  number: string | null;
  amount: number;
  periodEnd: string;
  reactivated: boolean;
}

export interface ReminderInput {
  sub: ReminderSubscription;
  live: ReminderInvoice | null;
  paid: readonly ReminderPaid[];
  /** a checkout is possible now (billing ready for this center, a billable plan with a price) */
  checkoutPossible: boolean;
}

export type SubscriptionNotifKind = Extract<NotifKind, `subscription.${string}`>;

export interface ReminderSpec {
  key: string;
  kind: SubscriptionNotifKind;
  /** the in-app params (notifications.ts: dates 'YYYY-MM-DD', amounts EGP numbers) */
  params: Record<string, string | number>;
  offer: 'invoice' | 'trial' | null;
  /** the invoice the offer is about */
  invoiceId: number | null;
}

const TRIAL_MARKS = [7, 3, 1] as const;

/** The reminders due `today` (before the ones already sent are filtered out). */
export function dueReminders(i: ReminderInput, today: string): ReminderSpec[] {
  const out: ReminderSpec[] = [];
  const { sub: s, live } = i;
  if (s.billingMode !== 'invoice') return out;
  const invOffer = live && live.offerable ? live : null;
  const trialOffer = (): Pick<ReminderSpec, 'offer' | 'invoiceId'> =>
    invOffer ? { offer: 'invoice', invoiceId: invOffer.id } : live ? { offer: null, invoiceId: null } : { offer: i.checkoutPossible ? 'trial' : null, invoiceId: null };

  // trial: 7, 3 and 1 day(s) before the end
  if (s.state === 'trialing' && s.trialEndsAt) {
    const T = s.trialEndsAt;
    for (let k = 0; k < TRIAL_MARKS.length; k++) {
      const n = TRIAL_MARKS[k]!;
      const from = addDays(T, -n);
      const until = addDays(T, -(TRIAL_MARKS[k + 1] ?? 0));
      if (today >= from && today < until) {
        out.push({ key: `trial_ending:${T}:${n}`, kind: 'subscription.trial_ending', params: { days: daysBetween(today, T), endsAt: T }, ...trialOffer() });
      }
    }
  }
  // trial: at the end (past_due without a paid period)
  if (s.state === 'past_due' && !s.currentPeriodEnd && s.trialEndsAt && (!s.graceEndsAt || today < s.graceEndsAt)) {
    out.push({ key: `trial_ended:${s.trialEndsAt}`, kind: 'subscription.trial_ended', params: s.graceEndsAt ? { graceEndsAt: s.graceEndsAt } : {}, ...trialOffer() });
  }

  // renewal: issued; 3 days before due; on the due date
  if (live && live.kind === 'renewal' && live.offerable) {
    const D = live.dueDate;
    const p = { invoiceNo: live.number, amount: live.amount, dueDate: D };
    const offer = { offer: 'invoice' as const, invoiceId: live.id };
    out.push({ key: `invoice_issued:${live.id}`, kind: 'subscription.invoice_issued', params: p, ...offer });
    if (today >= addDays(D, -3) && today < D && live.invoiceDate < addDays(D, -3)) {
      out.push({ key: `payment_due:${live.id}:before`, kind: 'subscription.payment_due', params: p, ...offer });
    }
    if (today >= D && today < addDays(D, 3)) out.push({ key: `payment_due:${live.id}:due`, kind: 'subscription.payment_due', params: p, ...offer });
  }
  // renewal: 3 days into the grace
  if (s.state === 'past_due' && s.currentPeriodEnd && today >= addDays(s.currentPeriodEnd, 4) && (!s.graceEndsAt || today < s.graceEndsAt)) {
    out.push({
      key: `past_due:${s.currentPeriodEnd}`, kind: 'subscription.past_due', params: s.graceEndsAt ? { graceEndsAt: s.graceEndsAt } : {},
      offer: invOffer ? 'invoice' : null, invoiceId: invOffer?.id ?? null,
    });
  }

  // state changes
  if (s.state === 'read_only' && s.readOnlyEndsAt) {
    out.push({ key: `read_only:${s.readOnlyEndsAt}`, kind: 'subscription.read_only', params: { endsAt: s.readOnlyEndsAt }, offer: invOffer ? 'invoice' : null, invoiceId: invOffer?.id ?? null });
  }
  if (s.state === 'locked' && s.lockedEndsAt) out.push({ key: `locked:${s.lockedEndsAt}`, kind: 'subscription.locked', params: {}, offer: null, invoiceId: null });
  if (s.state === 'cancelled' && s.readOnlyEndsAt) {
    out.push({ key: `cancelled:${s.readOnlyEndsAt}`, kind: 'subscription.cancelled', params: { endsAt: s.readOnlyEndsAt }, offer: null, invoiceId: null });
  }

  // payment: a Pay-at-Fawry reference; a payment received (and the access it gave back)
  if (live && live.state === 'open' && live.reference) {
    const r = live.reference;
    out.push({
      key: `reference_issued:${live.id}:${r.expiresAt ?? 'none'}`, kind: 'subscription.reference_issued',
      params: { reference: r.reference, amount: live.amount, ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}) }, offer: null, invoiceId: null,
    });
  }
  for (const p of i.paid) {
    out.push({
      key: `paid:${p.invoiceId}`, kind: 'subscription.paid', params: { ...(p.number ? { invoiceNo: p.number } : {}), amount: p.amount, periodEnd: p.periodEnd },
      offer: null, invoiceId: null,
    });
    if (p.reactivated) out.push({ key: `reactivated:${p.invoiceId}`, kind: 'subscription.reactivated', params: { periodEnd: p.periodEnd }, offer: null, invoiceId: null });
  }
  return out;
}

/** The «ECMS Notification Template» code of a kind in Odoo (send_notification, Phase 2b): `subscription_<kind>`. */
export const reminderTemplateCode = (kind: SubscriptionNotifKind): string => kind.replace('.', '_');

/** The WhatsApp / SMS params (names `^[a-z][a-z0-9_]{0,31}$`; every template parameter is required by Odoo). */
export function reminderWireParams(spec: ReminderSpec, center: string): Record<string, string | number> {
  const out: Record<string, string | number> = { center };
  for (const [k, v] of Object.entries(spec.params)) out[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = v;
  return out;
}
