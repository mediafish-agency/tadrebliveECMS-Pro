/**
 * Turn anything thrown into the ApiError body {statusCode, code, message?, issues?, details?}.
 * Pure (no Nest context) so it is unit-testable; the global filter only adds logging + the response.
 */
import { HttpException } from '@nestjs/common';
import type { ApiError, L } from '@ecms/shared';
import { ZodError } from 'zod';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'bad_request', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed',
  409: 'conflict', 413: 'payload_too_large', 415: 'unsupported_media_type', 422: 'validation', 423: 'locked',
  429: 'too_many_requests', 500: 'internal', 503: 'unavailable',
};

const MSG = {
  conflict: { ar: 'هذه القيمة مسجلة من قبل', en: 'This value already exists' },
  inUse: { ar: 'لا يمكن الحذف لوجود بيانات مرتبطة به', en: 'It is used by other records' },
  invalid: { ar: 'توجد قيمة غير صحيحة', en: 'Invalid value' },
  required: { ar: 'يوجد حقل مطلوب فارغ', en: 'A required field is empty' },
  timeout: { ar: 'استغرقت العملية وقتًا طويلًا. حاول مرة أخرى.', en: 'The operation took too long, try again' },
  retry: { ar: 'حدث تعارض مع عملية أخرى. حاول مرة أخرى.', en: 'Conflicting operation, please retry' },
  internal: { ar: 'حدث خطأ. حاول مرة أخرى.', en: 'Something went wrong, try again' },
  tooMany: { ar: 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.', en: 'Too many attempts, wait a minute' },
} satisfies Record<string, L>;

export interface MappedError {
  body: ApiError;
  /** true when the error is unexpected and must be logged with its stack */
  unexpected: boolean;
  /**
   * true for a 5xx that is an expected STATE of the service, not a fault (EXPECTED_UNAVAILABLE): logged as a warning
   * without a stack, and its request log line too
   */
  expected?: boolean;
}

/**
 * 503s the API answers on purpose (Phase 4 final follow-up): verification codes switched off or Odoo down
 * (`portal_otp_unavailable` — «اطلب رابط الدخول من المركز»), a code budget spent for the day (`otp_budget_exhausted`, the
 * center's, the platform's or an address's share; its ops alert is the signal); Phase 5 (Q5-L1): Meta unreachable
 * (`wa_graph_unavailable`), no ECMS_SECRET_KEY to seal a token (`wa_server_key_missing`, the boot warns about it once), the
 * bucket refusing a media write or a delete (`media_storage_unavailable`; its own warning names the store). Never logged
 * as unexpected errors.
 */
export const EXPECTED_UNAVAILABLE: ReadonlySet<string> = new Set([
  'portal_otp_unavailable', 'otp_budget_exhausted', 'wa_graph_unavailable', 'wa_server_key_missing', 'media_storage_unavailable',
]);

interface PgLikeError {
  code: string;
  constraint?: string;
  column?: string;
  table?: string;
  detail?: string;
}

/** The pg DatabaseError, possibly wrapped by drizzle's DrizzleQueryError (`cause`). */
export function findPgError(e: unknown): PgLikeError | null {
  for (let cur: unknown = e, depth = 0; cur && depth < 4; cur = (cur as { cause?: unknown }).cause, depth++) {
    const c = cur as Partial<PgLikeError> & { severity?: unknown };
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code) && (c.severity !== undefined || c.constraint !== undefined)) return c as PgLikeError;
  }
  return null;
}

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

/** `Key (phone)=(+2010…) already exists.` → 'phone' (camelCased: field keys equal Drizzle property names). */
export function fieldFromPgDetail(detail: string | undefined): string | undefined {
  const m = detail?.match(/^Key \(([^)]+)\)=/);
  if (!m?.[1]) return undefined;
  const cols = m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
  return cols.length === 1 && /^[a-z_][a-z0-9_]*$/.test(cols[0]!) ? camel(cols[0]!) : undefined;
}

function mapPg(pg: PgLikeError): MappedError | null {
  switch (pg.code) {
    case '23505': {
      const field = fieldFromPgDetail(pg.detail);
      return { unexpected: false, body: { statusCode: 409, code: 'conflict', message: MSG.conflict, details: { constraint: pg.constraint, ...(field ? { field } : {}) }, ...(field ? { issues: [{ path: field, code: 'unique' }] } : {}) } };
    }
    case '23503':
    case '23001': // restrict_violation (ON DELETE RESTRICT)
      return { unexpected: false, body: { statusCode: 409, code: 'in_use', message: MSG.inUse, details: { constraint: pg.constraint, table: pg.table } } };
    case '23502': {
      const field = pg.column ? camel(pg.column) : undefined;
      return { unexpected: false, body: { statusCode: 422, code: 'validation', message: MSG.required, issues: field ? [{ path: field, code: 'required' }] : [], details: { column: pg.column } } };
    }
    case '23514':
      return { unexpected: false, body: { statusCode: 422, code: 'check_violation', message: MSG.invalid, details: { constraint: pg.constraint } } };
    case '22P02': case '22007': case '22008': case '22003': case '22001':
      return { unexpected: false, body: { statusCode: 422, code: 'invalid_value', message: MSG.invalid } };
    case '57014':
      return { unexpected: true, body: { statusCode: 503, code: 'timeout', message: MSG.timeout } };
    // serialization failure, deadlock, lock_not_available (a `lock_timeout`, e.g. the refund preview's 3 s)
    case '40001': case '40P01': case '55P03':
      return { unexpected: false, body: { statusCode: 409, code: 'retry', message: MSG.retry } };
    default:
      return null;
  }
}

function fromHttpException(e: HttpException): MappedError {
  const status = e.getStatus();
  const res = e.getResponse();
  const fallbackCode = CODE_BY_STATUS[status] ?? (status >= 500 ? 'internal' : 'error');
  if (typeof res === 'string') return { unexpected: status >= 500, body: { statusCode: status, code: fallbackCode, message: status === 429 ? MSG.tooMany : res } };
  const code = (res as Record<string, unknown>).code;
  if (status === 503 && typeof code === 'string' && EXPECTED_UNAVAILABLE.has(code)) return { ...fromObjectResponse(status, res as Record<string, unknown>, fallbackCode), unexpected: false, expected: true };
  return { ...fromObjectResponse(status, res as Record<string, unknown>, fallbackCode), unexpected: status >= 500 };
}

function fromObjectResponse(status: number, r: Record<string, unknown>, fallbackCode: string): Pick<MappedError, 'body'> {
  const body: ApiError = { statusCode: status, code: typeof r.code === 'string' ? r.code : fallbackCode };
  const msg = r.message;
  if (msg && typeof msg === 'object' && !Array.isArray(msg) && 'ar' in msg) body.message = msg as L;
  else if (typeof msg === 'string') body.message = msg;
  else if (Array.isArray(msg)) body.message = msg.join('; ');
  if (status === 429 && (typeof r.code !== 'string' || !body.message)) body.message = MSG.tooMany;
  if (Array.isArray(r.issues)) body.issues = r.issues as ApiError['issues'];
  if (r.details && typeof r.details === 'object') body.details = r.details as Record<string, unknown>;
  return { body };
}

export function mapError(e: unknown): MappedError {
  if (e instanceof HttpException) return fromHttpException(e);
  if (e instanceof ZodError) {
    return { unexpected: false, body: { statusCode: 422, code: 'validation', issues: e.issues.map((i) => ({ path: i.path.join('.'), code: i.message })) } };
  }
  const pg = findPgError(e);
  const mapped = pg ? mapPg(pg) : null;
  if (mapped) return mapped;
  // body-parser / express errors carry a status (e.g. 413 entity.too.large, 400 bad JSON)
  const s = (e as { status?: unknown; statusCode?: unknown } | null)?.status ?? (e as { statusCode?: unknown } | null)?.statusCode;
  if (typeof s === 'number' && s >= 400 && s < 500) return { unexpected: false, body: { statusCode: s, code: CODE_BY_STATUS[s] ?? 'bad_request' } };
  return { unexpected: true, body: { statusCode: 500, code: 'internal', message: MSG.internal } };
}
