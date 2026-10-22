/**
 * Phase 7 (P7-E): a FULL create with the real media — the seed on an empty throw-away platform DB with the media
 * directory of the showcase run (CMS_SEED_MEDIA_DIR, e.g. ~/ecms-wt/s-p7d/.tmp/showcase/out): every manifest item is
 * imported, and then every page, post and global the seed published passes the publish checks against the link context
 * the database itself gives (cms/links.ts loadLinkContext: the stored media with their variants), every `media:`
 * reference is resolved and every picture path a document names was written. Skipped unless CMS_SEED_MEDIA_DIR names a
 * directory and the local Postgres answers; seed-publishable.spec.ts checks the same documents against the manifest
 * without files.
 */
import { TEST_FILES_DIR, removeTestFilesDir } from '../cms/cms-test-env.js';
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { CmsGlobalKey, CmsPageKind, CmsPostKind, L, Lang, SitePageDoc, SiteSeo } from '@ecms/shared';
import { loadLinkContext } from '../../src/cms/links.js';
import { cmsPostPath } from '../../src/cms/paths.js';
import { globalIssues, pageIssues, postIssues, type LinkContext } from '../../src/cms/publish-check.js';
import { SEED_GLOBAL_KEYS, SEED_MEDIA, SEED_PAGES, SEED_POSTS, seedCms } from '../../src/cms/seed/index.js';
import { platformDb } from '../../src/db/platform-db.js';
import { cmsCategories, cmsGlobals, cmsMedia, cmsPages, cmsPageVersions, cmsPosts } from '../../src/db/platform.schema.js';

const MEDIA_DIR = process.env['CMS_SEED_MEDIA_DIR'] && existsSync(process.env['CMS_SEED_MEDIA_DIR']) ? process.env['CMS_SEED_MEDIA_DIR'] : null;
const up = MEDIA_DIR ? await createTestPlatformDb() : false;

/** Every `/files/p/…` path a JSON value names. */
const filePaths = (v: unknown): string[] => [...JSON.stringify(v).matchAll(/\/files\/(p\/[0-9a-f]{2}\/[0-9a-f]{64}-[a-z0-9]+\.[a-z0-9]+)/g)].map((m) => m[1]!);

describe.skipIf(!up)('the seed with its media: a full create publishes everything (integration, CMS_SEED_MEDIA_DIR)', () => {
  let ctx: LinkContext;

  afterAll(async () => {
    if (up) await dropTestPlatformDb();
    removeTestFilesDir();
  });

  it('seeds an empty CMS, importing every manifest item', async () => {
    const r = await seedCms({ mediaDir: MEDIA_DIR });
    // Phase 9b (item 7): the app's content is held on a fresh platform (no center in the setting `apps`)
    expect(r).toMatchObject({ seeded: true, pages: SEED_PAGES.length, posts: SEED_POSTS.filter((p) => !p.requires).length });
    const [n] = await platformDb().select({ n: sql<number>`count(*)::int` }).from(cmsMedia);
    expect(n!.n).toBe(SEED_MEDIA.length);
    ctx = await loadLinkContext(platformDb());
    expect(ctx.media.size).toBe(SEED_MEDIA.length);
  }, 300_000);

  it('every published page passes the publish checks, with its pictures', async () => {
    const db = platformDb();
    const versions = new Map((await db.select().from(cmsPageVersions)).map((v) => [v.id, v.doc as SitePageDoc]));
    const out: string[] = [];
    let pictures = 0;
    for (const p of await db.select().from(cmsPages)) {
      const doc = versions.get(p.publishedVersionId!)!;
      out.push(...pageIssues(doc, { title: p.title as L, langs: p.langs as Lang[], kind: p.kind as CmsPageKind }, ctx).map((i) => `${p.slug}: ${JSON.stringify(i)}`));
      pictures += JSON.stringify(doc).match(/"mediaId":\d+/g)?.length ?? 0;
    }
    expect(out).toEqual([]);
    expect(pictures).toBeGreaterThan(100);
  });

  it('every published post passes the publish checks; no `media:` reference is left unresolved', async () => {
    const db = platformDb();
    const cats = new Map((await db.select().from(cmsCategories)).map((c) => [c.id, c.slug]));
    const out: string[] = [];
    for (const p of await db.select().from(cmsPosts)) {
      const body = p.bodyPublished as L;
      const category = p.categoryId === null ? null : cats.get(p.categoryId) ?? null;
      out.push(...postIssues(
        { title: p.title as L, bodyMd: body, langs: p.langs as Lang[], seo: p.seo as SiteSeo, coverMediaId: p.coverMediaId, hasPath: cmsPostPath(p.kind as CmsPostKind, p.slug, category) !== null },
        ctx,
      ).map((i) => `${p.kind}/${p.slug}: ${JSON.stringify(i)}`));
      for (const lang of ['ar', 'en'] as const) expect(body[lang], `${p.slug} ${lang}`).not.toMatch(/\(media:/);
    }
    expect(out).toEqual([]);
  });

  it('every published global passes the publish checks', async () => {
    const out: string[] = [];
    for (const g of await platformDb().select().from(cmsGlobals)) {
      out.push(...globalIssues(g.key as CmsGlobalKey, g.published, ctx).map((i) => `${g.key}: ${JSON.stringify(i)}`));
    }
    expect(out).toEqual([]);
    expect((await platformDb().select().from(cmsGlobals)).map((g) => g.key).sort()).toEqual([...SEED_GLOBAL_KEYS].sort());
  });

  it('every picture path a page, a post or a share image names was written to the media store', async () => {
    const db = platformDb();
    const docs = [
      ...(await db.select({ d: cmsPageVersions.doc }).from(cmsPageVersions)).map((r) => r.d),
      ...(await db.select({ b: cmsPosts.bodyPublished }).from(cmsPosts)).map((r) => r.b),
    ];
    const rels = new Set(docs.flatMap(filePaths));
    expect(rels.size).toBeGreaterThan(50);
    const missing = [...rels].filter((rel) => !existsSync(join(TEST_FILES_DIR, rel)));
    expect(missing).toEqual([]);
  });
});
