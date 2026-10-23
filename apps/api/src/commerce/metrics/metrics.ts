/**
 * The daily platform KPIs (`platform_metrics_daily`, docs/SAAS-DESIGN.md §5.6), computed by the rollup job for each
 * Cairo day and read by A3's dashboard. The math is pure (unit-tested):
 *  - MRR gross = Σ monthly gross of the billable (`invoice`) subscriptions that are active or past_due and have a price;
 *    a yearly price counts ÷ 12 (saasMonthlyGross); MRR net = gross ÷ 1.14 (prices include VAT, saasNetOf); ARR = 12 ×;
 *    Phase 10: the packs in force (subscription_addons.quantity × the add-on's active price for the subscription's period)
 *    count with their subscription's plan price (`mrr_addons` = the packs' part of the gross; `packs` = packs in force);
 *  - state counts are over billable subscriptions (founding centers are counted apart);
 *  - signups = signups started that day; conversions = trial → active moves that day; churned = moves to cancelled /
 *    ended that day;
 *  - billing (Phase 2, B1; the CURRENT Odoo environment only — test money never mixes with production's): collected =
 *    the Odoo payments of invoices dated that day (billing_payments.payment_date); outstanding = what the open invoices
 *    still owe (amount_residual, else the expected gross), as of the rollup.
 */
import { round2, saasMonthlyGross, saasNetOf, type SaasPeriod, type SubscriptionBillingMode, type SubscriptionState } from '@ecms/shared';

export interface MetricSubscription {
  state: SubscriptionState;
  billingMode: SubscriptionBillingMode;
  /** the current price (null: none yet, e.g. a trial) */
  amountGross: number | null;
  period: SaasPeriod | null;
  /** Phase 10: Σ packs in force × the add-on's price for `period` (VAT included; 0 / absent: none) */
  addonsGross?: number | null;
  /** Phase 10: the packs in force (Σ subscription_addons.quantity) */
  packs?: number | null;
}

export interface DayActivity {
  signups: number;
  conversions: number;
  churned: number;
  collected: number;
  /** open invoices' residual (Phase 2 billing) */
  outstanding?: number;
}

export const PLATFORM_METRIC_KEYS = [
  'mrr_gross', 'mrr_net', 'arr', 'paying', 'trialing', 'past_due', 'read_only', 'locked', 'cancelled', 'ended', 'founding',
  'signups', 'conversions', 'churned', 'collected', 'outstanding',
  // Phase 10: the packs' part of mrr_gross and the packs in force of the paying centers
  'mrr_addons', 'packs',
] as const;
export type PlatformMetricKey = (typeof PLATFORM_METRIC_KEYS)[number];

/** The subscriptions MRR counts: billable, active or past_due, with a price and a period. */
const paying = (s: MetricSubscription): s is MetricSubscription & { amountGross: number; period: SaasPeriod } =>
  s.billingMode === 'invoice' && (s.state === 'active' || s.state === 'past_due') && !!s.amountGross && !!s.period;

/** MRR of a set of subscriptions (gross and net, 2 decimals): the plan price and (Phase 10) the packs in force, a yearly one ÷ 12. */
export function mrrOf(subs: readonly MetricSubscription[]): { gross: number; net: number } {
  let gross = 0;
  for (const s of subs) {
    if (paying(s)) gross += saasMonthlyGross(s.amountGross, s.period);
  }
  gross = round2(gross + mrrAddonsOf(subs).gross);
  return { gross, net: saasNetOf(gross) };
}

/** Phase 10: the packs' part of the MRR (gross, a yearly one ÷ 12) and the packs in force of the paying subscriptions. */
export function mrrAddonsOf(subs: readonly MetricSubscription[]): { gross: number; packs: number } {
  let gross = 0;
  let packs = 0;
  for (const s of subs) {
    if (!paying(s)) continue;
    if (s.addonsGross && s.addonsGross > 0) gross += saasMonthlyGross(s.addonsGross, s.period);
    if (s.packs && s.packs > 0) packs += s.packs;
  }
  return { gross: round2(gross), packs };
}

/** One day's metrics row. */
export function dailyMetrics(subs: readonly MetricSubscription[], day: DayActivity): Record<PlatformMetricKey, number> {
  const mrr = mrrOf(subs);
  const packs = mrrAddonsOf(subs);
  const billable = subs.filter((s) => s.billingMode === 'invoice');
  const n = (state: SubscriptionState) => billable.filter((s) => s.state === state).length;
  return {
    mrr_gross: mrr.gross, mrr_net: mrr.net, arr: round2(mrr.gross * 12),
    paying: n('active'), trialing: n('trialing'), past_due: n('past_due'), read_only: n('read_only'), locked: n('locked'), cancelled: n('cancelled'),
    ended: n('ended'), founding: subs.filter((s) => s.billingMode === 'free').length,
    signups: day.signups, conversions: day.conversions, churned: day.churned, collected: round2(day.collected), outstanding: round2(day.outstanding ?? 0),
    mrr_addons: packs.gross, packs: packs.packs,
  };
}
