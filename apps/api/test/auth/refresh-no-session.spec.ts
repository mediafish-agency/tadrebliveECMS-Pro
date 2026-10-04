/**
 * POST /api/auth/refresh over HTTP (AuthModule on the platform host):
 *  - no refresh cookie at all → 204, no body, no Set-Cookie (pre-login page loads: nothing for the browser to log);
 *  - a refresh cookie that is present but empty / oversized / unknown / reused → 401 and the cookie is cleared;
 *  - a valid cookie → 200 with a rotated cookie.
 * The CSRF check and the refresh throttle still apply to the cookie-less answer.
 * The no-cookie / malformed-cookie cases need no database; the rest runs against the local docker Postgres (5433)
 * and is skipped when it is not reachable. Everything it creates is deleted afterwards.
 */
import '../core/test-env.js';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { newRefreshToken } from '../../src/auth/refresh-tokens.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { migratePlatform } from '../../src/db/migrator.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformSessions } from '../../src/db/platform.schema.js';
import { dbReachable } from '../core/test-env.js';

const PLATFORM = 'ecms.localhost';
const suffix = Date.now().toString(36);
const ADMIN_EMAIL = `rt-${suffix}@test.local`;
const ADMIN_PASSWORD = 'Refresh-pw-123';

interface Res<T = unknown> {
  status: number;
  raw: string;
  body: T;
  headers: IncomingHttpHeaders;
  cookies: string[];
}

interface CallOpts {
  cookie?: string;
  ecms?: boolean;
  origin?: string;
  /** client ip as seen behind the loopback proxy (the throttle key is host + ip) */
  ip?: string;
  body?: unknown;
}

let app: NestExpressApplication;
let port = 0;

function call<T>(path: string, opts: CallOpts = {}): Promise<Res<T>> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = { host: PLATFORM, 'accept-language': 'en' };
  if (payload) headers['content-type'] = 'application/json';
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  if (opts.ecms ?? true) headers['x-ecms'] = '1';
  if (opts.origin) headers.origin = opts.origin;
  if (opts.ip) headers['x-forwarded-for'] = opts.ip;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'POST', path, headers }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (raw += c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, raw, body: (raw ? JSON.parse(raw) : null) as T, headers: res.headers, cookies: res.headers['set-cookie'] ?? [] }),
      );
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const refresh = <T = { code?: string }>(opts: CallOpts = {}) => call<T>('/api/auth/refresh', opts);

/** `ecms_rt=<token>` from a response that set the refresh cookie. */
function refreshCookie(r: Res): string {
  const c = r.cookies.find((x) => x.startsWith('ecms_rt=') && !x.startsWith('ecms_rt=;'));
  if (!c) throw new Error(`no refresh cookie in ${JSON.stringify(r.cookies)}`);
  return c.split(';')[0]!;
}

/** The response tells the browser to drop the refresh cookie. */
const clearsCookie = (r: Res): boolean => r.cookies.some((c) => /^ecms_rt=;/.test(c) && /Expires=Thu, 01 Jan 1970/i.test(c));

let ipSeq = 0;
/** A fresh client ip per test, so the 120/min refresh throttle of one test never leaks into another. */
const freshIp = (): string => `10.77.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

const up = await dbReachable();

beforeAll(async () => {
  if (up) await migratePlatform();
  const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule] }).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
}, 60_000);

afterAll(async () => {
  if (up) await platformDb().delete(platformAdmins).where(eq(platformAdmins.email, ADMIN_EMAIL)); // sessions cascade
  await app?.close();
}, 60_000);

describe('refresh without a session cookie', () => {
  it('answers 204 with no body and no Set-Cookie', async () => {
    const r = await refresh({ ip: freshIp() });
    expect(r.status).toBe(204);
    expect(r.raw).toBe('');
    expect(r.headers['content-type']).toBeUndefined();
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('ignores unrelated cookies (only the refresh cookie counts)', async () => {
    const r = await refresh({ ip: freshIp(), cookie: 'lang=ar; theme=dark' });
    expect(r.status).toBe(204);
    expect(r.cookies).toEqual([]);
  });

  it('still requires the X-ECMS header and a same-host Origin', async () => {
    const ip = freshIp();
    expect((await refresh({ ip, ecms: false })).status).toBe(403);
    const cross = await refresh({ ip, origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    expect(cross.body.code).toBe('bad_origin');
    expect((await refresh({ ip, origin: `http://${PLATFORM}:4300` })).status).toBe(204);
  });

  it('counts against the refresh throttle (120/min per host + ip)', async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) statuses.push((await refresh({ ip })).status);
    expect(statuses.slice(0, 120).every((s) => s === 204)).toBe(true);
    expect(statuses[120]).toBe(429);
    expect((await refresh({ ip: freshIp() })).status).toBe(204); // another client is not affected
  });
});

describe('refresh with a present but unusable cookie', () => {
  it('an empty refresh cookie is a 401 and gets cleared', async () => {
    const r = await refresh({ ip: freshIp(), cookie: 'ecms_rt=' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('refresh_missing');
    expect(clearsCookie(r)).toBe(true);
  });

  it('an oversized refresh cookie is a 401 and gets cleared', async () => {
    const r = await refresh({ ip: freshIp(), cookie: `ecms_rt=${'a'.repeat(201)}` });
    expect(r.status).toBe(401);
    expect(clearsCookie(r)).toBe(true);
  });
});

describe.skipIf(!up)('refresh with a real platform session (integration)', () => {
  let first = '';

  beforeAll(async () => {
    await platformDb().insert(platformAdmins).values({ email: ADMIN_EMAIL, name: 'refresh test admin', passwordHash: await hashPassword(ADMIN_PASSWORD) });
    const login = await call<AuthResponse>('/api/auth/login', { ip: freshIp(), body: { login: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    expect(login.status).toBe(200);
    first = refreshCookie(login);
  }, 30_000);

  it('an unknown token is a 401 refresh_invalid and gets cleared', async () => {
    const r = await refresh({ ip: freshIp(), cookie: `ecms_rt=${newRefreshToken()}` });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('refresh_invalid');
    expect(clearsCookie(r)).toBe(true);
  });

  it('a valid cookie is a 200 with a fresh access token and a rotated cookie; a replayed one revokes the family', async () => {
    const ok = await refresh<AuthResponse>({ ip: freshIp(), cookie: first });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.body.user.kind).toBe('platform');
    expect(ok.headers['cache-control']).toBe('no-store');
    const rotated = refreshCookie(ok);
    expect(rotated).not.toBe(first);
    expect(ok.cookies.find((c) => c.startsWith('ecms_rt='))).toMatch(/HttpOnly/i);
    expect(ok.cookies.find((c) => c.startsWith('ecms_rt='))).toMatch(/SameSite=Strict/i);

    // age the rotation beyond the grace window, then replay the old token → the whole family is revoked
    const [admin] = await platformDb().select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, ADMIN_EMAIL));
    const aged = new Date(Date.now() - 60_000);
    const sessions = await platformDb().select().from(platformSessions).where(eq(platformSessions.adminId, admin!.id));
    for (const s of sessions.filter((x) => x.revokedAt)) {
      await platformDb().update(platformSessions).set({ revokedAt: aged }).where(eq(platformSessions.id, s.id));
    }
    const replay = await refresh({ ip: freshIp(), cookie: first });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('refresh_reused');
    expect(clearsCookie(replay)).toBe(true);
    const after = await refresh({ ip: freshIp(), cookie: rotated });
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('refresh_reused');

    // the browser dropped the cleared cookie: the next page load is a quiet «no session»
    expect((await refresh({ ip: freshIp() })).status).toBe(204);
  });
});
