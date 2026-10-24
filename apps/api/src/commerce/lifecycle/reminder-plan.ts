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
 * `offered_at` or `pay_offered_at`»): `invoice` = the open invoice (only while it can be paid), `order` = the live
 * order (cart mode, only while it can be paid), `trial` = a checkout (only while one is possible), null = nothing.
 *
 * Cart mode (docs/CART-PAYMENTS-PLAN.md §B.6): the live offer is an ORDER (`source: 'order'`) — no invoice exists before
 * the payment, so the renewal reminders name the order and are keyed on it (`o<id>`), all three of the kind
 * `subscription.renewal_due` (params orderNo, amount, dueDate: «طلب التجديد رقم …») — it replaces `invoice_issued`, and
 * the two payment_due windows keep their keys and days but never call an order an invoice:
 *
 *  | renewal_due (offered)      | a live renewal order that can be paid                               | renewal_due:o<order>        |
 *  | renewal_due (3 days before)| that order, today in [D−3, D), offered (created) before D−3         | payment_due:o<order>:before |
 *  | renewal_due (due date)     | that order, today in [D, D+3)                                       | payment_due:o<order>:due    |
 *  | reference_issued           | a live Pay-at-Fawry reference of the order's attempt                | reference_issued:o<order>:<expiry> |
 *
 * The receipt (`paid:<invoice>`) is keyed on the MIRROR invoice the paid order wrote (the sink's dedupe key).
 *
 * Phase 10 «باقتان ومساحة إضافية» (`plans` of the input; C1's texts, mediafish templates `subscription_<kind>`):
 *
 *  | plan_upgraded              | a paid change moved the plan (its `plan_changed` note, last 3 days)  | plan_upgraded:<invoice>     |
 *  | addons_added               | packs in force grew (an `addons_changed` note: a change, a period)   | addons_added:<invoice or day> |
 *  | learning_grace_ending      | the grace runs, today in [G−14, G−3) / [G−3, G], the plan in force   | learning_grace_ending:<G>:<n> |
 *  |                            | and the renewal's plan without «التعلّم» (a trial's grace too: F2)    |                             |
 *  | downgrade_scheduled        | the renewal's plan (or a paid pending one) has no «التعلّم» while    | downgrade_scheduled:<D>:<plan> |
 *  |                            | the plan in force has it                                             |                             |
 *
 * G = learning_grace_until (its last day), D = the first day of the renewal's (or the pending) period.
 */
import { addDays, type L, type NotifKind, type SubscriptionState } from '@ecms/shared';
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

/**
 * The live offer of the current environment, as the reminders need it: the pending / open invoice, or (cart mode,
 * `source: 'order'`) the live order (draft / awaiting payment / pending).
 */
export interface ReminderInvoice {
  /** default `invoice` */
  source?: 'invoice' | 'order';
  id: number;
  /** SUB-… (an invoice) or ORD-… (an order) */
  number: string;
  kind: string;
  state: string;
  amount: number;
  /** an invoice's date; an order's offer date (its creation, Cairo) */
  invoiceDate: string;
  dueDate: string;
  /** it can be paid from the owner's page (lifecycle.ts invoiceOfferable / orderOfferable, minus a payment under way) */
  offerable: boolean;
  /** a live Pay-at-Fawry reference */
  reference: { reference: string; expiresAt: string | null } | null;
}
/** The live offer (an invoice or an order) the reminders read. */
export type ReminderOffer = ReminderInvoice;

/** A `paid` subscription event of the last days (details written by SubscriptionsService.applyPaid). */
export interface ReminderPaid {
  invoiceId: number;
  number: string | null;
  amount: number;
  periodEnd: string;
  reactivated: boolean;
}

/** Phase 10: what the plan side of the reminders reads (absent = none of them). */
export interface ReminderPlans {
  /** the plan in force includes «التعلّم» (its own entitlement, not the grace) */
  planLearning: boolean;
  /** the plan the next period bills (a paid pending plan, else next_price_id's, else price_id's) includes «التعلّم» */
  renewalLearning: boolean;
  /** that plan's code and the first day of that period (null without a paid period) */
  renewalPlan: string | null;
  renewalStart: string | null;
  /** subscriptions.learning_grace_until (inclusive) */
  graceUntil: string | null;
  /** recent `plan_changed` / `addons_changed` notes (last 3 days): a paid change's plan, packs in force after */
  changes: readonly { key: string; plan: L | null; addonsAfter: number | null }[];
  /**
   * learning.byPlan: «التعلّم» follows the plan (the lead's decision 2026-10-23: with it OFF nobody loses «التعلّم», so
   * neither the grace's end nor a downgrade is announced)
   */
  byPlan: boolean;
}

export interface ReminderInput {
  sub: ReminderSubscription;
  live: ReminderInvoice | null;
  paid: readonly ReminderPaid[];
  /** a checkout is possible now (billing ready for this center, a billable plan with a price) */
  checkoutPossible: boolean;
  /** Phase 10 */
  plans?: ReminderPlans;
}

export type SubscriptionNotifKind = Extract<NotifKind, `subscription.${string}`>;

export interface ReminderSpec {
  key: string;
  kind: SubscriptionNotifKind;
  /** the in-app params (notifications.ts: dates 'YYYY-MM-DD', amounts EGP numbers, a plan's bilingual name) */
  params: Record<string, string | number | L>;
  offer: 'invoice' | 'order' | 'trial' | null;
  /** the invoice the offer is about */
  invoiceId: number | null;
  /** cart mode: the order the offer is about */
  orderId?: number | null;
}

const TRIAL_MARKS = [7, 3, 1] as const;

/** The reminders due `today` (before the ones already sent are filtered out). */
export function dueReminders(i: ReminderInput, today: string): ReminderSpec[] {
  const out: ReminderSpec[] = [];
  const { sub: s, live } = i;
  if (s.billingMode !== 'invoice') return out;
  const isOrder = live?.source === 'order';
  const invOffer = live && live.offerable ? live : null;
  /** what a reminder about the live offer offers: the invoice, or (cart mode) the order */
  const liveOffer = (o: ReminderOffer): Pick<ReminderSpec, 'offer' | 'invoiceId' | 'orderId'> =>
    o.source === 'order' ? { offer: 'order', invoiceId: null, orderId: o.id } : { offer: 'invoice', invoiceId: o.id };
  const noOffer: Pick<ReminderSpec, 'offer' | 'invoiceId'> = { offer: null, invoiceId: null };
  const trialOffer = (): Pick<ReminderSpec, 'offer' | 'invoiceId' | 'orderId'> =>
    invOffer ? liveOffer(invOffer) : live ? noOffer : { offer: i.checkoutPossible ? 'trial' : null, invoiceId: null };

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

  // renewal: issued (cart mode: offered); 3 days before due; on the due date
  if (live && live.kind === 'renewal' && live.offerable) {
    const D = live.dueDate;
    const offer = liveOffer(live);
    const before = today >= addDays(D, -3) && today < D && live.invoiceDate < addDays(D, -3);
    const onDue = today >= D && today < addDays(D, 3);
    if (isOrder) {
      // no invoice exists before the payment: every renewal reminder names the order (subscription.renewal_due)
      const p = { orderNo: live.number, amount: live.amount, dueDate: D };
      out.push({ key: `renewal_due:o${live.id}`, kind: 'subscription.renewal_due', params: p, ...offer });
      if (before) out.push({ key: `payment_due:o${live.id}:before`, kind: 'subscription.renewal_due', params: p, ...offer });
      if (onDue) out.push({ key: `payment_due:o${live.id}:due`, kind: 'subscription.renewal_due', params: p, ...offer });
    } else {
      const p = { invoiceNo: live.number, amount: live.amount, dueDate: D };
      out.push({ key: `invoice_issued:${live.id}`, kind: 'subscription.invoice_issued', params: p, ...offer });
      if (before) out.push({ key: `payment_due:${live.id}:before`, kind: 'subscription.payment_due', params: p, ...offer });
      if (onDue) out.push({ key: `payment_due:${live.id}:due`, kind: 'subscription.payment_due', params: p, ...offer });
    }
  }
  // renewal: 3 days into the grace
  if (s.state === 'past_due' && s.currentPeriodEnd && today >= addDays(s.currentPeriodEnd, 4) && (!s.graceEndsAt || today < s.graceEndsAt)) {
    out.push({
      key: `past_due:${s.currentPeriodEnd}`, kind: 'subscription.past_due', params: s.graceEndsAt ? { graceEndsAt: s.graceEndsAt } : {},
      ...(invOffer ? liveOffer(invOffer) : noOffer),
    });
  }

  // state changes
  if (s.state === 'read_only' && s.readOnlyEndsAt) {
    out.push({ key: `read_only:${s.readOnlyEndsAt}`, kind: 'subscription.read_only', params: { endsAt: s.readOnlyEndsAt }, ...(invOffer ? liveOffer(invOffer) : noOffer) });
  }
  if (s.state === 'locked' && s.lockedEndsAt) out.push({ key: `locked:${s.lockedEndsAt}`, kind: 'subscription.locked', params: {}, offer: null, invoiceId: null });
  if (s.state === 'cancelled' && s.readOnlyEndsAt) {
    out.push({ key: `cancelled:${s.readOnlyEndsAt}`, kind: 'subscription.cancelled', params: { endsAt: s.readOnlyEndsAt }, offer: null, invoiceId: null });
  }

  // payment: a Pay-at-Fawry reference (an open invoice's, or the live order's attempt); a payment received (and the access it gave back)
  if (live && live.reference && (isOrder || live.state === 'open')) {
    const r = live.reference;
    out.push({
      key: `reference_issued:${isOrder ? 'o' : ''}${live.id}:${r.expiresAt ?? 'none'}`, kind: 'subscription.reference_issued',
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

  // Phase 10: the plan side
  const pl = i.plans;
  if (pl) {
    for (const c of pl.changes) {
      if (c.plan) out.push({ key: `plan_upgraded:${c.key}`, kind: 'subscription.plan_upgraded', params: { plan: c.plan }, offer: null, invoiceId: null });
      if (c.addonsAfter !== null) out.push({ key: `addons_added:${c.key}`, kind: 'subscription.addons_added', params: { quantity: c.addonsAfter }, offer: null, invoiceId: null });
    }
    const running = s.state === 'active' || s.state === 'past_due' || s.state === 'read_only';
    const G = pl.graceUntil;
    // the second review (F2): a trial's grace too — the «حسب الباقة» switch gives one to a trial kept on the Basic plan
    // (migration 0018) or a Basic trial, until its end at least (platform/settings/learning-flip.ts)
    if (pl.byPlan && G && (running || s.state === 'trialing') && today <= G && !pl.planLearning && !pl.renewalLearning) {
      const marks: [number, string, string][] = [[14, addDays(G, -14), addDays(G, -3)], [3, addDays(G, -3), addDays(G, 1)]];
      for (const [n, from, until] of marks) {
        if (today >= from && today < until) {
          out.push({ key: `learning_grace_ending:${G}:${n}`, kind: 'subscription.learning_grace_ending', params: { date: G, when: s.currentPeriodEnd ? GRACE_WHEN.renewal : GRACE_WHEN.subscribe }, offer: null, invoiceId: null });
        }
      }
    }
    if (pl.byPlan && running && pl.planLearning && !pl.renewalLearning && pl.renewalStart && pl.renewalPlan && today < pl.renewalStart) {
      out.push({
        key: `downgrade_scheduled:${pl.renewalStart}:${pl.renewalPlan}`, kind: 'subscription.downgrade_scheduled', params: { date: pl.renewalStart }, offer: null, invoiceId: null,
      });
    }
  }
  return out;
}

/**
 * When the owner chooses the Learning plan to keep «التعلّم» (learning_grace_ending's `when`; the re-review's #2): at the
 * renewal, or — no paid period yet (a trial, a lapsed one) — when subscribing. mediafish's template ignores the extra
 * param (its own text says «عند التجديد»).
 */
const GRACE_WHEN = {
  renewal: { ar: 'عند التجديد', en: 'at the renewal' },
  subscribe: { ar: 'عند الاشتراك', en: 'when you subscribe' },
} as const satisfies Record<string, L>;

/** The «ECMS Notification Template» code of a kind in Odoo (send_notification, Phase 2b): `subscription_<kind>`. */
export const reminderTemplateCode = (kind: SubscriptionNotifKind): string => kind.replace('.', '_');

/** The WhatsApp / SMS params (names `^[a-z][a-z0-9_]{0,31}$`; every template parameter is required by Odoo; a name in `lang`). */
export function reminderWireParams(spec: ReminderSpec, center: string, lang: 'ar' | 'en' = 'ar'): Record<string, string | number> {
  const out: Record<string, string | number> = { center };
  for (const [k, v] of Object.entries(spec.params)) {
    out[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = typeof v === 'object' && v !== null ? (lang === 'en' ? v.en || v.ar : v.ar || v.en) : v;
  }
  return out;
}
