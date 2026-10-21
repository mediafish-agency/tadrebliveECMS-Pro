/**
 * «ECMS Pro» — the mobile app (Phase 8 step 0, `p8-0`; docs/PHASE8-APPS-PLAN.md §2, §4; docs/CONTRACTS.md «Phase 8 —
 * step 0»). ONE Ionic + Capacitor app for center staff (the kiosk tablet is a staff mode), guardians and students. Plain
 * TS + zod, any chunk: the API validates request bodies with these schemas (ZodPipe), the app reuses them and the types.
 *
 * EVERYTHING SHIPS OFF (D12). The platform setting `apps` (platform-settings.ts AppsSettingsSchema) lists no center by
 * default, and while it does not list a center:
 *   - every `@MobileApi()` route of that center answers 404 `mobile_disabled` (auth/guards/mobile-gate.guard.ts);
 *   - its boot carries neither `app` nor `primaryHost` (byte for byte the answer before Phase 8);
 *   - CORS allows no new origin on its host (the app origins are allowed only where `apps.mobile` lists the center).
 * Clearing the setting closes the app everywhere at once (the guards' live check, settings cached ≤ 60 s per process).
 *
 * Paths: mobile-routes.ts (lazy constants, NOT in routes.ts `API`); test ids: mobile-testids.ts (lazy, NOT in `TID`).
 * This file is the lead's (step 0): a WP that needs a change asks the lead with the exact diff.
 */
import { z } from 'zod';
import type { AuthResponse } from './api.js';
import type { OtpChallengeInfo } from './commerce.js';
import type { L, Lang } from './i18n.js';
import type { PortalAuthResponse } from './portal.js';
import { PortalLinkSchema, PortalOtpRequestSchema, PortalOtpVerifySchema, portalPhoneSchema } from './portal-schemas.js';

/* ------------------------------------------------------------------ availability (the platform setting `apps`) */

/** Platform setting `apps` (platform-settings.ts AppsSettingsSchema; console «التطبيقات»). Default: nothing on. */
export interface AppsPlatformSetting {
  /** the pilot list: the app (staff, kiosk, portal) works only for these centers (or every center) */
  mobile: { allCenters: boolean; tenantIds: number[] };
  /** push notifications (FCM) — and a center must also be listed in `mobile` */
  push: boolean;
  /** the cross-center phone directory of «نسيت عنوان المركز؟» (optional WP P8-A5; needs the DPIA update + the owner's and the lawyer's yes) */
  directory: boolean;
}

/** The app exists for this center (`apps.mobile` lists it). */
export const appsMobileFor = (s: Pick<AppsPlatformSetting, 'mobile'>, tenantId: number): boolean =>
  s.mobile.allCenters || s.mobile.tenantIds.includes(tenantId);
/** The app exists for at least one center: the marketing host's `/api/public/app/*` @MobileApi routes answer only then. */
export const appsAnyMobile = (s: Pick<AppsPlatformSetting, 'mobile'>): boolean => s.mobile.allCenters || s.mobile.tenantIds.length > 0;
/** Push is on for this center (listed + `apps.push`). */
export const appsPushFor = (s: Pick<AppsPlatformSetting, 'mobile' | 'push'>, tenantId: number): boolean => s.push && appsMobileFor(s, tenantId);

/**
 * BootResponse.app (center hosts): ABSENT while `apps.mobile` does not list the center — the boot is then byte for byte
 * the one before Phase 8 (and so is `primaryHost`, sent only together with it). Present: `mobile` (always true), `push`.
 */
export interface AppBootFlags {
  mobile: true;
  push: boolean;
}
export function appBootFlags(s: AppsPlatformSetting, tenantId: number): AppBootFlags | undefined {
  return appsMobileFor(s, tenantId) ? { mobile: true, push: appsPushFor(s, tenantId) } : undefined;
}

/* ------------------------------------------------------------------ the app's identity */

/** The store / bundle id (permanent once uploaded; owner item §10). The desktop keeps `live.tadreb.ecms`. */
export const MOBILE_APP_ID = 'live.tadreb.ecms.app';
export const MOBILE_APP_NAME = 'ECMS Pro';
/** `ecmspro://center?h=<host>`: only the web's «افتح في التطبيق» button; it NEVER carries a token (§2.8). */
export const MOBILE_APP_SCHEME = 'ecmspro';
export const mobileSchemeUrl = (host: string): string => `${MOBILE_APP_SCHEME}://center?h=${encodeURIComponent(host)}`;

/* ------------------------------------------------------------------ origins, headers, versions (§2.1, §2.6) */

/** The two WebView origins of a Capacitor app (iOS, Android `androidScheme: 'https'`). Every Capacitor app shares them: Origin proves nothing (D6). */
export const MOBILE_APP_ORIGINS = ['capacitor://localhost', 'https://localhost'] as const;
/** `ECMS-App/<semver> (<ios|android> <os version>; <build>)` — required on every @MobileApi route (400 mobile_client_required). */
export const MOBILE_CLIENT_HEADER = 'X-ECMS-Client';
/** The slot's device id (a UUID v4, per center and kind): the server stores only its sha256. Never logged. */
export const DEVICE_HEADER = 'X-ECMS-Device';
/** CORS (A1, core/http/cors.ts): the request headers the app may send. */
export const MOBILE_CORS_ALLOW_HEADERS = [
  'Authorization', 'Content-Type', 'Accept-Language', MOBILE_CLIENT_HEADER, DEVICE_HEADER, 'Idempotency-Key', 'If-Match', 'Last-Event-ID',
] as const;
export const MOBILE_CORS_EXPOSE_HEADERS = ['ETag', 'Retry-After', 'Content-Disposition', 'X-Request-Id'] as const;
export const MOBILE_CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const MOBILE_CORS_MAX_AGE_SEC = 600;

export const MOBILE_PLATFORMS = ['ios', 'android'] as const;
export type MobilePlatform = (typeof MOBILE_PLATFORMS)[number];

/** `major.minor.patch` (no pre-release: the stores take plain numbers). */
export const SEMVER_RE = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,3})$/;
export const isSemver = (v: unknown): v is string => typeof v === 'string' && SEMVER_RE.test(v);
/** -1, 0, 1 (both must be SEMVER_RE). */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export const MOBILE_CLIENT_RE = /^ECMS-App\/((?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,3})) \((ios|android) ([0-9A-Za-z._-]{1,32}); (\d{1,9})\)$/;
export interface MobileClient {
  version: string;
  platform: MobilePlatform;
  osVersion: string;
  build: number;
}
/** The X-ECMS-Client header, or null when absent / malformed (≤ 120 characters read). */
export function parseMobileClient(header: string | null | undefined): MobileClient | null {
  if (typeof header !== 'string' || header.length > 120) return null;
  const m = MOBILE_CLIENT_RE.exec(header);
  return m ? { version: m[1]!, platform: m[2] as MobilePlatform, osVersion: m[3]!, build: Number(m[4]) } : null;
}
export const formatMobileClient = (c: MobileClient): string => `ECMS-App/${c.version} (${c.platform} ${c.osVersion}; ${c.build})`;

/** A slot's device id: a lowercase UUID v4 (crypto.randomUUID()). */
export const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** A body refresh token: 32 random bytes, base64url (auth/refresh-tokens.ts newRefreshToken). */
export const MOBILE_REFRESH_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/* ------------------------------------------------------------------ sessions (§2.1) */

/**
 * JWT audience of an APP access token: staff `m:t:<tenantId>` (kiosk included), portal `m:p:<tenantId>`. Claims
 * `{sub, aud, ver, fam, dev}` (MobileAccessClaims). The web's `t:<id>` / `p:<id>` stay exactly as they are; a guard that
 * accepts `m:*` checks the family AND the device live on every call (revocation at once, D5).
 */
export const mobileAudience = (kind: 'staff' | 'portal', tenantId: number): string => `m:${kind === 'staff' ? 't' : 'p'}:${tenantId}`;
export interface MobileAccessClaims {
  sub: number;
  aud: string;
  /** the subject's token_version */
  ver: number;
  /** the refresh family */
  fam: string;
  /** the device's PUBLIC id (staff_devices / portal_devices.public_id) */
  dev: string;
}

export const DEVICE_MODES = ['staff', 'kiosk'] as const;
export type DeviceMode = (typeof DEVICE_MODES)[number];

/**
 * Why a device row ended (`staff_devices` / `portal_devices.revoke_reason`, a CHECK in tenant 0018). The §2.4 matrix:
 *   logout   the app signed out              others    «تسجيل الخروج من الأجهزة الأخرى»
 *   admin    revoked from «الأجهزة» by staff  password  a password change or reset (staff)
 *   deactivated  the user deactivated         token_version  a token_version bump
 *   cap      the live-device cap's LRU         reuse     refresh reuse outside the grace (theft signal)
 *   mismatch a refresh from another device id (401 device_mismatch)
 *   expired  the absolute cap (hard_expires_at) unlisted  the center left `apps.mobile`
 *   replaced a new sign-in of the same device  portal_off  the portal closed for the center (portal)
 *   identity the identity disabled / its token_version bumped (portal)   erase  «حذف حسابي في البوابة» / the staff erase (portal)
 */
export const DEVICE_REVOKE_REASONS = [
  'logout', 'others', 'admin', 'password', 'deactivated', 'token_version', 'cap', 'reuse', 'mismatch', 'expired', 'unlisted', 'replaced',
  'portal_off', 'identity', 'erase',
] as const;
export type DeviceRevokeReason = (typeof DEVICE_REVOKE_REASONS)[number];

/**
 * Every number of §2.1 and §2.11 (and the app-side numbers of §4). The web's limits are unchanged (PORTAL_LIMITS,
 * OTP_LIMITS); an app request is recognised by a VALID X-ECMS-Client header plus X-ECMS-Device. The device id is chosen
 * by the client, so every per-device counter has a higher per-IP ceiling beside it (rotating ids from one network buys
 * at most the IP ceiling); the per-phone limits and the center's daily cap stay the real cost guards.
 */
export const MOBILE_LIMITS = {
  /** the access token (memory only in the app) */
  accessTtlSec: 15 * 60,
  /** staff app devices: 30 days sliding, 180 days absolute (`staff_devices.hard_expires_at`), at most 5 live per user (the least recently seen is revoked: `cap`) */
  staff: { refreshTtlDays: 30, hardCapDays: 180, maxLiveDevices: 5 },
  /** paired kiosk tablets: 365 days absolute, at most 20 live per kiosk user */
  kiosk: { refreshTtlDays: 30, hardCapDays: 365, maxLiveDevices: 20 },
  /** portal app devices: 60 days sliding, 180 days absolute; the 5 families per identity (PORTAL_LIMITS.maxSessionsPerIdentity) count web + app together */
  portal: { refreshTtlDays: 60, hardCapDays: 180 },
  /** the reuse grace of a body refresh, with ONE live row per family (RefreshTokens `{reuseGraceMs, singleLive}`): a lost answer and its retry never end the session */
  reuseGraceMs: 120_000,
  /** the global throttler for app requests: per host + IP + device, and the named throttler `ip` per host + IP */
  throttle: { perDevicePerMin: 300, perIpPerMin: 1200 },
  /** POST …/auth/mobile/login (and pair): per device, per IP */
  staffLogin: { perDevicePerMin: 10, perIpPerMin: 40 },
  /** POST …/mobile/refresh (staff and portal) */
  refresh: { perDevicePerMin: 30, perIpPerMin: 600 },
  /**
   * the portal's codes requested from the app (the web's per (number, address) windows become per (number, device);
   * per number 12 a day stays OTP_LIMITS.perPhonePerDayPortal):
   *   3 / 15 min and 6 / day per (number, device); 120 / hour per address (the web: 60); a center's daily budget share
   *   5 a day per device AND 30 a day per address (the web: 10 per address)
   */
  portalOtp: { perPhoneDevicePer15Min: 3, perPhoneDevicePerDay: 6, perIpPerHour: 120, perDevicePerDayCenter: 5, perIpPerDayCenter: 30 },
  /** the portal's sign-in locks for app requests: (number, device) 10 failures an hour, a device 30, an address 120 → locked 60 minutes */
  portalLock: { phoneDeviceFailuresPerHour: 10, deviceFailuresPerHour: 30, ipFailuresPerHour: 120, lockMinutes: 60 },
  /** kiosk pairing: a code lives 10 minutes, one use; 10 tries a minute per address; 5 failed checks of one pairing end it */
  pairing: { codeTtlMin: 10, perIpPerMin: 10, failuresPerPairing: 5 },
  /** DeviceInfo.label (manufacturer and model) */
  deviceLabelMax: 60,
  /** the `apps` setting's cache in each API process (the guards' center check) */
  settingsCacheSec: 60,
  /** GET …/public/app/version: cached this long (the answer and Cache-Control) */
  versionCacheSec: 300,
  /** push (A3): the FCM HTTP v1 sender and its outbox */
  push: {
    sendTimeoutMs: 10_000, inFlightPerProcess: 4, maxAttempts: 5, wakeDebounceMs: 500, sweepSec: 60, oauthRefreshBeforeSec: 300,
    /** a portal row due in these Cairo hours waits until `to` */
    portalQuietHours: { from: '22:00', to: '07:00' },
    /** an FCM registration token's longest accepted length */
    tokenMax: 4096,
  },
  /** retention (the existing daily jobs): revoked devices 30 days, terminal outbox rows 7, portal notifications 90, used / expired pairings 7 */
  retention: { revokedDevicesDays: 30, outboxTerminalDays: 7, portalNotificationsDays: 90, pairingsDays: 7 },
  /** GET …/portal/notifications page size (and its max) */
  portalNotificationsPage: 30,
  /** the app itself (M1–M4) */
  app: {
    slotsMax: 10, updateResumeCheckMin: 15, lockAfterBackgroundMin: 5, lockMaxFailures: 3, cacheMaxDays: 7, cacheMaxBytesPerSlot: 2 * 1024 * 1024,
    scanDedupeMs: 1500, kioskExitPinDigits: 6, kioskExitHoldSec: 3, kioskExitFailures: 5, kioskExitLockMin: 15,
  },
} as const;

/* ------------------------------------------------------------------ kiosk pairing (§2.5) */

/** Crockford base32 (no I, L, O, U). A code is 16 characters = 80 bits, shown once (and in the QR). */
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_RE = /^[0-9A-HJKMNP-TV-Z]{16}$/;
/** What a person typed → the canonical code (upper case; spaces / hyphens dropped; I L → 1, O → 0), or null. */
export function normalizePairingCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const c = input.toUpperCase().replace(/[\s-]+/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return PAIRING_CODE_RE.test(c) ? c : null;
}
/** `XXXX-XXXX-XXXX-XXXX` for display (the API answers the bare code). */
export const formatPairingCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');
/** The pairing QR's URL: on the center's PRIMARY host, the code in the fragment (never sent to a server by a browser). */
export const pairingUrl = (primaryHost: string, code: string): string => `https://${primaryHost}/app/pair#c=${code}`;

/* ------------------------------------------------------------------ request bodies (zod) */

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

/* ------------------------------------------------------------------ answers */

/** login / refresh / pair (staff). `refreshExpiresAt` = the sooner of the sliding expiry and the device's absolute cap. */
export interface MobileAuthResponse extends AuthResponse {
  refreshToken: string;
  /** ISO */
  refreshExpiresAt: string;
  device: { id: string; mode: DeviceMode };
}
/** verify / link / code / refresh (portal). */
export interface MobilePortalAuthResponse extends PortalAuthResponse {
  refreshToken: string;
  /** ISO */
  refreshExpiresAt: string;
  device: { id: string };
}

/** POST DEVICE_PATHS.kioskPairing(userId) (users:manage; a user that is not kiosk-only → 409 pairing_not_kiosk). Shown once. */
export interface KioskPairingCreateResponse {
  /** PAIRING_CODE_RE (16 characters; display it with formatPairingCode) */
  code: string;
  /** pairingUrl(primaryHost, code) — the QR's content (lean-qr) */
  url: string;
  /** ISO, 10 minutes after creation */
  expiresAt: string;
}

/**
 * GET DEVICE_PATHS.mine / DEVICE_PATHS.user(id) — «الأجهزة»: one row per live web session family («متصفح») and per live
 * app device, newest use first. Never a token, a device id or its hash.
 */
export interface StaffDeviceDto {
  /** an app device's public id, or `web:<user_sessions.id>` (the family's newest row) — what DELETE takes */
  id: string;
  kind: 'web' | 'app';
  /** app: manufacturer and model (DeviceInfo.label); web: null («متصفح») */
  label: string | null;
  platform: MobilePlatform | null;
  appVersion: string | null;
  mode: DeviceMode | null;
  /** app: a push token is registered AND the device's switch is on */
  push: boolean;
  /** ISO */
  createdAt: string;
  lastSeenAt: string | null;
  /** the caller's own session / device */
  current: boolean;
}

/* ------------------------------------------------------------------ app version (§2.10) */

/** Platform setting `app_release` (platform-settings.ts AppReleaseSettingsSchema; console «التطبيقات»). */
export interface AppReleasePlatform {
  latest: string | null;
  min: string | null;
  /** below this → `soft`; null = below `latest` */
  soft: string | null;
  storeUrl: string | null;
}
export interface AppReleaseSetting {
  android: AppReleasePlatform;
  ios: AppReleasePlatform;
  notes: L | null;
}
/** The only store hosts a `storeUrl` may point at (https). */
export const APP_STORE_HOSTS: Readonly<Record<MobilePlatform, string>> = { android: 'play.google.com', ios: 'apps.apple.com' };
/** `https://<the platform's store host>/…` exactly: no userinfo, no port, no other host, no whitespace / `@` / `\\` / fragment. */
export function isStoreUrl(platform: MobilePlatform, url: string): boolean {
  const host = APP_STORE_HOSTS[platform].replace(/\./g, '\\.');
  return typeof url === 'string' && url.length <= 300 && new RegExp(`^https://${host}/[^\\s@\\\\#]*$`).test(url);
}

export const APP_VERSION_STATUSES = ['ok', 'soft', 'force'] as const;
export type AppVersionStatus = (typeof APP_VERSION_STATUSES)[number];
/**
 * `force` below `min`; `soft` below `soft` (or `latest` when `soft` is null); else `ok`. Anything missing or malformed →
 * `ok` (an outage or a typo must never lock users out: the moodleapp lesson).
 */
export function appVersionStatus(rel: AppReleasePlatform | null | undefined, version: string): AppVersionStatus {
  if (!rel || !isSemver(version)) return 'ok';
  if (isSemver(rel.min) && compareSemver(version, rel.min) < 0) return 'force';
  const softAt = rel.soft ?? rel.latest;
  if (isSemver(softAt) && compareSemver(version, softAt) < 0) return 'soft';
  return 'ok';
}

/** GET MOBILE_PATHS.publicApp.version?platform&version&build (any host, public, cached 5 minutes). */
export const AppVersionQuerySchema = z.object({
  platform: z.enum(MOBILE_PLATFORMS),
  version: semver,
  build: z.coerce.number().int().min(0).max(999_999_999).optional(),
});
export type AppVersionQuery = z.input<typeof AppVersionQuerySchema>;
export interface AppVersionDto {
  status: AppVersionStatus;
  latest: string | null;
  min: string | null;
  storeUrl: string | null;
  notes?: L;
}

/* ------------------------------------------------------------------ discovery: «نسيت عنوان المركز؟» (§2.8) */

/** POST MOBILE_PATHS.publicApp.findCenterStart (marketing host): the same answer and timing for every phone (OTP purpose `app_find_center`). */
export const AppFindCenterStartSchema = z.object({ phone: portalPhoneSchema, lang: z.enum(['ar', 'en']) });
export type AppFindCenterStartRequest = z.input<typeof AppFindCenterStartSchema>;
export interface AppFindCenterStartResponse {
  challengeId: string;
  otp: OtpChallengeInfo;
}
export const AppFindCenterVerifySchema = z.object({ challengeId: z.string().regex(/^[0-9a-f-]{36}$/i), code: z.string().regex(/^\d{6}$/) });
export type AppFindCenterVerifyRequest = z.infer<typeof AppFindCenterVerifySchema>;
export const APP_FOUND_ROLES = ['owner', 'staff', 'guardian', 'student'] as const;
export type AppFoundRole = (typeof APP_FOUND_ROLES)[number];
/** Without the directory (`apps.directory` false): only the centers the phone OWNS (today's find-center rule). It only suggests: each center's own sign-in decides. */
export interface AppFoundCenter {
  slug: string;
  primaryHost: string;
  nameAr: string;
  nameEn: string | null;
  roles: AppFoundRole[];
}
export interface AppFindCenterVerifyResponse {
  centers: AppFoundCenter[];
}

/* ------------------------------------------------------------------ push (§2.9) */

/** Android notification channels (created by the app at startup with localized names; the payload names one). */
export const PUSH_CHANNELS = ['ecms_attendance', 'ecms_money', 'ecms_groups', 'ecms_chat', 'ecms_system', 'ecms_portal'] as const;
export type PushChannel = (typeof PUSH_CHANNELS)[number];

/**
 * Where a tap goes (`PushData.r`): the app's push-router (M1, core/push/push-router.ts) maps each key to a screen of the
 * slot `PushData.s` names; an unknown key opens that slot's notifications list. `id` / `sid` as PushData says.
 */
export const PUSH_ROUTES = {
  /** staff: the notifications list (`id` = the notification, highlighted) */
  notifications: { target: 'staff', uses: ['id'] },
  /** staff: «الحضور» (the notification's ref opens the session's sheet) */
  attendance: { target: 'staff', uses: ['id'] },
  /** staff: «التذكيرات» (the overdue digest) */
  reminders: { target: 'staff', uses: ['id'] },
  /** staff: a WhatsApp conversation (`id` = the conversation id) */
  chat: { target: 'staff', uses: ['id'] },
  /** portal: the notifications list (`id` = the portal notification) */
  'p.notifications': { target: 'portal', uses: ['id', 'sid'] },
  /** portal: the student's attendance */
  'p.attendance': { target: 'portal', uses: ['id', 'sid'] },
  /** portal: the student's marks and results */
  'p.results': { target: 'portal', uses: ['id', 'sid'] },
  /** portal: the student's schedule */
  'p.schedule': { target: 'portal', uses: ['id', 'sid'] },
  /** portal: the student's fees and receipts */
  'p.receipts': { target: 'portal', uses: ['id', 'sid'] },
} as const satisfies Record<string, { target: 'staff' | 'portal'; uses: readonly ('id' | 'sid')[] }>;
export type PushRouteKey = keyof typeof PUSH_ROUTES;

export interface PushKindDef {
  channel: PushChannel;
  /** the outbox row's TTL = FCM `android.ttl` = `apns-expiration` − now (chat 1 h, attendance 6 h, others 24 h) */
  ttlSec: number;
  route: PushRouteKey;
  priority: 'high' | 'normal';
}
const H = 3600;

/**
 * Staff kinds that also push (A3: `bus.ts notify()` → pushHooks.staffDelivered — one outbox row per receipt × the user's
 * live, push-enabled app devices; the user's notificationPrefs.muted applies). Every other NotifKind stays in-app only
 * (`payment.collected`, `billing.monthly_ran`, `import.done`, …). `chat.inbound` is push-only (chat-live.ts's inbound
 * hook: the assigned agent, else every canReadChat user — never teacher-limited; collapse_key `chat:<conversationId>`).
 */
export const STAFF_PUSH_KINDS = {
  'attendance.not_taken': { channel: 'ecms_attendance', ttlSec: 6 * H, route: 'attendance', priority: 'normal' },
  'attendance.absences': { channel: 'ecms_attendance', ttlSec: 6 * H, route: 'attendance', priority: 'normal' },
  'session.cancelled': { channel: 'ecms_groups', ttlSec: 24 * H, route: 'attendance', priority: 'normal' },
  'session.moved': { channel: 'ecms_groups', ttlSec: 24 * H, route: 'attendance', priority: 'normal' },
  'session.substitute': { channel: 'ecms_groups', ttlSec: 24 * H, route: 'attendance', priority: 'normal' },
  'group.full': { channel: 'ecms_groups', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'payment.voided': { channel: 'ecms_money', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'payment.refunded': { channel: 'ecms_money', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'dues.overdue_digest': { channel: 'ecms_money', ttlSec: 24 * H, route: 'reminders', priority: 'normal' },
  'inquiry.new': { channel: 'ecms_system', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'whatsapp.paused': { channel: 'ecms_system', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'whatsapp.template_rejected': { channel: 'ecms_system', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'import.failed': { channel: 'ecms_system', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  announcement: { channel: 'ecms_system', ttlSec: 24 * H, route: 'notifications', priority: 'normal' },
  'chat.inbound': { channel: 'ecms_chat', ttlSec: 1 * H, route: 'chat', priority: 'high' },
} as const satisfies Record<string, PushKindDef>;
export type StaffPushKind = keyof typeof STAFF_PUSH_KINDS;

/** The guardian's push preferences (`portal_identities.push_prefs`; «الإشعارات» in the app's «المزيد»). `arrived` is off by default. */
export interface PortalPushPrefs {
  attendance: boolean;
  exams: boolean;
  schedule: boolean;
  money: boolean;
  arrived: boolean;
}
export const DEFAULT_PORTAL_PUSH_PREFS: Readonly<PortalPushPrefs> = { attendance: true, exams: true, schedule: true, money: true, arrived: false };
/** GET|PUT PORTAL_APP_PATHS.pushPrefs — the full object (a stored `{}` reads as the defaults: portalPushPrefs()). */
export const PortalPushPrefsSchema = z.object({
  attendance: z.boolean(), exams: z.boolean(), schedule: z.boolean(), money: z.boolean(), arrived: z.boolean(),
}).strict();
/** The stored jsonb (any shape) → the full prefs (unknown keys dropped, missing ones defaulted). */
export function portalPushPrefs(stored: unknown): PortalPushPrefs {
  const o = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  const pick = (k: keyof PortalPushPrefs): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_PORTAL_PUSH_PREFS[k]);
  return { attendance: pick('attendance'), exams: pick('exams'), schedule: pick('schedule'), money: pick('money'), arrived: pick('arrived') };
}

export interface PortalPushKindDef extends PushKindDef {
  /** the PortalPushPrefs switch that mutes it */
  pref: keyof PortalPushPrefs;
}
/**
 * Portal kinds (A3, modules/push/portal-events.ts; each event writes one `portal_notifications` row per identity that
 * follows the student and one outbox row per live, push-enabled portal device). A no-op unless `apps.push`, the
 * center listed in `apps.mobile`, and the portal OPEN. Every row is re-checked at send (§2.9); portal rows due in the
 * quiet hours (22:00–07:00 Cairo) wait until 07:00.
 */
export const PORTAL_PUSH_KINDS = {
  'attendance.absent': { channel: 'ecms_portal', ttlSec: 6 * H, route: 'p.attendance', priority: 'high', pref: 'attendance' },
  'attendance.late': { channel: 'ecms_portal', ttlSec: 6 * H, route: 'p.attendance', priority: 'high', pref: 'attendance' },
  'attendance.arrived': { channel: 'ecms_portal', ttlSec: 6 * H, route: 'p.attendance', priority: 'high', pref: 'arrived' },
  'exam.results_published': { channel: 'ecms_portal', ttlSec: 24 * H, route: 'p.results', priority: 'normal', pref: 'exams' },
  'session.cancelled': { channel: 'ecms_portal', ttlSec: 24 * H, route: 'p.schedule', priority: 'normal', pref: 'schedule' },
  'session.moved': { channel: 'ecms_portal', ttlSec: 24 * H, route: 'p.schedule', priority: 'normal', pref: 'schedule' },
  'payment.recorded': { channel: 'ecms_portal', ttlSec: 24 * H, route: 'p.receipts', priority: 'normal', pref: 'money' },
} as const satisfies Record<string, PortalPushKindDef>;
export type PortalPushKind = keyof typeof PORTAL_PUSH_KINDS;
export const PORTAL_PUSH_KIND_LIST = Object.keys(PORTAL_PUSH_KINDS) as PortalPushKind[];

export const isStaffPushKind = (k: string): k is StaffPushKind => Object.prototype.hasOwnProperty.call(STAFF_PUSH_KINDS, k);
export const isPortalPushKind = (k: string): k is PortalPushKind => Object.prototype.hasOwnProperty.call(PORTAL_PUSH_KINDS, k);

/**
 * The OS-rendered text's keys (`title_loc_key` / `body_loc_key` on Android = string resources, `title-loc-key` /
 * `loc-key` on iOS = Localizable.strings): `push_s_<kind>_t|b` (staff) and `push_p_<kind>_t|b` (portal), the kind's dots
 * → underscores (an Android resource name is `[a-z][a-z0-9_]*`; the two prefixes keep a staff and a portal kind of the
 * same name apart, e.g. `session.cancelled`). scripts/mobile/native-strings.mjs writes them for EVERY kind in both
 * languages (a spec fails on a missing one).
 */
export const pushLocKey = (target: 'staff' | 'portal', kind: string, part: 't' | 'b'): string =>
  `push_${target === 'staff' ? 's' : 'p'}_${kind.replace(/[^a-z0-9]+/g, '_')}_${part}`;

/**
 * FCM `message.data` (every value a string). `v` the payload version ("1"); `s` the device's PUBLIC id (routes the tap to
 * the right slot; also the APNs `thread-id`); `k` the kind; `r` the route; `id` the notification id (chat: the
 * conversation id; portal: the portal_notifications id); `sid` the student id (portal). Internal integers only: they mean
 * something only with a valid session of that center. NO text, names, amounts, phones, codes or URLs (§2.9).
 */
export interface PushData {
  v: '1';
  s: string;
  k: string;
  r: PushRouteKey;
  id?: string;
  sid?: string;
}

/** Keys whose values may hold digit runs (ids, TTLs, expiries, collapse keys, the device id, the token itself). */
const PUSH_NUMERIC_KEYS = new Set(['token', 's', 'id', 'sid', 'thread-id', 'ttl', 'apns-expiration', 'apns-priority', 'collapse_key', 'apns-collapse-id', 'tag', 'v']);
/**
 * Payload privacy (§7, A3's fake-fcm spec): the paths of an FCM `message` that break the rule — Arabic letters anywhere,
 * `+20` or `@` anywhere, a run of 4+ digits outside the id / ttl / expiry / collapse fields, and any literal `title` /
 * `body` (only loc-keys may name text). [] = clean.
 */
export function pushPrivacyViolations(message: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, path: string, key: string): void => {
    if (typeof v === 'string') {
      if (/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(v)) out.push(`${path}: arabic`);
      if (v.includes('+20') || v.includes('@')) out.push(`${path}: contact`);
      if (/\d{4,}/.test(v) && !PUSH_NUMERIC_KEYS.has(key)) out.push(`${path}: digits`);
      if ((key === 'title' || key === 'body') && v) out.push(`${path}: text`);
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${path}[${i}]`, key));
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, k);
    }
  };
  walk(message, '', '');
  return out;
}

/* ------------------------------------------------------------------ portal notifications (A3) */

/**
 * `portal_notifications.params` — ids and dates only (never a name, an amount or a phone; the app renders the text with
 * the student's name from its own children list): `sessionId`, `groupId`, `examId`, `paymentId`, `date` (YYYY-MM-DD),
 * `from` / `to` (a moved session: ISO), `at` (an arrival: ISO).
 */
export interface PortalNotifParams {
  sessionId?: number;
  groupId?: number;
  examId?: number;
  paymentId?: number;
  date?: string;
  from?: string;
  to?: string;
  at?: string;
}
/** GET PORTAL_APP_PATHS.notifications?before&limit — only rows of students the identity follows NOW (the follow scope). */
export interface PortalNotificationItem {
  id: number;
  kind: PortalPushKind;
  studentId: number;
  params: PortalNotifParams;
  /** ISO */
  createdAt: string;
  readAt: string | null;
}
export interface PortalNotificationPage {
  items: PortalNotificationItem[];
  unread: number;
  /** pass as `before` for the next page; null at the end */
  nextBefore: number | null;
}

/* ------------------------------------------------------------------ errors */

/**
 * `ApiError.code` → status + the bilingual message (Egyptian MSA, docs/ARABIC-STYLE.md). The API throws them with
 * `tableError(MOBILE_ERRORS, code, details?)`. The existing codes keep their meaning: 401 `token_revoked` (a revoked
 * device, family or the center unlisted), `refresh_reused`, `refresh_invalid`, 403 `bad_origin`, `portal_no_access`.
 */
export const MOBILE_ERRORS = {
  /** the platform setting `apps` does not list this center (every @MobileApi route; the marketing host's: no center listed) */
  mobile_disabled: { status: 404, message: { ar: 'تطبيق ECMS Pro غير متاح لهذا المركز بعد.', en: 'The ECMS Pro app is not available for this center yet.' } },
  /** an @MobileApi route without a valid X-ECMS-Client header */
  mobile_client_required: { status: 400, message: { ar: 'هذا الطلب متاح من تطبيق ECMS Pro فقط.', en: 'This request is only available from the ECMS Pro app.' } },
  /** a refresh whose device id is not the family's: the family is revoked (a theft signal) */
  device_mismatch: { status: 401, message: { ar: 'تم إنهاء الجلسة على هذا الجهاز. سجّل الدخول مرة أخرى.', en: 'The session on this device has ended. Please sign in again.' } },
  /** the sliding or the absolute (hard_expires_at) expiry passed */
  refresh_expired: { status: 401, message: { ar: 'انتهت مدة الجلسة. سجّل الدخول مرة أخرى.', en: 'Your session has expired. Please sign in again.' } },
  /** login, verify, link, code and pair from a version below `app_release.<platform>.min` */
  app_update_required: { status: 426, message: { ar: 'يتوفر إصدار أحدث من التطبيق. حدّث التطبيق للمتابعة.', en: 'A newer version of the app is required. Please update the app to continue.' } },
  /** a kiosk-only account on the staff login: kiosks pair (§2.5) */
  pairing_required: { status: 409, message: { ar: 'هذا الحساب خاص بجهاز الحضور الذاتي. اربط الجهاز برمز QR من صفحة المستخدم في لوحة المركز.', en: 'This account is for a self check-in device. Pair the device with the QR code from the user\'s page in the center\'s dashboard.' } },
  /** an unknown, used, expired or exhausted pairing code; or its user is no longer an active kiosk-only account */
  pairing_invalid: { status: 422, message: { ar: 'رمز الربط غير صالح أو انتهت صلاحيته. اطلب رمزًا جديدًا من إدارة المركز.', en: 'The pairing code is not valid or has expired. Ask the center for a new one.' } },
  /** pairing a user that is not kiosk-only */
  pairing_not_kiosk: { status: 409, message: { ar: 'يمكن ربط جهاز بحساب جهاز الحضور الذاتي فقط.', en: 'Only a self check-in device account can be paired with a device.' } },
  /** push registration while `apps.push` is off for the center */
  push_unavailable: { status: 409, message: { ar: 'الإشعارات غير متاحة لهذا المركز الآن.', en: 'Notifications are not available for this center right now.' } },
} as const satisfies Record<string, { status: number; message: L }>;
export type MobileErrorCode = keyof typeof MOBILE_ERRORS;
export const MOBILE_ERROR_CODES = Object.keys(MOBILE_ERRORS) as MobileErrorCode[];

/** A device label for «الأجهزة» when the app sent none: «تطبيق ECMS Pro على Android» (the plan's §2.3 wording). */
export function appDeviceLabel(platform: MobilePlatform, lang: Lang): string {
  const os = platform === 'ios' ? 'iOS' : 'Android';
  return lang === 'en' ? `ECMS Pro app on ${os}` : `تطبيق ECMS Pro على ${os}`;
}
