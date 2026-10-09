/**
 * Public paths of the platform site's content (one rule for the renderer, the sitemap and the API — A2's preview passes
 * the page's public path, and its slug-change redirects use the same function through the seam):
 *  - a CMS page: `/` for the home page, `/<slug>` otherwise (`features/attendance` → `/features/attendance`, a landing
 *    page `p/spring` → `/p/spring`); the English page is `/en` + that path; the 404 / 500 pages have none;
 *  - blog posts `/blog/<slug>`, tags `/blog/tag/<tag>`, help `/help/<category>[/<slug>]`.
 * A slug whose first segment is one of the site's own routes (blog, help, signin, en …) is never a page path.
 */
import type { CmsPageKind, Lang } from '@ecms/shared';
import { langPath } from './url.js';

/** First path segments the renderer owns or that are not ecms-site's (a CMS slug there would be unreachable). */
export const RESERVED_PAGE_SEGMENTS: ReadonlySet<string> = new Set([
  'en', 'blog', 'help', 'signin', 'signup', 'admin', 'api', 'files', 'media', 'brand', 'downloads', 'download', 'subscription',
  '__site', '__preview', 'robots.txt', 'sitemap.xml', '.well-known', 'site.css', 'site.js', 'favicon.ico',
]);

/** The public path of a CMS page in `lang`; null for the system pages and a slug on a reserved segment. */
export function sitePagePath(page: { slug: string; kind: CmsPageKind }, lang: Lang): string | null {
  if (page.kind === 'system_404' || page.kind === 'system_500') return null;
  if (page.kind === 'home') return langPath('/', lang);
  const first = page.slug.split('/')[0] ?? '';
  if (!page.slug || RESERVED_PAGE_SEGMENTS.has(first)) return null;
  return langPath(`/${page.slug}`, lang);
}

/** The CMS slug a public (language-less) path addresses: '/' → home (null slug), '/features/x' → 'features/x'. */
export function slugOfPath(path: string): string | null {
  if (path === '/') return null;
  const slug = path.replace(/^\//, '');
  return /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(slug) ? slug : null;
}
