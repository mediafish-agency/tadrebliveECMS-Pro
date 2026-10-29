/**
 * ecms-site's HTTP handler (src/site/server.ts) over an in-memory snapshot source: GET / HEAD only, `X-ECMS-Renderer`
 * on every answer, real statuses, trailing slashes, cms_redirects, /signin (no open redirect), the HTML LRU key rules
 * (tracking and unknown query keys never grow it; query-dependent answers never stored), weak ETags and 304s, the purge
 * guard (loopback, no proxy headers, the HKDF site key), the SPA-index fallback for other hosts — and the pieces behind
 * it: the snapshot builder, the caches, the limiter and the site key.
 */
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { deriveSiteKey, renderPlatformPage } from '../../src/site-kit/api.js';
import { siteKeyMatches } from '../../src/site-kit/site-key.js';
import type { WebAssets } from '../../src/site/assets.js';
import { fontUrl, spaIndexResponse } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache, PAYLOAD_MAX_BYTES, etagMatches, htmlCacheKey, weakEtag } from '../../src/site/cache.js';
import { SITE_QUERY_TIMEOUT_MS, SITE_SESSION_OPTIONS, siteUrlConfig } from '../../src/site/db.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { clientIp, createSiteServer, isInternalCaller, parseQuery, trackingQuery } from '../../src/site/server.js';
import { SiteStore, buildSnapshot, type SiteData, type SiteSource } from '../../src/site/store.js';
import { docOf, l, showcaseSections } from './fixtures.js';

const HOST = 'ecms.tadreb.live';
const SECRET = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA='; // bytes 1…32
const KEY = deriveSiteKey(SECRET);
const SPA = Buffer.from('<!doctype html><title>ECMS Pro</title><app-root></app-root>');

/* ------------------------------------------------------------------ the in-memory platform DB */

const hero = showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;
const leadForm = showcaseSections().find((s) => s.type === 'lead-form' && s.variant === 'card')!;

function data(epoch: number): SiteData {
  const row = (id: number, slug: string, kind: string, sections: unknown[], langs = ['ar', 'en']) =>
    ({ id, slug, kind, title: l(slug, slug), langs, legalVersion: null, doc: docOf(sections), publishedAt: new Date('2026-10-08T10:00:00Z') });
  return {
    epoch,
    pages: [
      row(1, 'home', 'home', [hero]), row(2, 'pricing', 'pricing', [hero]), row(3, 'demo', 'demo', [leadForm]), row(4, 'about', 'about', [hero], ['ar']),
      row(5, '404', 'system_404', [hero]), { ...row(6, 'broken', 'standard', [hero]), doc: { sections: 'nope', seo: 7 } },
    ],
    globals: [{ key: 'nav', published: { items: [{ label: l('الأسعار', 'Pricing'), href: '/pricing' }], cta: null } }],
    posts: [{
      id: 1, kind: 'help', slug: 'print-receipt', categoryId: 10, title: l('طباعة الإيصال', 'Printing a receipt'), excerpt: l('', ''), body: l('نص', 'Text'),
      coverMediaId: null, authorName: null, tags: [], seo: null, langs: ['ar', 'en'], publishedAt: '2026-10-01T10:00:00Z', updatedAt: null, featured: false,
    },
    // 13 blog posts: two pages of 12
    ...Array.from({ length: 13 }, (_, i) => ({
      id: 100 + i, kind: 'blog', slug: `post-${i}`, categoryId: null, title: l(`مقال ${i}`, `Post ${i}`), excerpt: l('', ''), body: l('نص', 'Text'),
      coverMediaId: null, authorName: null, tags: ['أخبار'], seo: null, langs: ['ar', 'en'], publishedAt: '2026-10-01T10:00:00Z', updatedAt: null, featured: false,
    }))],
    categories: [
      { id: 10, kind: 'help', slug: 'reception', name: l('شاشة الاستقبال', 'Reception'), description: l('', ''), icon: 'monitor', sort: 1 },
      { id: 11, kind: 'help', slug: 'arabic-only', name: l('قسم عربي', ''), description: l('', ''), icon: 'monitor', sort: 2 },
    ],
    redirects: [
      { fromPath: '/old-pricing', toPath: '/pricing', code: 301 }, { fromPath: '/promo', toPath: '/p/spring', code: 302 },
      // a moved help article (same category, another one gone) and blog post: the automatic 301s of cms/links.ts movePost
      { fromPath: '/help/reception/old-receipt', toPath: '/help/reception/print-receipt', code: 301 },
      { fromPath: '/en/help/gone-category/print-receipt', toPath: '/en/help/reception/print-receipt', code: 301 }, { fromPath: '/blog/old-post', toPath: '/blog/post-1', code: 301 },
      { fromPath: '/evil', toPath: '//evil.com', code: 301 }, { fromPath: '/js', toPath: 'javascript:alert(1)', code: 301 }, { fromPath: '/bad-code', toPath: '/x', code: 307 },
    ],
    media: [],
    plans: [{ code: 'standard', name: l('الباقة الاحترافية', 'Professional'), tagline: l('', ''), features: [], highlight: true, trialDays: 14, period: null, amountGross: null, currency: null }],
    settings: [{ key: 'signup', value: { ...DEFAULT_PLATFORM_SETTINGS.signup, mode: 'assisted' } }],
  };
}

class MemorySource implements SiteSource {
  epochNow = 1;
  loads = 0;
  searches = 0;
  async epoch() { return this.epochNow; }
  async load() { this.loads++; return data(this.epochNow); }
  async tenantExists(slug: string) {
    if (slug === 'dbdown') throw new Error('Query read timeout');
    return slug === 'nour';
  }
  async searchHelp(q: string) { this.searches++; return q.includes('إيصال') ? [1] : []; }
}

/* ------------------------------------------------------------------ the server */

const source = new MemorySource();
const store = new SiteStore(source);
const html = new HtmlCache(8 * 1024 * 1024);
const logs: { level: string; msg: string }[] = [];
const assets: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: SPA, dir: null };
const server = createSiteServer({
  store, html, payloads: new PayloadCache(), assets, siteKey: KEY, platformHost: HOST, tenantBaseDomain: HOST, production: true, devWebPort: 4300, devStatic: null,
  limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: (level, msg) => logs.push({ level, msg }),
});
let port = 0;

interface Res { status: number; headers: IncomingHttpHeaders; body: string }
function call(path: string, o: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Res> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { Host: o.host ?? HOST, ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    req.end(o.body);
  });
}

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('ecms-site before the first snapshot', () => {
  it('answers 503 (with the renderer header) until the platform DB was read', async () => {
    const r = await call('/');
    expect(r.status).toBe(503);
    expect(r.headers['x-ecms-renderer']).toBe('site');
    expect(r.headers['retry-after']).toBe('10');
    expect((await call('/__site/health')).status).toBe(503);
    await store.reload();
  });
});

describe('ecms-site routes', () => {
  it('renders the platform pages with the full header set', async () => {
    const r = await call('/');
    expect(r.status).toBe(200);
    expect(r.headers['x-ecms-renderer']).toBe('site');
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    // SEO-A: a cached, indexable page may sit a minute at the edge (Cloudflare); the browser revalidates every time
    expect(r.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=600');
    expect(r.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("script-src 'self';");
    expect(r.headers['etag']).toMatch(/^W\/"[A-Za-z0-9_-]{27}"$/);
    expect(r.body).toContain('<link rel="canonical" href="https://ecms.tadreb.live/">');
    expect(r.body).toContain('<link rel="stylesheet" href="/site.css?v=11111111">');
    expect((await call('/en')).body).toContain('<html lang="en" dir="ltr">');
    expect((await call('/pricing')).status).toBe(200);
  });

  it('HEAD answers the headers without a body; anything but GET / HEAD is 405', async () => {
    const get = await call('/pricing');
    const head = await call('/pricing', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    expect(head.headers['content-length']).toBe(get.headers['content-length']);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const r = await call('/', { method, body: method === 'POST' ? 'x=1' : undefined });
      expect(r.status, method).toBe(405);
      expect(r.headers['allow']).toBe('GET, HEAD');
      expect(r.headers['x-ecms-renderer']).toBe('site');
    }
  });

  it('real 404s (editable page when published), never a cached one; not offered in a language = 404', async () => {
    const r = await call('/no-such-page');
    expect(r.status).toBe(404);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(r.body).toContain('data-section-id'); // the published system_404 page (its hero)
    expect((await call('/en/about')).status).toBe(404); // about is Arabic only
    expect((await call('/about')).status).toBe(200);
    const before = html.size;
    for (let i = 0; i < 20; i++) await call(`/random-${i}`);
    expect(html.size).toBe(before);
  });

  it('normalizes trailing slashes with a 301 that keeps the query; refuses odd paths', async () => {
    const r = await call('/pricing/?utm_source=x');
    expect(r.status).toBe(301);
    expect(r.headers['location']).toBe('/pricing?utm_source=x');
    expect((await call('/en/')).headers['location']).toBe('/en');
    for (const p of ['//evil.com', '/a//b', '/%2e%2e/x', '/x%2fy', '/./pricing', '/a\\b']) {
      const x = await call(p);
      expect(x.status, p).toBe(404);
      expect(x.headers['location'], p).toBeUndefined();
    }
  });

  it('applies cms_redirects (301 / 302) and drops unsafe ones', async () => {
    expect(await call('/old-pricing').then((r) => [r.status, r.headers['location']])).toEqual([301, '/pricing']);
    expect(await call('/promo').then((r) => [r.status, r.headers['location'], r.headers['cache-control']])).toEqual([302, '/p/spring', 'no-store']);
    for (const p of ['/evil', '/js', '/bad-code']) expect((await call(p)).status, p).toBe(404);
  });

  it('Phase 11: a moved help article or blog post answers its 301 at the old path (content first, then cms_redirects)', async () => {
    expect(await call('/help/reception/old-receipt').then((r) => [r.status, r.headers['location']])).toEqual([301, '/help/reception/print-receipt']);
    expect(await call('/en/help/gone-category/print-receipt').then((r) => [r.status, r.headers['location']])).toEqual([301, '/en/help/reception/print-receipt']);
    expect(await call('/blog/old-post').then((r) => [r.status, r.headers['location']])).toEqual([301, '/blog/post-1']);
    expect((await call('/help/reception/print-receipt')).status).toBe(200);
    for (const p of ['/help/reception/nothing', '/help/gone-category/print-receipt', '/blog/nothing']) expect((await call(p)).status, p).toBe(404);
  });

  it('/signin redirects only to an existing center’s own sign-in page — never an open redirect', async () => {
    const ok = await call('/signin?center=nour');
    expect(ok.status).toBe(302);
    expect(ok.headers['location']).toBe('https://nour.ecms.tadreb.live/admin/login');
    expect(ok.headers['cache-control']).toBe('no-store');
    expect((await call('/signin?center=https%3A%2F%2Fnour.ecms.tadreb.live%2Fx')).headers['location']).toBe('https://nour.ecms.tadreb.live/admin/login');
    for (const [q, text] of [['nobody', 'لا يوجد مركز'], ['evil.com', 'هذا الرابط غير صحيح'], ['https%3A%2F%2Fevil.com', 'هذا الرابط غير صحيح'], ['nour.evil.com', 'هذا الرابط غير صحيح'], ['', 'أدخل رابط مركزك']] as const) {
      const r = await call(`/signin?center=${q}`);
      expect(r.status, q).toBe(200);
      expect(r.headers['location'], q).toBeUndefined();
      expect(r.body, q).toContain(text);
      expect(r.headers['cache-control'], q).toBe('no-store');
    }
    expect((await call('/signin?find=1')).body).toContain('data-find-center');
    // the DB not answering is never «no such center»
    const down = await call('/signin?center=dbdown', { headers: { 'X-Forwarded-For': '203.0.113.70' } });
    expect([down.status, down.headers['location'], down.headers['cache-control']]).toEqual([200, undefined, 'no-store']);
    expect(down.body).toContain('تعذّر البحث عن مركزك الآن');
    expect(down.body).not.toContain('لا يوجد مركز');
  });

  it('rate-limits /signin lookups and help searches per client (Caddy’s last X-Forwarded-For entry)', async () => {
    const xff = (ip: string) => ({ 'X-Forwarded-For': `9.9.9.9, ${ip}` });
    for (let i = 0; i < 5; i++) expect((await call('/signin?center=nobody', { headers: xff('203.0.113.50') })).body).not.toContain('محاولات كثيرة');
    expect((await call('/signin?center=nobody', { headers: xff('203.0.113.50') })).body).toContain('محاولات كثيرة');
    expect((await call('/signin?center=nobody', { headers: xff('203.0.113.51') })).body).not.toContain('محاولات كثيرة');
  });

  it('help search runs on the server, never cached; short queries are not sent to the DB', async () => {
    const n = source.searches;
    const r = await call(`/help?q=${encodeURIComponent('الإيصال')}`, { headers: { 'X-Forwarded-For': '203.0.113.60' } });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-robots-tag']).toBe('noindex');
    expect(r.body).toContain('href="/help/reception/print-receipt"');
    expect((await call('/help?q=a', { headers: { 'X-Forwarded-For': '203.0.113.60' } })).body).toContain('اكتب حرفين على الأقل');
    expect(source.searches).toBe(n + 1);
    expect((await call('/help/reception/print-receipt')).status).toBe(200);
    expect((await call('/help/reception/nope')).status).toBe(404);
    expect((await call('/help/reception/print-receipt/extra')).status).toBe(404);
    expect((await call('/help/arabic-only')).status).toBe(200);
    expect((await call('/en/help/arabic-only')).status).toBe(404); // no English name: no English page
  });

  it('the no-JS lead form result (?sent=1) is rendered, never stored', async () => {
    const r = await call('/demo?sent=1');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toMatch(/data-form-success tabindex="-1">/);
    expect((await call('/demo?error=rate_limited')).body).toContain('أرسلت طلبات كثيرة');
    expect((await call('/demo')).headers['cache-control']).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=600');
  });

  it('a lead form page keeps the landing campaign for its no-JS post: hidden fields, never stored', async () => {
    const r = await call('/demo?utm_source=fb&utm_campaign=%22%3E%3Cb%3E&gclid=g1&zzz=1');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toContain('<input type="hidden" name="utm_source" value="fb">');
    expect(r.body).toContain('<input type="hidden" name="utm_campaign" value="&quot;&gt;&lt;b&gt;">');
    expect(r.body).toContain('<input type="hidden" name="gclid" value="g1">');
    expect(r.body).not.toContain('name="zzz"');
    // a page without a lead form ignores them (cached as usual)
    const p = await call('/pricing?utm_source=fb');
    expect(p.headers['cache-control']).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=600');
    expect(p.body).not.toContain('name="utm_source"');
    expect((await call('/demo')).body).not.toContain('name="utm_source"');
  });

  it('robots.txt, sitemap.xml and security.txt', async () => {
    const robots = await call('/robots.txt');
    expect(robots.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(robots.body).toContain('Disallow: /admin\nDisallow: /signup\nDisallow: /download\nDisallow: /downloads\nDisallow: /app\nDisallow: /api\nDisallow: /__preview');
    const sm = await call('/sitemap.xml');
    expect(sm.headers['content-type']).toBe('application/xml; charset=utf-8');
    expect(sm.body).toContain('<loc>https://ecms.tadreb.live/pricing</loc>');
    expect((await call('/.well-known/security.txt')).body).toContain('Expires: ');
  });

  it('SEO-A: /llms.txt and /site.webmanifest from the snapshot, cached per epoch like the sitemap', async () => {
    const llms = await call('/llms.txt');
    expect([llms.status, llms.headers['content-type']]).toEqual([200, 'text/plain; charset=utf-8']);
    expect(llms.body).toMatch(/^# ECMS Pro\n/);
    expect(llms.body).toContain('https://ecms.tadreb.live/pricing');
    const again = await call('/llms.txt', { headers: { 'If-None-Match': String(llms.headers['etag']) } });
    expect(again.status).toBe(304);
    const m = await call('/site.webmanifest');
    expect([m.status, m.headers['content-type']]).toEqual([200, 'application/manifest+json; charset=utf-8']);
    expect(JSON.parse(m.body)).toMatchObject({ name: 'ECMS Pro', start_url: '/' });
  });

  it('another host gets the SPA index bytes as they are: no-cache, no CSP header (Phase 3 fallback)', async () => {
    const r = await call('/', { host: 'nour.ecms.tadreb.live' });
    expect(r.status).toBe(200);
    expect(r.body).toBe(SPA.toString('utf8'));
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['content-security-policy']).toBeUndefined();
    expect(r.headers['x-ecms-renderer']).toBe('site');
    // SEO-A: the SPA is never indexed (Caddy's own SPA answers carry the same header: spa.caddy spa_noindex)
    expect(r.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect((await call('/robots.txt', { host: 'nour.ecms.tadreb.live' })).body).toBe('User-agent: *\nDisallow: /\n');
    // SEO-A: and it has no sitemap (never the SPA's index.html under that name)
    const sm = await call('/sitemap.xml', { host: 'nour.ecms.tadreb.live' });
    expect([sm.status, sm.headers['cache-control'], sm.body]).toEqual([404, 'no-store', 'Not Found']);
    expect(spaIndexResponse({ ...assets, spaIndex: null }).status).toBe(503);
  });

  it('a page that fails as a whole answers the 500 page, and the failure is logged', async () => {
    const page = store.snapshot!.pagesByPath.get('/broken')!;
    expect(page.doc.sections).toEqual([]); // an unreadable stored document renders empty, never throws
    (page as { doc: unknown }).doc = null;
    const r = await call('/broken');
    expect(r.status).toBe(500);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toContain('حدث خطأ');
    expect(logs.some((x) => x.msg === 'site_render_failed')).toBe(true);
  });
});

describe('the HTML cache', () => {
  it('ignores tracking and unknown query keys: one entry, one ETag, 304 on revalidation', async () => {
    html.clear();
    const a = await call('/pricing');
    const sizeAfterFirst = html.size;
    const queries = ['utm_source=fb&utm_campaign=x', 'fbclid=abc', 'gclid=1', 'zzz=1', ...Array.from({ length: 40 }, (_, i) => `r${i}=${Math.random()}`)];
    for (const q of queries) {
      const r = await call(`/pricing?${q}`);
      expect(r.headers['etag'], q).toBe(a.headers['etag']);
    }
    expect(html.size).toBe(sizeAfterFirst);
    const revalidate = await call('/pricing?utm_source=x', { headers: { 'If-None-Match': a.headers['etag']! } });
    expect(revalidate.status).toBe(304);
    expect(revalidate.body).toBe('');
    expect(revalidate.headers['x-ecms-renderer']).toBe('site');
    expect((await call('/pricing', { headers: { 'If-None-Match': 'W/"other"' } })).status).toBe(200);
  });

  it('keys by host (normalized in production), language, path, allowlisted query and epoch', async () => {
    html.clear();
    await call('/');
    await call('/', { host: 'ECMS.tadreb.live:443' });
    expect(html.size).toBe(1);
    await call('/en');
    await call('/blog?page=2');
    await call('/blog?page=abc');
    await call('/blog');
    expect(html.size).toBe(4);
    expect(htmlCacheKey('h', 'ar', '/blog', { page: '2', utm_source: 'x', z: '1' }, ['page'], 7)).toBe('h|ar|/blog|page=2|7');
  });

  it('a blog page past the last one is a 404 that is never stored; a tag is one entry however it is encoded', async () => {
    html.clear();
    const two = await call('/blog?page=2');
    expect(two.status).toBe(200);
    expect(two.body).toContain('<link rel="canonical" href="https://ecms.tadreb.live/blog?page=2">');
    const before = html.size;
    for (let n = 3; n < 40; n++) {
      const r = await call(`/blog?page=${n}`);
      expect(r.status, String(n)).toBe(404);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['etag']).toBeUndefined();
    }
    expect(html.size).toBe(before);
    const canonical = encodeURIComponent('أخبار');
    const a = await call(`/blog/tag/${canonical}`);
    expect(a.status).toBe(200);
    for (const spelling of [canonical.toLowerCase(), canonical.replace('%D8%A3', '%d8%A3')]) {
      const r = await call(`/blog/tag/${spelling}`);
      expect(r.headers['etag'], spelling).toBe(a.headers['etag']);
    }
    expect(html.size).toBe(before + 1);
    const empty = await call('/blog/tag/nothing');
    expect([empty.status, empty.headers['cache-control']]).toEqual([404, 'no-store']);
    expect(html.size).toBe(before + 1);
  });
});

describe('the purge endpoint /__site/*', () => {
  const purge = (body: unknown, headers: Record<string, string> = {}) =>
    call('/__site/purge', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ECMS-Site-Key': KEY, ...headers }, body: JSON.stringify(body) });

  it('refuses a missing or wrong key, and anything that came through a proxy', async () => {
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': '' })).status).toBe(403);
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': `${KEY}x` })).status).toBe(403);
    expect((await purge({ scope: 'platform', epoch: 1 }, { 'X-ECMS-Site-Key': deriveSiteKey(Buffer.alloc(32, 7).toString('base64')) })).status).toBe(403);
    for (const h of [{ 'X-Forwarded-For': '127.0.0.1' }, { 'X-Forwarded-For': '' }, { Via: '1.1 caddy' }, { Forwarded: 'for=127.0.0.1' }, { 'X-Real-IP': '127.0.0.1' }, { 'X-Real-IP': '' }] as Record<string, string>[]) {
      const r = await purge({ scope: 'platform', epoch: 1 }, h);
      expect(r.status, JSON.stringify(h)).toBe(404);
      expect(r.headers['x-ecms-renderer']).toBe('site');
    }
    expect((await call('/__site/purge', { headers: { 'X-ECMS-Site-Key': KEY } })).status).toBe(405);
    expect((await call('/__site/nope')).status).toBe(404);
    expect((await purge({ scope: 'platform', epoch: -1 })).status).toBe(400);
    expect((await purge({ scope: 'tenant 5', epoch: 1 })).status).toBe(400);
    expect((await call('/__site/purge', { method: 'POST', headers: { 'X-ECMS-Site-Key': KEY }, body: 'x'.repeat(5000) })).status).toBe(400);
  });

  it('with the key: re-reads until the epoch is reached, then evicts the HTML', async () => {
    await call('/');
    expect(html.size).toBeGreaterThan(0);
    const loads = source.loads;
    source.epochNow = 2;
    const r = await purge({ scope: 'platform', epoch: 2 });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true, epoch: 2 });
    expect(source.loads).toBe(loads + 1);
    expect(html.size).toBe(0);
    // already there: nothing re-read
    expect((await purge({ scope: 'platform', epoch: 1 })).status).toBe(200);
    expect(source.loads).toBe(loads + 1);
    // an epoch the DB never reaches: 503 after a bounded wait (the 15 s poll still applies)
    expect((await purge({ scope: 'platform', epoch: 99 })).status).toBe(503);
    expect((await purge({ scope: 't:12', epoch: 3 })).status).toBe(200);
  });

  it('SEO-A: a center\'s purge evicts only that center\'s pages; a platform purge only the platform\'s', async () => {
    const entry = { status: 200, headers: {}, body: Buffer.from('x'), etag: 'W/"x"' };
    await call('/');
    await call('/pricing');
    const platformKeys = html.size;
    expect(platformKeys).toBeGreaterThan(0);
    // two centers' entries as center-handler.ts keys them in production (`c|t<id>|<origin>|v…`), t1 beside t12
    for (const k of ['c|t12|https://a.ecms.tadreb.live|v3:|robots', 'c|t12|https://a.ecms.tadreb.live|v3:|ar|/|', 'c|t1|https://b.ecms.tadreb.live|v1:|robots', 'c|t13|https://c.example|v1:|robots']) html.set(k, entry);
    expect(html.size).toBe(platformKeys + 4);
    expect((await purge({ scope: 't:12', epoch: 4 })).status).toBe(200);
    expect(html.size).toBe(platformKeys + 2);
    expect(html.get('c|t1|https://b.ecms.tadreb.live|v1:|robots')).toBeDefined();
    expect(html.get('c|t13|https://c.example|v1:|robots')).toBeDefined();
    // the platform's epoch moves: its pages go, the centers' stay (they never read the platform's snapshot)
    source.epochNow = 3;
    expect((await purge({ scope: 'platform', epoch: 3 })).status).toBe(200);
    expect(html.size).toBe(2);
    expect(html.get('c|t1|https://b.ecms.tadreb.live|v1:|robots')).toBeDefined();
    html.clear();
  });

  it('a center\'s purge (t:<id>) also reaches the center handler\'s own caches (its hosts: the status / access)', async () => {
    const purged: number[] = [];
    const s2 = createSiteServer({
      store, html: new HtmlCache(1024 * 1024), payloads: new PayloadCache(), assets, siteKey: KEY, platformHost: HOST, tenantBaseDomain: HOST, production: true,
      devWebPort: 4300, devStatic: null, limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: () => undefined,
      center: { answer: async () => null, purge: (id) => void purged.push(id) },
    });
    await new Promise<void>((r) => s2.listen(0, '127.0.0.1', () => r()));
    try {
      const status = await new Promise<number>((done, fail) => {
        const q = request({ host: '127.0.0.1', port: (s2.address() as AddressInfo).port, path: '/__site/purge', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ECMS-Site-Key': KEY } }, (res) => {
          res.resume();
          res.on('end', () => done(res.statusCode ?? 0));
        });
        q.on('error', fail);
        q.end(JSON.stringify({ scope: 't:12', epoch: 3 }));
      });
      expect(status).toBe(200);
      expect(purged).toEqual([12]);
    } finally {
      await new Promise<void>((r) => s2.close(() => r()));
    }
  });

  it('health answers details only with the key', async () => {
    const plain = JSON.parse((await call('/__site/health')).body);
    expect(plain).toEqual({ ok: true, renderer: 'site' });
    const full = JSON.parse((await call('/__site/health', { headers: { 'X-ECMS-Site-Key': KEY } })).body);
    expect(full.epoch).toBe(source.epochNow);
    expect(full.html).toBeDefined();
  });
});

describe('pieces behind the server', () => {
  it('the DB session is read-only and no statement waits long (server and client side)', () => {
    expect(SITE_SESSION_OPTIONS).toContain('default_transaction_read_only=on');
    expect(SITE_SESSION_OPTIONS).toMatch(/statement_timeout=\d+/);
    expect(SITE_SESSION_OPTIONS).toMatch(/lock_timeout=\d+/);
    expect(SITE_QUERY_TIMEOUT_MS).toBeGreaterThan(5000);
    expect(SITE_QUERY_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it('SITE_DATABASE_URL: an `options` in the URL is merged with the session settings, never replaces them', () => {
    const plain = siteUrlConfig('postgres://ecms_site_ro:pw%2Fx@db.example:5432/ecms_platform?sslmode=require');
    expect(plain).toEqual({ connectionString: 'postgres://ecms_site_ro:pw%2Fx@db.example:5432/ecms_platform?sslmode=require', options: SITE_SESSION_OPTIONS });
    const fallback = siteUrlConfig('postgres://ecms_app:pw@db.example:5432/ecms_platform?options=-c%20default_transaction_read_only%3Don%20-c%20statement_timeout%3D9000&sslmode=require');
    expect(fallback.connectionString).toBe('postgres://ecms_app:pw@db.example:5432/ecms_platform?sslmode=require');
    // the URL's settings first, ours last: ours win (statement_timeout=5000 after the URL's 9000)
    expect(fallback.options).toBe(`-c default_transaction_read_only=on -c statement_timeout=9000 ${SITE_SESSION_OPTIONS}`);
    expect(fallback.options.lastIndexOf('statement_timeout=5000')).toBeGreaterThan(fallback.options.indexOf('statement_timeout=9000'));
  });

  it('site key: the API’s HKDF derivation (empty salt, info ecms:site-key), compared in constant time', () => {
    expect(KEY).toBe('5n_2mpMq5MCheSaXfWXFZAtRlIT2NwBCPOwXE5OVDE0');
    // the vector shared with the API's cms/site-key.ts siteKeyFrom() (its tokens.spec secret: 32 bytes of 7)
    expect(deriveSiteKey(Buffer.alloc(32, 7).toString('base64'))).toBe('06nGWvLkUJi3hQYxiu_vCSe3H27eSvihxK499mQRzL0');
    expect(() => deriveSiteKey('c2hvcnQ=')).toThrow();
    expect(siteKeyMatches(KEY, KEY)).toBe(true);
    expect(siteKeyMatches(KEY.slice(1), KEY)).toBe(false);
    expect(siteKeyMatches([KEY], KEY)).toBe(false);
    expect(siteKeyMatches(KEY, null)).toBe(false);
  });

  it('internal callers: loopback without proxy headers; the client IP is Caddy’s last X-Forwarded-For entry', () => {
    const req = (addr: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress: addr }, headers }) as never;
    expect(isInternalCaller(req('127.0.0.1'))).toBe(true);
    expect(isInternalCaller(req('::ffff:127.0.0.1'))).toBe(true);
    expect(isInternalCaller(req('10.0.0.5'))).toBe(false);
    expect(isInternalCaller(req('127.0.0.1', { via: '1.1 caddy' }))).toBe(false);
    expect(clientIp(req('127.0.0.1', { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIp(req('198.51.100.1', { 'x-forwarded-for': '6.6.6.6' }))).toBe('198.51.100.1');
    expect(parseQuery('utm_source=a&fbclid=b&gclid=c&utm_x=d&a=1&a=2&' + 'k'.repeat(50) + '=1')).toEqual({ a: '1' });
    expect(trackingQuery('utm_source=%20a%20&utm_source=b&utm_x=1&fbclid=' + 'f'.repeat(400) + '&gclid=&a=1')).toEqual({ utm_source: 'a', fbclid: 'f'.repeat(300) });
  });

  it('snapshot: a redirect row written outside the CMS hook is served in its WHATWG serialization (never a raw non-ASCII Location)', () => {
    const d = data(3);
    d.redirects = [
      { fromPath: '/مقال-قديم/', toPath: '/blog/مقال جديد', code: 301 },
      { fromPath: '/ext', toPath: 'https://Example.COM/دليل?x=1', code: 302 },
      { fromPath: '/dots', toPath: '/a/../pricing', code: 301 },
      { fromPath: '/escape', toPath: '/\\evil.com', code: 301 },
      { fromPath: '/already', toPath: '/%D9%85', code: 301 },
    ];
    const s = buildSnapshot(d);
    expect(Object.fromEntries(s.redirects)).toEqual({
      '/%D9%85%D9%82%D8%A7%D9%84-%D9%82%D8%AF%D9%8A%D9%85': { to: '/blog/%D9%85%D9%82%D8%A7%D9%84%20%D8%AC%D8%AF%D9%8A%D8%AF', code: 301 },
      '/ext': { to: 'https://example.com/%D8%AF%D9%84%D9%8A%D9%84?x=1', code: 302 },
      '/dots': { to: '/pricing', code: 301 },
      '/already': { to: '/%D9%85', code: 301 },
    });
    for (const { to } of s.redirects.values()) expect(to).toMatch(/^[\x21-\x7e]+$/);
  });

  it('snapshot: drops unknown kinds, unsafe redirects and bad rows; defaults the settings; groups plans', () => {
    const d = data(3);
    d.pages.push({ ...d.pages[0]!, id: 99, kind: 'weird' });
    d.media.push({ id: 5, mime: 'image/svg+xml', width: 1, height: 1, variants: [], ogVariant: null, alt: null, focal: null });
    d.plans.push({ ...d.plans[0]!, period: 'month', amountGross: '1140.00', currency: 'EGP' }, { ...d.plans[0]!, period: 'year', amountGross: 0, currency: 'EGP' });
    const s = buildSnapshot(d);
    expect(s.pages.map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...s.redirects.keys()].sort()).toEqual(['/blog/old-post', '/en/help/gone-category/print-receipt', '/help/reception/old-receipt', '/old-pricing', '/promo']);
    expect(s.media.size).toBe(0);
    expect(s.plans.plans).toHaveLength(1);
    expect(s.plans.plans[0]!.prices).toEqual([{ period: 'month', amountGross: 1140, currency: 'EGP' }]);
    expect(s.settings.signupMode).toBe('assisted');
    expect(s.settings.lifecycle).toEqual(DEFAULT_PLATFORM_SETTINGS.lifecycle);
    expect(s.settings.collect).toBe(false);
    expect(s.system404?.slug).toBe('404');
    expect(s.helpByPath.has('reception/print-receipt')).toBe(true);
  });

  it('snapshot: a published global of the wrong shape is reshaped, never a failure of every page', () => {
    const d = data(3);
    d.globals = [
      { key: 'nav', published: { items: 'oops', cta: { label: 7, href: '/x' } } },
      { key: 'footer', published: { columns: [{ title: null, links: { a: 1 } }, 'x'], legalLine: 3 } },
      { key: 'consent_texts', published: { version: 'two', title: 5 } },
      { key: 'announcement', published: { enabled: true, text: null, link: 'x', startsAt: 5 } },
      { key: 'contact', published: { phones: 'x', email: 9 } },
      { key: 'social', published: ['https://x.com'] },
      { key: 'seo_defaults', published: { titleTemplate: [], verification: 'x', ogImageMediaId: '1' } },
    ];
    const s = buildSnapshot(d);
    expect(s.globals.nav).toEqual({ items: [], cta: null });
    expect(s.globals.footer?.columns).toEqual([{ title: { ar: '', en: '' }, links: [] }]);
    expect(s.globals.consentTexts?.version).toBe(1);
    expect(s.globals.social).toBeNull();
    expect(s.globals.seoDefaults?.verification).toEqual({});
    const home = s.pagesByPath.get('/')!;
    for (const lang of ['ar', 'en'] as const) {
      const r = renderPlatformPage({
        lang, path: lang === 'ar' ? '/' : '/en', origin: 'https://ecms.tadreb.live', page: home, globals: s.globals, plans: s.plans, settings: s.settings, media: s.media,
        posts: s.posts, preview: false, csp: 'site',
      });
      expect(r.status).toBe(200);
    }
  });

  it('caches: weak ETags, the byte bound of the payload LRU, the per-payload cap', () => {
    const tag = weakEtag(Buffer.from('x'));
    expect(etagMatches(tag, tag)).toBe(true);
    expect(etagMatches(`"a", ${tag.slice(2)}`, tag)).toBe(true);
    expect(etagMatches('*', tag)).toBe(true);
    expect(etagMatches(undefined, tag)).toBe(false);
    const p = new PayloadCache<string>(1024);
    expect(p.set(1, 'a', 'x'.repeat(PAYLOAD_MAX_BYTES + 1))).toBe(false);
    for (let i = 0; i < 10; i++) p.set(i, 'v', 'x'.repeat(300));
    expect(p.bytes).toBeLessThanOrEqual(1024);
    const h = new HtmlCache(10_000);
    for (let i = 0; i < 50; i++) h.set(`k${i}`, { status: 200, headers: {}, body: Buffer.alloc(1000), etag: 'W/"x"' });
    expect(h.bytes).toBeLessThanOrEqual(10_000);
  });

  it('limiter: a fixed window per client, bounded in keys', () => {
    const lim = new WindowLimiter(2, 1000, 3);
    expect([lim.take('a', 0), lim.take('a', 1), lim.take('a', 2)]).toEqual([true, true, false]);
    expect(lim.take('a', 1001)).toBe(true);
    for (const k of ['b', 'c', 'd', 'e']) lim.take(k, 1002);
    expect((lim as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(3);
  });

  it('reads the preloaded font subsets from site.css', () => {
    const css = '@font-face{src:url("./media/rubik-arabic-wght-normal-3Z32PKGB.woff2") format("woff2")}@font-face{src:url(./media/rubik-latin-wght-normal-POJXRJOT.woff2)}';
    expect(fontUrl(css, 'arabic')).toBe('/media/rubik-arabic-wght-normal-3Z32PKGB.woff2');
    expect(fontUrl(css, 'latin')).toBe('/media/rubik-latin-wght-normal-POJXRJOT.woff2');
    expect(fontUrl('', 'latin')).toBeNull();
  });
});
