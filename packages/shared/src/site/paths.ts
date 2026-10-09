/**
 * Which process answers a path (docs/SAAS-DESIGN.md §1.2, §8.3). Caddy (deploy/caddy/*.caddy, I1) routes with these
 * lists; contract tests keep the Caddy snippets, the SPA's top-level routes (app.routes.ts) and ecms-site in step.
 *
 * Pattern syntax (Caddy's): '/x' = exactly /x · '/x/*' = anything under /x/ · '/x*' = anything starting with /x.
 */

/** Center hosts, Phase 3+: rendered by ecms-site once the center publishes a site (an unpublished center gets the SPA). */
export const SITE_PATHS = [
  '/', '/en', '/en/*', '/about', '/courses*', '/teachers*', '/schedule', '/gallery', '/results', '/contact', '/register', '/news*', '/p/*',
  '/robots.txt', '/sitemap.xml',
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
