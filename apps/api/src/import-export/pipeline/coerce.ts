import type { FieldDef, ImportOptions, L, SelectionOption } from '@ecms/shared';
import {
  cleanName, normalizeArabic, normalizeEgMobile, normalizeEgPhone, normalizeHeader, parseMoney, parseNationalId, toLatinDigits,
} from '@ecms/shared';
import { isBlankCell } from '../parse/cell.js';
import { rowMsg } from '../import-messages.js';

export type DateOrder = ImportOptions['dateOrder'];
export type Coerced = { ok: true; value: unknown } | { ok: false; code: string; message: L };

const ok = (value: unknown): Coerced => ({ ok: true, value });
const fail = (code: string, message: L): Coerced => ({ ok: false, code, message });

/** Excel's day 0 (the 1900 leap-year bug makes 1899-12-30 the effective epoch). */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? isoDate(y, m, d) : null;
}

function fromExcelSerial(n: number): string | null {
  if (!(n >= 1 && n < 2_958_466)) return null;
  const t = new Date(EXCEL_EPOCH_MS + Math.floor(n) * DAY_MS);
  return isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function expandYear(y: number): number {
  if (y >= 100) return y;
  const pivot = (new Date().getUTCFullYear() % 100) + 1;
  return y <= pivot ? 2000 + y : 1900 + y;
}

/**
 * Parse an import date → 'YYYY-MM-DD'. Accepts Date objects (exceljs dates are UTC midnight, so
 * UTC parts are used), Excel serial numbers, yyyy-mm-dd, and dd/mm/yyyy (or mm/dd per `order`).
 */
export function parseImportDate(raw: unknown, order: DateOrder = 'dmy'): string | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : isoDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  }
  if (typeof raw === 'number') return fromExcelSerial(raw);
  if (typeof raw !== 'string') return null;
  const s = toLatinDigits(raw).trim().replace(/[T\s].*$/, '');
  if (/^\d{5}(\.\d+)?$/.test(s)) return fromExcelSerial(Number(s));
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = expandYear(Number(m[3]));
    return order === 'mdy' ? validYmd(y, a, b) : validYmd(y, b, a);
  }
  return null;
}

/** Parse a time → 'HH:mm'. Accepts '4:30 م', '16:30', Excel day fractions and Date objects. */
export function parseImportTime(raw: unknown): string | null {
  if (raw instanceof Date) return `${pad2(raw.getUTCHours())}:${pad2(raw.getUTCMinutes())}`;
  if (typeof raw === 'number') {
    if (raw < 0 || raw >= 1) return null;
    const mins = Math.round(raw * 1440);
    return `${pad2(Math.floor(mins / 60) % 24)}:${pad2(mins % 60)}`;
  }
  if (typeof raw !== 'string') return null;
  const s = toLatinDigits(raw).trim().toLowerCase();
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(ص|م|am|pm|a\.m\.|p\.m\.)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const suffix = m[3];
  if (suffix) {
    if (h < 1 || h > 12) return null;
    const pm = suffix === 'م' || suffix.startsWith('p');
    h = (h % 12) + (pm ? 12 : 0);
  }
  return h < 24 && min < 60 ? `${pad2(h)}:${pad2(min)}` : null;
}

const TRUE_WORDS = ['نعم', 'اه', 'ايوه', 'ايوا', 'صح', 'صحيح', 'yes', 'y', 'true', '1', '✓', '✔', 'x', 'on'];
const FALSE_WORDS = ['لا', 'لأ', 'لاء', 'خطا', 'غلط', 'no', 'n', 'false', '0', '✗', '✘', 'off'];
const TRUE_SET = new Set(TRUE_WORDS.map(normalizeArabic));
const FALSE_SET = new Set(FALSE_WORDS.map(normalizeArabic));

export function parseImportBool(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1 ? true : raw === 0 ? false : null;
  const s = normalizeArabic(String(raw)).trim();
  if (TRUE_SET.has(s)) return true;
  if (FALSE_SET.has(s)) return false;
  return null;
}

/** Selection matcher: value, Arabic label, English label or alias, compared Arabic-normalized. */
export function selectionMatcher(options: SelectionOption[]): (raw: unknown) => string | null {
  const map = new Map<string, string>();
  const add = (k: string, v: string) => {
    const nk = normalizeHeader(k);
    if (nk && !map.has(nk)) map.set(nk, v);
  };
  for (const o of options) add(o.value, o.value);
  for (const o of options) add(o.label.ar, o.value);
  for (const o of options) add(o.label.en, o.value);
  for (const o of options) for (const a of o.aliases ?? []) add(a, o.value);
  return (raw) => map.get(normalizeHeader(String(raw))) ?? null;
}

const matcherCache = new WeakMap<SelectionOption[], (raw: unknown) => string | null>();
function matchSelection(options: SelectionOption[], raw: unknown): string | null {
  let m = matcherCache.get(options);
  if (!m) matcherCache.set(options, (m = selectionMatcher(options)));
  return m(raw);
}

export function splitTags(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[,،;؛\n]+/);
  return [...new Set(parts.map((p) => cleanName(p)).filter(Boolean))];
}

/** Numeric national IDs come out of Excel as numbers (or "2.98e13" strings) — keep all 14 digits. */
function nidText(raw: unknown): string {
  if (typeof raw === 'number') return raw.toFixed(0);
  const s = toLatinDigits(String(raw)).trim();
  return /^\d(\.\d+)?e\+?13$/i.test(s) ? Number(s).toFixed(0) : s;
}

function asText(raw: unknown): string {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'number') return Number.isInteger(raw) ? raw.toFixed(0) : String(raw);
  return String(raw);
}

function checkRange(f: FieldDef, n: number): Coerced {
  if (f.min != null && n < f.min) return fail('below_min', rowMsg.belowMin(f.min));
  if (f.max != null && n > f.max) return fail('above_max', rowMsg.aboveMax(f.max));
  return ok(n);
}

/**
 * Coerce one non-relational cell for `f`. Blank cells return `{ok:true, value: undefined}`
 * (= "not provided": the DB default applies on create, the stored value is kept on update).
 * many2one cells are returned as trimmed text for the batched relation resolver.
 */
export function coerceCell(f: FieldDef, raw: unknown, dateOrder: DateOrder = 'dmy'): Coerced {
  if (isBlankCell(raw)) return ok(undefined);
  switch (f.type) {
    case 'char': {
      const s = cleanName(asText(raw));
      return f.maxLen && s.length > f.maxLen ? fail('too_long', rowMsg.tooLong(f.maxLen)) : ok(s);
    }
    case 'text': {
      const s = asText(raw).trim();
      return f.maxLen && s.length > f.maxLen ? fail('too_long', rowMsg.tooLong(f.maxLen)) : ok(s);
    }
    case 'email': {
      const s = asText(raw).trim().toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? ok(s) : fail('invalid_email', rowMsg.invalidEmail());
    }
    case 'int': {
      const n = parseMoney(raw);
      if (n == null) return fail('invalid_int', rowMsg.invalidInt());
      return Number.isInteger(n) ? checkRange(f, n) : fail('invalid_int', rowMsg.invalidInt());
    }
    case 'money':
    case 'decimal': {
      const n = parseMoney(raw);
      if (n == null) return f.type === 'money' ? fail('invalid_money', rowMsg.invalidMoney()) : fail('invalid_number', rowMsg.invalidNumber());
      return checkRange(f, n);
    }
    case 'bool': {
      const b = parseImportBool(raw);
      return b == null ? fail('invalid_bool', rowMsg.invalidBool()) : ok(b);
    }
    case 'date': {
      const d = parseImportDate(raw, dateOrder);
      return d ? ok(d) : fail('invalid_date', rowMsg.invalidDate());
    }
    case 'datetime': {
      if (raw instanceof Date) return ok(raw.toISOString());
      const [datePart, timePart] = toLatinDigits(String(raw)).trim().split(/[T\s]+/, 2);
      const d = parseImportDate(datePart, dateOrder);
      const t = timePart ? parseImportTime(timePart) : '00:00';
      // interpreted in the session time zone (Africa/Cairo)
      return d && t ? ok(`${d} ${t}`) : fail('invalid_date', rowMsg.invalidDate());
    }
    case 'time': {
      const t = parseImportTime(raw);
      return t ? ok(t) : fail('invalid_time', rowMsg.invalidTime());
    }
    case 'phone': {
      const p = f.validator === 'egMobile' ? normalizeEgMobile(raw) : normalizeEgPhone(raw);
      if (p) return ok(p);
      return f.validator === 'egMobile' ? fail('invalid_mobile', rowMsg.invalidMobile()) : fail('invalid_phone', rowMsg.invalidPhone());
    }
    case 'nid': {
      const info = parseNationalId(nidText(raw));
      return info ? ok(info.nid) : fail('invalid_nid', rowMsg.invalidNid());
    }
    case 'selection': {
      const v = matchSelection(f.options ?? [], raw);
      return v ? ok(v) : fail('invalid_option', rowMsg.invalidOption(asText(raw), (f.options ?? []).map((o) => o.label)));
    }
    case 'tags':
      return ok(splitTags(raw));
    case 'many2one':
      return ok(cleanName(asText(raw)));
    case 'json':
      if (typeof raw !== 'string') return ok(raw);
      try {
        return ok(JSON.parse(raw));
      } catch {
        return fail('invalid_json', rowMsg.invalidJson());
      }
  }
}
