/**
 * Center hosts in Phase 3 — the Caddy side of the centers' websites (docs/SAAS-DESIGN.md §1.2, §6, §8.3; docs/CONTRACTS.md
 * «Phase 3 — step 0», the I2 row; docs/OPS.md §4.7, §12.5). I2's spec: the p3-0 contract, every one of its `it.todo`s now a
 * check, statically on the snippets and on a real Caddy (the pinned binary, as scripts/test/caddy.spec.ts runs it).
 *
 * The contract:
 *  - center host blocks (`<slug>.ecms.tadreb.live`, verified custom domains) keep `/__site/*` → 404 as their first rule;
 *  - ONE switch, `(centers)` in deploy/Caddyfile: `center` (Release 0) or `center_site` (Phase 3: committed, and live in
 *    production since 2026-10-11 22:30); both states are built from the committed file whatever word it ships;
 *  - BOTH states: `/__preview/*` → the API (noindex, log_skip; the builder's live preview and share links work before
 *    the switch too — the API's sandbox CSP, never the SPA's `frame-ancestors 'none'`);
 *  - center_site: exactly @ecms/shared SITE_PATHS → ecms-site (one `@centerSite path …` matcher equal to the list),
 *    robots.txt and sitemap.xml included; everything else exactly as Release 0 (fixtures/Caddyfile.release0);
 *  - FAIL-OPEN: ecms-site answers the SPA's index.html bytes for a center without a published site and for any failure
 *    of its own (apps/api/src/site/center-seam.ts); when Caddy cannot reach it (dial failure, 502 / 503 / 504 raised by
 *    Caddy, a hang) or it answers with a 5xx other than its own 503 page, a center's `handle_errors` answers what the
 *    center answered before Phase 3 — the SPA's index.html (identical bytes), robots `Disallow: /` — never the
 *    platform's static fallback page; ecms-site's own 404 and 503 pages pass through;
 *  - CSP per response type: a site page keeps ecms-site's own CSP (its frame-src for a map / video facade), the SPA
 *    (Caddy's file, ecms-site's fallback, Caddy's fail-open) gets the SPA's.
 *
 * On a real Caddy the production Caddyfile (rewritten for plain http on local ports) runs in both center states (each
 * built from the committed file with its `(centers)` word set explicitly) in
 * front of the REAL ecms-site request handler (apps/api/src/site/server.ts with the seam and its fallback; a center
 * handler standing in for S2's renderer: an unpublished center, a published one also reached by its custom domain, a
 * locked one, one whose renderer throws), a broken ecms-site (500, its own 502, a plain 503, a hang, a reset), a dead
 * port, and one ecms-site stopped and started under a running Caddy.
 */
import { spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CENTER_NEVER_SITE_PATHS, CENTER_SPA_ROOT_PATHS, SITE_PATHS, matchesAnyPath } from '@ecms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWebAssets } from '../../apps/api/src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../apps/api/src/site/cache.js';
import { CENTER_ANSWER_TIMEOUT_MS, type CenterAnswer, type CenterSiteHandler } from '../../apps/api/src/site/center-seam.js';
import { WindowLimiter } from '../../apps/api/src/site/limiter.js';
import { createSiteHandler } from '../../apps/api/src/site/server.js';
import { SiteStore, type SiteSource } from '../../apps/api/src/site/store.js';
import {
  APP_LINKS_MARKER, INDEXNOW_KEY_MARKER, withoutSpaNoindex, CADDY, CADDYFILE, COMMITTED_CENTERS, COMMITTED_PLATFORM, LEARN_CSP_MARKER, LOCAL_CADDYFILE, ROOT, withApiBodyAsBefore, withoutCenterLearnCsp, SNIPPETS, SPA_CSP, SPA_HEADER_MARKERS, adapt, cspOf, expectSpaHeadersAsRelease0, freePort, get, hostRoutes, localCaddyfile, matcherPaths, runCaddy,
  sample, siteBlocks, snippet, spaRoutePaths, waitFor, withCenters, withoutRoutes, type Reply,
} from './fixtures/caddy-harness.js';

const CENTER_SNIPPET = SNIPPETS.get('center.caddy')!;
// the SPA's CSP while ECMS_MEDIA_ORIGIN is unset (common.caddy's `@spaCspPlain` default; Phase 5 adds the media CDN's)
const COMMON_SPA_CSP = cspOf(SNIPPETS.get('common.caddy')!, 'spaCspPlain');

describe('center hosts, Phase 3: the routing contract (static)', () => {
  it('SITE_PATHS never shadow a route of the SPA (only `/` is shared: the fail-open fallback answers it)', () => {
    const spa = spaRoutePaths();
    for (const p of ['/login', '/pos', '/kiosk', '/r/x', '/s/x', '/m/x', '/subscription', '/print/cards', '/settings/website']) expect(spa, p).toContain(p);
    for (const p of spa) {
      if (p === '/' || p === '/design') continue;
      expect(matchesAnyPath(SITE_PATHS, p), `${p} vs SITE_PATHS`).toBe(false);
    }
    for (const p of [...CENTER_SPA_ROOT_PATHS, ...CENTER_NEVER_SITE_PATHS]) expect(matchesAnyPath(SITE_PATHS, sample(p)), p).toBe(false);
  });

  it('the center blocks still start with the /__site/* 404 (the renderer-internal endpoints never leave Caddy)', () => {
    const blocks = [siteBlocks(CADDYFILE).get('https://')!, siteBlocks(SNIPPETS.get('wildcard-tls.caddy')!).get('*.ecms.tadreb.live')!];
    for (const centers of blocks) {
      expect(centers.trim().split('\n')[0]!.trim()).toBe('import site_internal');
      expect(centers).toContain('\timport centers\n');
    }
    expect(/^\(center\) \{\n/m.test(CENTER_SNIPPET)).toBe(true);
    expect(/^\(center_site\) \{\n/m.test(CENTER_SNIPPET)).toBe(true);
    expect(SNIPPETS.get('common.caddy')).toMatch(/\(site_internal\) \{\n\thandle \/__site\/\* \{\n\t\trespond 404/);
  });

  it('the switch: ONE word in deploy/Caddyfile\'s (centers); the committed word is `center_site` (Phase 3 live since 2026-10-11); the front door follows it, ECMS_CENTER picks either', () => {
    // production runs the centers' websites since 2026-10-11 22:30 (docs/OPS.md §4.7); the way back is Caddy's rollback
    expect(COMMITTED_CENTERS).toBe('center_site');
    expect(CADDYFILE.match(/^\s*import prod center(_site)?$/gm)).toEqual([`\timport prod ${COMMITTED_CENTERS}`]);
    expect(CADDYFILE).toContain(`(centers) {\n\timport prod ${COMMITTED_CENTERS}\n}`);
    // the door: its own default (Caddy run without run.sh) and run.sh's (read from deploy/Caddyfile) are the committed word
    expect(siteBlocks(LOCAL_CADDYFILE).get('http://:{$ECMS_DOOR_PORT}')).toContain(`\timport local {$ECMS_CENTER:${COMMITTED_CENTERS}}\n`);
    const { ECMS_CENTER: _drop, ...outer } = process.env;
    const state = mkdtempSync(join(tmpdir(), 'ecms-door-env-'));
    const env = (extra: Record<string, string>) =>
      spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), '--print-env'], { encoding: 'utf8', env: { ...outer, ECMS_DOOR_STATE: state, ...extra } }).stdout;
    try {
      expect(env({})).toContain(`ECMS_CENTER=${COMMITTED_CENTERS}\n`); // production's word
      for (const word of ['center', 'center_site']) expect(env({ ECMS_CENTER: word })).toContain(`ECMS_CENTER=${word}\n`);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it('`center` (the switch off) is Release 0\'s center plus /files/* and the draft preview (the builder works before the switch)', () => {
    expect(snippet('center').trim().split('\n').map((l) => l.trim())).toEqual([
      'import common', 'import api {args[0]}', 'import preview {args[0]}', 'import files {args[3]}', 'import downloads {args[4]}', 'import robots_disallow',
      // Phase 9: (spa) inside the center's own handle, the learning CSP first (caddy-learning.spec.ts)
      'import center_spa {args[2]}',
    ]);
    expect(snippet('center_spa').trim().split('\n').map((l) => l.trim())).toEqual(['handle {', 'import learn_csp', 'import spa {args[0]}', '}']);
  });

  it('center_site: one `@centerSite path …` matcher equal to SITE_PATHS → ecms-site ({args[1]}), marked, lb_try_duration 2s', () => {
    const cs = snippet('center_site');
    expect(matcherPaths(cs, 'centerSite')).toEqual([...SITE_PATHS]);
    expect(cs.match(/^\t@centerSite path /gm)).toHaveLength(1);
    // Phase 9: its fallback answers (the SPA's index.html) carry the SPA's learning CSP (caddy-learning.spec.ts)
    expect(cs).toMatch(/handle @centerSite \{\n\t\tvars ecms_upstream center\n(\t\t#[^\n]*\n)*\t\timport learn_csp\n\t\treverse_proxy \{args\[1\]\} \{\n\t\t\theader_up X-Forwarded-For \{client_ip\}\n\t\t\tlb_try_duration 2s\n/);
    // ecms-site gives up on a slow center page itself (its fallback) after CENTER_ANSWER_TIMEOUT_MS: Caddy waits a little
    // longer, so a slow page is the seam's fallback and only a hung process is Caddy's
    const timeout = Number(/response_header_timeout (\d+)s/.exec(cs)![1]) * 1000;
    expect(timeout).toBeGreaterThan(CENTER_ANSWER_TIMEOUT_MS);
    expect(timeout).toBeLessThanOrEqual(CENTER_ANSWER_TIMEOUT_MS + 3000);
    // robots.txt and sitemap.xml are the site's (an unpublished center: ecms-site's own `Disallow: /`)
    expect(SITE_PATHS).toEqual(expect.arrayContaining(['/robots.txt', '/sitemap.xml']));
    expect(cs.split('handle_errors')[0]).not.toContain('import robots_disallow');
    // the API, the media, the installers as in `center`; the SPA after the site; the site's own versioned bundles
    for (const line of ['import common', 'import api {args[0]}', 'import preview {args[0]}', 'import files {args[3]}', 'import downloads {args[4]}', 'import site_bundles {args[2]}']) {
      expect(cs).toContain(`\t${line}\n`);
    }
    expect(cs.indexOf('handle @centerSite')).toBeLessThan(cs.indexOf('import center_spa {args[2]}'));
  });

  it('both states: /__preview/* → the API, noindex (the API\'s own X-Robots-Tag wins), log_skip', () => {
    const preview = snippet('preview');
    expect(preview).toContain('@preview path /__preview/*');
    expect(preview).toContain('header @preview ?X-Robots-Tag "noindex, nofollow"');
    expect(preview).toContain('log_skip @preview');
    expect(preview).toMatch(/handle \/__preview\/\* \{\n\t\treverse_proxy \{args\[0\]\} \{\n\t\t\theader_up X-Forwarded-For \{client_ip\}\n\t\t\}\n\t\}/);
  });

  it('center_site: a 5xx of ecms-site\'s own fails open, but its 503 page (HTML) passes through like its 404', () => {
    const cs = snippet('center_site');
    const failed = /@centerSiteFailed status ([\d ]+)$/m.exec(cs)![1]!.split(' ').map(Number);
    expect(failed).toEqual([500, 501, 502, 504, 505, 506, 507, 508, 509, 510, 511]); // every 5xx but 503
    expect(cs).toMatch(/@centerSiteFailedPlain \{\n\t\t\t\tstatus 503\n\t\t\t\theader Content-Type text\/plain\*\n\t\t\t\}/);
    expect(cs.match(/handle_response @centerSiteFailed(Plain)? \{\n\t\t\t\terror "ecms-site failed" 502\n\t\t\t\}/g)).toHaveLength(2);
  });

  it('center_site: handle_errors 502 / 503 / 504 → the SPA\'s index.html (200) and robots `Disallow: /`, with the SPA\'s headers; never the static page', () => {
    const errors = snippet('center_site').split('handle_errors 502 503 504 {')[1]!;
    expect(errors).toContain('@centerSiteDown vars ecms_upstream center');
    expect(errors).toMatch(/root \* \{args\[2\]\}\n\t+header Cache-Control "no-cache"\n\t+rewrite \* \/index\.html\n\t+file_server \{\n\t+status 200\n/);
    expect(errors).toContain('import robots_disallow');
    expect(errors).not.toMatch(/\{args\[5\]\}|site-fallback/);
    // the SPA's CSP, as common.caddy's `?` default gives the SPA's pages (error routes run without it)
    expect(errors).toContain(`Content-Security-Policy "${COMMON_SPA_CSP}"`);
    expect(COMMON_SPA_CSP).toBe(SPA_CSP);
    for (const h of ['Strict-Transport-Security "max-age=31536000"', 'X-Content-Type-Options "nosniff"', 'X-Frame-Options "DENY"', 'Referrer-Policy "strict-origin"', '-Server']) {
      expect(errors).toContain(h);
    }
  });

  it('/files/t<id>/… is the file_server (uploaded images only, immutable, sandboxed): the centers\' media path', () => {
    const files = snippet('files');
    const re = new RegExp(/path_regexp media (\S+)/.exec(files)![1]!);
    const sha = 'ab'.repeat(32);
    for (const p of [`/t7/ab/${sha}-640.webp`, `/t12345/9f/${sha}-og.jpg`, `/p/ab/${sha}-1280.png`]) expect(re.test(p), p).toBe(true);
    for (const p of ['/t7/ab/evil.svg', '/t7/ab/page.html', '/t7/.hidden.png', '/t7/ab/', '/t7/../p/x.png']) expect(re.test(p), p).toBe(false);
    expect(files).toContain('header Content-Security-Policy "default-src \'none\'; sandbox"');
    expect(files).toContain('header Cache-Control "public, max-age=31536000, immutable"');
  });
});

// ── a real Caddy ──

/** A production web build in miniature: what Caddy and ecms-site serve. */
interface Fixture {
  dir: string;
  web: string;
  files: string;
  downloads: string;
  index: Buffer;
}
const SHA = 'c0'.repeat(32);
function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-center-'));
  const fx = { dir, web: join(dir, 'web'), files: join(dir, 'files'), downloads: join(dir, 'downloads') } as Fixture;
  for (const d of ['boot', 'media', 'i18n/core', 'brand']) mkdirSync(join(fx.web, d), { recursive: true });
  mkdirSync(fx.downloads);
  // the SPA's index.html as the production build writes it (a long one: compressed answers are compared too)
  const index = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>ECMS Pro</title><base href="/">' +
    '<link rel="stylesheet" href="styles-4SWBHYHM.css" media="print" onload="this.media=\'all\'"><script src="boot/prefs.js"></script></head>' +
    `<body><ecms-root></ecms-root>${'<!-- ecms -->'.repeat(80)}<script src="main-44L3RM36.js" type="module"></script></body></html>\n`;
  writeFileSync(join(fx.web, 'index.html'), index);
  fx.index = Buffer.from(index);
  for (const n of ['main-44L3RM36.js', 'chunk-Bt0fa-qj.js', 'styles-4SWBHYHM.css', 'boot/prefs.js', 'i18n/core/ar.json', 'site.css', 'site.js', 'site-0a1b2c3d.js', 'center.css', 'favicon.ico',
    'brand/logo.svg', 'media/rubik-arabic-wght-normal-3Z32PKGB.woff2', 'media/ibm-plex-sans-arabic-arabic-400-normal-Bq2UfQ1x.woff2']) {
    writeFileSync(join(fx.web, n), `/* ${n} */`);
  }
  // uploaded media: the platform's p/<aa>/ and a center's t<id>/<aa>/ (docs/SAAS-DESIGN.md §6), and what is never served
  mkdirSync(join(fx.files, 'p/ab'), { recursive: true });
  mkdirSync(join(fx.files, 't7/ab'), { recursive: true });
  writeFileSync(join(fx.files, `p/ab/${SHA}-640.webp`), 'RIFF....WEBPVP8 p');
  writeFileSync(join(fx.files, `t7/ab/${SHA}-640.webp`), 'RIFF....WEBPVP8 t7');
  writeFileSync(join(fx.files, `t7/ab/${SHA}-og.jpg`), '\xff\xd8\xff t7');
  writeFileSync(join(fx.files, 't7/ab/evil.svg'), '<svg onload="alert(1)"/>');
  writeFileSync(join(fx.files, 't7/ab/page.html'), '<script>alert(1)</script>');
  writeFileSync(join(fx.files, 't7/.hidden.png'), 'x');
  return fx;
}

/** A center page as S2's renderer answers it (the contract headers: its own CSP, revalidate, weak ETag). */
const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests";
const FACADE_CSP = `${SITE_CSP}; frame-src https://www.youtube-nocookie.com https://www.google.com`;
function page(host: string, path: string, etag: string): CenterAnswer {
  return {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', ETag: etag, 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': path === '/contact' ? FACADE_CSP : SITE_CSP,
    },
    body: `<!doctype html><html lang="ar"><title>center</title><main data-host="${host}" data-path="${path}">${'مجموعات '.repeat(60)}</main>`,
  };
}

/**
 * S2's renderer, as the seam sees it (apps/api/src/site/center-seam.ts): an unpublished center (null → the fallback),
 * a published one (pub.…, and its verified custom domain school.example.com), a locked one (its 503 page), and one
 * whose renderer throws (the fallback again).
 */
const centerSeen: { host: string; path: string; search: string }[] = [];
const centerHandler: CenterSiteHandler = {
  async answer(req) {
    centerSeen.push({ host: req.host, path: req.path, search: req.search });
    if (req.host.startsWith('throws.')) throw new Error('render exploded');
    if (req.host.startsWith('locked.')) {
      return {
        status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '3600', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Content-Security-Policy': SITE_CSP },
        body: '<!doctype html><title>غير متاح</title><p>الموقع غير متاح حاليًا</p>',
      };
    }
    if (req.host !== 'pub.ecms.localhost' && req.host !== 'school.example.com') return null;
    if (!matchesAnyPath(SITE_PATHS, req.path)) return null;
    if (req.path === '/robots.txt') return { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: `User-agent: *\nAllow: /\n\nSitemap: https://${req.host}/sitemap.xml\n` };
    if (req.path === '/sitemap.xml') return { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8' }, body: '<?xml version="1.0"?><urlset></urlset>' };
    if (req.path.startsWith('/p/missing')) {
      return { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store', 'Content-Security-Policy': SITE_CSP }, body: '<p>404</p>' };
    }
    const etag = 'W/"center-1"';
    if (req.ifNoneMatch === etag) return { status: 304, headers: { ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' }, body: '' };
    return page(req.host, req.path, etag);
  },
};

const EMPTY: SiteSource = {
  epoch: async () => 1,
  load: async () => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [] }),
  tenantExists: async () => false,
  searchHelp: async () => [],
};

/** The real ecms-site request handler (server.ts, the seam and its fallback) on its own port; what reached it. */
interface Site {
  server: Server;
  port: number;
  seen: { host: string; url: string; headers: IncomingHttpHeaders }[];
}
async function realSite(fx: Fixture, port = 0): Promise<Site> {
  const store = new SiteStore(EMPTY);
  await store.reload();
  const handler = createSiteHandler({
    store, html: new HtmlCache(1024 * 1024), payloads: new PayloadCache(), assets: loadWebAssets(fx.web), siteKey: null, platformHost: 'ecms.localhost',
    tenantBaseDomain: 'ecms.localhost', production: true, devWebPort: 0, devStatic: null,
    limits: { signin: new WindowLimiter(50, 60_000), search: new WindowLimiter(50, 60_000) }, log: () => undefined, center: centerHandler,
    // SEO-A: the IndexNow key file on every host
    indexNowKey: INDEXNOW_TEST_KEY,
  });
  const s: Site = { server: undefined as unknown as Server, port: 0, seen: [] };
  s.server = createServer((req, res) => {
    s.seen.push({ host: String(req.headers.host), url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  await new Promise<void>((ok) => s.server.listen(port, '127.0.0.1', ok));
  s.port = (s.server.address() as { port: number }).port;
  return s;
}

/** An ecms-site that fails, by Host: its own 500, its own 502, a plain 503 (no web build), its 503 page, its 404 page, a hang, a reset. */
async function brokenSite(): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    const host = String(req.headers.host).split('.')[0];
    res.setHeader('X-ECMS-Renderer', 'site');
    switch (host) {
      case 'e500': return void res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Internal Server Error');
      case 'e502': return void res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end('<p>bad gateway</p>');
      case 'plain503': return void res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30' }).end('ECMS Pro');
      case 'locked': return void res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '3600', 'X-Robots-Tag': 'noindex' }).end('<p>locked</p>');
      case 'missing': return void res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' }).end('<p>404</p>');
      case 'hang': return; // never answers
      case 'reset': return void req.socket.destroy();
      default: return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<p>ok</p>');
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, port: (server.address() as { port: number }).port };
}

/** The API: health, the draft preview (its own sandbox headers, as preview.controller.ts sends them), anything else echoed. */
const apiSeen: { host: string; url: string }[] = [];
async function apiStandIn(): Promise<{ server: Server; port: number }> {
  const server = createServer((req, res) => {
    apiSeen.push({ host: String(req.headers.host), url: req.url ?? '' });
    if (req.url?.startsWith('/__preview/')) {
      res.setHeader('Content-Security-Policy', "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'");
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Cache-Control', 'no-store');
      if (req.url.startsWith('/__preview/own')) res.setHeader('X-Robots-Tag', 'noindex');
      return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<p>preview ${req.headers.host}${req.url}</p>`);
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(req.url === '/api/public/health' ? '{"ok":true}' : `{"path":"${req.url}"}`);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, port: (server.address() as { port: number }).port };
}

/** The headers a page's caching and security depend on. */
const KEY_HEADERS = ['content-type', 'cache-control', 'content-security-policy', 'x-frame-options', 'referrer-policy', 'strict-transport-security', 'x-content-type-options', 'x-robots-tag'];
const keyHeaders = (r: Reply) => Object.fromEntries(KEY_HEADERS.map((h) => [h, r.headers[h]]));

/** Today's SPA answer, as Caddy's `(spa)` gives it (and as every fallback must give it again). */
function expectSpa(r: Reply, fx: Fixture, what: string): void {
  expect(r.status, what).toBe(200);
  expect(r.raw.equals(fx.index), `${what}: the SPA's index.html, byte for byte`).toBe(true);
  expect(r.headers['content-type'], what).toBe('text/html; charset=utf-8');
  expect(r.headers['cache-control'], what).toBe('no-cache');
  expect(r.headers['content-security-policy'], what).toBe(SPA_CSP);
  expect(r.headers['x-frame-options'], what).toBe('DENY');
  expect(r.headers['referrer-policy'], what).toBe('strict-origin');
  expect(r.headers['strict-transport-security'], what).toBe('max-age=31536000');
  expect(r.headers['x-content-type-options'], what).toBe('nosniff');
  expect(r.headers['server'], what).toBeUndefined();
}

/** The unpublished center (uidemo), a published one, its custom domain. */
const UNPUBLISHED = 'uidemo.ecms.localhost';
/** SEO-A: the IndexNow key the spec's ecms-site serves (`/<key>.txt` on every host) */
const INDEXNOW_TEST_KEY = '0123456789abcdef0123456789abcdef';
const PUBLISHED = 'pub.ecms.localhost';
const CUSTOM = 'school.example.com';
/** One concrete path per SITE_PATHS pattern (robots.txt apart: not the SPA's). */
const SITE_SAMPLES = SITE_PATHS.map((p) => sample(p));
/** Paths that are never a site page: the SPA's own (CENTER_SPA_ROOT_PATHS and every top-level route) and the build's files. */
const SPA_SAMPLES = [...new Set([...CENTER_SPA_ROOT_PATHS.map(sample), ...spaRoutePaths().filter((p) => p !== '/' && p !== '/design'), '/admin/login', '/m/student/5', '/print/receipt/9'])];

describe.skipIf(!CADDY)('center hosts on a real Caddy: center (the switch off) and center_site (the switch on), both from the committed file', { timeout: 60_000 }, () => {
  let fx: Fixture;
  let api: { server: Server; port: number };
  let site: Site;
  let broken: { server: Server; port: number };
  const running: ChildProcess[] = [];
  /** port of each Caddy: off = `center` (Release 0); on = center_site → the real ecms-site; broken / down = failing ecms-sites */
  const caddy = { off: 0, on: 0, broken: 0, down: 0 };
  const dirs = { off: '', on: '', broken: '', down: '' };

  beforeAll(async () => {
    fx = makeFixture();
    api = await apiStandIn();
    site = await realSite(fx);
    broken = await brokenSite();
    const start = async (name: keyof typeof caddy, centers: 'center' | 'center_site', sitePort: number, apiPort = api.port) => {
      const [port, admin] = [await freePort(), await freePort()];
      const dir = join(fx.dir, name);
      const conf = localCaddyfile(CADDYFILE, { port, admin, api: apiPort, site: sitePort, web: fx.web, files: fx.files, downloads: fx.downloads, dir, centers });
      const r = await runCaddy(dir, conf, port, admin, UNPUBLISHED);
      running.push(r.proc);
      caddy[name] = port;
      dirs[name] = dir;
    };
    await start('off', 'center', site.port);
    await start('on', 'center_site', site.port);
    await start('broken', 'center_site', broken.port);
    // ecms-site AND the API down: the fail-open is the site's only, an API error stays a plain 502
    await start('down', 'center_site', await freePort(), await freePort());
  }, 60_000);

  afterAll(async () => {
    for (const p of running) p.kill('SIGTERM');
    for (const s of [api?.server, site?.server, broken?.server]) await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok()));
    if (fx?.dir) rmSync(fx.dir, { recursive: true, force: true });
  });

  it('the routing table, per path, for a center\'s slug host and a custom domain: SITE_PATHS → ecms-site, everything else as before', async () => {
    site.seen.length = 0;
    apiSeen.length = 0;
    const who = (r: Reply): string => {
      if (r.headers['x-ecms-renderer'] === 'site') return 'ecms-site';
      if (r.body.startsWith('{"path":') || r.body.startsWith('<p>preview')) return 'api';
      if (r.raw.equals(fx.index)) return 'spa';
      if (r.headers['content-security-policy'] === "default-src 'none'; sandbox") return 'files';
      if (r.status === 404 && r.body === '') return '404';
      return `file ${r.headers['content-type']}`;
    };
    for (const host of [UNPUBLISHED, CUSTOM]) {
      const table: Record<string, string> = {};
      for (const path of [...SITE_SAMPLES, ...SPA_SAMPLES, ...CENTER_NEVER_SITE_PATHS.map(sample), '/main-44L3RM36.js', '/chunk-GONEaway.js', '/index.html', '/coursesX', '/about/', '/__siteX']) {
        table[path] = who(await get(caddy.on, host, path));
      }
      for (const p of SITE_SAMPLES) expect(table[p], `${host}${p}`).toBe('ecms-site');
      for (const p of SPA_SAMPLES) expect(table[p], `${host}${p}`).toBe('spa');
      expect(table['/api/probe']).toBe('api');
      expect(table['/__preview/probe']).toBe('api');
      expect(table['/files/probe']).toBe('files'); // a miss: the plain 404 of /files/*, sandboxed
      expect(table['/__site/probe']).toBe('404');
      expect(table['/downloads/probe']).toBe('404');
      for (const p of ['/media/probe', '/i18n/probe', '/boot/probe', '/brand/probe', '/chunk-GONEaway.js', '/index.html', '/coursesX', '/about/', '/__siteX']) {
        expect(table[p], `${host}${p}`).toBe('spa'); // no such file: the SPA's index.html, as before
      }
      for (const p of ['/site.css', '/site.js', '/center.css', '/favicon.ico', '/main-44L3RM36.js']) expect(table[p], `${host}${p}`).toMatch(/^file /);
    }
    // the disjointness at the Caddy level: ecms-site saw SITE_PATHS only, with the Host kept; the API the API's
    expect(site.seen.length).toBeGreaterThan(0);
    for (const s of site.seen) {
      expect(matchesAnyPath(SITE_PATHS, s.url.split('?')[0]!), s.url).toBe(true);
      expect([UNPUBLISHED, CUSTOM]).toContain(s.host);
      expect(s.headers['x-forwarded-for']).toBe('127.0.0.1');
    }
    expect(apiSeen.map((s) => s.url).sort()).toEqual(['/__preview/probe', '/__preview/probe', '/api/probe', '/api/probe']);
    // the platform host is untouched by the center switch (its own state, as committed: Phase 7's marketing host, whose
    // console paths 308 to the console's own host — the SPA under /admin in platform_site)
    expect((await get(caddy.on, 'ecms.localhost', '/')).headers['x-ecms-renderer']).toBe('site');
    const adminLogin = await get(caddy.on, 'ecms.localhost', '/admin/login');
    if (COMMITTED_PLATFORM === 'platform_marketing') expect(adminLogin.headers['location']).toBe('https://admin.ecms.localhost/login');
    else expect(adminLogin.raw.equals(fx.index)).toBe(true);
    expect((await get(caddy.on, 'ecms.localhost', '/m/tenant')).status).toBe(308);
  });

  it('the switch on, a center without a published site answers byte for byte as before — also when its renderer throws', async () => {
    for (const host of [UNPUBLISHED, 'throws.ecms.localhost']) {
      for (const path of [...SITE_SAMPLES.filter((p) => p !== '/robots.txt' && p !== '/sitemap.xml'), ...SPA_SAMPLES, '/main-44L3RM36.js', '/site.js', '/boot/prefs.js', '/files/t7/ab/missing.webp']) {
        const [before, after] = [await get(caddy.off, host, path), await get(caddy.on, host, path)];
        expect(after.status, `${host}${path}`).toBe(before.status);
        expect(after.raw.equals(before.raw), `${host}${path}: identical bytes`).toBe(true);
        expect(keyHeaders(after), `${host}${path}`).toEqual(keyHeaders(before));
      }
      // compressed too (Caddy encodes ecms-site's answer as it encodes its own file)
      const [gzBefore, gzAfter] = [await get(caddy.off, host, '/', 'GET', { 'Accept-Encoding': 'gzip' }), await get(caddy.on, host, '/', 'GET', { 'Accept-Encoding': 'gzip' })];
      expect(gzAfter.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(gzAfter.raw).equals(gunzipSync(gzBefore.raw))).toBe(true);
      // a HEAD as before
      const head = await get(caddy.on, host, '/', 'HEAD');
      expect(head.status).toBe(200);
      expect(head.raw.length).toBe(0);
      // robots.txt: ecms-site's own for an unpublished center — nothing is indexed, as before
      const [rb, ra] = [await get(caddy.off, host, '/robots.txt'), await get(caddy.on, host, '/robots.txt')];
      expect(rb.body).toBe('User-agent: *\nDisallow: /');
      expect(ra.body.trimEnd()).toBe(rb.body);
      expect(ra.headers['content-type']).toBe(rb.headers['content-type']);
      expectSpa(await get(caddy.on, host, '/'), fx, `${host}/`);
      // SEO-A: and no sitemap (the switch off answered the SPA's index.html under that name: never one now)
      const sm = await get(caddy.on, host, '/sitemap.xml');
      expect([sm.status, sm.headers['cache-control'], sm.headers['x-robots-tag']], `${host}/sitemap.xml`).toEqual([404, 'no-store', 'noindex']);
    }
  });

  it('SEO-A: the IndexNow key file reaches ecms-site on every center host with the switch on; any other such path is the SPA as before', async () => {
    for (const host of [UNPUBLISHED, PUBLISHED, 'school.example.com']) {
      const r = await get(caddy.on, host, `/${INDEXNOW_TEST_KEY}.txt`);
      expect([r.status, r.body, r.headers['content-type']], host).toEqual([200, INDEXNOW_TEST_KEY, 'text/plain; charset=utf-8']);
      // the switch off: the SPA (Release 0 had no key file)
      expect((await get(caddy.off, host, `/${INDEXNOW_TEST_KEY}.txt`)).headers['content-type'], host).toMatch(/^text\/html/);
      // another such path: the SPA's index.html, byte for byte the switch-off answer
      const [before, after] = [await get(caddy.off, host, '/abcdefgh-ijkl.txt'), await get(caddy.on, host, '/abcdefgh-ijkl.txt')];
      expect([after.status, after.raw.equals(before.raw)], host).toEqual([before.status, true]);
    }
    // a short or nested name never leaves the SPA's rules (the pattern is @ecms/shared INDEXNOW_KEY_RE's, at the root)
    const re = new RegExp(/@indexNowKey path_regexp indexNowKey (\S+)$/m.exec(CENTER_SNIPPET)![1]!);
    for (const p of ['/robots.txt', '/abc.txt', '/learn/0123456789abcdef.txt', '/0123456789abcdef.txt/x']) expect(re.test(p), p).toBe(false);
    for (const p of [`/${INDEXNOW_TEST_KEY}.txt`, '/a-b-c-d-e.txt', `/${'k'.repeat(128)}.txt`]) expect(re.test(p), p).toBe(true);
    expect(re.test(`/${'k'.repeat(129)}.txt`)).toBe(false);
  });

  it('the switch on, a center without a published site: odd paths and long links answer as before too', async () => {
    // what a crawler, a scanner or a long campaign link sends: never anything but the switch-off answer for such a center
    const long = `/?utm_source=facebook&fbclid=${'IwAR'.repeat(560)}`; // a 2 KB+ landing link
    for (const path of [long, `/en?${'x'.repeat(2100)}`, '//', '//courses', '/./', '/en/..', '/%2e/', '/COURSES', '/Courses/', '/courses/%2e%2e/api/x',
      '/p/..%2f..%2fapi%2fwebsite%2fstatus', '/p/%2e%2e', '/courses//x', '/en//', '/about;x=1', '/%2Fevil.example/']) {
      const [before, after] = [await get(caddy.off, UNPUBLISHED, path), await get(caddy.on, UNPUBLISHED, path)];
      expect(after.status, path).toBe(before.status);
      expect(after.raw.equals(before.raw), `${path}: identical bytes`).toBe(true);
    }
  });

  it('FAIL-OPEN: ecms-site down → every site path of a center answers the SPA\'s index.html as before (after the 2 s retry), robots `Disallow: /`', async () => {
    const before = await get(caddy.off, UNPUBLISHED, '/');
    const answers = await Promise.all(SITE_SAMPLES.map(async (path) => ({ path, r: await get(caddy.down, UNPUBLISHED, path) })));
    for (const { path, r } of answers) {
      expect(r.ms, path).toBeGreaterThanOrEqual(1900); // lb_try_duration: a restart is waited for
      expect(r.ms, path).toBeLessThan(5000);
      if (path === '/robots.txt') {
        expect(r.status).toBe(200);
        expect(r.body).toBe('User-agent: *\nDisallow: /');
        expect(r.headers['content-type']).toBe('text/plain; charset=utf-8');
        continue;
      }
      expectSpa(r, fx, path);
      expect(r.raw.equals(before.raw), `${path}: what the center answered before`).toBe(true);
      expect(r.headers['x-ecms-renderer'], path).toBeUndefined();
      // never the platform's static fallback page
      expect(r.body, path).not.toContain('الموقع غير متاح مؤقتًا');
    }
    // a custom domain alike; a HEAD too
    expectSpa(await get(caddy.down, CUSTOM, '/'), fx, `${CUSTOM}/`);
    const head = await get(caddy.down, UNPUBLISHED, '/', 'HEAD');
    expect(head.status).toBe(200);
    // the staff paths never depend on ecms-site: at once
    for (const path of ['/admin/login', '/login', '/pos', '/kiosk', '/r/x']) {
      const r = await get(caddy.down, UNPUBLISHED, path);
      expect(r.raw.equals(fx.index), path).toBe(true);
      expect(r.ms, path).toBeLessThan(1000);
    }
    // the API down is no site failure: a plain 502, never the SPA (as before)
    for (const path of ['/api/public/health', '/__preview/x']) {
      const r = await get(caddy.down, UNPUBLISHED, path);
      expect(r.status, path).toBe(502);
      expect(r.body, path).toBe('');
    }
  }, 30_000);

  it('FAIL-OPEN: ecms-site broken — its 500, its own 502, a plain 503, a hang (504 after 5 s), a reset — the SPA\'s index.html; its 503 and 404 pages pass', async () => {
    const t0 = Date.now();
    const [e500, e502, plain503, hang, reset, robots500, locked, missing] = await Promise.all([
      get(caddy.broken, 'e500.ecms.localhost', '/'), get(caddy.broken, 'e502.ecms.localhost', '/courses'), get(caddy.broken, 'plain503.ecms.localhost', '/'),
      get(caddy.broken, 'hang.ecms.localhost', '/'), get(caddy.broken, 'reset.ecms.localhost', '/about'), get(caddy.broken, 'e500.ecms.localhost', '/robots.txt'),
      get(caddy.broken, 'locked.ecms.localhost', '/'), get(caddy.broken, 'missing.ecms.localhost', '/p/x'),
    ]);
    for (const [name, r] of [['500', e500], ['its own 502', e502], ['a plain 503', plain503], ['a hang', hang], ['a reset', reset]] as const) expectSpa(r, fx, name);
    expect(hang.ms).toBeGreaterThanOrEqual(4900); // response_header_timeout 5s
    expect(hang.ms).toBeLessThan(8000);
    expect(e500.ms).toBeLessThan(1000);
    expect(robots500.body).toBe('User-agent: *\nDisallow: /');
    // ecms-site's deliberate answers: a locked center's 503 page (Retry-After), a published site's 404 page
    expect(locked.status).toBe(503);
    expect(locked.body).toBe('<p>locked</p>');
    expect(locked.headers['retry-after']).toBe('3600');
    expect(locked.headers['x-ecms-renderer']).toBe('site');
    expect(missing.status).toBe(404);
    expect(missing.body).toBe('<p>404</p>');
    expect(missing.headers['x-robots-tag']).toBe('noindex');
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 20_000);

  it('FAIL-OPEN: ecms-site stopped under a running Caddy → the SPA\'s index.html; started again → its answers again', async () => {
    const own = await realSite(fx);
    const [port, admin] = [await freePort(), await freePort()];
    const dir = join(fx.dir, 'stop');
    const r = await runCaddy(dir, localCaddyfile(CADDYFILE, { port, admin, api: api.port, site: own.port, web: fx.web, files: fx.files, downloads: fx.downloads, dir, centers: 'center_site' }), port, admin, UNPUBLISHED);
    running.push(r.proc);
    const up = await get(port, UNPUBLISHED, '/');
    expect(up.headers['x-ecms-renderer']).toBe('site');
    expect(up.raw.equals(fx.index)).toBe(true);
    expect((await get(port, PUBLISHED, '/')).body).toContain('data-path="/"');
    await new Promise<void>((ok) => own.server.close(() => ok()));
    for (const host of [UNPUBLISHED, PUBLISHED]) {
      const down = await get(port, host, '/');
      expectSpa(down, fx, `${host}/ with ecms-site stopped`);
      expect(down.headers['x-ecms-renderer']).toBeUndefined();
    }
    const again = await realSite(fx, own.port);
    try {
      await waitFor(async () => (await get(port, PUBLISHED, '/')).headers['x-ecms-renderer'] === 'site');
      expect((await get(port, PUBLISHED, '/')).body).toContain('data-path="/"');
    } finally {
      await new Promise<void>((ok) => again.server.close(() => ok()));
    }
  }, 30_000);

  it('a published center (and its verified custom domain): ecms-site\'s pages with ITS CSP, caching and robots; the SPA keeps the SPA\'s', async () => {
    centerSeen.length = 0;
    for (const host of [PUBLISHED, CUSTOM]) {
      const home = await get(caddy.on, host, '/');
      expect(home.status).toBe(200);
      expect(home.body).toContain(`data-host="${host}" data-path="/"`);
      expect(home.headers['x-ecms-renderer']).toBe('site');
      expect(home.headers['content-security-policy']).toBe(SITE_CSP); // script-src 'self': the marketing pages' policy
      expect(home.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(home.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
      expect(home.headers['etag']).toBe('W/"center-1"');
      expect(home.headers['x-frame-options']).toBe('DENY'); // Caddy's default: the site sets none
      expect(home.headers['strict-transport-security']).toBe('max-age=31536000');
      expect(home.headers['x-content-type-options']).toBe('nosniff');
      // the click-to-load map / video: the page's own frame-src, never replaced
      expect((await get(caddy.on, host, '/contact')).headers['content-security-policy']).toBe(FACADE_CSP);
      // revalidation: the weak ETag passes both ways (compressed too)
      expect((await get(caddy.on, host, '/', 'GET', { 'If-None-Match': 'W/"center-1"' })).status).toBe(304);
      const gz = await get(caddy.on, host, '/courses', 'GET', { 'Accept-Encoding': 'gzip' });
      expect(gz.headers['content-encoding']).toBe('gzip');
      expect(gz.headers['etag']).toBe('W/"center-1"');
      expect(gunzipSync(gz.raw).toString()).toContain('data-path="/courses"');
      expect((await get(caddy.on, host, '/courses', 'GET', { 'Accept-Encoding': 'gzip', 'If-None-Match': 'W/"center-1"' })).status).toBe(304);
      // its 404 page, robots.txt and sitemap.xml are its own
      const missing = await get(caddy.on, host, '/p/missing');
      expect(missing.status).toBe(404);
      expect(missing.headers['x-robots-tag']).toBe('noindex');
      expect((await get(caddy.on, host, '/robots.txt')).body).toBe(`User-agent: *\nAllow: /\n\nSitemap: https://${host}/sitemap.xml\n`);
      expect((await get(caddy.on, host, '/sitemap.xml')).headers['content-type']).toBe('application/xml; charset=utf-8');
      // the query reaches it; a POST gets its own 405 (the inquiry form posts to the API)
      await get(caddy.on, host, '/courses?grade=3&utm_source=fb');
      expect((await get(caddy.on, host, '/contact', 'POST')).status).toBe(405);
      // the staff entry and the SPA's paths on the same host: the SPA, with the SPA's CSP
      for (const path of ['/admin', '/admin/login', '/login', '/pos', '/r/tok']) {
        const spa = await get(caddy.on, host, path);
        expect(spa.raw.equals(fx.index), `${host}${path}`).toBe(true);
        expect(spa.headers['content-security-policy']).toBe(SPA_CSP);
        expect(spa.headers['x-ecms-renderer']).toBeUndefined();
      }
    }
    expect(centerSeen).toContainEqual({ host: CUSTOM, path: '/courses', search: 'grade=3&utm_source=fb' });
    expect(centerSeen.filter((s) => s.host === CUSTOM).length).toBeGreaterThan(5);
  });

  it('a locked center: ecms-site\'s 503 page passes through (Retry-After, noindex, its texts)', async () => {
    const r = await get(caddy.on, 'locked.ecms.localhost', '/');
    expect(r.status).toBe(503);
    expect(r.body).toContain('الموقع غير متاح حاليًا');
    expect(r.headers['retry-after']).toBe('3600');
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(r.headers['content-security-policy']).toBe(SITE_CSP);
    // its staff still sign in: /admin is the SPA's
    expect((await get(caddy.on, 'locked.ecms.localhost', '/admin/login')).raw.equals(fx.index)).toBe(true);
  });

  it('caching: hashed assets and the site\'s versioned bundles immutable; HTML and unversioned files revalidated', async () => {
    const cc = async (path: string, port = caddy.on) => (await get(port, PUBLISHED, path)).headers['cache-control'];
    for (const path of ['/main-44L3RM36.js', '/chunk-Bt0fa-qj.js', '/media/rubik-arabic-wght-normal-3Z32PKGB.woff2', '/media/ibm-plex-sans-arabic-arabic-400-normal-Bq2UfQ1x.woff2',
      '/center.css?v=0a1b2c3d', '/site.js?v=0a1b2c3d']) {
      expect(await cc(path), path).toBe('public, max-age=31536000, immutable');
    }
    for (const path of ['/center.css', '/site.js', '/boot/prefs.js', '/i18n/core/ar.json', '/admin/login', '/center.css?x=1']) expect(await cc(path), path).toBe('no-cache');
    // what the switch changes off the site paths, and nothing else: the versioned bundles (the SPA loads neither)
    expect(await cc('/center.css?v=0a1b2c3d', caddy.off)).toBe('no-cache');
    expect((await get(caddy.on, PUBLISHED, '/center.css?v=0a1b2c3d')).body).toBe('/* center.css */');
    // a bundle that is not there: the SPA's fallback as before, never immutable
    expect(await cc('/nope.css?v=1')).toBe('no-cache');
    // P7-Q: site.js under its content's address (scripts/site-bundles.mjs) — the file, immutable; one that is not there is
    // never cached (the SPA's index.html, revalidated)
    expect(await cc('/site-0a1b2c3d.js')).toBe('public, max-age=31536000, immutable');
    expect((await get(caddy.on, PUBLISHED, '/site-0a1b2c3d.js')).body).toBe('/* site-0a1b2c3d.js */');
    expect(await cc('/site-99999999.js')).toBe('no-cache');
  });

  it('/__preview/* on center hosts → the API (the center\'s Host), its sandbox kept, noindex, never in the access log — the switch off too', async () => {
    // the builder's live preview and its share links (docs/OPS.md §4.7: they worked with the switch off already) run on
    // the center's own host in BOTH states: never the SPA's index.html with `frame-ancestors 'none'`
    for (const state of ['off', 'on'] as const) {
      apiSeen.length = 0;
      for (const host of [UNPUBLISHED, PUBLISHED, CUSTOM]) {
        const r = await get(caddy[state], host, '/__preview/tok-center-1');
        expect(r.body, `${state} ${host}`).toBe(`<p>preview ${host}/__preview/tok-center-1</p>`);
        expect(r.raw.equals(fx.index)).toBe(false);
        expect(r.headers['x-robots-tag']).toBe('noindex, nofollow');
        expect(r.headers['content-security-policy']).toMatch(/^sandbox /);
        expect(r.headers['content-security-policy']).not.toContain("frame-ancestors 'none'");
        expect(r.headers['x-frame-options']).toBe('SAMEORIGIN');
        expect(r.headers['cache-control']).toBe('no-store');
        expect(r.headers['x-ecms-renderer']).toBeUndefined();
        expect((await get(caddy[state], host, '/__preview/own')).headers['x-robots-tag']).toBe('noindex');
      }
      expect(apiSeen.map((s) => s.host), state).toEqual([UNPUBLISHED, UNPUBLISHED, PUBLISHED, PUBLISHED, CUSTOM, CUSTOM]);
      // the sandboxed frame (an opaque origin) loads the fonts in CORS mode
      expect((await get(caddy[state], PUBLISHED, '/media/ibm-plex-sans-arabic-arabic-400-normal-Bq2UfQ1x.woff2')).headers['access-control-allow-origin'], state).toBe('*');
      await get(caddy[state], PUBLISHED, '/admin/preview-log-marker');
      const log = () => readFileSync(join(dirs[state], 'access.log'), 'utf8');
      await waitFor(async () => log().includes('preview-log-marker'));
      expect(log(), state).not.toContain('tok-center-1');
    }
  });

  it('/__site/* is 404 on every center host, both states, and never reaches ecms-site', async () => {
    site.seen.length = 0;
    for (const port of [caddy.off, caddy.on]) {
      for (const host of [UNPUBLISHED, PUBLISHED, CUSTOM]) {
        for (const method of ['GET', 'POST', 'HEAD']) {
          for (const path of ['/__site/purge', '/__site/health', '/__SITE/purge', '/%5F%5Fsite/purge', '/__site%2Fpurge', '/./__site/purge', '/__site/..', '/__site/purge/..', '/x/../__site/..', '/__site']) {
            expect((await get(port, host, path, method)).status, `${method} ${host}${path}`).toBe(404);
          }
        }
      }
    }
    expect(site.seen.filter((s) => /(^|\/)__site(\/|$)/i.test(decodeURIComponent(s.url)))).toEqual([]);
  });

  it('/files/t<id>/…: the centers\' media — images only, immutable, sandboxed, on every host; anything else a plain uncached 404', async () => {
    for (const port of [caddy.off, caddy.on]) {
      for (const host of [UNPUBLISHED, PUBLISHED, CUSTOM, 'ecms.localhost']) {
        for (const [path, type] of [[`/files/t7/ab/${SHA}-640.webp`, 'image/webp'], [`/files/t7/ab/${SHA}-og.jpg`, 'image/jpeg'], [`/files/p/ab/${SHA}-640.webp`, 'image/webp']]) {
          const r = await get(port, host, path!);
          expect(r.status, `${host}${path}`).toBe(200);
          expect(r.headers['content-type']).toBe(type);
          expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
          expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
          expect(r.headers['x-content-type-options']).toBe('nosniff');
        }
        for (const path of ['/files/t7/ab/evil.svg', '/files/t7/ab/page.html', '/files/t7/.hidden.png', '/files/t7/ab/', '/files/t7', `/files/t8/ab/${SHA}-640.webp`]) {
          const r = await get(port, host, path);
          expect(r.status, `${host}${path}`).toBe(404);
          expect(r.headers['cache-control'], `${host}${path}`).toBe('no-store');
          expect(r.raw.equals(fx.index), `${host}${path}`).toBe(false);
        }
      }
    }
  });

  it('adapted: center_site is Release 0\'s center plus the site route, the preview, /files/*, the bundles — nothing else changed', () => {
    const r0 = adapt(join(fx.dir, 'adapt-r0'), readFileSync(join(__dirname, 'fixtures/Caddyfile.release0'), 'utf8'));
    // both states from the committed file, whatever word it ships; the committed file routes exactly as its word's state
    const on = adapt(join(fx.dir, 'adapt-on'), withCenters(CADDYFILE, 'center_site'));
    const off = adapt(join(fx.dir, 'adapt-off'), withCenters(CADDYFILE, 'center'));
    const shipped = adapt(join(fx.dir, 'adapt-shipped'), CADDYFILE);
    const its = COMMITTED_CENTERS === 'center_site' ? on : off;
    for (const host of [null, 'ecms.tadreb.live', 'www.ecms.tadreb.live']) expect(hostRoutes(shipped, host), host ?? 'centers').toEqual(hostRoutes(its, host));
    expect(hostRoutes(shipped, null, true)).toEqual(hostRoutes(its, null, true));
    expect(hostRoutes(on, null)).not.toEqual(hostRoutes(off, null));
    // rules that change no answer of Release 0's paths (caddy.spec.ts compares the switch-off state the same way)
    const unchanged = ['"path":["/__site/*"]', '"name":"siteInternalAsSent"', '"name":"tokenReferer"',
      // Phase 4 (Q4-B2): /portal is a path Release 0 never had (caddy.spec.ts checks them present now, absent then)
      '"/portal/*"', '"/portal/login*"', '"name":"portalLoginReferer"',
      // Phase 5: the SPA's CSP pair (one per state of ECMS_MEDIA_ORIGIN), checked apart below
      ...SPA_HEADER_MARKERS,
      // Phase 8: the app's well-known files — never matching while ECMS_APP_LINKS_DIR is unset (caddy.spec.ts checks them)
      APP_LINKS_MARKER];
    // SEO-A: the IndexNow key file's route (to ecms-site, before the site's)
    const added = ['"/sitemap.xml"', '"path":["/__preview/*"]', '"path":["/media/*"]', '"path":["/files/*"]', '"/center.css"', INDEXNOW_KEY_MARKER];
    // Phase 9: the learning CSP's routes never match while its origins are unset (here), and (spa) sits in the center's
    // own handle: compared as before Phase 9 (caddy-learning.spec.ts checks them)
    expect(hostRoutes(on, null).filter((l) => l.includes(LEARN_CSP_MARKER))).toHaveLength(12);
    // SEO-A: and the SPA's noindex (a header handler with a response matcher in its root route; caddy.spec.ts checks it)
    const center = withoutSpaNoindex(withApiBodyAsBefore(withoutCenterLearnCsp(hostRoutes(on, null))));
    for (const m of added) expect(center.join('\n'), m).toContain(m);
    expect(center.join('\n')).not.toContain('"path":["/robots.txt"]'); // the site's now
    // Phase 5: Meta's webhook out of the access log — a log rule inside the /api/* block (caddy.spec.ts checks it)
    // Phase 8 (P8-D): the desktop updater's /downloads/latest.json, rules inside the downloads block on a path Release 0
    // never had (caddy.spec.ts checks them present now, absent then)
    // Phase 9b (security review #7): protected playback's session paths out of the access log — a log rule inside the
    // /api/* block (caddy.spec.ts, caddy-learning.spec.ts check it)
    const noHook = (lines: string[]) => lines.filter((l) => !l.includes('"path":["/api/public/wa/hook/*"]') && !l.includes('"/latest.json"')
      && !l.includes('"path":["/api/portal/learn/play/*","/api/learning/play/*"]'));
    expect(noHook(withoutRoutes(center, [...unchanged, ...added]))).toEqual(withoutRoutes(hostRoutes(r0, null), [...unchanged, '"path":["/robots.txt"]']));
    expectSpaHeadersAsRelease0(hostRoutes(r0, null), center, 'centers');
    // the site route: SITE_PATHS, marked, to ecms-site, after every other rule but the SPA's catch-all
    const top = center.filter((l) => !l.startsWith(' '));
    const siteRoute = top.findIndex((l) => l.includes('"/sitemap.xml"'));
    expect(JSON.parse(top[siteRoute]!).match).toEqual([{ path: [...SITE_PATHS] }]);
    expect(siteRoute).toBe(top.length - 2);
    expect(center.join('\n')).toContain('{"ecms_upstream":"center","handler":"vars"}');
    // the platform and www: the same in both center states
    for (const host of ['ecms.tadreb.live', 'www.ecms.tadreb.live']) expect(hostRoutes(on, host)).toEqual(hostRoutes(off, host));
    expect(hostRoutes(off, null, true)).toEqual([]); // the switch off: no error route on the centers
    const errors = hostRoutes(on, null, true).join('\n');
    expect(errors).toContain('{"vars":{"ecms_upstream":["center"]}}');
    expect(errors).toContain('"uri":"/index.html"');
    expect(errors).toContain('"status_code":200');
    expect(errors).toContain('"body":"User-agent: *\\nDisallow: /"');
    expect(errors).not.toContain('site-fallback');
  });
});

describe('docs/OPS.md: the center-site switch is documented where the specs say', () => {
  it('§4.7 names the switch, the pre-flight and the way back; §12.5 is the runbook', () => {
    const ops = readFileSync(join(ROOT, 'docs/OPS.md'), 'utf8');
    const switchSection = ops.slice(ops.indexOf('### 4.7 '), ops.indexOf('## 5. '));
    expect(switchSection).toContain('(centers) {');
    expect(switchSection).toContain('import prod center_site');
    // its `(centers)` block shows the word production runs, and it names the backup that is the way back
    expect(switchSection).toMatch(new RegExp(`\\(centers\\) \\{\\n\\timport prod ${COMMITTED_CENTERS}\\b`));
    expect(switchSection).toContain('--rollback Caddyfile.bak-20261011223054');
    expect(switchSection).toContain('center-sites');
    expect(switchSection).toContain('deploy-caddy.sh --rollback');
    const runbook = ops.slice(ops.indexOf('### 12.5 '));
    for (const words of ['fail-open', 'site_settings.enabled', 'Caddy first', '/admin', 'desktop']) expect(runbook, words).toContain(words);
    expect(spawnSync('grep', ['-c', 'center_site', join(ROOT, 'docs/OPS.md')], { encoding: 'utf8' }).stdout.trim()).not.toBe('0');
  });
});
