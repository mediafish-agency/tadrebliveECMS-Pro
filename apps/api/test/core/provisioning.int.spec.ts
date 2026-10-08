/**
 * Integration (local docker Postgres on 5433): migrate the platform DB, provision a throw-away center through
 * the platform API, log in as its owner on the center host, refresh (rotation + reuse detection), isolation.
 * Skipped when the database is not reachable. Everything it creates is dropped afterwards.
 */
import './test-env.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEEDED_ROLES, type AuthResponse, type CreateTenantResponse, type ProvisionStatus } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { HealthModule } from '../../src/health/health.module.js';
import { PlatformModule } from '../../src/platform/platform.module.js';
import { migratePlatform } from '../../src/db/migrator.js';
import { platformDb, platformPool } from '../../src/db/platform-db.js';
import { platformAdmins, tenants } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
import { pg } from '../../src/db/pg.js';
import { dbReachable } from './test-env.js';

interface Res<T = unknown> {
  status: number;
  body: T;
  cookies: string[];
}

const suffix = Date.now().toString(36);
const SLUG = `a2t${suffix}`;
const ADMIN_EMAIL = `a2-${suffix}@test.local`;
const ADMIN_PASSWORD = 'Platform-pw-123';
const OWNER_PASSWORD = 'Owner-pw-123';
const PLATFORM = 'ecms.localhost';
const CENTER = `${SLUG}.ecms.localhost`;

let app: NestExpressApplication;
let port = 0;

function call<T>(method: string, path: string, opts: { host: string; body?: unknown; token?: string; cookie?: string; ecms?: boolean }): Promise<Res<T>> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { host: opts.host, 'accept-language': 'ar' };
  if (payload) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.ecms) headers['x-ecms'] = '1';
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

const refreshCookie = (r: Res): string => {
  const c = r.cookies.find((x) => x.startsWith('ecms_rt='));
  if (!c) throw new Error('no refresh cookie');
  return c.split(';')[0]!;
};

const up = await dbReachable();

describe.skipIf(!up)('provisioning + auth (integration)', () => {
  let platformToken = '';
  let ownerToken = '';
  let ownerCookie = '';
  let created: CreateTenantResponse;

  beforeAll(async () => {
    await migratePlatform();
    await platformDb().insert(platformAdmins).values({ email: ADMIN_EMAIL, name: 'A2 test admin', passwordHash: await hashPassword(ADMIN_PASSWORD) });
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, PlatformModule, HealthModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    if (!app) return;
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.slug, SLUG));
    if (t) {
      await tenantPools().evictNow(t.dbName);
      const client = await platformPool().connect();
      try {
        await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(t.dbName)} WITH (FORCE)`);
      } finally {
        client.release();
      }
      await platformDb().delete(tenants).where(eq(tenants.id, t.id));
    }
    await platformDb().delete(platformAdmins).where(eq(platformAdmins.email, ADMIN_EMAIL));
    await app.close(); // closes the tenant pools and the platform pool
  }, 60_000);

  it('serves health in the public context and boot on the platform host', async () => {
    expect((await call('GET', '/api/public/health', { host: 'whatever.example' })).status).toBe(200);
    const boot = await call<{ kind: string }>('GET', '/api/boot', { host: PLATFORM });
    expect(boot.body.kind).toBe('platform');
    expect((await call('GET', '/api/boot', { host: CENTER })).status).toBe(404);
  });

  it('platform admin logs in and provisions a center', async () => {
    const login = await call<AuthResponse>('POST', '/api/auth/login', { host: PLATFORM, body: { login: ADMIN_EMAIL.toUpperCase(), password: ADMIN_PASSWORD } });
    expect(login.status).toBe(200);
    expect(login.body.user.kind).toBe('platform');
    platformToken = login.body.accessToken;

    const res = await call<CreateTenantResponse>('POST', '/api/platform/tenants', {
      host: PLATFORM, token: platformToken,
      body: { slug: SLUG, nameAr: 'مركز الاختبار', nameEn: 'Test Center', ownerName: 'مدير الاختبار', ownerPhone: '+20 10 1234 5678', ownerPassword: OWNER_PASSWORD },
    });
    expect(res.status).toBe(201);
    created = res.body;
    expect(created.ownerLogin).toBe('01012345678');
    expect(created.ownerPassword).toBe(OWNER_PASSWORD);

    let status: ProvisionStatus = created.status;
    for (let i = 0; i < 100 && status.status === 'provisioning'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      status = (await call<ProvisionStatus>('GET', `/api/platform/tenants/${created.tenantId}/status`, { host: PLATFORM, token: platformToken })).body;
    }
    expect(status.status).toBe('active');
    expect(status.steps.every((s) => s.state === 'done')).toBe(true);

    const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${SLUG}`, max: 1 });
    try {
      const seeded = await pool.query<{ grades: number; plans: number; roles: number; dp: number | null }>(
        'select (select count(*) from grades)::int grades, (select count(*) from payment_plans)::int plans, (select count(*) from roles)::int roles, (select default_plan_id from center_settings) dp');
      expect(seeded.rows[0]).toMatchObject({ grades: 14, plans: 4, roles: 7 });
      // the migrations ran before the seed: the system roles come in SEEDED_ROLES order (the owner first, the kiosk last)
      const order = await pool.query<{ key: string }>('select key from roles order by id');
      expect(order.rows.map((r) => r.key)).toEqual(SEEDED_ROLES.map((r) => r.key));
      expect(seeded.rows[0]!.dp).not.toBeNull();
    } finally {
      await pool.end();
    }
    const [row] = await platformDb().select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, created.tenantId));
    expect(row!.settings).not.toHaveProperty('pendingOwner');
  }, 60_000);

  it('owner logs in on the center host by phone (any format) and gets the boot info', async () => {
    const boot = await call<{ kind: string; tenant: { slug: string; nameAr: string } }>('GET', '/api/boot', { host: CENTER });
    expect(boot.body).toMatchObject({ kind: 'tenant', tenant: { slug: SLUG, nameAr: 'مركز الاختبار' } });

    const bad = await call<{ code: string }>('POST', '/api/auth/login', { host: CENTER, body: { login: '01012345678', password: 'wrong-password' } });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('invalid_credentials');

    const login = await call<AuthResponse>('POST', '/api/auth/login', { host: CENTER, body: { login: '١٠١٢٣٤٥٦٧٨', password: OWNER_PASSWORD } });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ kind: 'tenant', isOwner: true, login: '01012345678', roles: ['owner'], settings: { lang: 'ar', pageSize: 80 } });
    ownerToken = login.body.accessToken;
    ownerCookie = refreshCookie(login);
    expect(login.cookies[0]).toMatch(/HttpOnly/i);
    expect(login.cookies[0]).toMatch(/SameSite=Strict/i);

    const me = await call<{ id: number }>('GET', '/api/auth/me', { host: CENTER, token: ownerToken });
    expect(me.status).toBe(200);
  });

  it('isolates tokens per host', async () => {
    expect((await call('GET', '/api/auth/me', { host: PLATFORM, token: ownerToken })).status).toBe(401);
    expect((await call('GET', '/api/auth/me', { host: CENTER, token: platformToken })).status).toBe(401);
    expect((await call('GET', `/api/platform/tenants/${created.tenantId}/status`, { host: CENTER, token: ownerToken })).status).toBe(404);
    expect((await call('GET', '/api/settings/domains', { host: CENTER, token: ownerToken })).status).toBe(200);
  });

  it('rotates the refresh token and detects reuse', async () => {
    expect((await call('POST', '/api/auth/refresh', { host: CENTER, cookie: ownerCookie })).status).toBe(403); // X-ECMS header missing
    const anonymous = await call('POST', '/api/auth/refresh', { host: CENTER, ecms: true });
    expect(anonymous.status).toBe(204); // no cookie at all: no session (a pre-login page load), not an error
    expect(anonymous.cookies).toEqual([]);

    const r1 = await call<AuthResponse>('POST', '/api/auth/refresh', { host: CENTER, cookie: ownerCookie, ecms: true });
    expect(r1.status).toBe(200);
    expect(r1.body.accessToken).toBeTruthy();
    const rotated = refreshCookie(r1);
    expect(rotated).not.toBe(ownerCookie);

    // age the rotation beyond the grace window, then replay the old token → whole family revoked
    const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${SLUG}`, max: 1 });
    try {
      await pool.query(`update user_sessions set revoked_at = now() - interval '1 minute' where revoked_at is not null`);
    } finally {
      await pool.end();
    }
    const replay = await call<{ code: string }>('POST', '/api/auth/refresh', { host: CENTER, cookie: ownerCookie, ecms: true });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('refresh_reused');
    expect((await call('POST', '/api/auth/refresh', { host: CENTER, cookie: rotated, ecms: true })).status).toBe(401);
  });

  it('suspends and re-activates the center', async () => {
    const s = await call<ProvisionStatus>('POST', `/api/platform/tenants/${created.tenantId}/suspend`, { host: PLATFORM, token: platformToken });
    expect(s.body.status).toBe('suspended');
    const blocked = await call<{ code: string }>('GET', '/api/boot', { host: CENTER });
    expect(blocked.status).toBe(423);
    expect(blocked.body.code).toBe('tenant_suspended');
    await call('POST', `/api/platform/tenants/${created.tenantId}/activate`, { host: PLATFORM, token: platformToken });
    expect((await call('GET', '/api/boot', { host: CENTER })).status).toBe(200);
  });

  it('logout kills the session', async () => {
    const login = await call<AuthResponse>('POST', '/api/auth/login', { host: CENTER, body: { login: '01012345678', password: OWNER_PASSWORD } });
    const cookie = refreshCookie(login);
    expect((await call('POST', '/api/auth/logout', { host: CENTER, cookie, ecms: true })).status).toBe(200);
    expect((await call('POST', '/api/auth/refresh', { host: CENTER, cookie, ecms: true })).status).toBe(401);
  });
});
