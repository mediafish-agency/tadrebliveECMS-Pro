/**
 * W7 (Phase 4) the snapshot's `portalOpen` — the site header's «بوابة أولياء الأمور» link (CenterSitePayload.portalOpen,
 * «available + enabled»), integration on real Postgres (throw-away `a5` databases of the center-site fixtures):
 *  - a center the platform has not listed: no `portalOpen` key at all (the payload as before Phase 4), even switched on;
 *  - listed and switched on: a publish writes `portalOpen: true` and ecms-site's renderer draws the link (with the
 *    header's `portalLogin`); the header switch is stored through the settings schema;
 *  - the data refresher follows the switch (off → the key goes, on → it comes back) and the platform's list; a
 *    rollback carries today's state, never the older snapshot's.
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { centerPagePath, type CenterSitePayload } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { markSiteDirty } from '../../src/cms/center/dirty.js';
import { SiteDataRefresher } from '../../src/cms/center/refresher.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { sitePublications, tenants } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
import { renderCenterPage } from '../../src/site-kit/center-api.js';
import { asUser, openSiteTestEnv, type Center } from './fixtures.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const settings = new CenterSettingsService();
const refresher = new SiteDataRefresher();

const asOwner = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.owner, fn);
const payload = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0]!.payload as CenterSitePayload;
const available = (on: boolean) => putSetting('portal', { allCenters: false, tenantIds: on ? [c.tenant.id] : [] }, env.platform);
const switchOn = (on: boolean) => c.db.execute(sql`update portal_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = ${on} where id = 1`);
const publishSite = () => asOwner(() => pages.publishSite());
async function refresh(): Promise<void> {
  await markSiteDirty(c.tenant.id, 'w7 portal', env.platform);
  const run = await refresher.drain(env.platform);
  expect(run.failed).toEqual([]);
}
const linkCount = (p: CenterSitePayload) => {
  const home = p.pages.find((x) => x.kind === 'home')!;
  const html = renderCenterPage({ lang: 'ar', path: centerPagePath(home, 'ar')!, origin: 'https://example.test', site: p, page: home, preview: false, csp: 'site' }).html;
  return (html.match(/href="\/portal\/login"/g) ?? []).length;
};

beforeAll(async () => {
  if (!env.up) return;
  await asOwner(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  const s = await asOwner(() => settings.get());
  await asOwner(() => settings.save(s.draftRev, { enabled: true, header: { ...s.header, portalLogin: true } }));
  const home = (await asOwner(() => pages.list())).find((p) => p.kind === 'home')!.id;
  await asOwner(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));
});

afterAll(async () => {
  await tenantPools().closeAll();
  await env.end();
});

describe.skipIf(!env.up)('the snapshot\'s portalOpen (W7: the site header\'s portal link)', () => {
  it('the header switch is stored; a center the platform has not listed has no portalOpen key, even switched on', async () => {
    expect((await asOwner(() => settings.get())).header.portalLogin).toBe(true);
    await switchOn(true);
    await publishSite();
    const p = await payload();
    expect('portalOpen' in p).toBe(false);
    expect(p.settings.header.portalLogin).toBe(true);
    expect(linkCount(p)).toBe(0);
  });

  it('listed and switched on: the publish writes portalOpen true and the renderer draws the link (header + menu)', async () => {
    await available(true);
    await publishSite();
    const p = await payload();
    expect(p.portalOpen).toBe(true);
    expect(linkCount(p)).toBe(2);
  });

  it('the data refresher follows the switch and the platform\'s list (the key goes / comes back, same version)', async () => {
    const version = (await payload()).version;
    await switchOn(false);
    await refresh();
    expect('portalOpen' in (await payload())).toBe(false);
    expect(linkCount(await payload())).toBe(0);
    await switchOn(true);
    await refresh();
    expect((await payload()).portalOpen).toBe(true);
    await available(false);
    await refresh();
    expect('portalOpen' in (await payload())).toBe(false);
    expect((await payload()).version).toBe(version); // the data, never a new publish
    await available(true);
    await refresh();
    expect((await payload()).portalOpen).toBe(true);
  });

  it('a locked (billing_only) center: no portalOpen (its portal is closed like its app); unlocked: back', async () => {
    await available(true);
    await switchOn(true);
    await refresh();
    expect((await payload()).portalOpen).toBe(true);
    await env.platform.update(tenants).set({ access: 'billing_only' }).where(eq(tenants.id, c.tenant.id));
    try {
      await refresh();
      expect('portalOpen' in (await payload())).toBe(false);
      await refresher.watchAvailability(env.platform); // the watch sees the center locked
    } finally {
      await env.platform.update(tenants).set({ access: 'full' }).where(eq(tenants.id, c.tenant.id));
    }
    // unlocked: the watch sees the change and marks the center — the next drain brings the key back
    expect(await refresher.watchAvailability(env.platform)).toEqual([c.tenant.id]);
    expect((await refresher.drain(env.platform)).failed).toEqual([]);
    expect((await payload()).portalOpen).toBe(true);
  });

  it('a rollback carries today\'s portal state, never the older snapshot\'s', async () => {
    await switchOn(false);
    await asOwner(() => pages.publishSite(true));
    expect('portalOpen' in (await payload())).toBe(false);
    await switchOn(true);
    await asOwner(() => pages.publishSite(true));
    expect((await payload()).portalOpen).toBe(true);
  });
});
