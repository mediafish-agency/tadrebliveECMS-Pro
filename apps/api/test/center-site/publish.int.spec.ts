/**
 * A5 center site API — publish → snapshot (integration, real local Postgres; throw-away `a5` databases):
 *  - the starter site writes DRAFTS only, is idempotent (a second run keeps every page) and `overwrite` rewrites them;
 *  - publishing a page writes site_publications (version 1, payload v1) whose catalog holds ONLY the whitelist:
 *    forbiddenPublicKeys finds nothing anywhere in it, and no room, teacher phone /
 *    share / notes, group name / notes, roster or exact count appears anywhere in it; fees hidden by default, a group's
 *    show_fee override, seat buckets; a teacher's photo only with consent; the purge reaches ecms-site after the commit;
 *  - the 512 KB cap refuses a publish (and the page's version rolls back with it); one-step rollback as a new version;
 *  - drafts: If-Match required (428) and checked (409); the guardian's consent is required to publish and stamped by
 *    the SERVER (a client's forged stamp is replaced);
 *  - the theme save refuses a palette that fails AA; the canonical domain must be a verified custom domain of the
 *    center (the slug host = null; a removed one falls back to the subdomain in the snapshot);
 *  - every edit / publish leaves an audit row; the preview provider renders the draft through the site-kit seam.
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import {
  CENTER_PUBLIC_FORBIDDEN_KEYS, CENTER_SITE_LIMITS, forbiddenPublicKeys, newCenterSection, siteScopeForTenant,
  type CenterPageDoc, type CenterSitePayload, type PublicCourse,
} from '@ecms/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_FILES_DIR } from '../cms/cms-test-env.js';
import { png } from '../helpers/images.js';
import { openSiteTestEnv, asUser, failure, mkGroup, enrollN, type Center } from './fixtures.js';
import { recordSitePurges, type SitePurgeRecorder } from '../fakes/fake-site-purge.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterProfilesService } from '../../src/cms/center/profiles.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { CenterStatusService } from '../../src/cms/center/status.js';
import { CenterPreviewService } from '../../src/cms/center/preview.js';
import { buildStarterSite } from '../../src/cms/center/starter.js';
import { runInTx } from '../../src/core/tenancy/tenant-context.js';
import { sitePublications, tenantDomains } from '../../src/db/platform.schema.js';
import { siteMedia } from '../../src/db/tenant.schema.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const settings = new CenterSettingsService();
const profiles = new CenterProfilesService();
const status = new CenterStatusService(media);
let purges: SitePurgeRecorder;

const admin = () => c.users.admin;
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, admin(), fn);
const L = (ar: string) => ({ ar, en: '' });
const publication = async () => (await env.platform.select().from(sitePublications).where(eq(sitePublications.tenantId, c.tenant.id)))[0];
const pageId = async (kind: string) => (await asAdmin(() => pages.list())).find((p) => p.kind === kind)!.id;

/** A media row straight in SQL (the upload pipeline has its own spec). */
async function mkMedia(alt = 'صورة'): Promise<number> {
  const sha = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(64, '0').slice(0, 64);
  const [row] = await c.db.insert(siteMedia).values({
    sha256: sha, mime: 'image/jpeg', width: 800, height: 600, bytes: 1000, totalBytes: 1000,
    variants: [{ w: 800, h: 600, sha256: sha, bytes: 1000, path: `/files/t${c.tenant.id}/${sha.slice(0, 2)}/${sha}-800.jpg`, mime: 'image/jpeg' }],
    alt: { ar: alt, en: '' },
  }).returning({ id: siteMedia.id });
  return row!.id;
}

/** Save `doc` as the draft of `id` and publish it. */
async function savePublish(id: number, doc: CenterPageDoc, extra: Record<string, unknown> = {}) {
  return asAdmin(async () => {
    const cur = await pages.get(id);
    const saved = await pages.saveDraft(id, cur.draftRev, { draft: doc, ...extra });
    return pages.publishPage(id, { draftRev: saved.draftRev });
  });
}

beforeAll(async () => {
  if (!env.up) return;
  purges = await recordSitePurges(async (scope) => {
    const r = await env.platformPool.query('select epoch from site_state where scope_key = $1', [scope]);
    return Number(r.rows[0]?.epoch ?? 0);
  });
});

// env.end() drops the two throw-away databases (DROP DATABASE … WITH (FORCE) waits for an immediate checkpoint): ~0.1 s
// alone, but in a full parallel run every worker creates and drops databases and each drop queues behind the others'
// checkpoints — past vitest's 10 s default. The throw-away worlds' usual 120 s (portal/**).
afterAll(async () => {
  await purges?.close();
  await env.end();
}, 120_000);

describe.skipIf(!env.up)('A5 center site — publish → snapshot', () => {
  let visibleGroup = 0;
  let autoGroup = 0;

  it('the starter site writes drafts only and is idempotent', async () => {
    const first = await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'academic')));
    expect(first.created).toHaveLength(7);
    expect(first.kept).toEqual([]);
    const second = await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'fresh')));
    expect(second.created).toEqual([]);
    expect(second.kept.sort()).toEqual([...first.created].sort());
    const list = await asAdmin(() => pages.list());
    expect(list.map((p) => p.kind)).toEqual(['home', 'courses', 'teachers', 'schedule', 'about', 'contact', 'register']);
    expect(list.every((p) => p.publishState === 'draft' && p.publishedVersionId === null)).toBe(true);
    expect(await publication()).toBeUndefined(); // never published
    const s = await asAdmin(() => settings.get());
    expect(s.themeKey).toBe('academic'); // the settings were untouched: the theme is the starter's
    expect(s.header.nav.map((n) => ('kind' in n ? n.kind : null))).toEqual(['courses', 'teachers', 'schedule', 'about', 'contact']);
    expect(s.contact.whatsapp).toBe('+201012345678');
    // overwrite rewrites the drafts of the same pages
    const third = await asAdmin(() => runInTx((tx) => buildStarterSite(tx, c.tenant, 'signal', true)));
    expect(third.created.sort()).toEqual([...first.created].sort());
    const audits = await c.db.execute(sql`select count(*)::int as n from audit_log where model = 'site-page' and action = 'create'`);
    expect((audits.rows[0] as { n: number }).n).toBe(7);
  });

  it('a published page writes the snapshot: only whitelisted data, purge after the commit', async () => {
    visibleGroup = await mkGroup(c, { name: 'مجموعة السبت الداخلية', capacity: 10 });
    autoGroup = await mkGroup(c, { name: 'مجموعة لا تظهر', capacity: 20, planId: c.planIds.installments });
    await enrollN(c, visibleGroup, 8); // 2 left of 10 → «أماكن محدودة»
    await asAdmin(() => profiles.saveGroup(visibleGroup, { visible: true, slug: 'math-sec3', title: { ar: 'رياضيات الثالث الثانوي', en: '' } }));
    const photo = await mkMedia('صورة المدرس');
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { visible: true, slug: 'ahmed-samir', photoMediaId: photo, photoConsent: false }));

    const before = purges.seen.length;
    const home = await pageId('home');
    const out = await asAdmin(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));
    expect(out).toMatchObject({ versionNo: 1, siteVersion: 1 });
    expect(out.payloadBytes).toBeGreaterThan(0);
    const pub = await publication();
    expect(pub).toMatchObject({ version: 1, published: false, prevVersion: null }); // «تفعيل الموقع» is still off
    const p = pub!.payload as CenterSitePayload;
    // one scale everywhere: the compact JSON the 512 KB cap is on — the publish answer, payload_bytes, the status (the
    // stored jsonb is bigger; its CHECK is only a 1 MiB backstop)
    expect(out.payloadBytes).toBe(Buffer.byteLength(JSON.stringify(p)));
    expect((await asAdmin(() => status.status())).payloadBytes).toBe(out.payloadBytes);
    expect(p).toMatchObject({ v: 1, tenantId: c.tenant.id, slug: c.tenant.slug, version: 1, langs: ['ar'], canonicalDomain: null });
    expect(p.theme.key).toBe('signal');
    expect(p.pages.map((x) => x.kind)).toEqual(['home']);
    expect(p.settings.header.nav).toEqual([]); // the menu's pages are not published yet

    // the whitelist
    expect(forbiddenPublicKeys(p)).toEqual([]);
    const text = JSON.stringify(p);
    for (const secret of ['01099998888', 'ملاحظة داخلية سرية', 'ملاحظة المجموعة السرية', 'قاعة سرية', 'مجموعة السبت الداخلية', '01155556666', 'roomId', '"capacity"', '"enrolled"', 'shareValue', 'percent']) {
      expect(text, secret).not.toContain(secret);
    }
    const courseKeys = new Set(['slug', 'title', 'description', 'subject', 'grade', 'audience', 'teacher', 'schedule', 'startDate', 'fee', 'seats', 'coverMediaId', 'sort']);
    expect(p.catalog.courses).toHaveLength(1); // auto-publish is off: only the visible group
    const course = p.catalog.courses[0] as PublicCourse;
    expect(Object.keys(course).every((k) => courseKeys.has(k))).toBe(true);
    expect(course).toMatchObject({ slug: 'math-sec3', title: { ar: 'رياضيات الثالث الثانوي' }, seats: 'limited', fee: null, audience: 'mixed' });
    expect(course.schedule).toEqual([{ day: 1, start: '16:00', end: '18:00' }, { day: 6, start: '16:00', end: '18:00' }]);
    expect(course.teacher).toEqual({ displayName: { ar: 'أ. أحمد سمير', en: 'Mr. Ahmed Samir' }, title: { ar: 'أستاذ', en: 'Mr.' }, slug: 'ahmed-samir' });
    expect(p.catalog.teachers).toHaveLength(1);
    expect(p.catalog.teachers[0]).toMatchObject({ slug: 'ahmed-samir', photoMediaId: null, subjects: [{ ar: 'الرياضيات', en: 'Mathematics' }] }); // no consent: no photo
    expect(p.catalog.grades.map((g) => g.id)).toEqual([c.gradeIds[1]]);
    for (const k of CENTER_PUBLIC_FORBIDDEN_KEYS) expect(JSON.stringify(p.catalog)).not.toContain(`"${k}":`);

    // the purge left after the commit (the committed epoch already had the bump)
    await purges.waitFor(before + 1);
    const purge = purges.seen.at(-1)!;
    expect(purge.scope).toBe(siteScopeForTenant(c.tenant.id));
    expect(purge.committedEpoch).toBeGreaterThanOrEqual(purge.epoch);
  });

  it('fees, auto-published groups and the photo consent follow the settings', async () => {
    const hidden = await mkGroup(c, { name: 'مجموعة خاصة' });
    await asAdmin(() => profiles.saveGroup(hidden, { visible: false, slug: 'private-group' }));
    const fresh = await mkGroup(c, { name: 'مجموعة جديدة' });
    expect((await asAdmin(() => profiles.group(fresh))).visible).toBe(false); // auto-publish off: not shown
    await asAdmin(async () => settings.save((await settings.get()).draftRev, { autoPublishGroups: true }));
    expect((await asAdmin(() => profiles.group(fresh))).visible).toBe(true); // shown by auto-publish
    await asAdmin(() => profiles.saveGroup(fresh, { title: L('مجموعة جديدة للعامة') })); // a first save keeps it shown
    await asAdmin(() => profiles.saveGroup(visibleGroup, { showFee: true }));
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { photoConsent: true }));
    const home = await pageId('home');
    await asAdmin(async () => pages.publishPage(home, { draftRev: (await pages.get(home)).draftRev }));
    const p = (await publication())!.payload as CenterSitePayload;
    expect(p.version).toBe(2);
    // a group hidden on purpose stays hidden when auto-publish is switched on
    expect(p.catalog.courses.map((x) => x.slug).sort()).toEqual(['group-' + autoGroup, `group-${fresh}`, 'math-sec3'].sort());
    const math = p.catalog.courses.find((x) => x.slug === 'math-sec3')!;
    expect(math.fee).toEqual({ amount: 300, type: 'monthly' }); // the group's override
    const auto = p.catalog.courses.find((x) => x.slug === `group-${autoGroup}`)!;
    expect(auto.fee).toBeNull(); // fees hidden site-wide
    expect(auto.seats).toBe('available');
    expect(auto.title).toEqual({ ar: 'الرياضيات — الثالث الثانوي', en: 'Mathematics — Secondary 3' });
    expect(p.catalog.teachers[0]!.photoMediaId).not.toBeNull(); // the teacher agreed
    expect(p.media.map((m) => m.id)).toContain(p.catalog.teachers[0]!.photoMediaId);
    const profile = await asAdmin(() => profiles.teacher(c.teacherId));
    expect(profile.photoConsentBy).toBe(admin().id);
    expect(forbiddenPublicKeys(p)).toEqual([]);
  });

  it('drafts: If-Match is required and checked', async () => {
    const id = await pageId('about');
    const cur = await asAdmin(() => pages.get(id));
    expect(await asAdmin(() => failure(pages.saveDraft(id, null, { draft: cur.draft })))).toMatchObject({ status: 428, code: 'cms_if_match_required' });
    const ok = await asAdmin(() => pages.saveDraft(id, cur.draftRev, { draft: cur.draft }));
    expect(ok.draftRev).toBe(cur.draftRev + 1);
    expect(await asAdmin(() => failure(pages.saveDraft(id, cur.draftRev, { draft: cur.draft })))).toMatchObject({ status: 409, code: 'cms_stale_draft', details: { draftRev: ok.draftRev } });
    // a platform block is not a center block
    expect(await asAdmin(() => failure(pages.saveDraft(id, ok.draftRev, { draft: { sections: [{ id: 'abcdef12', type: 'pricing-table', data: {} }], seo: cur.draft.seo } }))))
      .toMatchObject({ status: 422, code: 'cms_unknown_block' });
  });

  it('the guardian consent is required to publish and stamped by the server', async () => {
    const id = await pageId('about');
    const photo = await mkMedia('تكريم');
    const ach = newCenterSection('achievements');
    const item = { title: { ar: 'الأول على الجمهورية', en: '' }, text: { ar: '', en: '' }, studentName: { ar: 'سارة محمد', en: '' }, year: '2026', photo: { mediaId: photo }, guardianConsent: false, consentStamp: null };
    (ach.data as { items: unknown[] }).items = [item];
    const about = await asAdmin(() => pages.get(id));
    const doc: CenterPageDoc = { ...about.draft, sections: [...about.draft.sections, ach] };
    const refused = await asAdmin(async () => {
      const saved = await pages.saveDraft(id, about.draftRev, { draft: doc });
      return failure(pages.publishPage(id, { draftRev: saved.draftRev }));
    });
    expect(refused).toMatchObject({ status: 422, code: 'site_consent_missing' });
    expect(refused.details!['issues']).toEqual([{ sectionId: ach.id, path: 'items.0.guardianConsent', lang: null, code: 'consent_missing' }]);

    // the toggle on with a stamp the client made up: the server writes its own
    const forged = { ...item, guardianConsent: true, consentStamp: { at: '2020-01-01T00:00:00.000Z', by: 999 } };
    const doc2: CenterPageDoc = { ...doc, sections: doc.sections.map((s) => (s.id === ach.id ? { ...s, data: { ...s.data, items: [forged] } } : s)) as CenterPageDoc['sections'] };
    const res = await asAdmin(async () => pages.saveDraft(id, (await pages.get(id)).draftRev, { draft: doc2 }));
    const stamp = (res.draft.sections.find((s) => s.id === ach.id)!.data as { items: { consentStamp: { at: string; by: number } }[] }).items[0]!.consentStamp;
    expect(stamp.by).toBe(admin().id);
    expect(Date.now() - Date.parse(stamp.at)).toBeLessThan(60_000);
    // a later save keeps the same stamp (who confirmed it first)
    const again = await asAdmin(async () => pages.saveDraft(id, res.draftRev, { draft: res.draft }));
    expect((again.draft.sections.find((s) => s.id === ach.id)!.data as { items: { consentStamp: unknown }[] }).items[0]!.consentStamp).toEqual(stamp);
    const published = await asAdmin(() => pages.publishPage(id, { draftRev: again.draftRev }));
    expect(published.versionNo).toBe(1);
  });

  it('the snapshot is capped at 512 KB: a publish past it is refused and rolled back', async () => {
    const big = (n: number): CenterPageDoc => ({
      sections: Array.from({ length: 6 }, (_, i) => {
        const s = newCenterSection('rich-text');
        (s.data as { body: { ar: string; en: string } }).body = { ar: `${'ن'.repeat(19_000)}${n}${i}`, en: '' };
        return s;
      }),
      seo: { title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false },
    });
    const ids: number[] = [];
    for (const n of [1, 2, 3]) ids.push(await asAdmin(async () => (await pages.create({ kind: 'custom', slug: `big-${n}`, title: { ar: `صفحة ${n}`, en: '' } })).id));
    await savePublish(ids[0]!, big(1));
    await savePublish(ids[1]!, big(2));
    const versionBefore = (await publication())!.version;
    const refused = await failure(savePublish(ids[2]!, big(3)));
    expect(refused).toMatchObject({ status: 422, code: 'site_payload_too_large' });
    expect((refused.details!['payloadBytes'] as number)).toBeGreaterThan(CENTER_SITE_LIMITS.payloadMaxBytes);
    expect((await publication())!.version).toBe(versionBefore); // nothing written
    const third = await asAdmin(() => pages.get(ids[2]!));
    expect(third.publishedVersionId).toBeNull(); // the page's version rolled back with it
    // archive the big ones (they were published: site:publish) — the snapshot shrinks again
    for (const id of ids.slice(0, 2)) await asAdmin(() => pages.archive(id, true));
    expect(((await publication())!.payload as CenterSitePayload).pages.some((x) => x.slug.startsWith('big-'))).toBe(false);
  });

  it('one-step rollback republishes the previous snapshot as a new version', async () => {
    const before = await publication();
    const home = await pageId('home');
    const cur = await asAdmin(() => pages.get(home));
    const hero = cur.draft.sections[0]!;
    const changed: CenterPageDoc = { ...cur.draft, sections: [{ ...hero, data: { ...hero.data, title: { ar: 'عنوان جديد للمركز', en: '' } } } as typeof hero, ...cur.draft.sections.slice(1)] };
    await savePublish(home, changed);
    const after = await publication();
    expect(after!.version).toBe(before!.version + 1);
    expect(JSON.stringify(after!.payload)).toContain('عنوان جديد للمركز');
    // the math group is hidden meanwhile: the rollback brings the old pages back, never the old catalog
    await asAdmin(() => profiles.saveGroup(visibleGroup, { visible: false }));
    const rb = await asAdmin(() => pages.publishSite(true));
    const rolled = await publication();
    expect(rb.siteVersion).toBe(after!.version + 1); // versions only grow
    expect(rolled!.version).toBe(after!.version + 1);
    expect(rolled!.prevVersion).toBe(after!.version);
    expect(JSON.stringify(rolled!.payload)).not.toContain('عنوان جديد للمركز');
    expect((rolled!.payload as CenterSitePayload).version).toBe(rolled!.version);
    expect((rolled!.payload as CenterSitePayload).catalog.courses.some((x) => x.slug === 'math-sec3')).toBe(false);
    expect((rolled!.payload as CenterSitePayload).pages.some((x) => x.slug.startsWith('big-'))).toBe(false); // archived since
    await asAdmin(() => profiles.saveGroup(visibleGroup, { visible: true }));
    const audit = await c.db.execute(sql`select count(*)::int as n from audit_log where model = 'site-publication'`);
    expect((audit.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(1);
  });

  it('a rollback sticks: the pages it put back are the live ones in the builder, and the next publish of another page keeps them', async () => {
    // «التراجع عن آخر نشر»: the wrong page goes, the drafts stay. The tenant's pages must say so too — else the builder
    // shows the wrong version as live and ANY later publish (another page, the settings) rebuilds the snapshot from the
    // pages' published versions and silently puts the wrong one back on the site.
    const home = await pageId('home');
    const withTitle = async (title: string): Promise<CenterPageDoc> => {
      const cur = await asAdmin(() => pages.get(home));
      const hero = cur.draft.sections[0]!;
      return { ...cur.draft, sections: [{ ...hero, data: { ...hero.data, title: { ar: title, en: '' } } } as typeof hero, ...cur.draft.sections.slice(1)] };
    };
    const good = await savePublish(home, await withTitle('النسخة الصحيحة'));
    await savePublish(home, await withTitle('نسخة خاطئة نُشرت بالخطأ'));
    await asAdmin(() => pages.publishSite(true));
    const live = () => publication().then((p) => JSON.stringify(p!.payload));
    expect(await live()).toContain('النسخة الصحيحة');
    expect(await live()).not.toContain('نسخة خاطئة');
    // the builder: the home page's live version is the one put back; the wrong one is its draft (unpublished changes)
    const item = (await asAdmin(() => pages.list())).find((p) => p.id === home)!;
    expect(item.publishedVersionNo).toBe(good.versionNo);
    expect(item.publishState).toBe('changed');
    // another page published afterwards: the rolled-back home page stays as it was put back
    const about = await pageId('about');
    await savePublish(about, (await asAdmin(() => pages.get(about))).draft);
    expect(await live()).toContain('النسخة الصحيحة');
    expect(await live()).not.toContain('نسخة خاطئة');
    await asAdmin(() => pages.publishSite());
    expect(await live()).not.toContain('نسخة خاطئة');
  });

  it('a rollback of a page\'s FIRST publish makes it a draft again (the next publish keeps it off the site); undoing the rollback brings it back', async () => {
    const id = await asAdmin(async () => (await pages.create({ kind: 'custom', slug: 'rollback-new', title: L('صفحة جديدة') })).id);
    const cur = await asAdmin(() => pages.get(id));
    await savePublish(id, { ...cur.draft, sections: [newCenterSection('rich-text')].map((s) => ({ ...s, data: { ...s.data, body: L('محتوى الصفحة الجديدة') } })) as CenterPageDoc['sections'] });
    const live = async () => ((await publication())!.payload as CenterSitePayload).pages.map((p) => p.slug);
    expect(await live()).toContain('rollback-new');
    await asAdmin(() => pages.publishSite(true));
    expect(await live()).not.toContain('rollback-new');
    const item = (await asAdmin(() => pages.list())).find((p) => p.id === id)!;
    expect([item.publishedVersionId, item.publishState, item.status]).toEqual([null, 'draft', 'draft']);
    expect((await asAdmin(() => pages.get(id))).draft.sections).toHaveLength(1); // the draft stays
    // the rollback undone (one step back again): the page is live once more, and says so
    await asAdmin(() => pages.publishSite(true));
    expect(await live()).toContain('rollback-new');
    const back = (await asAdmin(() => pages.list())).find((p) => p.id === id)!;
    expect([back.publishedVersionNo, back.publishState, back.status]).toEqual([1, 'published', 'published']);
    // and rolled back once more, the next publish keeps it off
    await asAdmin(() => pages.publishSite(true));
    await asAdmin(() => pages.publishSite());
    expect(await live()).not.toContain('rollback-new');
  });

  it('the theme must pass AA; the canonical domain must be a verified custom domain of the center', async () => {
    const s = await asAdmin(() => settings.get());
    const bad = await asAdmin(() => failure(settings.save(s.draftRev, { tokens: { ...s.tokens, primary: '#FFEE00' } })));
    expect(bad).toMatchObject({ status: 422, code: 'site_theme_contrast' });
    expect((bad.details!['issues'] as { pair: string }[]).map((i) => i.pair)).toContain('primary-surface');
    const good = await asAdmin(() => settings.save(s.draftRev, { themeKey: 'minimal' }));
    expect(good.tokens).toEqual({ primary: '#222222', accent: '#2563EB', radius: 'none', fontPair: 'rubik' });

    const slug = c.tenant.slug;
    expect(await asAdmin(() => failure(settings.save(good.draftRev, { canonicalDomain: `pending.${slug}.test` })))).toMatchObject({ status: 422, code: 'site_canonical_invalid' });
    expect(await asAdmin(() => failure(settings.save(good.draftRev, { canonicalDomain: `www.a5c-other.test` })))).toMatchObject({ status: 422, code: 'site_canonical_invalid' });
    const own = await asAdmin(() => settings.save(good.draftRev, { canonicalDomain: `${slug}.ecms.localhost` }));
    expect(own.canonicalDomain).toBeNull(); // the slug host is the default
    const custom = await asAdmin(() => settings.save(own.draftRev, { canonicalDomain: `WWW.${slug}.test` }));
    expect(custom.canonicalDomain).toBe(`www.${slug}.test`);
    expect((await asAdmin(() => status.status())).url).toContain(`www.${slug}.test`);
    await asAdmin(() => pages.publishSite());
    expect(((await publication())!.payload as CenterSitePayload).canonicalDomain).toBe(`www.${slug}.test`);
    // the primary subdomain stays the primary (never changed here)
    const primary = await env.platform.select().from(tenantDomains).where(and(eq(tenantDomains.tenantId, c.tenant.id), eq(tenantDomains.isPrimary, true)));
    expect(primary.map((d) => d.domain)).toEqual([`${slug}.ecms.localhost`]);
    // the domain is removed later: the snapshot falls back to the subdomain
    await env.platform.delete(tenantDomains).where(eq(tenantDomains.domain, `www.${slug}.test`));
    await asAdmin(() => pages.publishSite());
    expect(((await publication())!.payload as CenterSitePayload).canonicalDomain).toBeNull();
  });

  it('«تفعيل الموقع»: publishing needs the home page; turning it off takes the site down at once', async () => {
    const s = await asAdmin(() => settings.get());
    const on = await asAdmin(() => settings.save(s.draftRev, { enabled: true }));
    expect((await publication())!.published).toBe(false); // switching on is not publishing
    const out = await asAdmin(() => pages.publishSite());
    expect((await publication())!.published).toBe(true);
    expect(out.siteVersion).toBe((await publication())!.version);
    const st = await asAdmin(() => status.status());
    expect(st).toMatchObject({ enabled: true, published: true, availability: { available: true, reason: null } });
    const off = await asAdmin(() => settings.save(on.draftRev, { enabled: false }));
    expect((await publication())!.published).toBe(false);
    // a takedown that did not happen (e.g. the platform write failed) is retried by saving «off» again
    await env.platform.update(sitePublications).set({ published: true }).where(eq(sitePublications.tenantId, c.tenant.id));
    await asAdmin(() => settings.save(off.draftRev, { enabled: false }));
    expect((await publication())!.published).toBe(false);
  });

  it('the logo is published as a clean file of the site, never as stored bytes that fail the check', async () => {
    await c.db.execute(sql`insert into center_logo (id, data, mime, etag, width, height) values (1, ${png(32, 32)}, 'image/png', 'e1', 32, 32)
      on conflict (id) do update set data = excluded.data, mime = excluded.mime`);
    await asAdmin(() => pages.publishSite());
    const url = ((await publication())!.payload as CenterSitePayload).center.logoUrl!;
    expect(url).toMatch(new RegExp(`^/files/t${c.tenant.id}/[0-9a-f]{2}/[0-9a-f]{64}-logo\\.png$`));
    expect(existsSync(join(TEST_FILES_DIR, url.replace(/^\/files\//, '')))).toBe(true);
    await c.db.execute(sql`update center_logo set data = ${Buffer.from('not an image at all')} where id = 1`);
    await asAdmin(() => pages.publishSite());
    expect(((await publication())!.payload as CenterSitePayload).center.logoUrl).toBeNull();
  });

  it('every edit and publish is audited', async () => {
    const r = await c.db.execute(sql`select model, action, count(*)::int as n from audit_log where model like 'site-%' or model in ('teacher-profile', 'group-public') group by 1, 2 order by 1, 2`);
    const got = Object.fromEntries((r.rows as { model: string; action: string; n: number }[]).map((x) => [`${x.model}.${x.action}`, x.n]));
    expect(got['site-page.create']).toBeGreaterThanOrEqual(7);
    expect(got['site-page.update']).toBeGreaterThanOrEqual(1);
    expect(got['site-page.archive']).toBe(2);
    expect(got['site-settings.update']).toBeGreaterThanOrEqual(3);
    expect(got['site-publication.update']).toBeGreaterThanOrEqual(1);
    expect(got['teacher-profile.create']).toBe(1);
    expect(got['group-public.create']).toBe(3);
  });

  it('the preview renders a draft through the site-kit seam (null for a missing page)', async () => {
    const preview = new CenterPreviewService();
    const id = await pageId('contact');
    const out = await asUser(env, c, null, () => preview.render(id, null));
    expect(out!.status).toBe(200);
    const draft = await asAdmin(() => pages.get(id));
    for (const s of draft.draft.sections) expect(out!.html).toContain(`data-section-id="${s.id}"`);
    expect(out!.headers['X-Robots-Tag']).toBe('noindex');
    expect(await asUser(env, c, null, () => preview.render(999_999, null))).toBeNull();
  });
});
