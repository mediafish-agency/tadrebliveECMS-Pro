/**
 * R5 (2026-10-22): what the marketing site renders once cms-sync publishes the seed's consent texts version 2 (the
 * lawyer's approval; cms/seed/globals.ts) — with the owner's settings at R5: the Meta pixel on, `browserTags` on:
 *  - the banner says version 2's body, which names Google Analytics, Google Ads, Meta and TikTok, with its three buttons
 *    (2026-10-25, the owner: «قبول الكل» the primary, «رفض الكل» and «تخصيص» secondary, the same size) and the cookie
 *    policy link; the settings dialog's category texts are version 2's; the config block carries `consent.version` 2, so
 *    site.js asks every visitor again (a choice stored for version 1 is not this one's);
 *  - 2026-10-25: the banner's asking line (site.js shows it while it holds a /signup link for the visitor's choice) is
 *    there, hidden, in both languages — a chrome text, never one of the approved consent texts, which stay as they were;
 *  - the Meta pixel's tag config — that vendor only — with its CSP origins, `report-uri` and the tag-page headers on every
 *    marketing page type; never on help, an article, legal, signin, a 404 / 500 or the preview, whose CSP stays the policy
 *    of before Phase 7 byte for byte;
 *  - the HTML itself never carries a vendor script: site.js injects site-tags.js only after a consent of this version;
 *  - the same settings under the version-1 texts (production before R5): no tags anywhere.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_SETTINGS, SITE_CONFIG_SCRIPT_ID, TAGS_MIN_CONSENT_VERSION, emptyPageDoc, newSection, parsePageDoc, type CmsPageKind, type ConsentTextsGlobal, type Lang,
  type SiteClientConfig, type SitePageDoc,
} from '@ecms/shared';
import { seedGlobals } from '../../src/cms/seed/index.js';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type PlatformRenderInput, type SitePageView, type SiteView } from '../../src/site-kit/api.js';
import { t } from '../../src/site-kit/i18n.js';
import type { SiteGlobalsView, SiteSettingsView } from '../../src/site-kit/types.js';
import { POSTS, post } from './fixtures.js';

const S = DEFAULT_PLATFORM_SETTINGS;
/** R5's settings: the Meta pixel saved and switched on, browserTags on (store.ts tagIdsOf gives the enabled ids only) */
const PIXEL = '1592197298774594';
const SETTINGS: SiteSettingsView = { brand: S.brand, signupMode: 'instant', lifecycle: S.lifecycle, collect: true, tags: { meta: PIXEL } };
const SEED = seedGlobals(new Map());
const CONSENT: ConsentTextsGlobal = SEED.consent_texts;
const GLOBALS: SiteGlobalsView = {
  nav: SEED.nav, footer: SEED.footer, seoDefaults: SEED.seo_defaults, announcement: SEED.announcement, consentTexts: CONSENT, contact: SEED.contact, social: SEED.social,
};
const ASSETS = { css: '/site.css?v=11111111', js: '/site.js?v=22222222', jsIntegrity: 'sha384-SITEJS', tagsJs: '/site-tags.js?v=33333333', tagsJsIntegrity: 'sha384-TAGSJS' };
/** the policy of a page without tags, video or facade (tracking-tags.spec.ts pins every variant) */
const NON_TAG_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests";

function doc(): SitePageDoc {
  const hero = newSection('hero', 'hero01');
  hero.data.title = { ar: 'مركزك التعليمي في نظام واحد', en: 'Your center, in one system' };
  const r = parsePageDoc({ ...emptyPageDoc(), sections: [hero] });
  if (!r.success) throw new Error(r.error.message);
  return r.data;
}
const page = (kind: CmsPageKind, slug = kind === 'home' ? 'home' : kind): SitePageView => ({
  id: 1, slug, kind, title: { ar: 'ص', en: 'P' }, langs: ['ar', 'en'], doc: doc(), legalVersion: kind === 'legal' ? '2.0' : null, publishedAt: null,
});
const input = (p: SitePageView, over: Partial<PlatformRenderInput> = {}): PlatformRenderInput => ({
  lang: 'ar', path: '/', origin: 'https://ecms.tadreb.live', page: p, globals: GLOBALS, plans: { plans: [], vatRate: 0.14, currency: 'EGP' }, settings: SETTINGS,
  media: new Map(), assets: ASSETS, preview: false, csp: 'site', posts: POSTS, ...over,
});
const configOf = (html: string): SiteClientConfig => JSON.parse(new RegExp(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">(.*?)</script>`).exec(html)![1]!) as SiteClientConfig;
/** the HTML-escaped text the renderer prints */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const VENDOR_SCRIPT = /googletagmanager\.com\/gtag|connect\.facebook\.net\/[^"]*fbevents|analytics\.tiktok\.com\/i18n|<script src="\/site-tags/;

describe('R5: the consent texts version 2 as the site shows them', () => {
  it('the seed publishes version 2: the vendors named, in both languages', () => {
    expect(CONSENT.version).toBe(2);
    expect(CONSENT.version).toBeGreaterThanOrEqual(TAGS_MIN_CONSENT_VERSION);
    for (const name of ['Google Analytics', 'Google Ads', 'Meta', 'TikTok']) {
      expect(CONSENT.body.ar, name).toContain(name);
      expect(CONSENT.body.en, name).toContain(name);
    }
    expect(CONSENT.body.ar).toContain('فيسبوك وإنستجرام');
  });

  it.each(['ar', 'en'] as Lang[])('%s: the banner (v2 body, accept the primary of three same-size buttons, the policy link) and the dialog (v2 category texts); config version 2', (lang) => {
    const r = renderPlatformPage(input(page('home'), { lang, path: lang === 'ar' ? '/' : '/en' }));
    const banner = /<div class="consent" role="region"[^>]*data-consent-banner hidden>(.*?)<\/div><\/div><\/div>/s.exec(r.html)![1]!;
    expect(banner).toContain(esc(CONSENT.body[lang]));
    expect(banner).toContain(`href="${lang === 'ar' ? '' : '/en'}/legal/cookies"`);
    const buttons = [...banner.matchAll(/<button type="button" class="([^"]+)" data-consent="(\w+)">/g)].map((m) => [m[1], m[2]]);
    expect(buttons).toEqual([['btn btn-primary btn-s', 'accept'], ['btn btn-secondary btn-s', 'reject'], ['btn btn-secondary btn-s', 'customize']]);
    const dialog = /<dialog class="consent-dialog".*?<\/dialog>/s.exec(r.html)![0];
    const dialogButtons = [...dialog.matchAll(/<button type="button" class="([^"]+)" data-consent="(\w+)">/g)].map((m) => [m[1], m[2]]);
    expect(dialogButtons).toEqual([['btn btn-secondary btn-s', 'save'], ['btn btn-primary btn-s', 'accept'], ['btn btn-secondary btn-s', 'reject']]);
    // nothing pre-ticked: only the locked «necessary» box is checked
    expect([...dialog.matchAll(/<input[^>]*>/g)].map((m) => m[0]).filter((i) => / checked/.test(i))).toEqual([expect.stringContaining('name="necessary"')]);
    expect(dialog).toContain(esc(t('consentAnalyticsText', lang)));
    expect(dialog).toContain(esc(t('consentMarketingText', lang)));
    expect(t('consentAnalyticsText', lang)).toContain('Google Analytics');
    expect(t('consentMarketingText', lang)).toMatch(/Google Ads.*Meta.*TikTok/);
    // the stored choice of version 1 no longer counts: site.js compares it with this version
    expect(configOf(r.html).consent).toEqual({ version: 2 });
  });
});

describe('2026-10-25: the banner asks before the signup (site.js holds the link until a choice)', () => {
  const ASK = { ar: 'قبل المتابعة إلى التسجيل، اختر إعدادات ملفات تعريف الارتباط.', en: 'Before you continue to sign up, choose your cookie settings.' } as const;

  it.each(['ar', 'en'] as Lang[])('%s: the asking line first in the banner, hidden by default; the banner a focusable region', (lang) => {
    expect(t('consentAsk', lang)).toBe(ASK[lang]);
    for (const kind of ['home', 'pricing', 'landing', 'legal'] as CmsPageKind[]) {
      const r = renderPlatformPage(input(page(kind), { lang, path: lang === 'ar' ? '/' : '/en' }));
      const open = /<div class="consent" role="region" aria-label="([^"]+)" tabindex="-1" data-consent-banner hidden><div class="consent-box">(<p[^>]*>[^<]*<\/p>)<p class="consent-title">/.exec(r.html);
      expect(open, kind).not.toBeNull();
      expect(open![1], kind).toBe(esc(t('consentRegion', lang)));
      expect(open![2], kind).toBe(`<p class="consent-ask" data-consent-ask hidden>${esc(ASK[lang])}</p>`);
      expect(r.html.match(/data-consent-ask/g), kind).toHaveLength(1);
    }
  });

  it('a chrome text, never a consent text: the approved v2 texts carry no asking line and keep their buttons', () => {
    for (const lang of ['ar', 'en'] as Lang[]) {
      expect(JSON.stringify(CONSENT)).not.toContain(ASK[lang]);
      expect([CONSENT.acceptAll[lang], CONSENT.rejectAll[lang], CONSENT.customize[lang]]).toEqual([t('consentAccept', lang), t('consentReject', lang), t('consentCustomize', lang)]);
    }
  });

  it('no banner, so no asking line, on the preview', () => {
    const preview = renderPreviewDocument({ ...input(page('home')), preview: true, csp: 'preview' });
    expect(preview.html).not.toContain('data-consent-ask');
  });
});

describe('R5: the Meta pixel after consent, on the marketing pages only', () => {
  const directive = (csp: string, name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

  it('every marketing page type: the pixel only, its CSP origins and report-uri, the tag headers; no vendor script in the HTML', () => {
    const kinds: CmsPageKind[] = ['home', 'features', 'feature', 'pricing', 'about', 'landing', 'standard', 'demo', 'contact'];
    for (const kind of kinds) {
      const r = renderPlatformPage(input(page(kind)));
      expect(configOf(r.html).tags, kind).toEqual({ src: ASSETS.tagsJs, integrity: ASSETS.tagsJsIntegrity, meta: PIXEL });
      const csp = r.headers['Content-Security-Policy']!;
      expect(directive(csp, 'script-src'), kind).toBe("script-src 'self' https://connect.facebook.net");
      expect(directive(csp, 'connect-src'), kind).toBe("connect-src 'self' https://www.facebook.com https://connect.facebook.net");
      expect(csp, kind).not.toMatch(/google|tiktok|doubleclick/);
      expect(csp.endsWith('; report-uri /api/public/csp-report'), kind).toBe(true);
      expect(r.headers['Permissions-Policy'], kind).toBe('camera=(), microphone=(), geolocation=(), payment=(), usb=()');
      expect(r.html, kind).not.toMatch(VENDOR_SCRIPT);
    }
    const { page: _p, ...rest } = input(page('home'));
    for (const view of [{ kind: 'blog-index', page: 1 }, { kind: 'blog-post', post: post() }] as SiteView[]) {
      const r = renderPlatformView({ ...rest, view, baseDomain: 'ecms.tadreb.live' });
      expect(configOf(r.html).tags?.meta, view.kind).toBe(PIXEL);
    }
  });

  it('never on help, an article, legal, signin, a 404 / 500 or the preview: the policy of before Phase 7, no tag headers', () => {
    for (const kind of ['legal', 'system_404', 'system_500'] as CmsPageKind[]) {
      const r = renderPlatformPage(input(page(kind)));
      expect(configOf(r.html).tags, kind).toBeUndefined();
      expect(r.headers['Content-Security-Policy'], kind).toBe(NON_TAG_CSP);
      expect('Permissions-Policy' in r.headers, kind).toBe(false);
      expect('Content-Security-Policy-Report-Only' in r.headers, kind).toBe(false);
    }
    const { page: _p, ...rest } = input(page('home'));
    const category = POSTS.categories[0]!;
    const views: SiteView[] = [
      { kind: 'help-hub' }, { kind: 'help-category', category }, { kind: 'help-article', category, post: POSTS.help[0]! }, { kind: 'help-search', q: 'إيصال', results: [] },
      { kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live' }, { kind: 'signin', find: true, baseDomain: 'ecms.tadreb.live' }, { kind: 'not-found' }, { kind: 'error' },
    ];
    for (const view of views) {
      const r = renderPlatformView({ ...rest, view, baseDomain: 'ecms.tadreb.live' });
      expect(configOf(r.html).tags, view.kind).toBeUndefined();
      expect(r.headers['Content-Security-Policy'], view.kind).not.toMatch(/facebook|report-uri/);
      expect('Permissions-Policy' in r.headers, view.kind).toBe(false);
    }
    const preview = renderPreviewDocument({ ...input(page('home')), preview: true, csp: 'preview' });
    expect(configOf(preview.html).tags).toBeUndefined();
    expect(preview.html).not.toContain('site-tags');
    expect(preview.html).not.toContain('data-consent-banner');
  });

  it('the same settings under the version-1 texts (production before R5): no tags, no vendor origin anywhere', () => {
    const v1: SiteGlobalsView = { ...GLOBALS, consentTexts: { ...CONSENT, version: 1 } };
    for (const kind of ['home', 'pricing', 'landing', 'demo'] as CmsPageKind[]) {
      const r = renderPlatformPage(input(page(kind), { globals: v1 }));
      expect(configOf(r.html).tags, kind).toBeUndefined();
      expect(configOf(r.html).consent, kind).toEqual({ version: 1 });
      expect(r.headers['Content-Security-Policy'], kind).toBe(NON_TAG_CSP);
    }
  });
});
