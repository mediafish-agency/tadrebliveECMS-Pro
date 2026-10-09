/**
 * CMS globals, posts and the engine hooks, integration on a throw-away platform database with a fake ecms-site:
 *  - globals: revision 0 before the first save, If-Match rules, schema refusals (unsafe links), publish validation,
 *    epoch + purge on publish;
 *  - posts (created through the engine): draft / publish / schedule, Markdown checks, a body-only edit of a live post
 *    does not purge, a new slug of a live post adds 301s;
 *  - engine hooks: cms-redirect paths normalized and unsafe targets / loops / codes refused, cms-category and cms-post
 *    bilingual JSON and slugs re-checked, every change that reaches the live site bumps the epoch (purged after commit).
 */
import { removeTestFilesDir } from './cms-test-env.js';
import { HttpException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { L } from '@ecms/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { CmsPublishJob } from '../../src/cms/publish.job.js';
import { MediaService } from '../../src/core/media/media.service.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsPosts, cmsRedirects } from '../../src/db/platform.schema.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, sleep, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const globals = new GlobalsService();
const posts = new PostsService();
const engine = new EngineService();
const job = new CmsPublishJob(new PagesService(new MediaService()), posts);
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

  it('a new slug of a live post adds 301s (draft save and engine edit) and purges', async (t) => {
    need(t);
    const cur = await as(() => posts.get(postId));
    const n = site.seen.length;
    await as(() => posts.saveDraft(postId, cur.draftRev, { slug: 'hello' }));
    await nextPurge(n);
    await as(() => engine.update('cms-post', postId, { slug: 'hello-again' }));
    const r = (await db.select().from(cmsRedirects)).map((x) => [x.fromPath, x.toPath, x.auto]);
    expect(r).toEqual(expect.arrayContaining([
      ['/blog/welcome', '/blog/hello-again', true], ['/blog/hello', '/blog/hello-again', true], ['/en/blog/welcome', '/en/blog/hello-again', true],
    ]));
    // slug clash within the section
    const other = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'other', title: L('أخرى', 'Other') }));
    const otherRev = (await as(() => posts.get(Number(other['id'])))).draftRev;
    expect(await apiErr(as(() => posts.saveDraft(Number(other['id']), otherRev, { slug: 'hello-again' })))).toMatchObject({ code: 'cms_slug_taken' });
  });

  it('a scheduled post goes live with the job', async (t) => {
    need(t);
    const p = await as(() => engine.create('cms-post', { kind: 'help', slug: 'start', title: L('البداية', 'Getting started') }));
    const id = Number(p['id']);
    const s = await as(() => posts.saveDraft(id, 1, { bodyMd: L('الخطوة الأولى', 'Step one') }));
    const at = new Date(Date.now() + 3_600_000);
    await as(() => posts.publish(id, { draftRev: s.draftRev, publishAt: at.toISOString() }));
    expect(await as(() => posts.get(id))).toMatchObject({ status: 'scheduled', publishAt: at.toISOString(), bodyPublished: null });
    const run = await job.tick(new Date(at.getTime() + 1000), db);
    expect(run.published).toEqual([{ kind: 'post', id }]);
    expect(await as(() => posts.get(id))).toMatchObject({ status: 'published', publishAt: null, bodyPublished: L('الخطوة الأولى', 'Step one') });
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
  });
});
