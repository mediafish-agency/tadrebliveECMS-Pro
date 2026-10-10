/**
 * A5 website pages, profiles and settings — the rules around the publish path (integration, throw-away `a5` databases):
 *  - custom pages: at most 20 (409 site_custom_pages_limit), unique slugs (409 cms_slug_taken), CENTER_SLUG_RE;
 *    one live page per fixed kind; a fixed page cannot be deleted (409 site_page_fixed); archiving a PUBLISHED custom
 *    page needs site:publish;
 *  - versions + restore (the version becomes the draft; published only by «نشر»);
 *  - re-saving what is stored changes nothing (jsonb's own key order is not a change): the settings keep their
 *    revision, a live page stays «منشورة»;
 *  - the publish check: broken internal links, an image of another center, unsafe links refused at save; English
 *    required only when the site offers it;
 *  - teacher / group slugs are unique.
 */
import '../cms/cms-test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { newCenterSection, type CenterPageDoc, type CenterSection } from '@ecms/shared';
import { openSiteTestEnv, asUser, failure, mkGroup, type Center } from './fixtures.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterProfilesService } from '../../src/cms/center/profiles.service.js';
import { CenterSettingsService } from '../../src/cms/center/settings.service.js';
import { generateStarterSite, generateStarterSiteFor } from '../../src/cms/center/starter.js';
import { runWithContext } from '../../src/core/tenancy/tenant-context.js';
import { centerCtx } from './fixtures.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const settings = new CenterSettingsService();
const profiles = new CenterProfilesService();
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const L = (ar: string, en = '') => ({ ar, en });
const seo = () => ({ title: L(''), description: L(''), ogImageMediaId: null, noindex: false });

function richText(ar: string, en = ''): CenterSection {
  const s = newCenterSection('rich-text');
  (s.data as { body: { ar: string; en: string } }).body = { ar, en };
  return s;
}

async function saveAndPublish(id: number, doc: CenterPageDoc, extra: Record<string, unknown> = {}) {
  return asAdmin(async () => {
    const saved = await pages.saveDraft(id, (await pages.get(id)).draftRev, { draft: doc, ...extra });
    return pages.publishPage(id, { draftRev: saved.draftRev });
  });
}

afterAll(async () => {
  await env.end();
});

describe.skipIf(!env.up)('A5 website pages and their rules', () => {
  it('custom pages: limit, unique slugs; fixed pages: one each, never deleted', async () => {
    expect(await asAdmin(() => failure(pages.create({ kind: 'custom', slug: 'Bad Slug', title: L('س') })))).toMatchObject({ status: 422, code: 'cms_slug_invalid' });
    for (let i = 1; i <= 20; i++) await asAdmin(() => pages.create({ kind: 'custom', slug: `page-${i}`, title: L(`صفحة ${i}`) }));
    expect(await asAdmin(() => failure(pages.create({ kind: 'custom', slug: 'page-21', title: L('صفحة') })))).toMatchObject({ status: 409, code: 'site_custom_pages_limit' });
    const list = await asAdmin(() => pages.list());
    await asAdmin(() => pages.archive(list.find((p) => p.slug === 'page-20')!.id, false));
    expect(await asAdmin(() => failure(pages.create({ kind: 'custom', slug: 'page-1', title: L('مكررة') })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    const reused = await asAdmin(() => pages.create({ kind: 'custom', slug: 'page-20', title: L('بعد الأرشفة') })); // an archived page frees its slug
    expect(reused.slug).toBe('page-20');
    const home = await asAdmin(() => pages.create({ kind: 'home', title: L('') }));
    expect(home.title).toEqual({ ar: 'الرئيسية', en: 'Home' });
    expect(await asAdmin(() => failure(pages.create({ kind: 'home', title: L('أخرى') })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await asAdmin(() => failure(pages.archive(home.id, true)))).toMatchObject({ status: 409, code: 'site_page_fixed' });

    // a published custom page leaves the live site when archived: site:publish
    const p1 = list.find((p) => p.slug === 'page-1')!.id;
    await saveAndPublish(p1, { sections: [richText('محتوى')], seo: seo() });
    expect(await asAdmin(() => failure(pages.archive(p1, false)))).toMatchObject({ status: 403 });
    // a slug change of a live page waits in the draft until published, and must stay unique
    const cur = await asAdmin(() => pages.get(p1));
    expect(await asAdmin(() => failure(pages.saveDraft(p1, cur.draftRev, { draft: cur.draft, slug: 'page-2' })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    const renamed = await asAdmin(() => pages.saveDraft(p1, cur.draftRev, { draft: cur.draft, slug: 'summer-camp' }));
    expect((await asAdmin(() => pages.get(p1))).slug).toBe('summer-camp');
    expect((await c.db.execute(sql`select slug from site_pages where id = ${p1}`)).rows[0]).toEqual({ slug: 'page-1' }); // the live address
    await asAdmin(() => pages.publishPage(p1, { draftRev: renamed.draftRev }));
    expect((await c.db.execute(sql`select slug from site_pages where id = ${p1}`)).rows[0]).toEqual({ slug: 'summer-camp' });
    // room for the next tests: the unpublished ones go
    for (const p of await asAdmin(() => pages.list())) if (p.kind === 'custom' && p.publishState === 'draft') await asAdmin(() => pages.archive(p.id, false));
  });

  it('versions and restore: the old version becomes the draft, published only by «نشر»', async () => {
    const page = await asAdmin(() => pages.create({ kind: 'custom', slug: 'versions', title: L('النسخ') }));
    await saveAndPublish(page.id, { sections: [richText('النسخة الأولى')], seo: seo() });
    await saveAndPublish(page.id, { sections: [richText('النسخة الثانية')], seo: seo() }, { title: L('النسخ المعدلة') });
    const versions = await asAdmin(() => pages.versions(page.id));
    expect(versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(versions[0]!.publishedByName).toBeTruthy();
    const restored = await asAdmin(() => pages.restore(page.id, 1, null));
    expect(JSON.stringify(restored.draft)).toContain('النسخة الأولى');
    expect(restored.title.ar).toBe('النسخ'); // the version's title waits in the draft
    expect(restored.publishState).toBe('changed');
    expect(await asAdmin(() => failure(pages.restore(page.id, 9, null)))).toMatchObject({ status: 404 });
    expect(await asAdmin(() => failure(pages.restore(page.id, 1, restored.draftRev - 1)))).toMatchObject({ status: 409, code: 'cms_stale_draft' });
  });

  it('re-saving what is stored changes nothing (jsonb key order is not a change)', async () => {
    const s = await asAdmin(() => settings.get());
    const same = await asAdmin(() => settings.save(s.draftRev, { header: s.header, contact: s.contact, tokens: s.tokens, footer: s.footer }));
    expect(same.draftRev).toBe(s.draftRev);
    const audits = (await c.db.execute(sql`select count(*)::int as n from audit_log where model = 'site-settings'`)).rows[0] as { n: number };
    expect(audits.n).toBe(0);
    const page = await asAdmin(() => pages.create({ kind: 'custom', slug: 'stable', title: L('ثابتة') }));
    await saveAndPublish(page.id, { sections: [richText('ثابت')], seo: seo() });
    const live = await asAdmin(() => pages.get(page.id));
    expect(live.publishState).toBe('published');
    // the editor sends back the same title / menu / languages in its own key order
    await asAdmin(() => pages.saveDraft(page.id, live.draftRev, { draft: live.draft, nav: { order: live.nav.order, footer: live.nav.footer, header: live.nav.header }, title: { en: live.title.en, ar: live.title.ar }, langs: live.langs }));
    expect((await asAdmin(() => pages.list())).find((p) => p.id === page.id)!.publishState).toBe('published');
  });

  it('the publish check: broken and unsafe links, another center’s image, English only when offered', async () => {
    const page = await asAdmin(() => pages.create({ kind: 'custom', slug: 'checks', title: L('فحص') }));
    const cta = newCenterSection('cta-band');
    Object.assign(cta.data, { title: L('سجّل الآن'), primary: { label: L('اذهب'), href: '/nowhere' } });
    const md = richText(`![صورة](/files/t999/aa/${'a'.repeat(64)}-640.webp) [دخول المركز](/admin/login) [المجموعات](/courses)`);
    const refused = await asAdmin(async () => {
      const saved = await pages.saveDraft(page.id, page.draftRev, { draft: { sections: [cta, md], seo: seo() } });
      return failure(pages.publishPage(page.id, { draftRev: saved.draftRev }));
    });
    expect(refused).toMatchObject({ status: 422, code: 'site_publish_invalid' });
    const issues = (refused.details!['issues'] as { sectionId: string; path: string; code: string }[]).map((i) => `${i.sectionId}:${i.path}:${i.code}`).sort();
    expect(issues).toEqual([`${cta.id}:primary:link_broken`, `${md.id}:body:link_broken`].sort()); // the image of another center; /courses (no such page)
    const mdIssues = (refused.details!['issues'] as { sectionId: string }[]).filter((i) => i.sectionId === md.id);
    expect(mdIssues).toHaveLength(1); // one issue per field and language (deduplicated)
    // an unsafe link never even saves
    const bad = newCenterSection('cta-band');
    Object.assign(bad.data, { title: L('س'), primary: { label: L('اذهب'), href: 'javascript:alert(1)' } });
    const cur = await asAdmin(() => pages.get(page.id));
    expect(await asAdmin(() => failure(pages.saveDraft(page.id, cur.draftRev, { draft: { sections: [bad], seo: seo() } })))).toMatchObject({ status: 422, code: 'cms_invalid_section' });

    // English offered by the page but not by the site: not required
    const ok = await saveAndPublish(page.id, { sections: [richText('عربي فقط')], seo: seo() }, { langs: ['ar', 'en'] });
    expect(ok.versionNo).toBe(1);
    const s = await asAdmin(() => settings.get());
    await asAdmin(() => settings.save(s.draftRev, { langs: ['ar', 'en'] }));
    const english = await asAdmin(() => failure(saveAndPublish(page.id, { sections: [richText('عربي فقط')], seo: seo() })));
    expect(english).toMatchObject({ status: 422, code: 'site_publish_invalid' });
    expect((english.details!['issues'] as { path: string; lang: string }[]).map((i) => `${i.path}:${i.lang}`).sort()).toEqual(['body:en', 'title:en']);
  });

  it('teacher and course slugs are unique', async () => {
    const g1 = await mkGroup(c);
    const g2 = await mkGroup(c);
    await asAdmin(() => profiles.saveGroup(g1, { slug: 'math-a' }));
    expect(await asAdmin(() => failure(profiles.saveGroup(g2, { slug: 'math-a' })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    const t2 = ((await c.db.execute(sql`insert into teachers (name_ar) values ('منى علي') returning id`)).rows[0] as { id: number }).id;
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { slug: 'mona' }));
    expect(await asAdmin(() => failure(profiles.saveTeacher(t2, { slug: 'mona' })))).toMatchObject({ status: 409, code: 'cms_slug_taken' });
    expect(await asAdmin(() => failure(profiles.saveTeacher(t2, { visible: true, displayName: L('') })))).toMatchObject({ status: 422 });
    const list = await asAdmin(() => profiles.teachers());
    expect(list.find((t) => t.teacherId === t2)).toMatchObject({ visible: false, slug: `teacher-${t2}`, displayName: { ar: 'أ. منى علي' } }); // the teacher's default title «أستاذ»
    // never a phone, a share or a note in what the builder lists for the public profile
    expect(JSON.stringify(list)).not.toContain('01099998888');
  });

  it('«تفعيل الموقع» and the catalog’s visibility are a publisher’s decisions: an editor without site:publish cannot change them', async () => {
    const editor = { ...c.users.admin.actor, roles: ['custom'], perms: new Set(['site:edit']) };
    const s = await asAdmin(() => settings.get());
    const refused = await runWithContext(centerCtx(env, c, editor), () => failure(settings.save(s.draftRev, { enabled: true })));
    expect(refused).toMatchObject({ status: 403 });
    // the catalog's visibility settings go live with the next refresh: a publisher's too
    expect(await runWithContext(centerCtx(env, c, editor), () => failure(settings.save(s.draftRev, { showSeats: false })))).toMatchObject({ status: 403 });
    const fine = await runWithContext(centerCtx(env, c, editor), () => settings.save(s.draftRev, { footer: { text: L('جميع الحقوق محفوظة'), links: [] } }));
    expect(fine.footer.text.ar).toBe('جميع الحقوق محفوظة');
  });

  it('generateStarterSite (the signup hook) works outside a request and is idempotent', async () => {
    const first = await generateStarterSite({ tenant: c.tenant, db: c.db, platformDb: env.platform }, { themeKey: 'academic' });
    expect(first.created.length + first.kept.length).toBe(7);
    const second = await generateStarterSite({ tenant: c.tenant, db: c.db, platformDb: env.platform });
    expect(second.created).toEqual([]);
    expect(second.kept.sort()).toEqual([...first.created, ...first.kept].sort());
    const drafts = (await c.db.execute(sql`select count(*)::int as n from site_pages where kind <> 'custom' and status <> 'archived' and published_version_id is null`)).rows[0] as { n: number };
    expect(drafts.n).toBeGreaterThanOrEqual(6); // drafts only (the home page of this spec was created empty earlier)
    // by id (the provisioning callback's one line): the same, through its own short connection
    const byId = await generateStarterSiteFor(c.tenant.id);
    expect(byId?.created).toEqual([]);
    expect(await generateStarterSiteFor(999_999)).toBeNull();
  });
});
