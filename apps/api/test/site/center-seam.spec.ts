/**
 * ecms-site's center-host seam (Phase 3 step 0 `p3-0`; src/site/center-seam.ts): the center handler (S2) answers a
 * center host's request, and EVERY failure falls back to exactly what ecms-site answered before Phase 3 — the SPA's
 * index.html bytes (no-cache, no CSP header) and robots `Disallow: /` — whether the handler answers null (unpublished),
 * throws, hangs or returns garbage. The platform host never reaches the handler. Also: the p3-0 placeholder handler
 * answers nothing, and the site-kit center seam's placeholder keeps the header contract (live / preview / 404 / 503).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CENTER_SITE_SETTINGS, emptyCenterPageDoc, newCenterSection, resolveCenterTheme, type CenterSitePayload } from '@ecms/shared';
import { renderCenterPage, renderCenterPreviewDocument, renderCenterView } from '../../src/site-kit/center-api.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import { centerAnswerOrFallback, type CenterAnswer, type CenterSiteHandler, type CenterSiteRequest } from '../../src/site/center-seam.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore, type SiteSource } from '../../src/site/store.js';

const PLATFORM = 'ecms.tadreb.live';
const CENTER = 'nour.ecms.tadreb.live';
const SPA = Buffer.from('<!doctype html><title>ECMS Pro</title><app-root></app-root>');
const assets: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: SPA, dir: null };

/** What the test's handler does next. */
let mode: 'null' | 'throw' | 'hang' | 'answer' | 'bad' = 'null';
const seen: CenterSiteRequest[] = [];
const handler: CenterSiteHandler = {
  async answer(req) {
    seen.push(req);
    if (mode === 'throw') throw new Error('render exploded');
    if (mode === 'hang') return new Promise<CenterAnswer>(() => undefined);
    if (mode === 'bad') return { status: 0, headers: {}, body: '' };
    if (mode === 'answer') return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Test': 'center' }, body: '<p>center site</p>' };
    return null;
  },
};

const empty: SiteSource = {
  epoch: async () => 1,
  load: async () => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [] }),
  tenantExists: async () => false,
  searchHelp: async () => [],
};
const logs: { msg: string; extra?: Record<string, unknown> }[] = [];
const store = new SiteStore(empty);
const server = createSiteServer({
  store, html: new HtmlCache(1024 * 1024), payloads: new PayloadCache(), assets, siteKey: null, platformHost: PLATFORM, tenantBaseDomain: PLATFORM, production: true,
  devWebPort: 4300, devStatic: null, limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) },
  log: (_level, msg, extra) => logs.push({ msg, extra }), center: handler,
});
let port = 0;

interface Res { status: number; headers: IncomingHttpHeaders; body: string }
function call(path: string, host = CENTER, method = 'GET', headers: OutgoingHttpHeaders = {}, on = port): Promise<Res> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: on, path, method, headers: { ...headers, Host: host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    req.end();
  });
}

beforeAll(async () => {
  await store.reload();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const expectFallback = (r: Res) => {
  expect(r.status).toBe(200);
  expect(r.body).toBe(SPA.toString('utf8'));
  expect(r.headers['cache-control']).toBe('no-cache');
  expect(r.headers['content-security-policy']).toBeUndefined();
  expect(r.headers['x-ecms-renderer']).toBe('site');
};

describe('the center-host seam: fail-open', () => {
  it('an unpublished center (null): `/` and every page are the SPA index bytes; robots disallows everything', async () => {
    mode = 'null';
    for (const p of ['/', '/courses', '/admin', '/login', '/r/x']) expectFallback(await call(p));
    expect((await call('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n');
    expect(seen.at(-1)).toMatchObject({ method: 'GET', host: CENTER, hostHeader: CENTER, path: '/robots.txt', search: '' });
  });

  it('a renderer that throws, hangs or answers garbage: the identical SPA index, logged', async () => {
    for (const m of ['throw', 'bad'] as const) {
      mode = m;
      logs.length = 0;
      expectFallback(await call('/?utm_source=x'));
      expect(logs.map((l) => l.msg)).toEqual(['site_center_failed']);
    }
    // a hang: the seam gives up (3 s in production; the helper is checked directly with a short timeout)
    mode = 'hang';
    const reasons: string[] = [];
    const out = await centerAnswerOrFallback(handler, seen[0]!, (r) => reasons.push(r), 50);
    expect(out).toBeNull();
    expect(reasons).toEqual(['timeout']);
  });

  it('a published page: the handler’s answer as is (HEAD without a body)', async () => {
    mode = 'answer';
    const r = await call('/');
    expect(r.status).toBe(200);
    expect(r.body).toBe('<p>center site</p>');
    expect(r.headers['x-test']).toBe('center');
    expect(r.headers['x-ecms-renderer']).toBe('site');
    const h = await call('/', CENTER, 'HEAD');
    expect(h.body).toBe('');
  });

  it('a long link (a campaign URL) is a center\'s page or the SPA index as before, never a 414; the platform keeps its 414', async () => {
    const long = `/?utm_source=facebook&fbclid=${'IwAR'.repeat(560)}`;
    mode = 'answer';
    const page = await call(long);
    expect([page.status, page.body]).toEqual([200, '<p>center site</p>']);
    mode = 'null';
    expectFallback(await call(long));
    // an over-long PATH never reaches the handler: the fallback, as before Phase 3
    const before = seen.length;
    expectFallback(await call(`/p/${'a'.repeat(2100)}`));
    expect(seen.length).toBe(before);
    expect((await call(long, PLATFORM)).status).toBe(414);
  });

  it('the fallback carries the SPA index\'s weak ETag: a revalidation of a center\'s `/` is a 304', async () => {
    mode = 'null';
    const first = await call('/');
    expectFallback(first);
    const etag = String(first.headers['etag']);
    expect(etag).toMatch(/^W\/"/);
    expect((await call('/courses')).headers['etag']).toBe(etag); // one index, one tag
    const again = await call('/', CENTER, 'GET', { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    expect(again.body).toBe('');
    expect(again.headers['etag']).toBe(etag);
    expect(again.headers['cache-control']).toBe('no-cache');
    expect((await call('/', CENTER, 'GET', { 'If-None-Match': 'W/"another"' })).status).toBe(200);
    // a published page answers with its own tag, so a cached SPA index is never revalidated against the site
    mode = 'answer';
    const site = await call('/', CENTER, 'GET', { 'If-None-Match': etag });
    expect([site.status, site.body]).toEqual([200, '<p>center site</p>']);
  });

  it('development: ecms-site serves /center.css (and site.css) itself on every host, before the center handler', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-seam-web-'));
    writeFileSync(join(dir, 'center.css'), '/* center.css */');
    writeFileSync(join(dir, 'site.css'), '/* site.css */');
    const dev = createSiteServer({
      store, html: new HtmlCache(1024 * 1024), payloads: new PayloadCache(), assets: { ...assets, dir }, siteKey: null, platformHost: PLATFORM, tenantBaseDomain: PLATFORM,
      production: false, devWebPort: 4300, devStatic: { filesDir: dir }, limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) },
      log: () => undefined, center: handler,
    });
    await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
    const devPort = (dev.address() as AddressInfo).port;
    try {
      mode = 'answer';
      seen.length = 0;
      for (const host of [CENTER, PLATFORM]) {
        const css = await call('/center.css', host, 'GET', {}, devPort);
        expect([css.status, css.body, css.headers['content-type']]).toEqual([200, '/* center.css */', 'text/css; charset=utf-8']);
        expect((await call('/site.css', host, 'GET', {}, devPort)).body).toBe('/* site.css */');
      }
      expect(seen).toEqual([]); // never the handler's
      // production: Caddy's file_server serves it; ecms-site's own server never does (the center host falls back)
      mode = 'null';
      expectFallback(await call('/center.css'));
    } finally {
      await new Promise<void>((r) => dev.close(() => r()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the platform host never reaches the center handler', async () => {
    mode = 'answer';
    seen.length = 0;
    const r = await call('/', PLATFORM);
    expect(r.body).not.toBe('<p>center site</p>');
    expect(seen).toEqual([]);
  });

  it('the p3-0 placeholder handler answers nothing (every center host falls back)', async () => {
    const h = createCenterSiteHandler({} as Parameters<typeof createCenterSiteHandler>[0]);
    expect(await h.answer(seen[0] ?? ({ method: 'GET', host: CENTER, hostHeader: CENTER, path: '/', search: '', ifNoneMatch: undefined, clientIp: '', raw: {} } as CenterSiteRequest))).toBeNull();
  });
});

describe('the site-kit center seam (placeholder bodies, contract headers)', () => {
  const home = { ...newCenterSection('hero', 'hero01') };
  const page = { id: 1, kind: 'home' as const, slug: '', title: { ar: 'الرئيسية', en: 'Home' }, nav: { header: true, footer: false, order: 0 }, langs: ['ar' as const], doc: { ...emptyCenterPageDoc(), sections: [home] }, publishedAt: '2026-10-11T10:00:00Z' };
  const site: CenterSitePayload = {
    v: 1, tenantId: 7, slug: 'nour', version: 3, publishedAt: '2026-10-11T10:00:00Z', dataRefreshedAt: '2026-10-11T10:00:00Z',
    center: { name: { ar: 'مركز النور <b>', en: 'Al Nour' }, logoUrl: null }, canonicalDomain: null, langs: ['ar'],
    theme: { key: 'signal', tokens: resolveCenterTheme('signal') },
    settings: { ...DEFAULT_CENTER_SITE_SETTINGS }, pages: [page], catalog: { courses: [], teachers: [], grades: [], subjects: [] }, media: [],
  };
  const base = { lang: 'ar' as const, path: '/', origin: 'https://nour.ecms.tadreb.live', site };

  it('a live page: 200, the site CSP, revalidated; every value escaped; sections carry their ids', () => {
    const r = renderCenterPage({ ...base, page, preview: false, csp: 'site' });
    expect(r.status).toBe(200);
    expect(r.headers['Content-Security-Policy']).toContain("default-src 'self'");
    expect(r.headers['Cache-Control']).toBe('public, max-age=0, must-revalidate');
    expect(r.html).toContain('data-section-id="hero01"');
    expect(r.html).toContain('مركز النور &lt;b&gt;');
    expect(r.html).not.toContain('<b>');
  });

  it('the preview: sandboxed, framed by the same origin only, never stored or indexed', () => {
    const r = renderCenterPreviewDocument({ ...base, page, preview: true, csp: 'preview' });
    expect(r.status).toBe(200);
    expect(r.headers['Content-Security-Policy']).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    expect(r.headers['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.headers['Cache-Control']).toBe('no-store');
  });

  it('the 404 and 503 views: real statuses, noindex, the center’s own texts; 503 with Retry-After', () => {
    const nf = renderCenterView({ ...base, view: { kind: 'not-found' }, preview: false, csp: 'site' });
    expect(nf.status).toBe(404);
    expect(nf.headers['X-Robots-Tag']).toBe('noindex');
    expect(nf.html).toContain(DEFAULT_CENTER_SITE_SETTINGS.notFoundText.ar);
    const un = renderCenterView({ ...base, view: { kind: 'unavailable' }, preview: false, csp: 'site' });
    expect(un.status).toBe(503);
    expect(un.headers['Retry-After']).toBe('3600');
    expect(un.html).toContain(DEFAULT_CENTER_SITE_SETTINGS.unavailableText.ar);
    expect(renderCenterView({ ...base, view: { kind: 'course', slug: 'nope' }, preview: false, csp: 'site' }).status).toBe(404);
  });
});
