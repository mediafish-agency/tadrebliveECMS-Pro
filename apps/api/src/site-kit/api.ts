/**
 * The site-kit SEAM (docs/CONTRACTS.md «site-kit seam»; docs/SAAS-DESIGN.md §1.1, §1.4): the only entry points of the
 * public-site renderer. ecms-site (apps/api/src/site, S1) renders published pages with renderPlatformPage(); the API's
 * draft preview (`GET /__preview/:token`, apps/api/src/site-preview, A2) renders the draft with renderPreviewDocument().
 * The same input renders the same HTML in both processes, so the preview matches production.
 *
 * Ownership: S1 owns this file and replaces the placeholder bodies with the real renderer (html.ts, blocks/*.ts, seo.ts,
 * csp.ts, num.ts …) WITHOUT changing the exported names or signatures (additions are fine); A2 imports nothing from
 * site-kit but this module. Pure, like the rest of site-kit: no Nest, no DB, no env, no I/O — the caller loads the data
 * (ecms-site: published rows; the preview: the draft) and passes it in.
 *
 * p1-0b placeholder: a plain, fully escaped HTML page listing the page's sections (block, layout, id), so A2's preview
 * works end to end before S1 lands. The headers are already the real ones (§1.4 item 7, §1.6).
 */
import {
  SITE_BLOCKS, isSiteBlockType, parseSection, seoTitle,
  type AnnouncementGlobal, type BlockDef, type CmsMediaDto, type CmsPageKind, type ConsentTextsGlobal, type ContactGlobal, type FooterGlobal,
  type L, type Lang, type NavGlobal, type PlatformSettings, type SaasPlansResponse, type SeoDefaultsGlobal, type SitePageDoc, type SocialGlobal,
} from '@ecms/shared';

/* ------------------------------------------------------------------ inputs */

/**
 * The Content-Security-Policy a response carries. Neither mode uses nonces: pages have no inline script (configuration
 * travels in `<script type="application/json">`, SiteClientConfig), so one rendering serves every visitor and caches.
 *  - `site`: §1.6's policy (`frame-src` added by the renderer only on a page with a video or map facade);
 *  - `preview`: `sandbox allow-scripts allow-popups; frame-ancestors 'self'` — an opaque origin that can never touch
 *    the /admin cookies or the API.
 */
export type SiteCspMode = 'site' | 'preview';

/** A CMS page as the renderer needs it: the `cms_pages` row with the doc of its published version (the preview: its draft). */
export interface SitePageView {
  id: number;
  slug: string;
  kind: CmsPageKind;
  title: L;
  /** the languages the page is offered in ('ar' always): hreflang alternates and the language switch */
  langs: Lang[];
  /**
   * `{sections, seo}`, validated by the caller with sitePageDocSchema (parsePageDoc); the renderer still re-checks each
   * section (parseSection) and leaves out one that fails, so a bad row can never break a page
   */
  doc: SitePageDoc;
  /** legal pages: the version shown (recorded with consents) */
  legalVersion: string | null;
  /** ISO timestamp of the published version (sitemap lastmod); null in the preview */
  publishedAt: string | null;
}

/** The `cms_globals` a page shows: the published values (the preview passes the drafts it previews); null = never published. */
export interface SiteGlobalsView {
  nav: NavGlobal | null;
  footer: FooterGlobal | null;
  seoDefaults: SeoDefaultsGlobal | null;
  announcement: AnnouncementGlobal | null;
  consentTexts: ConsentTextsGlobal | null;
  contact: ContactGlobal | null;
  social: SocialGlobal | null;
}

/** The `platform_settings` the pages read (never a secret: ecms_site_ro can SELECT the table). */
export interface SiteSettingsView {
  brand: PlatformSettings['brand'];
  /** the signup CTAs and the «كيف تبدأ» steps follow it (instant / assisted / off) */
  signupMode: PlatformSettings['signup']['mode'];
  /** the trial timeline reads the lifecycle timers */
  lifecycle: PlatformSettings['lifecycle'];
  /** server-side analytics configured and enabled (SiteClientConfig.collect); site.js still sends nothing before consent */
  collect: boolean;
}

/** A media row a page references (block images, OG image, logos): variants, size and alt text. */
export type SiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>;

/** The site bundle's URLs: ecms-site hashes the files at boot (`/site.css?v=<sha8>`). */
export interface SiteAssetUrls {
  css: string;
  js: string;
}

interface SiteRenderBase {
  lang: Lang;
  /**
   * the public path rendered, without the query ('/', '/en/pricing'): canonical, hreflang and the active nav item derive
   * from it (the preview passes the page's public path, never /__preview/…)
   */
  path: string;
  /** the allowlisted query keys the page reads (e.g. `sent` after a no-JS lead form); never the tracking keys */
  query?: Readonly<Record<string, string>>;
  /** the site origin for canonical, OG and JSON-LD URLs (`https://ecms.tadreb.live`) */
  origin: string;
  page: SitePageView;
  globals: SiteGlobalsView;
  /** the public plans with their active prices (GET API.saas.plans): pricing blocks and the JSON-LD `Offer`s */
  plans: SaasPlansResponse;
  settings: SiteSettingsView;
  /** every media row the page and the globals reference, by id (a missing id renders nothing) */
  media: ReadonlyMap<number, SiteMediaView>;
  /** omitted = `/site.css` and `/site.js` without a version (the preview: no-store, so nothing caches them stale) */
  assets?: SiteAssetUrls;
}

/** ecms-site: a published page of the platform site. */
export interface PlatformRenderInput extends SiteRenderBase {
  preview: false;
  csp: 'site';
}

/** The API's `/__preview/:token`: a page draft inside the editor's sandboxed iframe (or the 24-hour share link). */
export interface PreviewRenderInput extends SiteRenderBase {
  preview: true;
  csp: 'preview';
}

/* ------------------------------------------------------------------ output */

/**
 * A complete response: the caller writes `status`, every header and `html` as they are, adding only its own headers
 * (ecms-site: X-ECMS-Renderer, ETag; the API: nothing).
 */
export interface RenderResult {
  status: number;
  headers: Record<string, string>;
  html: string;
}

/* ------------------------------------------------------------------ entry points */

/** Render a published platform page (404 / 500 system pages answer their status). */
export function renderPlatformPage(input: PlatformRenderInput): RenderResult {
  const status = input.page.kind === 'system_404' ? 404 : input.page.kind === 'system_500' ? 500 : 200;
  const headers: Record<string, string> = { ...BASE_HEADERS, 'Content-Security-Policy': CSP.site, 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=0, must-revalidate' };
  if (input.page.doc.seo.noindex) headers['X-Robots-Tag'] = 'noindex';
  return { status, headers, html: placeholderHtml(input) };
}

/** Render a page draft for the editor's preview: always 200, never indexed, never cached, sandboxed. */
export function renderPreviewDocument(input: PreviewRenderInput): RenderResult {
  const headers: Record<string, string> = {
    ...BASE_HEADERS, 'Content-Security-Policy': CSP.preview, 'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex',
    // the token is in the URL: never send it to anyone in a Referer
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  };
  return { status: 200, headers, html: placeholderHtml(input) };
}

/* ------------------------------------------------------------------ placeholder (S1 replaces everything below) */

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

const CSP: Record<SiteCspMode, string> = {
  site: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; "
    + "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests",
  preview: "sandbox allow-scripts allow-popups; frame-ancestors 'self'",
};

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const NOTE: L = {
  ar: 'عرض مبدئي: تظهر أقسام الصفحة بأسمائها فقط إلى أن يكتمل عارض الموقع.',
  en: 'Interim rendering: the page’s sections are listed by name until the site renderer is complete.',
};
const HIDDEN: L = { ar: 'مخفي في هذه اللغة', en: 'hidden in this language' };
const INVALID: L = { ar: 'بيانات غير صالحة', en: 'invalid data' };

function placeholderHtml(input: PlatformRenderInput | PreviewRenderInput): string {
  const { lang, page, settings } = input;
  const items: string[] = [];
  for (const raw of page.doc.sections) {
    const ok = parseSection(raw).success;
    const hidden = !!raw.hidden?.[lang];
    // the live site leaves out what it would not show; the preview lists everything and says why
    if (!input.preview && (!ok || hidden)) continue;
    const def = isSiteBlockType(raw.type) ? (SITE_BLOCKS[raw.type] as BlockDef) : null;
    const variant = def?.variants.find((v) => v.value === (raw.variant ?? def.variants[0]?.value));
    const parts = [def ? def.label[lang] : String(raw.type), variant?.label[lang], hidden ? HIDDEN[lang] : null, ok ? null : INVALID[lang]].filter((p): p is string => !!p);
    items.push(`<li id="s-${esc(raw.id)}" data-section-id="${esc(raw.id)}">${esc(parts.join(' · '))}</li>`);
  }
  const heading = page.title[lang] || page.title.ar || page.slug;
  const title = seoTitle(page.doc.seo.title[lang] || heading, settings.brand.productName[lang] || 'ECMS Pro');
  const robots = input.preview || page.doc.seo.noindex ? '<meta name="robots" content="noindex">' : '';
  return '<!doctype html>'
    + `<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1">${robots}<title>${esc(title)}</title></head>`
    + `<body><main id="main"><h1>${esc(heading)}</h1><p>${esc(NOTE[lang])}</p><ol>${items.join('')}</ol></main></body></html>`;
}
