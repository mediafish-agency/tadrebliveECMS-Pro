/**
 * SEO-B on the API (integration, real local Postgres; throw-away databases — run with ECMS_SITE_TEST_DB_TAG=seob for
 * `ecms_platform_seob_*` / `ecms_t_seob_*`):
 *  - site_redirects: a course / teacher rename keeps the old address (`/courses/old` → `/courses/new`), a chain collapses
 *    (every older address points at the newest), a name given back drops its own redirect and never loops; a custom page
 *    moves only when it is published under the new slug; the table refuses a loop, a cross-kind or a malformed row;
 *  - the snapshot: `redirects` (published, refreshed with the data), `center.governorate`, the items' SEO in the catalog,
 *    `center.logoIcons` once stored — each absent when there is none;
 *  - the logo's icons: the status says `missing` (+ the logo's sha), a wrong sha is a 409 site_logo_changed, a wrong size
 *    a 422, the right ones are stored (first write wins) and the next publish carries them;
 *  - the 320 px thumbnail backfill: the item's narrowest variant served same-origin, a 320 px WebP appended (checked,
 *    idempotent), a wrong one refused;
 *  - «جاهزية محركات البحث»: the starter's description asks for a rewrite, pages without a description are named;
 *  - a publish pings IndexNow through the seam after its commit (the site's canonical origin; nothing without a sender);
 *  - the settings schema: one description limit (160), a map link's own coordinates (never 0,0), the detailed hours.
 */
import '../cms/cms-test-env.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { newCenterSection, starterDescription, type CenterPageDoc, type CenterSitePayload } from '@ecms/shared';
import { TEST_FILES_DIR } from '../cms/cms-test-env.js';
import { png, webpVp8 } from '../helpers/images.js';
import { recordSitePurges } from '../fakes/fake-site-purge.js';
import { openSiteTestEnv, asUser, failure, mkGroup, type Center } from './fixtures.js';
import { setCenterIndexNow, type CenterIndexNowPing } from '../../src/cms/center/indexnow.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterProfilesService } from '../../src/cms/center/profiles.service.js';
import { settingsWriteSchema } from '../../src/cms/center/schemas.js';
import { CenterSeoService } from '../../src/cms/center/seo.service.js';
import { governorateName } from '../../src/cms/center/seo-facts.js';
import { CenterStatusService } from '../../src/cms/center/status.js';
import { rebuildSnapshotData, refreshSnapshotData } from '../../src/cms/center/snapshot.js';
import { loadSettings } from '../../src/cms/center/settings.service.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { sitePublications } from '../../src/db/platform.schema.js';
import { siteMedia } from '../../src/db/tenant.schema.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const profiles = new CenterProfilesService();
const seo = new CenterSeoService();
const status = new CenterStatusService(media, seo);
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const L = (ar: string, en = '') => ({ ar, en });
const redirects = async () => (await c.db.execute(sql`select from_path as "from", to_path as "to" from site_redirects order by from_path`)).rows as { from: string; to: string }[];
const payload = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0]?.payload as CenterSitePayload;
const pageId = async (kind: string, slug = '') => (await asAdmin(() => pages.list())).find((p) => p.kind === kind && (kind !== 'custom' || p.slug === slug))!.id;
async function savePublish(id: number, doc?: CenterPageDoc, extra: Record<string, unknown> = {}) {
  return asAdmin(async () => {
    const cur = await pages.get(id);
    const saved = await pages.saveDraft(id, cur.draftRev, { draft: doc ?? cur.draft, ...extra });
    return pages.publishPage(id, { draftRev: saved.draftRev });
  });
}

beforeAll(async () => {
  if (!env.up) return;
  await recordSitePurges(async () => 0);
  await c.db.execute(sql`update center_settings set governorate = 'giza' where id = 1`);
  await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal')));
  await c.db.execute(sql`update site_settings set enabled = true where id = 1`);
});
afterAll(async () => {
  setCenterIndexNow(null);
  await env.end();
});

describe('site_redirects: a renamed course, teacher or page keeps its old address', () => {
  it('a course: old → new; a chain collapses; a name given back drops its redirect, never a loop', async () => {
    if (!env.up) return;
    const g = await mkGroup(c, { name: 'مجموعة الرياضيات' });
    await asAdmin(() => profiles.saveGroup(g, { visible: true, slug: 'math-old', title: L('الرياضيات') }));
    expect(await redirects()).toEqual([]);
    await asAdmin(() => profiles.saveGroup(g, { slug: 'math-new' }));
    expect(await redirects()).toEqual([{ from: '/courses/math-old', to: '/courses/math-new' }]);
    await asAdmin(() => profiles.saveGroup(g, { slug: 'math-v3' }));
    expect(await redirects()).toEqual([{ from: '/courses/math-new', to: '/courses/math-v3' }, { from: '/courses/math-old', to: '/courses/math-v3' }]);
    await asAdmin(() => profiles.saveGroup(g, { slug: 'math-old' }));
    const back = await redirects();
    expect(back).toEqual([{ from: '/courses/math-new', to: '/courses/math-old' }, { from: '/courses/math-v3', to: '/courses/math-old' }]);
    expect(back.some((r) => r.from === r.to)).toBe(false);
    // a group never shown under its old address (hidden, no row): its first slug writes nothing
    const hidden = await mkGroup(c, { name: 'مجموعة مخفية' });
    await asAdmin(() => profiles.saveGroup(hidden, { visible: false, slug: 'hidden-one', title: L('مخفية') }));
    expect((await redirects()).some((r) => r.to === '/courses/hidden-one')).toBe(false);
  });

  it('a teacher: the profile\'s old slug → the new one', async () => {
    if (!env.up) return;
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { visible: true, slug: 'ahmed', displayName: L('أ. أحمد سمير', 'Mr Ahmed Samir') }));
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { slug: 'ahmed-samir' }));
    expect((await redirects()).filter((r) => r.from.startsWith('/teachers/'))).toEqual([{ from: '/teachers/ahmed', to: '/teachers/ahmed-samir' }]);
  });

  it('a custom page moves when it is PUBLISHED under the new slug (a draft rename writes nothing)', async () => {
    if (!env.up) return;
    const created = await asAdmin(() => pages.create({ kind: 'custom', slug: 'summer', title: L('المعسكر الصيفي') }));
    const doc: CenterPageDoc = { sections: [newCenterSection('rich-text', 'seobtext1') as CenterPageDoc['sections'][number]], seo: { title: L(''), description: L('وصف'), ogImageMediaId: null, noindex: false } };
    (doc.sections[0] as { data: { body: { ar: string; en: string } } }).data.body = L('نص الصفحة');
    await savePublish(created.id, doc);
    await asAdmin(async () => {
      const cur = await pages.get(created.id);
      await pages.saveDraft(created.id, cur.draftRev, { draft: cur.draft, slug: 'summer-camp' });
    });
    expect((await redirects()).filter((r) => r.from.startsWith('/p/'))).toEqual([]);
    await savePublish(created.id);
    expect((await redirects()).filter((r) => r.from.startsWith('/p/'))).toEqual([{ from: '/p/summer', to: '/p/summer-camp' }]);
  });

  it('the table refuses a loop, a cross-kind row and a malformed path', async () => {
    if (!env.up) return;
    for (const [from, to] of [['/courses/a', '/courses/a'], ['/courses/a', '/teachers/a'], ['courses/a', '/courses/b'], ['/courses/A', '/courses/b'], ['/news/a', '/news/b']]) {
      await expect(c.db.execute(sql`insert into site_redirects (from_path, to_path) values (${from}, ${to})`), `${from} → ${to}`).rejects.toThrow();
    }
  });
});

describe('the snapshot carries what SEO-B reads', () => {
  it('the redirects, the governorate and the items\' SEO; a data refresh brings a rename\'s redirect too', async () => {
    if (!env.up) return;
    const g = await mkGroup(c, { name: 'مجموعة الفيزياء', subjectIdx: 1 });
    await asAdmin(() => profiles.saveGroup(g, {
      visible: true, slug: 'physics', title: L('الفيزياء', 'Physics'), seo: { title: L('فيزياء تالتة ثانوي'), description: L('حصتان في الأسبوع'), noindex: true },
    }));
    await savePublish(await pageId('home'));
    const p = await payload();
    expect(p.center.governorate).toBe('giza');
    expect(p.redirects).toEqual(expect.arrayContaining([{ from: '/courses/math-new', to: '/courses/math-old' }, { from: '/teachers/ahmed', to: '/teachers/ahmed-samir' }]));
    const course = p.catalog.courses.find((x) => x.slug === 'physics')!;
    expect(course.seo).toEqual({ title: L('فيزياء تالتة ثانوي'), description: L('حصتان في الأسبوع'), noindex: true });
    // an item without SEO carries no key at all (the bytes of before)
    expect(p.catalog.courses.find((x) => x.slug === 'math-old')).not.toHaveProperty('seo');
    expect(p.center).not.toHaveProperty('logoIcons');
    await asAdmin(() => profiles.saveGroup(g, { slug: 'physics-sec3' }));
    const data = await asAdmin(async () => rebuildSnapshotData(tdb(), await payload(), await loadSettings(tdb()), env.platform));
    expect(data.redirects).toEqual(expect.arrayContaining([{ from: '/courses/physics', to: '/courses/physics-sec3' }]));
  });
});

describe('a data refresh that changes nothing keeps the stamp (redirects in the payload)', () => {
  it('unchanged: no write — version, published_at, data_refreshed_at and updated_at stay; a real change moves them', async () => {
    if (!env.up) return;
    const row = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0]!;
    const rebuild = async () => {
      const r = await row();
      return { r, data: await asAdmin(async () => rebuildSnapshotData(tdb(), r.payload!, await loadSettings(tdb()), env.platform)) };
    };
    // bring the snapshot up to date with what the earlier specs changed (a rename since the last publish)
    const first = await rebuild();
    await refreshSnapshotData(c.tenant.id, first.data, first.r.updatedAt, new Date(Date.now() + 60_000));
    // the same data again: nothing to write
    const { r: fresh, data } = await rebuild();
    expect(fresh.payload!.redirects?.length).toBeGreaterThan(0);
    expect(data.redirects).toEqual(fresh.payload!.redirects);
    expect(await refreshSnapshotData(c.tenant.id, data, fresh.updatedAt, new Date(Date.now() + 120_000))).toBe('unchanged');
    const after = await row();
    expect(after.version).toBe(fresh.version);
    expect(after.publishedAt!.getTime()).toBe(fresh.publishedAt!.getTime());
    expect(after.dataRefreshedAt!.getTime()).toBe(fresh.dataRefreshedAt!.getTime());
    expect(after.updatedAt.getTime()).toBe(fresh.updatedAt.getTime());
    expect(after.payload).toEqual(fresh.payload);
    // a change of the redirects alone (the catalog as it was): a real change — the stamp moves, the version does not
    await c.db.execute(sql`insert into site_redirects (from_path, to_path) values ('/teachers/ahmed-old', '/teachers/ahmed-samir')`);
    const cur = await rebuild();
    expect(cur.data.catalog).toEqual(cur.r.payload!.catalog);
    const at = new Date(Date.now() + 180_000);
    expect(await refreshSnapshotData(c.tenant.id, cur.data, cur.r.updatedAt, at)).toBe('refreshed');
    const moved = await row();
    expect(moved.version).toBe(cur.r.version);
    expect(moved.dataRefreshedAt!.getTime()).toBe(at.getTime());
    expect(moved.payload!.redirects).toEqual(expect.arrayContaining([{ from: '/teachers/ahmed-old', to: '/teachers/ahmed-samir' }]));
  });
});

describe('the logo\'s icons', () => {
  it('missing → a wrong sha 409, a wrong size 422, the right ones stored (first write wins); the next publish carries them', async () => {
    if (!env.up) return;
    expect((await asAdmin(() => status.status())).logoIcons).toBe('none');
    await c.db.execute(sql`insert into center_logo (id, data, mime, etag, width, height) values (1, ${png(64, 32)}, 'image/png', 'e1', 64, 32)
      on conflict (id) do update set data = excluded.data`);
    const st = await asAdmin(() => status.status());
    expect(st.logoIcons).toBe('missing');
    expect(st.logoSha).toMatch(/^[0-9a-f]{64}$/);
    const parts = (sizes: [number, number, number]) => ({ i128: [{ buffer: png(sizes[0], sizes[0]), size: 1 }], i180: [{ buffer: png(sizes[1], sizes[1]), size: 1 }], i256: [{ buffer: png(sizes[2], sizes[2]), size: 1 }] });
    expect(await failure(asAdmin(() => seo.saveLogoIcons(parts([128, 180, 256]), 'f'.repeat(64))))).toMatchObject({ status: 409, code: 'site_logo_changed' });
    expect(await failure(asAdmin(() => seo.saveLogoIcons(parts([128, 180, 200]), st.logoSha)))).toMatchObject({ status: 422, code: 'cms_media_invalid', details: { field: 'i256', reason: 'dimensions' } });
    expect(await failure(asAdmin(() => seo.saveLogoIcons({ ...parts([128, 180, 256]), i180: [{ buffer: webpVp8(180, 180), size: 1 }] }, st.logoSha)))).toMatchObject({ code: 'cms_media_invalid' });
    await asAdmin(() => seo.saveLogoIcons(parts([128, 180, 256]), st.logoSha));
    expect((await asAdmin(() => status.status())).logoIcons).toBe('ok');
    await savePublish(await pageId('home'));
    const icons = (await payload()).center.logoIcons!;
    expect(Object.keys(icons).sort()).toEqual(['128', '180', '256']);
    for (const [size, path] of Object.entries(icons)) expect(path).toBe(`/files/t${c.tenant.id}/${st.logoSha!.slice(0, 2)}/${st.logoSha}-${size}.png`);
  });
});

describe('the 320 px thumbnail backfill', () => {
  it('the narrowest variant served; a 320 px WebP appended once; a wrong one refused', async () => {
    if (!env.up) return;
    const sha = 'ab'.repeat(32);
    const rel640 = `t${c.tenant.id}/ab/${sha}-640.webp`;
    mkdirSync(dirname(join(TEST_FILES_DIR, rel640)), { recursive: true });
    writeFileSync(join(TEST_FILES_DIR, rel640), webpVp8(640, 480));
    const [m] = await c.db.insert(siteMedia).values({
      sha256: sha, mime: 'image/webp', width: 1280, height: 960, bytes: 1000, totalBytes: 1000,
      variants: [{ w: 640, h: 480, sha256: sha, bytes: 10, path: `/files/${rel640}`, mime: 'image/webp' }, { w: 1280, h: 960, sha256: sha, bytes: 10, path: `/files/t${c.tenant.id}/ab/${sha}-1280.webp`, mime: 'image/webp' }],
      alt: L(''),
    }).returning({ id: siteMedia.id });
    const src = await asAdmin(() => seo.thumbSource(m!.id));
    expect(src.mime).toBe('image/webp');
    expect(src.bytes.equals(webpVp8(640, 480))).toBe(true);
    const part = (w: number, h: number) => ({ w320: [{ buffer: webpVp8(w, h), size: 1 }] });
    expect(await failure(asAdmin(() => seo.addThumb(m!.id, part(320, 100))))).toMatchObject({ code: 'cms_media_invalid', details: { reason: 'dimensions' } });
    expect(await failure(asAdmin(() => seo.addThumb(m!.id, part(300, 240))))).toMatchObject({ code: 'cms_media_invalid', details: { reason: 'dimensions' } });
    expect(await failure(asAdmin(() => seo.addThumb(m!.id, { w320: [{ buffer: png(320, 240), size: 1 }] })))).toMatchObject({ code: 'cms_media_invalid' });
    const done = await asAdmin(() => seo.addThumb(m!.id, part(320, 240)));
    expect(done.variants.map((v) => v.w)).toEqual([320, 640, 1280]);
    expect(done.variants[0]).toMatchObject({ w: 320, h: 240, path: `/files/t${c.tenant.id}/ab/${sha}-320.webp`, mime: 'image/webp' });
    const again = await asAdmin(() => seo.addThumb(m!.id, part(320, 240)));
    expect(again.variants.map((v) => v.w)).toEqual([320, 640, 1280]);
  });
});

describe('«جاهزية محركات البحث»', () => {
  it('the starter\'s description asks for a rewrite; a page without a description is named; the score counts the advice out', async () => {
    if (!env.up) return;
    const starter = (await asAdmin(async () => (await loadSettings(tdb())).seoDefaults.description));
    // the starter ran before the center had a group: its text names the center and its governorate
    expect(starter).toEqual(starterDescription({ ar: 'مركز النور 1', en: 'Al Nour 1' }, governorateName('giza'), []));
    expect(starter.ar).toBe('مركز النور 1 في الجيزة: مجموعات دراسية لمختلف الصفوف مع متابعة مستمرة للطلاب وأولياء الأمور.');
    // run again on a center that teaches: the subjects too (the description written once stays: a fresh settings row here)
    expect(starterDescription({ ar: 'مركز النور 1', en: 'Al Nour 1' }, governorateName('giza'), [L('الرياضيات', 'Mathematics'), L('الفيزياء', 'Physics')]).ar)
      .toBe('مركز النور 1 في الجيزة: مجموعات دراسية في الرياضيات والفيزياء مع متابعة مستمرة للطلاب وأولياء الأمور.');
    const r = await asAdmin(() => seo.readiness());
    const check = (k: string) => r.checks.find((x) => x.key === k)!;
    expect(check('published').ok).toBe(true);
    expect(check('starterDescription').ok).toBe(false);
    expect(check('logo').ok).toBe(true);
    expect(check('domain')).toMatchObject({ ok: false, advice: true });
    expect(check('english')).toMatchObject({ ok: true, advice: true });
    expect(check('pageDescriptions').ok).toBe(true); // only the home page is published (it needs none of its own)
    await asAdmin(async () => {
      const id = await pageId('about');
      const cur = await pages.get(id);
      const saved = await pages.saveDraft(id, cur.draftRev, { draft: cur.draft });
      return pages.publishPage(id, { draftRev: saved.draftRev });
    });
    const after = await asAdmin(() => seo.readiness());
    expect(after.checks.find((x) => x.key === 'pageDescriptions')).toMatchObject({ ok: false, count: 1, names: ['عن المركز'] });
    expect(after.score).toBeGreaterThan(0);
    expect(after.score).toBeLessThan(100);
    // rewritten in the center's own words: done
    await c.db.execute(sql`update site_settings set seo_defaults = jsonb_set(seo_defaults, '{description}', '{"ar":"مركز النور بالمعادي: مراجعات الثانوية العامة","en":""}'::jsonb) where id = 1`);
    expect((await asAdmin(() => seo.readiness())).checks.find((x) => x.key === 'starterDescription')!.ok).toBe(true);
  });
});

describe('IndexNow through the seam', () => {
  it('a published page pings its addresses after the commit; nothing without a sender', async () => {
    if (!env.up) return;
    const pings: CenterIndexNowPing[] = [];
    setCenterIndexNow({ ping: (p) => void pings.push(p) });
    await savePublish(await pageId('contact'));
    expect(pings).toHaveLength(1);
    expect(pings[0]).toMatchObject({ tenantId: c.tenant.id, urls: [expect.stringMatching(/\/contact$/)] });
    expect(pings[0]!.host).toBe(new URL(pings[0]!.urls[0]!).host);
    await asAdmin(() => pages.publishSite());
    expect(pings[1]!.urls).toEqual([expect.stringMatching(/\/$/)]);
    setCenterIndexNow(null);
    await savePublish(await pageId('contact'));
    expect(pings).toHaveLength(2);
  });
});

describe('the settings schema', () => {
  it('one description limit, a map link\'s own coordinates (never 0,0), the detailed hours', () => {
    expect(settingsWriteSchema.safeParse({ seoDefaults: { description: L('و'.repeat(160)), ogImageMediaId: null, verification: [] } }).success).toBe(true);
    expect(settingsWriteSchema.safeParse({ seoDefaults: { description: L('و'.repeat(161)), ogImageMediaId: null, verification: [] } }).success).toBe(false);
    const contact = (map: unknown, more: Record<string, unknown> = {}) => settingsWriteSchema.safeParse({
      contact: { address: L(''), phones: [], whatsapp: null, email: null, map, hours: L(''), ...more },
    });
    const full = contact({ lat: 0, lng: 0, url: 'https://www.google.com/maps/place/x/@30.0501,31.2009,17z' });
    expect(full.success && full.data.contact!.map).toEqual({ lat: 30.0501, lng: 31.2009, url: 'https://www.google.com/maps/place/x/@30.0501,31.2009,17z' });
    const short = contact({ lat: 0, lng: 0, url: 'https://maps.app.goo.gl/abc' });
    expect(short.success && short.data.contact!.map).toEqual({ lat: null, lng: null, url: 'https://maps.app.goo.gl/abc' });
    expect(contact({ lat: null, lng: null, url: null }).success).toBe(false);
    const hours = contact(null, { city: L('الدقي'), openingHours: [{ days: [6, 0, 0], opens: '14:00', closes: '22:00' }] });
    expect(hours.success && hours.data.contact!.openingHours).toEqual([{ days: [6, 0], opens: '14:00', closes: '22:00' }]);
    expect(contact(null, { openingHours: [{ days: [6], opens: '22:00', closes: '14:00' }] }).success).toBe(false);
    expect(contact(null, { openingHours: [{ days: [], opens: '10:00', closes: '14:00' }] }).success).toBe(false);
  });
});
