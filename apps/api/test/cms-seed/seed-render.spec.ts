/**
 * The seeded site through the site-kit seam (src/site-kit/api.ts, docs/CONTRACTS.md «site-kit seam»), as ecms-site
 * renders it: every page in both languages, with the seeded globals and the `standard` plan as /pricing binds it
 * (texts, no price). True of the p1-0b placeholder and of S1's renderer alike: the status of each kind, every visible
 * section in the DOM by id and no hidden one, the `<title>` built by the shared rule from the stored SEO title.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, seoTitle, type SaasPlansResponse } from '@ecms/shared';
import { renderPlatformPage, type SiteGlobalsView } from '../../src/site-kit/api.js';
import { SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, seedGlobals } from '../../src/cms/seed/index.js';

const S = DEFAULT_PLATFORM_SETTINGS;
const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])));
const GLOBALS: SiteGlobalsView = {
  nav: g.nav, footer: g.footer, seoDefaults: g.seo_defaults, announcement: g.announcement, consentTexts: g.consent_texts, contact: g.contact, social: g.social,
};
const PLANS: SaasPlansResponse = {
  plans: [{ code: 'standard', name: { ar: 'الباقة الاحترافية', en: 'Professional plan' }, tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES, highlight: true, trialDays: 14, prices: [] }],
  vatRate: 0.14,
  currency: 'EGP',
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

describe('the seeded site through the site-kit seam', () => {
  for (const [i, p] of SEED_PAGES.entries()) {
    for (const lang of ['ar', 'en'] as const) {
      it(`${p.slug} (${lang})`, () => {
        const path = p.kind === 'home' ? '/' : `/${p.slug}`;
        const r = renderPlatformPage({
          lang, path: lang === 'en' ? (path === '/' ? '/en' : `/en${path}`) : path, origin: 'https://ecms.tadreb.live',
          page: { id: i + 1, slug: p.slug, kind: p.kind, title: p.title, langs: p.langs, doc: p.doc, legalVersion: p.legalVersion, publishedAt: '2026-10-08T12:00:00.000Z' },
          globals: GLOBALS, plans: PLANS, media: new Map(),
          settings: { brand: S.brand, signupMode: 'assisted', lifecycle: S.lifecycle, collect: false },
          preview: false, csp: 'site',
        });
        expect(r.status).toBe(p.kind === 'system_404' ? 404 : p.kind === 'system_500' ? 500 : 200);
        expect(r.headers['X-Robots-Tag']).toBe(p.doc.seo.noindex ? 'noindex' : undefined);
        for (const s of p.doc.sections) expect(r.html.includes(`data-section-id="${s.id}"`), s.id).toBe(!s.hidden?.[lang]);
        expect(r.html).toContain(`<title>${esc(seoTitle(p.doc.seo.title[lang], S.brand.productName[lang]))}</title>`);
        expect(r.html).toContain(`<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"`);
      });
    }
  }
});
