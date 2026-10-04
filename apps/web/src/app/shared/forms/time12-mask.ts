import type { MaskitoOptions, MaskitoPreprocessor } from '@maskito/core';
import { toLatinDigits } from '@ecms/shared';
import { hourOf, parseTimeText, periodOf, type DayPeriod, type ParsedTime } from './time12';

/**
 * Typing in the 12-hour time field («hh:mm» + the ص/م toggle). Pure functions, wired into Maskito by `time12MaskOptions`.
 *
 * Key by key the field is a 12-hour clock (phone number pads have no colon, so «130» must give 1:30):
 *  - 3–9 is a whole hour: «4» → «04:». 0, 1 and 2 wait for the next key: «0»+«4» → «04:», «1»+«0|1|2» → «10:» «11:» «12:».
 *  - «:» (or «.») after one digit pads it: «1:» → «01:», «2:» → «02:».
 *  - Two digits that are only an hour on the 24h clock convert and set م: «16»…«19» → «04:»…«07:» م; «00» → «12:» ص.
 *  - «13»–«15» and «20»–«23» are either a 24h hour or h:m («130» = 1:30): the next key decides — «:» (or leaving the
 *    field) takes the 24h hour («13:» → 01: م), a digit takes the 12-hour reading («130» → 01:30, «200» → 02:00).
 *  - Minutes: «04:7» → «04:07» (no 70 minutes); a full field takes no more digits, so a minute digit never becomes an hour.
 * The whole field typed or pasted in one go (`fill`, paste, autofill) is read by `parseTimeText`: 13–23 and 00 are 24h
 * hours (convert and set the period), 01–12 keep the toggle, and a written period («4:30 pm», «٤ م») wins.
 */

/** The field's text while typing: up to 2 hour digits, then optionally «:» and up to 2 minute digits (the Maskito mask). */
export const TIME12_TEXT_RE = /^\d{0,2}(?::\d{0,2})?$/;
/** Two digits typed key by key that can be a 24h hour or h:m: the next key decides. */
const UNDECIDED_RE = /^(1[3-5]|2[0-3])$/;

/** Text the field may hold: the mask's shape, a 2-digit hour of 01–12 and a first minute digit of 0–5. */
export function isTime12Draft(text: string): boolean {
  const m = /^(\d{0,2})(?::(\d{0,2}))?$/.exec(text);
  if (!m) return false;
  const h = m[1]!;
  if (h.length === 2 && (Number(h) < 1 || Number(h) > 12)) return false;
  return !m[2] || m[2][0]! <= '5';
}

interface Typed {
  text: string;
  period: DayPeriod | null;
}

/** «04:» + a minute digit: 0–5 start the minutes, 6–9 are the whole first ten minutes («04:7» → «04:07»). */
const minute = (head: string, d: string): Typed => ({ text: d <= '5' ? `${head}${d}` : `${head}0${d}`, period: null });

/** One key (a digit or «:») at the end of the field's text → the new text (+ the period it decides), or null = rejected. */
export function typeKey(text: string, key: string): Typed | null {
  const keep = (t: string, period: DayPeriod | null = null): Typed => ({ text: t, period });
  if (key === ':') {
    if (/^\d$/.test(text)) return text === '0' ? null : keep(`0${text}:`);
    if (/^\d\d$/.test(text)) {
      const h = hourOf(text);
      return h ? keep(`${h.text}:`, h.period) : null;
    }
    return null; // a colon is already there, or no hour yet
  }
  if (!/^\d$/.test(key)) return null;
  if (text === '') return key >= '3' ? keep(`0${key}:`) : keep(key);
  if (/^\d$/.test(text)) {
    if (text === '0') return key === '0' ? keep('12:', 'am') : keep(`0${key}:`);
    if (text === '1') {
      if (key <= '2') return keep(`1${key}:`);
      if (key <= '5') return keep(`1${key}`); // 13–15 or 1:3–1:5 — the next key decides
      return keep(`0${Number(key) - 2}:`, 'pm'); // 16–19 only exist on the 24h clock
    }
    if (text === '2') {
      if (key <= '3') return keep(`2${key}`); // 20–23 or 2:0–2:3 — the next key decides
      return key <= '5' ? keep(`02:${key}`) : null; // 2:4x, 2:5x; 26–29 are no time
    }
    return minute(`0${text}:`, key); // a lone 3–9 left by a deletion is the hour
  }
  if (UNDECIDED_RE.test(text)) return keep(`0${text[0]}:${text[1]}${key}`); // a third digit: the 12-hour reading
  if (/^\d\d$/.test(text)) {
    const h = hourOf(text);
    return h ? { ...minute(`${h.text}:`, key), period: h.period } : null;
  }
  if (/^\d{0,2}:$/.test(text)) return text === ':' ? null : minute(text, key);
  if (/^\d{0,2}:\d$/.test(text)) return keep(`${text}${key}`);
  return null;
}

/** The result of an insertion: the new text and caret (text null = rejected), plus the period it sets. */
export interface TimeInsert {
  text: string | null;
  caret: number;
  period: DayPeriod | null;
}

/** Keys typed (or a short paste) at the end of `head`; keys that do not fit are skipped. */
function typeKeys(head: string, keys: string): Typed {
  let out: Typed = { text: head, period: null };
  for (const k of keys) {
    const next = typeKey(out.text, k);
    if (next) out = { text: next.text, period: next.period ?? out.period };
  }
  return out;
}

/**
 * Text typed or pasted into the field over `selection` → the new text and caret.
 *  - The whole field in one go (an empty field, or everything selected) with 2+ characters: `parseTimeText`.
 *  - At the end of the text: key by key (`typeKey`).
 *  - Inside the text (fixing a digit): one digit is inserted, or overwrites the next digit, when the result is still a
 *    12-hour draft («04:|30» + 4 → «04:40»; «|10:30» + 4 → «04:30»); a longer insertion replaces everything after it.
 *  - A period word on its own («p», «م», «صباحًا») only sets the period.
 */
export function insertTime12(value: string, selection: readonly [number, number], data: string): TimeInsert {
  const [from, to] = selection;
  const raw = toLatinDigits(data).replace(/[：٫]/g, ':');
  const reject = (period: DayPeriod | null = null): TimeInsert => ({ text: null, caret: from, period });
  const word = raw.replace(/[\d:.\s]/g, '');
  const wordPeriod = word ? periodOf(word) : null;
  if (word && !/\d/.test(raw)) return reject(wordPeriod);
  if (from === 0 && to === value.length && raw.trim().length > 1) {
    const parsed = parseTimeText(raw);
    if (parsed) return { text: parsed.text, caret: parsed.text.length, period: parsed.period };
  }
  if (word && !wordPeriod) return reject();
  const keys = raw.replace(/[^\d:.]/g, '').replace(/\./g, ':');
  if (to < value.length && keys.length === 1) {
    const fixed = fixDigit(value, from, to, keys);
    return fixed ? { ...fixed, period: wordPeriod } : reject(wordPeriod);
  }
  const typed = typeKeys(value.slice(0, from), keys);
  const period = typed.period ?? wordPeriod;
  return typed.text === value.slice(0, from) ? reject(period) : { text: typed.text, caret: typed.text.length, period };
}

/** One digit typed inside the text: inserted, or overwriting the next digit, or (first hour digit 2–9) padded. */
function fixDigit(value: string, from: number, to: number, key: string): { text: string; caret: number } | null {
  if (!/^\d$/.test(key)) return null;
  const inserted = `${value.slice(0, from)}${key}${value.slice(to)}`;
  if (isTime12Draft(inserted)) return { text: inserted, caret: from + 1 };
  const at = value[from] === ':' ? from + 1 : from;
  const overwritten = `${value.slice(0, at)}${key}${value.slice(Math.max(at + 1, to))}`;
  if (isTime12Draft(overwritten)) return { text: overwritten, caret: overwritten[at + 1] === ':' ? at + 2 : at + 1 };
  const colon = value.indexOf(':');
  if (at === 0 && colon > 0) {
    const padded = `0${key}${value.slice(colon)}`;
    if (isTime12Draft(padded)) return { text: padded, caret: 3 };
  }
  return null;
}

/**
 * Backspace / Delete over `selection` → the range to delete, or a collapsed caret when nothing may be deleted (the caret
 * steps over the colon instead). Backspace on the colon the field added after the hour takes the hour's last digit with
 * it («04:» → «0»); a deletion inside the text must leave a 12-hour draft («04:30» − «:» is refused).
 */
export function deleteTime12(value: string, selection: readonly [number, number], backward: boolean): [number, number] {
  let [from, to] = selection;
  if (from === to) {
    if (backward) from = Math.max(0, from - 1);
    else to = Math.min(value.length, to + 1);
    if (from === to) return [from, to];
  }
  if (backward && to === value.length && to - from === 1 && value[from] === ':' && from > 0) from -= 1;
  const rest = `${value.slice(0, from)}${value.slice(to)}`;
  if (to === value.length || isTime12Draft(rest)) return [from, to];
  return backward ? [from, from] : [to, to];
}

/** Text that reached the field without a keystroke Maskito saw (autofill, IME) → a draft (+ the period it decides). */
export function normalizeTime12(value: string): ParsedTime {
  if (isTime12Draft(value) || UNDECIDED_RE.test(value)) return { text: value, period: null };
  const parsed = parseTimeText(value);
  if (parsed) return parsed;
  const typed = typeKeys('', toLatinDigits(value).replace(/[^\d:.]/g, '').replace(/\./g, ':'));
  return { text: typed.text, period: typed.period };
}

/**
 * Maskito options of the 12h time input. `setPeriod` hears the period a 24h hour or a written period decides (the
 * component owns the ص/م toggle). Arabic-Indic digits are read as Latin digits.
 */
export function time12MaskOptions(setPeriod: (p: DayPeriod) => void): MaskitoOptions {
  const edit: MaskitoPreprocessor = ({ elementState, data }, action) => {
    const { value, selection } = elementState;
    if (action === 'validation') {
      const fixed = normalizeTime12(value);
      if (fixed.period) setPeriod(fixed.period);
      if (fixed.text === value) return { elementState };
      return { elementState: { value: fixed.text, selection: [fixed.text.length, fixed.text.length] } };
    }
    if (action === 'insert') {
      const r = insertTime12(value, selection, data);
      if (r.period) setPeriod(r.period);
      // rejected: no data → Maskito cancels the keystroke (typing a digit over the same digit still moves the caret)
      if (r.text === null || r.caret === 0) return { elementState, data: '' };
      // Maskito inserts `data` at the caret: the text before the new caret, in front of the text after it
      return { elementState: { value: r.text.slice(r.caret), selection: [0, 0] }, data: r.text.slice(0, r.caret) };
    }
    return { elementState: { value, selection: deleteTime12(value, selection, action === 'deleteBackward') } };
  };
  return { mask: TIME12_TEXT_RE, preprocessors: [edit], overwriteMode: 'shift' };
}
