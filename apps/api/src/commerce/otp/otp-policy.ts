/**
 * The OTP rules as pure functions (docs/SAAS-DESIGN.md §3.7; unit-tested): code generation, the send limits and
 * per-purpose budgets (counted in the DB by otp.service.ts, so they survive a restart), the resend cooldown, the
 * verification checks and the SMS text.
 *  - a code is 6 digits from crypto.randomInt; only its HMAC is stored;
 *  - per phone: 3 sends / 15 min and 6 / day — signup and find-center together; the portal's per center, apart from
 *    them (otp.service.ts countSends: a portal is public on every center host, so its requests must never use up a
 *    number's codes on another center or for signup);
 *  - per ip hash: 20 / hour for signup and find-center, 60 / hour for the portal (carrier NAT);
 *  - per purpose and Cairo day: `platform_settings.otp.budgets` (the portal's per center); an alert at alertAtPct and a
 *    hard stop at 100 %, so portal traffic can never starve signups;
 *  - TTL (`otp.ttlSec`, 5 min), 5 attempts per code, 60 s between sends of one challenge, and a challenge may be re-sent
 *    only during its first CHALLENGE_RESEND_WINDOW_SEC (sends are counted per challenge creation time).
 */
import { randomInt } from 'node:crypto';
import { OTP_LIMITS, type L, type Lang, type OtpPurpose, type PlatformSettings } from '@ecms/shared';

export const CHALLENGE_RESEND_WINDOW_SEC = 15 * 60;

/** A fresh 6-digit code (leading zeros kept). */
export const generateOtpCode = (): string => String(randomInt(0, 10 ** OTP_LIMITS.codeLength)).padStart(OTP_LIMITS.codeLength, '0');

/** What the DB counted for one send (sends = Σ send_count of the matching challenges). */
export interface OtpSendCounts {
  /** sends to this phone in the last 15 minutes */
  phone15m: number;
  /** … in the last 24 hours */
  phoneDay: number;
  /** sends from this ip hash in the last hour, for this purpose's ip group */
  ipHour: number;
  /** sends of this purpose today (Cairo day; the portal: of this center) */
  purposeToday: number;
}

export type OtpSendDecision =
  | { ok: true; /** this send reaches the alert share of the budget */ budgetAlert: boolean }
  | { ok: false; code: 'otp_rate_limited' | 'otp_budget_exhausted' };

/** The per-IP hourly limit of a purpose. */
export const perIpPerHour = (purpose: OtpPurpose): number => (purpose === 'portal_login' ? OTP_LIMITS.perIpPerHourPortal : OTP_LIMITS.perIpPerHourSignup);

/** Purposes that share an ip limit (the portal counts alone). */
export const ipGroupOf = (purpose: OtpPurpose): OtpPurpose[] => (purpose === 'portal_login' ? ['portal_login'] : ['signup', 'find_center']);

/**
 * The daily budget of a purpose (`portal_login` per center). `cap` (the portal: the center's own
 * `portal_settings.daily_otp_cap`) can only lower it: the platform's per-center budget stays the ceiling.
 */
export function budgetOf(purpose: OtpPurpose, otp: PlatformSettings['otp'], cap?: number | null): number {
  if (purpose === 'signup') return otp.budgets.signup;
  if (purpose === 'find_center') return otp.budgets.find_center;
  const platform = otp.budgets.portalPerCenterDaily;
  return cap === undefined || cap === null ? platform : Math.max(0, Math.min(platform, Math.floor(cap)));
}

/** May one more code be sent? The phone and ip limits first, then the budget (`cap`: see budgetOf). */
export function otpSendDecision(purpose: OtpPurpose, c: OtpSendCounts, otp: PlatformSettings['otp'], cap?: number | null): OtpSendDecision {
  if (c.phone15m >= OTP_LIMITS.perPhonePer15Min || c.phoneDay >= OTP_LIMITS.perPhonePerDay) return { ok: false, code: 'otp_rate_limited' };
  if (c.ipHour >= perIpPerHour(purpose)) return { ok: false, code: 'otp_rate_limited' };
  const budget = budgetOf(purpose, otp, cap);
  if (c.purposeToday >= budget) return { ok: false, code: 'otp_budget_exhausted' };
  const threshold = Math.max(1, Math.ceil((budget * otp.alertAtPct) / 100));
  // only the send that crosses the threshold raises the alert (once per purpose and day)
  return { ok: true, budgetAlert: c.purposeToday < threshold && c.purposeToday + 1 >= threshold };
}

/** Seconds until a challenge may be re-sent (0 = now). */
export function resendWaitSec(lastSentAt: Date | null, now: Date = new Date()): number {
  if (!lastSentAt) return 0;
  const left = OTP_LIMITS.resendCooldownSec - (now.getTime() - lastSentAt.getTime()) / 1000;
  return left > 0 ? Math.ceil(left) : 0;
}

export interface ChallengeState {
  purpose: OtpPurpose;
  expiresAt: Date;
  attempts: number;
  maxAttempts: number;
  consumedAt: Date | null;
}

export type VerifyBlock = 'otp_expired' | 'otp_attempts_exceeded' | 'otp_invalid';

/** Why a challenge can no longer be verified (before the code is compared), or null. */
export function verifyBlock(c: ChallengeState, purpose: OtpPurpose, now: Date = new Date()): VerifyBlock | null {
  if (c.purpose !== purpose || c.consumedAt) return 'otp_invalid';
  if (c.attempts >= c.maxAttempts) return 'otp_attempts_exceeded';
  if (c.expiresAt.getTime() <= now.getTime()) return 'otp_expired';
  return null;
}

/** The SMS body from `platform_settings.otp.smsTemplate` (validated to contain `{{code}}`). */
export const renderSmsText = (template: L, lang: Lang, code: string): string => (template[lang] || template.ar).replaceAll('{{code}}', code);

/** Masked phone for logs: +2010****5678. */
export const maskPhone = (e164: string): string => (e164.length > 8 ? `${e164.slice(0, 5)}****${e164.slice(-4)}` : '****');
