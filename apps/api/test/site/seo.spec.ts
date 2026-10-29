/**
 * The head and the machine-readable parts of the public site (docs/SAAS-DESIGN.md §1.5, §1.6): CSP builder, title /
 * description / canonical / hreflang (only when both languages are offered AND complete), Open Graph with the 1200×630
 * JPEG, verification allowlist, JSON-LD (escaped data blocks; Offers from live prices with VAT), sitemap, robots,
 * security.txt, themes, and the site's own views (blog, help, /signin, 404 / 500).
 */
import { describe, expect, it } from 'vitest';
import { newSection } from '@ecms/shared';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type PlatformViewRenderInput, type SiteView } from '../../src/site-kit/api.js';
import { buildCsp } from '../../src/site-kit/csp.js';
import { jsonLdScript, scriptJson } from '../../src/site-kit/jsonld.js';
import { llmsTxt } from '../../src/site-kit/llms.js';
import { robotsTxt, securityTxt, sitemapEntries, sitemapXml, webManifest } from '../../src/site-kit/sitemap.js';
import { themeCss, themeIssues } from '../../src/site-kit/themes.js';
import { GLOBALS, MEDIA, ORIGIN, POSTS, SETTINGS, docOf, draft, l, live, page, plans, post, showcaseSections } from './fixtures.js';

const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; "
  + "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests";

const hero = () => showcaseSections().find((s) => s.type === 'hero' && s.variant === 'split')!;
const head = (html: string) => html.slice(0, html.indexOf('</head>'));

function view(v: SiteView, over: Partial<PlatformViewRenderInput> = {}) {
  return renderPlatformView({
    lang: 'ar', path: '/blog', origin: ORIGIN, globals: GLOBALS, plans: plans(true), settings: SETTINGS, media: MEDIA, posts: POSTS,
    view: v, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site', ...over,
  });
}

/** A CMS page slug that is also a reserved center slug: kept out of `slug: '…'` literals (reserved-slugs.spec scans them). */
const PRICING_SLUG = 'pricing';

describe('CSP (§1.6)', () => {
  it('is exactly the §1.6 policy; frame-src only for a video or map facade; the preview is a sandbox', () => {
    expect(buildCsp('site')).toBe(SITE_CSP);
    expect(buildCsp('site', { youtube: true })).toBe(SITE_CSP.replace("frame-ancestors 'none'", "frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'"));
    expect(buildCsp('site', { youtube: true, map: true })).toContain('frame-src https://www.youtube-nocookie.com https://www.google.com;');
    // Phase 7: media-src only for a page with a self-hosted video file (with the media CDN's origin when there is one)
    expect(buildCsp('site', { videoFile: true })).toBe(SITE_CSP.replace("font-src 'self'", "media-src 'self'; font-src 'self'"));
    expect(buildCsp('site', { videoFile: true, mediaOrigin: 'https://cdn.example/' })).toContain("img-src 'self' data: https://cdn.example; media-src 'self' https://cdn.example; font-src 'self'");
    expect(buildCsp('site', { mediaOrigin: 'https://cdn.example/' })).not.toContain('media-src');
    expect(buildCsp('preview')).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    // development over plain http only (a center page on http://<slug>.ecms.localhost): no upgrade
    expect(buildCsp('site', { plainHttp: true })).toBe(SITE_CSP.replace('; upgrade-insecure-requests', ''));
    const r = renderPlatformPage(live(page(docOf([hero()]))));
    expect(r.headers['Content-Security-Policy']).toBe(SITE_CSP);
    // nothing inline to allow: no inline script, no inline handler; scripts are data blocks or the one site.js
    for (const m of r.html.matchAll(/<script\b([^>]*)>/g)) expect(m[1]).toMatch(/type="application\/(ld\+)?json"|src="\/site\.js\?v=[0-9a-f]{8}" defer/);
  });
});

describe('head SEO (§1.5)', () => {
  it('title, description, canonical without the query, OG / Twitter with the 1200×630 JPEG', () => {
    const doc = docOf([hero()]);
    doc.seo.title = l('الأسعار', 'Pricing');
    doc.seo.description = l('سعر واحد واضح لكل مركز.', 'One clear price.');
    doc.seo.ogImageMediaId = 1;
    const r = renderPlatformPage(live(page(doc, { kind: 'pricing', slug: PRICING_SLUG }), { path: '/pricing', query: { sent: '1' } }));
    const h = head(r.html);
    expect(h).toContain('<title>الأسعار | ECMS Pro</title>');
    expect(h).toContain('<meta name="description" content="سعر واحد واضح لكل مركز.">');
    expect(h).toContain(`<link rel="canonical" href="${ORIGIN}/pricing">`);
    expect(h).toContain(`<meta property="og:image" content="${ORIGIN}/files/ab/abc-og.jpg"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`);
    expect(h).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(h).toContain('<meta property="og:locale" content="ar_EG">');
    expect(h).toContain('<html lang="ar" dir="rtl"');
    expect(r.html).toMatch(/^<!doctype html>\n<html lang="ar" dir="rtl">/);
    // the home page follows the same shared rule (seoTitle: the copy deck counts the suffix too); no part = the site
    const home = docOf([hero()]);
    home.seo.title = l('نظام إدارة المراكز التعليمية في مصر', 'Education center management for Egypt');
    expect(renderPlatformPage(live(page(home))).html).toContain('<title>نظام إدارة المراكز التعليمية في مصر | ECMS Pro</title>');
    expect(renderPlatformPage(live(page(docOf([hero()])))).html).toContain('<title>ECMS Pro</title>');
  });

  it('hreflang ar-EG / en / x-default only when both languages are offered and complete', () => {
    const complete = docOf([hero()]);
    const both = head(renderPlatformPage(live(page(complete))).html);
    expect(both).toContain(`<link rel="alternate" hreflang="ar-EG" href="${ORIGIN}/">`);
    expect(both).toContain(`<link rel="alternate" hreflang="en" href="${ORIGIN}/en">`);
    expect(both).toContain(`<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">`);
    expect(renderPlatformPage(live(page(complete))).html).toContain('hreflang="en"'); // the language switch too
    // English not offered
    expect(head(renderPlatformPage(live(page(complete, { langs: ['ar'] }))).html)).not.toContain('hreflang');
    // English offered but incomplete: a text the catalog requires (a badge's) left blank — missingRequired, as publish
    const h = hero() as ReturnType<typeof hero> & { data: { badges: { icon: string; text: { ar: string; en: string } }[] } };
    const half = docOf([{ ...h, data: { ...h.data, badges: [{ icon: 'check', text: l('دون بيانات دفع', '') }] } }]);
    const r = renderPlatformPage(live(page(half)));
    expect(head(r.html)).not.toContain('hreflang');
    expect(r.html).not.toContain('href="/en"');
  });

  it('noindex from the page SEO and on the system pages; only the allowlisted verification tags', () => {
    const doc = docOf([hero()]);
    doc.seo.noindex = true;
    const r = renderPlatformPage(live(page(doc)));
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(r.html).toContain('<meta name="robots" content="noindex">');
    expect(renderPlatformPage(live(page(docOf([hero()]), { kind: 'system_404', slug: '404' }))).html).toContain('<meta name="robots" content="noindex">');
    const h = head(renderPlatformPage(live(page(docOf([hero()])))).html);
    expect(h).toContain('<meta name="google-site-verification" content="abc-123_XYZ">');
    expect(h).not.toContain('evil');
  });
});

describe('JSON-LD (§1.5)', () => {
  it('is an escaped data block no text can close', () => {
    const s = jsonLdScript([{ '@type': 'Thing', name: '</script><script>alert(1)</script>&\u2028' }]).html;
    expect(s.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(s.slice(35, -9)).not.toMatch(new RegExp('[<>&\\u2028]'));
    expect(JSON.parse(scriptJson({ a: '</script>' }))).toEqual({ a: '</script>' });
  });

  it('home: Organization, WebSite and SoftwareApplication with one Offer per live price, VAT included', () => {
    const html = renderPlatformPage(live(page(docOf([hero()])))).html;
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as { '@graph': Record<string, unknown>[] };
    const types = ld['@graph'].map((x) => x['@type']);
    expect(types).toEqual(['Organization', 'WebSite', 'SoftwareApplication']);
    const app = ld['@graph'][2] as { offers: { price: string; priceCurrency: string; priceSpecification: { valueAddedTaxIncluded: boolean; billingDuration: string } }[] };
    expect(app.offers.map((o) => [o.price, o.priceCurrency, o.priceSpecification.valueAddedTaxIncluded, o.priceSpecification.billingDuration]))
      .toEqual([['1140.00', 'EGP', true, 'P1M'], ['11400.00', 'EGP', true, 'P1Y']]);
    const org = ld['@graph'][0] as { sameAs: string[] };
    expect(org.sameAs).toEqual(['https://facebook.com/tadreb.live']); // the javascript: one is dropped
    const noPrice = renderPlatformPage(live(page(docOf([hero()])), { plans: plans(false) })).html;
    expect(noPrice).not.toContain('"offers"');
  });

  it('FAQPage from a faq block, BlogPosting + BreadcrumbList on a post', () => {
    const faq = newSection('faq', 'faq001');
    faq.data.items = [{ q: l('سؤال؟', 'Question?'), a: l('**جواب** مع [رابط](/x).', 'An answer.') }];
    const html = renderPlatformPage(live(page(docOf([hero(), faq])))).html;
    expect(html).toContain('{"@type":"Question","name":"سؤال؟","acceptedAnswer":{"@type":"Answer","text":"جواب مع رابط."}}');
    const p = view({ kind: 'blog-post', post: post() }, { path: '/blog/launch' });
    expect(p.html).toContain('"@type":"BlogPosting"');
    expect(p.html).toContain('"@type":"BreadcrumbList"');
    expect(p.html).toContain(`<meta property="og:type" content="article">`);
  });
});

describe('sitemap, robots, security.txt', () => {
  it('lists indexable pages and posts per language, with xhtml alternates only for complete pairs', () => {
    const home = page(docOf([hero()]));
    const arOnly = page(docOf([hero()]), { id: 2, slug: 'about', kind: 'about', langs: ['ar'] });
    const hidden = page({ ...docOf([hero()]), seo: { ...docOf([hero()]).seo, noindex: true } }, { id: 3, slug: 'p/secret', kind: 'landing' });
    const system = page(docOf([hero()]), { id: 4, slug: '404', kind: 'system_404' });
    const entries = sitemapEntries({ pages: [home, arOnly, hidden, system], posts: [...POSTS.blog, ...POSTS.help], categories: POSTS.categories });
    const xml = sitemapXml(ORIGIN, entries);
    expect(xml).toContain(`<url><loc>${ORIGIN}/</loc><lastmod>2026-10-08T12:00:00.000Z</lastmod><xhtml:link rel="alternate" hreflang="ar-EG" href="${ORIGIN}/"/>`);
    expect(xml).toContain(`<loc>${ORIGIN}/en</loc>`);
    expect(xml).toContain(`<url><loc>${ORIGIN}/about</loc><lastmod>2026-10-08T12:00:00.000Z</lastmod></url>`);
    expect(xml).not.toContain('/en/about');
    expect(xml).not.toContain('secret');
    expect(xml).not.toContain('404');
    expect(xml).toContain(`<loc>${ORIGIN}/blog/launch</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/help/reception/print-receipt</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/en/help/reception</loc>`);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it('robots: the platform disallows /admin /signup /api /__preview; an unpublished host disallows everything', () => {
    // SEO-A: the SPA's own pages too (/download, /downloads, /app); every SPA answer also carries X-Robots-Tag (Caddy)
    expect(robotsTxt('platform', ORIGIN)).toBe(`User-agent: *\nDisallow: /admin\nDisallow: /signup\nDisallow: /download\nDisallow: /downloads\nDisallow: /app\nDisallow: /api\nDisallow: /__preview\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
    expect(robotsTxt('unpublished', ORIGIN)).toBe('User-agent: *\nDisallow: /\n');
  });

  it('security.txt: a contact and an Expires under a year ahead', () => {
    const txt = securityTxt(ORIGIN, { email: 'security@tadreb.live' }, new Date('2026-10-09T00:00:00Z'));
    expect(txt).toContain('Contact: mailto:security@tadreb.live');
    expect(txt).toContain('Expires: 2027-09-01T00:00:00.000Z');
    expect(securityTxt(ORIGIN, { email: 'bad email' })).toContain(`Contact: ${ORIGIN}/contact`);
  });
});

describe('themes (hex and enum values only, AA contrast)', () => {
  const ok = { primary: '#DC0022', accent: '#444444', surface: '#FFFFFF', surface2: '#F5F4F1', ink: '#2B2B2B', muted: '#5C5C5A', radius: 'm', fontPair: 'rubik' } as const;
  it('emits one :root rule for a valid theme and nothing for anything else', () => {
    expect(themeCss(ok)).toBe(":root{--s-primary:#DC0022;--s-on-primary:#FFFFFF;--s-accent:#444444;--s-surface:#FFFFFF;--s-surface-2:#F5F4F1;--s-ink:#2B2B2B;--s-muted:#5C5C5A;--s-radius:12px;--s-font:'Rubik Variable', 'Rubik', system-ui, sans-serif}");
    expect(themeCss({ ...ok, primary: 'red;}body{display:none' })).toBeNull();
    expect(themeCss({ ...ok, radius: 'x' as 'm' })).toBeNull();
    expect(themeIssues({ ...ok, muted: '#EEEEEE' })).toEqual([{ token: 'muted', problem: 'contrast' }]);
  });
});

describe('rendering allocates no ICU formatter', () => {
  it('builds no Intl object per render (each holds native memory only a GC frees: hundreds of MB under load)', () => {
    const real = Intl.DateTimeFormat;
    let built = 0;
    const counting = new Proxy(real, { construct(target, args) { built++; return Reflect.construct(target, args); }, apply(target, self, args) { built++; return Reflect.apply(target, self, args); } });
    (Intl as { DateTimeFormat: unknown }).DateTimeFormat = counting;
    try {
      for (const lang of ['ar', 'en'] as const) {
        renderPlatformPage(live(page(docOf(showcaseSections().slice(0, 30))), { lang }));
        view({ kind: 'blog-index', page: 1 }, { lang });
        view({ kind: 'blog-post', post: post() }, { lang, path: '/blog/launch' });
        view({ kind: 'help-article', category: POSTS.categories[0]!, post: POSTS.help[0]! }, { lang, path: '/help/reception/print-receipt' });
        view({ kind: 'not-found' }, { lang, path: '/x' });
      }
    } finally {
      (Intl as { DateTimeFormat: unknown }).DateTimeFormat = real;
    }
    expect(built).toBe(0);
  });
});

describe('the site’s own views', () => {
  it('blog: index, tag (404 when empty), post with its toc and share link', () => {
    expect(view({ kind: 'blog-index', page: 1 }).html).toContain('href="/blog/launch"');
    expect(view({ kind: 'blog-tag', tag: 'أخبار' }, { path: '/blog/tag/x' }).status).toBe(200);
    expect(view({ kind: 'blog-tag', tag: 'nothing' }, { path: '/blog/tag/nothing' }).status).toBe(404);
    const p = view({ kind: 'blog-post', post: post() }, { path: '/blog/launch' }).html;
    expect(p).toContain('<nav class="toc"');
    expect(p).toContain(`https://wa.me/?text=`);
  });

  it('help: hub, category, article, search (never indexed)', () => {
    expect(view({ kind: 'help-hub' }, { path: '/help' }).html).toContain('href="/help/reception"');
    expect(view({ kind: 'help-category', category: POSTS.categories[0]! }, { path: '/help/reception' }).html).toContain('href="/help/reception/print-receipt"');
    const search = view({ kind: 'help-search', q: '<script>', results: POSTS.help }, { path: '/help' });
    expect(search.headers['X-Robots-Tag']).toBe('noindex');
    expect(search.html).toContain('&lt;script&gt;');
    expect(view({ kind: 'help-search', q: 'a', results: 'short' }, { path: '/help' }).html).toContain('اكتب حرفين على الأقل');
  });

  it('/signin: the field, its inline error, the find-center view (noindex) wired to the API', () => {
    const s = view({ kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live', value: '"><b>', error: 'not_found' }, { path: '/signin' }).html;
    expect(s).toContain('value="&quot;&gt;&lt;b&gt;"');
    expect(s).toContain('role="alert">لا يوجد مركز بهذا الرابط');
    expect(s).toContain('<span class="suffix" aria-hidden="true">.ecms.tadreb.live</span>');
    // Phase 7 (P7-A): no link to the platform team's sign-in — the console lives on its own host, never linked from here
    expect(s).not.toContain('/admin/login');
    expect(s).not.toContain('signin-staff');
    // its GET answers 302 to the center's own sign-in: browsers apply form-action to a form's redirects
    expect(view({ kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live' }, { path: '/signin' }).headers['Content-Security-Policy'])
      .toBe(SITE_CSP.replace("form-action 'self'", "form-action 'self' https://*.ecms.tadreb.live"));
    expect(view({ kind: 'signin', find: false, baseDomain: 'ecms.localhost' }, { path: '/signin', origin: 'http://ecms.localhost:4300' }).headers['Content-Security-Policy'])
      .toContain("form-action 'self' http://*.ecms.localhost:*;");
    expect(view({ kind: 'signin', find: false, baseDomain: 'x; script-src *' }, { path: '/signin' }).headers['Content-Security-Policy']).toBe(SITE_CSP);
    const f = view({ kind: 'signin', find: true, baseDomain: 'ecms.tadreb.live' }, { path: '/signin' });
    expect(f.headers['Content-Security-Policy']).toBe(SITE_CSP); // the find view only fetches and links
    expect(f.html).toContain('data-start="/api/public/find-center/start" data-verify="/api/public/find-center/verify"');
    expect(f.headers['X-Robots-Tag']).toBe('noindex');
    expect(head(f.html)).toContain(`<link rel="canonical" href="${ORIGIN}/signin">`);
  });

  it('the built-in 404 and 500 answer their status, noindex, no hreflang', () => {
    const nf = view({ kind: 'not-found' }, { path: '/nope' });
    expect(nf.status).toBe(404);
    expect(nf.headers['X-Robots-Tag']).toBe('noindex');
    expect(head(nf.html)).not.toContain('hreflang');
    expect(view({ kind: 'error' }, { path: '/x' }).status).toBe(500);
  });

  it('the page carries its config, texts and endpoints as JSON data blocks for site.js', () => {
    const html = renderPlatformPage(live(page(docOf([hero()])))).html;
    const cfg = JSON.parse(/<script type="application\/json" id="ecms-site">([^<]*)<\/script>/.exec(html)![1]!);
    // Phase 7: the built-in consent texts are version 2 (they name the vendors); no tag ids in the fixtures → no `tags`
    expect(cfg).toEqual({ v: 1, lang: 'ar', hostKind: 'platform', pageType: 'home', consent: { version: 2 }, collect: true, rumSample: 0.2 });
    expect(JSON.parse(/id="ecms-site-api">([^<]*)</.exec(html)![1]!)).toEqual({ leads: '/api/public/leads', collect: '/api/public/collect', rum: '/api/public/rum', formToken: '/api/public/form-token' });
    // «إعادة الإرسال بعد {{time}}» and the counted forms site.js picks from (rule 10)
    const texts = JSON.parse(/id="ecms-site-texts">([^<]*)</.exec(html)![1]!) as Record<string, string>;
    expect(texts['findResendWait']).toBe('إعادة الإرسال بعد {{time}}');
    expect(['one', 'two', 'few', 'many', 'other'].map((f) => texts[`seconds.${f}`])).toEqual(['ثانية واحدة', 'ثانيتين', '{{n}} ثوانٍ', '{{n}} ثانية', '{{n}} ثانية']);
    expect(html).toContain('<link rel="preload" href="/media/rubik-arabic-wght-normal-X.woff2" as="font" type="font/woff2" crossorigin>');
    expect(html).toContain('<link rel="stylesheet" href="/site.css?v=12345678">');
    expect(html).toContain('<a class="skip-link" href="#main">');
    expect(html).toContain('data-consent-banner hidden');
    // the preview (a sandbox without cookies) asks no consent and sends no beacon
    const p = renderPreviewDocument(draft(page(docOf([hero()])))).html;
    expect(p).not.toContain('data-consent-banner');
    expect(JSON.parse(/<script type="application\/json" id="ecms-site">([^<]*)<\/script>/.exec(p)![1]!)).toMatchObject({ collect: false, rumSample: 0, preview: true });
  });
});

/* ------------------------------------------------------------------ SEO-A (docs/SITE.md §12) */

describe('SEO-A: the head', () => {
  it('robots: max-image-preview:large on an indexable page, noindex (header and meta alike) on the rest; og:image:alt', () => {
    const doc = docOf([hero()]);
    doc.seo.ogImageMediaId = 1;
    const r = renderPlatformPage(live(page(doc, { kind: 'pricing', slug: PRICING_SLUG }), { path: '/pricing' }));
    const h = head(r.html);
    expect(h).toContain('<meta name="robots" content="max-image-preview:large">');
    expect(r.headers['X-Robots-Tag']).toBeUndefined();
    expect(h).toContain('<meta property="og:image:alt" content="شاشة الاستقبال">');
    expect(h).toContain('<meta name="twitter:image:alt" content="شاشة الاستقبال">');
    doc.seo.noindex = true;
    const n = renderPlatformPage(live(page(doc, { kind: 'pricing', slug: PRICING_SLUG }), { path: '/pricing' }));
    expect(head(n.html)).toContain('<meta name="robots" content="noindex">');
    expect(n.headers['X-Robots-Tag']).toBe('noindex');
    expect(head(renderPreviewDocument(draft(page(docOf([hero()])))).html)).toContain('<meta name="robots" content="noindex">');
  });

  it('an English page shows its own share image when it has one (ogImageMediaIdEn), the common one otherwise', () => {
    const en = { ...[...MEDIA.values()][0]!, id: 2, ogVariant: { w: 1200, h: 630, path: '/files/cd/cde-og.jpg', sha256: 'e', bytes: 1 }, alt: l('شاشة', 'The screen in English') };
    const media = new Map([...MEDIA, [2, en as typeof en]]);
    const doc = docOf([hero()]);
    doc.seo.ogImageMediaId = 1;
    (doc.seo as { ogImageMediaIdEn?: number | null }).ogImageMediaIdEn = 2;
    const p = page(doc, { kind: 'pricing', slug: PRICING_SLUG });
    expect(head(renderPlatformPage(live(p, { path: '/pricing', media })).html)).toContain('og:image" content="https://ecms.tadreb.live/files/ab/abc-og.jpg"');
    const h = head(renderPlatformPage(live(p, { lang: 'en', path: '/en/pricing', media })).html);
    expect(h).toContain('og:image" content="https://ecms.tadreb.live/files/cd/cde-og.jpg"');
    expect(h).toContain('<meta property="og:image:alt" content="The screen in English">');
  });

  it('a language listed but incomplete renders noindex, without hreflang (the sitemap leaves it out)', () => {
    const doc = docOf([hero()]);
    const p = page(doc, { title: l('صفحة', ''), langs: ['ar', 'en'], slug: 'half' });
    const r = renderPlatformPage(live(p, { lang: 'en', path: '/en/half' }));
    expect(r.status).toBe(200);
    expect(r.headers['X-Robots-Tag']).toBe('noindex');
    expect(head(r.html)).not.toContain('hreflang');
  });

  it('the speed hints: preconnect to the media CDN, the LCP picture preloaded, both Rubik subsets on an Arabic page, versioned icons, the manifest', () => {
    const doc = docOf([hero()]);
    const assets = {
      css: '/site.css?v=11111111', js: '/site.js?v=22222222', fonts: { ar: '/media/rubik-arabic.woff2', en: '/media/rubik-latin.woff2' }, fontsAlso: { ar: '/media/rubik-latin.woff2' },
      brand: { favicon: '/favicon.ico?v=aaaaaaaa', markSvg: '/brand/mark.svg?v=bbbbbbbb', appleTouch: '/brand/apple-touch-icon.png?v=cccccccc', mark192: '/brand/mark-192.png?v=d', mark512: '/brand/mark-512.png?v=e' },
      mocksCss: '/site-mocks.css?v=ffffffff',
    };
    const r = renderPlatformPage(live(page(doc), { assets, mediaBase: 'https://cdn.example/ecms/media' }));
    const h = head(r.html);
    expect(h).toContain('<link rel="preconnect" href="https://cdn.example"><link rel="dns-prefetch" href="https://cdn.example">');
    expect(h).toContain('<link rel="preload" href="/media/rubik-arabic.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/media/rubik-latin.woff2" as="font" type="font/woff2" crossorigin>');
    expect(h).toContain('<link rel="icon" href="/favicon.ico?v=aaaaaaaa" sizes="any"><link rel="icon" type="image/svg+xml" href="/brand/mark.svg?v=bbbbbbbb"><link rel="apple-touch-icon" href="/brand/apple-touch-icon.png?v=cccccccc"><link rel="manifest" href="/site.webmanifest">');
    // the English page preloads its own subset once
    expect((head(renderPlatformPage(live(page(doc), { assets, lang: 'en', path: '/en' })).html).match(/rel="preload"[^>]*as="font"/g) ?? []).length).toBe(1);
    // the hero's mock screen needs the mocks' stylesheet, right after site.css; a page without one never loads it
    expect(h).toContain('<link rel="stylesheet" href="/site.css?v=11111111"><link rel="stylesheet" href="/site-mocks.css?v=ffffffff">');
    const plain = newSection('rich-text', 'richtext01');
    Object.assign(plain.data, { body: l('نص', 'Text') });
    expect(renderPlatformPage(live(page(docOf([plain])), { assets })).html).not.toContain('site-mocks.css');
    // without a CDN: no preconnect; the preview: no manifest
    expect(head(renderPlatformPage(live(page(doc), { assets })).html)).not.toContain('preconnect');
    expect(head(renderPreviewDocument(draft(page(doc))).html)).not.toContain('rel="manifest"');
  });

  it('the LCP picture: a hero image is preloaded with its srcset and sizes; a page without one preloads none', () => {
    const h = hero();
    Object.assign(h.data, { mock: null, media: { mediaId: 1, alt: l('', '') } });
    const html = head(renderPlatformPage(live(page(docOf([h])))).html);
    expect(html).toMatch(/<link rel="preload" as="image" href="\/files\/ab\/abc-1280\.webp" imagesrcset="\/files\/ab\/abc-640\.webp 640w, \/files\/ab\/abc-1280\.webp 1280w" imagesizes="[^"]+" fetchpriority="high">/);
    expect(head(renderPlatformPage(live(page(docOf([hero()])))).html)).not.toContain('as="image"');
  });
});

describe('SEO-A: the page', () => {
  it('one h1 even when the hero has no headline in the language (the page title, for crawlers and screen readers)', () => {
    const h = hero();
    Object.assign(h.data, { title: l('', '') });
    const r = renderPlatformPage(live(page(docOf([h]), { title: l('المزايا', 'Features') })));
    expect(r.html.match(/<h1\b/g)).toHaveLength(1);
    expect(r.html).toContain('<h1 id="t-' + h.id + '" class="sr-only">المزايا</h1>');
  });

  it('a feature page shows its breadcrumb (الرئيسية › المزايا › the page); the trail is its BreadcrumbList too', () => {
    const r = renderPlatformPage(live(page(docOf([hero()]), { kind: 'feature', slug: 'features/attendance', title: l('الحضور', 'Attendance') }), { path: '/features/attendance' }));
    expect(r.html).toContain('<div class="crumbs-bar"><div class="wrap"><nav class="crumbs" aria-label="مسار التنقل"><ol role="list"><li><a href="/">الرئيسية</a></li><li><a href="/features">المزايا</a></li><li aria-current="page">الحضور</li></ol></nav></div></div>');
    expect(renderPlatformPage(live(page(docOf([hero()]), { kind: 'pricing', slug: PRICING_SLUG }))).html).not.toContain('crumbs-bar');
  });

  it('thin listings: a tag is noindex, follow; a later blog page has its own canonical and a numbered title', () => {
    const tag = view({ kind: 'blog-tag', tag: 'أخبار' });
    expect(tag.headers['X-Robots-Tag']).toBe('noindex, follow');
    expect(head(tag.html)).toContain('<meta name="robots" content="noindex, follow">');
    expect(head(tag.html)).not.toContain('hreflang');
    const many = { ...POSTS, blog: Array.from({ length: 13 }, (_, i) => post({ id: 10 + i, slug: `p-${i}` })) };
    const p2 = view({ kind: 'blog-index', page: 2 }, { posts: many, path: '/blog' });
    expect(head(p2.html)).toContain('<title>أدلة عملية لإدارة المراكز التعليمية (الصفحة 2) | ECMS Pro</title>');
    expect(head(p2.html)).toContain('<link rel="canonical" href="https://ecms.tadreb.live/blog?page=2">');
  });
});

describe('SEO-A: the host files', () => {
  it('the image sitemap: a page\'s section pictures and a post\'s cover and figures, image namespace only then', () => {
    const h = hero();
    Object.assign(h.data, { mock: null, media: { mediaId: 1, alt: l('', '') } });
    const p = { ...page(docOf([h]), { kind: 'feature', slug: 'features/attendance' }), publishedAt: '2026-10-08T12:00:00.000Z' };
    const md = l('![لقطة](/files/ab/abc-1280.webp)', 'Text');
    const xml = sitemapXml(ORIGIN, sitemapEntries({ pages: [p], posts: [post({ body: md })], categories: [], media: MEDIA }));
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain('<url><loc>https://ecms.tadreb.live/features/attendance</loc><lastmod>2026-10-08T12:00:00.000Z</lastmod>');
    expect(xml).toMatch(/<loc>https:\/\/ecms\.tadreb\.live\/features\/attendance<\/loc>[^]*?<image:image><image:loc>https:\/\/ecms\.tadreb\.live\/files\/ab\/abc-1280\.webp<\/image:loc><\/image:image>/);
    // the post: its cover (the widest web variant) once, even when its body shows the same file
    const blog = /<url><loc>https:\/\/ecms\.tadreb\.live\/blog\/launch<\/loc>.*?<\/url>/.exec(xml)![0];
    expect(blog.match(/<image:image>/g)).toHaveLength(1);
    expect(sitemapXml(ORIGIN, sitemapEntries({ pages: [], posts: [], categories: [] }))).not.toContain('xmlns:image');
  });

  it('llms.txt is generated from the published content: features, plans with prices, help — nothing hand-written', () => {
    const feature = { ...page(docOf([hero()]), { id: 2, kind: 'feature', slug: 'features/attendance', title: l('الحضور', 'Attendance') }) };
    feature.doc.seo.description = l('وصف الحضور', 'Attendance, described');
    const home = page(docOf([hero()]), { id: 1, kind: 'home', slug: 'home' });
    home.doc.seo.title = l('نظام المراكز', 'Center system');
    home.doc.seo.description = l('الوصف', 'The description');
    const txt = llmsTxt({ origin: ORIGIN, product: 'ECMS Pro', pages: [home, feature], posts: { blog: [post()], help: [], categories: [] }, plans: plans(true) });
    expect(txt.startsWith('# ECMS Pro\n\n> Center system: The description\n> نظام المراكز: الوصف\n')).toBe(true);
    expect(txt).toContain('- [Attendance](https://ecms.tadreb.live/en/features/attendance) · [الحضور](https://ecms.tadreb.live/features/attendance): Attendance, described');
    expect(txt).toMatch(/## Pricing · الأسعار\n\n- .+: \d+ EGP per month, \d+ EGP per year \(VAT included\)/);
    expect(txt).toContain('## Optional\n\n- [ECMS Pro is live](https://ecms.tadreb.live/en/blog/launch) · [أطلقنا ECMS Pro](https://ecms.tadreb.live/blog/launch)');
    // a noindex page is never named
    feature.doc.seo.noindex = true;
    expect(llmsTxt({ origin: ORIGIN, product: 'ECMS Pro', pages: [home, feature], posts: { blog: [], help: [], categories: [] }, plans: plans(false) })).not.toContain('/features/attendance');
  });

  it('the web manifest: the name, the marks at 192 / 512, a browser display (nothing to install)', () => {
    const m = JSON.parse(webManifest({ product: 'ECMS Pro', description: 'وصف', icons: { s192: '/brand/mark-192.png?v=1', s512: '/brand/mark-512.png?v=2' } }));
    expect(m).toMatchObject({ name: 'ECMS Pro', short_name: 'ECMS Pro', description: 'وصف', lang: 'ar', dir: 'rtl', start_url: '/', display: 'browser' });
    expect(m.icons).toEqual([
      { src: '/brand/mark-192.png?v=1', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: '/brand/mark-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ]);
  });
});
