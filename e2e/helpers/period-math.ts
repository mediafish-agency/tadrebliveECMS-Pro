/**
 * Calendar periods and proration for the e2e specs that move a paid period in time (plans-flows, subscription-plans,
 * admin-plans). A paid segment is ONE period of its price (review #4: the API refuses a mid-period change otherwise —
 * `period_mismatch`): its last day is the API's saasPeriodEnd (start + 1 month, the day clamped to the month's length,
 * − 1 day), so a period moved to «today is its 19th day» has a real month's length (28–31 days) and every prorated
 * figure follows it — saasProrate's rule: per unit, list × days ÷ periodDays to the piastre, half up.
 */
import { addDays, fromPiastres, saasDaysInclusive, toPiastres } from '@ecms/shared';

/** The last day of the month period that starts on `start` (apps/api billing/period.ts saasPeriodEnd, `month`). */
export function monthEnd(start: string): string {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // the next month's length
  return addDays(new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10), -1);
}

/** A paid month [start, end] seen from `today`: the days a change charges (today → end) and the period's length. */
export interface Segment {
  start: string;
  end: string;
  /** today → end, both included */
  days: number;
  /** start → end, both included */
  periodDays: number;
}

export function segmentOf(start: string, today: string): Segment {
  const end = monthEnd(start);
  return { start, end, days: saasDaysInclusive(today, end), periodDays: saasDaysInclusive(start, end) };
}

/** `list` (EGP) prorated over the segment's days left — one unit, to the piastre, half up. */
export const prorate = (list: number, s: Segment): number => fromPiastres(Math.round((toPiastres(list) * s.days) / s.periodDays));

/** EGP sums of piastre-exact amounts. */
export const sumEgp = (...a: number[]): number => fromPiastres(a.reduce((t, x) => t + toPiastres(x), 0));

/** «12 يومًا» / «10 أيام» — the day count of a prorated line (shared saasLineDescription). */
export const daysAr = (n: number): string => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يومًا`);
/** «12 days» */
export const daysEn = (n: number): string => `${n} day${n === 1 ? '' : 's'}`;

/** The page's money (formatSaasMoney, Western digits, the isolates stripped): «209.68 ج.م» / «EGP 209.68». */
export function egp(n: number, lang: 'ar' | 'en'): string {
  const frac = Math.round(Math.abs(n) * 100) % 100 !== 0;
  const digits = new Intl.NumberFormat('en-US', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 }).format(n);
  return lang === 'ar' ? `${digits} ج.م` : `EGP ${digits}`;
}
