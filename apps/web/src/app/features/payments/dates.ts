import { cairoToday } from '@ecms/shared';

/** Date (from a datepicker, local calendar day) → 'YYYY-MM-DD'. Never uses toISOString (would shift the day). */
export function toIsoDate(d: Date | null | undefined): string | null {
  if (!d || isNaN(d.getTime())) return null;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 'YYYY-MM-DD' → local Date at noon (safe for datepickers across DST). */
export function fromIsoDate(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const [y, m, d] = s.slice(0, 10).split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

/** Today in Cairo as a local Date (datepicker default). */
export function cairoTodayDate(): Date {
  return fromIsoDate(cairoToday()) as Date;
}
