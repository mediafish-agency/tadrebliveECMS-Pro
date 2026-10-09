/**
 * Hostile values in EVERY field around the page blocks (blocks.spec poisons the blocks themselves): the published globals
 * (nav, footer, consent texts, announcement, contact, social, SEO defaults), the brand settings, the plans, media rows,
 * posts and categories — rendered through every page kind and every view, Arabic and English. The whole document must
 * stay inert: only site-kit's own tags and attributes, no event handler, every URL attribute same-site / https / mailto /
 * tel, every srcset entry an uploaded file, and every <script> either /site.js or a JSON data block that still parses.
 */
import { describe, expect, it } from 'vitest';
import { renderPlatformPage, renderPlatformView, type SiteGlobalsView, type SiteMediaView, type SitePostsView } from '../../src/site-kit/api.js';
import { MEDIA, SETTINGS, l, live, page, plans, post, showcaseDocs } from './fixtures.js';

const P = [
  '"><img src=x onerror=alert(1)>', "'><svg onload=alert(1)>", '</script><script>alert(1)</script>', '\u2028\u2029</title><script>x</script>',
  'javascript:alert(1)', ' JaVaScRiPt:alert(1)', '//evil.com', 'data:text/html,<script>alert(1)</script>', '{{page}}<b>', '&lt;script&gt;',
];
const pick = (i: number) => P[i % P.length]!;
const LP = (i: number) => l(pick(i), pick(i + 1));

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
const TAG = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>"']+(?:="[^"]*")?)*)\s*\/?>/g;
const ATTR = /\s+([^\s=>"']+)(?:="([^"]*)")?/g;
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'xlink:href', 'content']);

function check(doc: string, label: string): void {
  // the scripts: /site.js, or JSON data blocks that parse (nothing closed them early)
  for (const m of doc.matchAll(SCRIPT)) {
    const attrs = m[1]!;
    const src = /\ssrc="([^"]*)"/.exec(attrs)?.[1];
    if (src) expect(src, label).toMatch(/^\/site\.js(\?v=[0-9a-f]{8})?$/);
    else {
      expect(attrs, `${label} script type`).toMatch(/^ type="application\/(ld\+)?json"( id="ecms-site(-texts|-api)?")?$/);
      expect(() => JSON.parse(m[2]!), `${label} JSON block`).not.toThrow();
    }
  }
  const markup = doc.replace(SCRIPT, '');
  for (const m of markup.matchAll(TAG)) {
    const tag = m[1]!.toLowerCase();
    expect(['script', 'iframe', 'object', 'embed', 'base', 'frame', 'style'], `${label} <${tag}>`).not.toContain(tag);
    for (const a of m[2]!.matchAll(ATTR)) {
      const name = a[1]!.toLowerCase();
      const value = a[2] ?? '';
      expect(name.startsWith('on'), `${label} <${tag} ${name}>`).toBe(false);
      if (tag === 'meta' && name === 'http-equiv') throw new Error(`${label}: <meta http-equiv>`);
      if (URL_ATTRS.has(name) && !(tag === 'meta')) {
        expect(/^(\/(?!\/)|#|https:\/\/|mailto:|tel:|$)/.test(value), `${label} <${tag} ${name}="${value}">`).toBe(true);
      }
      if (name === 'srcset') for (const part of value.split(',')) expect(part.trim(), `${label} srcset`).toMatch(/^\/files\/[\w/.-]+ \d+w$/);
      if (name === 'style') expect(value, label).not.toMatch(/url\(|expression|[<>@]|javascript/i);
    }
  }
  // every "<" left is the start of a well-formed tag: no stray markup
  expect(markup.replace(TAG, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!doctype html>/i, ''), label).not.toMatch(/</);
}

const poisonGlobals = (): SiteGlobalsView => ({
  nav: { items: [{ label: LP(0), href: '/x"onmouseover="a' }, { label: LP(1), href: 'JAVASCRIPT:alert(1)', children: [{ label: LP(2), href: '//evil.com' }] }], cta: { label: LP(3), href: 'data:text/html,x' } } as unknown as SiteGlobalsView['nav'],
  footer: { columns: [{ title: LP(4), links: [{ label: LP(5), href: '/ok' }, { label: LP(6), href: ' javascript:x' }] }], legalLine: LP(7), poweredBy: true } as unknown as SiteGlobalsView['footer'],
  seoDefaults: { titleTemplate: l('{{page}} </title><script>alert(1)</script> {{site}}', '{{page}}"><x'), description: LP(8), ogImageMediaId: 7, verification: { 'google-site-verification': '"><script>', 'msvalidate.01': 'ok_1' } } as unknown as SiteGlobalsView['seoDefaults'],
  announcement: { enabled: true, text: LP(9), link: { label: LP(0), href: 'javascript:alert(1)' }, startsAt: null, endsAt: null } as unknown as SiteGlobalsView['announcement'],
  consentTexts: { version: 2, title: LP(1), body: LP(2), acceptAll: LP(3), rejectAll: LP(4), customize: LP(5), save: LP(6), necessary: LP(7), analytics: LP(8), marketing: LP(9), settingsLink: LP(0) } as unknown as SiteGlobalsView['consentTexts'],
  contact: { email: '</script><script>alert(1)</script>@x.com', phones: ['\u2028</script>'] } as unknown as SiteGlobalsView['contact'],
  social: { facebook: 'https://facebook.com/"><script>', youtube: 'https://x.com/a\u2028', 'on"x': 'https://ok.com' } as unknown as SiteGlobalsView['social'],
});

const MEDIA2: ReadonlyMap<number, SiteMediaView> = new Map([...MEDIA, [7, {
  id: 7, mime: 'image/jpeg', width: 10, height: 10, variants: [{ w: 1, path: '/files/a.jpg 9999w, javascript:alert(1)' }, { w: 2, path: '/files/b,c.jpg' }, { w: 3, path: '/files/ok.jpg' }],
  ogVariant: { w: 1200, h: 630, path: 'https://evil/og.jpg' }, alt: LP(3), focal: null,
} as unknown as SiteMediaView]]);

const POSTS2: SitePostsView = {
  blog: [post({ title: LP(0), excerpt: LP(1), body: LP(2), authorName: LP(3), tags: ['<x>', 'news'], seo: { title: LP(4), description: LP(5), ogImageMediaId: 7, noindex: false } as never })],
  help: [post({ id: 2, kind: 'help', slug: 'a', categoryId: 10, title: LP(6), excerpt: LP(7), body: LP(8), tags: [] })],
  categories: [{ id: 10, kind: 'help', slug: 'reception', name: LP(9), description: LP(0), icon: '"><script>', sort: 1 }],
};

describe('hostile values around the blocks', () => {
  it('leave every page and view inert: globals, brand, plans, media rows, posts, categories, the /signin value', () => {
    const globals = poisonGlobals();
    const settings = { ...SETTINGS, brand: { ...SETTINGS.brand, productName: LP(1), supportEmail: '</script>@x', salesWhatsApp: '2010"><x' } } as typeof SETTINGS;
    const pl = plans(true);
    pl.plans[0]!.name = LP(2);
    pl.plans[0]!.tagline = LP(3);
    pl.plans[0]!.code = '</script><x>';
    pl.plans[0]!.features = [{ icon: '"><script>', text: LP(4) }];
    for (const doc of showcaseDocs()) {
      for (const lang of ['ar', 'en'] as const) {
        const base = live(page(doc, { title: LP(5), doc: { ...doc, seo: { ...doc.seo, title: LP(6), description: LP(7), ogImageMediaId: 7 } } }), { lang, globals, settings, plans: pl, media: MEDIA2, posts: POSTS2 });
        check(renderPlatformPage(base).html, `page ${lang}`);
        check(renderPlatformPage({ ...base, page: { ...base.page, kind: 'pricing' } }).html, `pricing ${lang}`);
        const v = { ...base, baseDomain: 'ecms.tadreb.live' } as const;
        for (const view of [
          { kind: 'blog-index', page: 1 }, { kind: 'blog-tag', tag: 'news' }, { kind: 'blog-post', post: POSTS2.blog[0]! }, { kind: 'help-hub' },
          { kind: 'help-category', category: POSTS2.categories[0]! }, { kind: 'help-article', category: POSTS2.categories[0]!, post: POSTS2.help[0]! },
          { kind: 'help-search', q: pick(0), results: POSTS2.help }, { kind: 'signin', find: false, value: pick(2), error: 'shape', baseDomain: '"><x' },
          { kind: 'signin', find: true, baseDomain: 'x' }, { kind: 'not-found' }, { kind: 'error' },
        ] as const) {
          const r = renderPlatformView({ ...v, path: '/x"y', view: view as never });
          check(r.html, `view ${view.kind} ${lang}`);
        }
      }
    }
  });
});
