import {
  DOMAIN_TOKENS, RANGE_NAMES, TIMEZONE, addDays, cairoToday, weekStart,
  type DomainToken, type RangeName,
} from '@ecms/shared';

/** Who/when a query is evaluated for. Tokens ($today, $uid, ...) resolve against this. */
export interface QueryEnv {
  now: Date;
  uid: number | null;
  teacherId: number | null;
}

export const CAIRO = TIMEZONE;

const TOKEN_SET: ReadonlySet<string> = new Set(DOMAIN_TOKENS);
const RANGE_SET: ReadonlySet<string> = new Set(RANGE_NAMES);

export const isToken = (v: unknown): v is DomainToken => typeof v === 'string' && TOKEN_SET.has(v);
export const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && v.startsWith('$');
export const isRangeName = (v: unknown): v is RangeName => typeof v === 'string' && RANGE_SET.has(v);

/** First day of the month of a YYYY-MM-DD date, shifted by `months`. */
export function monthStart(date: string, months = 0): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 10);
}

export function yearStart(date: string, years = 0): string {
  return `${Number(date.slice(0, 4)) + years}-01-01`;
}

/** Resolve a `$token` in Africa/Cairo (weeks start Saturday). Identity tokens may resolve to null. */
export function resolveToken(token: DomainToken, env: QueryEnv): string | number | null {
  const today = cairoToday(env.now);
  switch (token) {
    case '$today': return today;
    case '$yesterday': return addDays(today, -1);
    case '$week_start': return weekStart(today);
    case '$month_start': return monthStart(today);
    case '$last_month_start': return monthStart(today, -1);
    case '$year_start': return yearStart(today);
    case '$uid': return env.uid;
    case '$teacher_id': return env.teacherId;
  }
}

/** Expand a named range to a half-open date interval [start, end) in Cairo local dates. */
export function resolveRange(name: RangeName, env: QueryEnv): [start: string, end: string] {
  const today = cairoToday(env.now);
  const week = weekStart(today);
  switch (name) {
    case 'today': return [today, addDays(today, 1)];
    case 'yesterday': return [addDays(today, -1), today];
    case 'this_week': return [week, addDays(week, 7)];
    case 'last_week': return [addDays(week, -7), week];
    case 'this_month': return [monthStart(today), monthStart(today, 1)];
    case 'last_month': return [monthStart(today, -1), monthStart(today)];
    case 'this_year': return [yearStart(today), yearStart(today, 1)];
    case 'last_year': return [yearStart(today, -1), yearStart(today)];
  }
}
