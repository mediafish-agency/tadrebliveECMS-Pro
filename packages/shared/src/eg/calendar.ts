import type { L } from '../i18n.js';

/** Weekday numbers follow JS Date.getDay(): 0=Sunday … 6=Saturday. Egyptian week starts Saturday. */
export const WEEK_START = 6;
export const WEEKDAYS_EG_ORDER = [6, 0, 1, 2, 3, 4, 5] as const;
export const WEEKDAY_LABELS: Record<number, L & { short: L }> = {
  6: { ar: 'السبت', en: 'Saturday', short: { ar: 'سبت', en: 'Sat' } },
  0: { ar: 'الأحد', en: 'Sunday', short: { ar: 'أحد', en: 'Sun' } },
  1: { ar: 'الاثنين', en: 'Monday', short: { ar: 'اثنين', en: 'Mon' } },
  2: { ar: 'الثلاثاء', en: 'Tuesday', short: { ar: 'ثلاثاء', en: 'Tue' } },
  3: { ar: 'الأربعاء', en: 'Wednesday', short: { ar: 'أربعاء', en: 'Wed' } },
  4: { ar: 'الخميس', en: 'Thursday', short: { ar: 'خميس', en: 'Thu' } },
  5: { ar: 'الجمعة', en: 'Friday', short: { ar: 'جمعة', en: 'Fri' } },
};

/** One weekly slot of a group schedule (groups.schedule jsonb). */
export interface ScheduleSlot {
  /** 0..6, JS getDay() */
  day: number;
  /** 'HH:mm' 24h */
  start: string;
  end: string;
  roomId?: number | null;
}

/** Today's date in Africa/Cairo as YYYY-MM-DD. */
export function cairoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Add days to a YYYY-MM-DD date (calendar arithmetic, no TZ). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** JS weekday (0..6) of a YYYY-MM-DD date. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Start of the Egyptian week (Saturday) containing `date`. */
export function weekStart(date: string): string {
  return addDays(date, -((weekdayOf(date) + 1) % 7));
}
