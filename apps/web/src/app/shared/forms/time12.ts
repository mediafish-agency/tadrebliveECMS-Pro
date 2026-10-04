import { toArabicDigits, toLatinDigits, type Lang } from '@ecms/shared';

/**
 * 12-hour clock with ص/م (AM/PM) for every time the app shows or takes, while values stay 'HH:mm' (24h) in forms and
 * the API. Pure functions: the time input (`shared/ui/time-input.ts`) and the `appDate: 'time'` pipe build on them.
 */

/** ص (AM) or م (PM) */
export type DayPeriod = 'am' | 'pm';

/** A stored time of day: 'HH:mm' (24h); the API's 'HH:mm:ss' is accepted. */
export const TIME24_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

/** What the time input shows: 'hh:mm' with 01–12 hours, plus the period toggle. */
export interface Time12 {
  text: string;
  period: DayPeriod;
}

/** Typed or pasted text read as a time: 'hh:mm' (01–12) plus the period when the text decides it (null = the field's). */
export interface ParsedTime {
  text: string;
  period: DayPeriod | null;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The period toggle's labels: ص / م in Arabic, AM / PM in English (spoken: صباحًا / مساءً). */
export const PERIOD_LABELS: Record<Lang, Record<DayPeriod, { short: string; long: string }>> = {
  ar: { am: { short: 'ص', long: 'صباحًا' }, pm: { short: 'م', long: 'مساءً' } },
  en: { am: { short: 'AM', long: 'AM' }, pm: { short: 'PM', long: 'PM' } },
};

/** 'HH:mm[:ss]' (Arabic-Indic digits accepted) → minutes since midnight, or null. */
export function minutesOf(v: string | null | undefined): number | null {
  const m = TIME24_RE.exec(toLatinDigits(String(v ?? '')).trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutes since midnight → 'HH:mm', wrapping around midnight (−5 → '23:55', 1440 → '00:00'). */
export function fromMinutes(total: number): string {
  const m = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** '16:00' → 04:00 م · '00:30' → 12:30 ص · '12:00' → 12:00 م · not a time → null. */
export function to12(v: string | null | undefined): Time12 | null {
  const min = minutesOf(v);
  if (min === null) return null;
  const h = Math.floor(min / 60);
  return { text: `${pad(h % 12 || 12)}:${pad(min % 60)}`, period: h < 12 ? 'am' : 'pm' };
}

/** ('04:00', م) → '16:00' · ('12:00', ص) → '00:00' · ('12:30', م) → '12:30'. Null unless hours are 1–12 and minutes 00–59. */
export function from12(text: string, period: DayPeriod): string | null {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(toLatinDigits(text).trim());
  if (!m) return null;
  const h = Number(m[1]);
  if (h < 1 || h > 12) return null;
  return `${pad((h % 12) + (period === 'pm' ? 12 : 0))}:${m[2]}`;
}

const AM_WORD = /^(a|am|ص|صباح\S*|الصبح|صبح\S*)$/;
const PM_WORD = /^(p|pm|م|مسا\S*|بالليل|ليل\S*|ال?[ظض]هر\S*|[ظض]هر\S*|ال?عصر\S*)$/;

/** A period word on its own: 'p', 'PM', 'p.m.', 'م', 'مساءً', 'ص', 'صباحًا'… → am/pm, anything else → null. */
export function periodOf(word: string): DayPeriod | null {
  const w = word.trim().toLowerCase().replace(/[.\s]/g, '');
  if (!w) return null;
  if (AM_WORD.test(w)) return 'am';
  if (PM_WORD.test(w)) return 'pm';
  return null;
}

/**
 * Free text typed or pasted into a time field → 12h 'hh:mm' plus the period when the text decides it:
 *   '16:00' → 04:00 م (24h clock) · '4:00 pm' / '4 م' / '٤:٣٠ ص' → the period written · '00:15' → 12:15 ص
 *   '9:15' / '12:00' → period left to the field (null) · '1630' → 04:30 م · one minute digit is the tens ('4:3' → 04:30).
 * Not a time ('25:00', '4:60', '13:00 ص', 'abc') → null.
 */
export function parseTimeText(raw: string): ParsedTime | null {
  const s = toLatinDigits(raw).trim().toLowerCase();
  const m = /^(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?\s*(\D*)$/.exec(s) ?? /^(\d{1,2})(\d{2})\s*(\D*)$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mm = m[2] === undefined || m[2] === '' ? 0 : m[2].length === 1 ? Number(m[2]) * 10 : Number(m[2]);
  const word = (m[3] ?? '').trim();
  let period: DayPeriod | null = null;
  if (word) {
    period = periodOf(word);
    if (!period) return null;
  }
  if (mm > 59 || h > 23) return null;
  if (h > 12) {
    if (period === 'am') return null;
    h -= 12;
    period = 'pm';
  } else if (h === 0) {
    if (period === 'pm') return null;
    h = 12;
    period = 'am';
  }
  return { text: `${pad(h)}:${pad(mm)}`, period };
}

/**
 * A typed hour (1–2 digits) → the 12h hour text plus the period when the hour decides it: '4' → 04 · '12' → 12 (period
 * left to the toggle) · '00' → 12 ص · '13'…'23' → 01…11 م (24h). Not an hour ('0', '24', 'x') → null.
 */
export function hourOf(h: string): ParsedTime | null {
  if (!/^\d{1,2}$/.test(h)) return null;
  const n = Number(h);
  if (h.length === 2 && n === 0) return { text: '12', period: 'am' };
  if (n >= 1 && n <= 12) return { text: pad(n), period: null };
  if (h.length === 2 && n >= 13 && n <= 23) return { text: pad(n - 12), period: 'pm' };
  return null;
}

/**
 * Leaving a half-typed field (blur, ↑/↓): '4' / '04' / '04:' → 04:00 · '04:3' → 04:30 · '4:30' → 04:30. An hour that only
 * exists on the 24h clock is read as one: '13' → 01:00 م · '00' → 12:00 ص. The period is null when the toggle keeps
 * deciding; unreadable text ('0', '0:30', 'ab') comes back as is, so the validator flags it.
 */
export function settleTime12(text: string): ParsedTime {
  const s = toLatinDigits(text).trim();
  const m = /^(\d{1,2})(?::(\d{0,2}))?$/.exec(s);
  const h = m ? hourOf(m[1]!) : null;
  if (!m || !h) return { text, period: null };
  const mm = m[2] ?? '';
  const minutes = mm.length === 2 ? mm : mm.length === 1 ? `${mm}0` : '00';
  if (Number(minutes) > 59) return { text, period: null };
  return { text: `${h.text}:${minutes}`, period: h.period };
}

/**
 * ↑/↓ in the time input: `delta` steps of `step` minutes, snapping to the step first (16:07 ↑ 5 → 16:10, ↓ → 16:05) and
 * wrapping around midnight (23:55 ↑ → 00:00).
 */
export function stepTime(v: string, delta: number, step = 5): string {
  const s = Math.max(1, Math.round(step));
  const min = minutesOf(v) ?? 0;
  if (!delta) return fromMinutes(min);
  const dir = Math.sign(delta);
  // the first step lands on the next multiple of the step in that direction, every further one adds a whole step
  const first = dir > 0 ? Math.floor(min / s) * s + s : Math.ceil(min / s) * s - s;
  return fromMinutes(first + dir * s * (Math.abs(delta) - 1));
}

export interface Time12Format {
  lang: Lang;
  /** Arabic-Indic digits (٤:٣٠ م) — the user's numerals setting in the Arabic UI */
  arabicDigits?: boolean;
}

/** Display: '16:00' → «4:00 م» (Arabic) / «4:00 PM» (English); '09:05' → «9:05 ص». Not a time → ''. */
export function formatTime12(v: string | null | undefined, fmt: Time12Format): string {
  const min = minutesOf(v);
  if (min === null) return '';
  const h = Math.floor(min / 60);
  const text = `${h % 12 || 12}:${pad(min % 60)} ${PERIOD_LABELS[fmt.lang][h < 12 ? 'am' : 'pm'].short}`;
  return fmt.lang === 'ar' && fmt.arabicDigits ? toArabicDigits(text) : text;
}

const CAIRO_HHMM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** A timestamp's wall-clock time in Cairo as 'HH:mm' (for formatTime12). */
export function cairoHhmm(d: Date): string {
  const p = Object.fromEntries(CAIRO_HHMM.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p['hour']}:${p['minute']}`;
}
