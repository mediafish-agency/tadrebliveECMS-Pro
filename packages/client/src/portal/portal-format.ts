import type { MarkRating } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). Small display helpers of the portal's pages (pure; numbers and dates go through the app's
 * `num` / `money` / `appDate` pipes, which keep them left to right in Arabic).
 */

/** Up to two letters of a name for its avatar: «أحمد محمد علي» → «أم», «Sara» → «S». */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase();
}

/** `YYYY-MM` / `YYYY-MM-DD` → the first of that month (`YYYY-MM-01`), for the `appDate: 'month'` pipe. */
export function monthDate(month: string): string {
  return /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : month;
}

/**
 * The colour of a rating on the Egyptian scale (@ecms/shared MARK_RATINGS: ممتاز / جيد جدًا ok, جيد info, مقبول warn,
 * ضعيف bad; the labels are `portal.rating.<key>`). Mirrored here so the portal's lazy chunks do not import marks.js,
 * which the initial bundle holds (a new chunk boundary there would grow it).
 */
export const RATING_TONE: Readonly<Record<MarkRating, string>> = { excellent: 'ok', very_good: 'ok', good: 'info', pass: 'warn', weak: 'bad' };
