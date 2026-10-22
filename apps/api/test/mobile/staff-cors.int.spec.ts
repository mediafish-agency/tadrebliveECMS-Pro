/**
 * P8-A1 — the app's CORS (core/http/cors.ts; docs/PHASE8-APPS-PLAN.md §2.6, D6; CONTRACTS Deviation 6) over HTTP with the
 * real TenancyModule (staff-world.ts: registered centers, the real host resolution): per host and only while listed —
 *   - a LISTED center: a preflight from the two Capacitor origins (and MOBILE_DEV_ORIGINS outside production) is 204 with
 *     the methods, the headers, Max-Age 600 and `Vary: Origin`; every answer carries ACAO = the origin and the exposed
 *     headers — the errors too (401, 400, 403, 404, 423, 429);
 *   - never `Access-Control-Allow-Credentials`; never for another origin; never on an unlisted center or an unknown host;
 *     never outside `/api`;
 *   - the platform host while ANY center is listed; the cookie endpoints still answer an app origin 403 bad_origin.
 * The OFF side (nothing listed: byte-identical answers, no header at all) is p8-0's off-cors.int.spec.ts.
 */
import { DEV_ORIGIN, deviceInfo, listing, newDevice, openWorld, passwordOf, sql, type CallOpts, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MOBILE_CORS_ALLOW_HEADERS, MOBILE_CORS_EXPOSE_HEADERS, MOBILE_CORS_MAX_AGE_SEC, MOBILE_CORS_METHODS } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const APP_ORIGINS = ['capacitor://localhost', 'https://localhost', DEV_ORIGIN];
const preflight = (path: string, origin: string, o: CallOpts = {}) =>
  w.call('OPTIONS', path, { ...o, origin, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,x-ecms-client,x-ecms-device' } });
const cors = (h: Record<string, unknown>) => Object.keys(h).filter((k) => k.startsWith('access-control-')).sort();

describe.skipIf(!w.up)('CORS for the app, per host and only while listed', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('a listed center: the preflight is answered (204, methods, headers, Max-Age, Vary) — never with credentials', async () => {
    for (const origin of APP_ORIGINS) {
      for (const path of ['/api/auth/mobile/login', '/api/boot', '/api/notifications/stream', '/api/portal/auth/mobile/verify', '/api/whatever']) {
        const r = await preflight(path, origin);
        expect(r.status, `${origin} ${path}`).toBe(204);
        expect(r.text).toBe('');
        expect(r.headers['access-control-allow-origin']).toBe(origin);
        expect(r.headers['access-control-allow-methods']).toBe(MOBILE_CORS_METHODS.join(', '));
        expect(r.headers['access-control-allow-headers']).toBe(MOBILE_CORS_ALLOW_HEADERS.join(', '));
        expect(r.headers['access-control-max-age']).toBe(String(MOBILE_CORS_MAX_AGE_SEC));
        expect(String(r.headers['vary'])).toMatch(/Origin/);
        expect(r.headers['access-control-allow-credentials']).toBeUndefined();
      }
    }
  });

  it('every answer carries ACAO + the exposed headers on a listed center — the errors too (400, 401, 403, 404, 429)', async () => {
    const origin = 'capacitor://localhost';
    const expectCors = (r: { headers: Record<string, unknown>; status: number }, what: string) => {
      expect(r.headers['access-control-allow-origin'], what).toBe(origin);
      expect(r.headers['access-control-expose-headers'], what).toBe(MOBILE_CORS_EXPOSE_HEADERS.join(', '));
      expect(String(r.headers['vary']), what).toMatch(/Origin/);
      expect(r.headers['access-control-allow-credentials'], what).toBeUndefined();
    };
    const boot = await w.call('GET', '/api/boot', { origin });
    expect(boot.status).toBe(200);
    expectCors(boot, 'boot');
    expect(boot.body).toMatchObject({ app: { mobile: true, push: false }, primaryHost: w.c1.host });
    const d = newDevice();
    const login = await w.call('POST', '/api/auth/mobile/login', { origin, app: d, body: { login: w.c1.logins.teacher, password: passwordOf('teacher', 1), device: deviceInfo(d) } });
    expect(login.status).toBe(200);
    expectCors(login, 'login');
    const r401 = await w.call('GET', '/api/auth/me', { origin });
    expect(r401.status).toBe(401);
    expectCors(r401, '401');
    const r400 = await w.call('POST', '/api/auth/mobile/login', { origin, body: {} });
    expect(r400.status).toBe(400);
    expectCors(r400, '400');
    const r404 = await w.call('GET', '/api/nothing-here', { origin });
    expect(r404.status).toBe(404);
    expectCors(r404, '404');
    // the cookie endpoint refuses the app origin as before — the answer is readable by the app
    const r403 = await w.call('POST', '/api/auth/refresh', { origin, ecms: true });
    expect(r403).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
    expectCors(r403, '403');
    const ip = '198.51.100.90';
    let last = { status: 0, headers: {} as Record<string, unknown> };
    for (let i = 0; i < 11; i++) last = await w.call('POST', '/api/auth/mobile/login', { origin, ip, app: d, body: { login: w.c1.logins.teacher, password: 'wrong', device: deviceInfo(d) } });
    expect(last.status).toBe(429);
    expectCors(last, '429');
  });

  it('a suspended center (423 from the tenancy middleware) still answers the app readably while listed', async () => {
    const { platformDb } = await import('../../src/db/platform-db.js');
    await platformDb().execute(sql`update tenants set status = 'suspended' where id = ${w.c1.tenant.id}`);
    await w.restart();
    try {
      const r = await w.call('GET', '/api/boot', { origin: 'capacitor://localhost' });
      expect(r.status).toBe(423);
      expect(r.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    } finally {
      await platformDb().execute(sql`update tenants set status = 'active' where id = ${w.c1.tenant.id}`);
      await w.restart();
    }
  });

  it('nothing for another origin, an unlisted center, an unknown host, or a path outside /api', async () => {
    for (const origin of ['https://evil.example', `https://${w.c1.host}`, 'capacitor://evil', 'http://localhost:4300']) {
      expect(cors((await preflight('/api/boot', origin)).headers), origin).toEqual([]);
      expect(cors((await w.call('GET', '/api/boot', { origin })).headers), origin).toEqual([]);
    }
    for (const origin of APP_ORIGINS) {
      expect(cors((await preflight('/api/auth/mobile/login', origin, { center: w.c2 })).headers), `c2 ${origin}`).toEqual([]);
      expect(cors((await w.call('GET', '/api/boot', { origin, center: w.c2 })).headers), `c2 ${origin}`).toEqual([]);
      expect(cors((await w.call('GET', '/api/boot', { origin, host: 'nobody-here.ecms.localhost' })).headers)).toEqual([]);
      expect(cors((await preflight('/portal/login', origin)).headers)).toEqual([]);
    }
    // the unlisted center's boot is the one before Phase 8 (no app, no primaryHost)
    const b2 = await w.call('GET', '/api/boot', { origin: 'capacitor://localhost', center: w.c2 });
    expect(b2.text).not.toMatch(/"app"|primaryHost/);
  });

  it('the platform host: open to the app while ANY center is listed, closed again when none is', async () => {
    const platform = { host: 'ecms.localhost' };
    const listed = await preflight('/api/public/app/version', 'capacitor://localhost', platform);
    expect(listed.status).toBe(204);
    expect(listed.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    await w.setApps(listing([]));
    expect(cors((await preflight('/api/public/app/version', 'capacitor://localhost', platform)).headers)).toEqual([]);
    await w.setApps(listing([w.c2.tenant.id]));
    expect((await preflight('/api/public/app/version', 'capacitor://localhost', platform)).status).toBe(204);
    // the center that is not listed stays closed meanwhile
    expect(cors((await preflight('/api/boot', 'capacitor://localhost')).headers)).toEqual([]);
  });
});
