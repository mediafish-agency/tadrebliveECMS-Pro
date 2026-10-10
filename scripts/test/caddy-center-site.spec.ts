/**
 * Center hosts in Phase 3 — the Caddy contract p3-0 hands to I2 (docs/SAAS-DESIGN.md §1.2, §8.3; docs/CONTRACTS.md
 * «Phase 3 — step 0»). I2 owns this file from now on: it turns every `it.todo` into a real check (static on the
 * snippets, then on a real Caddy as scripts/test/caddy.spec.ts does) when it ships the center routes, and keeps the
 * static checks below green.
 *
 * The contract:
 *  - center host blocks (`<slug>.ecms.tadreb.live`, verified custom domains) keep `/__site/*` → 404 as their first rule;
 *  - `/__preview/*` → the API (the builder's iframe runs on the center's own host; noindex, log_skip);
 *  - exactly @ecms/shared SITE_PATHS → ecms-site (one `@centerSite path …` matcher equal to the list);
 *  - everything else exactly as Release 0: the API, /files/*, the installers, the SPA (CENTER_SPA_ROOT_PATHS and the
 *    rest), robots.txt now from ecms-site (it answers `Disallow: /` for an unpublished center itself);
 *  - FAIL-OPEN: ecms-site answers the SPA index bytes for an unpublished center and for any failure of its own
 *    (src/site/center-seam.ts); when Caddy cannot reach it (dial failure, 502 / 503 / 504 raised by Caddy) a center
 *    host's `handle_errors` answers the SPA's index.html — never the platform's static fallback page — so `/` and
 *    every staff link of a center keep working whatever happens to ecms-site.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CENTER_NEVER_SITE_PATHS, CENTER_SPA_ROOT_PATHS, SITE_PATHS, matchesAnyPath } from '@ecms/shared';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const CENTER_SNIPPET = readFileSync(join(ROOT, 'deploy/caddy/center.caddy'), 'utf8');
const CADDYFILE = readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8');

/** One concrete path for a Caddy-style pattern ('/x' exact, '/x/*' under, '/x*' prefix). */
const sample = (p: string): string => (p.endsWith('/*') ? p.slice(0, -1) + 'probe' : p.endsWith('*') ? p.slice(0, -1) : p);

/** The SPA's top-level routes as root paths (app.routes.ts and the console's ADMIN_ROUTES). */
function spaRoutePaths(): string[] {
  const files = ['apps/web/src/app/app.routes.ts', 'apps/web/src/app/features/admin/admin.routes.ts'];
  const paths = files.flatMap((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\bpath: '([^']*)'/g)].map((m) => m[1]!));
  return [...new Set(paths.filter((p) => p !== '**').map((p) => '/' + p.replace(/:[A-Za-z]+/g, 'x')))];
}

describe('center hosts, Phase 3: the routing contract (p3-0 → I2)', () => {
  it('SITE_PATHS never shadow a route of the SPA (only `/` is shared: the fail-open fallback answers it)', () => {
    const spa = spaRoutePaths();
    for (const p of ['/login', '/pos', '/kiosk', '/r/x', '/s/x', '/m/x', '/subscription', '/print/cards', '/settings/website']) expect(spa, p).toContain(p);
    for (const p of spa) {
      if (p === '/' || p === '/design') continue;
      expect(matchesAnyPath(SITE_PATHS, p), `${p} vs SITE_PATHS`).toBe(false);
    }
    for (const p of [...CENTER_SPA_ROOT_PATHS, ...CENTER_NEVER_SITE_PATHS]) expect(matchesAnyPath(SITE_PATHS, sample(p)), p).toBe(false);
  });

  it('the center block still starts with the /__site/* 404 (the renderer-internal endpoints never leave Caddy)', () => {
    const centers = /^https:\/\/ \{\n([\s\S]*?)^\}/m.exec(CADDYFILE)![1]!;
    expect(centers.trim().split('\n')[0]!.trim()).toBe('import site_internal');
    expect(centers).toContain('import prod center');
    expect(/^\(center\) \{\n/m.test(CENTER_SNIPPET)).toBe(true);
    expect(readFileSync(join(ROOT, 'deploy/caddy/common.caddy'), 'utf8')).toMatch(/\(site_internal\) \{\n\thandle \/__site\/\* \{\n\t\trespond 404/);
  });

  it.todo('center block: one `@centerSite path …` matcher equal to SITE_PATHS → ecms-site ({args[1]}), lb_try_duration 2s');
  it.todo('center block: /__preview/* → the API, noindex (the API\'s own X-Robots-Tag wins), log_skip');
  it.todo('center block: every CENTER_SPA_ROOT_PATHS path, /api/*, /files/*, /downloads/* answer exactly as the Release 0 Caddyfile (fixtures/Caddyfile.release0)');
  it.todo('center block: robots.txt and sitemap.xml → ecms-site (an unpublished center: `Disallow: /` from ecms-site)');
  it.todo('real Caddy: an unpublished center\'s `/` is byte-identical to the build\'s index.html (ecms-site stand-in answering the SPA bytes)');
  it.todo('real Caddy: ecms-site down (dial failure / 502 / 503 / 504) → a center\'s `/` and SITE_PATHS answer the SPA index.html (handle_errors), never the platform\'s static fallback');
  it.todo('real Caddy: ecms-site\'s own 404 and 503 (a locked center, Retry-After) pass through unchanged on a center host');
  it.todo('real Caddy: a verified custom domain routes like `<slug>.ecms.tadreb.live` (SITE_PATHS → ecms-site, Host kept)');
  it.todo('/files/t<id>/… stays the file_server (uploaded images only, immutable, sandboxed): the center media path');
});
