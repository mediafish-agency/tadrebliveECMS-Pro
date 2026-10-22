/**
 * The «ECMS Pro» app's API at the front door (P8-A4; docs/PHASE8-APPS-PLAN.md §2.6, §2.8, §2.10, §9 gate 2): production's
 * Caddy rules (deploy/local-caddy) in front of the real API, a production web build and ecms-site — what the app's
 * WebView and the OS link verifiers meet:
 *  1. the App Links / Universal Links files on the platform host and on a center: JSON, an hour, never a redirect, the
 *     app's id (the door serves the repo's templates: run.sh's ECMS_APP_LINKS_DIR — production sets it at R3);
 *  2. the update gate GET /api/public/app/version through Caddy's marketing allowlist and on a center: 200 `ok` while
 *     `app_release` is empty, cached 5 minutes, signed out;
 *  3. find-center for the app on the marketing host: 404 mobile_disabled while `apps.mobile` lists no center; once one
 *     is listed, the owner's number gets a code (`app_find_center`) and the verify lists their center on its primary host;
 *  4. the center logo carries CORP `cross-origin` through Caddy (an <img> in the app's WebView);
 *  5. preflights from the app's origins through Caddy: no `Access-Control-*` header at all while the center is not
 *     listed (G0); listed, P8-A1's CORS answers 204 with the app origin;
 *  6. push (P8-A3) through the REAL API process and the fake FCM (test/fakes/fake-fcm.ts): an app sign-in registers its
 *     FCM token, an announcement is pushed by the API's own worker (enqueue → wake → send), loc-keys and ids only, and
 *     an UNREGISTERED answer clears the device's token. Needs E2E_FCM_URL (the fake, e.g. http://127.0.0.1:3563) and the
 *     stack's API started with FCM_API_BASE at it; skipped otherwise.
 * The platform setting `apps` is restored afterwards.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, request as pwRequest, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import {
  API, APP_LINK_PATHS, DEFAULT_PLATFORM_SETTINGS, DEVICE_PATHS, MOBILE_APP_ID, MOBILE_APP_ORIGINS, MOBILE_CORS_ALLOW_HEADERS, MOBILE_CORS_MAX_AGE_SEC,
  MOBILE_CORS_METHODS, MOBILE_PATHS, pushPrivacyViolations, type AppFindCenterStartResponse, type AppFindCenterVerifyResponse, type AppsPlatformSetting,
  type AppVersionDto, type MobileAuthResponse, type StaffDeviceDto,
} from '@ecms/shared';
import { Api, DOOR, getPlatformSetting, otpCode, ownerApi, provisionCenter, setPlatformSetting, uniqueMobile, type DoorCenter } from './helpers/door.js';
import { logoPng } from './helpers/png.js';

test.describe.configure({ mode: 'serial' });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The fake FCM the stack's API sends to (FCM_API_BASE); unset: the push test is skipped. */
const FCM_URL = process.env['E2E_FCM_URL']?.replace(/\/+$/, '') || null;
const APP_HEADERS = { 'X-ECMS-Client': 'ECMS-App/1.0.0 (android 15; 1)', 'X-ECMS-Device': '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b' };
const LISTED_NONE: AppsPlatformSetting = { ...DEFAULT_PLATFORM_SETTINGS.apps };

let owner: Api;
let center: DoorCenter;
let req: APIRequestContext;
let appsBefore: AppsPlatformSetting | null = null;

const setApps = async (s: AppsPlatformSetting) => {
  const before = await setPlatformSetting<AppsPlatformSetting>(owner, 'apps', () => s);
  appsBefore ??= before;
};
const accessControl = (r: APIResponse) => Object.keys(r.headers()).filter((h) => h.startsWith('access-control-'));

test.beforeAll(async () => {
  test.setTimeout(3 * 60_000);
  owner = await ownerApi();
  center = await provisionCenter(owner);
  req = await pwRequest.newContext({ extraHTTPHeaders: { 'Accept-Language': 'ar' } });
  await setApps(LISTED_NONE);
});

test.afterAll(async () => {
  if (appsBefore) await setPlatformSetting<AppsPlatformSetting>(owner, 'apps', () => appsBefore!);
  await req?.dispose();
});

test('the App Links files: on the platform host and a center, JSON, an hour, no redirect, the app\'s id', async () => {
  for (const origin of [DOOR.url, center.url]) {
    for (const path of APP_LINK_PATHS) {
      const r = await req.get(`${origin}${path}`, { maxRedirects: 0 });
      expect(r.status(), `${origin}${path}`).toBe(200);
      expect(r.headers()['content-type'], `${origin}${path}`).toBe('application/json');
      expect(r.headers()['cache-control'], `${origin}${path}`).toBe('public, max-age=3600');
      expect(r.headers()['location'], `${origin}${path}`).toBeUndefined();
      expect(r.headers()['x-ecms-renderer'], `${origin}${path}: Caddy's, never ecms-site's`).toBeUndefined();
      expect(await r.text(), `${origin}${path}`).toContain(MOBILE_APP_ID);
    }
    const aasa = (await (await req.get(`${origin}/.well-known/apple-app-site-association`)).json()) as { applinks: { details: { appIDs: string[]; components: unknown[] }[] } };
    expect(aasa.applinks.details[0]!.appIDs[0]).toMatch(new RegExp(`^[^.]+\\.${MOBILE_APP_ID.replace(/\./g, '\\.')}$`));
    expect(aasa.applinks.details[0]!.components).toContainEqual({ '/': '/portal/login', '#': 't=*' });
    const links = (await (await req.get(`${origin}/.well-known/assetlinks.json`)).json()) as { target: { package_name: string } }[];
    expect(links[0]!.target.package_name).toBe(MOBILE_APP_ID);
  }
  // the platform's other well-known file is still ecms-site's
  expect((await req.get(`${DOOR.url}/.well-known/security.txt`)).headers()['x-ecms-renderer']).toBe('site');
});

test('the update gate: through the marketing allowlist and on a center, signed out — `ok` while nothing is released', async () => {
  const before = await getPlatformSetting<typeof DEFAULT_PLATFORM_SETTINGS.app_release>(owner, 'app_release');
  expect(before).toEqual(DEFAULT_PLATFORM_SETTINGS.app_release);
  for (const origin of [DOOR.url, center.url]) {
    const r = await req.get(`${origin}${MOBILE_PATHS.publicApp.version}?platform=android&version=1.0.0&build=1`, { headers: APP_HEADERS });
    expect(r.status(), origin).toBe(200);
    expect(r.headers()['cache-control'], origin).toBe('public, max-age=300');
    expect((await r.json()) as AppVersionDto, origin).toEqual({ status: 'ok', latest: null, min: null, storeUrl: null });
    // a malformed query is `ok` too (never a refusal an old app could misread)
    expect(((await (await req.get(`${origin}${MOBILE_PATHS.publicApp.version}?platform=x`)).json()) as AppVersionDto).status, origin).toBe('ok');
  }
});

test('the center logo: CORP cross-origin through Caddy (the app\'s WebView shows it from another origin)', async () => {
  const none = await req.get(`${center.url}${API.publicLogo}`);
  expect(none.status()).toBe(404);
  expect(none.headers()['cross-origin-resource-policy']).toBe('cross-origin');
  const staff = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  try {
    const up = await staff.ctx.fetch(API.settings.centerLogo, {
      method: 'PUT', multipart: { file: { name: 'logo.png', mimeType: 'image/png', buffer: logoPng(256) } },
      headers: { Authorization: `Bearer ${staff.auth.accessToken}` },
    });
    expect(up.status(), await up.text()).toBe(200);
  } finally {
    await staff.dispose();
  }
  const ok = await req.get(`${center.url}${API.publicLogo}`);
  expect(ok.status()).toBe(200);
  expect(ok.headers()['content-type']).toBe('image/png');
  expect(ok.headers()['cross-origin-resource-policy']).toBe('cross-origin');
  expect(ok.headers()['content-security-policy']).toBe("default-src 'none'; sandbox");
});

test('preflights from the app\'s origins while the center is not listed: no Access-Control-* header, through Caddy (G0)', async () => {
  await setApps(LISTED_NONE);
  for (const origin of MOBILE_APP_ORIGINS) {
    for (const [base, path, method] of [[center.url, API.boot, 'GET'], [center.url, MOBILE_PATHS.staff.login, 'POST'], [DOOR.url, MOBILE_PATHS.publicApp.findCenterStart, 'POST']] as const) {
      const pre = await req.fetch(`${base}${path}`, {
        method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'content-type,x-ecms-client,x-ecms-device' },
      });
      expect(accessControl(pre), `${origin} OPTIONS ${base}${path}`).toEqual([]);
    }
    const boot = await req.get(`${center.url}${API.boot}`, { headers: { Origin: origin } });
    expect(boot.status()).toBe(200);
    expect(accessControl(boot), `${origin} GET boot`).toEqual([]);
    expect(Object.keys(await boot.json())).not.toContain('app');
  }
});

test('find-center for the app: 404 mobile_disabled while nothing is listed; listed → the owner\'s code → their center on its primary host', async () => {
  const start = (phone: string) => req.post(`${DOOR.url}${MOBILE_PATHS.publicApp.findCenterStart}`, { data: { phone, lang: 'ar' }, headers: APP_HEADERS });
  await setApps(LISTED_NONE);
  const closed = await start(center.ownerPhone);
  expect(closed.status()).toBe(404);
  expect(((await closed.json()) as { code: string }).code).toBe('mobile_disabled');
  // a center's host never answers it (the marketing host's route)
  expect((await req.post(`${center.url}${MOBILE_PATHS.publicApp.findCenterStart}`, { data: { phone: center.ownerPhone, lang: 'ar' }, headers: APP_HEADERS })).status()).toBe(404);

  await setApps({ mobile: { allCenters: false, tenantIds: [center.tenantId] }, push: false, directory: false });
  const since = Date.now();
  const r = await start(center.ownerPhone);
  expect(r.status(), await r.text()).toBe(200);
  const s = (await r.json()) as AppFindCenterStartResponse;
  expect(s.otp.channel).toBeNull();
  // a number that owns nothing: the same answer
  const other = await start(uniqueMobile().local);
  expect(other.status()).toBe(200);
  expect(Object.keys(await other.json()).sort()).toEqual(Object.keys(s).sort());
  const code = await otpCode(center.ownerE164, since, 'app_find_center');
  const v = await req.post(`${DOOR.url}${MOBILE_PATHS.publicApp.findCenterVerify}`, { data: { challengeId: s.challengeId, code }, headers: APP_HEADERS });
  expect(v.status(), await v.text()).toBe(200);
  const found = ((await v.json()) as AppFindCenterVerifyResponse).centers;
  const host = new URL(center.url).hostname;
  expect(found).toEqual([{ slug: center.slug, primaryHost: host, nameAr: center.nameAr, nameEn: null, roles: ['owner'] }]);
  // the listed center's boot now names its primary host (p8-0)
  const boot = (await (await req.get(`${center.url}${API.boot}`)).json()) as { app?: unknown; primaryHost?: string };
  expect(boot.app).toEqual({ mobile: true, push: false });
  expect(boot.primaryHost).toBe(host);
});

test('preflights from the app\'s origins once the center is listed: P8-A1\'s CORS through Caddy (204, the origin, no credentials)', async () => {
  await setApps({ mobile: { allCenters: false, tenantIds: [center.tenantId] }, push: false, directory: false });
  for (const origin of MOBILE_APP_ORIGINS) {
    for (const [base, path, method] of [[center.url, API.boot, 'GET'], [center.url, MOBILE_PATHS.staff.login, 'POST'], [DOOR.url, MOBILE_PATHS.publicApp.findCenterStart, 'POST']] as const) {
      const pre = await req.fetch(`${base}${path}`, {
        method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'content-type,x-ecms-client,x-ecms-device' },
      });
      const what = `${origin} OPTIONS ${base}${path}`;
      expect(pre.status(), what).toBe(204);
      const h = pre.headers();
      expect(h['access-control-allow-origin'], what).toBe(origin);
      expect(h['access-control-allow-credentials'], what).toBeUndefined();
      expect((h['access-control-allow-methods'] ?? '').split(/,\s*/), what).toEqual([...MOBILE_CORS_METHODS]);
      expect((h['access-control-allow-headers'] ?? '').toLowerCase().split(/,\s*/), what).toEqual(MOBILE_CORS_ALLOW_HEADERS.map((x) => x.toLowerCase()));
      expect(h['access-control-max-age'], what).toBe(String(MOBILE_CORS_MAX_AGE_SEC));
      expect(h['vary'] ?? '', what).toMatch(/\bOrigin\b/i);
    }
    // an answer (the boot) carries the origin too; a stranger's origin never
    const boot = await req.get(`${center.url}${API.boot}`, { headers: { Origin: origin } });
    expect(boot.headers()['access-control-allow-origin']).toBe(origin);
  }
  const stranger = await req.fetch(`${center.url}${API.boot}`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } });
  expect(accessControl(stranger)).toEqual([]);
});

test('push through the real API process: an app device registers its token; an announcement is pushed (ids only); UNREGISTERED clears the token', async () => {
  test.skip(!FCM_URL, 'E2E_FCM_URL is not set: start the fake FCM and the stack with FCM_API_BASE at it');
  test.setTimeout(2 * 60_000);
  const fake = (path: string, body?: unknown) => req.fetch(`${FCM_URL}${path}`, { method: body === undefined ? 'GET' : 'POST', data: body });
  // the server's credentials: the fake's service account, stored with the CLI over stdin (as on the VPS at R3)
  const sa = await (await fake('/__service-account')).text();
  execFileSync(process.execPath, ['--env-file=.env', 'dist/cli/push-credentials.js', 'set'], {
    cwd: resolve(ROOT, 'apps/api'), input: sa, env: { ...process.env, PLATFORM_DB: process.env['E2E_PLATFORM_DB'] ?? 'ecms_platform_e2e' }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  await fake('/__reset', {});
  await setApps({ mobile: { allCenters: false, tenantIds: [center.tenantId] }, push: true, directory: false });
  // a secretary signs in on the app (A1) and registers the install's FCM token
  const staff = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const secretaryRole = (await staff.search<{ key: string }>('role')).records.find((r) => r.key === 'secretary')!;
  const phone = uniqueMobile().local;
  await staff.post('/api/users', { name: 'منى عبد الرحمن', phone, password: 'Secretary#2026x', roleIds: [secretaryRole.id] });
  const deviceId = '7a1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4c';
  const app = { 'X-ECMS-Client': 'ECMS-App/1.0.0 (android 15; 1)', 'X-ECMS-Device': deviceId };
  const login = await req.post(`${center.url}${MOBILE_PATHS.staff.login}`, {
    headers: app, data: { login: phone, password: 'Secretary#2026x', device: { id: deviceId, platform: 'android', appVersion: '1.0.0', build: 1, osVersion: '15' } },
  });
  expect(login.status(), await login.text()).toBe(200);
  const auth = (await login.json()) as MobileAuthResponse;
  const bearer = { ...app, Authorization: `Bearer ${auth.accessToken}` };
  const token = `fcm-e2e-token-${'z'.repeat(48)}`;
  const reg = await req.put(`${center.url}${DEVICE_PATHS.currentPush}`, { headers: bearer, data: { token, enabled: true, lang: 'ar' } });
  expect(reg.status(), await reg.text()).toBe(204);
  // the owner announces: the API's worker pushes it to the secretary's device
  await staff.post(API.announcements.create, { title: 'اجتماع', body: 'اجتماع المعلمين غدًا', audience: { all: true } });
  let sent: { message: Record<string, unknown> }[] = [];
  await expect.poll(async () => {
    sent = ((await (await fake('/__messages')).json()) as { message: Record<string, unknown> }[]).filter((m) => m.message['token'] === token);
    return sent.length;
  }, { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(1);
  const m = sent[0]!.message as { data: Record<string, string> };
  expect(pushPrivacyViolations(m)).toEqual([]);
  expect(m.data).toMatchObject({ v: '1', s: auth.device.id, k: 'announcement', r: 'notifications' });
  expect(JSON.stringify(m)).not.toContain('اجتماع');
  // the install was removed: FCM answers UNREGISTERED → the token is cleared («أجهزتي» shows push off)
  await fake('/__unregister', { token });
  await staff.post(API.announcements.create, { title: 'تذكير', body: 'نص', audience: { all: true } });
  await expect.poll(async () => {
    const mine = (await (await req.get(`${center.url}${DEVICE_PATHS.mine}`, { headers: bearer })).json()) as StaffDeviceDto[];
    return mine.find((d) => d.current)?.push;
  }, { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(false);
  await staff.dispose();
});
