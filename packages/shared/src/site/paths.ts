/**
 * Which process answers a path (docs/SAAS-DESIGN.md §1.2, §8.3). Caddy (deploy/caddy/*.caddy, I1) routes with these
 * lists; contract tests keep the Caddy snippets, the SPA's top-level routes (app.routes.ts) and ecms-site in step.
 *
 * Pattern syntax (Caddy's): '/x' = exactly /x · '/x/*' = anything under /x/ · '/x*' = anything starting with /x.
 */

/**
 * Center hosts, Phase 3+ (the contract of p3-0; Caddy's center block routes exactly these to ecms-site, I2): the pages
 * of a published center site (site/center-blocks.ts CENTER_PAGE_PATHS: `/`, `/courses`, `/courses/<slug>`,
 * `/teachers`, `/teachers/<slug>`, `/schedule`, `/about`, `/contact`, `/register`, `/gallery`, `/results`, `/news`,
 * `/p/<slug>`), English under `/en` (off by default), robots.txt and sitemap.xml. ecms-site answers the SPA's
 * `index.html` bytes for an unpublished center and for ANY failure while rendering (fail-open: an existing center sees
 * no change), and the 503 page for a locked / suspended one. `/news/*` is reserved (news items have no page of their own
 * in v1). Never a prefix match: `/coursesX` is the SPA's (the p1-0 list had `/courses*`).
 */
export const SITE_PATHS = [
  '/', '/en', '/en/*', '/about', '/courses', '/courses/*', '/teachers', '/teachers/*', '/schedule', '/gallery', '/results', '/contact', '/register',
  '/news', '/news/*', '/p/*', '/robots.txt', '/sitemap.xml',
] as const;

/** Platform host: always the SPA's index.html (Angular routes these). `/downloads` is the exact path only. */
export const SPA_ROOT_PATHS = ['/admin', '/admin/*', '/signup', '/signup/*', '/subscription', '/download', '/downloads'] as const;

/**
 * Platform host: the console's old URLs, 308 → `/admin{uri}` once the admin-base-capable release is live (Caddy, M1.0).
 * Everything else on the platform host (including `/`) is ecms-site.
 */
export const LEGACY_CONSOLE_PATHS = ['/login', '/m/*', '/centers/*', '/settings/*', '/notifications*', '/attendance*', '/reminders*', '/lms', '/lms/*'] as const;

/** Center hosts: the SPA routes that keep working at the root (they never become site pages). */
export const CENTER_SPA_ROOT_PATHS = [
  '/admin', '/admin/*', '/login', '/subscription', '/m/*', '/pos', '/kiosk', '/r/*', '/s/*', '/print/*', '/portal', '/portal/*', '/download', '/downloads',
] as const;

/**
 * Center hosts: paths that are never a site page whatever the center publishes — the API (incl. the inquiry intake
 * `/api/public/site/inquiries`), uploaded files, the draft preview (the API's, on the center's own host: Phase 3), the
 * renderer's internal endpoints (Caddy: 404), the installers, and the SPA build's own files (fonts, i18n, boot scripts,
 * the site bundles: site.css / site.js, and the center sites' center.css). The disjointness spec (packages/shared/test/center-site.spec.ts, I2's caddy spec) checks SITE_PATHS
 * against these and against every top-level route of the SPA.
 */
export const CENTER_NEVER_SITE_PATHS = [
  '/api/*', '/files/*', '/__preview/*', '/__site/*', '/downloads/*', '/media/*', '/i18n/*', '/boot/*', '/brand/*', '/site.css', '/site.js', '/center.css',
  '/favicon.ico',
] as const;

/** Platform host: the marketing routes ecms-site serves (anything else there is ecms-site's 404 page). */
export const PLATFORM_SITE_PATHS = [
  '/', '/en', '/en/*', '/features', '/features/*', '/pricing', '/demo', '/contact', '/blog', '/blog/*', '/help', '/help/*', '/legal/*', '/about',
  '/p/*', '/signin', '/robots.txt', '/sitemap.xml', '/.well-known/security.txt',
] as const;

/** Renderer-internal endpoints: Caddy answers 404 on every host; ecms-site accepts them only from loopback with the site key. */
export const SITE_INTERNAL_PREFIX = '/__site/';
export const SITE_INTERNAL_PATHS = { purge: '/__site/purge', health: '/__site/health' } as const;

/** Draft preview (API, stateless HMAC token; sandboxed, noindex). */
export const PREVIEW_PREFIX = '/__preview/';
export const previewPath = (token: string): string => `${PREVIEW_PREFIX}${encodeURIComponent(token)}`;

/** true when `path` (no query) matches the Caddy-style `pattern`. */
export function matchesPathPattern(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1));
  if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

export const matchesAnyPath = (patterns: readonly string[], path: string): boolean => patterns.some((p) => matchesPathPattern(p, path));

/** The `/admin` URL of a legacy console path (`/m/tenant?x=1` → `/admin/m/tenant?x=1`); null when it is not one. */
export function legacyConsoleRedirect(url: string): string | null {
  const path = url.split(/[?#]/)[0] || '/';
  return matchesAnyPath(LEGACY_CONSOLE_PATHS, path) ? `/admin${url}` : null;
}
