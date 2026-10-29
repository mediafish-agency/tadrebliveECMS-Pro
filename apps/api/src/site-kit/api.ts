/**
 * The site-kit SEAM (docs/CONTRACTS.md «site-kit seam»; docs/SAAS-DESIGN.md §1.1, §1.4): the only entry points of the
 * public-site renderer. ecms-site (apps/api/src/site, S1) renders published pages with renderPlatformPage() and its own
 * views (blog, help, /signin, the built-in 404 / 500) with renderPlatformView(); the API's draft preview
 * (`GET /__preview/:token`, apps/api/src/site-preview, A2) renders the draft with renderPreviewDocument(). The same input
 * renders the same HTML in both processes, so the preview matches production.
 *
 * Ownership: S1 owns this file. The names and signatures of p1-0b stay (additions only: optional input fields, new entry
 * points); A2 imports nothing from site-kit but this module. Pure, like the rest of site-kit: no Nest, no DB, no env,
 * no I/O — the caller loads the data (ecms-site: published rows; the preview: the draft) and passes it in.
 */
import type { Lang, SaasPlansResponse } from '@ecms/shared';
import { composeSections, pageHeroFor } from './blocks/index.js';
import { EMPTY_POSTS, type RenderCtx } from './context.js';
import { buildCsp, tagPageHeaders, type SiteCspMode } from './csp.js';
import { t, tl } from './i18n.js';
import { html } from './html.js';
import { breadcrumbList, featureItems, itemList, organization, softwareApplication, webPage, website } from './jsonld.js';
import { renderDocument } from './layout.js';
import { PAGE_KIND_TYPES } from './page-types.js';
import { sitePagePath } from './paths.js';
import { ogImageIdFor, pageComplete, robotsValue, type HeadSeo } from './seo.js';
import type { SiteAssetUrls, SiteGlobalsView, SiteMediaView, SitePageView, SitePostsView, SiteSettingsView } from './types.js';
import { langPath } from './url.js';
import { breadcrumbNav, renderView, type SiteView } from './views.js';

export type { SiteCspMode } from './csp.js';
export type {
  SiteAssetUrls, SiteCategoryView, SiteGlobalsView, SiteMediaView, SitePageView, SitePostView, SitePostsView, SiteSettingsView,
} from './types.js';
export type { SiteView } from './views.js';
/** The public path of a CMS page (A2: the preview's `path`, the slug-change redirects). */
export { sitePagePath } from './paths.js';
/** The X-ECMS-Site-Key of the purge call (A2's after-commit purge; ecms-site checks it). */
export { deriveSiteKey } from './site-key.js';
/** The closed list of page types in the config block and the RUM beacons (A1's RUM intake checks it). */
export { SITE_PAGE_TYPES, isSitePageType, type SitePageType } from './page-types.js';

/* ------------------------------------------------------------------ inputs */

interface SiteRenderBase {
  lang: Lang;
  /**
   * the public path rendered, without the query ('/', '/en/pricing'): canonical, hreflang and the active nav item derive
   * from it (the preview passes the page's public path, never /__preview/…)
   */
  path: string;
  /** the allowlisted query keys the page reads (e.g. `sent` after a no-JS lead form); never the tracking keys */
  query?: Readonly<Record<string, string>>;
  /**
   * the landing URL's campaign keys (`TRACKING_QUERY_KEYS`: utm_*, gclid, fbclid), passed only for a page with a lead
   * form, whose no-JS post then carries them as hidden fields; such an answer is never cached (omitted = none)
   */
  tracking?: Readonly<Record<string, string>>;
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
  /** published posts and categories for the data-bound blocks (`blog-latest`, `help-search`); omitted = none */
  posts?: SitePostsView;
  /**
   * Phase 5 (S1 addition): the media CDN origin (MEDIA_CDN_BASE while MEDIA_STORAGE=spaces) the stored `/files/…` paths
   * are linked through — images, srcset, Markdown images, og:image / twitter:image, JSON-LD — and the live CSP's img-src
   * gains its origin. Omitted / null = same-origin `/files/…`: the output of before Phase 5, byte for byte.
   */
  mediaBase?: string | null;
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

/** ecms-site: one of the site's own views (blog, help, /signin, the built-in 404 / 500). */
export interface PlatformViewRenderInput extends Omit<SiteRenderBase, 'page'> {
  view: SiteView;
  /** TENANT_BASE_DOMAIN: /signin's field suffix and the 404's hint */
  baseDomain: string;
  preview: false;
  csp: 'site';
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
  /**
   * sections left out of a live page (invalid, hidden, failed to render, or — center sites — `empty`: a data-bound
   * section with nothing to show, e.g. no published course yet): ecms-site logs the failures
   */
  skipped?: { id: string; reason: 'invalid' | 'hidden' | 'error' | 'empty'; error?: unknown }[];
}

/* ------------------------------------------------------------------ entry points */

/** Render a published platform page (404 / 500 system pages answer their status). */
export function renderPlatformPage(input: PlatformRenderInput): RenderResult {
  return renderPage(input);
}

/** Render a page draft for the editor's preview: always 200, never indexed, never cached, sandboxed. */
export function renderPreviewDocument(input: PreviewRenderInput): RenderResult {
  return renderPage(input);
}

/** Render one of the site's own views (blog, help, /signin, the built-in 404 / 500). */
export function renderPlatformView(input: PlatformViewRenderInput): RenderResult {
  const ctx = contextOf(input, null);
  const v = renderView(ctx, input.view, input.baseDomain);
  const html = renderDocument({ ctx, seo: v.seo, main: v.main, pageType: v.pageType, assets: input.assets, otherLangPath: v.otherLangPath, jsonLd: v.jsonLd });
  const headers = liveHeaders(ctx, v.seo);
  return { status: v.status, headers, html };
}

/* ------------------------------------------------------------------ the page */

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

function contextOf(input: Omit<SiteRenderBase, 'page'> & { preview: boolean }, page: SitePageView | null): RenderCtx {
  return {
    lang: input.lang, preview: input.preview, origin: input.origin.replace(/\/+$/, ''), path: input.path, query: input.query ?? {}, tracking: input.tracking ?? {}, page,
    globals: input.globals, plans: input.plans, settings: input.settings, media: input.media, posts: input.posts ?? EMPTY_POSTS,
    product: input.settings.brand.productName[input.lang] || input.settings.brand.productName.ar || 'ECMS Pro',
    needs: {}, h1: false, jsonLd: [], forms: false, mediaBase: input.mediaBase?.trim().replace(/\/+$/, '') || null,
  };
}

function liveHeaders(ctx: RenderCtx, seo: Pick<HeadSeo, 'noindex' | 'follow'>): Record<string, string> {
  const headers: Record<string, string> = {
    ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('site', { ...ctx.needs, mediaOrigin: ctx.mediaBase }), 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    // Phase 7: a tag page's Permissions-Policy and report-only Trusted Types (none on any other page)
    ...tagPageHeaders(ctx.needs),
  };
  // the page's robots line as a header too: ecms-site (server.ts) never lets a shared cache keep a page that has one
  const robots = robotsValue(seo, false);
  if (robots) headers['X-Robots-Tag'] = robots;
  return headers;
}

function renderPage(input: PlatformRenderInput | PreviewRenderInput): RenderResult {
  const { page, lang } = input;
  const ctx = contextOf(input, page);
  const title = tl(page.title, lang) || page.slug;
  const composed = composeSections(page.doc.sections, ctx, () => pageHeroFor(title));
  const system = page.kind === 'system_404' || page.kind === 'system_500';

  // a language is offered when the page lists it AND it is complete (hreflang, the language switch)
  const offered = (l: Lang) => page.langs.includes(l) && pageComplete(page.doc, page.title, l);
  const pathIn = (l: Lang) => sitePagePath(page, l);
  const alternates: Partial<Record<Lang, string>> = {};
  if (!system && offered('ar') && offered('en')) {
    const ar = pathIn('ar');
    const en = pathIn('en');
    if (ar && en) Object.assign(alternates, { ar, en });
  }
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const otherLangPath = !system && offered(other) ? pathIn(other) : null;
  // SEO-A: a language the page lists but that is not complete renders (200) without hreflang — and is noindex, so the
  // index holds exactly the sitemap's pages (sitemap.ts lists only the complete languages)
  const noindex = page.doc.seo.noindex || system || !offered(lang);
  const seo: HeadSeo = {
    title: tl(page.doc.seo.title, lang) || (page.kind === 'home' ? '' : title), description: tl(page.doc.seo.description, lang), path: input.path, alternates,
    ogType: 'website', ogImageMediaId: ogImageIdFor(page.doc.seo, lang), noindex,
  };

  const url = ctx.origin + input.path;
  const home = ctx.origin + langPath('/', lang);
  // Phase 7: a feature page's place in the site (الرئيسية › المزايا › the page); SEO-A: shown on the page too
  const featureCrumbs = [
    { name: t('homeCrumb', lang), url: home }, { name: t('featuresCrumb', lang), url: ctx.origin + langPath('/features', lang) }, { name: title, url },
  ];
  const jsonLd = page.kind === 'home' ? [organization(ctx), website(ctx), softwareApplication(ctx, url)]
    : page.kind === 'pricing' ? [softwareApplication(ctx, url), breadcrumbList([{ name: t('homeCrumb', lang), url: home }, { name: title, url }])]
      : page.kind === 'feature' ? [breadcrumbList(featureCrumbs)]
        // SEO-A: the features hub lists its feature pages; «من نحن» and «تواصل معنا» say what they are
        : page.kind === 'features' ? [webPage(ctx, 'CollectionPage', url, title, itemList(featureItems(page.doc.sections, lang, ctx.origin)))]
          : page.kind === 'about' ? [webPage(ctx, 'AboutPage', url, title)]
            : page.kind === 'contact' ? [webPage(ctx, 'ContactPage', url, title)]
              : [];
  // the visible trail sits on the hero's paper, above it (the last crumb is the page itself: no link)
  const crumbs = page.kind === 'feature'
    ? html`<div class="crumbs-bar"><div class="wrap">${breadcrumbNav(ctx, [{ name: t('homeCrumb', lang), path: langPath('/', lang) }, { name: t('featuresCrumb', lang), path: langPath('/features', lang) }, { name: title, path: null }])}</div></div>`
    : html``;
  const doc = renderDocument({ ctx, seo, main: html`${crumbs}${composed.html}`, pageType: PAGE_KIND_TYPES[page.kind], assets: input.assets, otherLangPath, jsonLd });

  if (input.preview) {
    const headers: Record<string, string> = {
      ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('preview'), 'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex',
      // the token is in the URL: never send it to anyone in a Referer
      'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    };
    return { status: 200, headers, html: doc, skipped: composed.skipped };
  }
  const status = page.kind === 'system_404' ? 404 : page.kind === 'system_500' ? 500 : 200;
  return { status, headers: liveHeaders(ctx, seo), html: doc, skipped: composed.skipped };
}

