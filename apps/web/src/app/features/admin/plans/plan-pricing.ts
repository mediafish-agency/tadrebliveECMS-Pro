/**
 * Pure pricing rules of the plans page (docs/SAAS-DESIGN.md §4.4, §5.6; commerce.ts): which price of a period is the
 * live one, the price history order, and what the pricing card shows (VAT-included EGP, the yearly saving computed
 * from the two prices, never typed). The API keeps ONE active price per plan and period (A1's `saas-plan-price` hook:
 * a new active price archives the previous one; `validFrom` is the recorded start date, not a schedule), so the live
 * price is simply the active row. Unit-tested in plan-pricing.spec.ts.
 */
import { saasMonthlyGross, saasNetOf, saasYearlySavingPct, type Lang, type SaasPeriod } from '@ecms/shared';

/** A `saas-plan-price` engine row (registry/platform.ts); `active` false = archived. */
export interface PriceRow {
  id: number;
  period: SaasPeriod;
  amountGross: number;
  validFrom: string | null;
  active: boolean;
  odooProductCode: string | null;
}

/** The live price of a period: its active row (the newest one should an older database still hold two). */
export function livePrice(prices: readonly PriceRow[], period: SaasPeriod): PriceRow | null {
  return prices.filter((p) => p.active && p.period === period).sort((a, b) => b.id - a.id)[0] ?? null;
}

/** Price history: the newest row first (rows are only ever added: a change is a new row). */
export function priceHistory(prices: readonly PriceRow[]): PriceRow[] {
  return [...prices].sort((a, b) => b.id - a.id);
}

export interface CardPrices {
  month: number | null;
  year: number | null;
  /** «التوفير: n%» of the yearly price against 12 monthly ones (0 = no saving to show) */
  savingPct: number;
  /** the yearly price per month («يعادل … شهريًا») */
  yearPerMonth: number | null;
  /** net of VAT (14%) of each, for the admin's own reading */
  monthNet: number | null;
  yearNet: number | null;
}

/** What the pricing card shows for the live prices (no price at all = «تواصل معنا»). */
export function cardPrices(prices: readonly PriceRow[]): CardPrices {
  const month = livePrice(prices, 'month')?.amountGross ?? null;
  const year = livePrice(prices, 'year')?.amountGross ?? null;
  return {
    month,
    year,
    savingPct: saasYearlySavingPct(month, year),
    yearPerMonth: year === null ? null : saasMonthlyGross(year, 'year'),
    monthNet: month === null ? null : saasNetOf(month),
    yearNet: year === null ? null : saasNetOf(year),
  };
}

/* the /pricing card's texts that depend on a number (docs/design/copy/pricing.md «Plan card») */

/** A left-to-right isolate around «17%» inside Arabic text, so the sign stays on the number's right (DESIGN.md §3). */
const LRI = '\u2066';
const PDI = '\u2069';
export const ltrIsolate = (s: string): string => `${LRI}${s}${PDI}`;

/** «تجربة مجانية 14 يومًا، دون بيانات دفع» with the Arabic count noun right for any number of days. */
export function trialLine(days: number, lang: Lang): string {
  if (lang === 'en') return `${days}-day free trial, no payment details`;
  const n = days === 1 ? 'ليوم واحد' : days === 2 ? 'ليومين' : days >= 3 && days <= 10 ? `${days} أيام` : `${days} يومًا`;
  return `تجربة مجانية ${n}، دون بيانات دفع`;
}

/** «يعادل 950 ج.م شهريًا. التوفير: 17% مقارنة بالدفع الشهري.» */
export function yearNote(perMonth: string, savingPct: number, lang: Lang): string {
  if (lang === 'en') return `Works out at EGP ${perMonth} a month.` + (savingPct ? ` You save ${savingPct}% compared with monthly.` : '');
  return `يعادل ${perMonth} ج.م شهريًا.` + (savingPct ? ` التوفير: ${LRI}${savingPct}%${PDI} مقارنة بالدفع الشهري.` : '');
}

/** «14 يومًا» / «5 أيام» / «يومان» — a count of days with the Arabic noun that number takes; English «14 days». */
export function daysText(n: number, lang: Lang): string {
  if (lang === 'en') return n === 1 ? '1 day' : `${n} days`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  return n >= 3 && n <= 10 ? `${n} أيام` : `${n} يومًا`;
}
