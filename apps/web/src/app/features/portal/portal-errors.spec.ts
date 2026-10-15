import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { PORTAL_ERRORS } from '@ecms/shared';
import { errorCode, errorDetails, isOffline, loadProblem, portalMessage } from './portal-errors';

const err = (status: number, code?: string, details?: Record<string, unknown>) =>
  new HttpErrorResponse({ status, error: code ? { statusCode: status, code, ...(details ? { details } : {}) } : null });

describe('what a failed portal call says', () => {
  it('reads the code and details of an ApiError', () => {
    expect(errorCode(err(429, 'portal_locked'))).toBe('portal_locked');
    expect(errorCode(new Error('x'))).toBe('');
    expect(errorDetails(err(400, 'otp_invalid', { attemptsLeft: 2 }))).toEqual({ attemptsLeft: 2 });
    expect(isOffline(err(0))).toBe(true);
    expect(isOffline(err(503))).toBe(false);
  });

  it('the portal codes show their shared bilingual text as is', () => {
    for (const code of ['portal_locked', 'portal_link_invalid', 'portal_otp_unavailable', 'portal_no_access', 'portal_revoked'] as const) {
      const m = portalMessage(err(PORTAL_ERRORS[code].status, code));
      expect(m).toEqual({ kind: 'text', text: PORTAL_ERRORS[code].message, code });
    }
  });

  it('the OTP codes and the transport failures are the portal scope\'s texts', () => {
    expect(portalMessage(err(400, 'otp_invalid', { attemptsLeft: 3 }))).toEqual({ kind: 'key', key: 'portal.errors.otpInvalidLeft', params: { n: 3 }, code: 'otp_invalid' });
    expect(portalMessage(err(400, 'otp_invalid', { attemptsLeft: 0 }))).toMatchObject({ key: 'portal.errors.otpInvalid' });
    expect(portalMessage(err(400, 'otp_invalid'))).toMatchObject({ key: 'portal.errors.otpInvalid' });
    expect(portalMessage(err(410, 'otp_expired'))).toMatchObject({ key: 'portal.errors.otpExpired' });
    expect(portalMessage(err(429, 'otp_attempts_exceeded'))).toMatchObject({ key: 'portal.errors.otpAttempts' });
    expect(portalMessage(err(429, 'otp_rate_limited'))).toMatchObject({ key: 'portal.errors.otpRateLimited' });
    expect(portalMessage(err(429, 'otp_budget_exhausted'))).toMatchObject({ key: 'portal.errors.otpBudget' });
    expect(portalMessage(err(503, 'otp_not_configured'))).toMatchObject({ key: 'portal.errors.otpUnavailable', code: 'otp_not_configured' });
    expect(portalMessage(err(422, 'validation'))).toMatchObject({ key: 'portal.errors.invalidPhone' });
    expect(portalMessage(err(401, 'token_expired'))).toMatchObject({ key: 'portal.errors.sessionEnded' });
    expect(portalMessage(err(0))).toEqual({ kind: 'key', key: 'portal.errors.offline', code: 'offline' });
    expect(portalMessage(err(429))).toMatchObject({ key: 'portal.errors.tooMany' });
    expect(portalMessage(err(500, 'internal'))).toMatchObject({ key: 'portal.errors.generic', code: 'internal' });
    expect(portalMessage(new Error('boom'))).toMatchObject({ key: 'portal.errors.generic' });
  });

  it('a failed data load: offline, not found, switched off, or anything else', () => {
    expect(loadProblem(err(0))).toBe('offline');
    expect(loadProblem(err(404, 'portal_student_not_found'))).toBe('not_found');
    expect(loadProblem(err(404, 'portal_section_off'))).toBe('section_off');
    expect(loadProblem(err(500))).toBe('error');
  });
});
