/**
 * The wizard's error messages (pure; signup-errors.spec.ts). Every commerce code (SAAS_ERROR_CODES) has its own
 * Egyptian MSA text under `signup.errors.<code>` (public/i18n/signup); some codes also move the wizard
 * (`signup_closed` → the «off» notice, an expired signup → step 1, a slug lost to someone else → the slug field).
 */
import { SAAS_ERROR_CODES, type ApiError, type SaasErrorCode } from '@ecms/shared';

export interface SignupError {
  /** i18n key (signup scope) */
  key: string;
  params?: Record<string, unknown>;
  /** the ApiError code, when the server sent a known one */
  code: SaasErrorCode | null;
}

/** Codes that end the signup session: the wizard goes back to step 1 (a new code is sent). */
export const SESSION_LOST_CODES: readonly SaasErrorCode[] = ['signup_token_invalid', 'signup_expired', 'signup_not_found'];

const isSaasCode = (c: unknown): c is SaasErrorCode => (SAAS_ERROR_CODES as readonly unknown[]).includes(c);

/** The message of a failed call (an HttpErrorResponse, or anything thrown). */
export function signupError(err: unknown): SignupError {
  const e = err as { status?: number; error?: Partial<ApiError> | null } | null;
  const body = e?.error && typeof e.error === 'object' ? e.error : null;
  const code = isSaasCode(body?.code) ? body!.code as SaasErrorCode : null;
  if (code === 'otp_invalid') {
    const left = Number(body?.details?.['attemptsLeft']);
    return Number.isInteger(left) && left >= 0
      ? { key: 'signup.errors.otp_invalid_left', params: { n: left }, code }
      : { key: 'signup.errors.otp_invalid', code };
  }
  // one trial per phone: A1 answers 409 signup_bad_state with details.reason 'trial_used' (only once the phone is proven)
  if (code === 'signup_bad_state' && body?.details?.['reason'] === 'trial_used') return { key: 'signup.errors.trial_used', code };
  if (code) return { key: `signup.errors.${code}`, code };
  if (e?.status === 0) return { key: 'signup.errors.network', code: null };
  if (e?.status === 429) return { key: 'signup.errors.signup_rate_limited', code: null };
  if (e?.status === 422 || e?.status === 400) return { key: 'signup.errors.validation', code: null };
  return { key: 'signup.errors.generic', code: null };
}
