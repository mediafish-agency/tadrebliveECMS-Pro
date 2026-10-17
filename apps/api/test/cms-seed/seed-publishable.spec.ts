/**
 * The seed passes the CMS publish checks (apps/api/src/cms/publish-check.ts, the rules «نشر» and the publish job
 * apply, and that cli/cms-sync's dry run applies before it creates or updates anything): every page, post and global
 * of the seed, against the link context a FULL create on an empty CMS produces — the seed's own live pages, published
 * posts, active help categories and blog tags, and no media. So a first sync (or a fresh install's seed) can publish
 * every item: every required text in both languages, every internal link resolving, SEO within its limits.
 */
import { describe, expect, it } from 'vitest';
import type { CmsPageKind, CmsPostKind, Lang } from '@ecms/shared';
import { blogTagPaths, cmsPagePath, cmsPostPath, helpCategoryPath } from '../../src/cms/paths.js';
import { globalIssues, pageIssues, postIssues, type LinkContext } from '../../src/cms/publish-check.js';
import { SEED_CATEGORIES, SEED_GLOBAL_KEYS, SEED_PAGES, SEED_POSTS, seedGlobals } from '../../src/cms/seed/index.js';

/** loadLinkContext() (cms/links.ts) as it reads an empty CMS once the whole seed is written. */
function fullCreateContext(): LinkContext {
  const paths = new Set<string>();
  for (const p of SEED_PAGES) {
    const path = cmsPagePath(p.kind as CmsPageKind, p.slug);
    if (path) paths.add(path);
  }
  for (const p of SEED_POSTS) {
    const path = cmsPostPath(p.kind as CmsPostKind, p.slug, p.kind === 'help' ? p.category : null);
    if (path) paths.add(path);
    if (p.kind === 'blog') for (const tag of p.tags) for (const t of blogTagPaths(tag)) paths.add(t);
  }
  for (const c of SEED_CATEGORIES.filter((x) => x.kind === 'help')) paths.add(helpCategoryPath(c.slug));
  return { paths, media: new Map() };
}

describe('the seed passes the publish checks of a full create (cms-sync, «نشر»)', () => {
  const ctx = fullCreateContext();

  it('every page', () => {
    const out = SEED_PAGES.flatMap((p) => pageIssues(p.doc, { title: p.title, langs: p.langs as Lang[], kind: p.kind as CmsPageKind }, ctx)
      .map((i) => `${p.slug}: ${JSON.stringify(i)}`));
    expect(out).toEqual([]);
  });

  it('every blog post and help article', () => {
    const out = SEED_POSTS.flatMap((p) => postIssues(
      { title: p.title, bodyMd: p.body, langs: ['ar', 'en'], seo: p.seo, coverMediaId: null, hasPath: cmsPostPath(p.kind, p.slug, p.category) !== null },
      ctx,
    ).map((i) => `${p.kind}/${p.slug}: ${JSON.stringify(i)}`));
    expect(out).toEqual([]);
  });

  it('every global', () => {
    const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])));
    const out = SEED_GLOBAL_KEYS.flatMap((k) => globalIssues(k, g[k], ctx).map((i) => `${k}: ${JSON.stringify(i)}`));
    expect(out).toEqual([]);
  });

  it('the checks are not a rubber stamp: a broken link and an over-long SEO title are reported', () => {
    const home = SEED_PAGES.find((p) => p.kind === 'home')!;
    const broken = structuredClone(home.doc);
    broken.seo.title.ar = 'ع'.repeat(70);
    const issues = pageIssues(broken, { title: home.title, langs: ['ar', 'en'], kind: 'home' }, { paths: new Set(['/']), media: new Map() });
    expect(issues.some((i) => i.path.startsWith('seo'))).toBe(true);
    expect(issues.some((i) => i.code === 'link_broken')).toBe(true);
  });
});
