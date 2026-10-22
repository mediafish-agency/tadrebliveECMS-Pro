/**
 * Which process answers a path (docs/SAAS-DESIGN.md §1.2, §8.3). Caddy (deploy/caddy/*.caddy, I1) routes with these
 * lists; contract tests keep the Caddy snippets, the SPA's top-level routes (app.routes.ts) and ecms-site in step.
 *
 * Pattern syntax (Caddy's): '/x' = exactly /x · '/x/*' = anything under /x/ · '/x*' = anything starting with /x.
 */

/**
 * Phase 9 «التعلّم» (docs/PHASE9-LMS-PLAN.md §9.3): the public catalog `/learn` and `/learn/<slug>` (English under
 * `/en/*` already). Part of SITE_PATHS since L-X + L-S1 (ONE commit with Caddy's `@centerSite` matcher, whose spec pins
 * equality with SITE_PATHS, and ecms-site's fail-open: `/learn*` of a payload WITHOUT `learn` answers the SPA's
 * index.html bytes — exactly what Caddy served there before). The staff route `/learning` never collides (`/learn/*`
 * needs the slash, and SITE_PATHS never prefix-match).
 */
export const LEARN_SITE_PATHS = ['/learn', '/learn/*'] as const;

/**
 * Phase 8 (docs/PHASE8-APPS-PLAN.md §2.6, §2.8): the App Links / Universal Links files. Caddy (`common.caddy`
 * `@appLinks`, every host) answers them from `deploy/caddy/static/well-known/` (JSON, 1 hour, no redirect) BEFORE
 * ecms-site and the SPA, while ECMS_APP_LINKS_DIR is set in Caddy's env (production: from R3, with the app's real ids).
 * In PLATFORM_SITE_PATHS (never an SPA route or a CMS page on the platform host; ecms-site's 404 answers them while the
 * variable is unset) and CENTER_NEVER_SITE_PATHS (never a site page) since P8-A4 — ONE commit with the Caddy hunk and
 * its specs (scripts/test/caddy.spec.ts pins the matcher to this list; the disjointness specs cover both lists).
 */
export const APP_LINK_PATHS = ['/.well-known/apple-app-site-association', '/.well-known/assetlinks.json'] as const;

/**
 * Phase 8 (§2.7): the SPA's `/app` («تطبيق ECMS Pro للمحمول», the store badges) and `/app/pair` (the kiosk pairing QR's
 * landing) on center hosts — the App Links paths. Never a site page (`/app*` is not in SITE_PATHS). NOT yet in
 * CENTER_SPA_ROOT_PATHS: P8-W adds `...APP_SPA_PATHS` there in the commit that adds the SPA route (host-guards.spec).
 */
export const APP_SPA_PATHS = ['/app', '/app/*'] as const;

/**
 * Center hosts, Phase 3+ (the contract of p3-0; Caddy's center block routes exactly these to ecms-site, I2): the pages
 * of a published center site (site/center-blocks.ts CENTER_PAGE_PATHS: `/`, `/courses`, `/courses/<slug>`,
 * `/teachers`, `/teachers/<slug>`, `/schedule`, `/about`, `/contact`, `/register`, `/gallery`, `/results`, `/news`,
 * `/p/<slug>`), the learning catalog (LEARN_SITE_PATHS, Phase 9), English under `/en` (off by default), robots.txt and
 * sitemap.xml. ecms-site answers the SPA's `index.html` bytes for an unpublished center and for ANY failure while
 * rendering (fail-open: an existing center sees no change), and the 503 page for a locked / suspended one. `/news/*` is
 * reserved (news items have no page of their own in v1). Never a prefix match: `/coursesX` is the SPA's (the p1-0 list
 * had `/courses*`).
 */
export const SITE_PATHS = [
  '/', '/en', '/en/*', '/about', '/courses', '/courses/*', '/teachers', '/teachers/*', '/schedule', '/gallery', '/results', '/contact', '/register',
  '/news', '/news/*', '/p/*', ...LEARN_SITE_PATHS, '/robots.txt', '/sitemap.xml',
] as const;

/** Platform host: always the SPA's index.html (Angular routes these). `/downloads` is the exact path only. */
export const SPA_ROOT_PATHS = ['/admin', '/admin/*', '/signup', '/signup/*', '/subscription', '/download', '/downloads'] as const;

/**
 * Platform host: the console's old URLs, 308 → `/admin{uri}` once the admin-base-capable release is live (Caddy, M1.0).
 * Everything else on the platform host (including `/`) is ecms-site.
 */
export const LEGACY_CONSOLE_PATHS = ['/login', '/m/*', '/centers/*', '/settings/*', '/notifications*', '/attendance*', '/reminders*', '/lms', '/lms/*'] as const;

/*
 * Phase 7 (docs/PHASE7-PLAN.md §A.4): the console on its own host (CONSOLE_HOST, `admin.ecms.tadreb.live`). Caddy's
 * `(platform_marketing)` (the platform host once the console moved) and `(platform_console)` route with these lists;
 * scripts/test/caddy.spec.ts keeps them equal.
 */

/**
 * The marketing host after the move: the only paths the SPA still answers there (the signup wizard and the desktop
 * app's page; `/downloads` is the exact path only, the installers stay files). Never a console page.
 */
export const MARKETING_SPA_PATHS = ['/signup', '/signup/*', '/download', '/downloads'] as const;

/**
 * The marketing host after the move: the only API paths Caddy lets through (every other `/api/*` is a 404 at Caddy,
 * before the API's own route-kind 404): the public endpoints (signup, leads, plans, find-center, the beacons, the
 * webhooks) and the exact boot.
 */
export const MARKETING_API_PATHS = ['/api/public/*', '/api/boot'] as const;

/**
 * The marketing host after the move: the console's paths there — its old mount point and its legacy root paths — each a
 * 308 to the console host (`/admin` → `<console>/`, `/admin/<x>` → `<console>/<x>`, a legacy path as it is, the query
 * kept), clearing the old refresh cookie on the way.
 */
export const CONSOLE_MOVED_PATHS = ['/admin', '/admin/*', ...LEGACY_CONSOLE_PATHS] as const;

/**
 * The console URL a moved path answers with (`consoleOrigin` without a trailing slash; `url` = path + query), or null
 * when `url` is not one of CONSOLE_MOVED_PATHS: `/admin` → `<console>/`, `/admin/m/x?q=1` → `<console>/m/x?q=1`,
 * `/m/x?q=1` → `<console>/m/x?q=1`.
 */
export function consoleMovedRedirect(url: string, consoleOrigin: string): string | null {
  const path = url.split(/[?#]/)[0] || '/';
  if (!matchesAnyPath(CONSOLE_MOVED_PATHS, path)) return null;
  if (path === '/admin') return `${consoleOrigin}/${url.slice('/admin'.length)}`;
  return `${consoleOrigin}${path.startsWith('/admin/') ? url.slice('/admin'.length) : url}`;
}

/** Center hosts: the SPA routes that keep working at the root (they never become site pages). */
export const CENTER_SPA_ROOT_PATHS = [
  '/admin', '/admin/*', '/login', '/subscription', '/m/*', '/pos', '/kiosk', '/r/*', '/s/*', '/print/*', '/portal', '/portal/*', '/download', '/downloads',
] as const;

/**
 * Center hosts: paths that are never a site page whatever the center publishes — the API (incl. the inquiry intake
 * `/api/public/site/inquiries`), uploaded files, the draft preview (the API's, on the center's own host: Phase 3), the
 * renderer's internal endpoints (Caddy: 404), the installers, and the SPA build's own files (fonts, i18n, boot scripts,
 * the site bundles: site.css / site.js, and the center sites' center.css), and the app's well-known files (Phase 8,
 * APP_LINK_PATHS: Caddy's). The disjointness spec (packages/shared/test/center-site.spec.ts, I2's caddy spec) checks SITE_PATHS
 * against these and against every top-level route of the SPA.
 */
export const CENTER_NEVER_SITE_PATHS = [
  '/api/*', '/files/*', '/__preview/*', '/__site/*', '/downloads/*', '/media/*', '/i18n/*', '/boot/*', '/brand/*', '/site.css', '/site.js', '/center.css',
  '/favicon.ico', ...APP_LINK_PATHS,
] as const;

/**
 * Platform host: the marketing routes ecms-site serves (anything else there is ecms-site's 404 page) — and, Phase 8, the
 * app's well-known files (APP_LINK_PATHS), which Caddy answers first while ECMS_APP_LINKS_DIR is set.
 */
export const PLATFORM_SITE_PATHS = [
  '/', '/en', '/en/*', '/features', '/features/*', '/pricing', '/demo', '/contact', '/blog', '/blog/*', '/help', '/help/*', '/legal/*', '/about',
  '/p/*', '/signin', '/robots.txt', '/sitemap.xml', '/.well-known/security.txt', ...APP_LINK_PATHS,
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
