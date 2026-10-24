/**
 * Phase 11 (W2, docs/PHASE11-PLAN.md «W2: help»): the help center's new category `learning` «التعلّم». Help 21, 23, 24
 * and 25 (and the new 33) lived under `portal` on the live site; the seed now puts them under `learning`. cli/cms-sync.ts
 * writes a post through PostsService.writeDraft, which moves a live post with cms/links.ts movePost →
 * redirectMovedPath — so the sync that ships the move ships its 301s too. On a throw-away platform database:
 *  - the CMS as production has it (synced from the seed as it was: no `learning` category, the articles under `portal`,
 *    their links at `/help/portal/…`), then
 *  - cms-sync --apply to the real seed: the category is created, each article is updated with «category portal →
 *    learning», and `cms_redirects` holds an automatic 301 from `/help/portal/<slug>` and `/en/help/portal/<slug>` to
 *    `/help/learning/<slug>` and `/en/help/learning/<slug>`;
 *  - ecms-site (src/site/server.ts over the same database, PgSiteSource) answers the old paths with that 301 and the new
 *    ones with the article; a rerun of the sync writes nothing.
 * Every gate open (protected video is offered in production since 2026-10-23, so article 23 is live there and moves too).
 * Skipped when the local Postgres is not reachable.
 */
import './cms-test-env.js';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultSyncSeed, runCmsSync, type CmsSyncOptions, type CmsSyncOutcome, type CmsSyncSeed, type SyncItem } from '../../src/cli/cms-sync.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { ALL_GATES, type SeedPage, type SeedPost } from '../../src/cms/seed/index.js';
import { cmsCategories, cmsPosts, cmsRedirects } from '../../src/db/platform.schema.js';
import { deriveSiteKey } from '../../src/site-kit/api.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { PgSiteSource } from '../../src/site/db.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore } from '../../src/site/store.js';
import { removeTestFilesDir } from './cms-test-env.js';
import { fakeSite, openCmsDb, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;

/** the articles of the `learning` category, which the live site had under `portal` */
const MOVED = ['learning', 'protected-video', 'quiz-questions-and-grading', 'lesson-content-tools'] as const;

/** The real seed without the media manifest and the pages' media builders (no media directory here, as cms-sync.int.spec.ts). */
const realSeed = (): CmsSyncSeed => {
  const base = defaultSyncSeed();
  return { ...base, media: [], pages: base.pages.map(({ media: _builder, ...rest }): SeedPage => rest) };
};

/**
 * The seed as production last had it: no `learning` category, its articles under `portal`, and every link to
 * `/help/learning/…` (an article's, a page's, a global's) at `/help/portal/…`.
 */
const oldSeed = (): CmsSyncSeed => {
  const base = realSeed();
  const back = <T>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll('/help/learning/', '/help/portal/')) as T;
  return {
    ...base,
    categories: base.categories.filter((c) => !(c.kind === 'help' && c.slug === 'learning')),
    posts: base.posts.map((p): SeedPost => back(p.kind === 'help' && p.category === 'learning' ? { ...p, category: 'portal', ogKey: 'og.help.portal' } : p)),
    pages: back(base.pages),
    globals: (ids, media) => back(base.globals(ids, media)),
  };
};

const HOST = 'ecms.tadreb.live';
const ASSETS: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html>'), dir: null };

describe.skipIf(!cms.up)('cms-sync: the help articles moved to «التعلّم» answer 301 at their old paths (integration)', () => {
  let site: FakeSite;
  const lines: string[] = [];
  const store = new SiteStore(new PgSiteSource(cms.pool));
  const server = createSiteServer({
    store, html: new HtmlCache(8 * 1024 * 1024), payloads: new PayloadCache(), assets: ASSETS, siteKey: deriveSiteKey('AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA='),
    platformHost: HOST, tenantBaseDomain: HOST, production: true, devWebPort: 4300, devStatic: null,
    limits: { signin: new WindowLimiter(50, 60_000), search: new WindowLimiter(50, 60_000) }, log: () => undefined,
  });
  let port = 0;

  beforeAll(async () => {
    site = await fakeSite(cms.observer);
    registerCmsHooks();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await site?.close();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  const sync = (seed: CmsSyncSeed, opts: Partial<CmsSyncOptions> = {}): Promise<CmsSyncOutcome> => {
    lines.length = 0;
    return runCmsSync({ db, out: (l) => lines.push(l), seed, allowMissingMedia: true, gates: ALL_GATES, ...opts });
  };
  const item = (r: CmsSyncOutcome, type: SyncItem['type'], key: string): SyncItem => {
    const i = r.items.find((x) => x.type === type && x.key === key);
    if (!i) throw new Error(`no ${type} ${key} in the plan`);
    return i;
  };
  const categoryOf = async (slug: string) => {
    const [p] = await db.select({ category: cmsCategories.slug, status: cmsPosts.status }).from(cmsPosts)
      .leftJoin(cmsCategories, eq(cmsCategories.id, cmsPosts.categoryId)).where(and(eq(cmsPosts.kind, 'help'), eq(cmsPosts.slug, slug)));
    return p;
  };
  const get = (path: string): Promise<{ status: number; location: string | undefined }> => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path: encodeURI(path), method: 'GET', headers: { Host: HOST } }, (res) => {
      res.resume();
      res.on('end', () => done({ status: res.statusCode ?? 0, location: res.headers.location }));
    });
    req.on('error', fail);
    req.end();
  });

  it('production before the move: the articles live under «بوابة الطلاب وأولياء الأمور» (`/help/portal/<slug>`), no redirect', async () => {
    const r = await sync(oldSeed(), { apply: true });
    expect(r.code, lines.join('\n')).toBe(0);
    for (const slug of MOVED) expect(await categoryOf(slug), slug).toEqual({ category: 'portal', status: 'published' });
    expect(await db.select().from(cmsCategories).where(and(eq(cmsCategories.kind, 'help'), eq(cmsCategories.slug, 'learning')))).toEqual([]);
    expect(await db.select().from(cmsRedirects).where(like(cmsRedirects.fromPath, '%/help/portal/%'))).toEqual([]);
    await store.reload();
    for (const slug of MOVED) {
      expect((await get(`/help/portal/${slug}`)).status, slug).toBe(200);
      expect((await get(`/help/learning/${slug}`)).status, slug).toBe(404);
    }
  });

  it('the dry run to the real seed plans the new category and «category portal → learning» for each article', async () => {
    const r = await sync(realSeed());
    expect(r.code, lines.join('\n')).toBe(0);
    expect(item(r, 'category', 'help/learning').action).toBe('create');
    for (const slug of MOVED) {
      const i = item(r, 'post', `help/${slug}`);
      expect(i.action, slug).toBe('update');
      expect(i.changes, slug).toContain('category portal → learning');
    }
  });

  it('--apply moves them: automatic 301s from both languages\' old paths to the new ones', async () => {
    const r = await sync(realSeed(), { apply: true });
    expect(r.code, lines.join('\n')).toBe(0);
    for (const slug of MOVED) expect(await categoryOf(slug), slug).toEqual({ category: 'learning', status: 'published' });
    const rows = await db.select({ from: cmsRedirects.fromPath, to: cmsRedirects.toPath, code: cmsRedirects.code, auto: cmsRedirects.auto })
      .from(cmsRedirects).where(like(cmsRedirects.fromPath, '%/help/portal/%'));
    for (const slug of MOVED) {
      expect(rows, slug).toContainEqual({ from: `/help/portal/${slug}`, to: `/help/learning/${slug}`, code: 301, auto: true });
      expect(rows, slug).toContainEqual({ from: `/en/help/portal/${slug}`, to: `/en/help/learning/${slug}`, code: 301, auto: true });
    }
    // only the moved articles left the portal category: its own article stays where it is
    expect(rows.every((x) => !x.from.endsWith('/help/portal/portal'))).toBe(true);
    expect(await categoryOf('portal')).toEqual({ category: 'portal', status: 'published' });
  });

  it('ecms-site answers the old paths with the 301 and the new paths with the article (Arabic and English)', async () => {
    await store.reload();
    for (const slug of MOVED) {
      expect(await get(`/help/portal/${slug}`), slug).toEqual({ status: 301, location: `/help/learning/${slug}` });
      expect(await get(`/en/help/portal/${slug}`), slug).toEqual({ status: 301, location: `/en/help/learning/${slug}` });
      expect((await get(`/help/learning/${slug}`)).status, slug).toBe(200);
      expect((await get(`/en/help/learning/${slug}`)).status, slug).toBe(200);
    }
    expect((await get('/help/learning')).status).toBe(200);
    expect((await get('/help/portal/portal')).status).toBe(200);
  });

  it('a rerun of the real seed writes nothing (the move happened once)', async () => {
    const r = await sync(realSeed(), { apply: true });
    expect(r.code).toBe(0);
    expect(r.items.filter((i) => i.action !== 'unchanged' && i.action !== 'removed-from-seed').map((i) => `${i.action} ${i.type}:${i.key}`)).toEqual([]);
    expect(lines).toContain('nothing to apply: the CMS already matches the seed (nothing was written)');
  });
});
