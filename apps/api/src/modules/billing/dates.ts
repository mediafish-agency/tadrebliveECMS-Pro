/**
 * Calendar arithmetic on 'YYYY-MM-DD' strings (no time zones involved).
 * Pure helpers shared by billing and session generation.
 */

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function parseYmd(date: string): Ymd {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { y, m, d };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function ymd(y: number, m: number, d: number): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** First day of the month containing `date`. */
export function monthStart(date: string): string {
  const { y, m } = parseYmd(date);
  return ymd(y, m, 1);
}

/** Add calendar months; the day is clamped to the target month's length (Jan 31 + 1 → Feb 28/29). */
export function addMonths(date: string, months: number): string {
  const { y, m, d } = parseYmd(date);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return ymd(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function minDate(dates: readonly string[]): string {
  return dates.reduce((a, b) => (b < a ? b : a));
}

export function maxDate(dates: readonly string[]): string {
  return dates.reduce((a, b) => (b > a ? b : a));
}

export const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
