/**
 * The LMS developer API answers errors with a business `code` and a fixed English `message` only (no machine error
 * code: addon controllers/developer_api.py, models/developer_api_spec.py ERRORS). This file classifies an envelope by
 * its exact documented message (docs/API.md «Error codes»), then by its code. If a future envelope carries a machine
 * `error` key that we know, it wins over the message.
 *
 * `LmsOutcome.kind` is what the worker and the REST layer act on; `LmsOutcome.key` names the documented error.
 */
import type { HttpException } from '@nestjs/common';
import { LMS_ERRORS, type L, type LmsApiErrorCode, type LmsErrorCode } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';

/** Documented error keys (addon ERRORS[].key). */
export type LmsErrorKey =
  | 'missing_credentials' | 'invalid_credentials' | 'account_suspended' | 'production_disabled' | 'invalid_call_name'
  | 'invalid_environment' | 'invalid_data' | 'unknown_call_name' | 'invalid_request' | 'invalid_instance_id'
  | 'instance_not_found' | 'invalid_identifier' | 'invalid_limit_type' | 'invalid_limit_range' | 'invalid_offset_type'
  | 'invalid_offset_range' | 'missing_idempotency_key' | 'idempotency_key_conflict' | 'request_in_progress'
  | 'subscriptions_disabled' | 'invalid_account_number' | 'student_not_found' | 'ambiguous_account' | 'invalid_course_id'
  | 'course_not_found' | 'course_not_supported' | 'invalid_group_id' | 'group_required' | 'group_not_found'
  | 'already_subscribed' | 'enrollment_failed' | 'invalid_subscription_id' | 'subscription_not_found'
  | 'subscription_already_billed' | 'removal_window_expired' | 'already_suspended' | 'not_suspended'
  | 'platform_update_failed' | 'internal_error';

/**
 * What to do about an answer:
 * - ok: success;
 * - auth / forbidden: the center's credentials or account are refused (401 / 403): pause the center;
 * - retry: transient (500, 502, an unknown 409): back off and retry with the same key;
 * - in_progress: the same key is still running on the LMS: retry soon with the same key;
 * - key_conflict: our key was used with other parameters (a bug): new key (op_seq + 1);
 * - no_account / ambiguous: the account number matches no / several student accounts;
 * - conflict: already_subscribed (data.conflict names the blocking subscription);
 * - invalid_target: course / group / instance not found, group required, course not supported: needs staff;
 * - not_found: the subscription is not ours / gone;
 * - billed / window_expired: remove refused → suspend instead;
 * - already_suspended / not_suspended: the lifecycle state is already what we wanted (or not suspended);
 * - bad_request: a validation error of our own request (a bug): fail;
 * - unknown: anything else (an unknown code / message).
 */
export type LmsOutcomeKind =
  | 'ok' | 'auth' | 'forbidden' | 'retry' | 'in_progress' | 'key_conflict' | 'no_account' | 'ambiguous' | 'conflict'
  | 'invalid_target' | 'not_found' | 'billed' | 'window_expired' | 'already_suspended' | 'not_suspended'
  | 'bad_request' | 'unknown';

export interface LmsOutcome {
  kind: LmsOutcomeKind;
  /** the documented error (null for ok / unknown) */
  key: LmsErrorKey | null;
  /** result.code */
  code: number;
  /** the LMS's English message (static text, never personal data) */
  message: string | null;
}

interface MessageDef {
  key: LmsErrorKey;
  code: number;
  kind: LmsOutcomeKind;
}

/** Every documented message → its key, code and kind (addon developer_api_spec.py ERRORS, docs/API.md). */
export const LMS_MESSAGE_TABLE: Readonly<Record<string, MessageDef>> = {
  'Missing API credentials.': { key: 'missing_credentials', code: 401, kind: 'auth' },
  'Invalid API credentials.': { key: 'invalid_credentials', code: 401, kind: 'auth' },
  'This developer account is suspended.': { key: 'account_suspended', code: 403, kind: 'forbidden' },
  'Production access is not enabled for this account.': { key: 'production_disabled', code: 403, kind: 'forbidden' },
  'Subscription creation is not enabled for this account.': { key: 'subscriptions_disabled', code: 403, kind: 'forbidden' },
  'Invalid call name.': { key: 'invalid_call_name', code: 400, kind: 'bad_request' },
  "Invalid environment. Use 'test' or 'production'.": { key: 'invalid_environment', code: 400, kind: 'bad_request' },
  'data must be an object.': { key: 'invalid_data', code: 400, kind: 'bad_request' },
  'Unknown call name.': { key: 'unknown_call_name', code: 404, kind: 'bad_request' },
  'Invalid request.': { key: 'invalid_request', code: 400, kind: 'bad_request' },
  'instance_id is required and must be an integer.': { key: 'invalid_instance_id', code: 400, kind: 'bad_request' },
  'Instance not found for this account.': { key: 'instance_not_found', code: 404, kind: 'invalid_target' },
  'identifier is required and must be a phone number or an email.': { key: 'invalid_identifier', code: 400, kind: 'bad_request' },
  'limit must be an integer.': { key: 'invalid_limit_type', code: 400, kind: 'bad_request' },
  'limit must be between 1 and 200.': { key: 'invalid_limit_range', code: 400, kind: 'bad_request' },
  'offset must be an integer.': { key: 'invalid_offset_type', code: 400, kind: 'bad_request' },
  'offset must be a positive integer or zero.': { key: 'invalid_offset_range', code: 400, kind: 'bad_request' },
  'idempotency_key is required and must be a string of 1 to 128 characters.': { key: 'missing_idempotency_key', code: 400, kind: 'bad_request' },
  'This idempotency_key was already used with different parameters.': { key: 'idempotency_key_conflict', code: 409, kind: 'key_conflict' },
  'An identical request is still being processed. Please retry in a few seconds.': { key: 'request_in_progress', code: 409, kind: 'in_progress' },
  'account_number is required and must be a string.': { key: 'invalid_account_number', code: 400, kind: 'bad_request' },
  'No student account matches this account number.': { key: 'student_not_found', code: 404, kind: 'no_account' },
  'More than one account matches this account number. Contact support.': { key: 'ambiguous_account', code: 409, kind: 'ambiguous' },
  'course_id is required and must be an integer.': { key: 'invalid_course_id', code: 400, kind: 'bad_request' },
  'Course not found for this instance.': { key: 'course_not_found', code: 404, kind: 'invalid_target' },
  'This course is not available for subscription through the integration.': { key: 'course_not_supported', code: 400, kind: 'invalid_target' },
  'group_id must be an integer.': { key: 'invalid_group_id', code: 400, kind: 'bad_request' },
  'group_id is required for this course.': { key: 'group_required', code: 400, kind: 'invalid_target' },
  'Group not found for this course.': { key: 'group_not_found', code: 404, kind: 'invalid_target' },
  'This student already has an active subscription for this course that overlaps the requested period.': { key: 'already_subscribed', code: 409, kind: 'conflict' },
  'The enrollment could not be completed. Please retry or contact support.': { key: 'enrollment_failed', code: 502, kind: 'retry' },
  'subscription_id is required and must be an integer.': { key: 'invalid_subscription_id', code: 400, kind: 'bad_request' },
  'Subscription not found for this account.': { key: 'subscription_not_found', code: 404, kind: 'not_found' },
  'This subscription has already been billed and can no longer be removed.': { key: 'subscription_already_billed', code: 409, kind: 'billed' },
  'This subscription can no longer be removed. Removal is only possible within 7 days of its creation.': { key: 'removal_window_expired', code: 409, kind: 'window_expired' },
  'This subscription is already suspended.': { key: 'already_suspended', code: 409, kind: 'already_suspended' },
  'This subscription is not suspended.': { key: 'not_suspended', code: 409, kind: 'not_suspended' },
  'The subscription could not be updated. Please retry or contact support.': { key: 'platform_update_failed', code: 502, kind: 'retry' },
  'Internal server error.': { key: 'internal_error', code: 500, kind: 'retry' },
};

const BY_KEY: ReadonlyMap<string, MessageDef> = new Map(Object.values(LMS_MESSAGE_TABLE).map((d) => [d.key, d]));

/** The parts of an envelope the classifier reads. */
export interface ClassifiableEnvelope {
  code: number;
  status?: string;
  message?: string | null;
  data?: unknown;
  /** a future machine error key (preferred when present and known) */
  error?: unknown;
}

const norm = (m: string | null | undefined): string => (m ?? '').trim().replace(/\s+/g, ' ');

/** Classify one LMS envelope. */
export function classify(env: ClassifiableEnvelope): LmsOutcome {
  const message = env.message == null ? null : String(env.message);
  if (env.code === 200 && (env.status === undefined || env.status === 'success')) return { kind: 'ok', key: null, code: 200, message: null };
  const machine = typeof env.error === 'string' ? BY_KEY.get(env.error) : undefined;
  const def = machine ?? LMS_MESSAGE_TABLE[norm(message)];
  if (def) {
    // a 409 that names its conflict is already_subscribed whatever the wording (message changes are additive)
    return { kind: def.kind, key: def.key, code: env.code, message };
  }
  if (env.code === 409 && hasConflict(env.data)) return { kind: 'conflict', key: 'already_subscribed', code: env.code, message };
  // undocumented message: decide by the code
  switch (env.code) {
    case 401: return { kind: 'auth', key: null, code: env.code, message };
    case 403: return { kind: 'forbidden', key: null, code: env.code, message };
    case 500:
    case 502:
    case 503:
    case 504: return { kind: 'retry', key: null, code: env.code, message };
    // an unknown 409 is retried (logged, capped by the backoff)
    case 409: return { kind: 'retry', key: null, code: env.code, message };
    case 400: return { kind: 'bad_request', key: null, code: env.code, message };
    default: return { kind: 'unknown', key: null, code: env.code, message };
  }
}

function hasConflict(data: unknown): boolean {
  return !!data && typeof data === 'object' && 'conflict' in data && !!(data as { conflict: unknown }).conflict;
}

/** The blocking subscription of an already_subscribed answer (`data.conflict`), when present and well-formed. */
export interface LmsConflict {
  subscriptionId: number | null;
  courseId: number | null;
  groupId: number | null;
  startDate: string | null;
  endDate: string | null;
  suspended: boolean;
}

export function conflictOf(data: unknown): LmsConflict | null {
  if (!hasConflict(data)) return null;
  const c = (data as { conflict: Record<string, unknown> }).conflict;
  const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  return {
    subscriptionId: int(c['subscription_id']), courseId: int(c['course_id']), groupId: int(c['group_id']),
    startDate: day(c['start_date']), endDate: day(c['end_date']), suspended: c['suspended'] === true,
  };
}

/**
 * Our error code for an LMS failure (REST answers, LmsTestResult.code, lms_settings.paused_reason / last_test_code):
 * 401 → lms_auth_failed, 403 → lms_forbidden, instance not found → lms_instance_not_found, course / group not found or
 * not supported → lms_invalid_course, group required → lms_group_required, anything else → lms_unreachable.
 */
export function lmsErrorCodeOf(o: Pick<LmsOutcome, 'kind' | 'key'>): LmsErrorCode {
  switch (o.kind) {
    case 'auth': return 'lms_auth_failed';
    case 'forbidden': return 'lms_forbidden';
    case 'invalid_target':
      if (o.key === 'instance_not_found') return 'lms_instance_not_found';
      if (o.key === 'group_required' || o.key === 'group_not_found') return 'lms_group_required';
      return 'lms_invalid_course';
    default: return 'lms_unreachable';
  }
}

/** LMS_ERRORS entry of a code (status + formal Arabic / English message). */
export const lmsErrorDef = (code: LmsErrorCode): { status: number; message: L } => LMS_ERRORS[code];

/** Throwable API error of an LMS code: `throw lmsError('lms_unreachable')` (LMS_ERRORS status + formal message). */
export function lmsError(code: LmsApiErrorCode, details?: Record<string, unknown>): HttpException {
  const def = LMS_ERRORS[code];
  return apiError(def.status, code, def.message, details);
}
