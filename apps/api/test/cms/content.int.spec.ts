/**
 * CMS globals, posts and the engine hooks, integration on a throw-away platform database with a fake ecms-site:
 *  - globals: revision 0 before the first save, If-Match rules, schema refusals (unsafe links), publish validation,
 *    epoch + purge on publish;
 *  - posts (created through the engine): draft / publish / schedule, Markdown checks, a body-only edit of a live post
 *    does not purge, a new slug of a live post adds 301s, a help article needs its category (`/help/<cat>/<slug>`) and
 *    moves with it;
 *  - engine hooks: cms-redirect paths normalized and unsafe targets / loops / codes refused, cms-category and cms-post
 *    bilingual JSON and slugs re-checked, every change that reaches the live site bumps the epoch (purged after commit).
 */
import { removeTestFilesDir } from './cms-test-env.js';
import { HttpException } from '@nestjs/common';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { emptyPageDoc, newSection, type L } from '@ecms/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { indexNow } from '../../src/cms/indexnow.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { CmsPublishJob } from '../../src/cms/publish.job.js';
import { MediaService } from '../../src/core/media/media.service.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsCategories, cmsPosts, cmsRedirects, platformAudit } from '../../src/db/platform.schema.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, sleep, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const globals = new GlobalsService();
const posts = new PostsService();
const engine = new EngineService();
const pages = new PagesService(new MediaService());
const job = new CmsPublishJob(pages, posts);
let admin: AuthUser;
let site: FakeSite;

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const as = <T>(fn: () => Promise<T>) => asAdmin(db, admin, fn);
const L = (ar: string, en: string): L => ({ ar, en });

async function apiErr(p: Promise<unknown>): Promise<{ status: number; code: string; details: Record<string, unknown>; issues: { path: string; code: string }[] }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) {
      const b = e.getResponse() as { code: string; details: Record<string, unknown>; issues: { path: string; code: string }[] };
      return { status: e.getStatus(), code: b.code, details: b.details, issues: b.issues };
    }
    throw e;
  }
  throw new Error('expected an API error');
}

/** A rich-text section. */
function richText(ar: string, en: string) {
  const s = newSection('rich-text', 'rich01');
  (s.data as { body: L }).body = L(ar, en);
  return s;
}

/** Wait for the next purge after `n` purges were seen; returns its epoch. */
async function nextPurge(n: number): Promise<number> {
  await expect.poll(() => site.seen.length).toBeGreaterThan(n);
  return site.seen.at(-1)!.epoch;
}

beforeAll(async () => {
  if (!cms.up) return;
  admin = await mkAdmin(db);
  site = await fakeSite(cms.observer);
  registerCmsHooks();
});

afterAll(async () => {
  await site?.close();
  await cms.end();
  removeTestFilesDir();
});

describe('globals', () => {
  it('start at revision 0 with defaults; save with If-Match; refuse unsafe values', async (t) => {
    need(t);
    expect(await as(() => globals.get('footer'))).toMatchObject({ key: 'footer', draftRev: 0, published: null, draft: { columns: [], poweredBy: true } });
    expect(await apiErr(as(() => globals.save('footer', null, {})))).toMatchObject({ status: 428 });
    const footer = { columns: [{ title: L('المنصة', 'Platform'), links: [{ label: L('المدونة', 'Blog'), href: '/blog' }] }], legalLine: L('جميع الحقوق محفوظة', 'All rights reserved'), poweredBy: false };
    expect(await apiErr(as(() => globals.save('footer', 1, footer)))).toMatchObject({ status: 409, code: 'cms_stale_draft', details: { draftRev: 0 } });
    expect((await as(() => globals.save('footer', 0, footer))).draftRev).toBe(1);
    const bad = { ...footer, columns: [{ title: L('x', 'x'), links: [{ label: L('x', 'x'), href: 'javascript:alert(1)' }] }] };
    const e = await apiErr(as(() => globals.save('footer', 1, bad)));
    expect(e).toMatchObject({ status: 422, code: 'cms_invalid_section' });
    expect(e.details['issues']).toEqual([{ path: 'columns.0.links.0.href', code: 'link_unsafe' }]);
    expect(await apiErr(as(() => globals.save('social', 0, { facebook: 'http://facebook.com/x' })))).toMatchObject({ code: 'cms_invalid_section' });
  });

  it('publish: stale revision refused, incomplete texts refused, then live with an epoch bump and a purge', async (t) => {
    need(t);
    expect(await apiErr(as(() => globals.publish('footer', 0)))).toMatchObject({ code: 'cms_stale_draft' });
    const n = site.seen.length;
    const r = await as(() => globals.publish('footer', 1));
    expect(r.epoch).toBe(await nextPurge(n));
    const g = await as(() => globals.get('footer'));
    expect(g.published).toEqual(g.draft);
    // other modules read the live value (e.g. the signup API: signup_texts); never published = null
    expect(await as(() => globals.published('footer'))).toEqual(g.published);
    expect(await as(() => globals.published('signup_texts'))).toBeNull();
    expect(g).toMatchObject({ publishedBy: admin.id, draftRev: 1 });
    // the signup texts must be complete in both languages before they go live
    const e = await apiErr(as(() => globals.publish('signup_texts', 0)));
    expect(e).toMatchObject({ code: 'cms_publish_invalid' });
    expect((e.details['issues'] as unknown[]).length).toBe(12);
  });
});

describe('posts', () => {
  let postId = 0;

  it('are created through the engine, drafted, checked and published; a body edit of a live post does not purge', async (t) => {
    need(t);
    const created = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'welcome', title: { ar: '  مرحبًا  ', en: 'Welcome' } }));
    postId = Number(created['id']);
    const [row] = await db.select().from(cmsPosts).where(eq(cmsPosts.id, postId));
    expect(row).toMatchObject({ status: 'draft', title: L('مرحبًا', 'Welcome'), draftRev: 1 });
    const s = await as(() => posts.saveDraft(postId, 1, { bodyMd: L('نص [خبيث](javascript:alert(1))', 'Text'), excerpt: L('ملخص', 'Summary') }));
    const e = await apiErr(as(() => posts.publish(postId, { draftRev: s.draftRev })));
    expect(e).toMatchObject({ code: 'cms_publish_invalid', details: { issues: [{ sectionId: null, path: 'bodyMd', lang: 'ar', code: 'link_unsafe' }] } });
    const s2 = await as(() => posts.saveDraft(postId, s.draftRev, { bodyMd: L('نص [الأسعار](/signup)', 'Text') }));
    const n = site.seen.length;
    const pub = await as(() => posts.publish(postId, { draftRev: s2.draftRev }));
    expect(pub.epoch).toBe(await nextPurge(n));
    const live = await as(() => posts.get(postId));
    expect(live).toMatchObject({ status: 'published', bodyPublished: L('نص [الأسعار](/signup)', 'Text') });
    const firstPublished = live.publishedAt;

    const m = site.seen.length;
    const s3 = await as(() => posts.saveDraft(postId, live.draftRev, { bodyMd: L('مسودة جديدة', 'New draft') }));
    await sleep(250);
    expect(site.seen.length).toBe(m); // the live text did not change
    expect((await as(() => posts.get(postId))).bodyPublished).toEqual(L('نص [الأسعار](/signup)', 'Text'));
    // a republish keeps the first publish date
    await as(() => posts.publish(postId, { draftRev: s3.draftRev }));
    expect((await as(() => posts.get(postId))).publishedAt).toBe(firstPublished);
  });

  it('SEO-A: updated_at (the post\'s dateModified, the sitemap\'s lastmod) moves only with the live content', async (t) => {
    need(t);
    const created = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'lastmod', title: { ar: 'تاريخ التعديل', en: 'Last modified' } }));
    const id = Number(created['id']);
    const at = async () => (await db.select({ u: cmsPosts.updatedAt }).from(cmsPosts).where(eq(cmsPosts.id, id)))[0]!.u.getTime();
    const s = await as(() => posts.saveDraft(id, 1, { bodyMd: L('نص', 'Text'), excerpt: L('ملخص', 'Summary') }));
    // IndexNow: the publish queues the post's URLs after its commit (the queue itself is off in specs: indexnow.spec.ts)
    const submit = vi.spyOn(indexNow, 'submit');
    await as(() => posts.publish(id, { draftRev: s.draftRev }));
    expect(submit).toHaveBeenCalledWith(['http://ecms.localhost/blog/lastmod', 'http://ecms.localhost/en/blog/lastmod']);
    submit.mockRestore();
    const published = await at();
    await sleep(20);
    // a draft body save of the live post, and a save that changes nothing the site shows: unchanged
    let rev = (await as(() => posts.get(id))).draftRev;
    rev = (await as(() => posts.saveDraft(id, rev, { bodyMd: L('مسودة', 'Draft') }))).draftRev;
    rev = (await as(() => posts.saveDraft(id, rev, { excerpt: L('ملخص', 'Summary'), tags: [] }))).draftRev;
    expect(await at()).toBe(published);
    // a republish of the same body: unchanged; of a new body: moved
    rev = (await as(() => posts.saveDraft(id, rev, { bodyMd: L('نص', 'Text') }))).draftRev;
    await as(() => posts.publish(id, { draftRev: rev }));
    expect(await at()).toBe(published);
    rev = (await as(() => posts.get(id))).draftRev;
    rev = (await as(() => posts.saveDraft(id, rev, { bodyMd: L('نص جديد', 'New text') }))).draftRev;
    await sleep(20);
    await as(() => posts.publish(id, { draftRev: rev }));
    const republished = await at();
    expect(republished).toBeGreaterThan(published);
    // a live field the site shows (the excerpt): moved
    rev = (await as(() => posts.get(id))).draftRev;
    await sleep(20);
    await as(() => posts.saveDraft(id, rev, { excerpt: L('ملخص آخر', 'Another summary') }));
    expect(await at()).toBeGreaterThan(republished);
  });

  it('a new slug of a live post adds 301s (draft save and engine edit) and purges', async (t) => {
    need(t);
    const cur = await as(() => posts.get(postId));
    const n = site.seen.length;
    const saved = await as(() => posts.saveDraft(postId, cur.draftRev, { slug: 'hello' }));
    await nextPurge(n);
    await as(() => engine.update('cms-post', postId, { slug: 'hello-again' }));
    // an engine edit is «someone else changed it» for an editor holding the post open
    expect(await apiErr(as(() => posts.saveDraft(postId, saved.draftRev, { bodyMd: L('نص', 'Text') })))).toMatchObject({ status: 409, code: 'cms_stale_draft' });
    const r = (await db.select().from(cmsRedirects)).map((x) => [x.fromPath, x.toPath, x.auto]);
    expect(r).toEqual(expect.arrayContaining([
      ['/blog/welcome', '/blog/hello-again', true], ['/blog/hello', '/blog/hello-again', true], ['/en/blog/welcome', '/en/blog/hello-again', true],
    ]));
    // both reached the live site without «نشر»: both are in the audit trail
    await expect.poll(async () => (await db.select({ details: platformAudit.details }).from(platformAudit).where(eq(platformAudit.action, 'cms.post.update_live')))
      .filter((a) => (a.details as { postId?: number }).postId === postId).length).toBe(2);
    // slug clash within the section
    const other = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'other', title: L('أخرى', 'Other') }));
    const otherRev = (await as(() => posts.get(Number(other['id'])))).draftRev;
    expect(await apiErr(as(() => posts.saveDraft(Number(other['id']), otherRev, { slug: 'hello-again' })))).toMatchObject({ code: 'cms_slug_taken' });
  });

  it('a scheduled post goes live with the job', async (t) => {
    need(t);
    const p = await as(() => engine.create('cms-post', { kind: 'help', slug: 'start', title: L('البداية', 'Getting started') }));
    const id = Number(p['id']);
    const s0 = await as(() => posts.saveDraft(id, 1, { bodyMd: L('الخطوة الأولى', 'Step one') }));
    // a help article lives at /help/<category>/<slug>: no category, no address
    expect(await apiErr(as(() => posts.publish(id, { draftRev: s0.draftRev })))).toMatchObject({
      code: 'cms_publish_invalid', details: { issues: [{ sectionId: null, path: 'categoryId', lang: null, code: 'required' }] },
    });
    const cat = await as(() => engine.create('cms-category', { kind: 'help', slug: 'getting-started', name: L('البداية', 'Getting started') }));
    const s = await as(() => posts.saveDraft(id, s0.draftRev, { categoryId: Number(cat['id']) }));
    const at = new Date(Date.now() + 3_600_000);
    await as(() => posts.publish(id, { draftRev: s.draftRev, publishAt: at.toISOString() }));
    expect(await as(() => posts.get(id))).toMatchObject({ status: 'scheduled', publishAt: at.toISOString(), bodyPublished: null });
    const run = await job.tick(new Date(at.getTime() + 1000), db);
    expect(run.published).toEqual([{ kind: 'post', id }]);
    expect(await as(() => posts.get(id))).toMatchObject({ status: 'published', publishAt: null, bodyPublished: L('الخطوة الأولى', 'Step one') });
  });

  it('a help article moves with its category: 301s for the category page and its live articles; a live article keeps a category', async (t) => {
    need(t);
    const [cat] = await db.select().from(cmsCategories).where(eq(cmsCategories.slug, 'getting-started'));
    const [post] = await db.select().from(cmsPosts).where(eq(cmsPosts.slug, 'start'));
    // links to the category page and to the article resolve
    const page = await as(() => pages.create({ slug: 'p/links', kind: 'standard', title: L('روابط', 'Links') }));
    const linkDoc = { ...emptyPageDoc(), sections: [richText('[القسم](/help/getting-started) و[المقال](/en/help/getting-started/start)', 'en')] };
    const saved = await as(() => pages.saveDraft(page.id, page.draftRev, { draft: linkDoc }));
    await as(() => pages.publish(page.id, { draftRev: saved.draftRev }));

    const n = site.seen.length;
    await as(() => engine.update('cms-category', cat!.id, { slug: 'first-steps' }));
    await nextPurge(n);
    const r = (await db.select().from(cmsRedirects)).map((x) => [x.fromPath, x.toPath]);
    expect(r).toEqual(expect.arrayContaining([
      ['/help/getting-started', '/help/first-steps'], ['/en/help/getting-started', '/en/help/first-steps'],
      ['/help/getting-started/start', '/help/first-steps/start'], ['/en/help/getting-started/start', '/en/help/first-steps/start'],
    ]));
    // a live article cannot lose its category (no address), and a category with posts keeps its section
    expect(await apiErr(as(() => posts.saveDraft(post!.id, post!.draftRev, { categoryId: null })))).toMatchObject({ status: 422, code: 'validation' });
    expect(await apiErr(as(() => engine.update('cms-category', cat!.id, { kind: 'blog' })))).toMatchObject({ status: 422 });
  });
});

describe('engine hooks', () => {
  it('cms-redirect: stores the normalized source, refuses unsafe targets, loops and other codes, and purges', async (t) => {
    need(t);
    const n = site.seen.length;
    const r = await as(() => engine.create('cms-redirect', { fromPath: ' /Old-Page/?utm=x ', toPath: '/pricing', code: 301 }));
    expect(r).toMatchObject({ fromPath: '/Old-Page', toPath: '/pricing', code: 301, auto: false });
    await nextPurge(n);
    for (const [body, path, code] of [
      [{ fromPath: '/a', toPath: 'javascript:alert(1)' }, 'toPath', 'target_unsafe'],
      [{ fromPath: '/b', toPath: '//evil.example/x' }, 'toPath', 'target_unsafe'],
      [{ fromPath: '/c', toPath: 'http://evil.example' }, 'toPath', 'target_unsafe'],
      [{ fromPath: 'https://evil.example/x', toPath: '/pricing' }, 'fromPath', 'path_invalid'],
      [{ fromPath: '//evil', toPath: '/pricing' }, 'fromPath', 'path_invalid'],
      [{ fromPath: '/loop/', toPath: '/loop' }, 'toPath', 'redirect_loop'],
    ] as const) {
      const e = await apiErr(as(() => engine.create('cms-redirect', { ...body, code: 301 })));
      expect(e.status, JSON.stringify(body)).toBe(422);
      expect(e.issues).toEqual([expect.objectContaining({ path, code })]);
    }
    expect((await apiErr(as(() => engine.create('cms-redirect', { fromPath: '/d', toPath: '/pricing', code: 303 })))).status).toBe(422);
    // an update is checked against the stored values (a loop through the other field), a delete purges
    const id = Number(r['id']);
    expect((await apiErr(as(() => engine.update('cms-redirect', id, { toPath: '/Old-Page' })))).issues).toEqual([expect.objectContaining({ code: 'redirect_loop' })]);
    const m = site.seen.length;
    await as(() => engine.remove('cms-redirect', id));
    await nextPurge(m);
    // a redirect that leads back to its own source through others would bounce visitors forever
    await as(() => engine.create('cms-redirect', { fromPath: '/x1', toPath: '/x2', code: 301 }));
    await as(() => engine.create('cms-redirect', { fromPath: '/x2', toPath: '/x3/', code: 302 }));
    expect((await apiErr(as(() => engine.create('cms-redirect', { fromPath: '/x3', toPath: '/x1', code: 301 })))).issues)
      .toEqual([expect.objectContaining({ path: 'toPath', code: 'redirect_cycle' })]);
    // …but a chain that ends somewhere is fine
    await as(() => engine.create('cms-redirect', { fromPath: '/x3', toPath: '/pricing', code: 301 }));
  });

  it('cms-redirect: Arabic paths are stored as browsers request them and as a Location header can carry them; loops through our own https URL are refused; every change is audited', async (t) => {
    need(t);
    const r = await as(() => engine.create('cms-redirect', { fromPath: '/مقالات/قديم/', toPath: '/blog?ق=1#أ', code: 301 }));
    expect(r).toMatchObject({ fromPath: '/%D9%85%D9%82%D8%A7%D9%84%D8%A7%D8%AA/%D9%82%D8%AF%D9%8A%D9%85', toPath: '/blog?%D9%82=1#%D8%A3' });
    // the same source typed percent-encoded is the same row (unique from_path)
    const dup = await apiErr(as(() => engine.create('cms-redirect', { fromPath: '/%D9%85%D9%82%D8%A7%D9%84%D8%A7%D8%AA/%D9%82%D8%AF%D9%8A%D9%85', toPath: '/x', code: 301 })));
    expect(dup).toMatchObject({ status: 422, issues: [expect.objectContaining({ path: 'fromPath' })] });
    const ext = await as(() => engine.create('cms-redirect', { fromPath: '/fb', toPath: 'https://Facebook.com/مركز.النور?ref=موقع', code: 302 }));
    expect(ext['toPath']).toBe('https://facebook.com/%D9%85%D8%B1%D9%83%D8%B2.%D8%A7%D9%84%D9%86%D9%88%D8%B1?ref=%D9%85%D9%88%D9%82%D8%B9');
    // dot segments resolve as a browser resolves them
    expect((await as(() => engine.create('cms-redirect', { fromPath: '/a/../dots/./x', toPath: '/pricing', code: 301 })))['fromPath']).toBe('/dots/x');
    // our own host's https URL is a same-site path for the loop checks
    const host = process.env.PLATFORM_HOST!;
    expect((await apiErr(as(() => engine.create('cms-redirect', { fromPath: '/self', toPath: `https://${host}/self/`, code: 301 })))).issues)
      .toEqual([expect.objectContaining({ code: 'redirect_loop' })]);
    await as(() => engine.create('cms-redirect', { fromPath: '/y1', toPath: `https://www.${host}/y2`, code: 301 }));
    expect((await apiErr(as(() => engine.create('cms-redirect', { fromPath: '/y2', toPath: '/y1', code: 301 })))).issues)
      .toEqual([expect.objectContaining({ code: 'redirect_cycle' })]);

    const id = Number(ext['id']);
    await as(() => engine.update('cms-redirect', id, { code: 301 }));
    await as(() => engine.remove('cms-redirect', id));
    await expect.poll(async () => (await db.select({ action: platformAudit.action, details: platformAudit.details }).from(platformAudit)
      .where(like(platformAudit.action, 'cms.redirect.%'))).filter((a) => JSON.stringify(a.details).includes('/fb')).map((a) => a.action).sort())
      .toEqual(['cms.redirect.create', 'cms.redirect.delete', 'cms.redirect.update']);
    // a refused write is never audited
    expect((await db.select().from(platformAudit).where(like(platformAudit.action, 'cms.redirect.%'))).some((a) => JSON.stringify(a.details).includes('/self'))).toBe(false);
  });

  it('cms-category / cms-post: bilingual JSON, slugs and the category section are re-checked', async (t) => {
    need(t);
    const e1 = await apiErr(as(() => engine.create('cms-category', { kind: 'help', slug: 'Bad Slug', name: L('البداية', 'Start') })));
    expect(e1.issues).toEqual([expect.objectContaining({ path: 'slug', code: 'slug_invalid' })]);
    const e2 = await apiErr(as(() => engine.create('cms-category', { kind: 'help', slug: 'start', name: { ar: 'x', en: 'y', html: '<b>' } })));
    expect(e2.status).toBe(422);
    const n = site.seen.length;
    const cat = await as(() => engine.create('cms-category', { kind: 'help', slug: 'start', name: L('البداية', 'Start'), icon: 'rocket' }));
    await nextPurge(n);
    const e3 = await apiErr(as(() => engine.create('cms-post', { kind: 'blog', slug: 'x', title: L('س', 'x'), categoryId: cat['id'] })));
    expect(e3.issues).toEqual([expect.objectContaining({ path: 'categoryId', code: 'invalid_reference' })]);
    const e4 = await apiErr(as(() => engine.create('cms-post', { kind: 'blog', slug: '../etc', title: L('س', 'x') })));
    expect(e4.issues).toEqual([expect.objectContaining({ path: 'slug', code: 'slug_invalid' })]);
    const e5 = await apiErr(as(() => engine.create('cms-post', { kind: 'blog', slug: 'tagged', title: L('س', 'x'), tags: ['أخبار', '<script>'] })));
    expect(e5.issues).toEqual([expect.objectContaining({ path: 'tags', code: 'tag_invalid' })]);
    const ok = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'tagged', title: L('س', 'x'), tags: [' أخبار المنصة '] }));
    expect((await db.select().from(cmsPosts).where(eq(cmsPosts.id, Number(ok['id']))))[0]!.tags).toEqual(['أخبار المنصة']);
  });
});
