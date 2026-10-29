/**
 * The public receipt and the center logo through a real Nest HTTP server on an ephemeral port, with the real global
 * guards (route kind, throttler, JWT, permissions) and the request context of a center host, as the tenancy
 * middleware builds it (ECMS_DOMAIN_TEST_DB, see notifications/fixtures.ts):
 *  - GET /api/public/receipts/:token needs no sign-in: 200 with no-store / noindex / no-referrer; a malformed token is
 *    404 receipt_link_invalid without touching the database; an unknown one is the same 404; 61 a minute → 429;
 *  - the logo: SVG → 422, too large → 413, a PNG → 200 and boot's logoUrl; GET → 200 with an ETag (immutable with
 *    ?v=etag), If-None-Match → 304; DELETE then GET → 404; without settings:center → 403; an old external
 *    logo_url is never sent to clients.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { API, LOGO_LIMITS, RECEIPT_TOKEN_RE, type BootResponse, type CenterSettings, type CollectPaymentResponse, type PublicReceiptData } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb, TenantDb } from '../../src/db/types.js';
import { BillingModule } from '../../src/modules/billing/billing.module.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { SettingsModule } from '../../src/modules/settings/settings.module.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { png } from '../helpers/images.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db: realDb, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

/** Every use of the tenant database by a request (the handle is wrapped): a malformed token must not add any. */
let dbTouches = 0;
const db = new Proxy(realDb, {
  get(target, prop, receiver) {
    dbTouches++;
    const v = Reflect.get(target, prop, receiver) as unknown;
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
  },
}) as TenantDb;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

interface Res {
  status: number;
  headers: Headers;
  json: unknown;
  bytes: Buffer;
}

async function call(method: string, path: string, o: { token?: string; body?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  let body: FormData | string | undefined;
  if (o.form) body = o.form;
  else if (o.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  const res = await fetch(base + path, { method, headers, body });
  const bytes = Buffer.from(await res.arrayBuffer());
  let json: unknown = null;
  if ((res.headers.get('content-type') ?? '').includes('json')) json = JSON.parse(bytes.toString('utf8'));
  return { status: res.status, headers: res.headers, json, bytes };
}

const upload = (token: string, data: Uint8Array, name = 'logo.png', type = 'image/png') => {
  const form = new FormData();
  form.append('file', new Blob([data], { type }), name);
  return call('PUT', API.settings.centerLogo, { token, form });
};

/** an admin (settings:center), not an owner: other specs on this database count the owners */
let admin: TestUser;
let secretary: TestUser;
let adminToken = '';
let secretaryToken = '';
let savedLogoUrl: string | null = null;
let receiptCalls = 0;

beforeAll(async () => {
  if (!up) return;
  admin = await mkUser(realDb, ['admin'], { session: true });
  secretary = await mkUser(realDb, ['secretary'], { session: true });
  adminToken = await tokens.signAccess(admin.id, 0, audience);
  secretaryToken = await tokens.signAccess(secretary.id, 0, audience);
  const r = await realDb.execute(sql`select logo_url as "logoUrl" from center_settings where id = 1`);
  savedLogoUrl = (r.rows[0] as { logoUrl: string | null } | undefined)?.logoUrl ?? null;

  // the global exception filter, as TenancyModule provides it (its middleware is replaced by the context below)
  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, BillingModule, SettingsModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.use((req: { ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant: TEST_TENANT, db, lang: 'ar', host: 'test.ecms.localhost', ip: req.ip,
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (up) {
    await realDb.execute(sql`update users set active = false where id = any(${pgArray([admin?.id ?? 0, secretary?.id ?? 0])}::int[])`);
    await realDb.execute(sql`delete from center_logo`);
    await realDb.execute(sql`update center_settings set logo_url = ${savedLogoUrl} where id = 1`);
  }
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

const receipt = (token: string) => {
  receiptCalls++;
  return call('GET', API.publicReceipt(token));
};

describe('public receipt over HTTP (no sign-in)', () => {
  keepActive(realDb, () => [admin, secretary]);
  let publicUrl = '';

  it('200 for a valid token, with no-store / noindex / no-referrer, and only the whitelisted fields', async (t) => {
    need(t);
    const studentId = await mkStudent(realDb);
    const paid = await call('POST', API.billing.collect, { token: adminToken, body: { studentId, amount: 120, method: 'cash' } });
    expect(paid.status).toBe(201);
    const { paymentId } = paid.json as CollectPaymentResponse;
    const tok = ((await realDb.execute(sql`select public_token as t from payments where id = ${paymentId}`)).rows[0] as { t: string }).t;
    expect(tok).toMatch(RECEIPT_TOKEN_RE);

    const r = await receipt(tok);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    const body = r.json as PublicReceiptData;
    expect(body).toMatchObject({ payment: { amount: 120, state: 'posted' }, balanceAt: 'payment' });
    expect(body).not.toHaveProperty('receivedBy');
    expect(body.student).toEqual({ code: expect.any(String), name: expect.any(String) });
    expect(body.payment).not.toHaveProperty('id');
    publicUrl = body.publicUrl;
    expect(publicUrl.endsWith(`/r/${tok}`)).toBe(true);

    // the staff receipt carries the same link
    const staff = await call('GET', API.billing.receipt(paymentId), { token: adminToken });
    expect((staff.json as { publicUrl: string }).publicUrl).toBe(publicUrl);
  });

  it('a malformed token: 404 receipt_link_invalid without touching the database (headers too)', async (t) => {
    need(t);
    for (const bad of ['short', 'A'.repeat(23), `${'A'.repeat(21)}!`, `${'A'.repeat(21)}%2F`, '1 or 1=1--aaaaaaaaaaaa']) {
      const before = dbTouches;
      const r = await receipt(encodeURIComponent(bad));
      expect(r.status, bad).toBe(404);
      expect(r.json).toMatchObject({ code: 'receipt_link_invalid', message: { ar: expect.any(String), en: expect.any(String) } });
      expect(r.headers.get('cache-control')).toBe('no-store');
      expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(dbTouches - before, `database used for ${bad}`).toBe(0);
    }
  });

  it('an unknown token: the same 404 (after a lookup: the counter above does see database use)', async (t) => {
    need(t);
    const before = dbTouches;
    const r = await receipt('Zz9_-'.repeat(4) + 'ab');
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ code: 'receipt_link_invalid' });
    expect(dbTouches).toBeGreaterThan(before);
  });

  it('throttled: the 61st request within a minute is 429', async (t) => {
    need(t);
    let ok = receiptCalls; // every earlier call of this route in this file counted
    let limited: Res | null = null;
    for (let i = 0; i < 80 && !limited; i++) {
      const r = await receipt('x');
      if (r.status === 429) limited = r;
      else ok++;
    }
    expect(limited?.status).toBe(429);
    expect(limited?.json).toMatchObject({ code: 'too_many_requests' });
    expect(ok).toBe(60);
  });
});

describe('center logo over HTTP', () => {
  keepActive(realDb, () => [admin, secretary]);
  let logoUrl = '';
  let etag = '';

  it('refuses SVG (422 logo_invalid_type), an oversized file (413 logo_too_large) and a missing file (422)', async (t) => {
    need(t);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    const r1 = await upload(adminToken, svg, 'logo.png', 'image/png');
    expect(r1.status).toBe(422);
    expect(r1.json).toMatchObject({ code: 'logo_invalid_type' });

    const big = Buffer.concat([png(8, 8), Buffer.alloc(LOGO_LIMITS.maxBytes)]);
    const r2 = await upload(adminToken, big);
    expect(r2.status).toBe(413);
    expect(r2.json).toMatchObject({ code: 'logo_too_large', message: { ar: expect.stringContaining('300') } });

    const r3 = await call('PUT', API.settings.centerLogo, { token: adminToken, form: new FormData() });
    expect(r3.status).toBe(422);
    expect(r3.json).toMatchObject({ code: 'logo_required' });

    const r4 = await upload(adminToken, png(1200, 100));
    expect(r4.status).toBe(422);
    expect(r4.json).toMatchObject({ code: 'logo_too_big_dimensions' });
  });

  it('403 without settings:center (upload and delete)', async (t) => {
    need(t);
    expect((await upload(secretaryToken, png(64, 64))).status).toBe(403);
    expect((await call('DELETE', API.settings.centerLogo, { token: secretaryToken })).status).toBe(403);
    expect((await upload('', png(64, 64))).status).toBe(401);
  });

  it('a PNG: 200, logo_url points at it, boot sends it', async (t) => {
    need(t);
    const r = await upload(adminToken, png(600, 400));
    expect(r.status).toBe(200);
    logoUrl = (r.json as CenterSettings).logoUrl!;
    expect(logoUrl).toMatch(/^\/api\/public\/center-logo\?v=[A-Za-z0-9_-]{22}$/);
    etag = logoUrl.split('v=')[1]!;
    const boot = await call('GET', API.boot);
    expect((boot.json as BootResponse).tenant?.logoUrl).toBe(logoUrl);
    const audit = await realDb.execute(sql`select changes from audit_log where model = 'center-settings' and user_id = ${admin.id} order by id desc limit 1`);
    const changes = (audit.rows[0] as { changes: { logoUrl: unknown[]; logo: unknown } }).changes;
    expect(changes.logoUrl[1]).toBe(logoUrl);
    expect(changes.logo).toMatchObject({ mime: 'image/png', width: 600, height: 400 });
  });

  it('GET (no sign-in): 200 image/png with an ETag; immutable only for ?v=<current etag>; If-None-Match → 304', async (t) => {
    need(t);
    const r = await call('GET', API.publicLogo);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/png');
    expect(r.headers.get('etag')).toBe(`"${etag}"`);
    expect(r.headers.get('cache-control')).toBe('no-cache');
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.bytes.subarray(0, 8)).toEqual(png(1, 1).subarray(0, 8));

    const v = await call('GET', logoUrl);
    expect(v.status).toBe(200);
    expect(v.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await call('GET', `${API.publicLogo}?v=stale`)).headers.get('cache-control')).toBe('no-cache');

    const again = await call('GET', API.publicLogo, { headers: { 'if-none-match': `"${etag}"` } });
    expect(again.status).toBe(304);
    expect(again.bytes.length).toBe(0);
    expect((await call('GET', API.publicLogo, { headers: { 'if-none-match': `W/"other", "${etag}"` } })).status).toBe(304);
    expect((await call('GET', API.publicLogo, { headers: { 'if-none-match': '"other"' } })).status).toBe(200);
  });

  it('DELETE: logo_url cleared, GET 404, boot sends null', async (t) => {
    need(t);
    const r = await call('DELETE', API.settings.centerLogo, { token: adminToken });
    expect(r.status).toBe(200);
    expect((r.json as CenterSettings).logoUrl).toBeNull();
    const g = await call('GET', API.publicLogo);
    expect(g.status).toBe(404);
    expect(g.json).toMatchObject({ code: 'logo_not_found' });
    expect(((await call('GET', API.boot)).json as BootResponse).tenant?.logoUrl).toBeNull();
  });

  it('an old external logo link is never sent to clients; a PATCH cannot set logo_url', async (t) => {
    need(t);
    await realDb.execute(sql`update center_settings set logo_url = 'https://cdn.example.com/logo.png' where id = 1`);
    expect(((await call('GET', API.boot)).json as BootResponse).tenant?.logoUrl).toBeNull();
    // the settings form still sees it (to tell the user to upload the logo)
    expect(((await call('GET', API.settings.center, { token: adminToken })).json as CenterSettings).logoUrl).toBe('https://cdn.example.com/logo.png');
    const p = await call('PATCH', API.settings.center, { token: adminToken, body: { logoUrl: '/api/payments/1/receipt', address: 'شارع التحرير' } });
    expect(p.status).toBe(200);
    expect((p.json as CenterSettings).logoUrl).toBe('https://cdn.example.com/logo.png');
    // «إزالة الشعار» clears the old link too
    expect(((await call('DELETE', API.settings.centerLogo, { token: adminToken })).json as CenterSettings).logoUrl).toBeNull();
  });
});
