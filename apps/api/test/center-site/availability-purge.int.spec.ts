/**
 * Q3-B2, end to end (integration, throw-away `a5` databases): a lock, a suspension and the way back reach a center's
 * published website as soon as the data refresher's availability watch purges `t:<id>` — not after ecms-site's 60 s
 * host cache (Q3 measured 61 s before the review's F8). The REAL ecms-site request handler (site/server.ts with
 * site/center-handler.ts over the platform database, as site/main.ts wires them) receives the purge the refresher
 * sends after its commit (cms/site-purge.ts), exactly as in production; the page is asked for before and after.
 */
import '../cms/cms-test-env.js';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openSiteTestEnv, asUser, type Center } from './fixtures.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { SiteDataRefresher } from '../../src/cms/center/refresher.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { setPurgeTargetForTests } from '../../src/cms/site-purge.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { tenants } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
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
const refresher = new SiteDataRefresher();
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const KEY = 'q3-b2-site-key';
const SPA = Buffer.from('<!doctype html><title>ECMS Pro</title><ecms-root></ecms-root>');
const HOST = `${c?.tenant.slug}.ecms.localhost`;

let server: ReturnType<typeof createSiteServer> | undefined;
let port = 0;

function get(path: string): Promise<{ status: number; renderer: string | undefined; body: string }> {
  return new Promise((done, fail) => {
    const q = request({ host: '127.0.0.1', port, path, headers: { Host: HOST } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (b: Buffer) => chunks.push(b));
      res.on('end', () => done({ status: res.statusCode ?? 0, renderer: res.headers['x-ecms-renderer'] as string | undefined, body: Buffer.concat(chunks).toString() }));
    });
    q.on('error', fail);
    q.end();
  });
}

/** The status `/` answers within `ms` (the purge is sent after the refresher's commit, not awaited by it). */
async function statusWithin(want: number, ms: number): Promise<number> {
  const until = Date.now() + ms;
  for (;;) {
    const s = (await get('/')).status;
    if (s === want || Date.now() > until) return s;
    await new Promise((r) => setTimeout(r, 25));
  }
}

const setTenant = (values: Partial<typeof tenants.$inferInsert>) => env.platform.update(tenants).set(values).where(eq(tenants.id, c.tenant.id));

beforeAll(async () => {
  if (!env.up) return;
  await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  await asAdmin(async () => settings.save((await settings.get()).draftRev, { enabled: true }));
  const home = (await asAdmin(() => pages.list())).find((p) => p.kind === 'home')!.id;
  await asAdmin(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));

  const empty: SiteSource = {
    epoch: async () => 1,
    load: async () => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [] }),
    tenantExists: async () => false,
    searchHelp: async () => [],
  };
  const store = new SiteStore(empty);
  await store.reload();
  const html = new HtmlCache(8 * 1024 * 1024);
  const payloads = new PayloadCache();
  const assets: WebAssets = { urls: { css: '/site.css', js: '/site.js' }, spaIndex: SPA, dir: null };
  const log = () => undefined;
  // as site/main.ts: the handler object itself (its purge included) behind the seam
  const center = createCenterSiteHandler({ pool: env.platformPool, payloads, html, assets, production: false, platformHost: 'ecms.localhost', tenantBaseDomain: 'ecms.localhost', log });
  server = createSiteServer({
    store, html, payloads, assets, siteKey: KEY, platformHost: 'ecms.localhost', tenantBaseDomain: 'ecms.localhost', production: false, devWebPort: 4300, devStatic: null,
    limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log, center,
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
  setPurgeTargetForTests({ url: `http://127.0.0.1:${port}/__site/purge`, key: KEY });
});

afterAll(async () => {
  setPurgeTargetForTests(undefined);
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  await tenantPools().closeAll();
  await env.end();
});

describe.skipIf(!env.up)('a lock / suspension reaches the website at the refresher\'s purge (Q3-B2)', () => {
  it('locked, unlocked, suspended, reactivated: each shows on the very next request after the purge, not a minute later', async () => {
    const live = await get('/');
    expect([live.status, live.renderer]).toEqual([200, 'site']);
    expect(await refresher.watchAvailability(env.platform)).toEqual([]); // the watch's first look: recorded

    for (const [change, want] of [
      [{ access: 'billing_only' }, 503], // locked (the subscription ended)
      [{ access: 'full' }, 200], // paid again
      [{ status: 'suspended' }, 503], // suspended by the platform
      [{ status: 'active' }, 200], // reactivated
    ] as const) {
      const before = (await get('/')).status;
      await setTenant(change);
      // ecms-site still holds the center's host entry (status / access, cached 60 s): unchanged until the purge
      expect((await get('/')).status, JSON.stringify(change)).toBe(before);
      const t0 = Date.now();
      expect(await refresher.watchAvailability(env.platform)).toEqual([c.tenant.id]); // epoch + purge after its commit
      expect(await statusWithin(want, 3_000), JSON.stringify(change)).toBe(want);
      expect(Date.now() - t0).toBeLessThan(3_000);
    }
  });
});
