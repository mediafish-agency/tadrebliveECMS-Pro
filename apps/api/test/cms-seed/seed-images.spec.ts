/**
 * Every picture of the seeded platform site has its intrinsic size (small fixes 2026-10-21): the seed's pages (home,
 * features and each feature page, pricing, about, contact, demo, the landing pages, legal, the system pages) WITH the
 * media a full sync imports (manifest-media.ts: the manifest as a library, its stored variants as prepareUpload lays them
 * out), the blog (index, a tag, every post) and the help center (hub, every category, every article, a search), in both
 * languages: no `<img>` without a positive `width` and `height` (site-kit image() from the media row, Markdown images
 * from the variant they name). And the two site stylesheets state that size as the image's aspect ratio: their CSS makes
 * the heights auto, and Chrome then flags every lazy picture whose ratio is only the one the browser maps from the
 * attributes («Lazy-loaded images should have explicit dimensions»: 8 on /features/attendance before).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type CmsMediaVariant, type Lang, type SaasPlansResponse } from '@ecms/shared';
import {
  renderPlatformPage, renderPlatformView, type RenderResult, type SiteGlobalsView, type SiteMediaView, type SitePostView, type SitePostsView, type SiteView,
} from '../../src/site-kit/api.js';
import { SEED_CATEGORIES, SEED_MEDIA, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS, seedGlobals, seedMarkdown, seedPageDoc } from '../../src/cms/seed/index.js';
import { itemPaths, manifestLibrary } from './manifest-media.js';

const LANGS: readonly Lang[] = ['ar', 'en'];
const lib = manifestLibrary();

/** The manifest's items as the media rows a sync stores: the original and each wNNN WebP as variants, the og JPEG apart. */
const media = new Map<number, SiteMediaView>(SEED_MEDIA.map((it) => {
  const id = lib.ids.get(it.key)!;
  const paths = itemPaths(it);
  const variants: CmsMediaVariant[] = [];
  let og: CmsMediaVariant | null = null;
  it.files.forEach((f, i) => {
    const w = /^w(\d+)$/.exec(f.field);
    const width = f.field === 'og' ? 1200 : w ? Number(w[1]) : it.width;
    const v: CmsMediaVariant = { w: width, h: f.field === 'og' ? 630 : Math.round((width * it.height) / it.width), sha256: f.sha256, bytes: f.bytes, path: paths[i]! };
    if (f.field === 'og') og = v;
    else variants.push(v);
  });
  return [id, {
    id, mime: it.kind === 'video' ? 'video/mp4' : 'image/webp', width: it.width, height: it.height, variants, ogVariant: og, alt: it.alt, focal: null,
    kind: it.kind, durationMs: it.durationMs ?? null, posterMediaId: it.posterKey ? lib.ids.get(it.posterKey) ?? null : null,
  } as SiteMediaView];
}));

const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])), lib.ctx.media);
const GLOBALS: SiteGlobalsView = { nav: g.nav, footer: g.footer, seoDefaults: g.seo_defaults, announcement: g.announcement, consentTexts: g.consent_texts, contact: g.contact, social: g.social };
const PLANS: SaasPlansResponse = {
  plans: [{ code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional plan' }, tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES, highlight: true, trialDays: 14,
    prices: [{ period: 'month', amountGross: 1140, currency: 'EGP' }] }],
  vatRate: 0.14, currency: 'EGP',
};
const categories = SEED_CATEGORIES.map((c, i) => ({ id: i + 1, ...c }));
const posts: SitePostView[] = SEED_POSTS.map((p, i) => ({
  id: i + 1, kind: p.kind, slug: p.slug, categoryId: categories.find((c) => c.kind === p.kind && c.slug === p.category)?.id ?? null, title: p.title,
  excerpt: p.excerpt, body: { ar: seedMarkdown(p.body.ar, lib.ctx), en: seedMarkdown(p.body.en, lib.ctx) }, coverMediaId: null, authorName: p.author,
  tags: p.tags, seo: p.seo, langs: ['ar', 'en'], publishedAt: '2026-10-01T10:00:00.000Z', updatedAt: null, featured: p.featured,
}));
const POSTS: SitePostsView = { blog: posts.filter((p) => p.kind === 'blog'), help: posts.filter((p) => p.kind === 'help'), categories };
const base = {
  origin: 'https://ecms.tadreb.live', globals: GLOBALS, plans: PLANS, media, posts: POSTS,
  settings: { brand: DEFAULT_PLATFORM_SETTINGS.brand, signupMode: 'assisted' as const, lifecycle: DEFAULT_PLATFORM_SETTINGS.lifecycle, collect: true },
};
const enPath = (path: string, lang: Lang) => (lang === 'ar' ? path : path === '/' ? '/en' : `/en${path}`);

/** Every rendered document: [label, html]. */
const documents: [string, string][] = [];
const add = (label: string, r: RenderResult) => documents.push([label, r.html]);
for (const [i, p] of SEED_PAGES.entries()) {
  for (const lang of LANGS) {
    const path = p.kind === 'home' ? '/' : `/${p.slug}`;
    add(`${p.kind} /${p.slug} ${lang}`, renderPlatformPage({
      ...base, lang, path: enPath(path, lang), preview: false, csp: 'site',
      page: { id: i + 1, slug: p.slug, kind: p.kind, title: p.title, langs: p.langs, doc: seedPageDoc(p, lib.ctx), legalVersion: p.legalVersion, publishedAt: '2026-10-08T12:00:00.000Z' },
    }));
  }
}
const helpOf = (post: SitePostView) => categories.find((c) => c.id === post.categoryId)!;
const views: [string, string, SiteView][] = [
  ['blog index', '/blog', { kind: 'blog-index', page: 1 }],
  ['blog tag', '/blog', { kind: 'blog-tag', tag: POSTS.blog[0]!.tags[0]! }],
  ...POSTS.blog.map((post): [string, string, SiteView] => [`blog post ${post.slug}`, `/blog/${post.slug}`, { kind: 'blog-post', post }]),
  ['help hub', '/help', { kind: 'help-hub' }],
  ...categories.filter((c) => c.kind === 'help').map((category): [string, string, SiteView] => [`help category ${category.slug}`, `/help/${category.slug}`, { kind: 'help-category', category }]),
  ...POSTS.help.map((post): [string, string, SiteView] => [`help article ${post.slug}`, `/help/${helpOf(post).slug}/${post.slug}`, { kind: 'help-article', category: helpOf(post), post }]),
  ['help search', '/help', { kind: 'help-search', q: 'الحضور', results: POSTS.help.slice(0, 5) }],
];
for (const [label, path, view] of views) {
  for (const lang of LANGS) add(`${label} ${lang}`, renderPlatformView({ ...base, lang, path: enPath(path, lang), view, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site' }));
}

const imgs = (html: string) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
const sized = (tag: string) => /\swidth="[1-9]\d*"/.test(tag) && /\sheight="[1-9]\d*"/.test(tag);

describe('the seeded site: every picture has its intrinsic size', () => {
  it('no <img> without a width and a height, on every page type in both languages', () => {
    const unsized = documents.flatMap(([label, html]) => imgs(html).filter((t) => !sized(t)).map((t) => `${label}: ${t.slice(0, 160)}`));
    expect(unsized).toEqual([]);
    // the pictures are really there: feature pages' screenshots, the loops' stills, the help and blog figures
    const all = documents.flatMap(([, html]) => imgs(html));
    expect(all.length).toBeGreaterThan(400);
    for (const kind of ['feature ', 'help article ', 'blog post ']) expect(documents.filter(([l, h]) => l.startsWith(kind) && imgs(h).length).length, kind).toBeGreaterThan(0);
    expect(all.some((t) => t.includes('class="vid-still"'))).toBe(true);
    expect(all.some((t) => t.includes('srcset='))).toBe(true);
  });

  it('a Markdown image names a stored variant: its size is that variant’s (a figure: the library item’s)', () => {
    const article = documents.find(([l, h]) => l.startsWith('help article ') && h.includes('class="md-fig'))!;
    expect(article, 'a help article with a figure').toBeDefined();
    const fig = /<figure class="md-fig[^"]*">[\s\S]*?(<img\b[^>]*>)/.exec(article[1])![1]!;
    const src = /\ssrc="([^"]+)"/.exec(fig)![1]!;
    const row = [...media.values()].find((m) => m.variants.some((v) => v.path === src))!;
    expect(fig).toContain(`width="${row.width}" height="${row.height}"`);
  });

  it('both site stylesheets state the attributes’ ratio for a sized <img>, without specificity', () => {
    const RULE = ':where(img[width][height]) { aspect-ratio: attr(width type(<number>)) / attr(height type(<number>)); }';
    for (const f of ['_signal-pro.scss', 'themes/_base.scss']) {
      const scss = readFileSync(new URL(`../../../web/src/site/${f}`, import.meta.url), 'utf8');
      expect(scss, f).toContain(RULE);
    }
  });
});
