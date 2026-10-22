/**
 * «ECMS Pro» — the mobile app's request bodies (zod), split out of mobile.ts so the constants there stay zod-free (an
 * import of MOBILE_LIMITS or DEVICE_ID_RE must not pull zod into the app's initial chunk). The API validates with these
 * (ZodPipe); the app reuses them and the types. This file is the lead's (step 0), like mobile.ts.
 */
import { z } from 'zod';
import { DEVICE_ID_RE, MOBILE_LIMITS, MOBILE_PLATFORMS, MOBILE_REFRESH_TOKEN_RE, SEMVER_RE, normalizePairingCode } from './mobile.js';
import { PortalLinkSchema, PortalOtpRequestSchema, PortalOtpVerifySchema, portalPhoneSchema } from './portal-schemas.js';

const deviceId = z.string().regex(DEVICE_ID_RE);
const semver = z.string().regex(SEMVER_RE);
const refreshToken = z.string().regex(MOBILE_REFRESH_TOKEN_RE);

/** The app's device facts, sent at sign-in (login, verify, link, code, pair). `label` = manufacturer and model. */
export const DeviceInfoSchema = z.object({
  id: deviceId,
  platform: z.enum(MOBILE_PLATFORMS),
  appVersion: semver,
  build: z.number().int().min(0).max(999_999_999),
  osVersion: z.string().trim().min(1).max(32).regex(/^[0-9A-Za-z._ -]+$/),
  label: z.string().trim().max(MOBILE_LIMITS.deviceLabelMax).regex(/^[^\p{Cc}\p{Cf}<>]*$/u).optional(),
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

/** POST MOBILE_PATHS.staff.login — AuthService.login's rules (lockout, the dummy hash); a kiosk-only account → 409 pairing_required. */
export const MobileLoginSchema = z.object({
  login: z.string().trim().min(1, { error: 'required' }).max(200),
  password: z.string().min(1, { error: 'required' }).max(200),
  device: DeviceInfoSchema,
});
export type MobileLoginRequest = z.infer<typeof MobileLoginSchema>;

/** POST MOBILE_PATHS.{staff,portal}.refresh — the body token + the slot's device id (another id → 401 device_mismatch, the family revoked). */
export const MobileRefreshSchema = z.object({ refreshToken, deviceId });
export type MobileRefreshRequest = z.infer<typeof MobileRefreshSchema>;
/** POST MOBILE_PATHS.{staff,portal}.logout → 204 (the family and the device revoked, the push token cleared). */
export const MobileLogoutSchema = MobileRefreshSchema;
export type MobileLogoutRequest = MobileRefreshRequest;

/** POST MOBILE_PATHS.portal.request — PortalOtpRequest; the device comes from X-ECMS-Device (the limits count per device, §2.11). */
export const MobilePortalOtpRequestSchema = PortalOtpRequestSchema;
export type MobilePortalOtpRequest = z.infer<typeof MobilePortalOtpRequestSchema>;
/** POST MOBILE_PATHS.portal.verify — PortalOtpVerifyRequest + the device. */
export const MobilePortalVerifySchema = PortalOtpVerifySchema.extend({ device: DeviceInfoSchema });
export type MobilePortalVerifyRequest = z.infer<typeof MobilePortalVerifySchema>;
/** POST MOBILE_PATHS.portal.link — a staff login link opened as an App Link (`#t=`) + the device. */
export const MobilePortalLinkSchema = PortalLinkSchema.extend({ device: DeviceInfoSchema });
export type MobilePortalLinkRequest = z.infer<typeof MobilePortalLinkSchema>;
/**
 * POST MOBILE_PATHS.portal.code (= LEARN_SIGN_IN_PATHS.mobileCode, Phase 9 D24) — a student's center-issued code + PIN
 * (Phase 9 PortalCodeSignInRequest, the same checks, locks and timing floor as `/api/portal/auth/code`) + the device.
 */
export const MobilePortalCodeSchema = z.object({
  code: z.string().trim().min(1).max(40),
  pin: z.string().max(16),
  lang: z.enum(['ar', 'en']).optional(),
  device: DeviceInfoSchema,
});
export type MobilePortalCodeRequest = z.infer<typeof MobilePortalCodeSchema>;

/** POST MOBILE_PATHS.staff.pair — the code from the pairing QR (only the in-app scanner reads it) + the tablet. */
export const KioskPairSchema = z.object({
  code: z.string().max(40).transform((v, c) => {
    const code = normalizePairingCode(v);
    if (!code) {
      c.addIssue({ code: 'custom', message: 'pairing_invalid' });
      return z.NEVER;
    }
    return code;
  }),
  device: DeviceInfoSchema,
});
export type KioskPairRequest = z.input<typeof KioskPairSchema>;

/**
 * PUT DEVICE_PATHS.currentPush (staff) / PORTAL_APP_PATHS.devicePush (portal) — app tokens only (a web token → 403
 * forbidden): the install's FCM token (null = forget it), the device's switch, the language of the OS-rendered text.
 */
export const PushRegisterSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_:-]+$/).min(20).max(MOBILE_LIMITS.push.tokenMax).nullable(),
  enabled: z.boolean(),
  lang: z.enum(['ar', 'en']),
});
export type PushRegisterRequest = z.infer<typeof PushRegisterSchema>;

/** POST PORTAL_APP_PATHS.erase — «حذف حسابي في البوابة» (Apple 5.1.1(v)): the caller's own identity, sessions, devices, notifications and attempts. */
export const PortalSelfEraseSchema = z.object({ confirm: z.literal(true) });
export type PortalSelfEraseRequest = z.infer<typeof PortalSelfEraseSchema>;

/** GET MOBILE_PATHS.publicApp.version?platform&version&build (any host, public, cached 5 minutes). */
export const AppVersionQuerySchema = z.object({
  platform: z.enum(MOBILE_PLATFORMS),
  version: semver,
  build: z.coerce.number().int().min(0).max(999_999_999).optional(),
});
export type AppVersionQuery = z.input<typeof AppVersionQuerySchema>;

/** POST MOBILE_PATHS.publicApp.findCenterStart (marketing host): the same answer and timing for every phone (OTP purpose `app_find_center`). */
export const AppFindCenterStartSchema = z.object({ phone: portalPhoneSchema, lang: z.enum(['ar', 'en']) });
export type AppFindCenterStartRequest = z.input<typeof AppFindCenterStartSchema>;

export const AppFindCenterVerifySchema = z.object({ challengeId: z.string().regex(/^[0-9a-f-]{36}$/i), code: z.string().regex(/^\d{6}$/) });
export type AppFindCenterVerifyRequest = z.infer<typeof AppFindCenterVerifySchema>;

/** GET|PUT PORTAL_APP_PATHS.pushPrefs — the full object (a stored `{}` reads as the defaults: portalPushPrefs()). */
export const PortalPushPrefsSchema = z.object({
  attendance: z.boolean(), exams: z.boolean(), schedule: z.boolean(), money: z.boolean(), arrived: z.boolean(),
}).strict();
