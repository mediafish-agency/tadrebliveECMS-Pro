import type { HttpException } from '@nestjs/common';
import { apiError } from '../../core/http/errors.js';
import type { ModelBinding } from '../model-registry.js';
import { issue, validationError } from './validator.js';

interface PgErrorLike {
  code?: string;
  constraint?: string;
  detail?: string;
  column?: string;
}

/** The node-postgres error behind a (possibly Drizzle-wrapped) error. */
export function pgError(e: unknown): PgErrorLike | undefined {
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const c = cur as PgErrorLike & { cause?: unknown };
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) return c;
    cur = c.cause;
  }
  return undefined;
}

const camel = (s: string): string => s.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

/** Registry field named in a constraint violation (`Key (national_id)=(…)` or `<table>_<column>_…`). */
function fieldFromError(b: ModelBinding, err: PgErrorLike): string | undefined {
  const fromDetail = /Key \(([^)]+)\)/.exec(err.detail ?? '')?.[1];
  const candidates = [fromDetail, err.column].filter((x): x is string => !!x).map((c) => camel(c.split(',')[0]!.trim()));
  const byName = Object.keys(b.columns).find((k) => err.constraint?.includes(k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase())));
  return candidates.find((k) => k in b.meta.fields) ?? byName;
}

const IN_USE = { ar: 'لا يمكن حذف هذا السجل لارتباطه ببيانات أخرى — يمكنك أرشفته بدلًا من ذلك', en: 'Cannot delete: the record is in use. Archive it instead.' };

/**
 * Map database constraint errors of a write to API errors:
 * 23505 unique → 422 duplicate on the field; 23503 on insert/update → 422 invalid_reference;
 * 23503 / 23001 (ON DELETE RESTRICT) on delete → 409 in_use. Returns undefined for anything else (re-throw the original).
 */
export function mapWriteError(b: ModelBinding, e: unknown, op: 'write' | 'delete'): HttpException | undefined {
  const err = pgError(e);
  if (!err) return undefined;
  // 23503 foreign_key_violation; 23001 restrict_violation (ON DELETE RESTRICT: students with money / LMS rows)
  if ((err.code === '23503' || err.code === '23001') && op === 'delete') return apiError(409, 'in_use', IN_USE, { model: b.meta.name });
  if (err.code === '23503' || err.code === '23505') {
    const field = fieldFromError(b, err);
    const code = err.code === '23505' ? 'duplicate' : 'invalid_reference';
    if (field) return validationError([issue(field, code)]);
    return apiError(409, code, undefined, { constraint: err.constraint });
  }
  if (err.code === '23502') {
    const field = err.column ? camel(err.column) : undefined;
    if (field) return validationError([issue(field, 'required')]);
  }
  if (err.code === '23514') return apiError(422, 'check_violation', { ar: 'هذه القيمة غير مسموح بها', en: 'Value not allowed' }, { constraint: err.constraint });
  return undefined;
}
