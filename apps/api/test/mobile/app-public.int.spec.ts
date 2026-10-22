/**
 * P8-A4 — the «ECMS Pro» app's public endpoints (docs/PHASE8-APPS-PLAN.md §2.8, §2.10; CONTRACTS «Phase 8 — step 0»)
 * through a real Nest HTTP server with the production middleware and global guards (TenancyModule's real host
 * classification, AuthModule's RouteKind → throttler → MobileGateGuard → …, CommerceModule's OtpService, the app's
 * AppPublicModule) on a throw-away platform DB (center ROWS only: no center database), called with a Host header as
 * Caddy would, each call from an address of its own:
 *  - GET /api/public/app/version: the status rule (force < min, soft < soft ?? latest, else ok), only valid versions and
 *    store links in the answer, notes only when set, ANY failure or malformed query → 200 `ok`; every host; never
 *    throttled; Cache-Control 5 minutes and the process cache of `app_release` (5 minutes, invalidated by tests);
 *  - POST /api/public/app/find-center/{start,verify}: CLOSED (404 mobile_disabled, nothing stored) while `apps.mobile`
 *    lists no center; the marketing host only; listed: the same answer for every phone, the code delivered only to an
 *    owner's phone, the owner's LIVE centers with their primary host and `roles: ['owner']`; the OTP purpose
 *    `app_find_center` counted per number with signup / find-center; 503 with delivery off; the web's challenge refused.
 * The client headers the app sends (X-ECMS-Client, X-ECMS-Device) ride along: P8-A1's gate steps 2–3 need them.
 */
import { TEST_PLATFORM_DB as _db, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API, DEFAULT_PLATFORM_SETTINGS, MOBILE_PATHS, OTP_LIMITS, type AppFindCenterStartResponse, type AppFindCenterVerifyResponse, type AppReleaseSetting,
  type AppsPlatformSetting, type AppVersionDto,
} from '@ecms/shared';

void _db;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ODOO_API_URL ??= 'http://127.0.0.1:9/ecms/api/v1';
process.env.ECMS_INSTANCE_ID ??= 'test-p8a4';
process.env.DEV_WEB_PORT ??= '4300';

const { invalidateAppsSetting } = await import('../../src/auth/apps-state.js');
const { AuthModule } = await import('../../src/auth/auth.module.js');
const { putSetting } = await import('../../src/commerce/settings/platform-settings.js');
const { loggedOtps, setOtpDeliveryModeForTests } = await import('../../src/commerce/otp/otp-delivery.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { platformDb } = await import('../../src/db/platform-db.js');
const { otpChallenges, tenantDomains, tenants } = await import('../../src/db/platform.schema.js');
const { PlatformModule } = await import('../../src/platform/platform.module.js');
const { AppPublicModule } = await import('../../src/platform/app-public/app-public.module.js');
const { APP_VERSION_CACHE_CONTROL, appVersionAnswer, invalidateAppReleaseSetting } = await import('../../src/platform/app-public/app-version.controller.js');

const PLATFORM = 'ecms.localhost';
const up = await createTestPlatformDb();
let app: NestExpressApplication | null = null;
let port = 0;

let ipSeq = 0;
/** An address of its own (198.18.0.0/15, the benchmarking range): one test's per-address limits never reach the next. */
const freshIp = (): string => {
  ipSeq++;
  return `198.18.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};
/** What every app request carries (P8-A1's gate reads them): the client header, and a device id — a fresh one each call
 * unless a test names one (the per-device limits of §2.11 count it). */
const appHeaders = (device: string = randomUUID()) => ({ 'x-ecms-client': 'ECMS-App/1.0.0 (android 15; 1)', 'x-ecms-device': device });

interface Res<T = unknown> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | undefined>;
}
function call<T = unknown>(method: string, path: string, o: { host?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {}): Promise<Res<T>> {
  const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
  const headers: Record<string, string> = { host: o.host ?? PLATFORM, 'accept-language': 'ar', 'x-forwarded-for': o.ip ?? freshIp(), ...(o.headers ?? {}) };
  if (payload) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (data += c));
      res.on('end', () => {
        let body: unknown = data;
        try {
          body = data ? JSON.parse(data) : null;
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode ?? 0, body: body as T, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const setApps = async (s: AppsPlatformSetting) => {
  await putSetting('apps', s, platformDb());
  invalidateAppsSetting();
};
const OFF = DEFAULT_PLATFORM_SETTINGS.apps;

/** The centers of this spec: rows only (find-center reads the platform DB). */
const owner = '+201077712301';
const stranger = '+201077712399';
let listedId = 0;

beforeAll(async () => {
  if (!up) return;
  const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, PlatformModule, AppPublicModule] }).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] }));
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
  // the owner's centers, created in this order: active, an archived one (never shown), a suspended one (shown); and
  // another owner's (the one the app is listed for)
  const centers: (typeof tenants.$inferInsert)[] = [
    { slug: 'p8afirst', nameAr: 'مركز النور التعليمي', nameEn: 'Al Nour Center', status: 'active', dbName: 'ecms_t_p8a_first', ownerPhone: owner },
    { slug: 'p8agone', nameAr: 'مركز مغلق', status: 'archived', dbName: 'ecms_t_p8a_gone', ownerPhone: owner },
    { slug: 'p8asecond', nameAr: 'مركز الأمل', status: 'suspended', dbName: 'ecms_t_p8a_second', ownerPhone: owner },
    { slug: 'p8aother', nameAr: 'مركز آخر', status: 'active', dbName: 'ecms_t_p8a_other', ownerPhone: '+201077712302' },
  ];
  const rows = await platformDb().insert(tenants).values(centers).returning({ id: tenants.id, slug: tenants.slug });
  listedId = rows.find((r) => r.slug === 'p8aother')!.id;
  // two of them served on their subdomains (the version endpoint on a center host): a verified domain, the latest schema
  for (const slug of ['p8afirst', 'p8aother']) {
    const id = rows.find((r) => r.slug === slug)!.id;
    await platformDb().insert(tenantDomains).values({ tenantId: id, domain: `${slug}.ecms.localhost`, kind: 'subdomain', verifiedAt: new Date() });
    await platformDb().update(tenants).set({ schemaVersion: Number.MAX_SAFE_INTEGER }).where(eq(tenants.id, id));
  }
}, 120_000);

afterAll(async () => {
  setOtpDeliveryModeForTests(null);
  invalidateAppsSetting();
  invalidateAppReleaseSetting();
  await app?.close();
  if (up) await dropTestPlatformDb();
}, 120_000);

/* ------------------------------------------------------------------ the update gate */

const REL = (over: Partial<AppReleaseSetting> = {}): AppReleaseSetting => ({
  android: { latest: '1.4.0', min: '1.2.0', soft: null, storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app' },
  ios: { latest: '1.4.0', min: '1.1.0', soft: '1.3.0', storeUrl: 'https://apps.apple.com/app/id6700000000' },
  notes: null,
  ...over,
});

describe('appVersionAnswer: the status rule, the fields, any failure → ok', () => {
  it('force below min; soft below soft (else below latest); ok from there on', () => {
    const at = (platform: string, version: string) => appVersionAnswer(REL(), { platform, version }).status;
    // android: no `soft` → below latest is soft
    expect(['1.0.0', '1.1.9', '1.2.0', '1.3.9', '1.4.0', '1.10.0', '2.0.0'].map((v) => at('android', v))).toEqual(['force', 'force', 'soft', 'soft', 'ok', 'ok', 'ok']);
    // ios: soft 1.3.0 → 1.3.x is ok although below latest
    expect(['1.0.9', '1.1.0', '1.2.9', '1.3.0', '1.3.5', '1.4.0'].map((v) => at('ios', v))).toEqual(['force', 'soft', 'soft', 'ok', 'ok', 'ok']);
  });

  it('answers the platform\'s latest, min and store link; build is ignored; notes only when set', () => {
    expect(appVersionAnswer(REL(), { platform: 'android', version: '1.3.0', build: '42' })).toEqual({
      status: 'soft', latest: '1.4.0', min: '1.2.0', storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app',
    });
    const notes = { ar: 'إصلاحات وتحسينات.', en: 'Fixes and improvements.' };
    expect(appVersionAnswer(REL({ notes }), { platform: 'ios', version: '1.4.0' })).toEqual({
      status: 'ok', latest: '1.4.0', min: '1.1.0', storeUrl: 'https://apps.apple.com/app/id6700000000', notes,
    });
  });

  it('a store link of another store, host or scheme is never answered', () => {
    for (const storeUrl of ['https://apps.apple.com/app/id1', 'http://play.google.com/store', 'https://play.google.com.evil.example/x', 'https://evil@play.google.com/x', 'javascript:alert(1)']) {
      const rel = REL({ android: { latest: '1.4.0', min: null, soft: null, storeUrl } });
      expect(appVersionAnswer(rel, { platform: 'android', version: '1.0.0' }).storeUrl, storeUrl).toBeNull();
    }
  });

  it('the default setting (nothing released), an unreadable one, a malformed query: `ok`, never a refusal', () => {
    const none = { status: 'ok', latest: null, min: null, storeUrl: null };
    expect(appVersionAnswer(DEFAULT_PLATFORM_SETTINGS.app_release, { platform: 'android', version: '0.0.1' })).toEqual(none);
    expect(appVersionAnswer(null, { platform: 'android', version: '0.0.1' })).toEqual(none);
    for (const q of [{}, { platform: 'windows', version: '1.0.0' }, { platform: ['android', 'ios'], version: '1.0.0' }, null, 'x']) {
      expect(appVersionAnswer(REL(), q), JSON.stringify(q)).toEqual(none);
    }
    // a known platform with a version that is not one: ok, and the platform's facts still answered
    for (const version of [undefined, '', '1.0', '01.0.0', '1.0.0-beta', '1.0.0.0', 'x'.repeat(500)]) {
      expect(appVersionAnswer(REL(), { platform: 'android', version }), String(version)).toMatchObject({ status: 'ok', latest: '1.4.0', min: '1.2.0' });
    }
  });
});

describe.skipIf(!up)('GET /api/public/app/version over HTTP', () => {
  const path = (q: string) => `${MOBILE_PATHS.publicApp.version}?${q}`;

  it('is the path the contract names; every host answers, signed out, with Cache-Control 5 minutes', async () => {
    expect(MOBILE_PATHS.publicApp.version).toBe('/api/public/app/version');
    await putSetting('app_release', REL(), platformDb());
    invalidateAppReleaseSetting();
    for (const host of [PLATFORM, 'p8afirst.ecms.localhost', 'p8aother.ecms.localhost']) {
      const r = await call<AppVersionDto>('GET', path('platform=android&version=1.1.0&build=7'), { host });
      expect(r.status, host).toBe(200);
      expect(r.body, host).toEqual({ status: 'force', latest: '1.4.0', min: '1.2.0', storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app' });
      expect(r.headers['cache-control'], host).toBe(APP_VERSION_CACHE_CONTROL);
      expect(APP_VERSION_CACHE_CONTROL).toBe('public, max-age=300');
    }
  });

  it('a malformed query is a 200 `ok` (never a validation error that an old app could misread)', async () => {
    for (const q of ['', 'platform=windows&version=1.0.0', 'platform=android', 'platform=android&version=abc', 'platform=ios&version=1.0.0&build=-5', 'platform=ios&platform=android&version=1.0.0']) {
      const r = await call<AppVersionDto>('GET', path(q));
      expect(r.status, q).toBe(200);
      expect(r.body.status, q).toBe('ok');
    }
  });

  it('keeps `app_release` 5 minutes per process: a console change shows after the cache (here: invalidated)', async () => {
    await putSetting('app_release', REL(), platformDb());
    invalidateAppReleaseSetting();
    expect((await call<AppVersionDto>('GET', path('platform=android&version=1.3.0'))).body.status).toBe('soft');
    await putSetting('app_release', REL({ android: { latest: '1.3.0', min: '1.3.0', soft: null, storeUrl: null } }), platformDb());
    expect((await call<AppVersionDto>('GET', path('platform=android&version=1.3.0'))).body.status, 'cached').toBe('soft');
    invalidateAppReleaseSetting();
    expect((await call<AppVersionDto>('GET', path('platform=android&version=1.3.0'))).body).toEqual({ status: 'ok', latest: '1.3.0', min: '1.3.0', storeUrl: null });
    expect((await call<AppVersionDto>('GET', path('platform=android&version=1.2.9'))).body.status).toBe('force');
    await putSetting('app_release', DEFAULT_PLATFORM_SETTINGS.app_release, platformDb());
    invalidateAppReleaseSetting();
  });

  it('is never throttled (@SkipThrottle): one address, past the global 300 a minute', async () => {
    const ip = freshIp();
    const statuses = new Set<number>();
    for (let i = 0; i < 320; i++) statuses.add((await call('GET', path('platform=ios&version=1.0.0'), { ip })).status);
    expect([...statuses]).toEqual([200]);
  }, 60_000);
});

/* ------------------------------------------------------------------ find-center */

describe.skipIf(!up)('POST /api/public/app/find-center/{start,verify}', () => {
  const start = (phone: string, o: { host?: string; ip?: string; device?: string } = {}) =>
    call<AppFindCenterStartResponse & { code?: string }>('POST', MOBILE_PATHS.publicApp.findCenterStart, { body: { phone, lang: 'ar' }, headers: appHeaders(o.device), host: o.host, ip: o.ip });
  const verify = (challengeId: string, code: string, o: { host?: string } = {}) =>
    call<AppFindCenterVerifyResponse & { code?: string; details?: { attemptsLeft?: number } }>('POST', MOBILE_PATHS.publicApp.findCenterVerify, {
      body: { challengeId, code }, headers: appHeaders(), ...o,
    });
  const appChallenges = async () => (await platformDb().select({ n: sql<number>`count(*)::int` }).from(otpChallenges).where(eq(otpChallenges.purpose, 'app_find_center')))[0]!.n;
  const codeFor = (challengeId: string) => loggedOtps().find((o) => o.challengeId === challengeId)?.code ?? null;
  const waitForCode = async (challengeId: string): Promise<string> => {
    for (let i = 0; i < 100; i++) {
      const c = codeFor(challengeId);
      if (c) return c;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('no code delivered');
  };

  beforeAll(() => setOtpDeliveryModeForTests('log'));

  it('the paths are the contract\'s', () => {
    expect(MOBILE_PATHS.publicApp.findCenterStart).toBe('/api/public/app/find-center/start');
    expect(MOBILE_PATHS.publicApp.findCenterVerify).toBe('/api/public/app/find-center/verify');
  });

  it('CLOSED while `apps.mobile` lists no center — missing row, the default, only `push` / `directory` on: 404 mobile_disabled, nothing stored', async () => {
    await platformDb().execute(sql`delete from platform_settings where key = 'apps'`);
    invalidateAppsSetting();
    const before = await appChallenges();
    for (const s of [null, OFF, { ...OFF, push: true, directory: true }]) {
      if (s) await setApps(s);
      const a = await start(owner);
      expect(a.status).toBe(404);
      expect(a.body.code).toBe('mobile_disabled');
      const b = await verify(randomUUID(), '123456');
      expect(b.status).toBe(404);
      expect(b.body.code).toBe('mobile_disabled');
    }
    expect(await appChallenges()).toBe(before);
  });

  it('the marketing host only: a center host answers 404 (route kind) even while listed', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    for (const host of ['p8afirst.ecms.localhost', 'p8aother.ecms.localhost']) {
      const r = await start(owner, { host });
      expect(r.status, host).toBe(404);
      expect(r.body.code, host).not.toBe('mobile_disabled');
    }
  });

  it('open once ANY center is listed: the same answer for an owner and a stranger; only the owner gets a code', async () => {
    await setApps({ mobile: { allCenters: false, tenantIds: [listedId] }, push: false, directory: false });
    const sent = loggedOtps().length;
    const a = await start(owner);
    const b = await start(stranger);
    for (const r of [a, b]) {
      expect(r.status).toBe(200);
      expect(r.body.challengeId).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.body.otp).toEqual({ channel: null, resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: DEFAULT_PLATFORM_SETTINGS.otp.ttlSec });
    }
    expect(Object.keys(a.body).sort()).toEqual(Object.keys(b.body).sort());
    await waitForCode(a.body.challengeId);
    await new Promise((r) => setTimeout(r, 300));
    expect(codeFor(b.body.challengeId), 'never delivered to a phone that owns no center').toBeNull();
    expect(loggedOtps().slice(sent).map((o) => [o.purpose, o.phoneE164])).toEqual([['app_find_center', owner]]);
    // both challenges stored and counted, under the app's own purpose
    const rows = await platformDb().select().from(otpChallenges).where(sql`${otpChallenges.id} in (${a.body.challengeId}, ${b.body.challengeId})`);
    expect(rows.map((r) => r.purpose)).toEqual(['app_find_center', 'app_find_center']);
    expect(rows.every((r) => r.sendCount === 1)).toBe(true);
  });

  it('verify: the owner\'s LIVE centers, oldest first, each with its primary host and role; a wrong code says the tries left', async () => {
    await setApps({ mobile: { allCenters: false, tenantIds: [listedId] }, push: false, directory: false });
    const s = await start(owner);
    const code = await waitForCode(s.body.challengeId);
    const wrong = await verify(s.body.challengeId, code === '000000' ? '111111' : '000000');
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('otp_invalid');
    expect(wrong.body.details?.attemptsLeft).toBe(OTP_LIMITS.maxAttempts - 1);
    const ok = await verify(s.body.challengeId, code);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({
      centers: [
        { slug: 'p8afirst', primaryHost: 'p8afirst.ecms.localhost', nameAr: 'مركز النور التعليمي', nameEn: 'Al Nour Center', roles: ['owner'] },
        { slug: 'p8asecond', primaryHost: 'p8asecond.ecms.localhost', nameAr: 'مركز الأمل', nameEn: null, roles: ['owner'] },
      ],
    });
    // one use
    expect((await verify(s.body.challengeId, code)).body.code).toBe('otp_invalid');
  });

  it('a web find-center challenge is not one of the app\'s (and the app\'s is not the web\'s)', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    const other = '+201077712302'; // p8aother's owner (the per-number limit of `owner` belongs to the tests above)
    const web = await call<{ challengeId: string }>('POST', API.saas.findCenter.start, { body: { phone: other, lang: 'ar' }, headers: { origin: `http://${PLATFORM}:4300` } });
    expect(web.status).toBe(200);
    const webCode = await waitForCode(web.body.challengeId);
    expect((await verify(web.body.challengeId, webCode)).body.code).toBe('otp_invalid');
    const mine = await start(other);
    const appCode = await waitForCode(mine.body.challengeId);
    const asWeb = await call<{ code: string }>('POST', API.saas.findCenter.verify, { body: { challengeId: mine.body.challengeId, code: appCode }, headers: { origin: `http://${PLATFORM}:4300` } });
    expect(asWeb.body.code).toBe('otp_invalid');
  });

  it('counted per NUMBER together with signup and the web\'s find-center: 3 codes in 15 minutes, from any addresses', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    const phone = '+201077712355';
    expect((await call('POST', API.saas.findCenter.start, { body: { phone, lang: 'ar' }, headers: { origin: `http://${PLATFORM}:4300` } })).status).toBe(200);
    expect((await start(phone)).status).toBe(200);
    expect((await start(phone)).status).toBe(200);
    const fourth = await start(phone);
    expect(fourth.status).toBe(429);
    expect(fourth.body.code).toBe('otp_rate_limited');
  });

  it('per device: from one address, a 6th code from the same device is refused; another device still gets one (§2.11)', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    const ip = freshIp();
    const device = randomUUID();
    const phones = Array.from({ length: 6 }, (_, i) => `+20107771240${i}`);
    for (const phone of phones.slice(0, OTP_LIMITS.perDevicePerHourAppFind)) expect((await start(phone, { ip, device })).status, phone).toBe(200);
    const sixth = await start(phones[5]!, { ip, device });
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('otp_rate_limited');
    expect((await start(phones[5]!, { ip })).status).toBe(200);
    // the challenges carry the device's hash, never its id
    const rows = await platformDb().select({ deviceHash: otpChallenges.deviceHash }).from(otpChallenges)
      .where(sql`${otpChallenges.purpose} = 'app_find_center' and ${otpChallenges.deviceHash} is not null`);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.deviceHash!))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(device);
  });

  it('per address: an IPv6 address counts by its /64 — two addresses of one /64 share the address\'s count, another /64 does not (P8-Q)', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    const a = await start('+201077712501', { ip: '2001:db8:51:7::a1' });
    const b = await start('+201077712502', { ip: '2001:db8:51:7:ffff::b2' });
    const c = await start('+201077712503', { ip: '2001:db8:51:8::a1' });
    for (const r of [a, b, c]) expect(r.status).toBe(200);
    const hashes = await platformDb().select({ id: otpChallenges.id, ipHash: otpChallenges.ipHash }).from(otpChallenges)
      .where(sql`${otpChallenges.id} in (${a.body.challengeId}, ${b.body.challengeId}, ${c.body.challengeId})`);
    const of = (id: string) => hashes.find((h) => h.id === id)!.ipHash;
    expect(of(a.body.challengeId)).toBeTruthy();
    expect(of(b.body.challengeId)).toBe(of(a.body.challengeId));
    expect(of(c.body.challengeId)).not.toBe(of(a.body.challengeId));
  });

  it('bad input is a 422; delivery off is 503 otp_not_configured for every phone', async () => {
    await setApps({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false });
    expect((await start('0123')).status).toBe(422);
    expect((await call('POST', MOBILE_PATHS.publicApp.findCenterStart, { body: { phone: owner, lang: 'fr' }, headers: appHeaders() })).status).toBe(422);
    expect((await verify('not-a-uuid', '123456')).status).toBe(422);
    expect((await verify(randomUUID(), '12345')).status).toBe(422);
    setOtpDeliveryModeForTests('off');
    try {
      for (const phone of [owner, stranger]) {
        const r = await start(phone);
        expect(r.status).toBe(503);
        expect(r.body.code).toBe('otp_not_configured');
      }
    } finally {
      setOtpDeliveryModeForTests('log');
    }
  });
});
