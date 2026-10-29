/**
 * 2026-10-29 (branch books-content): the help center's new category `books` «الكتب والمذكرات». Help 35
 * `books-and-handouts` is live under `reception` (/help/reception/books-and-handouts since 96413b86); the seed now puts it
 * under `books`, with the new 36–38. cli/cms-sync.ts writes a post through PostsService.writeDraft, which moves a live
 * post with cms/links.ts movePost → redirectMovedPath — so the sync that ships the move ships its 301s too. On a
 * throw-away platform database:
 *  - the CMS as production has it: no `books` category, article 35 under `reception` (its old text), no 36–38, no
 *    `/features/books` or `/p/books`, no link to `/help/books/…`; then
 *  - cms-sync --apply to the real seed: the category is created, article 35 is updated with «category reception →
 *    books», 36–38 are created under `books`, and `cms_redirects` holds an automatic 301 from
 *    `/help/reception/books-and-handouts` and `/en/help/reception/books-and-handouts` to `/help/books/books-and-handouts`
 *    and `/en/help/books/books-and-handouts` — and none for the new articles;
 *  - ecms-site (src/site/server.ts over the same database, PgSiteSource) answers the old paths with that 301 and the new
 *    ones with the articles; a rerun of the sync writes nothing.
 * Every gate open, as production. Skipped when the local Postgres is not reachable.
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

/** the article production has under `reception`; 36–38 are new */
const MOVED = 'books-and-handouts';
const NEW = ['books-receiving-and-counts', 'books-at-the-reception', 'books-orders-and-returns'] as const;
/** production's article 35 (main 90c30eb8): its category and title; the body only has to differ */
const OLD_35 = { category: 'reception', title: { ar: 'الكتب والمذكرات: الأصناف والمخزون والبيع في الاستقبال', en: 'Books and handouts: items, stock and selling at the reception' } };

/** The real seed without the media manifest and the pages' media builders (no media directory here, as cms-sync.int.spec.ts). */
const realSeed = (): CmsSyncSeed => {
  const base = defaultSyncSeed();
  return { ...base, media: [], pages: base.pages.map(({ media: _builder, ...rest }): SeedPage => rest) };
};

/**
 * The seed as production has it: no `books` category, article 35 under `reception` with its old title and a body without
 * the new links, no 36–38, no `/features/books` or `/p/books`, and no link to them in the other pages or the globals.
 */
const oldSeed = (): CmsSyncSeed => {
  const base = realSeed();
  const keep = <T>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll('/help/books/books-and-handouts', '/help/reception/books-and-handouts')) as T;
  /** a page's document or a global without the items (a card, a tile, a row, a menu link) linking what production lacks */
  const dropNewLinks = <T>(v: T): T => {
    const walk = (x: unknown): unknown => {
      if (Array.isArray(x)) {
        return x.filter((it) => !(it && typeof it === 'object' && JSON.stringify(it).match(/"href":"\/features\/books"|"href":"\/help\/books\/books-(receiving|at-the|orders)/))).map(walk);
      }
      if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
      return x;
    };
    return walk(v) as T;
  };
  const posts = base.posts
    .filter((p) => !(p.kind === 'help' && (NEW as readonly string[]).includes(p.slug)))
    .map((p): SeedPost => (p.kind === 'help' && p.slug === MOVED
      ? { ...p, category: OLD_35.category, title: OLD_35.title, ogKey: 'og.help.reception', body: { ar: 'نص المقال كما هو اليوم.', en: 'The article as it is today.' } }
      : keep(p)));
  return {
    ...base,
    categories: base.categories.filter((c) => !(c.kind === 'help' && c.slug === 'books')),
    posts,
    pages: keep(base.pages.filter((p) => p.slug !== 'features/books' && p.slug !== 'p/books')).map((p): SeedPage => ({ ...p, doc: dropNewLinks(p.doc) })),
    globals: (ids, media) => dropNewLinks(keep(base.globals(ids, media))),
  };
};

const HOST = 'ecms.tadreb.live';
const ASSETS: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html>'), dir: null };

describe.skipIf(!cms.up)('cms-sync: help 35 moved to «الكتب والمذكرات» answers 301 at its old path (integration)', () => {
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

  it('production before the move: article 35 lives under «الاستقبال والتحصيل» (`/help/reception/books-and-handouts`), no redirect', async () => {
    const r = await sync(oldSeed(), { apply: true });
    expect(r.code, lines.join('\n')).toBe(0);
    expect(await categoryOf(MOVED)).toEqual({ category: 'reception', status: 'published' });
    for (const slug of NEW) expect(await categoryOf(slug), slug).toBeUndefined();
    expect(await db.select().from(cmsCategories).where(and(eq(cmsCategories.kind, 'help'), eq(cmsCategories.slug, 'books')))).toEqual([]);
    expect(await db.select().from(cmsRedirects).where(like(cmsRedirects.fromPath, '%/help/reception/%'))).toEqual([]);
    await store.reload();
    expect((await get(`/help/reception/${MOVED}`)).status).toBe(200);
    expect((await get(`/help/books/${MOVED}`)).status).toBe(404);
  });

  it('the dry run to the real seed plans the new category, «category reception → books» for 35 and 36–38 created', async () => {
    const r = await sync(realSeed());
    expect(r.code, lines.join('\n')).toBe(0);
    expect(item(r, 'category', 'help/books').action).toBe('create');
    const moved = item(r, 'post', `help/${MOVED}`);
    expect(moved.action).toBe('update');
    expect(moved.changes).toContain('category reception → books');
    for (const slug of NEW) expect(item(r, 'post', `help/${slug}`).action, slug).toBe('create');
    for (const slug of ['features/books', 'p/books']) expect(item(r, 'page', slug).action, slug).toBe('create');
  });

  it('--apply moves it: automatic 301s from both languages\' old paths to the new ones, none for the new articles', async () => {
    const r = await sync(realSeed(), { apply: true });
    expect(r.code, lines.join('\n')).toBe(0);
    expect(await categoryOf(MOVED)).toEqual({ category: 'books', status: 'published' });
    for (const slug of NEW) expect(await categoryOf(slug), slug).toEqual({ category: 'books', status: 'published' });
    const rows = await db.select({ from: cmsRedirects.fromPath, to: cmsRedirects.toPath, code: cmsRedirects.code, auto: cmsRedirects.auto })
      .from(cmsRedirects).where(like(cmsRedirects.fromPath, '%/help/reception/%'));
    expect(rows).toContainEqual({ from: `/help/reception/${MOVED}`, to: `/help/books/${MOVED}`, code: 301, auto: true });
    expect(rows).toContainEqual({ from: `/en/help/reception/${MOVED}`, to: `/en/help/books/${MOVED}`, code: 301, auto: true });
    expect(rows.map((x) => x.from).sort()).toEqual([`/en/help/reception/${MOVED}`, `/help/reception/${MOVED}`]);
    // the reception's own articles stay where they are
    expect(await categoryOf('reception-tabs')).toEqual({ category: 'reception', status: 'published' });
  });

  it('ecms-site answers the old paths with the 301 and the new paths with the articles (Arabic and English)', async () => {
    await store.reload();
    expect(await get(`/help/reception/${MOVED}`)).toEqual({ status: 301, location: `/help/books/${MOVED}` });
    expect(await get(`/en/help/reception/${MOVED}`)).toEqual({ status: 301, location: `/en/help/books/${MOVED}` });
    for (const slug of [MOVED, ...NEW]) {
      expect((await get(`/help/books/${slug}`)).status, slug).toBe(200);
      expect((await get(`/en/help/books/${slug}`)).status, slug).toBe(200);
    }
    expect((await get('/help/books')).status).toBe(200);
    expect((await get('/help/reception/reception-tabs')).status).toBe(200);
  });

  it('a rerun of the real seed writes nothing (the move happened once)', async () => {
    const r = await sync(realSeed(), { apply: true });
    expect(r.code).toBe(0);
    expect(r.items.filter((i) => i.action !== 'unchanged' && i.action !== 'removed-from-seed').map((i) => `${i.action} ${i.type}:${i.key}`)).toEqual([]);
    expect(lines).toContain('nothing to apply: the CMS already matches the seed (nothing was written)');
  });
});
