/**
 * Public paths of CMS content on the platform host (docs/SAAS-DESIGN.md §5.1: Arabic at `/…`, English at `/en/…`).
 * A page lives at `/<slug>` (`legal/terms` → `/legal/terms`), the home page at `/`, and the system pages (404 / 500)
 * nowhere; a blog post at `/blog/<slug>` (its tags at `/blog/tag/<tag>`), a help article at `/help/<category>/<slug>`
 * (its category at `/help/<category>`). The renderer (S1) routes with the same rules: the auto redirects, the link
 * check of publish and the preview all derive paths here (proposed for @ecms/shared site/paths.ts).
 */
import {
  LEGACY_CONSOLE_PATHS, PLATFORM_SITE_PATHS, SPA_ROOT_PATHS, matchesAnyPath, type CmsPageKind, type CmsPostKind, type Lang,
} from '@ecms/shared';

/** The Arabic (default) path of a page; null for the system pages, which have no address of their own. */
export function cmsPagePath(kind: CmsPageKind, slug: string): string | null {
  if (kind === 'system_404' || kind === 'system_500') return null;
  return kind === 'home' ? '/' : `/${slug}`;
}

/**
 * The Arabic path of a post: `/blog/<slug>`, or `/help/<category>/<slug>` — null for a help article without a category
 * (it has no address: publish asks for one).
 */
export function cmsPostPath(kind: CmsPostKind, slug: string, categorySlug: string | null): string | null {
  if (kind === 'blog') return `/blog/${slug}`;
  return categorySlug ? `/help/${categorySlug}/${slug}` : null;
}

/** A help category's page (`/help/<category>`); blog categories have no page of their own. */
export const helpCategoryPath = (slug: string): string => `/help/${slug}`;

/** A blog tag's page, as a link may spell it (the tag as typed, and percent-encoded). */
export const blogTagPaths = (tag: string): string[] => [...new Set([`/blog/tag/${tag}`, `/blog/tag/${encodeURIComponent(tag)}`])];

/** The path in `lang` (`/pricing` → `/en/pricing`, `/` → `/en`). */
export function localizedPath(path: string, lang: Lang): string {
  if (lang === 'ar') return path;
  return path === '/' ? '/en' : `/en${path}`;
}

/** Both languages' paths of an Arabic path. */
export const bothLangPaths = (path: string): [string, string] => [path, localizedPath(path, 'en')];

/** `/en/x` → `/x`, `/en` → `/`; other paths unchanged. */
export function stripLangPrefix(path: string): string {
  if (path === '/en') return '/';
  return path.startsWith('/en/') ? path.slice(3) : path;
}

/** A path without its query, fragment and trailing slash ('/' stays '/'). */
export function normalizePath(href: string): string {
  const p = href.replace(/[?#].*$/s, '');
  return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
}

/**
 * Paths a CMS page may not take: the marketing routes ecms-site fills from other data (blog, help, sign-in, robots,
 * sitemap) and the English prefix. Everything a page may take must also be one of PLATFORM_SITE_PATHS (otherwise
 * ecms-site answers its 404) and none of the SPA's or the legacy console's paths (Caddy sends those elsewhere).
 */
const NOT_A_PAGE = ['/en', '/en/*', '/blog', '/blog/*', '/help', '/help/*', '/signin', '/robots.txt', '/sitemap.xml', '/.well-known/*'] as const;

/** Whether a page of `kind` may live at `slug`. */
export function isRoutablePageSlug(kind: CmsPageKind, slug: string): boolean {
  const path = cmsPagePath(kind, slug);
  if (path === null || path === '/') return true;
  if (matchesAnyPath(NOT_A_PAGE, path) || matchesAnyPath(SPA_ROOT_PATHS, path) || matchesAnyPath(LEGACY_CONSOLE_PATHS, path)) return false;
  return matchesAnyPath(PLATFORM_SITE_PATHS, path);
}
