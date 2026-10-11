/**
 * «تفعيل الموقع» end to end (Phase 3 integration; throw-away `a5` databases): A5's settings save with `enabled: false`
 * takes a published site down AT ONCE — site_publications.published = false and the `t:<id>` epoch bumped in the same
 * transaction, the purge sent after the commit — and the REAL ecms-site (server.ts + S2's center handler over the same
 * platform database) then answers the center's `/` with the fail-open fallback: the SPA's index.html, byte for byte.
 * The handler's clock is frozen, so its 15 s stamp revalidation never runs: only the purge can make the change show.
 * Turning it on again and «نشر الموقع» brings the site back the same way.
 */
import '../cms/cms-test-env.js';
import 'reflect-metadata';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SITE_RENDERER_HEADER } from '@ecms/shared';
import { openSiteTestEnv, asUser, type Center } from './fixtures.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { sitePublications } from '../../src/db/platform.schema.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore, type SiteSource } from '../../src/site/store.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const settings = new CenterSettingsService();
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const HOST = `${c?.tenant.slug}.ecms.localhost`;
const KEY = 'site-switch-test-key';
const SPA = Buffer.from('<!doctype html><html><head><base href="/"><title>ECMS Pro</title></head><body><app-root></app-root></body></html>');

const empty: SiteSource = {
  epoch: async () => 1,
  load: async () => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [] }),
  tenantExists: async () => false,
  searchHelp: async () => [],
};
const frozen = Date.now();
const logs: string[] = [];
const assets: WebAssets = { urls: { css: '/site.css', js: '/site.js' }, spaIndex: SPA, dir: null };
const payloads = new PayloadCache();
const html = new HtmlCache(8 * 1024 * 1024);
const store = new SiteStore(empty);
const server = createSiteServer({
  store, html, payloads, assets, siteKey: KEY, platformHost: 'ecms.localhost', tenantBaseDomain: 'ecms.localhost', production: true, devWebPort: 4300,
  devStatic: null, limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: (_l, msg) => logs.push(msg),
  center: createCenterSiteHandler({
    pool: env.platformPool, payloads, html, assets, production: true, platformHost: 'ecms.localhost', tenantBaseDomain: 'ecms.localhost',
    log: (_l, msg) => logs.push(msg), now: () => frozen,
  }),
});
let port = 0;

interface Res { status: number; headers: IncomingHttpHeaders; body: Buffer }
function get(path: string): Promise<Res> {
  return new Promise((done, fail) => {
    // through "Caddy": a forwarded request (never an internal caller)
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { Host: HOST, 'X-Forwarded-For': '203.0.113.9' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (b: Buffer) => chunks.push(b));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}
const publication = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0];
const isSite = (r: Res) => r.headers[SITE_RENDERER_HEADER.toLowerCase()] === 'site' && !r.body.equals(SPA) && /data-section-id=/.test(r.body.toString('utf8'));
const isSpa = (r: Res) => r.status === 200 && r.body.equals(SPA) && r.headers['content-security-policy'] === undefined;
async function until(fn: () => Promise<boolean>, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeAll(async () => {
  if (!env.up) return;
  await store.reload();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
  // the API's purges go to THIS ecms-site (cms/site-purge.ts → POST /__site/purge with the site key)
  setPurgeTargetForTests({ url: `http://127.0.0.1:${port}/__site/purge`, key: KEY });
});

afterAll(async () => {
  setPurgeTargetForTests(undefined);
  await new Promise<void>((r) => server.close(() => r()));
  await env.end();
});

describe.skipIf(!env.up)('«تفعيل الموقع» off → ecms-site falls back at once (A5 + S2 + the seam)', () => {
  it('a published site is the site; «off» → the SPA index, byte for byte, through the purge alone; on + «نشر الموقع» → the site again', async () => {
    // nothing published yet: `/` is the SPA
    expect(isSpa(await get('/'))).toBe(true);

    await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
    const home = (await asAdmin(() => pages.list())).find((p) => p.kind === 'home')!;
    await asAdmin(async () => pages.publishPage(home.id, { draftRev: (await pages.get(home.id)).draftRev }));
    const s = await asAdmin(() => settings.get());
    const on = await asAdmin(() => settings.save(s.draftRev, { enabled: true }));
    await asAdmin(() => pages.publishSite());
    expect((await publication())!.published).toBe(true);
    await until(async () => isSite(await get('/')));
    const live = await get('/');
    expect(live.status).toBe(200);
    expect(String(live.headers['content-security-policy'])).toContain("script-src 'self'");
    // cached now (the clock is frozen: no revalidation will ever look at the database again on its own)
    expect(isSite(await get('/'))).toBe(true);

    // «تفعيل الموقع» off: taken down in the same transaction, purged after the commit → the fallback at once
    const off = await asAdmin(() => settings.save(on.draftRev, { enabled: false }));
    expect((await publication())!.published).toBe(false);
    await until(async () => isSpa(await get('/')));
    for (const path of ['/', '/courses', '/about', '/contact']) expect(isSpa(await get(path)), path).toBe(true);
    expect((await get('/robots.txt')).body.toString('utf8')).toBe('User-agent: *\nDisallow: /\n');
    expect(logs).not.toContain('site_center_failed'); // a clean null, not a failure

    // on again + «نشر الموقع»: the site is back (a new version, purged the same way)
    await asAdmin(() => settings.save(off.draftRev, { enabled: true }));
    await asAdmin(() => pages.publishSite());
    await until(async () => isSite(await get('/')));
  }, 60_000);
});
