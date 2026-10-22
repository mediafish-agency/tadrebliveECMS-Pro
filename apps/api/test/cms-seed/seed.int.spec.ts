/**
 * The CMS seed on a throw-away platform database (docs/SAAS-DESIGN.md §2.1 «Seed content»): migrate → seed writes every
 * page as published (version 1 = the draft), the globals, categories and posts, fills the `standard` plan's texts and
 * moves the platform site epoch; a second migrate (and two migrate processes at once) never seeds twice; content an
 * editor already wrote is never touched. Skipped when the local Postgres is not reachable.
 * Phase 9b (item 7): the app's content is held as cms-sync holds it — on a fresh platform (the setting `apps` lists no
 * center) help/kiosk-tablet is not written and the privacy page is its held form; once `apps` lists a center a first
 * seed writes both in full.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform/platform-test-db.js';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { parsePageDoc, SITE_SCOPE_PLATFORM } from '@ecms/shared';
import {
  NOTHING_OFFERED, NO_MEDIA_CONTEXT, PLAN_TAGLINE_0002, pageUnder, SEED_CATEGORIES, SEED_GLOBAL_KEYS, SEED_MEDIA, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS, SEED_VERSION_NOTE,
  describeSeed, manifestByKey, migratePlatformAndSeed, seedCms, seedMarkdown, seedMediaOf, seedPageDoc, type SeedMediaContext, type SeedPage,
} from '../../src/cms/seed/index.js';
import { seedPostSeo } from '../../src/cms/seed/posts.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { env } from '../../src/config/env.js';
import { platformDb } from '../../src/db/platform-db.js';
import { cmsCategories, cmsGlobals, cmsMedia, cmsPages, cmsPageVersions, cmsPosts, saasPlans, siteState } from '../../src/db/platform.schema.js';

const up = await createTestPlatformDb();

/** Phase 9b (item 7): what a fresh platform writes (the app's content held) */
const SHOWN_POSTS = SEED_POSTS.filter((p) => !p.requires);
const HELD = ['page:legal/privacy «١١. تطبيقات ECMS Pro»', 'post:help/kiosk-tablet'];
const privacyBody = (doc: unknown): { ar: string; en: string } =>
  ((doc as { sections: { type: string; data: { body: { ar: string; en: string } } }[] }).sections.find((x) => x.type === 'rich-text')!.data.body);

/** A page the block catalog refuses (a section id it does not accept): stands for seed content a later catalog outgrew. */
const BROKEN: SeedPage = { ...SEED_PAGES[0]!, media: undefined, doc: { ...SEED_PAGES[0]!.doc, sections: [{ ...SEED_PAGES[0]!.doc.sections[0]!, id: 'x' }] } };

describe.skipIf(!up)('CMS seed (integration, throw-away platform DB)', () => {
  afterAll(async () => {
    if (up) await dropTestPlatformDb();
  });

  const counts = async () => {
    const db = platformDb();
    const n = async (t: typeof cmsPages | typeof cmsPageVersions | typeof cmsGlobals | typeof cmsCategories | typeof cmsPosts) =>
      Number((await db.select({ n: sql<number>`count(*)` }).from(t))[0]!.n);
    return { pages: await n(cmsPages), versions: await n(cmsPageVersions), globals: await n(cmsGlobals), categories: await n(cmsCategories), posts: await n(cmsPosts) };
  };
  /** Phase 7: the media context the seed used — the manifest's media when the run had CMS_SEED_MEDIA_DIR, else none. */
  const seededMedia = async (): Promise<SeedMediaContext> => {
    const rows = await platformDb().select({ id: cmsMedia.id, sha: cmsMedia.sha256 }).from(cmsMedia);
    const bySha = new Map(rows.map((r) => [r.sha, r.id]));
    const ids = new Map(SEED_MEDIA.flatMap((i) => (bySha.has(i.sha256) ? [[i.key, bySha.get(i.sha256)!] as [string, number]] : [])));
    return ids.size ? { media: seedMediaOf(ids), items: manifestByKey(SEED_MEDIA), available: (k) => ids.has(k) } : NO_MEDIA_CONTEXT;
  };
  const epoch = async () => (await platformDb().select({ epoch: siteState.epoch }).from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM)))[0]?.epoch;

  it('runs on the database the test points at, which 0002 left empty', async () => {
    expect(TEST_PLATFORM_DB).toMatch(/^ecms_platform_t_/);
    expect(env().PLATFORM_DB).toBe(TEST_PLATFORM_DB);
    expect(await counts()).toEqual({ pages: 0, versions: 0, globals: 0, categories: 0, posts: 0 });
    expect(await epoch()).toBe(0);
  });

  it('migrate → seed, once, even when two migrate processes race', async () => {
    const now = new Date();
    const [a, b] = await Promise.all([migratePlatformAndSeed(), migratePlatformAndSeed()]);
    expect([a.seed.seeded, b.seed.seeded].sort()).toEqual([false, true]);
    const r = a.seed.seeded ? a.seed : b.seed;
    expect(r).toEqual({ seeded: true, pages: SEED_PAGES.length, globals: 8, categories: SEED_CATEGORIES.length, posts: SHOWN_POSTS.length, plan: true, epoch: 1, held: HELD });
    expect(SHOWN_POSTS.length).toBe(SEED_POSTS.length - 1);
    expect(describeSeed(r)).toBe(`cms seeded: ${SEED_PAGES.length} pages, 8 globals, ${SEED_CATEGORIES.length} categories, ${SHOWN_POSTS.length} posts, plan texts (site epoch 1)`
      + `; held (app not offered): ${HELD.join(', ')}`);
    expect(await counts()).toEqual({ pages: SEED_PAGES.length, versions: SEED_PAGES.length, globals: 8, categories: SEED_CATEGORIES.length, posts: SHOWN_POSTS.length });
    expect(await epoch()).toBe(1);
    const [state] = await platformDb().select().from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM));
    expect(state!.publishedAt!.getTime()).toBeGreaterThanOrEqual(now.getTime() - 1000);
  });

  it('every page is published: version 1 holds the draft (and the title), and it parses', async () => {
    const db = platformDb();
    const pages = await db.select().from(cmsPages);
    const versions = new Map((await db.select().from(cmsPageVersions)).map((v) => [v.id, v]));
    expect(pages.map((p) => p.slug).sort()).toEqual(SEED_PAGES.map((p) => p.slug).sort());
    const mctx = await seededMedia();
    for (const p of pages) {
      const seed = SEED_PAGES.find((s) => s.slug === p.slug)!;
      // Phase 9b (item 7): the held form where there is one (no app offered)
      const doc = seedPageDoc(pageUnder(seed, NOTHING_OFFERED), mctx);
      expect(p, p.slug).toMatchObject({ kind: seed.kind, title: seed.title, nav: seed.nav, langs: ['ar', 'en'], status: 'published', draftRev: 1, legalVersion: seed.legalVersion, publishAt: null });
      expect(p.draft, p.slug).toEqual(doc);
      const v = versions.get(p.publishedVersionId!);
      expect(v, p.slug).toBeTruthy();
      expect(v, p.slug).toMatchObject({ pageId: p.id, versionNo: 1, note: SEED_VERSION_NOTE, publishedBy: null });
      expect(v!.doc, p.slug).toEqual({ ...doc, title: seed.title });
      expect(parsePageDoc(v!.doc).success, p.slug).toBe(true);
    }
    // the privacy policy without its apps section, the last one renumbered
    const body = privacyBody(pages.find((p) => p.slug === 'legal/privacy')!.draft);
    expect(body.ar).not.toContain('تطبيقات ECMS Pro');
    expect(body.ar).toContain('### ١١. التعديلات والتواصل');
    expect(body.en).not.toContain('The ECMS Pro apps');
    expect(body.en).toContain('### 11. Changes and contact');
  });

  it('globals are published as drafted; menu links carry the page ids', async () => {
    const db = platformDb();
    const rows = await db.select().from(cmsGlobals);
    expect(rows.map((g) => g.key).sort()).toEqual([...SEED_GLOBAL_KEYS].sort());
    for (const g of rows) {
      expect(g.published, g.key).toEqual(g.draft);
      expect(g.publishedAt, g.key).toBeTruthy();
    }
    const ids = new Map((await db.select({ id: cmsPages.id, slug: cmsPages.slug }).from(cmsPages)).map((p) => [p.slug, p.id]));
    const nav = rows.find((g) => g.key === 'nav')!.published as { items: { href: string; pageId: number | null }[] };
    expect(nav.items.find((x) => x.href === '/pricing')!.pageId).toBe(ids.get('pricing'));
    expect(nav.items.find((x) => x.href === '/blog')!.pageId).toBeNull();
  });

  it('posts are published in their categories, searchable by their published text', async () => {
    const db = platformDb();
    const cats = new Map((await db.select().from(cmsCategories)).map((c) => [c.id, c]));
    const posts = await db.select().from(cmsPosts);
    expect(posts).toHaveLength(SHOWN_POSTS.length);
    expect(posts.some((p) => p.slug === 'kiosk-tablet')).toBe(false);
    // Phase 7: the bodies' figures and the share images as the seed resolved them — with the manifest's media when the run
    // had a media directory (CMS_SEED_MEDIA_DIR), else every `media:` line dropped and no share image
    const mctx = await seededMedia();
    const body = (b: { ar: string; en: string }) => ({ ar: seedMarkdown(b.ar, mctx), en: seedMarkdown(b.en, mctx) });
    for (const p of posts) {
      const seed = SEED_POSTS.find((s) => s.kind === p.kind && s.slug === p.slug)!;
      expect(p, p.slug).toMatchObject({
        status: 'published', title: seed.title, excerpt: seed.excerpt, bodyMd: body(seed.body), bodyPublished: body(seed.body), seo: seedPostSeo(seed, mctx.media),
        featured: seed.featured, tags: seed.tags,
      });
      expect(cats.get(p.categoryId!)?.slug, p.slug).toBe(seed.category);
      expect(p.publishedAt, p.slug).toBeTruthy();
      expect(p.searchText, p.slug).toBeTruthy();
    }
    // newest first: the launch post, then the guides
    const blog = posts.filter((p) => p.kind === 'blog').sort((x, y) => y.publishedAt!.getTime() - x.publishedAt!.getTime()).map((p) => p.slug);
    expect(blog).toEqual(SEED_POSTS.filter((p) => p.kind === 'blog').map((p) => p.slug));
    // the help search (ecms_norm over the published text) finds an article by an Arabic word of its body
    const hits = await db.execute(sql`select slug from cms_posts where kind = 'help' and search_text like '%' || ecms_norm('الطابعة الحرارية') || '%'`);
    expect(hits.rows.map((r) => (r as { slug: string }).slug)).toContain('set-up-reception-screen');
  });

  it('fills the standard plan’s texts that 0002 left empty, and never a price', async () => {
    const db = platformDb();
    const [plan] = await db.select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
    expect(plan!.features).toEqual(SEED_PLAN_FEATURES);
    expect(plan!.tagline).toEqual(SEED_PLAN_TAGLINE);
    const prices = await db.execute(sql`select count(*)::int as n from plan_prices`);
    expect((prices.rows[0] as { n: number }).n).toBe(0);
  });

  it('a second migrate does not seed again, duplicate anything or move the epoch', async () => {
    const before = await counts();
    const again = await migratePlatformAndSeed();
    expect(again.seed).toEqual({ seeded: false, pages: 0, globals: 0, categories: 0, posts: 0, plan: false, epoch: null, held: [] });
    expect(describeSeed(again.seed)).toBe('cms seed skipped: cms_pages already has content');
    expect(await counts()).toEqual(before);
    expect(await epoch()).toBe(1);
  });

  it('once there is content, a later migrate never even validates the seed (a catalog change cannot fail a deploy)', async () => {
    const before = await counts();
    expect(await seedCms({ pages: [BROKEN] })).toMatchObject({ seeded: false });
    expect(await counts()).toEqual(before);
  });

  it('never touches what editors wrote: no seed while cms_pages has a row, and a curated plan is kept', async () => {
    const db = platformDb();
    // the team's own plan texts and a deleted page set: the seed still does nothing (cms_pages is not empty)
    await db.update(saasPlans).set({ features: [], tagline: PLAN_TAGLINE_0002 }).where(eq(saasPlans.code, 'standard'));
    await db.delete(cmsPages).where(eq(cmsPages.slug, 'about'));
    expect((await seedCms()).seeded).toBe(false);
    expect(await db.select().from(cmsPages).where(eq(cmsPages.slug, 'about'))).toEqual([]);
    const [plan] = await db.select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
    expect(plan!.features).toEqual([]);
  });

  it('on an empty cms_pages beside existing globals, categories and posts, seeds the pages and keeps the rest', async () => {
    const db = platformDb();
    await db.delete(cmsPages);
    // an invalid document stops the seed before anything is written; the next migrate tries again
    await expect(seedCms({ pages: [BROKEN] })).rejects.toThrow(/page 'home' is not a valid document: sections\.0\.id/);
    expect((await counts()).pages).toBe(0);
    expect(await epoch()).toBe(1);
    await db.update(cmsGlobals).set({ draft: { edited: true }, published: { edited: true } }).where(eq(cmsGlobals.key, 'contact'));
    await db.update(saasPlans).set({ features: [{ icon: 'star', text: { ar: 'ميزة', en: 'Feature' } }], tagline: { ar: 'شعار', en: 'Tagline' } }).where(eq(saasPlans.code, 'standard'));
    const r = await seedCms();
    expect(r).toMatchObject({ seeded: true, pages: SEED_PAGES.length, globals: 0, categories: 0, posts: 0, plan: false, epoch: 2 });
    const [contact] = await db.select().from(cmsGlobals).where(eq(cmsGlobals.key, 'contact'));
    expect(contact!.published).toEqual({ edited: true });
    const [plan] = await db.select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
    expect(plan!.tagline).toEqual({ ar: 'شعار', en: 'Tagline' });
  });

  it('Phase 9b (item 7): once the platform setting `apps` lists a center, a first seed writes the app content in full', async () => {
    const db = platformDb();
    await putSetting('apps', { mobile: { allCenters: false, tenantIds: [7] }, push: false, directory: false }, db);
    await db.delete(cmsPages);
    await db.delete(cmsPosts);
    const r = await seedCms();
    expect(r).toMatchObject({ seeded: true, pages: SEED_PAGES.length, posts: SEED_POSTS.length, held: [] });
    expect(describeSeed(r)).not.toMatch(/held/);
    const [privacy] = await db.select().from(cmsPages).where(eq(cmsPages.slug, 'legal/privacy'));
    const body = privacyBody(privacy!.draft);
    expect(body.ar).toContain('### ١١. تطبيقات ECMS Pro');
    expect(body.ar).toContain('### ١٢. التعديلات والتواصل');
    expect(body.en).toContain('### 11. The ECMS Pro apps');
    expect(await db.select({ slug: cmsPosts.slug }).from(cmsPosts).where(eq(cmsPosts.slug, 'kiosk-tablet'))).toEqual([{ slug: 'kiosk-tablet' }]);
  });
});
