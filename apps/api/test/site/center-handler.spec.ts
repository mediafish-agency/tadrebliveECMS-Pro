/**
 * ecms-site's center handler (S2; src/site/center-handler.ts) behind the lead's seam, with an in-memory CenterSource:
 * a published center's SITE_PATHS pages, views, robots and sitemap; null — the seam's fail-open SPA index — for an
 * unknown host, an unpublished or not-yet-active center, a payload it does not take, any other path and ANY failure;
 * the 404 page (a real 404, never stored) and the neutral 503 of a locked / suspended center; the HTML LRU per
 * snapshot version (random queries never grow it, query-dependent answers never stored), ETag / 304, the stamp
 * revalidation every 15 s and the purge; and no tenant pool, ever.
 */
import '../core/test-env.js';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CenterSitePayload } from '@ecms/shared';
import { tenantPools } from '../../src/db/tenant-pools.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PAYLOAD_MAX_BYTES, PayloadCache } from '../../src/site/cache.js';
import { CENTER_REVALIDATE_MS, createCenterSiteHandler } from '../../src/site/center-handler.js';
import { centerSiteAvailability } from '../../src/cms/center/availability.js';
import type { CenterSiteRequest } from '../../src/site/center-seam.js';
import type { CenterHostRow, CenterPublicationRow, CenterPublicationStamp, CenterSource } from '../../src/site/center-source.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore, type SiteSource } from '../../src/site/store.js';
import { demoPayload } from './center-fixtures.js';

const BASE = 'ecms.tadreb.live';
const SPA = Buffer.from('<!doctype html><title>ECMS Pro</title><app-root></app-root>');
const assets: WebAssets = {
  urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: SPA, dir: null,
  center: { css: '/center.css?v=33333333', js: '/site.js?v=22222222', fonts: { rubik: { ar: ['/media/rubik-arabic-wght-normal-A.woff2'] }, tajawal: { ar: ['/media/tajawal-arabic-400-normal-B.woff2', '/media/tajawal-arabic-700-normal-C.woff2'] } } },
};

/** The in-memory platform rows. */
class MemorySource implements CenterSource {
  hosts = new Map<string, CenterHostRow>();
  rows = new Map<number, CenterPublicationRow>();
  calls = { host: 0, publication: 0, stamp: 0 };
  fail: 'host' | 'publication' | 'stamp' | null = null;

  async resolveHost(host: string) {
    this.calls.host++;
    if (this.fail === 'host') throw new Error('db down');
    return this.hosts.get(host) ?? null;
  }
  async publication(tenantId: number) {
    this.calls.publication++;
    if (this.fail === 'publication') throw new Error('db down');
    return this.rows.get(tenantId) ?? null;
  }
  async stamp(tenantId: number): Promise<CenterPublicationStamp | null> {
    this.calls.stamp++;
    if (this.fail === 'stamp') throw new Error('db down');
    const r = this.rows.get(tenantId);
    return r ? { version: r.version, published: r.published, publishedAt: r.publishedAt, dataRefreshedAt: r.dataRefreshedAt } : null;
  }
  publish(tenantId: number, payload: CenterSitePayload | string | null, over: Partial<CenterPublicationRow> = {}) {
    const prev = this.rows.get(tenantId);
    this.rows.set(tenantId, {
      tenantId, version: (prev?.version ?? 0) + 1, published: payload !== null, payloadText: payload === null ? null : typeof payload === 'string' ? payload : JSON.stringify(payload),
      publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: '2026-10-11T08:00:00.000Z', ...over,
    });
  }
}

let clock = Date.parse('2026-10-11T10:00:00Z');
const logs: { level: string; msg: string; extra?: Record<string, unknown> }[] = [];
let src: MemorySource;
let html: HtmlCache;
let payloads: PayloadCache<unknown>;
let handler: ReturnType<typeof createCenterSiteHandler>;

function setup(production = true) {
  src = new MemorySource();
  html = new HtmlCache(8 * 1024 * 1024);
  payloads = new PayloadCache();
  logs.length = 0;
  handler = createCenterSiteHandler({
    pool: undefined as never, payloads, html, assets, production, platformHost: BASE, tenantBaseDomain: BASE,
    log: (level, msg, extra) => logs.push({ level, msg, extra }), source: src, now: () => clock,
  });
  src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', status: 'active', access: 'full' });
  src.hosts.set('www.alnour-center.example', { tenantId: 7, slug: 'nour', status: 'active', access: 'full' });
  src.publish(7, demoPayload());
}

const req = (path: string, o: Partial<CenterSiteRequest> = {}): CenterSiteRequest => {
  const q = path.indexOf('?');
  return {
    method: 'GET', host: `nour.${BASE}`, hostHeader: `nour.${BASE}`, path: q < 0 ? path : path.slice(0, q), search: q < 0 ? '' : path.slice(q + 1),
    ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'], ...o,
  };
};
const ask = (path: string, o: Partial<CenterSiteRequest> = {}) => handler.answer(req(path, o));
const text = (b: Buffer | string | undefined) => (b === undefined ? '' : b.toString());

beforeEach(() => setup());

describe('a published center', () => {
  it('its pages: 200, the site CSP, revalidated, X-ECMS-Renderer, a weak ETag; every SITE_PATHS page and view', async () => {
    for (const path of ['/', '/courses', '/courses/math-sec3', '/teachers', '/teachers/sara-ali', '/schedule', '/about', '/contact', '/register', '/gallery', '/results', '/news', '/p/summer-camp', '/en', '/en/courses/math-sec3', '/en/p/summer-camp']) {
      const a = await ask(path);
      expect(a?.status, path).toBe(200);
      expect(a!.headers['Content-Security-Policy'], path).toMatch(/^default-src 'self'; script-src 'self';/);
      expect(a!.headers['Cache-Control'], path).toBe('public, max-age=0, must-revalidate');
      expect(a!.headers['X-ECMS-Renderer']).toBe('site');
      expect(a!.headers['ETag']).toMatch(/^W\/"/);
      expect(text(a!.body)).toContain('<link rel="stylesheet" href="/center.css?v=33333333">');
    }
    expect(text((await ask('/'))!.body)).toContain('<link rel="preload" href="/media/rubik-arabic-wght-normal-A.woff2"');
    // a pair without a variable file preloads its body AND heading weights
    src.publish(7, demoPayload({ theme: 'fresh' }));
    payloads.delete(7);
    const fresh = text((await ask('/'))!.body);
    expect(fresh).toContain('<link rel="preload" href="/media/tajawal-arabic-400-normal-B.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/media/tajawal-arabic-700-normal-C.woff2"');
  });

  it('a 304 for a matching If-None-Match; the canonical origin in production, the Host as sent in development', async () => {
    const first = (await ask('/'))!;
    const again = (await ask('/', { ifNoneMatch: first.headers['ETag'] }))!;
    expect(again.status).toBe(304);
    expect(text(again.body)).toBe('');
    expect(text(first.body)).toContain('<link rel="canonical" href="https://nour.ecms.tadreb.live/">');
    // a custom domain answers the same site; the canonical stays the configured one
    const custom = demoPayload({ canonicalDomain: 'www.alnour-center.example' });
    src.publish(7, custom);
    payloads.delete(7);
    expect(text((await ask('/', { host: 'www.alnour-center.example', hostHeader: 'www.alnour-center.example' }))!.body)).toContain('<link rel="canonical" href="https://www.alnour-center.example/">');
    setup(false);
    expect(text((await ask('/', { hostHeader: `nour.${BASE}:3432` }))!.body)).toContain(`<link rel="canonical" href="http://nour.${BASE}:3432/">`);
  });

  it('a canonical domain the center no longer holds (removed, or verified since by another center) is never its canonical origin', async () => {
    // the snapshot keeps the canonical domain of its publish: when the center removes that custom domain (and it may then
    // be verified by someone else), its live pages must not keep naming it as their canonical URL, sitemap or OG origin
    src.publish(7, demoPayload({ canonicalDomain: 'www.alnour-center.example' }));
    payloads.delete(7);
    const custom = { host: 'www.alnour-center.example', hostHeader: 'www.alnour-center.example' };
    expect(text((await ask('/', custom))!.body)).toContain('<link rel="canonical" href="https://www.alnour-center.example/">');
    // SEO-B: while it is the center's, the subdomain sends its pages there
    expect((await ask('/'))!.headers['Location']).toBe('https://www.alnour-center.example/');
    src.hosts.delete('www.alnour-center.example'); // removed from tenant_domains
    src.hosts.set('www.alnour-center.example', { tenantId: 8, slug: 'other', status: 'active', access: 'full' }); // and claimed by center 8
    // a minute later (the host cache's TTL): a new handler over the same rows
    handler = createCenterSiteHandler({
      pool: undefined as never, payloads: new PayloadCache(), html: new HtmlCache(8 * 1024 * 1024), assets, production: true, platformHost: BASE, tenantBaseDomain: BASE,
      log: () => undefined, source: src, now: () => clock,
    });
    const answer = (await ask('/'))!;
    // never a redirect to a domain the center does not hold
    expect(answer.status).toBe(200);
    const home = text(answer.body);
    expect(home).toContain('<link rel="canonical" href="https://nour.ecms.tadreb.live/">');
    expect(home).not.toContain('alnour-center.example');
    expect(text((await ask('/robots.txt'))!.body)).toContain('Sitemap: https://nour.ecms.tadreb.live/sitemap.xml');
    expect(text((await ask('/sitemap.xml'))!.body)).not.toContain('alnour-center.example');
  });

  it('a page that is not published, a bad slug, English while it is off: the center’s 404 — a real 404, never stored', async () => {
    const before = html.size;
    for (const path of ['/p/nope', '/courses/nope', '/teachers/nope', '/courses/a/b', '/news/2026', '/p/BAD_slug']) {
      const a = (await ask(path))!;
      expect(a.status, path).toBe(404);
      expect(a.headers['Cache-Control']).toBe('no-store');
      expect(a.headers['X-Robots-Tag']).toBe('noindex');
      expect(text(a.body)).toContain('الصفحة التي تبحث عنها غير موجودة');
    }
    expect(html.size).toBe(before);
    src.publish(7, demoPayload({ english: false }));
    payloads.delete(7);
    expect((await ask('/en/courses'))!.status).toBe(404);
    expect((await ask('/en'))!.status).toBe(404);
  });

  it('a trailing slash → 301 to the page (query kept)', async () => {
    const a = (await ask('/courses/?utm_source=x'))!;
    expect(a.status).toBe(301);
    expect(a.headers['Location']).toBe('/courses?utm_source=x');
  });

  it('robots.txt: the center rules and the sitemap on the canonical origin; sitemap.xml lists its pages', async () => {
    const robots = text((await ask('/robots.txt'))!.body);
    expect(robots).toContain('Disallow: /admin\n');
    expect(robots).toContain('Disallow: /r/\n');
    expect(robots).toContain('Sitemap: https://nour.ecms.tadreb.live/sitemap.xml');
    const sm = (await ask('/sitemap.xml'))!;
    expect(sm.headers['Content-Type']).toBe('application/xml; charset=utf-8');
    expect(text(sm.body)).toContain('<loc>https://nour.ecms.tadreb.live/courses/math-sec3</loc>');
    expect(text(sm.body)).toContain('hreflang="x-default"');
  });

  it('the page’s query: ?sent / ?error and a form page’s campaign keys are never stored; other keys never grow the cache', async () => {
    await ask('/');
    const size = html.size;
    for (let i = 0; i < 20; i++) await ask(`/?x${i}=${i}&utm_source=s${i}&fbclid=${i}`);
    expect(html.size).toBe(size);
    expect(src.calls.publication).toBe(1);
    const sent = (await ask('/register?sent=1'))!;
    expect(sent.headers['Cache-Control']).toBe('no-store');
    expect(text(sent.body)).toContain('<div class="form-success" data-form-success tabindex="-1">');
    const utm = (await ask('/register?utm_source=facebook'))!;
    expect(utm.headers['Cache-Control']).toBe('no-store');
    expect(text(utm.body)).toContain('<input type="hidden" name="utm_source" value="facebook">');
    expect(html.size).toBe(size);
  });
});

describe('fail-open: null (the SPA index, exactly as before Phase 3)', () => {
  it('an unknown host, a center without a publication, an unpublished one (whatever its status)', async () => {
    expect(await ask('/', { host: 'nobody.ecms.tadreb.live' })).toBeNull();
    src.hosts.set(`draft.${BASE}`, { tenantId: 8, slug: 'draft', status: 'active', access: 'full' });
    expect(await ask('/', { host: `draft.${BASE}` })).toBeNull();
    src.publish(8, null);
    expect(await ask('/', { host: `draft.${BASE}` })).toBeNull();
    expect(await ask('/robots.txt', { host: `draft.${BASE}` })).toBeNull();
    for (const status of ['provisioning', 'suspended', 'archived']) {
      src.hosts.set(`p-${status}.${BASE}`, { tenantId: 8, slug: 'draft', status, access: 'billing_only' });
      expect(await ask('/', { host: `p-${status}.${BASE}` }), status).toBeNull();
    }
  });

  it('any path that is not one of the site’s: the staff app, receipts, the API, files, odd spellings', async () => {
    for (const path of ['/admin', '/admin/login', '/login', '/pos', '/kiosk', '/r/abc', '/s/abc', '/print/receipt', '/api/x', '/files/t7/a.webp', '/coursesX', '/portal', '//x', '/%2e%2e/admin', '/courses%2Fx']) {
      expect(await ask(path), path).toBeNull();
    }
  });

  it('a payload it does not take: another version, another tenant’s, not JSON → null (logged)', async () => {
    src.publish(7, { ...demoPayload(), v: 2 } as unknown as CenterSitePayload);
    expect(await ask('/')).toBeNull();
    payloads.delete(7);
    src.publish(7, demoPayload({ tenantId: 99 }));
    expect(await ask('/')).toBeNull();
    payloads.delete(7);
    src.publish(7, '{not json');
    expect(await ask('/')).toBeNull();
    expect(logs.filter((l) => l.msg === 'site_center_payload_refused')).toHaveLength(3);
  });

  it('a damaged snapshot (Q3-B1): no renderable home page → null on EVERY path (never the center\'s 404 at `/`); a damaged page → null', async () => {
    const dropped = (pages: unknown) => JSON.stringify({ ...demoPayload(), pages });
    const homeless = demoPayload().pages.filter((p) => p.kind !== 'home');
    // `pages` not a list; the home page gone; the home page of another shape (the model drops it)
    for (const payload of [dropped('broken'), dropped(homeless), dropped([{ ...demoPayload().pages.find((p) => p.kind === 'home')!, kind: 'landing' }, ...homeless])]) {
      payloads.delete(7);
      html.clear();
      src.publish(7, payload);
      for (const path of ['/', '/courses', '/about', '/no-such-page', '/robots.txt', '/sitemap.xml']) expect(await ask(path), `${payload.slice(0, 40)} ${path}`).toBeNull();
    }
    expect(logs.filter((l) => l.msg === 'site_center_payload_refused' && l.extra?.['reason'] === 'no_home')).toHaveLength(3);
    // a page whose document is not one (its sections not a list): that page fails open, the rest of the site stays
    payloads.delete(7);
    html.clear();
    const pages = demoPayload().pages.map((p) => (p.kind === 'about' ? { ...p, doc: { ...p.doc, sections: 'x' } } : p));
    src.publish(7, dropped(pages));
    expect(await ask('/about')).toBeNull();
    expect((await ask('/'))?.status).toBe(200);
    expect((await ask('/courses'))?.status).toBe(200);
  });

  it('the database failing, a render that throws → null, logged; the handler never throws', async () => {
    src.fail = 'host';
    expect(await ask('/')).toBeNull();
    src.fail = 'publication';
    expect(await ask('/')).toBeNull();
    expect(logs.filter((l) => l.msg === 'site_center_error')).toHaveLength(2);
    // a broken payload whose model build explodes
    src.fail = null;
    payloads.delete(7);
    src.publish(7, JSON.stringify({ ...demoPayload(), pages: [{ id: 1, kind: 'home', slug: '', title: null, nav: null, langs: ['ar'], doc: { sections: [null, 7, 'x'], seo: null } }] }));
    const a = await ask('/');
    expect(a === null || a.status === 200).toBe(true);
    // the p3-0 placeholder deps (nothing at all): null, never a throw
    const bare = createCenterSiteHandler({} as Parameters<typeof createCenterSiteHandler>[0]);
    expect(await bare.answer(req('/'))).toBeNull();
  });
});

describe('an unavailable center (A5\'s rule: status ≠ active, or access billing_only; read_only stays live)', () => {
  it('the rule', () => {
    expect(centerSiteAvailability({ status: 'active', access: 'full' })).toEqual({ available: true, reason: null });
    expect(centerSiteAvailability({ status: 'active', access: 'read_only' })).toEqual({ available: true, reason: null });
    expect(centerSiteAvailability({ status: 'active', access: 'billing_only' })).toEqual({ available: false, reason: 'locked' });
    for (const status of ['suspended', 'provisioning', 'failed', 'archived']) expect(centerSiteAvailability({ status, access: 'full' })).toEqual({ available: false, reason: 'suspended' });
  });

  it('read_only: the site stays live', async () => {
    src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', status: 'active', access: 'read_only' });
    expect((await ask('/'))!.status).toBe(200);
  });

  it('the neutral 503 on every page of its published site (Retry-After, noindex, never stored); robots unchanged; sitemap 503; staff paths untouched', async () => {
    for (const row of [{ status: 'suspended', access: 'full' }, { status: 'archived', access: 'full' }, { status: 'active', access: 'billing_only' }]) {
      setup();
      src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', ...row });
      for (const path of ['/', '/courses', '/courses/math-sec3', '/p/nope', '/en/about']) {
        const a = (await ask(path))!;
        expect(a.status, `${row.status} ${path}`).toBe(503);
        // HTML: Caddy passes this 503 through; a text/plain 503 would be taken for ecms-site failing (fail-open)
        expect(a.headers['Content-Type']).toBe('text/html; charset=utf-8');
        expect(a.headers['Retry-After']).toBe('3600');
        expect(a.headers['X-Robots-Tag']).toBe('noindex');
        expect(a.headers['Cache-Control']).toBe('no-store');
        expect(text(a.body)).toContain(path.startsWith('/en') ? 'website is not available right now' : 'موقع المركز غير متاح الآن');
      }
      const sitemap = (await ask('/sitemap.xml'))!;
      expect([sitemap.status, sitemap.headers['Content-Type'], sitemap.headers['Retry-After']]).toEqual([503, 'text/html; charset=utf-8', '3600']);
      expect((await ask('/robots.txt'))!.status).toBe(200);
      expect(await ask('/r/receipt-token')).toBeNull();
      expect(await ask('/admin/login')).toBeNull();
    }
  });
});

describe('the caches: per snapshot version, revalidated by its stamp, purged per center', () => {
  it('the payload LRU counts a snapshot by its compact JSON — the API\'s 512 KB scale — not jsonb\'s longer text: a snapshot the API took stays cached', async () => {
    // jsonb::text writes a space after every `:` and `,` (+20% on a real snapshot): the stand-in, a generously indented text
    // (JSON.stringify indents 10 at most; its newlines are formatting only — a string's own are escaped)
    const stored = JSON.stringify(demoPayload(), null, 10).replace(/\n/g, `\n${' '.repeat(200)}`);
    expect(Buffer.byteLength(stored)).toBeGreaterThan(PAYLOAD_MAX_BYTES);
    payloads.delete(7);
    src.publish(7, stored);
    src.calls.publication = 0;
    expect((await ask('/'))!.status).toBe(200);
    expect((await ask('/about'))!.status).toBe(200);
    expect(src.calls.publication).toBe(1);
    expect(payloads.bytes).toBe(Buffer.byteLength(JSON.stringify(JSON.parse(stored))));
  });

  it('a cached snapshot is served without a query until 15 s, then its stamp is checked; a new version re-renders', async () => {
    await ask('/');
    await ask('/about');
    expect(src.calls).toMatchObject({ publication: 1, stamp: 0 });
    clock += CENTER_REVALIDATE_MS + 1;
    await ask('/');
    expect(src.calls).toMatchObject({ publication: 1, stamp: 1 });
    // the data refresher rewrites the catalog (same version, new data_refreshed_at)
    const p = demoPayload();
    p.catalog.courses[0]!.title = { ar: 'عنوان جديد للمجموعة', en: 'A new title' };
    src.publish(7, p, { version: src.rows.get(7)!.version, dataRefreshedAt: '2026-10-11T09:59:00.000Z' });
    clock += CENTER_REVALIDATE_MS + 1;
    expect(text((await ask('/'))!.body)).toContain('عنوان جديد للمجموعة');
    expect(src.calls.publication).toBe(2);
  });

  it('the purge (server.ts: payloads.delete + html.clear) reloads at once; unpublishing falls back at once after it', async () => {
    await ask('/');
    src.publish(7, null);
    payloads.delete(7);
    html.clear();
    expect(await ask('/')).toBeNull();
  });

  it('the purge forgets the center\'s hosts too: a lock (the refresher bumps its epoch) shows at once, not a minute later', async () => {
    // refresher.ts watchAvailability bumps `t:<id>` when a published center's status / access changes, "so a cached page
    // does not outlive it" — but the status / access come with the HOST entry (cached 60 s), not the snapshot
    expect((await ask('/'))!.status).toBe(200);
    src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', status: 'active', access: 'billing_only' });
    src.hosts.set('www.alnour-center.example', { tenantId: 7, slug: 'nour', status: 'active', access: 'billing_only' });
    await ask('/', { host: 'www.alnour-center.example', hostHeader: 'www.alnour-center.example' });
    expect(handler.purge).toBeTypeOf('function');
    handler.purge!(7); // what /__site/purge {scope: 't:7'} does (server.ts)
    expect((await ask('/'))!.status).toBe(503);
    expect((await ask('/', { host: 'www.alnour-center.example', hostHeader: 'www.alnour-center.example' }))!.status).toBe(503);
  });

  it('a stamp check that fails keeps serving the snapshot it has', async () => {
    await ask('/');
    clock += CENTER_REVALIDATE_MS + 1;
    src.fail = 'stamp';
    expect((await ask('/'))!.status).toBe(200);
    expect(logs.some((l) => l.msg === 'site_center_stamp_failed')).toBe(true);
  });
});

describe('never a tenant database', () => {
  it('a crawl of every page, view, robots and sitemap opens 0 tenant pools', async () => {
    const pools = tenantPools();
    const before = pools.size;
    for (const path of ['/', '/en', '/courses', '/courses/math-sec3', '/teachers/sara-ali', '/schedule', '/contact', '/register', '/p/summer-camp', '/p/nope', '/robots.txt', '/sitemap.xml']) await ask(path);
    expect(before).toBe(0);
    expect(pools.size).toBe(0);
  });
});

describe('through ecms-site and the seam', () => {
  const empty: SiteSource = {
    epoch: async () => 1,
    load: async () => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [] }),
    tenantExists: async () => false,
    searchHelp: async () => [],
  };
  const store = new SiteStore(empty);
  let port = 0;
  let server: ReturnType<typeof createSiteServer>;

  beforeAll(async () => {
    setup();
    server = createSiteServer({
      store, html, payloads, assets, siteKey: null, platformHost: BASE, tenantBaseDomain: BASE, production: true, devWebPort: 4300, devStatic: null,
      limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: () => undefined,
      center: { answer: (r) => handler.answer(r) },
    });
    await store.reload();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  function call(path: string, host: string, method = 'GET'): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
    return new Promise((done, fail) => {
      const q = request({ host: '127.0.0.1', port, path, method, headers: { Host: host } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      q.on('error', fail);
      q.end();
    });
  }

  it('a published center’s `/` is its website; its /admin and an unknown center are the SPA index bytes; HEAD has no body', async () => {
    const site = await call('/', `nour.${BASE}`);
    expect(site.status).toBe(200);
    expect(site.headers['x-ecms-renderer']).toBe('site');
    expect(site.headers['content-security-policy']).toContain("script-src 'self'");
    expect(site.body).toContain('data-theme="signal"');
    const admin = await call('/admin/login', `nour.${BASE}`);
    expect(admin.body).toBe(SPA.toString());
    expect(admin.headers['content-security-policy']).toBeUndefined();
    const unknown = await call('/', `nobody.${BASE}`);
    expect(unknown.body).toBe(SPA.toString());
    expect((await call('/robots.txt', `nobody.${BASE}`)).body).toBe('User-agent: *\nDisallow: /\n');
    expect((await call('/', `nour.${BASE}`, 'HEAD')).body).toBe('');
  });
});
