/**
 * Phase 7 (docs/PHASE7-PLAN.md §A.2, gate 4): the console on its own host, through a real Nest HTTP server with the
 * production middleware and global guards (test/commerce/harness.ts), CONSOLE_HOST=admin.ecms.localhost and the move
 * done (the transition flag off):
 *  - /api/boot names the surface and both origins on each host;
 *  - the console signs in, refreshes and reads its API on its own host only; on the marketing host every console route
 *    (auth, the engine, /api/platform/*) is a 404, a bearer token changes nothing;
 *  - the marketing endpoints (@SiteApi) answer on the marketing host only — never on the console's;
 *  - CSRF across the same site: a request with Origin ecms.localhost (or a center) to the console's refresh / logout is
 *    a 403 bad_origin, and one without X-ECMS a 403 csrf_header_missing — SameSite=Strict gives nothing between
 *    same-site hosts, so the Origin check is the guard (§0.6);
 *  - `revoke-sessions --before`: a family begun before the moment is revoked whole (its refresh is a 401 after), one
 *    begun after it is untouched; the dry run counts and writes nothing;
 *  - the startup check reports a live center holding the console host (its slug or a verified domain).
 */
import { CONSOLE, SITE } from './console-env.js';
import { PLATFORM, startHarness, type Res } from '../commerce/harness.js';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { API, type AuthResponse, type BootResponse } from '@ecms/shared';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformSessions, tenantDomains, tenants } from '../../src/db/platform.schema.js';
import { consoleHostCollisions } from '../../src/platform/startup-checks.js';
import { revokePlatformSessions } from '../../src/platform/revoke-sessions.js';

const h = await startHarness();
const need = (t: TestContext) => { if (!h.up) t.skip(); };
const PORT = process.env['DEV_WEB_PORT'] ?? '4300';
let admin: { id: number; token: string; email: string };

/** The refresh cookie of a Set-Cookie answer, as a Cookie header (`ecms_rt=…`: the development / test name). */
function cookieOf(res: Res): string {
  const set = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const c = set.find((v) => v.startsWith('ecms_rt=') && !v.startsWith('ecms_rt=;'));
  if (!c) throw new Error(`no refresh cookie in ${JSON.stringify(set)}`);
  return c.split(';')[0]!;
}

async function signIn(host: string): Promise<Res<AuthResponse>> {
  return h.call<AuthResponse>('POST', API.auth.login, { host, body: { login: admin.email, password: 'Platform-pw-123' } });
}

beforeAll(async () => {
  if (!h.up) return;
  const a = await h.adminToken();
  const [row] = await platformDb().select({ email: platformAdmins.email }).from(platformAdmins).where(eq(platformAdmins.id, a.id));
  admin = { ...a, email: row!.email };
}, 60_000);

afterAll(async () => {
  await h.dropAll();
});

describe('the console on its own host (CONSOLE_HOST set, the move done)', () => {
  it('boot: the console host is `console`, the platform host `site`; both carry the two origins', async (t) => {
    need(t);
    const onConsole = await h.call<BootResponse>('GET', API.boot, { host: CONSOLE });
    expect(onConsole.status).toBe(200);
    expect(onConsole.body).toMatchObject({
      kind: 'platform', surface: 'console', siteOrigin: `http://${SITE}:${PORT}`, consoleOrigin: `http://${CONSOLE}:${PORT}`, tenant: null,
    });
    const onSite = await h.call<BootResponse>('GET', API.boot, { host: SITE });
    expect(onSite.body).toMatchObject({ kind: 'platform', surface: 'site', siteOrigin: `http://${SITE}:${PORT}`, consoleOrigin: `http://${CONSOLE}:${PORT}` });
    // the dev X-Tenant-Slug never turns the console (or the platform) host into a center
    expect((await h.call<BootResponse>('GET', API.boot, { host: CONSOLE, headers: { 'x-tenant-slug': 'demo' } })).body.surface).toBe('console');
    expect(PLATFORM).toBe(SITE);
  });

  it('the console signs in and reads its API on its own host', async (t) => {
    need(t);
    const login = await signIn(CONSOLE);
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.user.kind).toBe('platform');
    const list = await h.call('GET', API.platform.tenants, { host: CONSOLE, token: login.body.accessToken });
    expect(list.status).toBe(200);
    const refresh = await h.call<AuthResponse>('POST', API.auth.refresh, {
      host: CONSOLE, headers: { 'x-ecms': '1', origin: `http://${CONSOLE}:${PORT}`, cookie: cookieOf(login) },
    });
    expect(refresh.status, JSON.stringify(refresh.body)).toBe(200);
  });

  it('on the marketing host every console route is a 404 — sign-in, refresh, me, the engine, /api/platform — with or without a token', async (t) => {
    need(t);
    expect((await signIn(SITE)).status).toBe(404);
    const login = await signIn(CONSOLE);
    const token = login.body.accessToken;
    const cookie = cookieOf(login);
    for (const [method, path, body] of [
      ['POST', API.auth.refresh, {}], ['POST', API.auth.logout, {}], ['GET', API.auth.me, undefined], ['GET', API.platform.tenants, undefined],
      ['POST', API.search('tenant'), {}], ['GET', '/api/settings/me', undefined], ['GET', '/api/auth/totp', undefined],
    ] as const) {
      for (const tok of [null, token]) {
        const r = await h.call(method, path, { host: SITE, token: tok, body, headers: { 'x-ecms': '1', origin: `http://${SITE}:${PORT}`, cookie } });
        expect(r.status, `${method} ${path} ${tok ? 'with' : 'without'} a token`).toBe(404);
      }
    }
    // the same token on the console host still works (nothing was revoked)
    expect((await h.call('GET', API.platform.tenants, { host: CONSOLE, token })).status).toBe(200);
  });

  it('the marketing endpoints answer on the marketing host only, never on the console\'s', async (t) => {
    need(t);
    for (const path of [API.saas.plans, API.saas.signup.config]) {
      expect((await h.call('GET', path, { host: SITE })).status, `${path} on the site`).toBe(200);
      expect((await h.call('GET', path, { host: CONSOLE })).status, `${path} on the console`).toBe(404);
    }
    // @SiteSafe: the form token on both (and on the centers, as before)
    expect((await h.call('GET', API.publicSite.formToken, { host: SITE })).status).toBe(200);
    expect((await h.call('GET', API.publicSite.formToken, { host: CONSOLE })).status).toBe(200);
  });

  it('CSRF across the same site: Origin ecms. (or a center) → the console\'s refresh / logout is a 403; no X-ECMS is a 403', async (t) => {
    need(t);
    const login = await signIn(CONSOLE);
    const cookie = cookieOf(login);
    for (const path of [API.auth.refresh, API.auth.logout]) {
      for (const origin of [`http://${SITE}:${PORT}`, `http://${SITE}`, `https://${SITE}`, `http://demo.${SITE}:${PORT}`, 'null', 'http://evil.example']) {
        const r = await h.call<{ code?: string }>('POST', path, { host: CONSOLE, headers: { 'x-ecms': '1', origin, cookie } });
        expect(r.status, `${path} from ${origin}`).toBe(403);
        expect(r.body.code, `${path} from ${origin}`).toBe('bad_origin');
      }
      const bare = await h.call<{ code?: string }>('POST', path, { host: CONSOLE, headers: { origin: `http://${CONSOLE}:${PORT}`, cookie } });
      expect(bare.status).toBe(403);
      expect(bare.body.code).toBe('csrf_header_missing');
    }
    // the session survived every refused attempt: the console's own origin refreshes it
    const ok = await h.call('POST', API.auth.refresh, { host: CONSOLE, headers: { 'x-ecms': '1', origin: `http://${CONSOLE}:${PORT}`, cookie } });
    expect(ok.status).toBe(200);
  });

  it('revoke-sessions --before: families begun before the moment are revoked whole; later ones stay', async (t) => {
    need(t);
    const early = await signIn(CONSOLE);
    // the early family rotates (a successor row, created later): still revoked with its family
    const rotated = await h.call<AuthResponse>('POST', API.auth.refresh, { host: CONSOLE, headers: { 'x-ecms': '1', cookie: cookieOf(early) } });
    expect(rotated.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    const moment = new Date();
    await new Promise((r) => setTimeout(r, 20));
    // a refresh of the early family after the moment: its newest row is newer than the moment, the family is not
    const rotatedAgain = await h.call<AuthResponse>('POST', API.auth.refresh, { host: CONSOLE, headers: { 'x-ecms': '1', cookie: cookieOf(rotated) } });
    expect(rotatedAgain.status).toBe(200);
    const late = await signIn(CONSOLE);

    const before = await platformDb().select().from(platformSessions);
    const dry = await revokePlatformSessions(platformDb(), moment, { dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.sessions).toBeGreaterThanOrEqual(1);
    expect(await platformDb().select().from(platformSessions)).toEqual(before);

    const done = await revokePlatformSessions(platformDb(), moment);
    expect(done).toMatchObject({ sessions: dry.sessions, families: dry.families, dryRun: false, before: moment.toISOString() });
    expect((await h.call('POST', API.auth.refresh, { host: CONSOLE, headers: { 'x-ecms': '1', cookie: cookieOf(rotatedAgain) } })).status).toBe(401);
    expect((await h.call('POST', API.auth.refresh, { host: CONSOLE, headers: { 'x-ecms': '1', cookie: cookieOf(late) } })).status).toBe(200);
    // nothing left to revoke for that moment; the audit names the run
    expect((await revokePlatformSessions(platformDb(), moment)).sessions).toBe(0);
  });

  it('the startup check reports a live center that holds the console host (its slug, or a verified domain)', async (t) => {
    need(t);
    const check = { consoleHost: CONSOLE, baseDomain: SITE };
    expect(await consoleHostCollisions(check)).toEqual([]);
    expect(await consoleHostCollisions({ consoleHost: null, baseDomain: SITE })).toEqual([]);
    const made = await platformDb().insert(tenants).values([
      { slug: 'admin', nameAr: 'تصادم', dbName: 'ecms_t_p7a_never_admin', status: 'active' },
      { slug: 'p7a-holder', nameAr: 'نطاق', dbName: 'ecms_t_p7a_never_holder', status: 'active' },
      { slug: 'p7a-archived', nameAr: 'مؤرشف', dbName: 'ecms_t_p7a_never_archived', status: 'archived' },
    ]).returning({ id: tenants.id, slug: tenants.slug });
    try {
      const holder = made.find((m) => m.slug === 'p7a-holder')!;
      const archived = made.find((m) => m.slug === 'p7a-archived')!;
      await platformDb().insert(tenantDomains).values([
        { tenantId: holder.id, domain: CONSOLE, kind: 'custom', verifiedAt: new Date() },
        { tenantId: archived.id, domain: 'admin.example.com', kind: 'custom', verifiedAt: new Date() },
      ]);
      expect(await consoleHostCollisions(check)).toEqual(['admin', 'p7a-holder']);
      expect(await consoleHostCollisions({ consoleHost: 'admin.example.com', baseDomain: SITE })).toEqual([]); // archived only
    } finally {
      await platformDb().delete(tenants).where(inArray(tenants.id, made.map((m) => m.id)));
    }
  });
});
