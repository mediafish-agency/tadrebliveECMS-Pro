/** Pure dashboard figures (unit-tested in dashboard-figures.spec.ts). */
import { round2 } from '@ecms/shared';

/** Collected − refunded per month (what the center kept), for the chart; the API sends both gross. */
export function netCollections(months: readonly { month: string; amount: number; refunded?: number }[]): { month: string; amount: number }[] {
  return months.map((m) => ({ month: m.month, amount: round2(m.amount - (m.refunded ?? 0)) }));
}
