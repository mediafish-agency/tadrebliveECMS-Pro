/**
 * Q4 · 1 — the token isolation matrix, over the REAL API process (stack.ts) and EVERY route of the API (routes-of.ts
 * walks AppModule's controllers: a route added later is in the matrix on its own):
 *  - every staff route (not public, not a portal route) refuses portal tokens — center A's, center B's, expired,
 *    tampered — on the center's host (`tenant` / `any` routes) and on the platform host (`platform` / `any` routes);
 *  - every portal session route (`@PortalApi`) refuses staff tokens of every role, the console's, another center's staff
 *    and portal tokens, expired and tampered tokens (alg none, a payload changed under its signature, another secret,
 *    the `t:` / `p:` audiences swapped, a portal token without its device family);
 *  - every `/api/portal-admin` route refuses portal and console tokens;
 *  - refresh cookies never cross: center A's portal cookie on center B, the portal cookie on the staff refresh and the
 *    reverse (cookie names and values swapped) — refused, and the refused replay ends nothing on the other side;
 *  - the tokens the server signs carry exactly one audience (`p:<id>` / `t:<id>`), HS256.
 */
import { API_LINK, API_REFRESH, PH, cookieValue, freshIp, linkSignIn, openStack, platformDb, sql, type Center, type Res, type Stack } from './stack.js';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS, portalAudience } from '@ecms/shared';
import { hashPassword } from '../../../src/auth/password.js';
import { apiRoutes, type ScannedRoute } from '../../auth/routes-of.js';

const s: Stack = await openStack();

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

/** A route path with every parameter filled (`:id` → 1, a wildcard → x). */
const fill = (path: string): string => path.replace(/:[A-Za-z_][A-Za-z0-9_]*(\([^)]*\))?\??/g, '1').replace(/\*[A-Za-z_]*/g, 'x');

const routes = apiRoutes();
const isStaff = (r: ScannedRoute) => !r.isPublic && r.portal === null;
const STAFF_CENTER = routes.filter((r) => isStaff(r) && r.kind !== 'platform');
const STAFF_PLATFORM = routes.filter((r) => isStaff(r) && r.kind !== 'tenant');
const PORTAL_SESSION = routes.filter((r) => r.portal === 'session');
const PORTAL_ADMIN = routes.filter((r) => r.portal === 'staff');

const b64url = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const signRaw = (header: object, payload: object, secret: string) => {
  const head = `${b64url(header)}.${b64url(payload)}`;
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
};
const decode = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;
const header = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString()) as Record<string, unknown>;

/** Runs `calls` a few at a time. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  }));
}

interface Tok { name: string; token: string; codes: string[] }

let portalA = '';
let portalB = '';
let identityA = 0;
const SECRET = process.env.JWT_SECRET!;

beforeAll(async () => {
  if (!s.up) return;
  portalA = await s.portalToken(s.a, PH.guardianA);
  portalB = await s.portalToken(s.b, PH.guardianA);
  identityA = (await s.identityId(s.a, PH.guardianA))!;
}, 120_000);

/** Every bad token for a staff route (each must be refused 401). */
async function portalLikeTokens(): Promise<Tok[]> {
  const now = Math.floor(Date.now() / 1000);
  const fam = `q4-${PH.guardianA}.v0`;
  return [
    { name: 'portal token of center A', token: portalA, codes: ['token_invalid'] },
    { name: 'portal token of center B', token: portalB, codes: ['token_invalid'] },
    { name: 'expired portal token of A', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ver: 0, fam, sub: String(identityA), aud: portalAudience(s.a.tenant.id), iat: now - 3600, exp: now - 60 }, SECRET), codes: ['token_invalid', 'token_expired'] },
    { name: 'portal token of A, alg none', token: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ ver: 0, fam, sub: String(identityA), aud: `t:${s.a.tenant.id}`, iat: now, exp: now + 600 })}.`, codes: ['token_invalid'] },
    { name: 'portal token of A, other secret', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ver: 0, fam, sub: String(identityA), aud: portalAudience(s.a.tenant.id), iat: now, exp: now + 600 }, 'another-secret-another-secret-another-0123'), codes: ['token_invalid'] },
  ];
}

const refused = (r: Res, codes: string[]) => ({ status: r.status, ok: codes.includes(String((r.body as { code?: string } | null)?.code)) });

describe.skipIf(!s.up)('staff routes refuse every portal token (the whole API)', () => {
  it(`center host: ${STAFF_CENTER.length} staff routes × 5 portal tokens → 401`, async () => {
    expect(STAFF_CENTER.length).toBeGreaterThan(100);
    const toks = await portalLikeTokens();
    const bad: string[] = [];
    await pool(STAFF_CENTER.flatMap((r) => toks.map((t) => ({ r, t }))), 8, async ({ r, t }) => {
      const res = await s.call(r.method, fill(r.path), { center: s.a, token: t.token, body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
      const v = refused(res, t.codes);
      if (v.status !== 401 || !v.ok) bad.push(`${r.method} ${r.path} [${t.name}] → ${res.status} ${res.text.slice(0, 120)}`);
    });
    expect(bad).toEqual([]);
  }, 300_000);

  it(`platform host: ${STAFF_PLATFORM.length} console routes × portal tokens → 401`, async () => {
    expect(STAFF_PLATFORM.length).toBeGreaterThan(40);
    const toks = await portalLikeTokens();
    const bad: string[] = [];
    await pool(STAFF_PLATFORM.flatMap((r) => toks.map((t) => ({ r, t }))), 8, async ({ r, t }) => {
      const res = await s.call(r.method, fill(r.path), { host: 'ecms.localhost', token: t.token, body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
      if (res.status !== 401 || !refused(res, t.codes).ok) bad.push(`${r.method} ${r.path} [${t.name}] → ${res.status} ${res.text.slice(0, 120)}`);
    });
    expect(bad).toEqual([]);
  }, 300_000);
});

describe.skipIf(!s.up)('portal session routes refuse every staff, console and foreign token', () => {
  it(`${PORTAL_SESSION.length} @PortalApi routes × staff (5 roles) / console / center B / expired / tampered → 401`, async () => {
    expect(PORTAL_SESSION.map((r) => `${r.method} ${r.path}`)).toEqual(expect.arrayContaining([
      'GET /api/portal/children', 'GET /api/portal/student/:id/overview', 'GET /api/portal/student/:id/receipts', 'GET /api/portal/me',
      'POST /api/portal/me/notice', 'GET /api/portal/sessions', 'DELETE /api/portal/sessions', 'DELETE /api/portal/sessions/:id',
    ]));
    const now = Math.floor(Date.now() / 1000);
    const fam = `q4-${PH.guardianA}.v0`;
    const aud = portalAudience(s.a.tenant.id);
    const valid = decode(portalA);
    const toks: Tok[] = [
      ...await Promise.all((['owner', 'admin', 'secretary', 'teacher', 'accountant'] as const).map(async (k) => ({ name: `staff ${k} of A`, token: await s.staffToken(s.a, k), codes: ['token_invalid'] }))),
      { name: 'staff admin of B', token: await s.staffToken(s.b, 'admin'), codes: ['token_invalid'] },
      { name: 'console token', token: await s.consoleToken(1), codes: ['token_invalid'] },
      { name: 'portal token of B (same phone)', token: portalB, codes: ['token_invalid'] },
      { name: 'expired portal token of A', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ver: 0, fam, sub: String(identityA), aud, iat: now - 3600, exp: now - 1 }, SECRET), codes: ['token_expired'] },
      { name: 'alg none', token: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ ...valid })}.`, codes: ['token_invalid'] },
      { name: 'alg none, empty signature, HS256 header', token: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ ...valid })}.`, codes: ['token_invalid'] },
      { name: 'payload changed under its signature', token: `${portalA.split('.')[0]}.${b64url({ ...valid, sub: String(identityA + 1) })}.${portalA.split('.')[2]}`, codes: ['token_invalid'] },
      { name: 'other secret', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid }, 'another-secret-another-secret-another-0123'), codes: ['token_invalid'] },
      { name: 'HS512 with the real secret', token: (() => {
        const head = `${b64url({ alg: 'HS512', typ: 'JWT' })}.${b64url({ ...valid })}`;
        return `${head}.${createHmac('sha512', SECRET).update(head).digest('base64url')}`;
      })(), codes: ['token_invalid'] },
      { name: 'audience t:A (the staff\'s), portal claims', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, aud: `t:${s.a.tenant.id}` }, SECRET), codes: ['token_invalid'] },
      { name: 'audience p:B on A', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, aud: portalAudience(s.b.tenant.id) }, SECRET), codes: ['token_invalid'] },
      { name: 'audience `platform`', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, aud: 'platform' }, SECRET), codes: ['token_invalid'] },
      { name: 'no audience', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, aud: undefined }, SECRET), codes: ['token_invalid'] },
      { name: 'p:A without its family (a staff-shaped token)', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, fam: undefined }, SECRET), codes: ['token_invalid'] },
      { name: 'p:A with a family that is not live', token: await s.portalTokens.sign(s.a.tenant.id, { identityId: identityA, tokenVersion: 0, familyId: 'q4-never-issued.v0' }), codes: ['token_revoked'] },
      { name: 'p:A, sub = a staff user id (no identity)', token: await s.portalTokens.sign(s.a.tenant.id, { identityId: 99_999, tokenVersion: 0, familyId: fam }), codes: ['token_invalid'] },
      { name: 'p:A, sub not a number', token: signRaw({ alg: 'HS256', typ: 'JWT' }, { ...valid, sub: 'admin' }, SECRET), codes: ['token_invalid'] },
    ];
    const bad: string[] = [];
    await pool(PORTAL_SESSION.flatMap((r) => toks.map((t) => ({ r, t }))), 8, async ({ r, t }) => {
      const path = fill(r.path).replace('/student/1/', `/student/${s.a.seed.students.A1}/`);
      const res = await s.call(r.method, path, { center: s.a, token: t.token, body: r.method === 'POST' ? { version: 1 } : undefined });
      if (res.status !== 401 || !refused(res, t.codes).ok) bad.push(`${r.method} ${r.path} [${t.name}] → ${res.status} ${res.text.slice(0, 120)}`);
    });
    expect(bad).toEqual([]);
    // the control: the valid token opens them
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: portalA })).status).toBe(200);
    // no token at all
    for (const r of PORTAL_SESSION) {
      const res = await s.call(r.method, fill(r.path), { center: s.a });
      expect(res.status, r.path).toBe(401);
      expect(res.body, r.path).toMatchObject({ code: 'unauthenticated' });
    }
  }, 300_000);

  it('a portal token on the platform host: the route does not exist there (404), whatever the token', async () => {
    for (const r of [...PORTAL_SESSION, ...PORTAL_ADMIN]) {
      const res = await s.call(r.method, fill(r.path), { host: 'ecms.localhost', token: portalA });
      expect(res.status, `${r.method} ${r.path}`).toBe(404);
    }
  });
});

describe.skipIf(!s.up)('/api/portal-admin refuses portal and console tokens', () => {
  it(`${PORTAL_ADMIN.length} staff portal routes × portal A / portal B / console / staff of B → 401`, async () => {
    expect(PORTAL_ADMIN.length).toBeGreaterThanOrEqual(12);
    const toks: Tok[] = [
      { name: 'portal A', token: portalA, codes: ['token_invalid'] },
      { name: 'portal B', token: portalB, codes: ['token_invalid'] },
      { name: 'console', token: await s.consoleToken(1), codes: ['token_invalid'] },
      { name: 'staff admin of B', token: await s.staffToken(s.b, 'admin'), codes: ['token_invalid'] },
    ];
    const bad: string[] = [];
    await pool(PORTAL_ADMIN.flatMap((r) => toks.map((t) => ({ r, t }))), 8, async ({ r, t }) => {
      const res = await s.call(r.method, fill(r.path), { center: s.a, token: t.token, body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
      if (res.status !== 401 || !refused(res, t.codes).ok) bad.push(`${r.method} ${r.path} [${t.name}] → ${res.status} ${res.text.slice(0, 120)}`);
    });
    expect(bad).toEqual([]);
  }, 120_000);
});

describe.skipIf(!s.up)('refresh cookies never cross centers or sides', () => {
  const STAFF_PASSWORD = 'Q4-staff-pw-2026';
  let staffRefresh = '';
  let staffAccess = '';

  beforeAll(async () => {
    if (!s.up) return;
    await s.a.db.execute(sql`update users set password_hash = ${await hashPassword(STAFF_PASSWORD)} where id = ${s.a.users.admin}`);
    const login = (await s.a.db.execute(sql`select login from users where id = ${s.a.users.admin}`)).rows[0] as { login: string };
    const r = await s.call<{ accessToken: string }>('POST', '/api/auth/login', { center: s.a, body: { login: login.login, password: STAFF_PASSWORD } });
    expect(r.status, r.text).toBe(200);
    staffAccess = r.body.accessToken;
    staffRefresh = cookieValue(r.setCookie, 'ecms_rt') ?? '';
    expect(staffRefresh).not.toBe('');
  }, 60_000);

  it('the server signs one audience per side: portal tokens `p:<id>`, staff tokens `t:<id>` (HS256, 15 min)', async () => {
    const g = await linkSignIn(s, s.a, s.a.seed.students.A1, PH.guardianA);
    expect(g.status).toBe(200);
    expect(header(g.access)).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = decode(g.access);
    expect(claims['aud']).toBe(portalAudience(s.a.tenant.id));
    expect(Number(claims['exp']) - Number(claims['iat'])).toBe(PORTAL_LIMITS.accessTtlSec);
    expect(Object.keys(claims).sort()).toEqual(['aud', 'exp', 'fam', 'iat', 'sub', 'ver']);
    expect(decode(staffAccess)['aud']).toBe(`t:${s.a.tenant.id}`);
    // a real staff session token never opens a portal route, a real portal token never a staff one
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: staffAccess })).body).toMatchObject({ code: 'token_invalid' });
    expect((await s.call('GET', '/api/auth/me', { center: s.a, token: g.access })).body).toMatchObject({ code: 'token_invalid' });
    expect((await s.call('GET', '/api/dashboard', { center: s.a, token: g.access })).status).toBe(401);
  });

  it('center A\'s portal cookie replayed on center B: 401 and cleared; nothing ends on A', async () => {
    const g = await linkSignIn(s, s.a, s.a.seed.students.A1, PH.guardianA);
    const before = (await s.b.db.execute(sql`select count(*)::int as n, count(revoked_at)::int as r from portal_sessions`)).rows[0];
    const onB = await s.call('POST', API_REFRESH, { center: s.b, cookie: `${s.cookieName}=${encodeURIComponent(g.refresh!)}` });
    expect(onB.status).toBe(401);
    expect(onB.body).toMatchObject({ code: 'refresh_invalid' });
    expect(onB.setCookie.some((c) => c.startsWith(`${s.cookieName}=;`))).toBe(true);
    // A's device goes on: its access token and its refresh
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: g.access })).status).toBe(200);
    const onA = await s.call('POST', API_REFRESH, { center: s.a, cookie: `${s.cookieName}=${encodeURIComponent(g.refresh!)}` });
    expect(onA.status).toBe(200);
    // and B's session table never saw it
    expect((await s.b.db.execute(sql`select count(*)::int as n, count(revoked_at)::int as r from portal_sessions`)).rows[0]).toEqual(before);
  });

  it('the portal cookie is not the staff\'s: names and values swapped are refused and end nothing', async () => {
    const g = await linkSignIn(s, s.a, s.a.seed.students.A2, PH.guardianA);
    // the staff refresh ignores the portal cookie (no staff cookie: 204), the portal refresh ignores the staff cookie
    expect((await s.call('POST', '/api/auth/refresh', { center: s.a, cookie: `${s.cookieName}=${encodeURIComponent(g.refresh!)}` })).status).toBe(204);
    expect((await s.call('POST', API_REFRESH, { center: s.a, cookie: `ecms_rt=${encodeURIComponent(staffRefresh)}` })).status).toBe(204);
    // values swapped under the other side's name: refused (unknown on that side)
    const staffWithPortal = await s.call('POST', '/api/auth/refresh', { center: s.a, cookie: `ecms_rt=${encodeURIComponent(g.refresh!)}` });
    expect(staffWithPortal.status).toBe(401);
    const portalWithStaff = await s.call('POST', API_REFRESH, { center: s.a, cookie: `${s.cookieName}=${encodeURIComponent(staffRefresh)}` });
    expect(portalWithStaff.status).toBe(401);
    expect(portalWithStaff.body).toMatchObject({ code: 'refresh_invalid' });
    // both sessions are untouched by the refused replays
    const staffAgain = await s.call<{ accessToken: string }>('POST', '/api/auth/refresh', { center: s.a, cookie: `ecms_rt=${encodeURIComponent(staffRefresh)}` });
    expect(staffAgain.status, staffAgain.text).toBe(200);
    staffRefresh = cookieValue(staffAgain.setCookie, 'ecms_rt')!;
    expect((await s.call('POST', API_REFRESH, { center: s.a, cookie: `${s.cookieName}=${encodeURIComponent(g.refresh!)}` })).status).toBe(200);
  });

  it('a login link of center A redeemed on center B: invalid there, still good on A', async () => {
    const r = await s.call('POST', '/api/portal-admin/links', { center: s.a, token: await s.staffToken(s.a, 'secretary'), body: { studentId: s.a.seed.students.B1, phone: PH.guardianB } });
    expect(r.status).toBe(200);
    const token = decodeURIComponent(String(r.body['url']).split('#t=')[1]);
    const onB = await s.call('POST', API_LINK, { center: s.b, body: { token }, ip: freshIp() });
    expect(onB).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
    expect((await s.call('POST', API_LINK, { center: s.a, body: { token } })).status).toBe(200);
    // the link URL is center A's own host
    expect(String(r.body['url'])).toContain(`//${s.a.host}`);
    void platformDb;
  });
});
