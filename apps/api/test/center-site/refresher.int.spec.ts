/**
 * A5 SiteDataRefresher (integration, real local Postgres; throw-away `a5` databases):
 *  - a group change through the engine (the domain hooks + ours, CHAINED) marks the published center after the commit;
 *    one pass rebuilds the catalog in the snapshot — same version, newer dataRefreshedAt, purge sent — through a
 *    private connection (no shared tenant pool is opened), and ecms-site's renderer works from the snapshot alone;
 *  - the activity check catches writes no hook sees (an enrolment inserted directly), only for a center in use with an
 *    open pool, and only when the catalog's sources changed;
 *  - drafts are never republished; a center without a published site gets no mark, and a stray one is dropped;
 *  - a mark that arrives during a rebuild survives it; a center on another schema version waits without spending an
 *    attempt; the domain hooks keep working (the chain runs them first);
 *  - a published center whose access changes (locked) gets its epoch bumped (ecms-site re-reads it for the 503 page).
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { renderCenterPage } from '../../src/site-kit/center-api.js';
import { siteScopeForTenant, type CenterSitePayload } from '@ecms/shared';
import { openSiteTestEnv, asUser, mkGroup, enrollN, type Center } from './fixtures.js';
import { recordSitePurges, type SitePurgeRecorder } from '../fakes/fake-site-purge.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterProfilesService } from '../../src/cms/center/profiles.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { markSiteDirty } from '../../src/cms/center/dirty.js';
import { SiteDataRefresher, registerSiteDataHooks } from '../../src/cms/center/refresher.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { noteTenantActivity } from '../../src/core/tenancy/tenant-activity.js';
import { sitePublications, siteRefreshQueue, tenants } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { getHooks } from '../../src/registry/hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';

const env = await openSiteTestEnv(2);
const c = env.centers[0] as Center;
const other = env.centers[1] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const settings = new CenterSettingsService();
const profiles = new CenterProfilesService();
const engine = new EngineService();
const refresher = new SiteDataRefresher();
let purges: SitePurgeRecorder;
let groupId = 0;

const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const publication = async (t = c) => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, t.tenant.id)))[0];
const payload = async () => (await publication())!.payload as CenterSitePayload;
const queueRow = async (t = c) => (await env.platform.select().from(siteRefreshQueue).where(eq(siteRefreshQueue.tenantId, t.tenant.id)))[0];

async function waitForMark(t = c, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await queueRow(t))) {
    if (Date.now() > until) throw new Error('no dirty mark');
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeAll(async () => {
  if (!env.up) return;
  // the app's order: every module's own hooks first (onModuleInit), ours chained at bootstrap
  registerDomainHooks();
  registerSiteDataHooks();
  purges = await recordSitePurges(async (scope) => Number((await env.platformPool.query('select epoch from site_state where scope_key = $1', [scope])).rows[0]?.epoch ?? 0));
  await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  groupId = await mkGroup(c, { capacity: 10, startDate: '2026-11-01' });
  await asAdmin(() => profiles.saveGroup(groupId, { visible: true, slug: 'physics-sec3' }));
  await asAdmin(async () => settings.save((await settings.get()).draftRev, { enabled: true }));
  const home = (await asAdmin(() => pages.list())).find((p) => p.kind === 'home')!.id;
  await asAdmin(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));
  await env.platform.delete(siteRefreshQueue);
});

afterAll(async () => {
  await purges?.close();
  await tenantPools().closeAll();
  await env.end();
});

describe.skipIf(!env.up)('A5 SiteDataRefresher', () => {
  it('chains onto the domain hooks (they still run first)', () => {
    for (const model of ['group', 'enrollment']) {
      const h = getHooks(model);
      expect(h.afterUpdate, model).toBeTypeOf('function');
      expect(h.beforeCreate, model).toBeTypeOf('function'); // the domain hook, untouched
    }
    const chained = getHooks('group').afterUpdate;
    registerSiteDataHooks(); // idempotent: no second link in the chain
    expect(getHooks('group').afterUpdate).toBe(chained);
  });

  it('a group change through the engine refreshes the catalog: same version, purge, no shared pool', async () => {
    const before = await publication();
    expect(before!.published).toBe(true);
    expect((before!.payload as CenterSitePayload).catalog.courses[0]).toMatchObject({ slug: 'physics-sec3', startDate: '2026-11-01', seats: 'available' });

    await asAdmin(() => engine.update('group', groupId, { startDate: '2026-12-05', capacity: 3 }));
    await waitForMark();
    const purgesBefore = purges.seen.length;
    const poolsBefore = tenantPools().size;
    const run = await refresher.drain(env.platform);
    expect(run.refreshed).toEqual([c.tenant.id]);
    expect(run.failed).toEqual([]);
    expect(await queueRow()).toBeUndefined();
    expect(tenantPools().size).toBe(poolsBefore); // a private connection, closed after: no pool was opened

    const after = await publication();
    const p = after!.payload as CenterSitePayload;
    expect(after!.version).toBe(before!.version); // the data, not a new publish
    expect(p.version).toBe(before!.version);
    expect(after!.dataRefreshedAt!.getTime()).toBeGreaterThan(before!.dataRefreshedAt!.getTime());
    expect(p.catalog.courses[0]).toMatchObject({ slug: 'physics-sec3', startDate: '2026-12-05', seats: 'limited' });
    await purges.waitFor(purgesBefore + 1);
    expect(purges.seen.at(-1)!.scope).toBe(siteScopeForTenant(c.tenant.id));

    // ecms-site renders from the snapshot alone (site-kit is pure: no database at all)
    const html = renderCenterPage({ lang: 'ar', path: '/', origin: 'https://example.test', site: p, page: p.pages[0]!, preview: false, csp: 'site' });
    expect(html.status).toBe(200);
    expect(tenantPools().size).toBe(poolsBefore);
  });

  it('a second pass with nothing new writes nothing', async () => {
    await markSiteDirty(c.tenant.id, 'test', env.platform);
    const purgesBefore = purges.seen.length;
    const run = await refresher.drain(env.platform);
    expect(run, JSON.stringify(run)).toMatchObject({ unchanged: [c.tenant.id] });
    await new Promise((r) => setTimeout(r, 100));
    expect(purges.seen.length).toBe(purgesBefore);
  });

  it('the activity check catches an enrolment no hook saw (open pool, catalog sources changed only)', async () => {
    tenantPools().get(c.tenant.dbName); // the center is in use: its pool is open
    noteTenantActivity(c.tenant);
    noteTenantActivity(other.tenant);
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]); // first look after a start: checked
    await refresher.drain(env.platform);
    expect(await refresher.activityCheck(env.platform)).toEqual([]); // nothing changed
    await enrollN(c, groupId, 3); // 3 of 3: full, straight in SQL (the enrolment endpoint's path)
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]);
    const run = await refresher.drain(env.platform);
    expect(run.refreshed).toEqual([c.tenant.id]);
    expect((await payload()).catalog.courses[0]!.seats).toBe('full');
    await tenantPools().evictNow(c.tenant.dbName);
  });

  it('drafts are never republished by a refresh', async () => {
    const home = (await asAdmin(() => pages.list())).find((p) => p.kind === 'home')!.id;
    const cur = await asAdmin(() => pages.get(home));
    const hero = cur.draft.sections[0]!;
    await asAdmin(() => pages.saveDraft(home, cur.draftRev, { draft: { ...cur.draft, sections: [{ ...hero, data: { ...hero.data, title: { ar: 'مسودة لم تُنشر', en: '' } } } as typeof hero, ...cur.draft.sections.slice(1)] } }));
    await asAdmin(() => profiles.saveGroup(groupId, { title: { ar: 'فيزياء الثالث الثانوي', en: '' } }));
    await waitForMark();
    await refresher.drain(env.platform);
    const p = await payload();
    expect(p.catalog.courses[0]!.title.ar).toBe('فيزياء الثالث الثانوي');
    expect(JSON.stringify(p.pages)).not.toContain('مسودة لم تُنشر');
  });

  it('a center without a published site gets no mark; a stray mark is dropped', async () => {
    await markSiteDirty(other.tenant.id, 'test', env.platform);
    expect(await queueRow(other)).toBeUndefined();
    await env.platform.insert(siteRefreshQueue).values({ tenantId: other.tenant.id, reason: 'stray' });
    const run = await refresher.drain(env.platform);
    expect(run.dropped).toEqual([other.tenant.id]);
    expect(await queueRow(other)).toBeUndefined();
    expect(await publication(other)).toBeUndefined();
  });

  it('a mark made during a rebuild survives it; another schema version waits without spending an attempt', async () => {
    await env.platform.insert(siteRefreshQueue).values({ tenantId: c.tenant.id, reason: 'x', leaseUntil: new Date(Date.now() + 60_000), attempts: 1 });
    const claimed = (await queueRow())!.dirtySince;
    await new Promise((r) => setTimeout(r, 20));
    await markSiteDirty(c.tenant.id, 'during', env.platform);
    const row = await queueRow();
    expect(row!.dirtySince.getTime()).toBeGreaterThan(claimed.getTime()); // the worker's delete (by the claimed dirty_since) will miss it
    expect(row!.attempts).toBe(1);
    await env.platform.update(siteRefreshQueue).set({ leaseUntil: null }).where(eq(siteRefreshQueue.tenantId, c.tenant.id));

    await env.platform.update(tenants).set({ schemaVersion: 1 }).where(eq(tenants.id, c.tenant.id));
    const run = await refresher.drain(env.platform);
    expect(run.refreshed).toEqual([]);
    const waiting = await queueRow();
    expect(waiting).toMatchObject({ leaseUntil: null, attempts: 1 });
    await env.platform.update(tenants).set({ schemaVersion: c.tenant.schemaVersion }).where(eq(tenants.id, c.tenant.id));
    await refresher.drain(env.platform);
    expect(await queueRow()).toBeUndefined();
  });

  it('the daily sweep marks every published center', async () => {
    await refresher.dailySweep(env.platform);
    expect(await queueRow()).toBeDefined();
    expect(await queueRow(other)).toBeUndefined();
    await refresher.drain(env.platform);
  });

  it('a locked center bumps its epoch (ecms-site re-reads it for the 503 page)', async () => {
    expect(await refresher.watchAvailability(env.platform)).toEqual([]); // first look: recorded
    await env.platform.update(tenants).set({ access: 'billing_only' }).where(eq(tenants.id, c.tenant.id));
    const epoch = async () => Number((await env.platform.execute(sql`select epoch from site_state where scope_key = ${siteScopeForTenant(c.tenant.id)}`)).rows[0]?.['epoch'] ?? 0);
    const before = await epoch();
    expect(await refresher.watchAvailability(env.platform)).toEqual([c.tenant.id]);
    expect(await epoch()).toBe(before + 1);
    expect(await refresher.watchAvailability(env.platform)).toEqual([]);
    await env.platform.update(tenants).set({ access: 'full' }).where(eq(tenants.id, c.tenant.id));
  });

  it('a center already unavailable at the watch\'s FIRST look of it (locked right after its publish, or while the API restarted) is bumped then too', async () => {
    // e2e measured 60 s for a center locked before the watch had seen it: no "before" to compare, so no bump — ecms-site
    // kept its host entry (the old status) until its 60 s TTL
    const fresh = new SiteDataRefresher();
    const epoch = async () => Number((await env.platform.execute(sql`select epoch from site_state where scope_key = ${siteScopeForTenant(c.tenant.id)}`)).rows[0]?.['epoch'] ?? 0);
    expect(await fresh.watchAvailability(env.platform)).toEqual([]); // first look, available: nothing to purge
    const other = new SiteDataRefresher();
    await env.platform.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, c.tenant.id));
    try {
      const before = await epoch();
      expect(await other.watchAvailability(env.platform)).toEqual([c.tenant.id]); // first look, unavailable: bumped
      expect(await epoch()).toBe(before + 1);
      expect(await other.watchAvailability(env.platform)).toEqual([]); // seen: no change, no bump
    } finally {
      await env.platform.update(tenants).set({ status: 'active' }).where(eq(tenants.id, c.tenant.id));
    }
  });

  it('a refresh that no longer fits under the 512 KB cap still takes what was hidden off the live site, and says so', async () => {
    // A site near the cap whose catalog grows past it: the full refresh is refused (too large) on every pass. What the
    // center HID since the publish — a group taken off the site, a teacher's photo whose consent was withdrawn — must
    // still leave the live site; only the additions wait (and the operators hear about it).
    const visibleBefore = (await payload()).catalog.courses.map((x) => x.slug);
    expect(visibleBefore).toContain('physics-sec3');
    // fill the snapshot up to just under what the database takes (its CHECK measures the stored jsonb)
    const binOf = async (p: unknown) => Number((await env.platformPool.query('select pg_column_size($1::jsonb) as n', [JSON.stringify(p)])).rows[0].n);
    const base = { ...(await payload()) };
    base.settings = { ...base.settings, footer: { ...base.settings.footer, text: { ar: '', en: '' } } };
    const filler = 'ا'.repeat(Math.floor((524_288 - (await binOf(base)) - 600) / 2)); // 2 bytes a letter
    await env.platformPool.query(`update site_publications set payload = jsonb_set(payload, '{settings,footer,text,ar}', to_jsonb($1::text)) where tenant_id = $2`, [filler, c.tenant.id]);
    expect(await binOf(await payload())).toBeLessThanOrEqual(524_288);

    // three new public courses with long descriptions (they do not fit), and the old one hidden
    for (let i = 0; i < 3; i++) {
      const g = await mkGroup(c, { capacity: 20, startDate: '2026-11-15' });
      await asAdmin(() => profiles.saveGroup(g, { visible: true, slug: `big-course-${i}`, description: { ar: 'و'.repeat(1900), en: 'w'.repeat(1900) } }));
    }
    await asAdmin(() => profiles.saveGroup(groupId, { visible: false }));
    await waitForMark();
    // due now (a backoff an earlier pass under load may have left does not hold this one back)
    await env.platform.update(siteRefreshQueue).set({ leaseUntil: null, attempts: 0 }).where(eq(siteRefreshQueue.tenantId, c.tenant.id));
    const run = await refresher.drain(env.platform);
    expect(run.failed, JSON.stringify(run)).toEqual([]);
    expect(run.refreshed, JSON.stringify(run)).toEqual([c.tenant.id]);
    const live = (await payload()).catalog.courses.map((x) => x.slug);
    expect(live).not.toContain('physics-sec3'); // the hidden group left the live site
    expect(live.some((s) => s.startsWith('big-course-'))).toBe(false); // the additions wait for room
    const alert = (await env.platform.execute(sql`select kind, subject from ops_alerts where kind = 'site_payload_full' and acked_at is null`)).rows;
    expect(alert).toEqual([{ kind: 'site_payload_full', subject: `t:${c.tenant.id}` }]);
  });
});
