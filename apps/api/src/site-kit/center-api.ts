/**
 * The site-kit CENTER seam (Phase 3 step 0 `p3-0`; docs/CONTRACTS.md «Phase 3 — step 0»): the only entry points of the
 * center-site renderer, beside the platform seam (api.ts). ecms-site's center hosts (S2: site/center-*.ts) render the
 * published snapshot with renderCenterPage() / renderCenterView(); the API's draft preview on a center host (A5, through
 * the preview controller's CENTER_PREVIEW_RENDERER seam) renders a draft with renderCenterPreviewDocument(). The same
 * input renders the same HTML in both processes, so the preview matches production.
 *
 * Ownership: S2 owns this file's BODIES (and site-kit/blocks/center/**, site-kit/themes/**); the names and signatures
 * are p3-0's (additions only — optional input fields, new entry points — anything breaking goes through the lead).
 * A5 imports nothing from site-kit but this module (and api.ts's `RenderResult` type). Pure, like the rest of site-kit:
 * no Nest, no DB, no env, no I/O — the caller passes the data.
 *
 * The bodies (S2) render through site-kit/blocks/center/** (blocks, layout, SEO, views) and site-kit/themes/center.ts
 * (the theme's tokens → CSS). The snapshot is never trusted blindly: blocks/center/model.ts re-reads it into the
 * whitelisted render model, every section is re-validated, and a failing section is left out (flagged in the preview).
 * The headers are the contract:
 *  - live pages (`csp: 'site'`): the §1.6 CSP (frame-src only with a video / map facade), `Cache-Control: public,
 *    max-age=0, must-revalidate`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Robots-Tag: noindex` when the
 *    page says so; 404 for the not-found view, 503 + `Retry-After: 3600` + noindex for the unavailable view;
 *  - the preview (`csp: 'preview'`): always 200, `sandbox allow-scripts allow-popups; frame-ancestors 'self'`,
 *    `X-Frame-Options: SAMEORIGIN`, noindex, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`.
 */
import { centerPagePath, type CenterSitePageView, type CenterSitePayload, type Lang, type SitePageType } from '@ecms/shared';
import type { RenderResult } from './api.js';
import { composeCenterSections, pageHead } from './blocks/center/index.js';
import { renderCenterDocument } from './blocks/center/layout.js';
import { centerModel, centerPageModel, type CenterModel, type CenterPageModel } from './blocks/center/model.js';
import { coursePath, courseTitle, teacherPath } from './blocks/center/catalog.js';
import { CT } from './blocks/center/i18n.js';
import { courseOffered, pageOffered, pageTitleOf, teacherOffered } from './blocks/center/routes.js';
import { centerWebsite, educationalOrganization, itemListJsonLd, tlOr } from './blocks/center/seo.js';
import { centerLangPath, lt as ltc } from './blocks/center/ui.js';
import { breadcrumbList } from './jsonld.js';
import type { CenterCtx } from './blocks/center/types.js';
import { courseView, notFoundView, teacherView, unavailableView, type CenterViewResult } from './blocks/center/views.js';
import { buildCsp, type CspNeeds } from './csp.js';
import type { SiteAssetUrls } from './types.js';

export type { RenderResult } from './api.js';

/* ------------------------------------------------------------------ inputs */

interface CenterRenderBase {
  lang: Lang;
  /** the public path rendered, no query ('/', '/en/courses', '/courses/math-sec3'); the preview passes the page's path */
  path: string;
  /** the allowlisted query keys the page reads (`sent` / `error` after a no-JS inquiry); never the tracking keys */
  query?: Readonly<Record<string, string>>;
  /** the landing URL's campaign keys, only for a page with an inquiry form (never cached) */
  tracking?: Readonly<Record<string, string>>;
  /**
   * the site's origin for canonical, OG and JSON-LD URLs: `https://<canonical_domain>` when set, else
   * `https://<slug>.<TENANT_BASE_DOMAIN>` (development: the Host as requested)
   */
  origin: string;
  /** the published snapshot (live), or one A5 built from the drafts (preview) */
  site: CenterSitePayload;
  /** omitted = `/center.css` and `/site.js` unversioned (the preview); `fonts[lang]` = the one font preload */
  assets?: SiteAssetUrls;
  /**
   * S2 addition (optional): the font files to preload per language (the theme's pair: its body and heading weights),
   * in place of `assets.fonts`; ecms-site passes them from the built center.css (site/assets.ts centerAssets)
   */
  fontPreloads?: Partial<Record<Lang, readonly string[]>>;
  /** the platform's origin, for «Powered by tadreb.live» (poweredByHref); default https://ecms.tadreb.live */
  platformOrigin?: string;
  /**
   * Phase 5 (S1 addition): the media CDN origin (MEDIA_CDN_BASE while MEDIA_STORAGE=spaces) the snapshot's stored
   * `/files/t<id>/…` paths are linked through — images, the logo and favicon, the gallery's full images, Markdown
   * images, og:image / twitter:image, JSON-LD — and the live CSP's img-src gains its origin. Omitted / null =
   * same-origin `/files/…`: the output of before Phase 5, byte for byte.
   */
  mediaBase?: string | null;
}

/** ecms-site: a published page of a center site. */
export interface CenterPageRenderInput extends CenterRenderBase {
  page: CenterSitePageView;
  preview: false;
  csp: 'site';
}

/** The API's `/__preview/:token` on the center's own host: a page draft inside the builder's sandboxed iframe. */
export interface CenterPreviewRenderInput extends CenterRenderBase {
  page: CenterSitePageView;
  preview: true;
  csp: 'preview';
}

/**
 * ecms-site's own center views: a course / teacher detail page from the public catalog (`/courses/<slug>`,
 * `/teachers/<slug>`), the 404 page (site_settings.not_found_text) and the 503 page of a locked / suspended center
 * (site_settings.unavailable_text; the only deliberate non-200 besides 404).
 */
export type CenterView =
  | { kind: 'course'; slug: string }
  | { kind: 'teacher'; slug: string }
  | { kind: 'not-found' }
  | { kind: 'unavailable' };

export interface CenterViewRenderInput extends CenterRenderBase {
  view: CenterView;
  preview: false;
  csp: 'site';
}

/* ------------------------------------------------------------------ entry points */

/** Render a published center page. */
export function renderCenterPage(input: CenterPageRenderInput): RenderResult {
  return renderPage(input);
}

/** Render a center page draft for the builder's preview: always 200, never indexed, never cached, sandboxed. */
export function renderCenterPreviewDocument(input: CenterPreviewRenderInput): RenderResult {
  return renderPage(input);
}

/** Render one of the center site's own views (a course / teacher page, the 404 page, the 503 page). */
export function renderCenterView(input: CenterViewRenderInput): RenderResult {
  const m = centerModel(input.site);
  const ctx = contextOf(input, m, null);
  const { view } = input;
  let v: CenterViewResult;
  let pageType: SitePageType = 'page';
  if (view.kind === 'course') {
    const c = m.courses.find((x) => x.slug === view.slug);
    v = c ? courseView(ctx, c) : notFoundView(ctx);
  } else if (view.kind === 'teacher') {
    const t = m.teachers.find((x) => x.slug === view.slug);
    v = t ? teacherView(ctx, t) : notFoundView(ctx);
  } else if (view.kind === 'unavailable') v = unavailableView(ctx);
  else v = notFoundView(ctx);
  if (v.status === 404) pageType = 'not-found';
  else if (v.status === 503) pageType = 'error';
  const html = renderCenterDocument({
    ctx, main: v.main, pageType, assets: input.assets, fontPreloads: input.fontPreloads, otherLangPath: v.otherLangPath, jsonLd: v.jsonLd, minimal: v.status === 503,
    seo: { title: v.headTitle ?? v.title, description: v.description, path: input.path, alternates: v.alternates, ogType: v.ogType, ogImageMediaId: v.ogImageMediaId, noindex: v.noindex },
  });
  const headers = liveHeaders(ctx, v.noindex);
  if (v.status !== 200) headers['Cache-Control'] = 'no-store';
  if (v.status === 503) headers['Retry-After'] = '3600';
  return { status: v.status, headers, html };
}

/* ------------------------------------------------------------------ the page */

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

/** A live page's headers; an `http:` origin (development: ecms-site answers the Host as requested) drops the upgrade. */
function liveHeaders(ctx: Pick<CenterCtx, 'needs' | 'origin' | 'mediaBase'>, noindex: boolean): Record<string, string> {
  const needs: CspNeeds = { ...ctx.needs, plainHttp: /^http:\/\//i.test(ctx.origin), mediaOrigin: ctx.mediaBase };
  const h: Record<string, string> = {
    ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('site', needs), 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=0, must-revalidate',
  };
  if (noindex) h['X-Robots-Tag'] = 'noindex';
  return h;
}

const PREVIEW_HEADERS: Readonly<Record<string, string>> = {
  ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('preview'), 'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex',
  // the token is in the URL: never send it to anyone in a Referer
  'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};

function contextOf(input: CenterRenderBase & { preview: boolean }, m: CenterModel, page: CenterPageModel | null): CenterCtx {
  return {
    lang: input.lang, preview: input.preview, origin: input.origin.replace(/\/+$/, ''), path: input.path, query: input.query ?? {}, tracking: input.tracking ?? {},
    m, page, name: tlOr(m.name, input.lang) || m.slug, platformOrigin: input.platformOrigin ?? 'https://ecms.tadreb.live',
    needs: {}, h1: false, jsonLd: [], forms: false, mediaBase: input.mediaBase?.trim().replace(/\/+$/, '') || null, lcp: null,
  };
}

const PAGE_TYPES: Readonly<Record<CenterPageModel['kind'], SitePageType>> = {
  home: 'home', about: 'about', contact: 'contact', custom: 'landing',
  courses: 'page', teachers: 'page', schedule: 'page', register: 'page', gallery: 'page', results: 'page', news: 'page',
};

function renderPage(input: CenterPageRenderInput | CenterPreviewRenderInput): RenderResult {
  const m = centerModel(input.site);
  const page = centerPageModel(input.page as CenterSitePageView) ?? fallbackPage(input.page);
  const ctx = contextOf(input, m, page);
  const { lang } = input;
  const title = pageTitleOf(page, lang) || ctx.name;
  const composed = composeCenterSections(page.sections, ctx, () => pageHead(ctx, title, lt(page.seo.description, lang)));

  // a language is offered when the site and the page list it and the page is complete there (hreflang, the switch)
  const offered = (l: Lang) => pageOffered(m, page, l);
  const alternates: Partial<Record<Lang, string>> = {};
  if (offered('ar') && offered('en')) {
    const ar = centerPagePath(page, 'ar');
    const en = centerPagePath(page, 'en');
    if (ar && en) Object.assign(alternates, { ar, en });
  }
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const otherLangPath = offered(other) ? centerPagePath(page, other) : null;
  const noindex = page.seo.noindex;
  const jsonLd = page.kind === 'home' ? [educationalOrganization(ctx), centerWebsite(ctx)] : page.kind === 'about' || page.kind === 'contact' ? [educationalOrganization(ctx)] : [];
  // SEO-B: every page but the home page has its breadcrumb; the courses / teachers pages list their detail pages
  if (page.kind !== 'home') {
    jsonLd.push(breadcrumbList([{ name: CT.home[lang], url: ctx.origin + centerLangPath('/', lang) }, { name: title, url: ctx.origin + input.path }]));
  }
  const list = page.kind === 'courses' ? pageItems(ctx, 'courses') : page.kind === 'teachers' ? pageItems(ctx, 'teachers') : null;
  const itemList = list ? itemListJsonLd(ctx, list) : null;
  if (itemList) jsonLd.push(itemList);
  const html = renderCenterDocument({
    ctx, main: composed.html, pageType: PAGE_TYPES[page.kind], assets: input.assets, fontPreloads: input.fontPreloads, otherLangPath, jsonLd,
    seo: {
      title: lt(page.seo.title, lang) || (page.kind === 'home' ? '' : title), description: lt(page.seo.description, lang), path: input.path, alternates,
      ogType: 'website', ogImageMediaId: page.seo.ogImageMediaId, noindex,
    },
  });
  const { skipped } = composed;
  if (input.preview) return { status: 200, headers: { ...PREVIEW_HEADERS }, html, skipped };
  return { status: 200, headers: liveHeaders(ctx, noindex), html, skipped };
}

const lt = (v: { ar: string; en: string } | null | undefined, lang: Lang): string => (v ? (v[lang] || '').trim() : '');

/** SEO-B: the courses / teachers a list page links to and a search engine may index (offered in this language, not «noindex»). */
function pageItems(ctx: CenterCtx, kind: 'courses' | 'teachers'): { name: string; url: string }[] {
  const { m, lang } = ctx;
  if (kind === 'courses') {
    return m.courses.filter((c) => !c.seo?.noindex && courseOffered(m, c, lang)).map((c) => ({ name: courseTitle(ctx, c), url: ctx.origin + coursePath(ctx, c.slug) }));
  }
  return m.teachers.filter((t) => !t.seo?.noindex && teacherOffered(m, t, lang)).map((t) => ({ name: ltc(ctx, t.displayName), url: ctx.origin + teacherPath(ctx, t.slug) }));
}

/** A page the model could not read (a preview of a half-made draft): rendered with what is there. */
function fallbackPage(raw: CenterSitePageView): CenterPageModel {
  const r = (raw ?? {}) as Partial<CenterSitePageView>;
  return {
    id: 0, kind: 'custom', slug: '', title: { ar: String(r.title?.ar ?? ''), en: String(r.title?.en ?? '') }, nav: { header: false, footer: false, order: 0 }, langs: ['ar'],
    sections: Array.isArray(r.doc?.sections) ? r.doc.sections : [], seo: { title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: true }, publishedAt: null,
  };
}
