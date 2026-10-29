/**
 * What links resolve against at publish time (LinkContext), the automatic 301s of a slug change, and keeping the
 * navigation's page links in step with it. All of it runs inside the caller's runInPlatformTx().
 */
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { CmsNavLink, CmsPageKind, CmsPostKind, FooterGlobal, L, NavGlobal } from '@ecms/shared';
import { cmsCategories, cmsGlobals, cmsMedia, cmsPages, cmsPosts, cmsRedirects, platformSettings } from '../db/platform.schema.js';
import type { PlatformConn } from '../db/types.js';
import { issue, validationError } from '../registry/write/validator.js';
import { blogTagPaths, bothLangPaths, cmsPagePath, cmsPostPath, helpCategoryPath, localizedPath, stripLangPrefix } from './paths.js';
import { mediaInfoOf, type LinkContext, type MediaInfo } from './publish-check.js';

/** A post's public path (its category's slug looked up); null for a help article without a category. */
export async function postPathOf(conn: PlatformConn, post: { kind: CmsPostKind; slug: string; categoryId: number | null }): Promise<string | null> {
  if (post.kind === 'blog') return cmsPostPath('blog', post.slug, null);
  if (post.categoryId === null) return null;
  const [c] = await conn.select({ slug: cmsCategories.slug }).from(cmsCategories).where(eq(cmsCategories.id, post.categoryId));
  return c ? cmsPostPath(post.kind, post.slug, c.slug) : null;
}

/** Where a post lives: its section, slug and (help) category. */
export interface PostAddress {
  kind: CmsPostKind;
  slug: string;
  categoryId: number | null;
}

/**
 * A live post moves (a new slug, section or help category): 301s from its old address (both languages) to the new one.
 * A live help article cannot lose its category: it would have no address (422 `categoryId: required`).
 */
export async function movePost(conn: PlatformConn, from: PostAddress, to: PostAddress): Promise<void> {
  if (from.kind === to.kind && from.slug === to.slug && from.categoryId === to.categoryId) return;
  const newPath = await postPathOf(conn, to);
  if (newPath === null) throw validationError([issue('categoryId', 'required')]);
  const oldPath = await postPathOf(conn, from);
  if (oldPath && oldPath !== newPath) await redirectMovedPath(conn, oldPath, newPath);
}

/**
 * Live pages, published posts (a scheduled re-publish of a live post keeps it live), the active help categories, the
 * tags of live blog posts, redirect sources and existing media; `extraPaths` = what the publish itself adds.
 */
export async function loadLinkContext(conn: PlatformConn, extraPaths: readonly string[] = []): Promise<LinkContext> {
  // one after the other: inside a transaction they share one connection
  const pages = await conn.select({ kind: cmsPages.kind, slug: cmsPages.slug }).from(cmsPages)
    .where(and(isNotNull(cmsPages.publishedVersionId), ne(cmsPages.status, 'archived')));
  const posts = await conn.select({ kind: cmsPosts.kind, slug: cmsPosts.slug, category: cmsCategories.slug, tags: cmsPosts.tags })
    .from(cmsPosts).leftJoin(cmsCategories, eq(cmsCategories.id, cmsPosts.categoryId))
    .where(or(eq(cmsPosts.status, 'published'), and(eq(cmsPosts.status, 'scheduled'), isNotNull(cmsPosts.publishedAt))));
  const categories = await conn.select({ slug: cmsCategories.slug }).from(cmsCategories)
    .where(and(eq(cmsCategories.kind, 'help'), eq(cmsCategories.active, true)));
  const redirects = await conn.select({ from: cmsRedirects.fromPath }).from(cmsRedirects);
  const media = await conn.select({
    id: cmsMedia.id, sha256: cmsMedia.sha256, alt: cmsMedia.alt, kind: cmsMedia.kind, durationMs: cmsMedia.durationMs, posterMediaId: cmsMedia.posterMediaId, variants: cmsMedia.variants,
  }).from(cmsMedia).where(isNull(cmsMedia.deletedAt));
  const paths = new Set<string>(extraPaths);
  for (const p of pages) {
    const path = cmsPagePath(p.kind as CmsPageKind, p.slug);
    if (path) paths.add(path);
  }
  for (const p of posts) {
    const path = cmsPostPath(p.kind as CmsPostKind, p.slug, p.category);
    if (path) paths.add(path);
    if (p.kind === 'blog') for (const tag of p.tags ?? []) for (const t of blogTagPaths(tag)) paths.add(t);
  }
  for (const c of categories) paths.add(helpCategoryPath(c.slug));
  for (const r of redirects) paths.add(stripLangPrefix(r.from));
  // SEO-A: the product name the <title> appends (the publish check counts the rendered title)
  const [brand] = await conn.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, 'brand'));
  const name = (brand?.value as { productName?: Partial<L> } | undefined)?.productName;
  const product = name && typeof name.ar === 'string' ? { ar: name.ar, en: typeof name.en === 'string' ? name.en : name.ar } : undefined;
  return { paths, media: new Map<number, MediaInfo>(media.map((m) => [m.id, mediaInfoOf(m)])), ...(product ? { product } : {}) };
}

/**
 * A slug change of live content: 301 from each language's old path to its new one (`auto`), earlier redirects to the
 * old path now point at the new one (no chains), and no redirect may leave the new path (content lives there now).
 */
export async function redirectMovedPath(conn: PlatformConn, oldPath: string, newPath: string): Promise<void> {
  if (oldPath === newPath) return;
  const olds = bothLangPaths(oldPath);
  const news = bothLangPaths(newPath);
  await freePaths(conn, news);
  for (let i = 0; i < olds.length; i++) {
    const from = olds[i]!;
    const to = news[i]!;
    await conn.update(cmsRedirects).set({ toPath: to }).where(eq(cmsRedirects.toPath, from));
    await conn.insert(cmsRedirects).values({ fromPath: from, toPath: to, code: 301, auto: true })
      .onConflictDoUpdate({ target: cmsRedirects.fromPath, set: { toPath: to, code: 301, auto: true } });
  }
}

/** Content is published at these paths: a redirect from them would hide it. */
export async function freePaths(conn: PlatformConn, paths: readonly string[]): Promise<void> {
  if (paths.length) await conn.delete(cmsRedirects).where(inArray(cmsRedirects.fromPath, [...paths]));
}

/** Rewrite the nav / footer links of a page (by `pageId`, or by its old path) to its new path, drafts and live values. */
export async function syncNavLinks(conn: PlatformConn, pageId: number, oldPath: string, newPath: string): Promise<boolean> {
  // locked in key order: two slug changes published at once never wait on each other's rows crosswise
  const rows = await conn.select().from(cmsGlobals).where(inArray(cmsGlobals.key, ['nav', 'footer'])).orderBy(cmsGlobals.key).for('update');
  const oldEn = localizedPath(oldPath, 'en');
  /** the link moved to the new path, or null when it does not point at the page */
  const moved = (link: CmsNavLink): string | null => {
    if (!link.href.startsWith('/')) return null;
    const hash = link.href.includes('#') ? link.href.slice(link.href.indexOf('#')) : '';
    const bare = hash ? link.href.slice(0, -hash.length) : link.href;
    const en = bare === oldEn || (link.pageId === pageId && (bare === '/en' || bare.startsWith('/en/')));
    if (link.pageId !== pageId && bare !== oldPath && bare !== oldEn) return null;
    const href = localizedPath(newPath, en ? 'en' : 'ar') + hash;
    return href === link.href ? null : href;
  };
  const fixLinks = (links: CmsNavLink[] | undefined, hit: { n: number }): CmsNavLink[] =>
    (links ?? []).map((link) => {
      const href = moved(link);
      if (href) hit.n++;
      const next = href ? { ...link, href } : link;
      return link.children ? { ...next, children: fixLinks(link.children, hit) } : next;
    });
  const fixValue = (key: string, v: unknown, hit: { n: number }): unknown => {
    if (!v || typeof v !== 'object') return v;
    if (key === 'nav') return { ...(v as NavGlobal), items: fixLinks((v as NavGlobal).items, hit) };
    const footer = v as FooterGlobal;
    return { ...footer, columns: (footer.columns ?? []).map((c) => ({ ...c, links: fixLinks(c.links, hit) })) };
  };
  let any = false;
  for (const row of rows) {
    const d = { n: 0 };
    const p = { n: 0 };
    const draft = fixValue(row.key, row.draft, d);
    const published = fixValue(row.key, row.published, p);
    if (!d.n && !p.n) continue;
    any = true;
    await conn.update(cmsGlobals).set({
      ...(d.n ? { draft, draftRev: sql`${cmsGlobals.draftRev} + 1`, draftUpdatedAt: sql`now()` } : {}),
      ...(p.n ? { published } : {}),
    }).where(eq(cmsGlobals.key, row.key));
  }
  return any;
}
