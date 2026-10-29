/**
 * The «ECMS Pro» app's shared contract (Phase 8 step 0, p8-0; docs/CONTRACTS.md «Phase 8 — step 0»): the platform
 * settings `apps` (OFF by default) and `app_release`, the availability helpers, the client header and versions, the
 * update rule, the pairing codes, the request schemas, the push kinds / loc-keys / payload privacy, the error table,
 * the OTP purpose, the secret key, and the paths and test ids kept OUT of the staff app's initial `API` / `TID`.
 */
import { describe, expect, it } from 'vitest';
import {
  ACC_STATION_HEADER, ADMIN_SETTABLE_SECRET_KEYS, API, APP_LINK_PATHS, APP_SPA_PATHS, APP_WEB_TID, AppReleaseSettingsSchema, AppsSettingsSchema, AppVersionQuerySchema,
  CENTER_NEVER_SITE_PATHS, CENTER_SPA_ROOT_PATHS, DEFAULT_PLATFORM_SETTINGS, DEFAULT_PORTAL_PUSH_PREFS, DEVICE_ID_RE, DEVICE_PATHS, DeviceInfoSchema,
  KioskPairSchema, LEARN_SIGN_IN_PATHS, MOBILE_APP_ORIGINS, MOBILE_CORS_ALLOW_HEADERS, MOBILE_ERRORS, MOBILE_LIMITS, MOBILE_PATHS, MOBILE_TID, MobileLoginSchema,
  MobilePortalCodeSchema, MobilePortalLinkSchema, MobilePortalVerifySchema, MobileRefreshSchema, OTP_LIMITS, OTP_PURPOSES, PAIRING_CODE_ALPHABET,
  PAIRING_CODE_RE, PLATFORM_SECRET_KEYS, PLATFORM_SETTING_KEYS, PLATFORM_SITE_PATHS, PORTAL_APP_PATHS, PORTAL_PUSH_KINDS, PUSH_CHANNELS, PUSH_ROUTES,
  PortalPushPrefsSchema, PortalSelfEraseSchema, PushRegisterSchema, SITE_PATHS, STAFF_PUSH_KINDS, TID, appBootFlags, appVersionStatus,
  appsAnyMobile, appsMobileFor, appsPushFor, compareSemver, formatMobileClient, formatPairingCode, isNotifKind, isStoreUrl, matchesAnyPath,
  mobileAudience, mobileSchemeUrl, normalizePairingCode, pairingUrl, parseMobileClient, parsePlatformSetting, portalPushPrefs, pushLocKey,
  pushPrivacyViolations,
} from '../src/index.js';

const UUID = '3f1c2a4e-9b7d-4c1e-8a2b-5d6e7f809a1b';
const DEVICE = { id: UUID, platform: 'android', appVersion: '1.0.0', build: 10001, osVersion: '15', label: 'Samsung SM-A546E' } as const;

describe('the platform setting `apps`: everything OFF by default (D12)', () => {
  it('the default lists no center, no push, no directory — and a missing row / `{}` parses to it', () => {
    expect(PLATFORM_SETTING_KEYS).toEqual(expect.arrayContaining(['apps', 'app_release']));
    expect(DEFAULT_PLATFORM_SETTINGS.apps).toEqual({ mobile: { allCenters: false, tenantIds: [] }, push: false, directory: false });
    expect(parsePlatformSetting('apps', {})).toEqual(DEFAULT_PLATFORM_SETTINGS.apps);
    expect(AppsSettingsSchema.parse({ mobile: { allCenters: false, tenantIds: [3] } })).toEqual({ mobile: { allCenters: false, tenantIds: [3] }, push: false, directory: false });
    expect(parsePlatformSetting('apps', { mobile: { allCenters: false, tenantIds: [3, 3] } })).toBeNull();
    expect(parsePlatformSetting('apps', { mobile: { allCenters: false, tenantIds: [0] } })).toBeNull();
  });

  it('availability: the default and another center\'s listing give nothing; the boot flags only for a listed center', () => {
    const off = DEFAULT_PLATFORM_SETTINGS.apps;
    expect(appsMobileFor(off, 1)).toBe(false);
    expect(appsAnyMobile(off)).toBe(false);
    expect(appBootFlags(off, 1)).toBeUndefined();
    const other = { ...off, mobile: { allCenters: false, tenantIds: [2] }, push: true };
    expect(appBootFlags(other, 1)).toBeUndefined();
    expect(appsAnyMobile(other)).toBe(true);
    expect(appBootFlags(other, 2)).toEqual({ mobile: true, push: true });
    expect(appsPushFor({ ...other, push: false }, 2)).toBe(false);
    expect(appBootFlags({ ...off, mobile: { allCenters: true, tenantIds: [] } }, 9)).toEqual({ mobile: true, push: false });
  });
});

describe('`app_release` and the update rule (§2.10)', () => {
  it('defaults to nothing (every version ok); semver only; min ≤ soft ≤ latest; store pages on the stores\' own hosts', () => {
    expect(parsePlatformSetting('app_release', {})).toEqual(DEFAULT_PLATFORM_SETTINGS.app_release);
    const ok = { latest: '1.4.0', min: '1.2.0', soft: '1.3.0', storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app' };
    expect(AppReleaseSettingsSchema.safeParse({ android: ok }).success).toBe(true);
    expect(AppReleaseSettingsSchema.safeParse({ android: { ...ok, min: '1.5.0' } }).success).toBe(false);
    expect(AppReleaseSettingsSchema.safeParse({ android: { ...ok, soft: '2.0.0' } }).success).toBe(false);
    expect(AppReleaseSettingsSchema.safeParse({ android: { ...ok, min: '1.3.1' } }).success).toBe(false);
    expect(AppReleaseSettingsSchema.safeParse({ android: { ...ok, latest: '1.4' } }).success).toBe(false);
    expect(AppReleaseSettingsSchema.safeParse({ android: { ...ok, storeUrl: 'https://apps.apple.com/app/id1' } }).success).toBe(false);
    expect(AppReleaseSettingsSchema.safeParse({ ios: { ...ok, storeUrl: 'https://apps.apple.com/eg/app/ecms-pro/id6700000000' } }).success).toBe(true);
    for (const bad of ['http://play.google.com/x', 'https://play.google.com.evil.example/x', 'https://u@play.google.com/x', 'https://play.google.com:444/x', 'https://play.google.com/a b', 'javascript:alert(1)']) {
      expect(isStoreUrl('android', bad), bad).toBe(false);
    }
  });

  it('force below min, soft below soft (else latest), ok otherwise — and ok for anything missing or malformed', () => {
    const rel = { latest: '1.4.0', min: '1.2.0', soft: '1.3.0', storeUrl: null };
    expect(appVersionStatus(rel, '1.1.9')).toBe('force');
    expect(appVersionStatus(rel, '1.2.0')).toBe('soft');
    expect(appVersionStatus(rel, '1.3.0')).toBe('ok');
    expect(appVersionStatus({ ...rel, soft: null }, '1.3.9')).toBe('soft');
    expect(appVersionStatus({ ...rel, soft: null }, '1.4.0')).toBe('ok');
    expect(appVersionStatus(DEFAULT_PLATFORM_SETTINGS.app_release.android, '0.0.1')).toBe('ok');
    expect(appVersionStatus(rel, 'x')).toBe('ok');
    expect(appVersionStatus(undefined, '1.0.0')).toBe('ok');
    expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
    expect(compareSemver('2.0.0', '2.0.0')).toBe(0);
    expect(AppVersionQuerySchema.parse({ platform: 'ios', version: '1.2.3', build: '45' })).toEqual({ platform: 'ios', version: '1.2.3', build: 45 });
    expect(AppVersionQuerySchema.safeParse({ platform: 'web', version: '1.2.3' }).success).toBe(false);
  });
});

describe('the client header, the device, the audiences (§2.1)', () => {
  it('X-ECMS-Client parses only the exact form; formatting round-trips', () => {
    const c = parseMobileClient('ECMS-App/1.2.3 (android 15; 10042)');
    expect(c).toEqual({ version: '1.2.3', platform: 'android', osVersion: '15', build: 10042 });
    expect(formatMobileClient(c!)).toBe('ECMS-App/1.2.3 (android 15; 10042)');
    expect(parseMobileClient('ECMS-App/1.0.0 (ios 18.1.1; 7)')?.platform).toBe('ios');
    for (const bad of [undefined, '', 'ECMS-App/1.2 (android 15; 1)', 'ECMS-App/1.2.3 (web 15; 1)', 'ECMS-App/1.2.3 (android 15; x)', 'Mozilla/5.0', `ECMS-App/1.2.3 (android ${'9'.repeat(200)}; 1)`, 'ECMS-App/01.2.3 (android 15; 1)']) {
      expect(parseMobileClient(bad), String(bad)).toBeNull();
    }
  });

  it('device ids are lowercase UUID v4; DeviceInfo is strict about its fields; the label has no control characters', () => {
    expect(DEVICE_ID_RE.test(UUID)).toBe(true);
    expect(DEVICE_ID_RE.test(UUID.toUpperCase())).toBe(false);
    expect(DEVICE_ID_RE.test('3f1c2a4e-9b7d-1c1e-8a2b-5d6e7f809a1b')).toBe(false);
    expect(DeviceInfoSchema.parse(DEVICE)).toEqual(DEVICE);
    expect(DeviceInfoSchema.safeParse({ ...DEVICE, platform: 'web' }).success).toBe(false);
    expect(DeviceInfoSchema.safeParse({ ...DEVICE, label: 'x'.repeat(61) }).success).toBe(false);
    expect(DeviceInfoSchema.safeParse({ ...DEVICE, label: 'Pixel\u0000' }).success).toBe(false);
    expect(DeviceInfoSchema.safeParse({ ...DEVICE, label: '<script>' }).success).toBe(false);
    expect(DeviceInfoSchema.safeParse({ ...DEVICE, appVersion: '1.0' }).success).toBe(false);
  });

  it('the app\'s audiences differ from the web\'s; the two origins; the scheme URL carries a host only', () => {
    expect(mobileAudience('staff', 7)).toBe('m:t:7');
    expect(mobileAudience('portal', 7)).toBe('m:p:7');
    expect(MOBILE_APP_ORIGINS).toEqual(['capacitor://localhost', 'https://localhost']);
    expect(mobileSchemeUrl('demo.ecms.tadreb.live')).toBe('ecmspro://center?h=demo.ecms.tadreb.live');
  });

  it('the sign-in bodies: login / refresh / verify / link / code / pair', () => {
    expect(MobileLoginSchema.safeParse({ login: 'admin', password: 'x', device: DEVICE }).success).toBe(true);
    expect(MobileLoginSchema.safeParse({ login: 'admin', password: 'x' }).success).toBe(false);
    expect(MobileRefreshSchema.safeParse({ refreshToken: 'a'.repeat(43), deviceId: UUID }).success).toBe(true);
    expect(MobileRefreshSchema.safeParse({ refreshToken: 'a'.repeat(42), deviceId: UUID }).success).toBe(false);
    expect(MobilePortalVerifySchema.parse({ challengeId: UUID, phone: '01012345678', code: '123456', device: DEVICE }).phone).toBe('+201012345678');
    expect(MobilePortalLinkSchema.safeParse({ token: 'A'.repeat(43), device: DEVICE }).success).toBe(true);
    expect(MobilePortalCodeSchema.safeParse({ code: 'S-123', pin: '482915', device: DEVICE }).success).toBe(true);
    expect(MOBILE_PATHS.portal.code).toBe(LEARN_SIGN_IN_PATHS.mobileCode);
    expect(PortalSelfEraseSchema.safeParse({ confirm: true }).success).toBe(true);
    expect(PortalSelfEraseSchema.safeParse({ confirm: 'yes' }).success).toBe(false);
  });
});

describe('kiosk pairing codes (§2.5)', () => {
  it('16 Crockford characters (80 bits); typing is forgiving (case, spaces, hyphens, I / L / O); the QR URL keeps it in the fragment', () => {
    expect(PAIRING_CODE_ALPHABET).toHaveLength(32);
    const code = '7K3M9QRT2VWX4YZ8';
    expect(PAIRING_CODE_RE.test(code)).toBe(true);
    expect(normalizePairingCode(formatPairingCode(code).toLowerCase())).toBe(code);
    expect(formatPairingCode(code)).toBe('7K3M-9QRT-2VWX-4YZ8');
    expect(normalizePairingCode('7k3m 9qrt 2vwx 4yz8')).toBe(code);
    expect(normalizePairingCode('OIL0-0000-0000-0000')).toBe('0110000000000000');
    expect(normalizePairingCode('7K3M9QRT2VWX4YZ')).toBeNull();
    expect(normalizePairingCode('7K3M9QRT2VWX4YZU')).toBeNull();
    expect(KioskPairSchema.parse({ code: '7k3m-9qrt-2vwx-4yz8', device: DEVICE }).code).toBe(code);
    expect(KioskPairSchema.safeParse({ code: 'nope', device: DEVICE }).success).toBe(false);
    expect(pairingUrl('demo.ecms.tadreb.live', code)).toBe(`https://demo.ecms.tadreb.live/app/pair#c=${code}`);
  });
});

describe('push (§2.9)', () => {
  it('staff kinds are notification kinds (but the push-only chat.inbound); TTLs chat 1 h, attendance 6 h, others 24 h; every route known', () => {
    for (const [k, d] of Object.entries(STAFF_PUSH_KINDS)) {
      if (k !== 'chat.inbound') expect(isNotifKind(k), k).toBe(true);
      expect(PUSH_CHANNELS).toContain(d.channel);
      expect(PUSH_ROUTES[d.route].target, k).toBe('staff');
      expect(d.ttlSec, k).toBe(k === 'chat.inbound' ? 3600 : k.startsWith('attendance.') ? 6 * 3600 : 24 * 3600);
    }
    for (const [k, d] of Object.entries(PORTAL_PUSH_KINDS)) {
      expect(d.channel, k).toBe('ecms_portal');
      expect(PUSH_ROUTES[d.route].target, k).toBe('portal');
      expect(Object.keys(DEFAULT_PORTAL_PUSH_PREFS)).toContain(d.pref);
      expect(d.ttlSec, k).toBe(k.startsWith('attendance.') ? 6 * 3600 : 24 * 3600);
    }
    // high-volume kinds stay in-app only
    for (const k of ['payment.collected', 'billing.monthly_ran', 'import.done']) expect(k in STAFF_PUSH_KINDS, k).toBe(false);
  });

  it('loc-keys are valid Android resource names, unique across staff and portal (both have session.cancelled)', () => {
    const keys = [
      ...Object.keys(STAFF_PUSH_KINDS).flatMap((k) => [pushLocKey('staff', k, 't'), pushLocKey('staff', k, 'b')]),
      ...Object.keys(PORTAL_PUSH_KINDS).flatMap((k) => [pushLocKey('portal', k, 't'), pushLocKey('portal', k, 'b')]),
    ];
    for (const k of keys) expect(k, k).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(new Set(keys).size).toBe(keys.length);
    expect(pushLocKey('portal', 'attendance.absent', 'b')).toBe('push_p_attendance_absent_b');
  });

  it('portal prefs: `arrived` off by default; a stored `{}` or junk reads as the defaults; PUT is the strict full object', () => {
    expect(DEFAULT_PORTAL_PUSH_PREFS.arrived).toBe(false);
    expect(portalPushPrefs({})).toEqual(DEFAULT_PORTAL_PUSH_PREFS);
    expect(portalPushPrefs({ exams: false, x: 1, money: 'no' })).toEqual({ ...DEFAULT_PORTAL_PUSH_PREFS, exams: false });
    expect(portalPushPrefs(null)).toEqual(DEFAULT_PORTAL_PUSH_PREFS);
    expect(PortalPushPrefsSchema.safeParse({ ...DEFAULT_PORTAL_PUSH_PREFS, extra: true }).success).toBe(false);
    expect(PushRegisterSchema.safeParse({ token: `f${'A'.repeat(30)}:APA91b_x-y`, enabled: true, lang: 'ar' }).success).toBe(true);
    expect(PushRegisterSchema.safeParse({ token: null, enabled: false, lang: 'en' }).success).toBe(true);
    expect(PushRegisterSchema.safeParse({ token: 'has space in it, not a token', enabled: true, lang: 'ar' }).success).toBe(false);
  });

  it('payload privacy: loc-keys and ids pass; Arabic, phones, emails, amounts and literal text are caught', () => {
    const clean = {
      token: 'fcm-token-1234567890', data: { v: '1', s: UUID, k: 'attendance.absent', r: 'p.attendance', id: '123456', sid: '98765' },
      android: { priority: 'high', ttl: '21600s', collapse_key: 'att:123456', notification: { title_loc_key: 'push_p_attendance_absent_t', body_loc_key: 'push_p_attendance_absent_b', channel_id: 'ecms_portal', visibility: 'PRIVATE' } },
      apns: { headers: { 'apns-priority': '10', 'apns-expiration': '1792600000' }, payload: { aps: { alert: { 'title-loc-key': 'push_p_attendance_absent_t', 'loc-key': 'push_p_attendance_absent_b' }, sound: 'default', 'thread-id': UUID } } },
    };
    expect(pushPrivacyViolations(clean)).toEqual([]);
    expect(pushPrivacyViolations({ ...clean, data: { ...clean.data, name: 'أحمد' } })).toEqual(['data.name: arabic']);
    expect(pushPrivacyViolations({ data: { phone: '+201012345678' } })).toEqual(['data.phone: contact', 'data.phone: digits']);
    expect(pushPrivacyViolations({ data: { amount: '1500' } })).toEqual(['data.amount: digits']);
    expect(pushPrivacyViolations({ notification: { title: 'Absent', body: 'x' } })).toEqual(['notification.title: text', 'notification.body: text']);
    expect(pushPrivacyViolations({ data: { email: 'a@b.c' } })).toEqual(['data.email: contact']);
  });
});

describe('errors, the OTP purpose, the secret, the limits', () => {
  it('every error is bilingual MSA with its status; no "Odoo" in any visible text', () => {
    expect(Object.keys(MOBILE_ERRORS).sort()).toEqual([
      'app_update_required', 'device_mismatch', 'mobile_client_required', 'mobile_disabled', 'pairing_invalid', 'pairing_not_kiosk', 'pairing_required',
      'push_unavailable', 'refresh_expired',
    ]);
    for (const [code, e] of Object.entries(MOBILE_ERRORS)) {
      expect(e.message.ar, code).toMatch(/[؀-ۿ]/);
      expect(e.message.en.length, code).toBeGreaterThan(10);
      expect(`${e.message.ar} ${e.message.en}`, code).not.toMatch(/odoo/i);
    }
    expect(MOBILE_ERRORS.mobile_disabled.status).toBe(404);
    expect(MOBILE_ERRORS.app_update_required.status).toBe(426);
    expect(MOBILE_ERRORS.device_mismatch.status).toBe(401);
  });

  it('`app_find_center` is an OTP purpose with its own address and device limits; `fcm.service_account` is a CLI-only secret', () => {
    expect(OTP_PURPOSES).toContain('app_find_center');
    expect(OTP_LIMITS.perIpPerHourAppFind).toBeGreaterThan(OTP_LIMITS.perIpPerHourSignup);
    expect(OTP_LIMITS.perDevicePerHourAppFind).toBeLessThan(OTP_LIMITS.perIpPerHourAppFind);
    expect(PLATFORM_SECRET_KEYS).toContain('fcm.service_account');
    expect(ADMIN_SETTABLE_SECRET_KEYS as readonly string[]).not.toContain('fcm.service_account');
  });

  it('every per-device app limit sits under a higher per-address ceiling (rotating device ids buys at most the IP ceiling)', () => {
    const L = MOBILE_LIMITS;
    expect(L.throttle.perIpPerMin).toBeGreaterThan(L.throttle.perDevicePerMin);
    expect(L.staffLogin.perIpPerMin).toBeGreaterThan(L.staffLogin.perDevicePerMin);
    expect(L.refresh.perIpPerMin).toBeGreaterThan(L.refresh.perDevicePerMin);
    expect(L.portalOtp.perIpPerDayCenter).toBeGreaterThan(L.portalOtp.perDevicePerDayCenter);
    expect(L.portalLock.ipFailuresPerHour).toBeGreaterThan(L.portalLock.deviceFailuresPerHour);
    expect([L.staff.hardCapDays, L.kiosk.hardCapDays, L.portal.hardCapDays]).toEqual([180, 365, 180]);
    expect(L.reuseGraceMs).toBe(120_000);
  });
});

describe('paths and test ids stay out of the staff app\'s initial bundle (lazy constants)', () => {
  it('no Phase 8 path is in `API`, no Phase 8 id in `TID`', () => {
    const api = JSON.stringify(API, (_k, v: unknown) => (typeof v === 'function' ? String(v) : v));
    for (const p of ['/mobile/', '/devices', 'kiosk-pairing', '/api/public/app/', '/push/', '/me/erase', '/api/portal/notifications']) expect(api, p).not.toContain(p);
    const tid = JSON.stringify(TID, (_k, v: unknown) => (typeof v === 'function' ? String(v) : v));
    for (const id of [MOBILE_TID.picker.page, APP_WEB_TID.devices.panel, APP_WEB_TID.kioskPairing.dialog]) expect(tid, id).not.toContain(`"${id}"`);
    expect(Object.values(MOBILE_PATHS.staff).every((p) => p.startsWith('/api/auth/mobile/'))).toBe(true);
    expect(Object.values(MOBILE_PATHS.portal).every((p) => p.startsWith('/api/portal/auth/mobile/'))).toBe(true);
    expect(DEVICE_PATHS.kioskPairing(5)).toBe('/api/users/5/kiosk-pairing');
    expect(DEVICE_PATHS.mineOne('web:12')).toBe('/api/auth/devices/web%3A12');
    expect(PORTAL_APP_PATHS.erase).toBe('/api/portal/me/erase');
  });

  it('the App Links files are in PLATFORM_SITE_PATHS and CENTER_NEVER_SITE_PATHS (P8-A4, with Caddy), never a site page or an SPA path', () => {
    for (const p of APP_LINK_PATHS) {
      expect(PLATFORM_SITE_PATHS, p).toContain(p);
      expect(CENTER_NEVER_SITE_PATHS, p).toContain(p);
      expect(matchesAnyPath(SITE_PATHS, p), p).toBe(false);
      expect(matchesAnyPath(CENTER_SPA_ROOT_PATHS, p), p).toBe(false);
    }
  });

  it('`/app` is never a site page and is the SPA\'s on center hosts (P8-W, with the route)', () => {
    for (const p of APP_SPA_PATHS.map((x) => x.replace('/*', '/pair'))) {
      expect(matchesAnyPath(SITE_PATHS, p), p).toBe(false);
      expect(matchesAnyPath(PLATFORM_SITE_PATHS, p), p).toBe(false);
      expect(matchesAnyPath(CENTER_NEVER_SITE_PATHS, p), p).toBe(false);
      expect(matchesAnyPath(CENTER_SPA_ROOT_PATHS, p), p).toBe(true);
    }
  });
});

describe('the portal kinds follow the center\'s sections (P8-Q)', () => {
  it('each kind has its section; money only with showMoney; a missing section key reads as on', async () => {
    const { PORTAL_PUSH_KIND_SECTION, portalPushKindShown, portalPushKindsShown, PORTAL_SECTIONS } = await import('../src/index.js');
    expect(Object.keys(PORTAL_PUSH_KIND_SECTION).sort()).toEqual(Object.keys(PORTAL_PUSH_KINDS).sort());
    for (const s of Object.values(PORTAL_PUSH_KIND_SECTION)) expect([...PORTAL_SECTIONS, 'money']).toContain(s);
    expect(portalPushKindShown('payment.recorded', { sections: {}, showMoney: false })).toBe(false);
    expect(portalPushKindShown('payment.recorded', { sections: {}, showMoney: true })).toBe(true);
    expect(portalPushKindShown('attendance.late', { sections: null, showMoney: false })).toBe(true);
    expect(portalPushKindShown('attendance.late', { sections: { attendance: false }, showMoney: true })).toBe(false);
    expect(portalPushKindsShown({ sections: { schedule: false, results: false, attendance: false, books: false }, showMoney: false })).toEqual([]);
    // «كتبي» (inventory.ts): book.ready follows the books section
    expect(portalPushKindsShown({ sections: { schedule: false, results: false, attendance: false }, showMoney: false })).toEqual(['book.ready']);
    expect(MOBILE_LIMITS.push.tokenMax).toBeLessThanOrEqual(2048);
  });
});

describe('the app\'s CORS allow-list carries the reception header («الحسابات»)', () => {
  it('x-ecms-station (ACC_STATION_HEADER) is allowed: a reception request from the app is never a failed preflight', () => {
    expect(MOBILE_CORS_ALLOW_HEADERS).toContain(ACC_STATION_HEADER);
  });
});
