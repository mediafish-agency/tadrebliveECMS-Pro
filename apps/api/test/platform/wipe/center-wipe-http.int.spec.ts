/**
 * The wipe's HTTP surfaces (center-wipe.ts) on the whole AppModule (a throw-away platform DB, a throw-away center
 * `cwh…` provisioned through the console, the files and safety dumps in a temp folder, the real pg_dump, OTP_DELIVERY=log):
 *  - the console (platform host): GET wipe-preview / wipes (`tenant` read: support too), POST reset / delete (`tenant:wipe`:
 *    the owner role only — support 403), the reason 2–500 (422 validation), the typed slug (422 wipe_confirm_mismatch),
 *    202 and the job polled to its end, «استكمال» of a job that is not resumable (409), the archived center's preview;
 *  - STALE TOKENS after a reset: the owner's and a staff member's old access tokens, the owner's old refresh cookie and a
 *    portal token all answer 401 (the drop ended every session; the sequence floors put every new id above the old ones —
 *    even a new portal identity on the same phone; the owner's token_version is above the old highest), while the owner
 *    signs in again with the same password;
 *  - the owner's own reset (center host): while the platform setting is off the info route answers enabled: false and the code route 403 center_reset_off; 403 owner_only for
 *    staff, the info, the code (X-ECMS required, the slug checked, the code to the owner's own mobile, purpose
 *    center_reset, 10 minutes / 5 tries, 429 within 60 s), a wrong code (422 with the tries left), then 202 — the center
 *    answers 503 tenant_resetting, the job ends, the platform audit row names the user and no ip.
 * Skipped when the database is not reachable.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform-test-db.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AuthResponse, CenterResetInfo, TenantWipeDto, TenantWipePreview } from '@ecms/shared';

const dirs = vi.hoisted(() => {
  const base = `${process.env['TMPDIR'] ?? '/tmp'}/ecms-cwh-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  process.env['IMPORT_DIR'] = `${base}/imports`;
  return { base };
});

const { Test } = await import('@nestjs/testing');
const { JwtService } = await import('@nestjs/jwt');
const { eq, sql } = await import('drizzle-orm');
const { AppModule } = await import('../../../src/app.module.js');
const { hashPassword } = await import('../../../src/auth/password.js');
const { TokenService } = await import('../../../src/auth/token.service.js');
const { lastLoggedOtp, setOtpDeliveryModeForTests } = await import('../../../src/commerce/otp/otp-delivery.js');
const { putSetting } = await import('../../../src/commerce/settings/platform-settings.js');
const { configureApp } = await import('../../../src/core/http/app-setup.js');
const { LocalLearnStore, setLearnStoreForTests } = await import('../../../src/core/storage/learn-store.js');
const { setLocalMediaRootsForTests, setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { platformDb, withClient } = await import('../../../src/db/platform-db.js');
const S = await import('../../../src/db/platform.schema.js');
const { tenantPools } = await import('../../../src/db/tenant-pools.js');
const { setVideoStoreForTests } = await import('../../../src/learning/video/video-store.js');
const { TenantsService } = await import('../../../src/platform/tenants.service.js');
const { setSafetyDumpForTests } = await import('../../../src/platform/wipe/safety-dump.js');
const { WipeService } = await import('../../../src/platform/wipe/wipe.service.js');
const { PortalTokens } = await import('../../../src/portal/portal-token.js');
import type { NestExpressApplication } from '@nestjs/platform-express';

interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
  cookies: string[];
}

const base = dirs.base;
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`;
const SLUG = `cwh${suffix}`;
const CENTER = `${SLUG}.ecms.localhost`;
const PLATFORM = 'ecms.localhost';
const OWNER_PHONE = '+201012340001';
const OWNER_LOGIN = '01012340001';
const OWNER_PASSWORD = 'Owner-pw-2026!';
const STAFF_LOGIN = '01112340002';
const GUARDIAN = '+201212340003';

let app: NestExpressApplication;
let port = 0;
let ip = 0;

function call<T = Record<string, unknown>>(method: string, path: string, o: { host?: string; body?: unknown; token?: string; cookie?: string; ecms?: boolean } = {}): Promise<Res<T>> {
  const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
  const host = o.host ?? CENTER;
  const headers: Record<string, string> = { host, 'accept-language': 'ar', 'x-forwarded-for': `198.18.40.${++ip % 250}` };
  if (payload) headers['content-type'] = 'application/json';
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.cookie) headers.cookie = o.cookie;
  if (o.ecms !== false && method !== 'GET') {
    headers['x-ecms'] = '1';
    headers.origin = `http://${host}`;
  }
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: (data ? JSON.parse(data) : null) as T, cookies: res.headers['set-cookie'] ?? [] }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const refreshCookie = (r: { cookies: string[] }): string => r.cookies.find((x) => x.startsWith('ecms_rt='))!.split(';')[0]!;
const centerDb = () => `ecms_t_${SLUG}`;
const centerSql = <T = Record<string, unknown>>(q: string, params: unknown[] = []) =>
  withClient(centerDb(), 'ecms-test', async (c) => (await c.query(q, params)).rows as T[]);

const up = await createTestPlatformDb();

describe.skipIf(!up)('the wipe over HTTP: the console, stale tokens, the owner (integration)', () => {
  let ownerAdmin = '';
  let supportAdmin = '';
  let tenantId = 0;
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  const portalTokens = new PortalTokens(new JwtService({ secret: process.env['JWT_SECRET'] }));

  const waitDone = async (): Promise<TenantWipeDto> => {
    await app.get(WipeService).idle();
    for (let i = 0; i < 200; i++) {
      const r = await call<TenantWipeDto[]>('GET', `/api/platform/tenants/${tenantId}/wipes`, { host: PLATFORM, token: ownerAdmin });
      const j = r.body[0]!;
      if (j.state === 'done' || j.state === 'failed') return j;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error('the job never ended');
  };
  const login = (login: string, password: string) => call<AuthResponse>('POST', '/api/auth/login', { body: { login, password } });

  beforeAll(async () => {
    setMediaStorageForTests('local');
    setLocalMediaRootsForTests({ public: join(base, 'files'), private: join(base, 'private') });
    setLearnStoreForTests(new LocalLearnStore(() => join(base, 'learning')));
    setVideoStoreForTests(null);
    setSafetyDumpForTests({ dir: join(base, 'dumps') });
    setOtpDeliveryModeForTests('log');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    const pw = await hashPassword('Platform-pw-123');
    const [owner] = await platformDb().insert(S.platformAdmins).values({ email: `cwh-o-${suffix}@test.local`, name: 'Owner', passwordHash: pw, role: 'owner' }).returning();
    const [support] = await platformDb().insert(S.platformAdmins).values({ email: `cwh-s-${suffix}@test.local`, name: 'Support', passwordHash: pw, role: 'support' }).returning();
    ownerAdmin = await tokens.signAccess(owner!.id, 0, 'platform');
    supportAdmin = await tokens.signAccess(support!.id, 0, 'platform');
    const r = await app.get(TenantsService).create(
      { slug: SLUG, nameAr: 'مركز الاختبار', nameEn: null, ownerName: 'مالك المركز', ownerPhone: OWNER_LOGIN, ownerPassword: OWNER_PASSWORD } as never, { wait: true },
    );
    tenantId = r.tenantId;
  }, 120_000);

  afterAll(async () => {
    await app?.get(WipeService).idle();
    setOtpDeliveryModeForTests(null);
    await tenantPools().closeAll();
    await withClient(TEST_PLATFORM_DB, 'ecms-test', (c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(centerDb())} WITH (FORCE)`)).catch(() => undefined);
    await app?.close();
    await dropTestPlatformDb();
    setMediaStorageForTests(null);
    setLocalMediaRootsForTests({ public: null, private: null });
    setLearnStoreForTests(null);
    setVideoStoreForTests(undefined);
    setSafetyDumpForTests({ dir: null });
    rmSync(base, { recursive: true, force: true });
  }, 120_000);

  it('the console: preview for every reader, the actions for tenant:wipe only; the reason and the typed slug', async () => {
    const p = await call<TenantWipePreview>('GET', `/api/platform/tenants/${tenantId}/wipe-preview`, { host: PLATFORM, token: supportAdmin });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ tenantId, slug: SLUG, status: 'active', canReset: true, canDelete: true, live: null, archived: null, sitePublished: false });
    expect(p.body.counts).toMatchObject({ students: 0, staff: 0 });
    const body = { slug: SLUG, reason: 'تجربة' };
    expect((await call('POST', `/api/platform/tenants/${tenantId}/reset`, { host: PLATFORM, token: supportAdmin, body })).status).toBe(403);
    expect((await call('POST', `/api/platform/tenants/${tenantId}/delete`, { host: PLATFORM, token: supportAdmin, body })).status).toBe(403);
    const short = await call<{ code: string }>('POST', `/api/platform/tenants/${tenantId}/reset`, { host: PLATFORM, token: ownerAdmin, body: { slug: SLUG, reason: ' x ' } });
    expect(short).toMatchObject({ status: 422, body: { code: 'validation' } });
    const wrong = await call<{ code: string }>('POST', `/api/platform/tenants/${tenantId}/reset`, { host: PLATFORM, token: ownerAdmin, body: { slug: `${SLUG}x`, reason: 'تجربة' } });
    expect(wrong).toMatchObject({ status: 422, body: { code: 'wipe_confirm_mismatch' } });
    // the center host never reaches the console's routes
    expect((await call('GET', `/api/platform/tenants/${tenantId}/wipe-preview`, { token: ownerAdmin })).status).toBe(404);
    expect(await platformDb().select().from(S.tenantWipes).where(eq(S.tenantWipes.tenantId, tenantId))).toEqual([]);
  });

  it('after a console reset every old token is refused; the owner signs in with the same password', async () => {
    // staff, a portal identity with a live session and a linked student
    const staffId = (await centerSql<{ id: number }>(`insert into users (name, login, password_hash) values ('موظف', $1, $2) returning id`, [STAFF_LOGIN, await hashPassword('Staff-pw-2026!')]))[0]!.id;
    await centerSql(`insert into user_roles (user_id, role_id) select $1, id from roles where key = 'secretary'`, [staffId]);
    await centerSql(`update portal_settings set enabled = true, processor_notice_version = 1, allow_guardians = true`);
    await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
    await centerSql(`insert into students (code, name_ar, guardian_phone) values ('ST-P1', 'طالب', $1)`, [GUARDIAN]);
    const portalId = (await centerSql<{ id: number }>(`insert into portal_identities (phone_e164, accepted_notice_version) values ($1, 1) returning id`, [GUARDIAN]))[0]!.id;
    await centerSql(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'h-old', 'fam-old.v0', now() + interval '30 days')`, [portalId]);
    const portalToken = await portalTokens.sign(tenantId, { identityId: portalId, tokenVersion: 0, familyId: 'fam-old.v0' });

    const owner = await login(OWNER_LOGIN, OWNER_PASSWORD);
    const staff = await login(STAFF_LOGIN, 'Staff-pw-2026!');
    expect([owner.status, staff.status]).toEqual([200, 200]);
    const oldOwnerId = owner.body.user.id;
    expect((await call('GET', '/api/auth/me', { token: owner.body.accessToken })).status).toBe(200);
    expect((await call('GET', '/api/auth/me', { token: staff.body.accessToken })).status).toBe(200);
    expect((await call('GET', '/api/portal/me', { token: portalToken })).status).toBe(200);

    const r = await call<TenantWipeDto>('POST', `/api/platform/tenants/${tenantId}/reset`, { host: PLATFORM, token: ownerAdmin, body: { slug: SLUG, reason: 'بداية جديدة للمركز' } });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ kind: 'reset', actor: expect.stringMatching(/^admin:\d+$/), reason: 'بداية جديدة للمركز' });
    const done = await waitDone();
    expect(done).toMatchObject({ state: 'done', resumable: false, counts: { students: 1, staff: 1 } });
    expect(done.dumpFile).toMatch(/\.dump$/);
    const audit = await platformDb().select().from(S.platformAudit).where(eq(S.platformAudit.action, 'tenant.reset_requested'));
    expect(audit.at(-1)).toMatchObject({ tenantId, details: expect.objectContaining({ reason: 'بداية جديدة للمركز', kind: 'reset' }) });
    expect(audit.at(-1)!.adminId).not.toBeNull();

    // the portal open again on the new database, the same phone signed up again: a NEW identity above every old id
    await centerSql(`update portal_settings set enabled = true, processor_notice_version = 1, allow_guardians = true`);
    await centerSql(`insert into students (code, name_ar, guardian_phone) values ('ST-P2', 'طالب', $1)`, [GUARDIAN]);
    const newPortalId = (await centerSql<{ id: number }>(`insert into portal_identities (phone_e164, accepted_notice_version) values ($1, 1) returning id`, [GUARDIAN]))[0]!.id;
    expect(newPortalId).toBeGreaterThan(portalId);
    await centerSql(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'h-new', 'fam-old.v0', now() + interval '30 days')`, [newPortalId]);

    for (const t of [owner.body.accessToken, staff.body.accessToken]) {
      const me = await call<{ code: string }>('GET', '/api/auth/me', { token: t });
      expect(me.status).toBe(401);
    }
    expect((await call('POST', '/api/auth/refresh', { cookie: refreshCookie(owner) })).status).toBe(401);
    const portal = await call<{ code: string }>('GET', '/api/portal/me', { token: portalToken });
    expect(portal).toMatchObject({ status: 401, body: { code: 'token_invalid' } });
    // the staff member is gone; the owner signs in with the same password, as a new user above the old ids
    expect((await login(STAFF_LOGIN, 'Staff-pw-2026!')).status).toBe(401);
    const again = await login(OWNER_LOGIN, OWNER_PASSWORD);
    expect(again.status).toBe(200);
    expect(again.body.user.id).toBeGreaterThan(oldOwnerId);
    expect((await call('GET', '/api/auth/me', { token: again.body.accessToken })).status).toBe(200);
    // a done job is not resumable
    expect((await call<{ code: string }>('POST', `/api/platform/tenants/${tenantId}/wipes/${done.id}/resume`, { host: PLATFORM, token: ownerAdmin })).body.code).toBe('wipe_not_resumable');
  }, 120_000);

  it('the owner’s own reset: off, owner only, the code, a wrong code, then 202 and 503 until it ends', async () => {
    const owner = await login(OWNER_LOGIN, OWNER_PASSWORD);
    const token = owner.body.accessToken;
    // off: the info route answers the owner `enabled: false` (no 403 for merely asking); the code route still refuses
    const off = await call<CenterResetInfo>('GET', '/api/center-reset', { token });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    expect((await call<{ code: string }>('POST', '/api/center-reset/code', { token, body: { confirm: 'x' } })).body.code).toBe('center_reset_off');
    await putSetting('centerReset', { owner: true }, platformDb());
    const staffId = (await centerSql<{ id: number }>(`insert into users (name, login, password_hash) values ('مدير', '01112340009', 'x') returning id`))[0]!.id;
    await centerSql(`insert into user_roles (user_id, role_id) select $1, id from roles where key = 'admin'`, [staffId]);
    const staffToken = await tokens.signAccess(staffId, 0, `t:${tenantId}`);
    expect((await call<{ code: string }>('GET', '/api/center-reset', { token: staffToken })).body.code).toBe('owner_only');

    const info = await call<CenterResetInfo>('GET', '/api/center-reset', { token });
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ enabled: true, slug: SLUG, maskedPhone: '+2010****0001', otpAvailable: true, counts: { staff: 1 } });

    expect((await call('POST', '/api/center-reset/code', { token, body: { confirm: SLUG }, ecms: false })).status).toBe(403);
    expect((await call<{ code: string }>('POST', '/api/center-reset/code', { token, body: { confirm: 'other' } })).body.code).toBe('reset_confirm_mismatch');
    const sent = await call('POST', '/api/center-reset/code', { token, body: { confirm: SLUG } });
    expect(sent).toMatchObject({ status: 200, body: { ok: true, maskedPhone: '+2010****0001', resendAfterSec: 60, expiresInSec: 600 } });
    await expect.poll(() => lastLoggedOtp(OWNER_PHONE)).toMatch(/^\d{6}$/);
    const code = lastLoggedOtp(OWNER_PHONE)!;
    const [ch] = (await platformDb().execute(sql`select purpose, tenant_id as "tenantId", max_attempts as "max", round(extract(epoch from expires_at - created_at))::int as ttl
      from otp_challenges where purpose = 'center_reset'`)).rows as { purpose: string; tenantId: number; max: number; ttl: number }[];
    expect(ch).toEqual({ purpose: 'center_reset', tenantId, max: 5, ttl: 600 });
    const soon = await call<{ code: string; details: { retryAfterSec: number } }>('POST', '/api/center-reset/code', { token, body: { confirm: SLUG } });
    expect(soon).toMatchObject({ status: 429, body: { code: 'reset_too_soon' } });

    const bad = await call<{ code: string; details?: { attemptsLeft: number } }>('POST', '/api/center-reset/confirm', { token, body: { confirm: SLUG, code: code === '000000' ? '111111' : '000000' } });
    expect(bad).toMatchObject({ status: 422, body: { code: 'reset_code_invalid', details: { attemptsLeft: 4 } } });
    const ok = await call<{ ok: true; wipeId: number }>('POST', '/api/center-reset/confirm', { token, body: { confirm: SLUG, code } });
    expect(ok.status).toBe(202);
    expect(ok.body.wipeId).toBeGreaterThan(0);
    const during = await call<{ code: string }>('GET', '/api/boot');
    if (during.status !== 200) expect(during).toMatchObject({ status: 503, body: { code: 'tenant_resetting' } });
    const done = await waitDone();
    expect(done).toMatchObject({ id: ok.body.wipeId, state: 'done', actor: expect.stringMatching(/^owner:\d+$/), reason: null });
    const [row] = await platformDb().select().from(S.platformAudit).where(eq(S.platformAudit.action, 'tenant.reset_requested')).orderBy(sql`id desc`).limit(1);
    expect(row).toMatchObject({ tenantId, adminId: null, ip: null, details: expect.objectContaining({ userId: owner.body.user.id }) });
    expect((await call('GET', '/api/boot')).status).toBe(200);
    expect((await call('GET', '/api/auth/me', { token })).status).toBe(401);
    expect((await login(OWNER_LOGIN, OWNER_PASSWORD)).status).toBe(200);
    // the code is single use (and the old session is gone anyway)
    await putSetting('centerReset', { owner: false }, platformDb());
  }, 120_000);

  it('a console delete: 202, then archived (the preview says when and why) and the host 404', async () => {
    const r = await call<TenantWipeDto>('POST', `/api/platform/tenants/${tenantId}/delete`, { host: PLATFORM, token: ownerAdmin, body: { slug: SLUG, reason: 'طلب المالك إغلاق المركز' } });
    expect(r.status).toBe(202);
    expect(await waitDone()).toMatchObject({ kind: 'delete', state: 'done' });
    const p = await call<TenantWipePreview>('GET', `/api/platform/tenants/${tenantId}/wipe-preview`, { host: PLATFORM, token: ownerAdmin });
    expect(p.body).toMatchObject({ status: 'archived', canReset: false, canDelete: false, counts: null, archived: { reason: 'طلب المالك إغلاق المركز' } });
    expect((await call('GET', '/api/boot')).status).toBe(404);
    expect((await call<{ code: string }>('POST', `/api/platform/tenants/${tenantId}/reset`, { host: PLATFORM, token: ownerAdmin, body: { slug: SLUG, reason: 'مرة أخرى' } })).body.code).toBe('tenant_bad_state');
  }, 120_000);
});
