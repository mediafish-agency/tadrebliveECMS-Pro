/**
 * «نسيت كلمة المرور؟» for a center OWNER (self-service password reset; apps/api/src/auth/password-reset/**, the web's
 * /admin/forgot-password). The owner of a center has nobody above them to ask for a new password, so they prove they
 * hold the account's own registered mobile number with a one-time code and choose a new password themselves. Staff are
 * not covered: the center's admins reset them («إدارة المركز»).
 *
 * The flow, on the center's own host (public, no session):
 *  1. POST API.auth.passwordReset.request {mobile} → ALWAYS the same 200 OwnerResetRequestResponse, in the same time,
 *     for every number. A code is DELIVERED (mediafish WhatsApp / SMS, the commerce OTP sender, purpose
 *     `password_reset`) only when the number is the login mobile of an ACTIVE owner of THIS center; for any other
 *     number the challenge is created and counted exactly the same, and nothing leaves.
 *  2. POST API.auth.passwordReset.confirm {mobile, code, password} → 200 OwnerResetConfirmResponse: the new password
 *     (SIGNUP_LIMITS' rule), every session and refresh token of the owner revoked, the center's audit_log and the
 *     platform_audit (`auth.owner_password_reset`) written. The owner then signs in with the new password.
 * Nothing ever returns or logs the code, the password or the full mobile number.
 */
import type { L } from './i18n.js';

/** The code and its limits (counted in the platform's otp_challenges, purpose `password_reset`, per center). */
export const OWNER_RESET_LIMITS = {
  codeLength: 6,
  /** a code works for 10 minutes */
  codeTtlSec: 600,
  /** wrong codes per code; the code is dead after them (a new one must be requested) */
  maxAttempts: 5,
  /** between two requests for one number on one center */
  resendCooldownSec: 60,
  /** requests per number on one center in a rolling hour (delivered or not) */
  perPhonePerHour: 3,
  /** requests from one address in a rolling hour (every center) */
  perIpPerHour: 10,
  /** requests on one center in a rolling hour (every number) */
  perCenterPerHour: 20,
  /** the password rule (the owner's, as at signup and in the console: SIGNUP_LIMITS) */
  passwordMin: 8,
  passwordMax: 200,
} as const;

/** POST API.auth.passwordReset.request */
export interface OwnerResetRequest {
  /** an Egyptian mobile in any spelling (normalized like the sign-in form's) */
  mobile: string;
  /** the language of the message carrying the code (default: the request's Accept-Language) */
  lang?: 'ar' | 'en';
}

/** The one answer of a request, whoever the number belongs to. */
export interface OwnerResetRequestResponse {
  ok: true;
  /** OWNER_RESET_SENT_MESSAGE */
  message: L;
  /** OWNER_RESET_LIMITS.resendCooldownSec */
  resendAfterSec: number;
  /** OWNER_RESET_LIMITS.codeTtlSec */
  expiresInSec: number;
}

/** POST API.auth.passwordReset.confirm */
export interface OwnerResetConfirmRequest {
  mobile: string;
  code: string;
  password: string;
}

export interface OwnerResetConfirmResponse {
  ok: true;
  /** OWNER_RESET_DONE_MESSAGE */
  message: L;
}

export const OWNER_RESET_SENT_MESSAGE: L = {
  ar: 'إذا كان هذا الرقم لمالك هذا المركز فسيصلك رمز التحقق خلال دقيقة.',
  en: "If this number belongs to this center's owner, a verification code will reach it within a minute.",
};

export const OWNER_RESET_DONE_MESSAGE: L = {
  ar: 'تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.',
  en: 'Your password was changed. Sign in with your new password.',
};

/**
 * Error codes of the two endpoints (`ApiError.code`), alike for every number. A wrong, expired, used or unknown code is
 * ONE answer (`reset_code_invalid`, with `details.attemptsLeft` while the current code still takes tries); the fifth
 * wrong try kills the code (`reset_code_locked`). A request: `reset_unavailable` when codes cannot be sent now (the
 * OTP delivery is off or mediafish is unavailable — for every number), `reset_too_soon` (`details.retryAfterSec`)
 * within the cooldown, `reset_rate_limited` past an hourly limit. A malformed mobile or a password outside the rule is
 * the usual 422 `validation`.
 */
export const OWNER_RESET_ERRORS = {
  reset_unavailable: { status: 503, message: { ar: 'تعذّر إرسال الرمز الآن؛ حاول بعد قليل.', en: 'The code cannot be sent right now. Please try again shortly.' } },
  reset_too_soon: { status: 429, message: { ar: 'انتظر قليلًا قبل طلب رمز جديد.', en: 'Please wait a little before asking for a new code.' } },
  reset_rate_limited: { status: 429, message: { ar: 'طُلبت رموز كثيرة. حاول مرة أخرى بعد ساعة.', en: 'Too many codes were requested. Please try again in an hour.' } },
  reset_code_invalid: { status: 422, message: { ar: 'رمز التحقق غير صحيح أو انتهت صلاحيته.', en: 'The verification code is wrong or has expired.' } },
  reset_code_locked: { status: 429, message: { ar: 'تكررت المحاولات الخاطئة. اطلب رمزًا جديدًا.', en: 'Too many wrong codes. Please ask for a new one.' } },
} as const satisfies Record<string, { status: number; message: L }>;

export type OwnerResetErrorCode = keyof typeof OWNER_RESET_ERRORS;
