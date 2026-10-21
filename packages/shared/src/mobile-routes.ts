/**
 * Every Phase 8 API path (step 0; docs/PHASE8-APPS-PLAN.md §2.13). Like WA_PATHS (Phase 5) and LEARNING_PATHS (Phase 9)
 * they are NOT in routes.ts `API`: that object is in the staff app's initial bundle, while these are read by the mobile
 * app, the API, and LAZY web chunks only («أجهزتي», the user form's devices panel and kiosk pairing, the console's
 * «التطبيقات», `/app`). Each comment names the DTO, the gate (auth/decorators.ts) and the owning work package.
 *
 * Gates (the route inventory checks them — test/auth/route-inventory.spec.ts «ECMS Pro app (Phase 8)»):
 *   - `/api/auth/mobile/*`         `@Public() @MobileApi()`, center hosts, POST — A1;
 *   - `/api/portal/auth/mobile/*`  `@PortalPublic() @MobileApi()`, center hosts, POST — A2;
 *   - `/api/public/app/find-center/*`  `@SiteApi() @Public() @MobileApi()` (the marketing host), POST — A4;
 *   - `/api/public/app/version`    `@Public() @AnyHost() @SiteSafe() @SkipThrottle()`, GET, NO @MobileApi — A4;
 *   - devices / push / notifications / erase: the staff or portal session gates below; no @MobileApi (the web calls the
 *     device lists too) — a route that only an APP token may call checks it in the handler (403 forbidden).
 */
import { LEARN_SIGN_IN_PATHS } from './learning/routes.js';

/** The app's sign-in endpoints (body tokens; the cookie endpoints of the web stay untouched, D4). */
export const MOBILE_PATHS = {
  staff: {
    /** POST MobileLoginRequest (MobileAuthResponse; 409 pairing_required for a kiosk-only account; 426 app_update_required) — A1 */
    login: '/api/auth/mobile/login',
    /** POST MobileRefreshRequest (MobileAuthResponse; 401 device_mismatch / refresh_expired / refresh_reused / refresh_invalid) — A1 */
    refresh: '/api/auth/mobile/refresh',
    /** POST MobileLogoutRequest (204) — A1 */
    logout: '/api/auth/mobile/logout',
    /** POST KioskPairRequest (MobileAuthResponse with device.mode 'kiosk'; 422 pairing_invalid) — A1 */
    pair: '/api/auth/mobile/pair',
  },
  portal: {
    /** POST MobilePortalOtpRequest (PortalOtpRequestResponse; the web's answer and timing floor) — A2 */
    request: '/api/portal/auth/mobile/request',
    /** POST MobilePortalVerifyRequest (MobilePortalAuthResponse) — A2 */
    verify: '/api/portal/auth/mobile/verify',
    /** POST MobilePortalLinkRequest (MobilePortalAuthResponse): a staff login link opened as an App Link — A2 */
    link: '/api/portal/auth/mobile/link',
    /** POST MobilePortalCodeRequest (MobilePortalAuthResponse): a student's code + PIN (Phase 9 D24; = LEARN_SIGN_IN_PATHS.mobileCode) — A2 */
    code: LEARN_SIGN_IN_PATHS.mobileCode,
    /** POST MobileRefreshRequest (MobilePortalAuthResponse) — A2 */
    refresh: '/api/portal/auth/mobile/refresh',
    /** POST MobileLogoutRequest (204) — A2 */
    logout: '/api/portal/auth/mobile/logout',
  },
  publicApp: {
    /** POST AppFindCenterStartRequest (AppFindCenterStartResponse), the marketing host — A4 */
    findCenterStart: '/api/public/app/find-center/start',
    /** POST AppFindCenterVerifyRequest (AppFindCenterVerifyResponse) — A4 */
    findCenterVerify: '/api/public/app/find-center/verify',
    /** GET ?platform&version&build (AppVersionDto; any host, cached 5 minutes; any failure answers `ok`) — A4 */
    version: '/api/public/app/version',
  },
} as const;

/** Staff devices («أجهزتي», the user form's «الأجهزة») and kiosk pairing — center hosts; web or app staff tokens. */
export const DEVICE_PATHS = {
  /** GET (StaffDeviceDto[]) · DELETE ?others=1 (204: every family but the caller's) — @AllowReadOnly — A1 */
  mine: '/api/auth/devices',
  /** DELETE (204): `id` = a device's public id or `web:<sessionId>` — @AllowReadOnly — A1 */
  mineOne: (id: string) => `/api/auth/devices/${encodeURIComponent(id)}`,
  /** DELETE every family but the caller's (204) */
  mineOthers: '/api/auth/devices?others=1',
  /** PUT PushRegisterRequest (204; an app token only; 409 push_unavailable) — @AllowReadOnly — A3 */
  currentPush: '/api/auth/devices/current/push',
  /** GET (StaffDeviceDto[]) · DELETE (204: every app device and session of the user) — users:manage (never the owner unless the caller is) — A1 */
  user: (userId: number) => `/api/users/${userId}/devices`,
  /** DELETE (204) — users:manage — A1 */
  userOne: (userId: number, deviceId: string) => `/api/users/${userId}/devices/${encodeURIComponent(deviceId)}`,
  /** POST (KioskPairingCreateResponse; 409 pairing_not_kiosk) · DELETE (204: cancel the open pairing) — users:manage — A1 */
  kioskPairing: (userId: number) => `/api/users/${userId}/kiosk-pairing`,
} as const;

/** The portal side of the app — center hosts, a portal session (`p:` or `m:p:`), @PortalApi. */
export const PORTAL_APP_PATHS = {
  /** PUT PushRegisterRequest (204; an `m:p:` token only; 409 push_unavailable) — A3 */
  devicePush: '/api/portal/devices/current/push',
  /** GET (PortalPushPrefs) · PUT PortalPushPrefs (PortalPushPrefs) — either token — A3 */
  pushPrefs: '/api/portal/push/prefs',
  /** GET ?before&limit (PortalNotificationPage) — A3 */
  notifications: '/api/portal/notifications',
  /** POST (204) — A3 */
  notificationRead: (id: number) => `/api/portal/notifications/${id}/read`,
  /** POST (204) — A3 */
  notificationsReadAll: '/api/portal/notifications/read-all',
  /** POST {confirm: true} (204): «حذف حسابي في البوابة» — @PortalApi({notice: false}) — A2 */
  erase: '/api/portal/me/erase',
} as const;
