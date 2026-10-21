/**
 * Phase 9 «التعلّم» (L-X + L-S1, the integration commit; docs/CONTRACTS.md «Phase 9 — step 0», Deviations 4): `/learn`
 * and `/learn/*` are SITE_PATHS, so Caddy sends them to ecms-site. For a center whose snapshot has NO `learn` (learning
 * not open for the center, or no public course: learn-pages.spec.ts has the pages of one that has) ecms-site must answer them exactly
 * as Caddy did before: the SPA's index.html bytes (fail-open: the handler answers null, the seam's fallback) — for a
 * published, an unpublished and a locked center alike — while every other page answers as before.
 */
import '../core/test-env.js';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LEARN_SITE_PATHS, SITE_PATHS, matchesAnyPath, type CenterSitePayload } from '@ecms/shared';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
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
  center: { css: '/center.css?v=33333333', js: '/site.js?v=22222222', fonts: { rubik: { ar: ['/media/rubik-arabic-wght-normal-A.woff2'] } } },
};

/** The in-memory platform rows (center-handler.spec.ts's, trimmed). */
class MemorySource implements CenterSource {
  hosts = new Map<string, CenterHostRow>();
  rows = new Map<number, CenterPublicationRow>();
  async resolveHost(host: string) { return this.hosts.get(host) ?? null; }
  async publication(tenantId: number) { return this.rows.get(tenantId) ?? null; }
  async stamp(tenantId: number): Promise<CenterPublicationStamp | null> {
    const r = this.rows.get(tenantId);
    return r ? { version: r.version, published: r.published, publishedAt: r.publishedAt, dataRefreshedAt: r.dataRefreshedAt } : null;
  }
  publish(tenantId: number, payload: CenterSitePayload | null) {
    const prev = this.rows.get(tenantId);
    this.rows.set(tenantId, {
      tenantId, version: (prev?.version ?? 0) + 1, published: payload !== null, payloadText: payload === null ? null : JSON.stringify(payload),
      publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: '2026-10-11T08:00:00.000Z',
    });
  }
}

let src: MemorySource;
let payloads: PayloadCache<unknown>;
let handler: ReturnType<typeof createCenterSiteHandler>;
function setup() {
  src = new MemorySource();
  payloads = new PayloadCache();
  handler = createCenterSiteHandler({
    pool: undefined as never, payloads, html: new HtmlCache(8 * 1024 * 1024), assets, production: true, platformHost: BASE, tenantBaseDomain: BASE,
    log: () => undefined, source: src, now: () => Date.parse('2026-10-21T10:00:00Z'),
  });
  src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', status: 'active', access: 'full' });
  src.publish(7, demoPayload());
}
const ask = (path: string, o: Partial<CenterSiteRequest> = {}) => {
  const q = path.indexOf('?');
  return handler.answer({
    method: 'GET', host: `nour.${BASE}`, hostHeader: `nour.${BASE}`, path: q < 0 ? path : path.slice(0, q), search: q < 0 ? '' : path.slice(q + 1),
    ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'], ...o,
  });
};
const LEARN = ['/learn', '/learn/', '/learn/math-sec3', '/learn/math-sec3/', '/learn/x/y', '/learn?utm_source=fb', '/learn/math-sec3?x=1'];

beforeEach(() => setup());

describe('/learn* of a snapshot without `learn`: null, the SPA\'s index.html (fail-open)', () => {
  it('the paths are SITE_PATHS now (Caddy sends them to ecms-site); /learning and /en/… as before', () => {
    for (const p of ['/learn', '/learn/math-sec3']) expect(matchesAnyPath(SITE_PATHS, p), p).toBe(true);
    expect(SITE_PATHS).toEqual(expect.arrayContaining([...LEARN_SITE_PATHS]));
    expect(matchesAnyPath(SITE_PATHS, '/learning')).toBe(false);
    expect(matchesAnyPath(SITE_PATHS, '/learnX')).toBe(false);
  });

  it('a published center: every /learn path → null (its other pages as before); HEAD too', async () => {
    expect(demoPayload().learn).toBeUndefined();
    for (const path of LEARN) {
      expect(await ask(path), path).toBeNull();
      expect(await ask(path, { method: 'HEAD' }), `HEAD ${path}`).toBeNull();
    }
    expect((await ask('/'))!.status).toBe(200);
    expect((await ask('/courses'))!.status).toBe(200);
    // English was a site path before: its /en/learn stays the site's 404 page, as before
    expect((await ask('/en/learn'))!.status).toBe(404);
    expect((await ask('/nope'))).toBeNull();
  });

  it('a locked or suspended center: /learn → null (its 503 page stays its site\'s pages\'), unpublished → null', async () => {
    for (const row of [{ status: 'suspended', access: 'full' }, { status: 'active', access: 'billing_only' }]) {
      setup();
      src.hosts.set(`nour.${BASE}`, { tenantId: 7, slug: 'nour', ...row });
      for (const path of LEARN) expect(await ask(path), `${row.status} ${path}`).toBeNull();
      expect((await ask('/'))!.status).toBe(503);
    }
    setup();
    src.publish(7, null);
    for (const path of LEARN) expect(await ask(path), path).toBeNull();
    // an unknown host
    for (const path of LEARN) expect(await ask(path, { host: `nobody.${BASE}`, hostHeader: `nobody.${BASE}` }), path).toBeNull();
  });
});

describe('through ecms-site and the seam: /learn answers the SPA\'s index.html bytes', () => {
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
      store, html: new HtmlCache(8 * 1024 * 1024), payloads, assets, siteKey: null, platformHost: BASE, tenantBaseDomain: BASE, production: true, devWebPort: 4300, devStatic: null,
      limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: () => undefined,
      center: { answer: (r) => handler.answer(r) },
    });
    await store.reload();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const call = (path: string, host: string, method = 'GET'): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> =>
    new Promise((done, fail) => {
      const q = request({ host: '127.0.0.1', port, path, method, headers: { Host: host } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      q.on('error', fail);
      q.end();
    });

  it('a published center: /learn, /learn/<slug> → 200, the SPA\'s index.html with the fallback\'s headers (no CSP of its own: Caddy\'s SPA defaults apply); `/` is its site', async () => {
    const keyHeaders = (h: IncomingHttpHeaders) => ({ type: h['content-type'], cache: h['cache-control'], etag: h['etag'], csp: h['content-security-policy'] });
    const staff = await call('/admin/login', `nour.${BASE}`);
    expect(staff.body).toBe(SPA.toString());
    for (const path of ['/learn', '/learn/math-sec3', '/learn/']) {
      const r = await call(path, `nour.${BASE}`);
      expect(r.status, path).toBe(200);
      expect(r.body, path).toBe(SPA.toString());
      expect(keyHeaders(r.headers), path).toEqual(keyHeaders(staff.headers));
      expect(r.headers['content-security-policy'], path).toBeUndefined();
    }
    const home = await call('/', `nour.${BASE}`);
    expect(home.body).not.toBe(SPA.toString());
    expect(home.headers['content-security-policy']).toContain("script-src 'self'");
    expect((await call('/learn', `nour.${BASE}`, 'HEAD')).body).toBe('');
  });
});
