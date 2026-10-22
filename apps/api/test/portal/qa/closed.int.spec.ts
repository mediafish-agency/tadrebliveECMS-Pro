/**
 * Q4 · 6 — the closed portal = zero change, on the REAL API process (stack.ts). In each closed state — the platform has
 * not listed the center, the center switched it off, the owner never accepted the processor notice, the center is
 * locked (`billing_only`) — EVERY `/api/portal/**` route (every route of the gate's two guardian kinds, read from the
 * API's metadata) answers 404 `portal_disabled`, with or without a valid portal token, no-store + noindex; the boot
 * says so (no `portalConfig`); `/api/portal-admin/**` exists only once the platform lists the center. The platform's list
 * is changed through the console API, the center's switch and the processor notice through the staff API (the owner
 * only). And the published center website's header link «بوابة أولياء الأمور» follows: the snapshot's `portalOpen`
 * appears when the center is listed and on, and goes (absent = closed) when it is delisted, switched off or locked —
 * and comes back each time.
 */
import { PH, openStack, platformDb, sql, type Center, type Res, type Stack } from './stack.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API, CMS_IF_MATCH_HEADER, PORTAL_PROCESSOR_NOTICE, centerPagePath, cmsRevTag, type BootResponse, type CenterSitePageListItem, type CenterSitePayload,
  type CenterSiteSettingsDto, type PlatformSettingDto,
} from '@ecms/shared';
import { platformAdmins, sitePublications } from '../../../src/db/platform.schema.js';
import { renderCenterPage } from '../../../src/site-kit/center-api.js';
import { apiRoutes } from '../../auth/routes-of.js';
import { eq } from 'drizzle-orm';

const s: Stack = await openStack();

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const fill = (path: string): string => path.replace(/:[A-Za-z_][A-Za-z0-9_]*(\([^)]*\))?\??/g, '1').replace(/\*[A-Za-z_]*/g, 'x');
const GUARDIAN_ROUTES = apiRoutes().filter((r) => r.portal === 'public' || r.portal === 'session');
const STAFF_PORTAL_ROUTES = apiRoutes().filter((r) => r.portal === 'staff');

let consoleToken = '';

beforeAll(async () => {
  if (!s.up) return;
  const [a] = await platformDb().insert(platformAdmins).values({ name: 'Q4 owner', email: `q4-${Date.now()}@qa.local`, passwordHash: 'x', role: 'owner' }).returning();
  consoleToken = await s.consoleToken(a!.id);
});

/** The console's PUT of the platform setting `portal` (GET for its version first). */
async function list(tenantIds: number[]): Promise<void> {
  const cur = await s.call<PlatformSettingDto>('GET', API.platform.settings('portal'), { host: 'ecms.localhost', token: consoleToken });
  expect(cur.status, cur.text).toBe(200);
  const r = await s.call('PUT', API.platform.settings('portal'), { host: 'ecms.localhost', token: consoleToken, body: { value: { allCenters: false, tenantIds }, version: cur.body.version } });
  expect(r.status, r.text).toBe(200);
}
const staffPut = async (c: Center, body: Record<string, unknown>, who: 'admin' | 'owner' = 'admin') =>
  s.call('PUT', API.portalAdmin.settings, { center: c, token: await s.staffToken(c, who), body });
const boot = async (c: Center) => (await s.call<BootResponse>('GET', '/api/boot?portal=1', { center: c })).body;

/** Every guardian route of the center, with and without a live portal token: 404 portal_disabled, no-store + noindex. */
async function expectClosed(c: Center, label: string): Promise<void> {
  const token = await s.portalToken(c, PH.guardianA);
  const bad: string[] = [];
  for (const r of GUARDIAN_ROUTES) {
    for (const t of [token, null]) {
      const res: Res = await s.call(r.method, fill(r.path).replace('/student/1/', `/student/${c.seed.students.A1}/`), { center: c, token: t, body: r.method === 'POST' ? {} : undefined });
      const code = (res.body as { code?: string } | null)?.code;
      // Phase 8 (P8-A2): the «ECMS Pro» app's routes (@MobileApi) are closed by the app's gate first — the platform
      // setting `apps` lists no center in this world: 404 mobile_disabled (p8-0's gate.int pins it, the portal open or not)
      const closedCode = r.mobile ? 'mobile_disabled' : 'portal_disabled';
      if (res.status !== 404 || code !== closedCode || res.headers['cache-control'] !== 'no-store' || res.headers['x-robots-tag'] !== 'noindex, nofollow') {
        bad.push(`${label}: ${r.method} ${r.path} ${t ? '(token)' : ''} → ${res.status} ${code} ${String(res.headers['cache-control'])}`);
      }
    }
  }
  expect(bad).toEqual([]);
  expect('portalConfig' in (await boot(c))).toBe(false);
}
async function expectOpen(c: Center): Promise<void> {
  const token = await s.portalToken(c, PH.guardianA);
  expect((await s.call('GET', '/api/portal/children', { center: c, token })).status).toBe(200);
  expect((await s.call('GET', API.portal.auth.config, { center: c })).status).toBe(200);
  expect((await boot(c)).portalConfig).toBeTruthy();
}

describe.skipIf(!s.up)('every closed state: 404 portal_disabled on every guardian route, the boot says closed', () => {
  it(`not listed by the platform: ${GUARDIAN_ROUTES.length} routes closed, the staff's ${STAFF_PORTAL_ROUTES.length} too; the other center untouched`, async () => {
    await list([s.b.tenant.id]);
    await expectClosed(s.a, 'unlisted');
    expect((await boot(s.a)).portal).toEqual({ available: false, enabled: false });
    for (const r of STAFF_PORTAL_ROUTES) {
      const res = await s.call(r.method, fill(r.path), { center: s.a, token: await s.staffToken(s.a, 'admin'), body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
      expect(res, `${r.method} ${r.path}`).toMatchObject({ status: 404, body: { code: 'portal_disabled' } });
    }
    await expectOpen(s.b);
    await list([s.a.tenant.id, s.b.tenant.id]);
    await expectOpen(s.a);
  });

  it('listed but switched off by the center: closed; the staff\'s settings exist (available, not enabled); on again → the old token is refused, a new one works (Q3)', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    expect((await staffPut(s.a, { enabled: false })).status).toBe(200);
    await expectClosed(s.a, 'switched off');
    expect((await boot(s.a)).portal).toEqual({ available: true, enabled: false });
    expect((await s.call('GET', API.portalAdmin.settings, { center: s.a, token: await s.staffToken(s.a, 'admin') })).body).toMatchObject({ available: true, enabled: false });
    expect((await staffPut(s.a, { enabled: true })).status).toBe(200);
    // switching off ended every session (the final follow-up's Q3): that token is over, a new sign-in goes on
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token })).body).toMatchObject({ code: 'token_revoked' });
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: await s.portalToken(s.a, PH.guardianA) })).status).toBe(200);
  });

  it('the processor notice not accepted: switching on is refused (409), the portal stays closed; only the owner accepts it', async () => {
    expect((await staffPut(s.a, { enabled: false })).status).toBe(200);
    await s.a.db.execute(sql`update portal_settings set processor_notice_version = null, processor_notice_accepted_at = null, processor_notice_accepted_by = null`);
    expect((await staffPut(s.a, { enabled: true })).body).toMatchObject({ code: 'portal_processor_notice_required' });
    await expectClosed(s.a, 'no processor notice');
    // the database refuses it too
    await expect(s.a.db.execute(sql`update portal_settings set enabled = true`)).rejects.toThrow();
    const accept = async (who: 'admin' | 'owner') => s.call('POST', API.portalAdmin.acceptNotice, { center: s.a, token: await s.staffToken(s.a, who), body: { version: PORTAL_PROCESSOR_NOTICE.version } });
    expect((await accept('admin')).body).toMatchObject({ code: 'portal_owner_only' });
    expect((await accept('owner')).status).toBe(200);
    expect((await staffPut(s.a, { enabled: true })).status).toBe(200);
    await expectOpen(s.a);
  });

  it('a locked center (billing_only): closed like its app; unlocked: open again', async () => {
    await platformDb().execute(sql`update tenants set access = 'billing_only' where id = ${s.a.tenant.id}`);
    await s.restart(); // the host → center cache (5 min) of the old process
    await expectClosed(s.a, 'billing_only');
    expect((await boot(s.a))).toMatchObject({ access: 'billing_only' });
    await platformDb().execute(sql`update tenants set access = 'full' where id = ${s.a.tenant.id}`);
    await s.restart();
    await expectOpen(s.a);
  }, 60_000);
});

describe.skipIf(!s.up)('the published website\'s header link follows the portal (snapshot portalOpen)', () => {
  const payload = async () => (await platformDb().select().from(sitePublications).where(eq(sitePublications.tenantId, s.a.tenant.id)))[0]?.payload as CenterSitePayload | undefined;
  const linkCount = (p: CenterSitePayload) => {
    const home = p.pages.find((x) => x.kind === 'home')!;
    const html = renderCenterPage({ lang: 'ar', path: centerPagePath(home, 'ar')!, origin: `https://${s.a.host}`, site: p, page: home, preview: false, csp: 'site' }).html;
    return (html.match(/href="\/portal\/login"/g) ?? []).length;
  };
  /** Waits for the refresher of the real process (a pass every 60 s) to bring the snapshot to `want`. */
  async function until(want: true | undefined, timeoutMs = 150_000): Promise<CenterSitePayload> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const p = (await payload())!;
      if (p.portalOpen === want || (want === undefined && !('portalOpen' in p))) return p;
      if (Date.now() > deadline) throw new Error(`portalOpen stayed ${String(p.portalOpen)} (wanted ${String(want)})`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  beforeAll(async () => {
    if (!s.up) return;
    const owner = await s.staffToken(s.a, 'owner');
    const call = <T>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => s.call<T>(method, path, { center: s.a, token: owner, body, ...(headers ? { headers } : {}) });
    expect((await call('POST', API.website.starter, { themeKey: 'signal' })).status).toBe(200);
    const st = await call<CenterSiteSettingsDto>('GET', API.website.settings);
    const saved = await call('PUT', API.website.settings, { enabled: true, header: { ...st.body.header, portalLogin: true } }, { [CMS_IF_MATCH_HEADER]: cmsRevTag(st.body.draftRev) });
    expect(saved.status, saved.text).toBe(200);
    for (const p of (await call<CenterSitePageListItem[]>('GET', API.website.pages)).body) {
      const d = await call<{ draftRev: number }>('GET', API.website.pageDraft(p.id));
      expect((await call('POST', API.website.pagePublish(p.id), { draftRev: d.body.draftRev })).status).toBe(200);
    }
    const pub = await call('POST', API.website.publish, {});
    expect(pub.status, pub.text).toBe(200);
  }, 60_000);

  it('listed + on: portalOpen true and the link drawn; delisted, switched off, locked: the key goes (absent = closed); each time back', async () => {
    const open = await until(true, 30_000);
    expect(open.settings.header.portalLogin).toBe(true);
    expect(linkCount(open)).toBeGreaterThan(0);
    await list([s.b.tenant.id]);
    const gone = await until(undefined);
    expect(linkCount(gone)).toBe(0);
    await list([s.a.tenant.id, s.b.tenant.id]);
    expect(linkCount(await until(true))).toBeGreaterThan(0);
    // switched off by the center: the link goes (A7's settings write marks the site)
    expect((await staffPut(s.a, { enabled: false })).status).toBe(200);
    expect(linkCount(await until(undefined))).toBe(0);
    expect((await staffPut(s.a, { enabled: true })).status).toBe(200);
    await until(true);
    // locked: closed (the key goes: absent = closed) — the availability watch of the refresher
    await platformDb().execute(sql`update tenants set access = 'billing_only' where id = ${s.a.tenant.id}`);
    await s.restart();
    const locked = await until(undefined);
    expect(linkCount(locked)).toBe(0);
    await platformDb().execute(sql`update tenants set access = 'full' where id = ${s.a.tenant.id}`);
    await s.restart();
    await until(true);
  }, 900_000);
});
