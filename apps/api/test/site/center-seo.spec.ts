/**
 * SEO-B (plan «professional SEO» 2026-10-29) on the center sites, renderer and ecms-site's handler (in memory):
 *  1. one address per page: with a verified canonical domain every OTHER host of the center (the subdomain, the apex /
 *     www twin, another verified domain) 301s its SITE_PATHS — robots.txt and sitemap.xml too — to the same path and
 *     query on the canonical host; staff, portal, POS, results and API paths are never the handler's (the seam's SPA);
 *     development, an unpublished site and a canonical domain the center lost never redirect;
 *  2. slug-change redirects from the snapshot: 301 before the 404 (English too), chains followed, loops and dead ends
 *     the 404, a live page always wins, a malformed or cross-kind entry ignored;
 *  3. English course / teacher / learn pages only with English text (else 404, no hreflang, no sitemap entry, the card
 *     links to the Arabic page);
 *  4. JSON-LD shapes (a small schema.org shape check): the center as EducationalOrganization + LocalBusiness with the
 *     governorate, the city, hasMap, areaServed, geo only for real coordinates (0,0 and none dropped; a link's own
 *     coordinates used), the opening hours; one Schedule per time slot; ItemList on /courses and /teachers; BreadcrumbList
 *     on ordinary pages;
 *  5. the head: og:image falls back to the logo (summary card), a /learn course's cover is its share image,
 *     og:locale:alternate, the favicon / apple-touch-icon from the logo's icons, the header logo from them, the media
 *     CDN preconnected, the LCP image preloaded, one description limit (160);
 *  6. a course's / teacher's own SEO (title, description, noindex) — and the sitemap and ItemList honour noindex;
 *  7. the map facade without real coordinates only links out; the structured hours show when the text is empty.
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { CENTER_SEO_LIMITS, centerPagePath, clipDescription, type CenterSitePageView, type CenterSitePayload, type Lang } from '@ecms/shared';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import type { CenterSiteRequest } from '../../src/site/center-seam.js';
import type { CenterHostRow, CenterPublicationRow, CenterSource } from '../../src/site/center-source.js';
import type { WebAssets } from '../../src/site/assets.js';
import { centerModel } from '../../src/site-kit/blocks/center/model.js';
import { centerSitemapEntries, redirectFor, resolveCenterRoute } from '../../src/site-kit/blocks/center/routes.js';
import { renderCenterPage, renderCenterView, type CenterView } from '../../src/site-kit/center-api.js';
import { learnSitemapEntries, renderLearnView, resolveLearnRoute } from '../../src/site-kit/learn/render.js';
import { learnModel } from '../../src/site-kit/learn/model.js';
import { ORIGIN, demoPayload, l } from './center-fixtures.js';
import { demoLearnPayload } from './learn-fixtures.js';

const BASE = 'ecms.tadreb.live';
const SPA = Buffer.from('<!doctype html><title>ECMS Pro</title><app-root></app-root>');
const assets: WebAssets = { urls: { css: '/site.css?v=1', js: '/site.js?v=2' }, spaIndex: SPA, dir: null, center: { css: '/center.css?v=3', js: '/site.js?v=2', fonts: {} } };

type Json = Record<string, unknown>;
const ld = (h: string): Json[] => {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(h);
  if (!m) return [];
  const doc = JSON.parse(m[1]!) as { '@graph'?: Json[] } & Json;
  return doc['@graph'] ?? [doc];
};
const types = (x: Json): string[] => [x['@type']].flat() as string[];
const isOrg = (x: Json) => types(x).includes('EducationalOrganization');

/* ------------------------------------------------------------------ a tiny schema.org shape check */

const SHAPES: Record<string, { required: string[]; check?: (x: Json) => string | null }> = {
  EducationalOrganization: { required: ['@id', 'name', 'url'] },
  LocalBusiness: {
    required: ['name', 'url'],
    check: (x) => {
      const a = x['address'] as Json | undefined;
      if (a && (a['@type'] !== 'PostalAddress' || a['addressCountry'] !== 'EG')) return 'address';
      const g = x['geo'] as Json | undefined;
      if (g && (g['@type'] !== 'GeoCoordinates' || typeof g['latitude'] !== 'number' || typeof g['longitude'] !== 'number' || (g['latitude'] === 0 && g['longitude'] === 0))) return 'geo';
      for (const h of (x['openingHoursSpecification'] as Json[] | undefined) ?? []) {
        if (h['@type'] !== 'OpeningHoursSpecification' || !/^\d\d:\d\d$/.test(String(h['opens'])) || !/^\d\d:\d\d$/.test(String(h['closes']))) return 'hours';
        if (!(h['dayOfWeek'] as string[]).every((d) => /^https:\/\/schema\.org\/(Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day$/.test(d))) return 'dayOfWeek';
      }
      return null;
    },
  },
  WebSite: { required: ['@id', 'name', 'url'] },
  Course: {
    required: ['name', 'description', 'provider', 'hasCourseInstance'],
    check: (x) => {
      const inst = x['hasCourseInstance'] as Json;
      if (inst['@type'] !== 'CourseInstance' || !inst['courseMode']) return 'instance';
      for (const s of [inst['courseSchedule'] ?? []].flat() as Json[]) {
        if (s['@type'] !== 'Schedule' || s['repeatFrequency'] !== 'P1W' || !(s['byDay'] as string[]).length || !s['startTime'] || !s['endTime']) return 'schedule';
      }
      return null;
    },
  },
  Person: { required: ['name', 'url', 'worksFor'] },
  ItemList: {
    required: ['itemListElement'],
    check: (x) => ((x['itemListElement'] as Json[]).every((it, i) => it['@type'] === 'ListItem' && it['position'] === i + 1 && /^https:\/\//.test(String(it['url'])) && !!it['name']) ? null : 'items'),
  },
  BreadcrumbList: {
    required: ['itemListElement'],
    check: (x) => ((x['itemListElement'] as Json[]).every((it, i) => it['@type'] === 'ListItem' && it['position'] === i + 1 && /^https:\/\//.test(String(it['item'])) && !!it['name']) ? null : 'items'),
  },
  FAQPage: { required: ['mainEntity'] },
};

/** Every node of a page's graph is a known type with its required fields and a valid shape. */
function shapeErrors(graph: Json[]): string[] {
  const out: string[] = [];
  for (const node of graph) {
    for (const t of types(node)) {
      const shape = SHAPES[t];
      if (!shape) { out.push(`unknown type ${t}`); continue; }
      for (const k of shape.required) if (node[k] === undefined || node[k] === '' || node[k] === null) out.push(`${t}.${k} missing`);
      const bad = shape.check?.(node);
      if (bad) out.push(`${t}: ${bad}`);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ helpers */

const pageOf = (s: CenterSitePayload, kind: string): CenterSitePageView => s.pages.find((p) => p.kind === kind)!;
/** A render of a COPY of `s` (the model is memoized per payload object: the tests change `s` between renders). */
function page(s: CenterSitePayload, kind: string, lang: Lang = 'ar', o: { origin?: string; mediaBase?: string } = {}) {
  const site = structuredClone(s);
  const pg = pageOf(site, kind);
  return renderCenterPage({ lang, path: centerPagePath(pg, lang)!, origin: o.origin ?? ORIGIN, site, page: pg, preview: false, csp: 'site', ...(o.mediaBase ? { mediaBase: o.mediaBase } : {}) });
}
const view = (s: CenterSitePayload, v: CenterView, lang: Lang = 'ar', path = '/x') => renderCenterView({ lang, path, origin: ORIGIN, site: structuredClone(s), view: v, preview: false, csp: 'site' });

/** The demo center with what SEO-B reads: the governorate, the city, the hours, the logo's icons. */
function seoSite(o: Parameters<typeof demoPayload>[0] = {}): CenterSitePayload {
  const s = demoPayload(o);
  s.center.governorate = 'giza';
  s.center.logoUrl = `/files/t7/ab/${'ab'.repeat(32)}-logo.png`;
  s.center.logoIcons = { 128: `/files/t7/ab/${'ab'.repeat(32)}-128.png`, 180: `/files/t7/ab/${'ab'.repeat(32)}-180.png`, 256: `/files/t7/ab/${'ab'.repeat(32)}-256.png` };
  s.settings.contact.city = l('الدقي', 'Dokki');
  s.settings.contact.map = { lat: 30.0384, lng: 31.2101, url: 'https://maps.app.goo.gl/abc123' };
  s.settings.contact.openingHours = [{ days: [6, 0, 1, 2, 3, 4], opens: '14:00', closes: '22:00' }];
  return s;
}

/* ================================================================ 1. one address per page */

class Memory implements CenterSource {
  hosts = new Map<string, CenterHostRow>();
  rows = new Map<number, CenterPublicationRow>();
  async resolveHost(host: string) { return this.hosts.get(host) ?? null; }
  async publication(id: number) { return this.rows.get(id) ?? null; }
  async stamp(id: number) {
    const r = this.rows.get(id);
    return r ? { version: r.version, published: r.published, publishedAt: r.publishedAt, dataRefreshedAt: r.dataRefreshedAt } : null;
  }
  publish(id: number, p: CenterSitePayload | null) {
    this.rows.set(id, { tenantId: id, version: (this.rows.get(id)?.version ?? 0) + 1, published: p !== null, payloadText: p ? JSON.stringify(p) : null, publishedAt: '2026-10-10T12:00:00.000Z', dataRefreshedAt: '2026-10-11T08:00:00.000Z' });
  }
}

function handlerWith(payload: CenterSitePayload | null, o: { production?: boolean; access?: CenterHostRow['access'] } = {}) {
  const src = new Memory();
  const row = { tenantId: 7, slug: 'nour', status: 'active', access: o.access ?? 'full' } as CenterHostRow;
  for (const h of [`nour.${BASE}`, 'alnour-center.example', 'www.alnour-center.example', 'nour-academy.example']) src.hosts.set(h, row);
  src.hosts.set(`other.${BASE}`, { tenantId: 8, slug: 'other', status: 'active', access: 'full' });
  src.publish(7, payload);
  const h = createCenterSiteHandler({
    pool: undefined as never, payloads: new PayloadCache(), html: new HtmlCache(8 * 1024 * 1024), assets, production: o.production ?? true, platformHost: BASE, tenantBaseDomain: BASE,
    log: () => undefined, source: src, now: () => Date.parse('2026-10-29T10:00:00Z'),
  });
  return { src, ask: (host: string, path: string) => {
    const q = path.indexOf('?');
    const req: CenterSiteRequest = {
      method: 'GET', host, hostHeader: host, path: q < 0 ? path : path.slice(0, q), search: q < 0 ? '' : path.slice(q + 1), ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'],
    };
    return h.answer(req);
  } };
}

describe('1. one address per page: the other hosts 301 to the canonical domain', () => {
  const canonical = () => demoPayload({ canonicalDomain: 'alnour-center.example' });

  it('the subdomain, the www twin and another verified domain send every site path (robots, sitemap, English, a query) there', async () => {
    const { ask } = handlerWith(canonical());
    for (const host of [`nour.${BASE}`, 'www.alnour-center.example', 'nour-academy.example']) {
      for (const [path, to] of [
        ['/', '/'], ['/courses', '/courses'], ['/courses/math-sec3', '/courses/math-sec3'], ['/en/contact', '/en/contact'], ['/p/summer-camp', '/p/summer-camp'],
        ['/robots.txt', '/robots.txt'], ['/sitemap.xml', '/sitemap.xml'], ['/courses?grade=33&utm_source=fb', '/courses?grade=33&utm_source=fb'], ['/about/', '/about'],
        ['/courses/nope', '/courses/nope'],
      ] as const) {
        const a = await ask(host, path);
        expect(a?.status, `${host}${path}`).toBe(301);
        expect(a!.headers['Location'], `${host}${path}`).toBe(`https://alnour-center.example${to}`);
        expect(a!.headers['Cache-Control']).toBe('public, max-age=0, must-revalidate');
      }
    }
  });

  it('the canonical host itself answers its pages; staff, portal, POS, results and API paths are never the site\'s (no redirect)', async () => {
    const { ask } = handlerWith(canonical());
    expect((await ask('alnour-center.example', '/'))!.status).toBe(200);
    expect((await ask('alnour-center.example', '/courses'))!.status).toBe(200);
    for (const host of [`nour.${BASE}`, 'alnour-center.example']) {
      for (const path of ['/admin', '/admin/login', '/login', '/pos', '/kiosk', '/portal', '/portal/login', '/r/abc123', '/s/abc123', '/print/receipt/1', '/api/website/status', '/m/x', '/subscription']) {
        expect(await ask(host, path), `${host}${path}`).toBeNull();
      }
    }
  });

  it('never in development, never for an unpublished site, never to a domain the center does not hold; a locked site: 301, then the 503', async () => {
    expect((await handlerWith(canonical(), { production: false }).ask(`nour.${BASE}`, '/'))!.status).toBe(200);
    expect(await handlerWith(null).ask(`nour.${BASE}`, '/')).toBeNull();
    // no canonical domain: the subdomain is the address, the custom domains answer the same site (canonical: subdomain)
    const plain = handlerWith(demoPayload());
    expect((await plain.ask(`nour.${BASE}`, '/'))!.status).toBe(200);
    expect((await plain.ask('alnour-center.example', '/'))!.status).toBe(200);
    // a canonical domain verified by ANOTHER center now: never sent there
    const lost = handlerWith(canonical());
    lost.src.hosts.set('alnour-center.example', { tenantId: 8, slug: 'other', status: 'active', access: 'full' } as CenterHostRow);
    expect((await lost.ask(`nour.${BASE}`, '/'))!.status).toBe(200);
    const locked = handlerWith(canonical(), { access: 'billing_only' });
    expect((await locked.ask(`nour.${BASE}`, '/courses'))!.headers['Location']).toBe('https://alnour-center.example/courses');
    expect((await locked.ask('alnour-center.example', '/courses'))!.status).toBe(503);
  });
});

/* ================================================================ 2. slug-change redirects */

describe('2. slug-change redirects (site_redirects in the snapshot)', () => {
  const withRedirects = (redirects: unknown) => ({ ...demoPayload(), redirects } as CenterSitePayload);

  it('an old address → 301 to the new one (English too, the query kept) before the 404', async () => {
    const { ask } = handlerWith(withRedirects([
      { from: '/courses/math-old', to: '/courses/math-sec3' }, { from: '/teachers/ahmed', to: '/teachers/ahmed-abdelrahman' }, { from: '/p/camp', to: '/p/summer-camp' },
    ]));
    const host = `nour.${BASE}`;
    for (const [from, to] of [
      ['/courses/math-old', '/courses/math-sec3'], ['/en/courses/math-old', '/en/courses/math-sec3'], ['/teachers/ahmed', '/teachers/ahmed-abdelrahman'],
      ['/p/camp', '/p/summer-camp'], ['/en/p/camp', '/en/p/summer-camp'], ['/courses/math-old?ref=wa', '/courses/math-sec3?ref=wa'],
    ] as const) {
      const a = await ask(host, from);
      expect(a?.status, from).toBe(301);
      expect(a!.headers['Location'], from).toBe(to);
    }
    expect((await ask(host, '/courses/never-was'))!.status).toBe(404);
  });

  it('chains are followed to the end; a loop, a dead end, a cross-kind or malformed entry is the 404; a live page wins', () => {
    const m = centerModel(withRedirects([
      { from: '/courses/a', to: '/courses/b' }, { from: '/courses/b', to: '/courses/math-sec3' },
      { from: '/courses/x', to: '/courses/y' }, { from: '/courses/y', to: '/courses/x' },
      { from: '/courses/gone', to: '/courses/nope' },
      { from: '/courses/kind', to: '/teachers/sara-ali' }, { from: 'courses/rel', to: '/courses/math-sec3' }, { from: '/courses/self', to: '/courses/self' },
      { from: '/courses/math-sec3', to: '/courses/physics-sec3' },
    ]));
    expect(redirectFor(m, '/courses/a')).toBe('/courses/math-sec3');
    expect(redirectFor(m, '/courses/b')).toBe('/courses/math-sec3');
    expect(redirectFor(m, '/courses/x')).toBeNull();
    expect(redirectFor(m, '/courses/gone')).toBeNull();
    expect(redirectFor(m, '/courses/kind')).toBeNull();
    expect(redirectFor(m, '/courses/rel')).toBeNull();
    expect(redirectFor(m, '/courses/self')).toBeNull();
    expect(m.redirects.has('/courses/kind')).toBe(false);
    // a live page is never redirected (the route resolves first)
    expect(resolveCenterRoute(m, '/courses/math-sec3')).toEqual({ kind: 'course', lang: 'ar', slug: 'math-sec3' });
  });
});

/* ================================================================ 3. English only with English text */

describe('3. English detail pages only with English text', () => {
  const arabicOnly = () => {
    const s = demoPayload();
    const t = s.catalog.teachers.find((x) => x.slug === 'sara-ali')!;
    t.displayName = l('أ. سارة علي', 'أ. سارة علي'); // the catalog copies the Arabic when there is no English
    const c = s.catalog.courses.find((x) => x.slug === 'english-prep3')!;
    c.title = l('اللغة الإنجليزية – الثالث الإعدادي', 'اللغة الإنجليزية — الثالث الإعدادي');
    return s;
  };

  it('the English path is the 404; the Arabic page has no hreflang, no switch; the sitemap has no English entry', () => {
    const s = arabicOnly();
    const m = centerModel(s);
    expect(resolveCenterRoute(m, '/en/teachers/sara-ali')).toEqual({ kind: 'not-found', lang: 'en' });
    expect(resolveCenterRoute(m, '/en/courses/english-prep3')).toEqual({ kind: 'not-found', lang: 'en' });
    expect(resolveCenterRoute(m, '/en/courses/math-sec3')).toEqual({ kind: 'course', lang: 'en', slug: 'math-sec3' });
    // a course without a title of its own: the subject and grade in English make its English title
    expect(resolveCenterRoute(m, '/en/courses/math-sec1')).toEqual({ kind: 'course', lang: 'en', slug: 'math-sec1' });
    const ar = view(s, { kind: 'teacher', slug: 'sara-ali' }, 'ar', '/teachers/sara-ali').html;
    expect(ar).not.toContain('hreflang');
    expect(ar).not.toContain('og:locale:alternate');
    expect(ar).not.toContain('href="/en/teachers/sara-ali"');
    const paths = centerSitemapEntries(m).flatMap((e) => Object.values(e.paths));
    expect(paths).toContain('/teachers/sara-ali');
    expect(paths).not.toContain('/en/teachers/sara-ali');
    expect(paths).not.toContain('/en/courses/english-prep3');
    expect(paths).toContain('/en/courses/math-sec3');
    // the English list links such a card to the Arabic page (never to a 404)
    const list = page(s, 'teachers', 'en').html;
    expect(list).toContain('href="/teachers/sara-ali"');
    expect(list).toContain('href="/en/teachers/ahmed-abdelrahman"');
  });

  it('a /learn course without an English title: no English page, entry or card link', () => {
    const s = demoLearnPayload();
    const m = centerModel(s);
    const learn = learnModel(s);
    expect(resolveLearnRoute(m, learn, '/en/learn/chem-sec2-online')).toEqual({ lang: 'en', view: null });
    expect(resolveLearnRoute(m, learn, '/en/learn/math-sec3-online')).toEqual({ lang: 'en', view: { kind: 'course', slug: 'math-sec3-online' } });
    const entries = learnSitemapEntries(m, learn).flatMap((e) => Object.values(e.paths));
    expect(entries).toContain('/learn/chem-sec2-online');
    expect(entries).not.toContain('/en/learn/chem-sec2-online');
    const catalog = renderLearnView({ lang: 'en', path: '/en/learn', origin: ORIGIN, site: s, view: { kind: 'catalog' }, preview: false, csp: 'site' }).html;
    expect(catalog).toContain('href="/learn/chem-sec2-online"');
    expect(catalog).toContain('href="/en/learn/math-sec3-online"');
  });
});

/* ================================================================ 4. JSON-LD */

describe('4. JSON-LD: a local business, real coordinates only, one schedule per slot, lists and breadcrumbs', () => {
  it('the center: both types, the governorate, the city, hasMap, areaServed, geo, the opening hours — every node a valid shape', () => {
    const s = seoSite();
    const graph = ld(page(s, 'home').html);
    expect(shapeErrors(graph)).toEqual([]);
    const org = graph.find(isOrg)!;
    expect(types(org)).toEqual(['EducationalOrganization', 'LocalBusiness']);
    expect(org['address']).toEqual({ '@type': 'PostalAddress', streetAddress: '15 شارع التحرير، الدقي، الجيزة', addressLocality: 'الدقي', addressRegion: 'الجيزة', addressCountry: 'EG' });
    expect(org['geo']).toEqual({ '@type': 'GeoCoordinates', latitude: 30.0384, longitude: 31.2101 });
    expect(org['hasMap']).toBe('https://maps.app.goo.gl/abc123');
    expect(org['areaServed']).toEqual({ '@type': 'City', name: 'الدقي' });
    expect(org['openingHoursSpecification']).toEqual([{
      '@type': 'OpeningHoursSpecification', opens: '14:00', closes: '22:00',
      dayOfWeek: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((d) => `https://schema.org/${d}`),
    }]);
    expect(org['logo']).toBe(`${ORIGIN}${s.center.logoIcons!['256']}`);
    expect(org['image']).toBe(`${ORIGIN}/files/t7/site/hero-og.jpg`);
    // English: the English names
    const en = ld(page(s, 'home', 'en').html).find(isOrg)!;
    expect(en['address']).toMatchObject({ addressLocality: 'Dokki', addressRegion: 'Giza' });
    // without a city: the governorate is the locality and the area served
    delete s.settings.contact.city;
    const noCity = ld(page(s, 'contact').html).find(isOrg)!;
    expect(noCity['address']).toMatchObject({ addressLocality: 'الجيزة', addressRegion: 'الجيزة' });
    expect(noCity['areaServed']).toEqual({ '@type': 'AdministrativeArea', name: 'الجيزة' });
  });

  it('geo only for real coordinates: 0,0 and none dropped (fixed where read), a link\'s own coordinates used; the facade only links out without them', () => {
    const s = seoSite();
    s.settings.contact.map = { lat: 0, lng: 0, url: 'https://maps.app.goo.gl/abc123' };
    const zero = page(s, 'contact');
    const org = ld(zero.html).find(isOrg)!;
    expect(org['geo']).toBeUndefined();
    expect(org['hasMap']).toBe('https://maps.app.goo.gl/abc123');
    expect(zero.html).toContain('data-map=""');
    expect(zero.headers['Content-Security-Policy']).not.toContain('frame-src');
    expect(zero.html).toContain('href="https://maps.app.goo.gl/abc123"');
    // a full link carries its coordinates: they win over the stored 0,0
    s.settings.contact.map = { lat: 0, lng: 0, url: 'https://www.google.com/maps/place/Al+Nour/@30.0501234,31.2009876,17z' };
    const fromLink = page(s, 'contact');
    expect(ld(fromLink.html).find(isOrg)!['geo']).toEqual({ '@type': 'GeoCoordinates', latitude: 30.0501234, longitude: 31.2009876 });
    expect(fromLink.html).toContain('data-map="30.050123,31.200988"');
    expect(fromLink.headers['Content-Security-Policy']).toContain('frame-src');
    // coordinates without a link: geo, and Google Maps at those coordinates as hasMap
    s.settings.contact.map = { lat: 30.0384, lng: 31.2101, url: null };
    expect(ld(page(s, 'contact').html).find(isOrg)!['hasMap']).toBe('https://www.google.com/maps?q=30.038400,31.210100');
  });

  it('a course: one Schedule per time slot (each its own times); a list page: ItemList; an ordinary page: BreadcrumbList', () => {
    const s = seoSite();
    const c = s.catalog.courses.find((x) => x.slug === 'math-sec1')!;
    const course = ld(view(s, { kind: 'course', slug: 'math-sec1' }, 'ar', '/courses/math-sec1').html);
    expect(shapeErrors(course)).toEqual([]);
    const sched = (course[0]!['hasCourseInstance'] as Json)['courseSchedule'] as Json[];
    expect(c.schedule).toHaveLength(2);
    expect(sched.map((x) => [x['byDay'], x['startTime'], x['endTime']])).toEqual([
      [['https://schema.org/Sunday'], '15:00', '16:30'], [['https://schema.org/Tuesday'], '18:00', '19:30'],
    ]);
    // two days at the same time: one schedule with both days
    const math = ld(view(s, { kind: 'course', slug: 'math-sec3' }, 'ar', '/courses/math-sec3').html)[0]!;
    expect((math['hasCourseInstance'] as Json)['courseSchedule']).toMatchObject({ byDay: ['https://schema.org/Saturday', 'https://schema.org/Tuesday'], startTime: '16:00', endTime: '17:30' });

    const courses = ld(page(s, 'courses').html);
    expect(shapeErrors(courses)).toEqual([]);
    const list = courses.find((x) => x['@type'] === 'ItemList')!;
    expect((list['itemListElement'] as Json[]).map((x) => x['url'])).toEqual(s.catalog.courses.map((x) => `${ORIGIN}/courses/${x.slug}`));
    const teachers = ld(page(s, 'teachers', 'en').html).find((x) => x['@type'] === 'ItemList')!;
    expect((teachers['itemListElement'] as Json[])[0]).toEqual({ '@type': 'ListItem', position: 1, name: 'Mr Ahmed Abdelrahman', url: `${ORIGIN}/en/teachers/ahmed-abdelrahman` });
    const about = ld(page(s, 'about').html);
    expect(shapeErrors(about)).toEqual([]);
    expect(about.find((x) => x['@type'] === 'BreadcrumbList')).toEqual({
      '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'الرئيسية', item: `${ORIGIN}/` }, { '@type': 'ListItem', position: 2, name: 'عن المركز', item: `${ORIGIN}/about` },
      ],
    });
    // the home page: no breadcrumb of itself
    expect(ld(page(s, 'home').html).some((x) => x['@type'] === 'BreadcrumbList')).toBe(false);
    for (const kind of ['schedule', 'contact', 'register', 'gallery', 'results', 'news', 'custom']) expect(shapeErrors(ld(page(s, kind).html)), kind).toEqual([]);
  });
});

/* ================================================================ 5. the head */

describe('5. the head: share images, locales, icons, preconnect and preload, one description limit', () => {
  it('og:image: the page\'s, else the site\'s default, else the logo as a summary card', () => {
    const s = seoSite();
    s.settings.seoDefaults.ogImageMediaId = null;
    const about = page(s, 'about').html;
    expect(about).toContain(`<meta property="og:image" content="${ORIGIN}${s.center.logoIcons!['256']}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="256"><meta property="og:image:height" content="256">`);
    expect(about).toContain('<meta name="twitter:card" content="summary">');
    // without icons: the logo as uploaded (its type from its name, no size)
    delete s.center.logoIcons;
    const raw = page(s, 'about').html;
    expect(raw).toContain(`<meta property="og:image" content="${ORIGIN}${s.center.logoUrl}"><meta property="og:image:type" content="image/png"><meta name="twitter:card" content="summary">`);
    // a default share image: the large card
    expect(page(seoSite(), 'about').html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it('a /learn course\'s cover is its share image', () => {
    const s = demoLearnPayload();
    const r = renderLearnView({ lang: 'ar', path: '/learn/math-sec3-online', origin: ORIGIN, site: s, view: { kind: 'course', slug: 'math-sec3-online' }, preview: false, csp: 'site' }).html;
    expect(r).toMatch(/<meta property="og:image" content="https:\/\/nour\.ecms\.tadreb\.live\/files\/t7\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}-1280\.webp"><meta property="og:image:type" content="image\/webp"><meta property="og:image:width" content="1280">/);
    expect(r).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(r).toMatch(/<link rel="preload" as="image" href="[^"]+-1280\.webp" imagesrcset="[^"]+" imagesizes="\(max-width: 900px\) 100vw, 720px" fetchpriority="high">/);
  });

  it('og:locale:alternate with the other language\'s page only', () => {
    const s = seoSite();
    expect(page(s, 'about').html).toContain('<meta property="og:locale" content="ar_EG"><meta property="og:locale:alternate" content="en_US">');
    expect(page(s, 'about', 'en').html).toContain('<meta property="og:locale" content="en_US"><meta property="og:locale:alternate" content="ar_EG">');
    expect(page(seoSite({ english: false }), 'about').html).not.toContain('og:locale:alternate');
  });

  it('the favicon and apple-touch-icon from the logo\'s icons; the header logo from them (never the full upload)', () => {
    const s = seoSite();
    const h = page(s, 'home').html;
    const icons = s.center.logoIcons!;
    expect(h).toContain(`<link rel="icon" type="image/png" sizes="128x128" href="${icons['128']}"><link rel="icon" type="image/png" sizes="256x256" href="${icons['256']}"><link rel="apple-touch-icon" sizes="180x180" href="${icons['180']}">`);
    expect(h).toContain(`<img class="brand-logo" src="${icons['128']}" srcset="${icons['128']} 128w, ${icons['256']} 256w" sizes="40px" alt="" width="40" height="40" decoding="async">`);
    expect(h).not.toContain(`src="${s.center.logoUrl}"`);
    // icons of another center, or one missing: the raw logo, as before
    s.center.logoIcons = { ...icons, 180: '/files/t8/ab/x-180.png' };
    expect(page(s, 'home').html).toContain(`<link rel="icon" href="${s.center.logoUrl}">`);
  });

  it('the media CDN preconnected (its origin only); the hero preloaded with its srcset; nothing of either without them', () => {
    const s = seoSite();
    const cdn = page(s, 'home', 'ar', { mediaBase: 'https://media.example.net/prod' }).html;
    expect(cdn).toContain('<link rel="preconnect" href="https://media.example.net"><link rel="dns-prefetch" href="https://media.example.net">');
    expect(cdn).toMatch(/<link rel="preload" as="image" href="https:\/\/media\.example\.net\/prod\/files\/t7\/site\/hero-1280\.webp" imagesrcset="[^"]*hero-640\.webp 640w, [^"]*hero-1280\.webp 1280w" imagesizes="[^"]+" fetchpriority="high">/);
    // the preload comes before the stylesheet; one only
    expect(cdn.indexOf('rel="preload" as="image"')).toBeLessThan(cdn.indexOf('rel="stylesheet"'));
    expect(cdn.match(/rel="preload" as="image"/g)).toHaveLength(1);
    const local = page(s, 'home').html;
    expect(local).not.toContain('preconnect');
    expect(page(s, 'about').html).not.toContain('rel="preload" as="image"'); // the about page opens with no priority image
  });

  it('one description limit: 160 characters everywhere, cut at a word with «…»', () => {
    const s = seoSite();
    s.settings.seoDefaults.description = l('مركز '.repeat(60), 'center '.repeat(60));
    const meta = /<meta name="description" content="([^"]*)">/.exec(page(s, 'about').html)![1]!;
    expect([...meta].length).toBeLessThanOrEqual(CENTER_SEO_LIMITS.descriptionMax);
    expect(meta.endsWith('…')).toBe(true);
    expect(meta.endsWith(' …')).toBe(false);
    expect(clipDescription('قصير')).toBe('قصير');
    const course = s.catalog.courses[0]!;
    course.description = l('شرح '.repeat(100), '');
    const d = /<meta name="description" content="([^"]*)">/.exec(view(s, { kind: 'course', slug: course.slug }, 'ar', `/courses/${course.slug}`).html)![1]!;
    expect([...d].length).toBeLessThanOrEqual(160);
  });
});

/* ================================================================ 6. a course's / teacher's own SEO */

describe('6. per-item SEO: title, description, noindex — honoured by the sitemap and the lists', () => {
  it('the course page takes them; noindex keeps it out of the sitemap and the ItemList, with the robots tag and header', () => {
    const s = seoSite();
    const c = s.catalog.courses.find((x) => x.slug === 'physics-sec3')!;
    c.seo = { title: l('مجموعة فيزياء تالتة ثانوي في الدقي', 'Physics Secondary 3 in Dokki'), description: l('حصتان كل أسبوع مع امتحان شهري.', 'Two sessions a week and a monthly test.'), noindex: false };
    const r = view(s, { kind: 'course', slug: 'physics-sec3' }, 'ar', '/courses/physics-sec3');
    expect(r.html).toContain('<title>مجموعة فيزياء تالتة ثانوي في الدقي | مركز النور التعليمي</title>');
    expect(r.html).toContain('<meta name="description" content="حصتان كل أسبوع مع امتحان شهري.">');
    expect(r.html).toContain('<h1 id="page-title">الفيزياء'); // the page keeps its own heading
    c.seo.noindex = true;
    const t = s.catalog.teachers.find((x) => x.slug === 'mona-elsayed')!;
    t.seo = { title: l('', ''), description: l('', ''), noindex: true };
    const hidden = view(s, { kind: 'course', slug: 'physics-sec3' }, 'ar', '/courses/physics-sec3');
    expect(hidden.headers['X-Robots-Tag']).toBe('noindex');
    expect(hidden.html).toContain('<meta name="robots" content="noindex">');
    const paths = centerSitemapEntries(centerModel(s)).flatMap((e) => Object.values(e.paths));
    expect(paths).not.toContain('/courses/physics-sec3');
    expect(paths).not.toContain('/teachers/mona-elsayed');
    expect(paths).toContain('/courses/math-sec3');
    const list = ld(page(s, 'courses').html).find((x) => x['@type'] === 'ItemList')!;
    expect(JSON.stringify(list)).not.toContain('physics-sec3');
    expect(JSON.stringify(ld(page(s, 'teachers').html))).not.toContain('mona-elsayed');
    // still listed for visitors (the card), only kept out of search
    expect(page(s, 'courses').html).toContain('href="/courses/physics-sec3"');
  });

  it('the model keeps an item\'s SEO only when it says something (capped; the head clips the description to 160)', () => {
    const s = demoPayload();
    s.catalog.courses[0]!.seo = { title: l('', ''), description: l('', ''), noindex: false };
    s.catalog.courses[1]!.seo = { title: l('x'.repeat(500), ''), description: l('y'.repeat(500), ''), noindex: 'yes' as unknown as boolean };
    const m = centerModel(s);
    expect(m.courses[0]!.seo).toBeUndefined();
    expect(m.courses[1]!.seo).toEqual({ title: l('x'.repeat(200), ''), description: l('y'.repeat(400), ''), noindex: false });
  });
});

/* ================================================================ 7. the structured hours */

describe('7. the structured hours show when the free text is empty', () => {
  it('«من … إلى …» as a run of days; separate days listed; the text wins when written', () => {
    const s = seoSite();
    s.settings.contact.hours = l('', '');
    s.settings.contact.openingHours = [{ days: [6, 0, 1, 2, 3, 4], opens: '14:00', closes: '22:00' }, { days: [5, 1], opens: '10:00', closes: '13:00' }];
    const h = page(s, 'contact').html;
    expect(h).toContain('<span class="hours-row">السبت – الخميس: <bdi dir="ltr">');
    expect(h).toContain('<span class="hours-row">الاثنين والجمعة: <bdi dir="ltr">');
    s.settings.contact.hours = l('يوميًا عدا الجمعة', 'Daily except Friday');
    expect(page(s, 'contact').html).not.toContain('hours-row');
  });
});
