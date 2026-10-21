/**
 * Phase 9 integration (p9-int, L-Q; docs/CONTRACTS.md «Phase 9 — integration» item 15): a course change reaches the
 * PUBLISHED center site without «نشر الموقع». SiteDataRefresher's activity check fingerprints the `learn` catalog's
 * sources too (cms/center/refresher.ts LEARN_FINGERPRINT_SQL: courses, units, lessons, cover images, the switch — only
 * where tenant 0017 ran), so a public course published, edited, made portal-only, a lesson of it published, marks the
 * center and the next pass rewrites the snapshot's `learn`; nothing learning changed → no mark. On throw-away `a5`
 * databases (../center-site/fixtures.ts), a published starter site, «التعلّم» OPEN for the center.
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS, type CenterSitePayload } from '@ecms/shared';
import { asUser, openSiteTestEnv, type Center } from '../center-site/fixtures.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { SiteDataRefresher } from '../../src/cms/center/refresher.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { noteTenantActivity } from '../../src/core/tenancy/tenant-activity.js';
import { sitePublications, siteRefreshQueue } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const refresher = new SiteDataRefresher();
const q = (s: ReturnType<typeof sql>) => c.db.execute(s);
const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;
const L = (ar: string, en = '') => ({ ar, en });
const payload = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0]!.payload as CenterSitePayload;
let courseId = 0;
let unitId = 0;

afterAll(async () => {
  await tenantPools().evictNow(c.tenant.dbName).catch(() => undefined);
  await env.end();
});

beforeAll(async () => {
  if (!env.up) return;
  const media = new CenterMediaService();
  const pages = new CenterPagesService(media);
  const settings = new CenterSettingsService();
  const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
  await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  await asAdmin(async () => settings.save((await settings.get()).draftRev, { enabled: true }));
  const home = (await asAdmin(() => pages.list())).find((p) => p.kind === 'home')!.id;
  await asAdmin(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));
  // «التعلّم» OPEN: the platform lists the center, its portal is listed and on, lrn_settings.enabled
  await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [c.tenant.id] }, env.platform);
  await putSetting('portal', { allCenters: false, tenantIds: [c.tenant.id] }, env.platform);
  await q(sql`update portal_settings set processor_notice_version = 1, enabled = true`);
  await q(sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true where id = 1`);
  await env.platform.delete(siteRefreshQueue);
});

/** The center in use (its pool open, a request just now) — what the activity check looks at. */
function inUse(): void {
  tenantPools().get(c.tenant.dbName);
  noteTenantActivity(c.tenant);
}

describe.skipIf(!env.up)('a course change reaches the published site (the refresher\'s learning fingerprint)', () => {
  it('published, edited, made portal-only, a lesson published: each is marked by the activity check and rewritten into `learn`', async () => {
    inUse();
    await refresher.activityCheck(env.platform); // the first look after a start
    await refresher.drain(env.platform);
    expect((await payload()).learn).toBeUndefined();
    expect(await refresher.activityCheck(env.platform)).toEqual([]); // nothing changed

    // a public course published (as A3's publish leaves it: status, published_at, updated_at)
    courseId = Number(((await q(sql`
      insert into lrn_courses (slug, title, summary, teacher_id, status, visibility, published_at)
      values ('physics-online', ${json(L('الفيزياء أونلاين', 'Physics online'))}, ${json(L('شرح الفصل الأول', ''))}, ${c.teacherId}, 'published', 'public', now())
      returning id`)).rows[0] as { id: number }).id);
    unitId = Number(((await q(sql`insert into lrn_units (course_id, title) values (${courseId}, ${json(L('الحركة'))}) returning id`)).rows[0] as { id: number }).id);
    await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, status) values (${courseId}, ${unitId}, 'text', ${json(L('السرعة'))}, 'published')`);
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]);
    expect((await refresher.drain(env.platform)).refreshed).toEqual([c.tenant.id]);
    expect((await payload()).learn?.courses.map((x) => [x.slug, x.title.ar, x.lessonCount])).toEqual([['physics-online', 'الفيزياء أونلاين', 1]]);

    // an edit of the public course
    await q(sql`update lrn_courses set title = ${json(L('الفيزياء الحديثة أونلاين', 'Modern physics online'))}, updated_at = now() where id = ${courseId}`);
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]);
    await refresher.drain(env.platform);
    expect((await payload()).learn?.courses[0]?.title.ar).toBe('الفيزياء الحديثة أونلاين');

    // a lesson of it published
    await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, status, sort) values (${courseId}, ${unitId}, 'text', ${json(L('العجلة'))}, 'published', 1)`);
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]);
    await refresher.drain(env.platform);
    expect((await payload()).learn?.courses[0]?.lessonCount).toBe(2);

    // the course leaves public (portal only): the catalog goes with it
    await q(sql`update lrn_courses set visibility = 'portal', updated_at = now() where id = ${courseId}`);
    expect(await refresher.activityCheck(env.platform)).toEqual([c.tenant.id]);
    expect((await refresher.drain(env.platform)).refreshed).toEqual([c.tenant.id]);
    expect((await payload()).learn).toBeUndefined();

    // nothing learning changed: no mark
    expect(await refresher.activityCheck(env.platform)).toEqual([]);
  });
});
