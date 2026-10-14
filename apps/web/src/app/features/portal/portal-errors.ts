import { HttpErrorResponse } from '@angular/common/http';
import { PORTAL_ERRORS, type L, type PortalErrorCode } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). What a failed portal call means for the guardian, in friendly Egyptian MSA. The portal's own
 * codes carry their bilingual message in @ecms/shared PORTAL_ERRORS (shown as is); the commerce OTP's codes and the
 * transport failures have their texts in the `portal` i18n scope (`portal.errors.<key>`).
 */

/** `ApiError.code` of an HTTP error ('' when none). */
export function errorCode(e: unknown): string {
  const body = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null) : null;
  return typeof body?.code === 'string' ? body.code : '';
}

/** `ApiError.details` of an HTTP error. */
export function errorDetails(e: unknown): Record<string, unknown> {
  const body = e instanceof HttpErrorResponse ? (e.error as { details?: unknown } | null) : null;
  return body?.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : {};
}

/** No answer at all: offline, DNS, a dropped connection (HttpClient's status 0). */
export const isOffline = (e: unknown): boolean => e instanceof HttpErrorResponse && e.status === 0;

export const isPortalErrorCode = (code: string): code is PortalErrorCode => Object.prototype.hasOwnProperty.call(PORTAL_ERRORS, code);

/** A message to show: a shared bilingual text, or an i18n key of the `portal` scope with its parameters. */
export type PortalMessage =
  | { kind: 'text'; text: L; code: string }
  | { kind: 'key'; key: string; params?: Record<string, unknown>; code: string };

/** The i18n keys (under `portal.errors.`) of the codes the portal shares with the staff app and signup. */
const KEYED: Readonly<Record<string, string>> = {
  otp_invalid: 'otpInvalid',
  otp_expired: 'otpExpired',
  otp_attempts_exceeded: 'otpAttempts',
  otp_resend_too_soon: 'otpTooSoon',
  otp_rate_limited: 'otpRateLimited',
  otp_budget_exhausted: 'otpBudget',
  otp_not_configured: 'otpUnavailable',
  otp_delivery_failed: 'otpDeliveryFailed',
  invalid_phone: 'invalidPhone',
  portal_notice_outdated: 'noticeOutdated',
  validation: 'invalidPhone',
  token_expired: 'sessionEnded',
  token_invalid: 'sessionEnded',
  token_revoked: 'sessionEnded',
  unauthenticated: 'sessionEnded',
  refresh_reused: 'sessionEnded',
  refresh_invalid: 'sessionEnded',
  refresh_missing: 'sessionEnded',
  throttled: 'tooMany',
  too_many_requests: 'tooMany',
};

/** The message of any failure of a portal call. */
export function portalMessage(e: unknown): PortalMessage {
  if (isOffline(e)) return { kind: 'key', key: 'portal.errors.offline', code: 'offline' };
  const code = errorCode(e);
  if (isPortalErrorCode(code)) return { kind: 'text', text: PORTAL_ERRORS[code].message, code };
  const key = KEYED[code];
  if (key === 'otpInvalid') {
    const left = Number(errorDetails(e)['attemptsLeft']);
    return Number.isFinite(left) && left > 0
      ? { kind: 'key', key: 'portal.errors.otpInvalidLeft', params: { n: left }, code }
      : { kind: 'key', key: 'portal.errors.otpInvalid', code };
  }
  if (key) return { kind: 'key', key: `portal.errors.${key}`, code };
  const status = e instanceof HttpErrorResponse ? e.status : 0;
  if (status === 429) return { kind: 'key', key: 'portal.errors.tooMany', code: code || 'too_many' };
  if (status === 422 || status === 400) return { kind: 'key', key: 'portal.errors.invalidPhone', code: code || 'invalid' };
  return { kind: 'key', key: 'portal.errors.generic', code: code || 'error' };
}

/** How a failed data load is drawn: offline (retry), not found, a section switched off, or anything else (retry). */
export type LoadProblem = 'offline' | 'not_found' | 'section_off' | 'error';

export function loadProblem(e: unknown): LoadProblem {
  if (isOffline(e)) return 'offline';
  const code = errorCode(e);
  if (code === 'portal_student_not_found') return 'not_found';
  if (code === 'portal_section_off') return 'section_off';
  return 'error';
}
