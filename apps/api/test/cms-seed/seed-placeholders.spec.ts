/**
 * No raw template placeholder on any page of the seeded site (docs/QA.md Q1: two help articles showed «{{n}}» and
 * «{{name}}», and a lead form's success text «{{phone}}»). Every seeded page in both languages, with every signup mode
 * and the no-JS lead-form answers, the plans with and without prices, and every view the site renders from the seeded
 * posts — the blog (index, every tag, every post), the help center (hub, every category, every article, search), /signin
 * and its find view, the built-in 404 / 500 — goes through the site-kit seam exactly as ecms-site calls it, and no
 * `{{` is left in the HTML: not in the text, an attribute, the title or the JSON-LD. The only templates a page may carry
 * are the texts site.js fills itself (`#ecms-site-texts`), and each of those is filled by site.js with its own value.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type Lang, type SaasPlansResponse, type SignupMode } from '@ecms/shared';
import {
  renderPlatformPage, renderPlatformView, type RenderResult, type SiteCategoryView, type SiteGlobalsView, type SitePostView, type SitePostsView,
  type SiteView,
} from '../../src/site-kit/api.js';
import { SEED_CATEGORIES, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS, seedGlobals } from '../../src/cms/seed/index.js';

const S = DEFAULT_PLATFORM_SETTINGS;
const ORIGIN = 'https://ecms.tadreb.live';
const BASE_DOMAIN = 'ecms.tadreb.live';
const LANGS = ['ar', 'en'] as const;
const MODES: SignupMode[] = ['instant', 'assisted', 'off'];

const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])));
const GLOBALS: SiteGlobalsView = {
  nav: g.nav, footer: g.footer, seoDefaults: g.seo_defaults, announcement: g.announcement, consentTexts: g.consent_texts, contact: g.contact, social: g.social,
};
const plan = (prices: SaasPlansResponse['plans'][number]['prices']): SaasPlansResponse => ({
  plans: [{ code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional plan' }, tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES, highlight: true, trialDays: 14, prices }],
  vatRate: 0.14,
  currency: 'EGP',
});
/** as seeded (no price: «تواصل معنا»), and with a monthly and a yearly price (the price, saving and per-month texts) */
const PLANS = [plan([]), plan([{ period: 'month', amountGross: 1140, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }])];

const CATEGORIES: SiteCategoryView[] = SEED_CATEGORIES.map((c, i) => ({
  id: i + 1, kind: c.kind, slug: c.slug, name: c.name, description: c.description, icon: c.icon, sort: c.sort,
}));
const AT = Date.parse('2026-10-08T12:00:00.000Z');
const POSTS_LIST: SitePostView[] = SEED_POSTS.map((p, i) => ({
  id: i + 1, kind: p.kind, slug: p.slug, categoryId: CATEGORIES.find((c) => c.kind === p.kind && c.slug === p.category)!.id, title: p.title,
  excerpt: p.excerpt, body: p.body, coverMediaId: null, authorName: p.author, tags: p.tags, seo: p.seo, langs: ['ar', 'en'],
  // an edit a day later: the «آخر تحديث» line renders too
  publishedAt: new Date(AT - 60_000 * i).toISOString(), updatedAt: new Date(AT + 86_400_000).toISOString(), featured: p.featured,
}));
const POSTS: SitePostsView = {
  blog: POSTS_LIST.filter((p) => p.kind === 'blog'), help: POSTS_LIST.filter((p) => p.kind === 'help'), categories: CATEGORIES,
};

/** site.js's own templates (the copy deck's texts it fills: forms, the find view): the one block that may hold them */
const TEXTS_BLOCK = /<script type="application\/json" id="ecms-site-texts">([\s\S]*?)<\/script>/;

/** The HTML without site.js's texts block, which must hold no placeholder at all. */
function leftovers(r: RenderResult): string[] {
  const html = r.html.replace(TEXTS_BLOCK, '');
  return [...html.matchAll(/.{0,60}\{\{.{0,60}/g)].map((m) => m[0]);
}

const settings = (signupMode: SignupMode) => ({ brand: S.brand, signupMode, lifecycle: S.lifecycle, collect: true });
const enPath = (path: string, lang: Lang) => (lang === 'en' ? (path === '/' ? '/en' : `/en${path}`) : path);

describe('no raw {{placeholder}} on any page of the seeded site', () => {
  for (const [i, p] of SEED_PAGES.entries()) {
    it(`page ${p.slug}: both languages, every signup mode, the no-JS form answers, with and without prices`, () => {
      const path = p.kind === 'home' ? '/' : `/${p.slug}`;
      for (const lang of LANGS) {
        for (const signupMode of MODES) {
          for (const plans of PLANS) {
            for (const query of [{}, { sent: '1' }, { error: 'invalid' }, { error: 'rate_limited' }] as Record<string, string>[]) {
              const r = renderPlatformPage({
                lang, path: enPath(path, lang), query, origin: ORIGIN,
                page: { id: i + 1, slug: p.slug, kind: p.kind, title: p.title, langs: p.langs, doc: p.doc, legalVersion: p.legalVersion, publishedAt: '2026-10-08T12:00:00.000Z' },
                globals: GLOBALS, plans, media: new Map(), posts: POSTS, settings: settings(signupMode), preview: false, csp: 'site',
              });
              expect(r.html.length).toBeGreaterThan(1000);
              expect(leftovers(r), `${lang} ${signupMode} ${JSON.stringify(query)} ${plans.plans[0]!.prices.length ? 'priced' : ''}`).toEqual([]);
            }
          }
        }
      }
    });
  }

  const views: [string, SiteView][] = [
    ['/blog', { kind: 'blog-index', page: 1 }],
    ...[...new Set(POSTS.blog.flatMap((p) => p.tags))].map((tag): [string, SiteView] => [`/blog/tag/${tag}`, { kind: 'blog-tag', tag }]),
    ['/blog/tag/none', { kind: 'blog-tag', tag: 'none' }],
    ...POSTS.blog.map((post): [string, SiteView] => [`/blog/${post.slug}`, { kind: 'blog-post', post }]),
    ['/help', { kind: 'help-hub' }],
    ...CATEGORIES.filter((c) => c.kind === 'help').map((category): [string, SiteView] => [`/help/${category.slug}`, { kind: 'help-category', category }]),
    ...POSTS.help.map((post): [string, SiteView] => {
      const category = CATEGORIES.find((c) => c.id === post.categoryId)!;
      return [`/help/${category.slug}/${post.slug}`, { kind: 'help-article', category, post }];
    }),
    ['/help', { kind: 'help-search', q: 'الحضور', results: POSTS.help.slice(0, 4) }],
    ['/help', { kind: 'help-search', q: 'zzz', results: [] }],
    ['/help', { kind: 'help-search', q: 'a', results: 'short' }],
    ['/help', { kind: 'help-search', q: 'الحضور', results: 'rate' }],
    ['/signin', { kind: 'signin', find: false, baseDomain: BASE_DOMAIN }],
    ...(['required', 'shape', 'not_found', 'rate', 'unavailable'] as const).map((error): [string, SiteView] => [
      '/signin', { kind: 'signin', find: false, value: 'alnour', error, baseDomain: BASE_DOMAIN },
    ]),
    ['/signin', { kind: 'signin', find: true, baseDomain: BASE_DOMAIN }],
    ['/missing', { kind: 'not-found' }],
    ['/broken', { kind: 'error' }],
  ];

  it(`the site's own views over the seeded posts: ${views.length} views × 2 languages × every signup mode`, () => {
    expect(POSTS.help.length).toBeGreaterThan(10);
    for (const [path, view] of views) {
      for (const lang of LANGS) {
        for (const signupMode of MODES) {
          const r = renderPlatformView({
            lang, path: enPath(path, lang), origin: ORIGIN, view, baseDomain: BASE_DOMAIN, globals: GLOBALS, plans: PLANS[1]!, media: new Map(),
            posts: POSTS, settings: settings(signupMode), preview: false, csp: 'site',
          });
          expect(leftovers(r), `${view.kind} ${path} ${lang} ${signupMode}`).toEqual([]);
        }
      }
    }
  });

  it('the help articles that showed «{{n}}» / «{{name}}» render their reworded sentences', () => {
    for (const slug of ['take-attendance', 'self-check-in-and-cards']) {
      const post = POSTS.help.find((p) => p.slug === slug)!;
      const category = CATEGORIES.find((c) => c.id === post.categoryId)!;
      for (const lang of LANGS) {
        const r = renderPlatformView({
          lang, path: enPath(`/help/${category.slug}/${slug}`, lang), origin: ORIGIN, view: { kind: 'help-article', category, post }, baseDomain: BASE_DOMAIN,
          globals: GLOBALS, plans: PLANS[0]!, media: new Map(), posts: POSTS, settings: settings('instant'), preview: false, csp: 'site',
        });
        expect(r.status).toBe(200);
        expect(leftovers(r)).toEqual([]);
        expect(r.html).toContain(slug === 'take-attendance' ? (lang === 'ar' ? 'مع عددها' : 'with their number') : (lang === 'ar' ? 'باسمه' : 'greeted by name'));
      }
    }
  });

  it('the one block with templates is site.js\'s texts, and site.js fills each of them with its own values', () => {
    const r = renderPlatformView({
      lang: 'ar', path: '/signin', origin: ORIGIN, view: { kind: 'signin', find: true, baseDomain: BASE_DOMAIN }, baseDomain: BASE_DOMAIN, globals: GLOBALS,
      plans: PLANS[0]!, media: new Map(), posts: POSTS, settings: settings('instant'), preview: false, csp: 'site',
    });
    const texts = JSON.parse(TEXTS_BLOCK.exec(r.html)![1]!) as Record<string, string>;
    const templated = Object.entries(texts).filter(([, v]) => v.includes('{{'))
      .map(([k, v]) => `${k.replace(/^seconds\..*/, 'seconds.*')}: ${[...new Set([...v.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].join(',')}`);
    expect([...new Set(templated)].sort()).toEqual(['findBadCode: n', 'findResendWait: time', 'seconds.*: n']);
    const siteJs = readFileSync(fileURLToPath(new URL('../../../web/src/site/site.js', import.meta.url)), 'utf8');
    expect(siteJs).toContain("t('findResendWait', { time: counted('seconds', left) })");
    expect(siteJs).toContain("t('findBadCode', { n })");
    expect(siteJs).toMatch(/return t\(`\$\{base\}\.\$\{form\}`, \{ n \}\);/);
  });
});
