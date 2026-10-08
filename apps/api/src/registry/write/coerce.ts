import {
  checkBilingual, checkPlanFeatures, cleanName, normalizeEgMobile, normalizeEgPhone, parseMoney, parseNationalId, toLatinDigits,
  type FieldDef, type JsonWidgetResult,
} from '@ecms/shared';

/** Stable validation codes (the web maps them onto form controls; messages live in messages.ts). */
export type WriteIssueCode =
  | 'required' | 'invalid_type' | 'too_long' | 'too_small' | 'too_big' | 'not_integer' | 'invalid_number'
  | 'invalid_mobile' | 'invalid_phone' | 'invalid_nid' | 'invalid_email' | 'invalid_option'
  | 'invalid_date' | 'invalid_time' | 'invalid_schedule' | 'invalid_reference' | 'duplicate';

export type Coerced = { ok: true; value: unknown } | { ok: false; code: WriteIssueCode };

const ok = (value: unknown): Coerced => ({ ok: true, value });
const fail = (code: WriteIssueCode): Coerced => ({ ok: false, code });

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
/** RFC 5321 path limit; checked before any pattern runs, so input size never reaches the regex engine. */
export const EMAIL_MAX_LEN = 254;
/**
 * local@label.label…tld. Domain labels exclude '.', so there is exactly one way to split the domain and the
 * match runs in linear time (the old `[^\s@]+\.[^\s@]{2,}` backtracked quadratically on long dot runs).
 */
export const EMAIL_RE = /^[^\s@]+@(?:[^\s@.]+\.)+[^\s@.]{2,}$/;
const TRUE_WORDS = new Set(['true', '1', 'yes', 'y', 'نعم', 'اه', 'أه', 'ايوه', '✓']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'n', 'لا', 'لأ']);

/** Linear-time email check (length first, then a backtracking-safe pattern). Expects a trimmed string. */
export function isValidEmail(s: string): boolean {
  return s.length <= EMAIL_MAX_LEN && EMAIL_RE.test(s);
}

/** Blank = absent, null, whitespace-only string. */
export function isBlank(raw: unknown): boolean {
  return raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
}

const isNameField = (key: string): boolean => /name/i.test(key);

function numberFrom(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const n = Number(toLatinDigits(raw.trim()).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function bounded(f: FieldDef, n: number): Coerced {
  if (f.min !== undefined && n < f.min) return fail('too_small');
  if (f.max !== undefined && n > f.max) return fail('too_big');
  return ok(n);
}

function validDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function scheduleOk(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  return v.every((s) => {
    if (!s || typeof s !== 'object') return false;
    const slot = s as { day?: unknown; start?: unknown; end?: unknown };
    return Number.isInteger(slot.day) && (slot.day as number) >= 0 && (slot.day as number) <= 6
      && typeof slot.start === 'string' && TIME_RE.test(slot.start)
      && typeof slot.end === 'string' && TIME_RE.test(slot.end) && slot.end > slot.start;
  });
}

/**
 * Coerce a non-blank client value for a field (Egyptian-aware): phones → E.164, national IDs validated,
 * Arabic digits accepted for numbers, names cleaned. Blank handling is done by the caller.
 */
export function coerceWriteValue(key: string, f: FieldDef, raw: unknown): Coerced {
  switch (f.type) {
    case 'char':
    case 'text': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return fail('invalid_type');
      let s = String(raw).trim();
      if (f.type === 'char' && isNameField(key)) s = cleanName(s);
      if (f.maxLen !== undefined && s.length > f.maxLen) return fail('too_long');
      return ok(s);
    }
    case 'email': {
      if (typeof raw !== 'string') return fail('invalid_type');
      const s = raw.trim().toLowerCase();
      if (s.length > EMAIL_MAX_LEN) return fail('too_long');
      return isValidEmail(s) ? ok(s) : fail('invalid_email');
    }
    case 'phone': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return fail('invalid_type');
      if (f.validator === 'egMobile') return okOr(normalizeEgMobile(raw), 'invalid_mobile');
      return okOr(normalizeEgPhone(raw), 'invalid_phone');
    }
    case 'nid': {
      const info = parseNationalId(raw);
      return info ? ok(info.nid) : fail('invalid_nid');
    }
    case 'int': {
      const n = numberFrom(raw);
      if (n === null) return fail('invalid_number');
      return Number.isInteger(n) ? bounded(f, n) : fail('not_integer');
    }
    case 'money': {
      const n = parseMoney(raw);
      return n === null ? fail('invalid_number') : bounded(f, n);
    }
    case 'decimal': {
      const n = numberFrom(raw);
      return n === null ? fail('invalid_number') : bounded(f, n);
    }
    case 'bool': {
      if (typeof raw === 'boolean') return ok(raw);
      const s = String(raw).trim().toLowerCase();
      if (TRUE_WORDS.has(s)) return ok(true);
      if (FALSE_WORDS.has(s)) return ok(false);
      return fail('invalid_type');
    }
    case 'date': {
      const s = typeof raw === 'string' ? toLatinDigits(raw.trim()).slice(0, 10) : '';
      return validDate(s) ? ok(s) : fail('invalid_date');
    }
    case 'datetime': {
      const d = raw instanceof Date ? raw : typeof raw === 'string' ? new Date(raw) : null;
      return d && !Number.isNaN(d.getTime()) ? ok(d) : fail('invalid_date');
    }
    case 'time': {
      const s = typeof raw === 'string' ? toLatinDigits(raw.trim()) : '';
      return TIME_RE.test(s) ? ok(s) : fail('invalid_time');
    }
    case 'selection': {
      const s = typeof raw === 'string' ? raw.trim() : '';
      return f.options?.some((o) => o.value === s) ? ok(s) : fail('invalid_option');
    }
    case 'many2one': {
      const v = raw && typeof raw === 'object' && 'id' in raw ? (raw as { id: unknown }).id : raw;
      const n = numberFrom(v);
      return n !== null && Number.isInteger(n) && n > 0 ? ok(n) : fail('invalid_type');
    }
    case 'tags': {
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,،]/) : null;
      if (!list || list.some((x) => typeof x !== 'string' && typeof x !== 'number')) return fail('invalid_type');
      return ok([...new Set(list.map((x) => String(x).trim()).filter(Boolean))]);
    }
    case 'json': {
      if (f.widget === 'schedule' && !scheduleOk(raw)) return fail('invalid_schedule');
      // the public sites render these straight from the platform DB (pricing cards, JSON-LD, blog titles)
      if (f.widget === 'bilingual') return widgetResult(checkBilingual(raw, { required: f.required, maxLen: f.maxLen }));
      if (f.widget === 'plan-features') return widgetResult(checkPlanFeatures(raw));
      return ok(raw);
    }
  }
}

function widgetResult<T>(r: JsonWidgetResult<T>): Coerced {
  return r.ok ? ok(r.value) : fail(r.code);
}

function okOr(v: string | null, code: WriteIssueCode): Coerced {
  return v === null ? fail(code) : ok(v);
}
