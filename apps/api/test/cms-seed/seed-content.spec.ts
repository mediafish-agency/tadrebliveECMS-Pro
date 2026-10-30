/**
 * The CMS seed's content (apps/api/src/cms/seed/**, docs/SAAS-DESIGN.md §2.1, §5.1, §5.2), checked with the shared
 * contracts before it ever reaches a database: every page document is valid for the block catalog and already in the
 * form the parser returns, complete in Arabic AND English (missingRequired, both languages of every text), SEO within
 * the publish limits, every link allowlisted and every same-site link pointing at something the site serves; the
 * globals in their shared shapes; the help and blog posts; the plan texts; no price anywhere; placeholder
 * testimonials never live; «قريبًا» only for the desktop app; the owner's contact data (Phase 6, 2026-10-16).
 */
import { describe, expect, it } from 'vitest';
import {
  CMS_GLOBAL_KEYS, CMS_SLUG_RE, PLATFORM_SITE_PATHS, SEO_LIMITS, SITE_BLOCKS, SPA_ROOT_PATHS, checkPlanFeatures, isAllowedImageSrc, isSafeHref,
  TAGS_MIN_CONSENT_VERSION, matchesAnyPath, missingRequired, parsePageDoc, seoTitle, siteLinkSchema, siteSeoSchema, type CmsNavLink, type L, type SiteSection,
} from '@ecms/shared';
import {
  BLOG_POSTS, HELP_ARTICLES, LEGAL_DRAFT_NOTE, SEED_CATEGORIES, SEED_GLOBAL_KEYS, SEED_LEGAL_VERSION, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE,
  ALL_GATES, NO_GATES, SEED_POSTS, checkedSeedPages, offeredPosts, pageFor, seedGlobals, seedMarkdown, seedPageDoc,
} from '../../src/cms/seed/index.js';
import { CMS_GLOBAL_SCHEMAS } from '../../src/cms/globals-schema.js';
import { manifestLibrary } from './manifest-media.js';

/** platform_settings.brand.productName: what seoTitle() appends */
const BRAND = 'ECMS Pro';

const isL = (v: unknown): v is L =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join() === 'ar,en' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string';

/** Every `{ar, en}` value inside `value`, with its path. */
function texts(value: unknown, path = ''): [string, L][] {
  if (isL(value)) return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => texts(v, `${path}.${i}`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => texts(v, path ? `${path}.${k}` : k));
  return [];
}

/** Every link target: `href` fields, Markdown links `[x](href)` and bare URLs in Markdown. */
function hrefs(value: unknown): string[] {
  if (typeof value === 'string') return [...value.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
  if (Array.isArray(value)) return value.flatMap(hrefs);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => (k === 'href' && typeof v === 'string' ? [v] : hrefs(v)));
  }
  return [];
}

const pagePath = (slug: string, kind: string) => (kind === 'home' ? '/' : kind.startsWith('system_') ? null : `/${slug}`);
const PAGE_PATHS = new Set(SEED_PAGES.map((p) => pagePath(p.slug, p.kind)).filter((p): p is string => !!p));
const HELP_PATHS = new Set(HELP_ARTICLES.map((a) => `/help/${a.category}/${a.slug}`));
const HOME = SEED_PAGES.find((p) => p.kind === 'home')!;
const HOME_ANCHORS = new Set(HOME.doc.sections.map((s) => s.anchor).filter(Boolean));

/** A same-site link the platform host answers: a seeded page, a seeded help article, a site route, the SPA's /signup. */
function resolves(href: string): boolean {
  if (!href.startsWith('/')) return true; // https / mailto / tel: allowlisted by isSafeHref
  const [pathAndQuery, anchor] = href.split('#') as [string, string | undefined];
  const path = pathAndQuery.split('?')[0]!;
  if (anchor !== undefined) return path === '/' && HOME_ANCHORS.has(anchor);
  if (PAGE_PATHS.has(path) || HELP_PATHS.has(path)) return true;
  if (['/blog', '/help', '/signin'].includes(path)) return true;
  if (path.startsWith('/features/') || path.startsWith('/legal/') || path.startsWith('/help/')) return false; // must be seeded
  return matchesAnyPath(SPA_ROOT_PATHS, path) || matchesAnyPath(PLATFORM_SITE_PATHS, path);
}

describe('CMS seed: pages', () => {
  it('has every marketing page of §5.1, each slug valid and unique', () => {
    const slugs = SEED_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(CMS_SLUG_RE.test(s), s).toBe(true);
    expect(slugs).toEqual([
      'home', 'features',
      'features/attendance', 'features/reception', 'features/payments', 'features/marks', 'features/reminders',
      'features/whatsapp-business', 'features/whatsapp-chat', 'features/center-website', 'features/portal',
      'features/learning', 'features/lms', 'features/roles', 'features/import-export', 'features/center-address',
      'features/dashboard', 'features/groups-schedules', 'features/students', 'features/books', 'features/accounting', 'features/desktop',
      // 2026-10-30: the audience pages (pages/audiences.ts)
      'features/private-tutors', 'features/teachers', 'features/tutoring-centers',
      'pricing', 'demo', 'contact', 'about', 'legal/terms', 'legal/privacy', 'legal/refund', 'legal/cookies',
      'p/whatsapp-messages', 'p/attendance-reception', 'p/fees-receipts', 'p/center-website', 'p/learning-video', 'p/books', 'p/accounting', '404', '500',
    ]);
    const kind = Object.fromEntries(SEED_PAGES.map((p) => [p.slug, p.kind]));
    expect(kind).toMatchObject({ home: 'home', features: 'features', 'features/portal': 'feature', pricing: 'pricing', demo: 'demo', contact: 'contact', about: 'about', 404: 'system_404', 500: 'system_500' });
    for (const p of SEED_PAGES) {
      expect(p.langs, p.slug).toEqual(['ar', 'en']);
      // R5: the privacy and cookie policies are version 2.0 (the lawyer's approval of 2026-10-22)
      expect(p.legalVersion, p.slug).toBe(p.kind !== 'legal' ? null : p.slug === 'legal/privacy' || p.slug === 'legal/cookies' ? '2.0' : SEED_LEGAL_VERSION);
      expect(p.title.ar && p.title.en, p.slug).toBeTruthy();
    }
  });

  it('every document is valid (sitePageDocSchema) and already in its parsed form', () => {
    expect(() => checkedSeedPages()).not.toThrow();
    for (const p of SEED_PAGES) {
      const r = parsePageDoc(p.doc);
      expect(r.success, `${p.slug}: ${r.error?.message}`).toBe(true);
      // nothing to fill in or strip: what the seed writes is what the CMS would store after a save
      expect(r.data, p.slug).toEqual(p.doc);
    }
  });

  it('is complete in Arabic and in English: no required field left empty, no text in one language only', () => {
    for (const p of SEED_PAGES) {
      for (const s of p.doc.sections) {
        for (const lang of ['ar', 'en'] as const) expect(missingRequired(s, lang), `${p.slug} ${s.id} ${lang}`).toEqual([]);
        for (const [path, t] of texts(s.data)) expect(!!t.ar.trim(), `${p.slug} ${s.id} ${path}`).toBe(!!t.en.trim());
      }
      for (const [path, t] of texts(p.title)) expect(!!t.ar && !!t.en, `${p.slug} ${path}`).toBe(true);
    }
  });

  it('every page has an h1 hero first, its SEO within the publish limits, and the system pages and legal drafts are noindex', () => {
    for (const p of SEED_PAGES) {
      expect(p.doc.sections[0]?.type, p.slug).toBe('hero');
      expect(siteSeoSchema.safeParse(p.doc.seo).success, p.slug).toBe(true);
      for (const lang of ['ar', 'en'] as const) {
        const { title, description } = p.doc.seo;
        expect(title[lang].length, `${p.slug} ${lang}`).toBeGreaterThan(0);
        // the stored part; the renderer appends « | ECMS Pro» (seoTitle), and the whole <title> stays within the limit
        expect(title[lang], `${p.slug} ${lang}`).not.toContain(BRAND);
        expect(seoTitle(title[lang], BRAND).length, `${p.slug} ${lang} title`).toBeLessThanOrEqual(SEO_LIMITS.titleMax);
        expect(description[lang].length, `${p.slug} ${lang}`).toBeGreaterThan(0);
        expect(description[lang].length, `${p.slug} ${lang} description`).toBeLessThanOrEqual(SEO_LIMITS.descriptionMax);
      }
      // Phase 7: an ad landing page is noindex too (newPageDoc('landing')): an ad's destination, never a search result;
      // SEO-D (owner decision O2): the desktop app's «قريبًا» page until the app ships
      expect(p.doc.seo.noindex, p.slug).toBe(p.kind.startsWith('system_') || p.kind === 'legal' || p.kind === 'landing' || p.slug === 'features/desktop');
    }
  });

  it('every link is allowlisted and every same-site link resolves', () => {
    for (const p of SEED_PAGES) {
      for (const h of hrefs(p.doc.sections)) {
        expect(isSafeHref(h), `${p.slug}: ${h}`).toBe(true);
        expect(resolves(h), `${p.slug}: ${h}`).toBe(true);
      }
    }
  });

  it('section ids are stable and unique across the whole seed', () => {
    const ids = SEED_PAGES.flatMap((p) => p.doc.sections.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('writes no price: the pricing blocks are bound to the plans', () => {
    const all = JSON.stringify(SEED_PAGES);
    expect(all).not.toMatch(/ج\.م|EGP/);
    const pricing = SEED_PAGES.flatMap((p) => p.doc.sections).filter((s) => s.type === 'pricing') as SiteSection<'pricing'>[];
    // 2026-10-30: the three audience pages show the plans' cards too (the honest answer on price, bound like /pricing's)
    expect(pricing.map((s) => s.variant)).toEqual(['teaser', 'cards', 'cards', 'cards', 'cards', 'payments']);
    // every public plan, but the home teaser: its one card is the Learning plan (Phase 10: the highlighted plan the trial runs on)
    expect(pricing.map((s) => s.data.planCodes)).toEqual([['learning'], [], [], [], [], []]);
  });

  it('keeps unproven or not-yet-true content off the live site, and shows what is live', () => {
    const sections = SEED_PAGES.flatMap((p) => p.doc.sections);
    // placeholder testimonials: never published as real quotes
    const quotes = sections.filter((s) => s.type === 'testimonials') as SiteSection<'testimonials'>[];
    expect(quotes.length).toBe(1);
    for (const s of quotes) {
      expect(s.hidden).toEqual({ ar: true, en: true });
      for (const q of s.data.items) expect(q.name).toEqual({ ar: 'اسم توضيحي', en: 'Placeholder name' });
    }
    // Fawry payment methods: live since Phase 2 went on (billing and enforcement on, 2026-10-15) — the four methods
    const pay = sections.find((s) => s.id === 'pricingpay') as SiteSection<'pricing'>;
    expect(pay.hidden).toBeUndefined();
    expect(pay.data.paymentMethods.map((m) => m.label.en)).toEqual(['Bank cards', 'Pay at any Fawry outlet', 'Mobile wallets', 'The myFawry app']);
    // the whole trial timeline: trial, reminders, grace, read-only, locked (DEFAULT_LIFECYCLE)
    expect((sections.find((s) => s.id === 'pricingtrial') as SiteSection<'steps'>).data.items).toHaveLength(5);
    // every CTA band carries the sales WhatsApp line (owner decision 2026-10-16)
    for (const s of sections.filter((x) => x.type === 'cta-band') as SiteSection<'cta-band'>[]) {
      expect(s.data.whatsapp?.href, s.id).toBe('https://wa.me/201125353363');
    }
    // «قريبًا» is only the desktop app (downloads paused): not on the home bento, flagged on its page and the overview
    const bento = sections.find((s) => s.id === 'homebento') as SiteSection<'feature-bento'>;
    expect(bento.data.items.filter((t) => t.soon)).toEqual([]);
    const soonPages = SEED_PAGES.filter((p) => (p.doc.sections[0] as SiteSection<'hero'>).data.eyebrow?.en === 'Coming soon').map((p) => p.slug);
    expect(soonPages).toEqual(['features/desktop']);
    const desktop = SEED_PAGES.find((p) => p.slug === 'features/desktop')!.doc.sections[0] as SiteSection<'hero'>;
    expect(desktop.data.primary?.href).toBe('/contact');
    expect(JSON.stringify(SEED_PAGES.filter((p) => p.slug !== 'features/desktop' && p.slug !== 'features').map((p) => p.doc))).not.toMatch(/قريبًا|Coming soon/);
    // the live Phase 3–5 features: full pages with their mock screen and the «جديد» eyebrow, badged on the bento (2026-10-29:
    // the WhatsApp chats tile gave its place to «الحسابات»: its badge is on the /features card); «الحسابات» likewise, with
    // its INTERACTIVE mock screen
    const newCards = (SEED_PAGES.find((p) => p.slug === 'features')!.doc.sections.find((s) => s.id === 'featuresnew') as SiteSection<'feature-grid'>).data.items;
    for (const [slug, mock] of [['whatsapp-business', 'wa-status'], ['whatsapp-chat', 'chat'], ['center-website', 'center-site'], ['portal', 'portal'], ['accounting', 'accounting']] as const) {
      const page = SEED_PAGES.find((p) => p.slug === `features/${slug}`)!;
      const hero = page.doc.sections[0] as SiteSection<'hero'>;
      expect([hero.variant, hero.data.mock, hero.data.eyebrow, hero.data.primary?.href], slug).toEqual(['mockup', mock, { ar: 'جديد', en: 'New' }, '/signup']);
      expect(page.doc.sections.map((s) => s.type), slug).toEqual(['hero', 'feature-rows', 'faq', 'blog-latest', 'cta-band']);  // SEO-D: the related guides
      const tile = bento.data.items.find((t) => t.link?.href === `/features/${slug}`);
      if (slug === 'whatsapp-chat') expect(tile, slug).toBeUndefined();
      else expect(tile?.badge, slug).toEqual({ ar: 'جديد', en: 'New' });
      expect(newCards.find((c) => c.link?.href === `/features/${slug}`)?.badge, slug).toEqual({ ar: 'جديد', en: 'New' });
    }
    // Phase 10: «التعلّم» — no mock screen shows it yet (a centered hero), «جديد», badged on the bento in the tadreb.live
    // connection's place (that page stays, on /features and in the footer)
    const learning = SEED_PAGES.find((p) => p.slug === 'features/learning')!;
    const lh = learning.doc.sections[0] as SiteSection<'hero'>;
    expect([lh.variant, lh.data.mock, lh.data.eyebrow, lh.data.primary?.href]).toEqual(['centered', null, { ar: 'جديد', en: 'New' }, '/signup']);
    expect(learning.doc.sections.map((s) => s.type)).toEqual(['hero', 'feature-rows', 'faq', 'blog-latest', 'cta-band']);
    expect(bento.data.items.find((t) => t.link?.href === '/features/learning')?.badge).toEqual({ ar: 'جديد', en: 'New' });
    expect(bento.data.items.some((t) => t.link?.href === '/features/lms')).toBe(false);
  });

  it('the home page follows the M1.1 mock as Phase 6 extended it, block by block', () => {
    expect(HOME.doc.sections.map((s) => `${s.type}:${s.variant}`)).toEqual([
      // 2026-10-30: the audience block after «لمن ECMS Pro؟» (pages/audiences.ts), the three audience pages' links
      'hero:split', 'stats:facts', 'feature-rows:pairs', 'feature-bento:default', 'feature-rows:alternate', 'feature-grid:cards', 'feature-grid:cards', 'product-tour:tabs',
      'feature-grid:cards', 'steps:row', 'testimonials:cards', 'pricing:teaser', 'faq:two-columns', 'cta-band:contrast',
    ]);
    const [hero, , , bento, showcase, who, audiences, tour] = HOME.doc.sections as [
      SiteSection<'hero'>, SiteSection, SiteSection, SiteSection<'feature-bento'>, SiteSection<'feature-rows'>, SiteSection<'feature-grid'>, SiteSection<'feature-grid'>, SiteSection<'product-tour'>,
    ];
    expect(audiences.data.items.map((i) => i.link?.href)).toEqual(['/features/private-tutors', '/features/teachers', '/features/tutoring-centers']);
    expect(hero.data.mock).toBe('pos'); // the composed stage
    expect(hero.data.flow).toHaveLength(4);
    // 7+5, 5+7, 4+4+4 twice, 7+5 (§9.7): the twelve tiles the catalog allows
    expect(bento.data.items.map((t) => t.size).join('')).toBe('lmmlsssssslm');
    expect(bento.data.items.every((t) => t.link)).toBe(true);
    // a tile without a picture is a badged new feature (BENTO_VISUALS has none for them: the showcase draws them); Phase 11:
    // the dashboard (its «kpis» mock screen) and the groups took the roles and import tiles' row, unbadged; 2026-10-29:
    // «الكتب والمذكرات» took the reminders tile (/features/reminders stays on /features); then «الحسابات» the WhatsApp chats
    // tile (the chats stay on this page three times: the pairs, the «الجديد» showcase, the tour; and on /features)
    expect(bento.data.items.filter((t) => !t.visual).map((t) => [t.link?.href, t.badge?.ar])).toEqual([
      ['/features/whatsapp-business', 'جديد'], ['/features/accounting', 'جديد'], ['/features/center-website', 'جديد'], ['/features/portal', 'جديد'],
      ['/features/books', 'جديد'], ['/features/learning', 'جديد'], ['/features/dashboard', undefined], ['/features/groups-schedules', undefined],
    ]);
    expect(bento.data.items.some((t) => t.link?.href === '/features/reminders')).toBe(false);
    // 2026-10-29: «الحسابات» first, with the interactive mock screen
    expect(showcase.data.items.map((r) => r.mock)).toEqual(['accounting', 'wa-status', 'chat', 'center-site', 'portal']);
    expect(who.data.items.map((i) => i.title.en)).toEqual(['The center owner', 'The secretary and the front desk', 'The teacher', 'The parent']);
    expect(tour.data.tabs.map((t) => t.mock)).toEqual(['attendance', 'chat', 'kiosk', 'student-account', 'results', 'kpis']);
    expect(tour.design?.background).toBe('contrast');
    // at most two ink bands, never adjacent; white and paper alternate among the visible sections (§9.3)
    for (const p of SEED_PAGES) {
      const bands = p.doc.sections.filter((s) => !s.hidden?.ar)
        .map((s) => (s.type === 'cta-band' ? 'ink' : s.design?.background === 'contrast' ? 'ink' : s.design?.background ?? 'default'));
      expect(bands.filter((b) => b === 'ink').length, p.slug).toBeLessThanOrEqual(2);
      bands.forEach((b, i) => {
        const closesHero = i === 1 && b === 'muted' && bands[0] === 'muted'; // the trust bar, the plan card, a form
        if (i > 0) expect(closesHero || b !== bands[i - 1], `${p.slug}: ${bands.join(' ')}`).toBe(true);
      });
    }
  });

  it('legal pages carry the draft notice above the text, a version, and stay out of search results while drafts', () => {
    expect(SEED_PAGES.filter((x) => x.kind === 'legal').map((x) => x.slug)).toEqual(['legal/terms', 'legal/privacy', 'legal/refund', 'legal/cookies']);
    for (const p of SEED_PAGES.filter((x) => x.kind === 'legal')) {
      expect(p.doc.seo.noindex, p.slug).toBe(true);
      const body = (p.doc.sections[1] as SiteSection<'rich-text'>).data.body;
      expect(body.ar.startsWith(LEGAL_DRAFT_NOTE.ar), p.slug).toBe(true);
      expect(body.en.startsWith(LEGAL_DRAFT_NOTE.en), p.slug).toBe(true);
      expect(p.legalVersion).toBe(p.slug === 'legal/privacy' || p.slug === 'legal/cookies' ? '2.0' : '1.0');
    }
  });
});

describe('CMS seed: the pages WITH the media (Phase 7, P7-E)', () => {
  const lib = manifestLibrary();
  const keyOf = new Map([...lib.ids].map(([k, id]) => [id, k]));
  const withMedia = SEED_PAGES.filter((p) => p.media).map((p) => ({ p, doc: seedPageDoc(p, lib.ctx) }));
  /** every media id of a value with the key it names */
  const mediaKeys = (v: unknown): string[] => {
    if (Array.isArray(v)) return v.flatMap(mediaKeys);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const own = typeof o['mediaId'] === 'number' ? [keyOf.get(o['mediaId'] as number) ?? `#${String(o['mediaId'])}`] : [];
      return [...own, ...Object.values(o).flatMap(mediaKeys)];
    }
    return [];
  };

  it('every page with media is valid, in its parsed form, with unique section ids', () => {
    expect(withMedia.length).toBeGreaterThan(0);
    for (const { p, doc } of withMedia) {
      const r = parsePageDoc(doc);
      expect(r.success, `${p.slug}: ${r.error?.message}`).toBe(true);
      expect(r.data, p.slug).toEqual(doc);
      const ids = doc.sections.map((x) => x.id);
      expect(new Set(ids).size, p.slug).toBe(ids.length);
    }
    expect([...lib.unknown]).toEqual([]);
  });

  it('complete in both languages, links resolving, each language its own pictures', () => {
    for (const { p, doc } of withMedia) {
      for (const sec of doc.sections) {
        for (const lang of ['ar', 'en'] as const) {
          if (sec.hidden?.[lang]) continue;
          expect(missingRequired(sec, lang), `${p.slug} ${sec.id} ${lang}`).toEqual([]);
          // a section shown in one language only shows that language's screenshots (a loop clip exists in Arabic only)
          if (sec.hidden?.[lang === 'ar' ? 'en' : 'ar']) {
            for (const k of mediaKeys(sec.data)) expect(k.endsWith(`.${lang}`), `${p.slug} ${sec.id}: ${k}`).toBe(true);
          }
        }
        for (const [path, t] of texts(sec.data)) expect(!!t.ar.trim(), `${p.slug} ${sec.id} ${path}`).toBe(!!t.en.trim());
        for (const h of hrefs(sec.data)) expect(resolves(h), `${p.slug}: ${h}`).toBe(true);
      }
      // the share image is an og.* item
      if (doc.seo.ogImageMediaId !== null) expect(keyOf.get(doc.seo.ogImageMediaId), p.slug).toMatch(/^og\./);
    }
  });

  it('bands alternate and at most two ink bands, in each language', () => {
    for (const { p, doc } of withMedia) {
      for (const lang of ['ar', 'en'] as const) {
        const bands = doc.sections.filter((x) => !x.hidden?.[lang])
          .map((x) => (x.type === 'cta-band' ? 'ink' : x.design?.background === 'contrast' ? 'ink' : x.design?.background ?? 'default'));
        expect(bands.filter((b) => b === 'ink').length, `${p.slug} ${lang}`).toBeLessThanOrEqual(2);
        bands.forEach((b, i) => {
          const closesHero = i === 1 && b === 'muted' && bands[0] === 'muted';
          if (i > 0) expect(closesHero || b !== bands[i - 1], `${p.slug} ${lang}: ${bands.join(' ')}`).toBe(true);
        });
      }
    }
  });

  // Phase 10 (S6): /features/learning shows its real screens and has its share image like every live feature page
  it('the 22 live feature pages show real screens in both languages, and every feature page has its share image', () => {
    const features = withMedia.filter(({ p }) => p.kind === 'feature');
    // 2026-10-29 (acc-content): «الحسابات», the 19th live one (20 with the desktop app's «قريبًا» page)
    // 2026-10-30: the three audience pages (22 live, 23 with it): no media of their own, so an existing share image
    expect(features.map(({ p }) => p.slug)).toHaveLength(23);
    const AUDIENCE_OG: Record<string, string> = { 'features/private-tutors': 'attendance', 'features/teachers': 'marks', 'features/tutoring-centers': 'reception' };
    for (const { p, doc } of features) {
      expect(keyOf.get(doc.seo.ogImageMediaId ?? -1), p.slug).toBe(`og.feat.${AUDIENCE_OG[p.slug] ?? p.slug.slice('features/'.length)}`);
      if (p.slug === 'features/desktop') continue;
      for (const lang of ['ar', 'en'] as const) {
        const shots = doc.sections.find((x) => x.type === 'feature-rows' && (x.id.endsWith(`shots${lang}`) || (p.slug in AUDIENCE_OG && x.id.endsWith(lang)))) as SiteSection<'feature-rows'> | undefined;
        expect(shots?.data.items.length ?? 0, `${p.slug} ${lang}`).toBeGreaterThan(0);
        for (const it of shots!.data.items) expect([it.frame, it.media !== null], `${p.slug} ${lang}`).toEqual([expect.stringMatching(/^(browser|phone)$/), true]);
      }
    }
  });
});

describe('CMS seed: globals', () => {
  const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])));
  const links = (list: CmsNavLink[]): CmsNavLink[] => list.flatMap((x) => [x, ...links(x.children ?? [])]);

  it('seeds every global key', () => {
    expect([...SEED_GLOBAL_KEYS].sort()).toEqual([...CMS_GLOBAL_KEYS].sort());
    for (const k of SEED_GLOBAL_KEYS) expect(g[k], k).toBeTruthy();
  });

  it('menus: allowlisted links that resolve, page links carrying the page id', () => {
    const all = [...links(g.nav.items), ...g.footer.columns.flatMap((c) => links(c.links))];
    expect(g.footer.columns).toHaveLength(4);
    // the globals schema's limits (cms/globals-schema.ts): at most 12 links in a footer column (2026-10-29: «الكتب والمذكرات»
    // took «الحضور الذاتي»'s link to stay within them)
    for (const c of g.footer.columns) expect(c.links.length, c.title.en).toBeLessThanOrEqual(12);
    expect(CMS_GLOBAL_SCHEMAS.footer.safeParse(g.footer).success).toBe(true);
    for (const x of all) {
      expect(siteLinkSchema.safeParse({ label: x.label, href: x.href }).success, x.href).toBe(true);
      expect(resolves(x.href), x.href).toBe(true);
      const page = SEED_PAGES.find((p) => pagePath(p.slug, p.kind) === x.href);
      if (page) expect(x.pageId, x.href).toBe(SEED_PAGES.indexOf(page) + 1);
    }
    expect(siteLinkSchema.safeParse(g.nav.cta).success).toBe(true);
    expect(siteLinkSchema.safeParse(g.announcement.link).success).toBe(true);
    expect(resolves(g.announcement.link!.href)).toBe(true);
    // without page ids (the spec's pure call) the links still stand on their href
    expect(seedGlobals().nav.items.every((x) => x.pageId === null)).toBe(true);
  });

  it('every text is bilingual and within the catalog limits', () => {
    for (const k of SEED_GLOBAL_KEYS) for (const [path, t] of texts(g[k])) expect(!!t.ar.trim(), `${k}.${path}`).toBe(!!t.en.trim());
    expect(SITE_BLOCKS.announcement.schema.safeParse({ text: g.announcement.text, link: g.announcement.link }).success).toBe(true);
    // R5: version 2, the texts that name the vendors (the tags need TAGS_MIN_CONSENT_VERSION)
    expect(g.consent_texts.version).toBe(2);
    expect(g.consent_texts.version).toBe(TAGS_MIN_CONSENT_VERSION);
    expect(g.signup_texts.termsLabel.ar).toContain('{{terms}}');
    expect(g.signup_texts.privacyLabel.en).toContain('{{privacy}}');
    expect(g.signup_texts.assistedSuccessText.ar).toContain('{{phone}}');
    expect(g.footer.legalLine.en).toContain('{{year}}');
    // the <title> template gives exactly the shared «page | site» rule the SEO lengths above were checked against
    for (const lang of ['ar', 'en'] as const) {
      const filled = g.seo_defaults.titleTemplate[lang].replace('{{page}}', 'الأسعار').replace('{{site}}', BRAND);
      expect(filled, lang).toBe(seoTitle('الأسعار', BRAND));
    }
  });

  it('contact data is the owner’s decision only: the sales WhatsApp and phone, the Facebook page; no email, address, hours or other social accounts', () => {
    expect(g.contact).toEqual({ phones: ['+201125353363'], whatsapp: '+201125353363', email: null, address: { ar: '', en: '' }, hours: { ar: '', en: '' } });
    // SEO-A (2026-10-29): the ads Page «tadreb.live» — the footer's link and the Organization's sameAs
    expect(g.social).toEqual({ facebook: 'https://www.facebook.com/441909706357219', instagram: null, youtube: null, linkedin: null, tiktok: null, x: null });
    expect(g.seo_defaults.verification).toEqual({});
  });
});

describe('CMS seed: posts, categories, plan', () => {
  it('24 blog posts and 50 help articles, each in an existing category of its kind', () => {
    // Phase 10: the 12th, «باقة التعلّم» (news); 2026-10-29 (acc-content): the 13th and 14th, the accounting guides; SEO-D
    // phase 2: the 15th to 24th, the pillar guide (the newest, featured) and its nine cluster guides
    expect(BLOG_POSTS).toHaveLength(24);
    // Phase 9 (L-P): the 21st, «التعلّم: المقررات والاختبارات الإلكترونية»; Phase 8 (P8-R): the 22nd, «جهاز لوحي للحضور
    // الذاتي بتطبيق ECMS Pro»; Phase 9b: the 23rd to 25th, «دروس الفيديو المحمي», «الاختبارات الإلكترونية: أنواع الأسئلة
    // والتصحيح» and «أدوات كتابة الدروس: الإطارات والرسوم والصيغ»; Phase 11 (W2): the 26th to 33rd (master data, the student
    // page, lists, importing the other lists, the reception tabs, the domain, my settings, the learners' guide); R6: the
    // 34th, «إعادة تهيئة بيانات المركز» (the owner's reset); the 35th, «الكتب والمذكرات: الأصناف والمخزون والبيع في
    // الاستقبال» (docs/INVENTORY.md); 2026-10-29: the category «الكتب والمذكرات» with 35 rewritten and the 36th to 38th
    // (receiving and counts, the reception, orders and returns); the guided tours (tour-int): the 39th, «الجولة الإرشادية
    // ACC-2 (2026-10-30): four more in «الحسابات» (files 46–48 and 50; 49 is SEO-B's). // وقائمة البدء»; ACC-1: the 40th to 45th, the category «الحسابات» (docs/ACCOUNTING.md); SEO-B: the 46th, «ظهور موقع
    // مركزك في جوجل» (file 49)
    expect(HELP_ARTICLES).toHaveLength(50);
    expect(SEED_POSTS).toHaveLength(74);
    // SEO-D: the pillar is the featured post (posts.ts BLOG_ORDER's first)
    expect(SEED_POSTS.filter((p) => p.kind === 'blog' && p.featured).map((p) => p.slug)).toEqual(['private-tutoring-center-guide']);
    const cats = new Set(SEED_CATEGORIES.map((c) => `${c.kind}:${c.slug}`));
    expect(cats.size).toBe(SEED_CATEGORIES.length);
    for (const p of SEED_POSTS) {
      expect(CMS_SLUG_RE.test(p.slug), p.slug).toBe(true);
      expect(cats.has(`${p.kind}:${p.category}`), p.slug).toBe(true);
    }
    for (const kind of ['blog', 'help'] as const) {
      const slugs = SEED_POSTS.filter((p) => p.kind === kind).map((p) => p.slug);
      expect(new Set(slugs).size, kind).toBe(slugs.length);
      expect(SEED_POSTS.filter((p) => p.kind === kind && p.featured), kind).toHaveLength(1);
    }
    // every help category has articles
    for (const c of SEED_CATEGORIES.filter((x) => x.kind === 'help')) expect(SEED_POSTS.some((p) => p.category === c.slug), c.slug).toBe(true);
  });

  it('bilingual titles, excerpts and bodies; SEO within the limits', () => {
    for (const p of SEED_POSTS) {
      for (const [path, t] of texts({ title: p.title, excerpt: p.excerpt, body: p.body, author: p.author })) {
        expect(!!t.ar.trim() && !!t.en.trim(), `${p.slug} ${path}`).toBe(true);
      }
      expect(siteSeoSchema.safeParse(p.seo).success, p.slug).toBe(true);
      for (const lang of ['ar', 'en'] as const) {
        expect(p.seo.title[lang], `${p.slug} ${lang}`).not.toContain(BRAND);
        expect(seoTitle(p.seo.title[lang], BRAND).length, `${p.slug} ${lang}`).toBeLessThanOrEqual(SEO_LIMITS.titleMax);
        expect(p.seo.description[lang].length, `${p.slug} ${lang}`).toBeLessThanOrEqual(SEO_LIMITS.descriptionMax);
      }
      if (p.kind === 'blog') expect(p.tags.length, p.slug).toBeGreaterThan(0);
    }
  });

  it('Markdown bodies: no raw HTML block, links allowlisted and resolving, images only uploaded files, no review notes', () => {
    const lib = manifestLibrary();
    for (const p of SEED_POSTS) {
      for (const lang of ['ar', 'en'] as const) {
        const source = p.body[lang];
        // Phase 7: a figure names a manifest image of the article's own language, with alt text; resolved, an uploaded file
        for (const m of source.matchAll(/!\[([^\]]*)\]\(media:([a-z0-9.-]+)(?:\s+"([^"]*)")?\)/g)) {
          const item = lib.ctx.items.get(m[2]!);
          expect(item?.kind, `${p.slug} ${lang}: ${m[2]}`).toBe('image');
          expect(m[2]!.endsWith(`.${lang}`) || m[2]!.startsWith('og.'), `${p.slug} ${lang}: ${m[2]} is another language's picture`).toBe(true);
          expect(m[1]!.trim().length, `${p.slug} ${lang}: ${m[2]} has no alt`).toBeGreaterThan(10);
          expect((m[3] ?? '').replace(/^(browser|phone):/, '').trim().length, `${p.slug} ${lang}: ${m[2]} has no caption`).toBeGreaterThan(3);
        }
        const body = seedMarkdown(source, lib.ctx);
        expect(body.split('\n').length, `${p.slug} ${lang}: a figure line was dropped`).toBe(source.split('\n').length);
        for (const h of hrefs(body)) {
          expect(isSafeHref(h), `${p.slug}: ${h}`).toBe(true);
          expect(resolves(h), `${p.slug}: ${h}`).toBe(true);
        }
        for (const m of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) expect(isAllowedImageSrc(m[1]), `${p.slug}: ${m[1]}`).toBe(true);
        expect(body, p.slug).not.toMatch(/\[(للمراجعة|REVIEW)\b/);
        expect(body, p.slug).not.toMatch(/docs\/|\.md\b/); // no repository paths on the public site
        expect(source.trim(), p.slug).toBe(source);
      }
    }
  });

  it('the plan texts pass the plan-features check', () => {
    expect(checkPlanFeatures(SEED_PLAN_FEATURES)).toMatchObject({ ok: true });
    expect(SEED_PLAN_TAGLINE.ar && SEED_PLAN_TAGLINE.en).toBeTruthy();
  });
});

/* ------------------------------------------------------------------ R5: content held until the app ships */

describe('CMS seed: the app content is gated (R5, cms/seed/gates.ts)', () => {
  /** what talks about the mobile app (its stores, its name as an app, «download the app») */
  const APP_RE = /Google Play|App Store|تطبيق المحمول|تطبيق ECMS Pro|mobile app|ECMS Pro app|نزّل التطبيق|تطبيقات ECMS Pro|ECMS Pro apps/i;

  it('only help/kiosk-tablet needs the app (and, p9b-int, only help/protected-video needs protected video); only the privacy policy has a gated part', () => {
    expect(SEED_POSTS.filter((p) => p.requires).map((p) => `${p.kind}/${p.slug}:${p.requires}`)).toEqual(['help/kiosk-tablet:apps', 'help/protected-video:video']);
    expect(SEED_PAGES.filter((p) => p.gated).map((p) => `${p.slug}:${p.gated!.requires}`)).toEqual(['legal/privacy:apps']);
    expect(offeredPosts(SEED_POSTS, NO_GATES)).toHaveLength(SEED_POSTS.length - 2);
    expect(offeredPosts(SEED_POSTS, new Set(['apps'] as const))).toHaveLength(SEED_POSTS.length - 1);
    expect(offeredPosts(SEED_POSTS, ALL_GATES)).toHaveLength(SEED_POSTS.length);
  });

  it('with every gate closed, nothing the site publishes talks about the mobile app', () => {
    const published = JSON.stringify([
      SEED_PAGES.map((p) => pageFor(p, NO_GATES).doc), offeredPosts(SEED_POSTS, NO_GATES).map((p) => [p.title, p.excerpt, p.body, p.seo]), seedGlobals(),
    ]);
    expect(published.match(APP_RE)).toBeNull();
    // and the gated content does (the spec is not a rubber stamp)
    expect(JSON.stringify(SEED_POSTS.find((p) => p.slug === 'kiosk-tablet')!.body)).toMatch(APP_RE);
    expect(JSON.stringify(pageFor(SEED_PAGES.find((p) => p.slug === 'legal/privacy')!, ALL_GATES).doc)).toMatch(APP_RE);
  });

  it('the privacy policy without its apps section numbers its sections 1–11 in both languages; with it, 1–12', () => {
    const headings = (p: (typeof SEED_PAGES)[number], lang: 'ar' | 'en') =>
      (p.doc.sections[1] as SiteSection<'rich-text'>).data.body[lang].split('\n').filter((x) => x.startsWith('### ')).map((x) => x.replace(/^### (\S+)\. .*$/, '$1'));
    const privacy = SEED_PAGES.find((p) => p.slug === 'legal/privacy')!;
    expect(headings(privacy, 'en')).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
    expect(headings(privacy, 'ar')).toEqual(['١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩', '١٠', '١١']);
    const open = pageFor(privacy, ALL_GATES);
    expect(headings(open, 'en')).toHaveLength(12);
    expect(headings(open, 'ar').at(-1)).toBe('١٢');
    expect(open.gated).toBeUndefined();
    expect(open.legalVersion).toBe(privacy.legalVersion);
  });
});
