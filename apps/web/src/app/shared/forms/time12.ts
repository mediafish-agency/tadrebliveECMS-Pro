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

/** Arabic short vowels (tanween…) and the tatweel: «صباحًا» / «مساءً» are read as «صباحا» / «مساء». */
const HARAKAT = /[\u0640\u064B-\u065F\u0670]/g;
const AM_WORD = /^(a|am|ص|صباح|صباحا)$/;
const PM_WORD = /^(p|pm|م|مسا|مساء|مساءا)$/;

/** A period marker on its own, any case: a / am / a.m. / ص / صباح / صباحًا → am · p / pm / p.m. / م / مساء / مساءً → pm · else null. */
export function periodOf(word: string): DayPeriod | null {
  const w = word.toLowerCase().replace(HARAKAT, '').replace(/[.\s]/g, '');
  if (!w) return null;
  if (AM_WORD.test(w)) return 'am';
  if (PM_WORD.test(w)) return 'pm';
  return null;
}

/** Invisible direction marks that come along when a shown time («٤:٣٠ م») is copied and pasted back. */
const BIDI_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** The separators a time may carry between hour and minutes (all optional): «:», «.», the Arabic decimal «٫», spaces. */
const SEP = /[:.\u066B\s]+/;

/**
 * THE time parser: what the user typed, pasted or filled into a time field → 'HH:mm' (24h), or null when it is not a time
 * (empty text included; the field treats an empty text as no value). `period` is the ص/م toggle's current state. Rules
 * (docs/DESIGN.md, «Time parsing», one test per rule in time12.spec.ts):
 *  1. Arabic-Indic (٠–٩) and Persian (۰–۹) digits read as 0–9; invisible direction marks are dropped.
 *  2. Separators «:» «.» «٫» « » are optional («4:30» = «4.30» = «4 30» = «430»); one at the very start or end is ignored.
 *  3. A marker before or after the digits, any case — ص / صباحا / am / a (a.m.) or م / مساء / pm / p (p.m.) — wins over
 *     the toggle. Two markers, or any other letters → not a time.
 *  4. Without a separator: 1–2 digits are the hour (h:00), 3 digits are h:mm («130» = 1:30, «945» = 9:45), 4 digits are
 *     hh:mm («1430» = 14:30, «0930» = 09:30); 5 or more → not a time. With one: 1–2 hour digits, exactly 2 minute digits
 *     («4:3» → not a time); seconds after them are dropped («16:00:00» = 16:00).
 *  5. Hour 13–23 or 0/00 is the 24-hour clock and sets the period itself («16» = 16:00, «00:30» = 00:30). A marker
 *     that contradicts it («16:00 ص», «00:30 م») → not a time.
 *  6. Hour 1–12 without a marker is the 12-hour clock in the toggle's period («09:30» → 09:30 ص / 21:30 م; «12:15» →
 *     00:15 ص / 12:15 م).
 *  7. Minutes 00–59; hour 24 and above, minutes 60 and above → not a time («24:00», «12:60»).
 */
export function parseTime12(raw: string, period: DayPeriod): string | null {
  const s = toLatinDigits(String(raw ?? '')).replace(BIDI_MARKS, '').trim();
  // [marker] digits-and-separators [marker]: the middle starts and ends with a digit
  const m = /^(\D*?)(\d(?:[\d:.\s]*\d)?)(\D*)$/.exec(s);
  if (!m) return null;
  const strip = (x: string): string => x.replace(new RegExp(SEP.source, 'g'), '');
  const before = strip(m[1]!);
  const after = strip(m[3]!);
  if (before && after) return null;
  const word = before || after;
  const marker = word ? periodOf(word) : null;
  if (word && !marker) return null;

  const parts = m[2]!.split(SEP);
  let hh: string;
  let mm: string;
  if (parts.length === 1) {
    const d = parts[0]!;
    if (d.length <= 2) [hh, mm] = [d, '00'];
    else if (d.length === 3) [hh, mm] = [d.slice(0, 1), d.slice(1)];
    else if (d.length === 4) [hh, mm] = [d.slice(0, 2), d.slice(2)];
    else return null;
  } else if (parts[0]!.length <= 2 && parts[1]!.length === 2 && (parts.length === 2 || (parts.length === 3 && /^[0-5]\d$/.test(parts[2]!)))) {
    [hh, mm] = parts as [string, string]; // «16:00:00» (the API's and the exports' seconds) is 16:00
  } else {
    return null;
  }
  const h = Number(hh);
  const min = Number(mm);
  if (min > 59 || h > 23) return null;

  if (h === 0 || h > 12) {
    // the 24-hour clock: the hour says the period; a marker may only agree with it
    if (marker && marker !== (h === 0 ? 'am' : 'pm')) return null;
    return `${pad(h)}:${pad(min)}`;
  }
  const p = marker ?? period;
  return `${pad((h % 12) + (p === 'pm' ? 12 : 0))}:${pad(min)}`;
}

/** A time field after a commit: what it shows (canonical «hh:mm», or the text kept as typed), its period, and its value. */
export interface TimeCommit {
  text: string;
  period: DayPeriod;
  /** 'HH:mm'; null for an empty field; the typed text (Latin digits) when it is not a time, so the `time` validator flags it */
  value: string | null;
}

/**
 * The time input's commit (blur, Enter, the ص/م toggle, a/p keys): `parseTime12(text, period)`, then
 *   a time → «hh:mm» (01–12, Latin digits) + its period · empty → '' + `period`, value null ·
 *   not a time → the text exactly as typed + `period`, value = that text (never a guessed time).
 */
export function commitTime12(text: string, period: DayPeriod): TimeCommit {
  if (!text.trim()) return { text: '', period, value: null };
  const v = parseTime12(text, period);
  if (v === null) return { text, period, value: toLatinDigits(text).trim() };
  const t = to12(v)!;
  return { text: t.text, period: t.period, value: v };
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
