/**
 * SEO-A: the edge cache (the owner's decision: Cloudflare keeps the platform's HTML a minute; docs/OPS.md §4.9). Before a
 * shared cache may hold a page, the page must be the same for every visitor — the PROOF that ecms-site's platform HTML
 * never varies by a cookie or any request header, and that only such pages say `s-maxage`:
 *  1. statically: the renderer is pure (site-kit reads no request, no cookie, no env), and server.ts reads exactly these
 *     request headers — Host (the origin is fixed in production), If-None-Match (304s), X-Forwarded-For (the per-address
 *     limits of /help?q= and /signin?center=, both never stored), the loopback purge's key and proxy markers;
 *  2. dynamically: every page of the real seed, rendered by two fresh handlers for two very different visitors (cookies of
 *     a consented and of an anonymous visitor, languages, agents, addresses, referrers), is byte for byte the same;
 *  3. `s-maxage` only on a stored, indexable HTML 200 — never a page with tracking keys and a lead form, a noindex page,
 *     the preview, a 404, a 500, the find view or a search; the browser always revalidates (`max-age=0`).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SITE_EDGE_CACHE_CONTROL } from '@ecms/shared';
import { renderPreviewDocument } from '../../src/site-kit/api.js';
import { edgeCacheable } from '../../src/site/server.js';
import { GLOBALS, MEDIA, ORIGIN as FIXTURE_ORIGIN, SETTINGS, docOf, page, plans, showcaseSections } from './fixtures.js';
import { pathOf, readSitemap, startWorld, type World } from './seo-world.js';

const SRC = resolve(__dirname, '../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith('.ts') ? [join(dir, n)] : []));
/** Code without its comments (a comment may name a cookie). */
const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('1. statically: nothing a page renders reads the visitor', () => {
  it('site-kit reads no request, no header, no cookie, no env (its only other input, the clock, moves the copyright year and the announcement window)', () => {
    for (const f of files(join(SRC, 'site-kit'))) {
      const c = code(f);
      // (the word «cookie» itself is in the consent texts and youtube-nocookie: what matters is nothing READS one)
      expect(c, f).not.toMatch(/\breq\b|IncomingMessage|\.headers\b|getHeader|\.cookies?\b|parseCookie|process\.env/);
    }
  });

  it('server.ts reads only Host, If-None-Match, X-Forwarded-For, the purge key and the proxy markers', () => {
    const c = code(join(SRC, 'site/server.ts'));
    const read = new Set([...c.matchAll(/req\.headers(?:\.(\w+)|\[['"]([\w-]+)['"]\]|\[([A-Z_]+)\.toLowerCase\(\)\])/g)].map((m) => (m[1] ?? m[2] ?? m[3]!).toLowerCase()));
    // the only other read of the request's headers: the purge guard's proxy markers (below)
    expect([...c.matchAll(/req\.headers\b/g)].length).toBe([...c.matchAll(/req\.headers(?:\.\w+|\[)/g)].length + 1);
    expect([...read].sort()).toEqual(['host', 'if-none-match', 'site_key_header', 'x-forwarded-for'].sort());
    // the proxy markers of the purge guard (isInternalCaller) are named in one list
    expect(c).toContain("['x-forwarded-for', 'via', 'forwarded', 'x-real-ip'].every((name) => h[name] === undefined)");
    expect(c).not.toMatch(/cookie/i);
    // the origin pages name is fixed in production: the Host header only picks the platform from the centers
    expect(c).toContain("const originOf = (hostHeader: string): string => (d.production ? `https://${d.platformHost}` : `http://${hostHeader}`);");
    // the client address only feeds the limits of answers that are never stored
    expect([...c.matchAll(/clientIp\(req\)/g)].length).toBe(3); // /help?q=, /signin?center=, the center seam
  });
});

describe('2. dynamically: two very different visitors get the same bytes', () => {
  let a: World;
  let b: World;
  let paths: string[] = [];
  beforeAll(async () => {
    a = await startWorld();
    b = await startWorld();
    paths = readSitemap((await a.get('/sitemap.xml')).body).locs.map(pathOf);
    paths.push('/signin', '/blog?page=2', '/help/edge-arabic-articles', '/demo');
  });
  afterAll(async () => { await a.close(); await b.close(); });

  it('every cacheable page of the seed: same status, same body, same Cache-Control, no Vary on a cookie', async () => {
    const consented = {
      Cookie: 'ecms_consent=v2.11.1730000000; _ecms_cid=abc.123; _fbp=fb.1.2.3; ecms_rt=x', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': 'Mozilla/5.0 (iPhone)',
      'X-Forwarded-For': '41.33.1.1', Referer: 'https://www.facebook.com/', 'Accept-Encoding': 'gzip, br', 'Save-Data': 'on', DNT: '1',
    };
    const anonymous = { 'Accept-Language': 'ar-EG', 'User-Agent': 'Googlebot/2.1', 'X-Forwarded-For': '10.0.0.1', 'Sec-CH-UA-Mobile': '?0' };
    const differ: string[] = [];
    for (const path of paths) {
      const [x, y] = await Promise.all([a.get(path, consented), b.get(path, anonymous)]);
      if (x.status !== y.status || x.body !== y.body || x.headers['cache-control'] !== y.headers['cache-control'] || x.headers['etag'] !== y.headers['etag']) differ.push(path);
      if (x.headers['vary']) differ.push(`${path}: Vary ${x.headers['vary']}`);
    }
    expect(differ).toEqual([]);
    expect(paths.length).toBeGreaterThan(80);
  });
});

describe('3. who may sit in a shared cache', () => {
  let w: World;
  beforeAll(async () => { w = await startWorld(); });
  afterAll(() => w.close());

  it('a stored, indexable HTML 200 says s-maxage (first answer, cached answer and 304 alike)', async () => {
    const first = await w.get('/pricing');
    expect(first.headers['cache-control']).toBe(SITE_EDGE_CACHE_CONTROL);
    expect((await w.get('/pricing')).headers['cache-control']).toBe(SITE_EDGE_CACHE_CONTROL);
    const r304 = await w.get('/pricing', { 'If-None-Match': String(first.headers['etag']) });
    expect([r304.status, r304.headers['cache-control']]).toEqual([304, SITE_EDGE_CACHE_CONTROL]);
    expect(SITE_EDGE_CACHE_CONTROL).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=600');
  });

  it('never: tracking keys on a lead form, the no-JS result, noindex pages, the find view, a search, 404s, robots / sitemap / llms', async () => {
    const no = async (path: string, want: string) => expect((await w.get(path)).headers['cache-control'], path).toBe(want);
    await no('/demo?utm_source=fb', 'no-store');
    await no('/demo?sent=1', 'no-store');
    await no('/help?q=abc', 'no-store');
    await no('/signin?center=abc', 'no-store');
    await no('/no-such-page', 'no-store');
    await no('/blog?page=99', 'no-store');
    await no('/signin?find=1', 'public, max-age=0, must-revalidate');
    await no('/en/edge/half-english', 'public, max-age=0, must-revalidate');
    await no(`/blog/tag/${encodeURIComponent('أخبار')}`, 'public, max-age=0, must-revalidate');
    await no('/blog/edge-noindex', 'public, max-age=0, must-revalidate');
    for (const p of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/site.webmanifest']) await no(p, 'public, max-age=0, must-revalidate');
    // the landing pages (noindex by default)
    const landing = await w.get('/p/whatsapp-messages');
    if (landing.status === 200) expect(landing.headers['cache-control']).not.toContain('s-maxage');
  });

  it('the preview never; the rule itself: 200 + HTML + no X-Robots-Tag', () => {
    const r = renderPreviewDocument({
      lang: 'ar', path: '/', origin: FIXTURE_ORIGIN, page: page(docOf([showcaseSections()[0]!])), globals: GLOBALS, plans: plans(true), settings: SETTINGS, media: MEDIA, preview: true, csp: 'preview',
    });
    expect(r.headers['Cache-Control']).toBe('no-store');
    const html = { 'Content-Type': 'text/html; charset=utf-8' };
    expect(edgeCacheable({ status: 200, headers: html })).toBe(true);
    expect(edgeCacheable({ status: 200, headers: { ...html, 'X-Robots-Tag': 'noindex' } })).toBe(false);
    expect(edgeCacheable({ status: 404, headers: html })).toBe(false);
    expect(edgeCacheable({ status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8' } })).toBe(false);
  });
});
