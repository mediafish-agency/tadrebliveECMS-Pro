/**
 * The OTP rules as pure functions (docs/SAAS-DESIGN.md §3.7; unit-tested): code generation, the send limits and
 * per-purpose budgets (counted in the DB by otp.service.ts, so they survive a restart), the resend cooldown, the
 * verification checks and the SMS text.
 *  - a code is 6 digits from crypto.randomInt; only its HMAC is stored;
 *  - per phone: 3 sends / 15 min and 6 / day — signup and find-center together, per NUMBER; the portal's per center,
 *    apart from them (otp.service.ts countSends: a portal is public on every center host, so its requests must never
 *    use up a number's codes on another center or for signup), and per (number, ip hash) under a per-number ceiling
 *    of OTP_LIMITS.perPhonePerDayPortal (12) a day from any address — a stranger's requests from their own network do
 *    not stop the guardian's codes (Phase 4 final follow-up Q2), and a number still gets ≤ 12 codes a day;
 *  - per ip hash: 20 / hour for signup and find-center; the portal per center: 60 / hour (Q5, carrier NAT at platform
 *    scale) and a daily SHARE of the center's budget, OTP_LIMITS.perIpPerDayPortal (10) a Cairo day, delivered or not
 *    (Q1: one network cannot spend a center's whole budget), refused like an exhausted budget;
 *  - per purpose and Cairo day: `platform_settings.otp.budgets` (the portal's per center); an alert at alertAtPct and a
 *    hard stop at 100 %, so portal traffic can never starve signups. Phase 5 (M2): a portal code delivered through the
 *    CENTER's own WhatsApp Business number (`otp_challenges.route = 'center'`) costs the platform nothing — the platform's
 *    per-center budget counts the central route's codes only, while the center's own `daily_otp_cap` counts every code
 *    of the center whatever its route (and every per-phone / per-ip limit applies to both);
 *  - TTL (`otp.ttlSec`, 5 min), 5 attempts per code, 60 s between sends of one challenge, and a challenge may be re-sent
 *    only during its first CHALLENGE_RESEND_WINDOW_SEC (sends are counted per challenge creation time);
 *  - `app_find_center` (Phase 8, the app's «نسيت عنوان المركز؟»): per number with signup and find-center (the phone
 *    group above), per address in its own group (OTP_LIMITS.perIpPerHourAppFind, 40 an hour: carrier NAT), and its own
 *    count against find-center's daily number (`budgets.find_center`); per device (perDevicePerHourAppFind, 5 an hour:
 *    otp_challenges.device_hash, P8-A2);
 *  - the «ECMS Pro» app's portal codes (Phase 8, P8-A2: `deviceHash` given, docs/PHASE8-APPS-PLAN.md §2.11): the
 *    per-(number, address) windows become per (number, DEVICE) (MOBILE_LIMITS.portalOtp: 3 / 15 min, 6 / day), the
 *    number's 12 a day stays, the address's hour is 120 (the web 60), and the center's budget's share is 5 a day per
 *    device AND 30 a day per address (the web 10 per address) — every per-device count beside a per-address ceiling;
 *  - `password_reset` («نسيت كلمة المرور؟» of a center owner, @ecms/shared owner-reset.ts) has rules of its own
 *    (ownerResetSendDecision): per number ON ONE CENTER 3 requests a rolling hour and 60 s between two, per address 10 an
 *    hour (every center), per center 20 an hour — all counted on every request, delivered or not, so a limit never tells
 *    an owner's number from another; no daily budget (only an owner's own number is ever sent a code); 10 minutes and
 *    5 tries per code, every request a NEW challenge (the number's earlier codes on that center stop working);
 *  - `center_reset` (the signed-in owner's «إعادة تهيئة بيانات المركز», @ecms/shared center-wipe.ts): the same decision
 *    with CENTER_RESET_LIMITS — per center (and per number) 3 a rolling hour, 60 s between two, per address 10 an hour;
 *    10 minutes and 5 tries per code.
 */
import { randomInt } from 'node:crypto';
import { CENTER_RESET_LIMITS, MOBILE_LIMITS, OTP_LIMITS, OWNER_RESET_LIMITS, type L, type Lang, type OtpPrefer, type OtpPurpose, type PlatformSettings } from '@ecms/shared';

export const CHALLENGE_RESEND_WINDOW_SEC = 15 * 60;

/** A fresh 6-digit code (leading zeros kept). */
export const generateOtpCode = (): string => String(randomInt(0, 10 ** OTP_LIMITS.codeLength)).padStart(OTP_LIMITS.codeLength, '0');

/** What the DB counted for one send (sends = Σ send_count of the matching challenges). */
export interface OtpSendCounts {
  /** sends to this phone in the last 15 minutes (the portal: of this center, from this ip hash) */
  phone15m: number;
  /** … in the last 24 hours */
  phoneDay: number;
  /** the portal: sends to this phone on this center in the last 24 hours from ANY address (the ceiling); else = phoneDay */
  phoneDayAll?: number;
  /** sends from this ip hash in the last hour, for this purpose's ip group (the portal: on this center) */
  ipHour: number;
  /** the portal: sends from this ip hash on this center today (Cairo day) — its share of the center's budget */
  ipToday?: number;
  /** sends of this purpose today (Cairo day; the portal: of this center) */
  purposeToday: number;
  /** the portal: today's sends of this center through the CENTRAL route (route <> 'center'); else = purposeToday */
  purposeTodayCentral?: number;
  /** Phase 8 (an app request): the portal — sends of this center from this DEVICE today (its share of the budget) */
  deviceToday?: number;
  /** Phase 8 (an app request): app_find_center — sends from this device in the last hour */
  deviceHour?: number;
}

/** Who delivers a code: the central Odoo number, or the center's own WhatsApp Business number (portal only, Phase 5). */
export type OtpRoute = 'central' | 'center';

export type OtpSendDecision =
  | { ok: true; /** this send reaches the alert share of the budget */ budgetAlert: boolean }
  /** `ipShare`: the portal's per-address share of the center's budget, not the budget itself (its own ops warning) */
  | { ok: false; code: 'otp_rate_limited' | 'otp_budget_exhausted'; ipShare?: true };

/** The per-IP hourly limit of a purpose (Phase 8: the app's find-center has its own, OTP_LIMITS.perIpPerHourAppFind). */
export const perIpPerHour = (purpose: OtpPurpose): number =>
  purpose === 'portal_login' ? OTP_LIMITS.perIpPerHourPortal : purpose === 'app_find_center' ? OTP_LIMITS.perIpPerHourAppFind : OTP_LIMITS.perIpPerHourSignup;

/** Purposes that share an ip limit (the portal and the app's find-center each count alone). */
export const ipGroupOf = (purpose: OtpPurpose): OtpPurpose[] =>
  purpose === 'portal_login' ? ['portal_login'] : purpose === 'app_find_center' ? ['app_find_center'] : ['signup', 'find_center'];

/**
 * The daily budget of a purpose (`portal_login` per center). `cap` (the portal: the center's own
 * `portal_settings.daily_otp_cap`) can only lower it: the platform's per-center budget stays the ceiling — of the
 * CENTRAL route's codes; a code through the center's own number (`route` 'center') is bounded by the center's cap alone.
 */
export function budgetOf(purpose: OtpPurpose, otp: PlatformSettings['otp'], cap?: number | null, route: OtpRoute = 'central'): number {
  if (purpose === 'signup') return otp.budgets.signup;
  // Phase 8 (p8-0): the app's «نسيت عنوان المركز؟» counts on its own against find-center's daily number
  if (purpose === 'find_center' || purpose === 'app_find_center') return otp.budgets.find_center;
  const platform = otp.budgets.portalPerCenterDaily;
  if (cap === undefined || cap === null) return platform;
  const own = Math.max(0, Math.floor(cap));
  return route === 'center' ? own : Math.min(platform, own);
}

/** The portal's budget checks for one send: the center's own cap over every route, the platform's over the central one. */
function portalBudgets(c: OtpSendCounts, otp: PlatformSettings['otp'], cap: number | null | undefined, route: OtpRoute): { used: number; budget: number }[] {
  const out: { used: number; budget: number }[] = [];
  if (cap !== undefined && cap !== null) out.push({ used: c.purposeToday, budget: Math.max(0, Math.floor(cap)) });
  if (route !== 'center') out.push({ used: c.purposeTodayCentral ?? c.purposeToday, budget: otp.budgets.portalPerCenterDaily });
  // the center route without a cap of its own: the platform's number still bounds it
  if (!out.length) out.push({ used: c.purposeToday, budget: otp.budgets.portalPerCenterDaily });
  return out;
}

const alertCrossed = (used: number, budget: number, pct: number): boolean => {
  const threshold = Math.max(1, Math.ceil((budget * pct) / 100));
  return used < threshold && used + 1 >= threshold;
};

/**
 * May one more code be sent? The phone and ip limits first, then the budget (`cap`, `route`: see budgetOf), then — the
 * portal only — the address's share of the center's budget, answered exactly like the budget (one refusal, whoever asks).
 */
export function otpSendDecision(
  purpose: OtpPurpose, c: OtpSendCounts, otp: PlatformSettings['otp'], cap?: number | null, route: OtpRoute = 'central', app = false,
): OtpSendDecision {
  // Phase 8: an app's portal code — (number, device) windows (counted so by countSends), the app's address ceilings
  const portalApp = app && purpose === 'portal_login';
  const per15 = portalApp ? MOBILE_LIMITS.portalOtp.perPhoneDevicePer15Min : OTP_LIMITS.perPhonePer15Min;
  const perDay = portalApp ? MOBILE_LIMITS.portalOtp.perPhoneDevicePerDay : OTP_LIMITS.perPhonePerDay;
  if (c.phone15m >= per15 || c.phoneDay >= perDay) return { ok: false, code: 'otp_rate_limited' };
  if (purpose === 'portal_login' && (c.phoneDayAll ?? c.phoneDay) >= OTP_LIMITS.perPhonePerDayPortal) return { ok: false, code: 'otp_rate_limited' };
  if (c.ipHour >= (portalApp ? MOBILE_LIMITS.portalOtp.perIpPerHour : perIpPerHour(purpose))) return { ok: false, code: 'otp_rate_limited' };
  if (app && purpose === 'app_find_center' && (c.deviceHour ?? 0) >= OTP_LIMITS.perDevicePerHourAppFind) return { ok: false, code: 'otp_rate_limited' };
  const budgets = purpose === 'portal_login' ? portalBudgets(c, otp, cap, route) : [{ used: c.purposeToday, budget: budgetOf(purpose, otp, cap) }];
  if (budgets.some((b) => b.used >= b.budget)) return { ok: false, code: 'otp_budget_exhausted' };
  if (portalApp) {
    if ((c.deviceToday ?? 0) >= MOBILE_LIMITS.portalOtp.perDevicePerDayCenter || (c.ipToday ?? 0) >= MOBILE_LIMITS.portalOtp.perIpPerDayCenter) {
      return { ok: false, code: 'otp_budget_exhausted', ipShare: true };
    }
  } else if (purpose === 'portal_login' && (c.ipToday ?? 0) >= OTP_LIMITS.perIpPerDayPortal) return { ok: false, code: 'otp_budget_exhausted', ipShare: true };
  // only the send that crosses the threshold of the tightest budget raises the alert (once per purpose and day)
  const tightest = budgets.reduce((a, b) => (b.budget < a.budget ? b : a));
  return { ok: true, budgetAlert: alertCrossed(tightest.used, tightest.budget, otp.alertAtPct) };
}

/**
 * May a center-route send that Meta REFUSED fall back to the central route (the same code, the same run)? Only while
 * the platform's per-center budget of central codes has room (the fallback is a central code).
 */
export function centralFallbackAllowed(c: OtpSendCounts, otp: PlatformSettings['otp']): boolean {
  return (c.purposeTodayCentral ?? c.purposeToday) < otp.budgets.portalPerCenterDaily;
}

/** Seconds until a challenge may be re-sent (0 = now). */
export function resendWaitSec(lastSentAt: Date | null, now: Date = new Date(), cooldownSec: number = OTP_LIMITS.resendCooldownSec): number {
  if (!lastSentAt) return 0;
  const left = cooldownSec - (now.getTime() - lastSentAt.getTime()) / 1000;
  return left > 0 ? Math.ceil(left) : 0;
}

/**
 * How long a new code of `purpose` lives: the platform's `otp.ttlSec`; the owner's password reset and center reset their
 * own 10 minutes.
 */
export const otpTtlSec = (purpose: OtpPurpose, otp: Pick<PlatformSettings['otp'], 'ttlSec'>): number =>
  purpose === 'password_reset' ? OWNER_RESET_LIMITS.codeTtlSec : purpose === 'center_reset' ? CENTER_RESET_LIMITS.codeTtlSec : otp.ttlSec;

/** The purposes of an owner's own code on one center (ownerResetSendDecision's rules, each with its limits). */
export type OwnerCodePurpose = 'password_reset' | 'center_reset';
export const isOwnerCodePurpose = (p: OtpPurpose): p is OwnerCodePurpose => p === 'password_reset' || p === 'center_reset';

/** The hourly limits, the cooldown and the tries of an owner code purpose. */
export interface OwnerCodeLimits {
  perPhonePerHour: number;
  perIpPerHour: number;
  perCenterPerHour: number;
  resendCooldownSec: number;
  maxAttempts: number;
}
export const ownerCodeLimits = (purpose: OwnerCodePurpose): OwnerCodeLimits => (purpose === 'center_reset' ? CENTER_RESET_LIMITS : OWNER_RESET_LIMITS);

/** «نسيت كلمة المرور؟» (purpose `password_reset`): what the DB counted for one request, every request alike. */
export interface OwnerResetCounts {
  /** requests for this number on this center in the last hour */
  phoneHour: number;
  /** the newest request for this number on this center (the cooldown), or null */
  lastSentAt: Date | null;
  /** requests from this address in the last hour, every center */
  ipHour: number;
  /** requests on this center in the last hour, every number */
  centerHour: number;
}

export type OwnerResetDecision =
  | { ok: true; /** Odoo's channel order: SMS first, WhatsApp first for a repeat within the hour (as signup's resend) */ prefer: OtpPrefer }
  | { ok: false; code: 'otp_rate_limited' }
  | { ok: false; code: 'otp_resend_too_soon'; retryAfterSec: number };

/**
 * May one more owner code (a password reset, by default; a center reset with CENTER_RESET_LIMITS) be requested now? The
 * hourly limits first, then the cooldown.
 */
export function ownerResetSendDecision(c: OwnerResetCounts, now: Date = new Date(), limits: OwnerCodeLimits = OWNER_RESET_LIMITS): OwnerResetDecision {
  if (c.phoneHour >= limits.perPhonePerHour || c.ipHour >= limits.perIpPerHour || c.centerHour >= limits.perCenterPerHour) {
    return { ok: false, code: 'otp_rate_limited' };
  }
  const wait = resendWaitSec(c.lastSentAt, now, limits.resendCooldownSec);
  if (wait > 0) return { ok: false, code: 'otp_resend_too_soon', retryAfterSec: wait };
  return { ok: true, prefer: c.phoneHour > 0 ? 'whatsapp_first' : 'sms_first' };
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
