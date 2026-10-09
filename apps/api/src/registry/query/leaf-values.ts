import { sql, type SQL } from 'drizzle-orm';
import { normalizeEgPhone, toLatinDigits, type FieldDef } from '@ecms/shared';
import { queryError } from './errors.js';
import { CAIRO, isToken, looksLikeToken, resolveToken, type QueryEnv } from './tokens.js';

/** A scalar filter value after token resolution and per-type coercion. */
export type Scalar = string | number | boolean;

/** Time zone literal for SQL (trusted constant, inlined so identical expressions stay identical). */
export const TZ_SQL = sql.raw(`'${CAIRO}'`);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export const isDateOnly = (v: unknown): v is string => typeof v === 'string' && DATE_RE.test(v) && isRealDate(v);

export function isRealDate(v: string): boolean {
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Resolve `$tokens` (scalars or inside arrays). Unknown `$xyz` strings are rejected. */
export function resolveTokens(raw: unknown, env: QueryEnv): unknown {
  if (Array.isArray(raw)) return raw.map((v) => resolveTokens(v, env));
  if (isToken(raw)) return resolveToken(raw, env);
  if (looksLikeToken(raw) && /^\$[a-z_]+$/.test(raw)) throw queryError('token_unknown', { token: raw });
  return raw;
}

function bad(field: string, value: unknown): never {
  throw queryError('value_invalid', { field, value: typeof value === 'object' ? JSON.stringify(value)?.slice(0, 80) : value });
}

function toNumber(field: string, raw: unknown, integer: boolean): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(toLatinDigits(raw.trim())) : NaN;
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) bad(field, raw);
  return n;
}

/** Coerce one filter value for a field type; throws 400 value_invalid. */
export function coerceScalar(field: string, f: FieldDef, raw: unknown): Scalar {
  switch (f.type) {
    case 'int':
      return toNumber(field, raw, true);
    case 'many2one': {
      const v = raw && typeof raw === 'object' && 'id' in raw ? (raw as { id: unknown }).id : raw;
      return toNumber(field, v, true);
    }
    case 'money':
    case 'decimal':
      return toNumber(field, raw, false);
    case 'bool':
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true' || raw === 1) return true;
      if (raw === 'false' || raw === 0) return false;
      return bad(field, raw);
    case 'date':
      if (isDateOnly(raw)) return raw;
      return bad(field, raw);
    case 'datetime':
      if (isDateOnly(raw)) return raw;
      if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw) && !Number.isNaN(Date.parse(raw))) return raw;
      return bad(field, raw);
    case 'time':
      if (typeof raw === 'string' && TIME_RE.test(raw)) return raw;
      return bad(field, raw);
    case 'selection': {
      if (typeof raw !== 'string') return bad(field, raw);
      // an open selection (FieldDef.openOptions) labels its known values only: any other stored value is valid too
      if (f.options && !f.openOptions && !f.options.some((o) => o.value === raw)) return bad(field, raw);
      return raw;
    }
    case 'phone': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return bad(field, raw);
      const s = toLatinDigits(String(raw)).trim();
      return normalizeEgPhone(s) ?? s;
    }
    case 'nid':
      if (typeof raw !== 'string' && typeof raw !== 'number') return bad(field, raw);
      return toLatinDigits(String(raw)).replace(/[\s-]/g, '');
    case 'json':
      return bad(field, raw);
    default:
      if (typeof raw === 'string') return raw;
      if (typeof raw === 'number') return String(raw);
      return bad(field, raw);
  }
}

/**
 * Bound parameter with the cast the column type needs. Date-only values on datetime fields mean
 * midnight in Africa/Cairo (`plusDays` shifts the day first, for inclusive upper bounds).
 */
export function bindValue(f: FieldDef, v: Scalar, plusDays = 0): SQL {
  switch (f.type) {
    case 'date':
      return plusDays ? sql`(${v}::date + ${plusDays}::int)` : sql`${v}::date`;
    case 'datetime':
      if (isDateOnly(v)) {
        const day = plusDays ? sql`(${v}::date + ${plusDays}::int)` : sql`${v}::date`;
        return sql`(${day}::timestamp at time zone ${TZ_SQL})`;
      }
      return sql`${v}::timestamptz`;
    case 'time':
      return sql`${v}::time`;
    default:
      return sql`${v}`;
  }
}
