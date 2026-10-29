/**
 * SEO-A's test world: ecms-site's real HTTP handler (src/site/server.ts) over an in-memory snapshot built from the REAL
 * CMS seed (every page, post and category the fresh database gets, globals included) plus the edge cases the seed does
 * not have — a language listed but incomplete, an Arabic-only page and post, an English-only post, a help category named
 * only in Arabic, a category whose articles are Arabic-only, more Arabic blog posts than English ones (`?page=2` exists
 * in Arabic only), a noindex post, a blog tag — with a few media rows (a cover, section images, an OG picture).
 * Used by sitemap-noindex.spec.ts, hreflang-reciprocity.spec.ts and jsonld-shape.spec.ts.
 */
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { DEFAULT_PLATFORM_SETTINGS, type L } from '@ecms/shared';
import { NO_GATES, SEED_CATEGORIES, SEED_PAGES, offeredPosts, pageFor, seedGlobals, SEED_POSTS } from '../../src/cms/seed/index.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { WindowLimiter } from '../../src/site/limiter.js';
import { createSiteServer } from '../../src/site/server.js';
import { SiteStore, type RawMedia, type RawPost, type SiteData, type SiteSource } from '../../src/site/store.js';

export const HOST = 'ecms.tadreb.live';
export const ORIGIN = `https://${HOST}`;
const l = (ar: string, en: string): L => ({ ar, en });
const AT = '2026-10-08T10:00:00.000Z';

/** A media row with the four web variants and the OG crop (stored paths, as the console writes them). */
function image(id: number, sha: string): RawMedia {
  const p = (w: number, ext = 'webp') => `/files/p/${sha.slice(0, 2)}/${sha}-${w}.${ext}`;
  return {
    id, mime: 'image/webp', width: 1920, height: 1200, kind: 'image', alt: l(`صورة ${id}`, `Picture ${id}`), focal: null,
    variants: [{ w: 640, path: p(640) }, { w: 1280, path: p(1280) }, { w: 1920, path: p(1920) }],
    ogVariant: { w: 1200, h: 630, path: p(1200, 'jpg') },
  };
}
const SHA = (n: number) => n.toString(16).padStart(2, '0').repeat(32);

function seedData(epoch: number): SiteData {
  const pages = SEED_PAGES.map((sp, i) => {
    const p = pageFor(sp, NO_GATES);
    return { id: i + 1, slug: p.slug, kind: p.kind, title: p.title, langs: p.langs, legalVersion: p.legalVersion, doc: p.doc, publishedAt: AT };
  });
  // a feature page with a picture in its hero (the image sitemap) and an English share image of its own
  const feature = pages.find((p) => p.kind === 'feature')!;
  const fdoc = structuredClone(feature.doc) as { sections: { type: string; data: Record<string, unknown> }[]; seo: Record<string, unknown> };
  const heroSection = fdoc.sections.find((s) => s.type === 'hero');
  if (heroSection) { heroSection.data['mock'] = null; heroSection.data['media'] = { mediaId: 901, alt: l('', '') }; }
  fdoc.seo['ogImageMediaId'] = 903;
  fdoc.seo['ogImageMediaIdEn'] = 904;
  feature.doc = fdoc as typeof feature.doc;

  const firstSection = (pages.find((p) => p.kind === 'about')!.doc as { sections: unknown[] }).sections[0];
  const extra = [
    // listed in English, but its English is incomplete: renders, never indexed, no hreflang, not in the sitemap
    { id: 501, slug: 'edge/half-english', kind: 'standard', title: l('نصف إنجليزي', ''), langs: ['ar', 'en'], legalVersion: null, doc: { sections: [firstSection], seo: { title: l('', ''), description: l('', ''), ogImageMediaId: null, noindex: false } }, publishedAt: AT },
    // Arabic only: no hreflang, no English URL anywhere
    { id: 502, slug: 'edge/arabic-only', kind: 'standard', title: l('عربي فقط', 'Arabic only'), langs: ['ar'], legalVersion: null, doc: { sections: [firstSection], seo: { title: l('', ''), description: l('', ''), ogImageMediaId: null, noindex: false } }, publishedAt: AT },
  ];

  const cats = SEED_CATEGORIES.map((c, i) => ({ id: 10 + i, kind: c.kind, slug: c.slug, name: c.name, description: c.description, icon: c.icon, sort: c.sort }));
  cats.push(
    { id: 90, kind: 'help', slug: 'edge-arabic-name', name: l('قسم بالعربية فقط', ''), description: l('', ''), icon: null, sort: 90 },
    { id: 91, kind: 'help', slug: 'edge-arabic-articles', name: l('قسم مقالاته عربية', 'Arabic articles only'), description: l('', ''), icon: null, sort: 91 },
  );
  const catId = new Map(cats.map((c) => [`${c.kind}/${c.slug}`, c.id]));
  let id = 1;
  const posts: RawPost[] = offeredPosts(SEED_POSTS, NO_GATES).map((p) => ({
    id: id++, kind: p.kind, slug: p.slug, categoryId: catId.get(`${p.kind}/${p.category}`) ?? null, title: p.title, excerpt: p.excerpt, body: p.body,
    coverMediaId: p.kind === 'blog' ? 902 : null, authorName: p.author, tags: p.tags, seo: p.seo, langs: ['ar', 'en'], publishedAt: AT, updatedAt: '2026-10-20T10:00:00.000Z', featured: p.featured,
  }));
  const post = (kind: 'blog' | 'help', slug: string, title: L, body: L, langs: string[], over: Partial<RawPost> = {}): RawPost => ({
    id: id++, kind, slug, categoryId: null, title, excerpt: l('', ''), body, coverMediaId: null, authorName: null, tags: [], seo: null, langs, publishedAt: AT, updatedAt: null, featured: false, ...over,
  });
  posts.push(
    post('blog', 'edge-arabic-only', l('مقال عربي فقط', ''), l('نص المقال', ''), ['ar']),
    post('blog', 'edge-english-only', l('', 'English only'), l('', 'The text'), ['en']),
    // listed in English but without an English body: no English page, so no hreflang on the Arabic one
    post('blog', 'edge-no-english-body', l('بلا نص إنجليزي', 'No English body'), l('نص', ''), ['ar', 'en']),
    post('blog', 'edge-noindex', l('مقال غير مفهرس', 'Not indexed'), l('نص', 'Text'), ['ar', 'en'], { seo: { title: l('', ''), description: l('', ''), ogImageMediaId: null, noindex: true } }),
    post('help', 'edge-help-arabic', l('مقال مساعدة عربي', ''), l('![لقطة](/files/p/05/' + SHA(5) + '-1280.webp)\n\nنص', ''), ['ar'], { categoryId: 91 }),
    post('help', 'edge-help-arabic-2', l('مقال آخر', ''), l('نص', ''), ['ar'], { categoryId: 90 }),
    // enough Arabic-only posts for four Arabic pages of the blog (12 a page) — far more than the English ones
    ...Array.from({ length: 40 }, (_, i) => post('blog', `edge-ar-${i}`, l(`مقال ${i}`, ''), l('نص', ''), ['ar'], { tags: ['أخبار'] })),
  );

  const g = seedGlobals(new Map(pages.map((p) => [p.slug, p.id])));
  return {
    epoch,
    pages: [...pages, ...extra],
    globals: Object.entries({
      nav: g.nav, footer: g.footer, seo_defaults: g.seo_defaults, announcement: g.announcement, consent_texts: g.consent_texts, contact: g.contact, social: g.social,
    }).map(([key, published]) => ({ key, published })),
    posts,
    categories: cats,
    redirects: [],
    media: [image(901, SHA(1)), image(902, SHA(2)), image(903, SHA(3)), image(904, SHA(4)), image(905, SHA(5))],
    plans: [
      { code: 'standard', name: l('الباقة الأساسية', 'Basic plan'), tagline: l('', ''), features: [], highlight: false, trialDays: 14, period: 'month', amountGross: 1140, currency: 'EGP' },
      { code: 'standard', name: l('الباقة الأساسية', 'Basic plan'), tagline: l('', ''), features: [], highlight: false, trialDays: 14, period: 'year', amountGross: 11400, currency: 'EGP' },
    ],
    settings: [{ key: 'signup', value: { ...DEFAULT_PLATFORM_SETTINGS.signup, mode: 'assisted' } }],
  };
}

class SeedSource implements SiteSource {
  async epoch() { return 1; }
  async load() { return seedData(1); }
  async tenantExists() { return false; }
  async searchHelp() { return []; }
}

export interface World {
  get(path: string, headers?: Record<string, string>): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>;
  close(): Promise<void>;
}

/** Start the handler over the seed world (127.0.0.1, a free port). */
export async function startWorld(o: { indexNowKey?: string | null; mediaBase?: string | null } = {}): Promise<World> {
  const store = new SiteStore(new SeedSource());
  await store.reload();
  const assets: WebAssets = { urls: { css: '/site.css?v=11111111', js: '/site.js?v=22222222' }, spaIndex: Buffer.from('<!doctype html><app-root></app-root>'), dir: null };
  const server: Server = createSiteServer({
    store, html: new HtmlCache(32 * 1024 * 1024), payloads: new PayloadCache(), assets, siteKey: null, platformHost: HOST, tenantBaseDomain: HOST, production: true,
    devWebPort: 4300, devStatic: null, limits: { signin: new WindowLimiter(100, 60_000), search: new WindowLimiter(100, 60_000) }, log: () => undefined,
    mediaBase: o.mediaBase ?? null, indexNowKey: o.indexNowKey ?? null,
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    get: (path, headers = {}) => new Promise((done, fail) => {
      const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { Host: HOST, ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', fail);
      req.end();
    }),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/* ------------------------------------------------------------------ reading a page */

const unesc = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const headOf = (html: string) => html.slice(0, Math.max(0, html.indexOf('</head>')));

/** The sitemap's `<loc>` URLs and, per URL, its `xhtml:link` alternates. */
export function readSitemap(xml: string): { locs: string[]; alternates: Map<string, Record<string, string>> } {
  const locs: string[] = [];
  const alternates = new Map<string, Record<string, string>>();
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = unesc(/<loc>([^<]+)<\/loc>/.exec(m[1]!)![1]!);
    locs.push(loc);
    const alts: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)) alts[a[1]!] = unesc(a[2]!);
    alternates.set(loc, alts);
  }
  return { locs, alternates };
}

/** The head facts a crawler reads: canonical, hreflang alternates, the robots meta. */
export function readHead(html: string): { canonical: string | null; hreflang: Record<string, string>; robots: string | null } {
  const h = headOf(html);
  const canonical = /<link rel="canonical" href="([^"]+)">/.exec(h)?.[1];
  const hreflang: Record<string, string> = {};
  for (const m of h.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)) hreflang[m[1]!] = unesc(m[2]!);
  const robots = /<meta name="robots" content="([^"]+)">/.exec(h)?.[1];
  return { canonical: canonical ? unesc(canonical) : null, hreflang, robots: robots ?? null };
}

/** Every JSON-LD object of a page (the `@graph` of its one data block). */
export function readJsonLd(html: string): Record<string, unknown>[] {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as { '@context': string; '@graph': Record<string, unknown>[] });
  return blocks.flatMap((b) => {
    if (b['@context'] !== 'https://schema.org') throw new Error(`a JSON-LD block without the schema.org context: ${b['@context']}`);
    return b['@graph'];
  });
}

/** A URL of the world as the path the handler serves. */
export const pathOf = (url: string): string => {
  const u = new URL(url);
  return u.pathname + u.search;
};
