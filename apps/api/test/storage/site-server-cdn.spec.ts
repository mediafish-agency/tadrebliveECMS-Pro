/**
 * ecms-site's wiring of the media CDN (site/main.ts passes object-store.ts mediaCdnBase() to both handlers): a center
 * page and a platform page answer with their images on the CDN and the CDN's origin in the CSP's img-src; without the
 * base, exactly as before. The mediaCdnBase() rule itself: MEDIA_CDN_BASE only while MEDIA_STORAGE=spaces.
 */
import '../core/test-env.js';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type CenterSitePayload } from '@ecms/shared';
import { mediaCdnBase, setMediaStorageForTests } from '../../src/core/storage/object-store.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import type { CenterSiteRequest } from '../../src/site/center-seam.js';
import type { CenterHostRow, CenterPublicationRow, CenterSource } from '../../src/site/center-source.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore, type SiteData, type SiteSource } from '../../src/site/store.js';
import { demoPayload } from '../site/center-fixtures.js';
import { docOf, l, showcaseSections } from '../site/fixtures.js';

const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
const BASE = 'ecms.tadreb.live';
const assets: WebAssets = {
  urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html><app-root></app-root>'), dir: null,
  center: { css: '/center.css?v=33333333', js: '/site.js?v=22222222', fonts: {} },
};
const imgSrc = (csp: string | undefined) => (csp ?? '').split('; ').find((d) => d.startsWith('img-src '));

class OneCenter implements CenterSource {
  constructor(private readonly payload: CenterSitePayload) {}
  async resolveHost(host: string): Promise<CenterHostRow | null> {
    return host === `nour.${BASE}` ? { tenantId: 7, slug: 'nour', status: 'active', access: 'full' } : null;
  }
  async publication(tenantId: number): Promise<CenterPublicationRow | null> {
    return tenantId === 7 ? { tenantId, version: 1, published: true, payloadText: JSON.stringify(this.payload), publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: null } : null;
  }
  async stamp() {
    return { version: 1, published: true, publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: null };
  }
}

const centerReq = (path: string): CenterSiteRequest => ({
  method: 'GET', host: `nour.${BASE}`, hostHeader: `nour.${BASE}`, path, search: '', ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'],
});

async function centerPage(mediaBase: string | null | undefined): Promise<{ csp: string; body: string }> {
  const handler = createCenterSiteHandler({
    pool: undefined as never, payloads: new PayloadCache(), html: new HtmlCache(1 << 22), assets, production: true, platformHost: BASE, tenantBaseDomain: BASE,
    log: () => undefined, source: new OneCenter(demoPayload()), ...(mediaBase === undefined ? {} : { mediaBase }),
  });
  const a = (await handler.answer(centerReq('/')))!;
  return { csp: a.headers['Content-Security-Policy']!, body: String(a.body) };
}

const hero = showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;
class OnePage implements SiteSource {
  async epoch() { return 1; }
  async load(): Promise<SiteData> {
    return {
      epoch: 1, pages: [{ id: 1, slug: 'home', kind: 'home', title: l('الرئيسية', 'Home'), langs: ['ar'], legalVersion: null, doc: docOf([hero]), publishedAt: new Date('2026-10-08T10:00:00Z') }],
      globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [{ key: 'signup', value: { ...DEFAULT_PLATFORM_SETTINGS.signup } }],
    } as unknown as SiteData;
  }
  async tenantExists() { return false; }
  async searchHelp() { return []; }
}

async function platformPage(mediaBase: string | null | undefined): Promise<IncomingHttpHeaders> {
  const store = new SiteStore(new OnePage());
  await store.reload();
  const server = createSiteServer({
    store, html: new HtmlCache(1 << 22), payloads: new PayloadCache(), assets, siteKey: null, platformHost: BASE, tenantBaseDomain: BASE, production: true, devWebPort: 4300,
    devStatic: null, limits: { signin: new WindowLimiter(5, 60_000), search: new WindowLimiter(5, 60_000) }, log: () => undefined, ...(mediaBase === undefined ? {} : { mediaBase }),
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  try {
    return await new Promise((done, fail) => {
      const req = request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: '/', headers: { Host: BASE } }, (res) => {
        res.resume();
        res.on('end', () => done(res.headers));
      });
      req.on('error', fail);
      req.end();
    });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

afterEach(() => setMediaStorageForTests(null));

describe('ecms-site with the media CDN', () => {
  it('a center page: its images on the CDN, the CDN in img-src; without a base as before', async () => {
    const on = await centerPage(CDN);
    expect(imgSrc(on.csp)).toBe(`img-src 'self' data: ${CDN}`);
    expect(on.body).toContain(`src="${CDN}/files/t7/site/hero-1280.webp"`);
    expect(on.body).not.toMatch(/(src|srcset|href)="\/files\//);
    const off = await centerPage(undefined);
    expect(await centerPage(null)).toEqual(off);
    expect(imgSrc(off.csp)).toBe("img-src 'self' data:");
    expect(off.body).not.toContain(CDN);
  });

  it('a platform page: the CDN in img-src; without a base as before', async () => {
    expect(imgSrc(String((await platformPage(CDN))['content-security-policy']))).toBe(`img-src 'self' data: ${CDN}`);
    expect(imgSrc(String((await platformPage(undefined))['content-security-policy']))).toBe("img-src 'self' data:");
  });

  it('mediaCdnBase(): MEDIA_CDN_BASE only while MEDIA_STORAGE=spaces', () => {
    expect(mediaCdnBase()).toBeNull();
    setMediaStorageForTests('spaces');
    expect(mediaCdnBase()).toBeNull(); // no MEDIA_CDN_BASE in this test env
    setMediaStorageForTests('local');
    expect(mediaCdnBase()).toBeNull();
  });
});
