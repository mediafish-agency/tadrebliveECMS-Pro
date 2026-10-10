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
 * Until S2 lands, the bodies are a PLACEHOLDER (an escaped page naming the sections and the catalog) with the real
 * headers, so A5's preview and the ecms-site seam work end to end. The headers are the contract:
 *  - live pages (`csp: 'site'`): the §1.6 CSP (frame-src only with a video / map facade), `Cache-Control: public,
 *    max-age=0, must-revalidate`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Robots-Tag: noindex` when the
 *    page says so; 404 for the not-found view, 503 + `Retry-After: 3600` + noindex for the unavailable view;
 *  - the preview (`csp: 'preview'`): always 200, `sandbox allow-scripts allow-popups; frame-ancestors 'self'`,
 *    `X-Frame-Options: SAMEORIGIN`, noindex, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`.
 */
import { centerPagePath, type CenterSitePageView, type CenterSitePayload, type Lang } from '@ecms/shared';
import type { RenderResult } from './api.js';
import { buildCsp } from './csp.js';
import { html, join, toHtml } from './html.js';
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
  /** omitted = `/site.css` and `/site.js` unversioned (the preview) */
  assets?: SiteAssetUrls;
  /** the platform's origin, for «Powered by tadreb.live» (poweredByHref); default https://ecms.tadreb.live */
  platformOrigin?: string;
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

/* ------------------------------------------------------------------ entry points (S2 replaces the bodies) */

/** Render a published center page. */
export function renderCenterPage(input: CenterPageRenderInput): RenderResult {
  return placeholderPage(input, input.page);
}

/** Render a center page draft for the builder's preview: always 200, never indexed, never cached, sandboxed. */
export function renderCenterPreviewDocument(input: CenterPreviewRenderInput): RenderResult {
  return placeholderPage(input, input.page);
}

/** Render one of the center site's own views (a course / teacher page, the 404 page, the 503 page). */
export function renderCenterView(input: CenterViewRenderInput): RenderResult {
  const { site, lang, view } = input;
  const name = site.center.name[lang] || site.center.name.ar;
  if (view.kind === 'not-found' || view.kind === 'unavailable') {
    const text = (view.kind === 'not-found' ? site.settings.notFoundText : site.settings.unavailableText)[lang] || '';
    const body = html`<main><h1>${name}</h1><p>${text}</p></main>`;
    const headers = liveHeaders(true);
    if (view.kind === 'unavailable') headers['Retry-After'] = '3600';
    return { status: view.kind === 'not-found' ? 404 : 503, headers: { ...headers, 'Cache-Control': 'no-store' }, html: doc(lang, name, toHtml(body)) };
  }
  const found = view.kind === 'course' ? site.catalog.courses.find((c) => c.slug === view.slug) : site.catalog.teachers.find((t) => t.slug === view.slug);
  if (!found) return renderCenterView({ ...input, view: { kind: 'not-found' } });
  const title = 'title' in found ? found.title : found.displayName;
  return { status: 200, headers: liveHeaders(false), html: doc(lang, name, toHtml(html`<main><h1>${title[lang] || title.ar}</h1></main>`)) };
}

/* ------------------------------------------------------------------ placeholder (p3-0) */

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

function liveHeaders(noindex: boolean): Record<string, string> {
  const h: Record<string, string> = {
    ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('site'), 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=0, must-revalidate',
  };
  if (noindex) h['X-Robots-Tag'] = 'noindex';
  return h;
}

const PREVIEW_HEADERS: Record<string, string> = {
  ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('preview'), 'X-Frame-Options': 'SAMEORIGIN', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function doc(lang: Lang, title: string, main: string): string {
  return `<!doctype html><html lang="${lang === 'ar' ? 'ar' : 'en'}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${toHtml(title)}</title></head><body>${main}</body></html>`;
}

function placeholderPage(input: CenterPageRenderInput | CenterPreviewRenderInput, page: CenterSitePageView): RenderResult {
  const { lang, site } = input;
  const name = site.center.name[lang] || site.center.name.ar;
  const title = page.title[lang] || page.title.ar;
  const sections = join(page.doc.sections.map((s) => html`<section data-section-id="${s.id}" data-type="${s.type}"><h2>${s.type}</h2></section>`));
  const body = html`<header><p>${name}</p></header><main><h1>${title}</h1>${sections}</main><footer><p>${centerPagePath(page, lang) ?? ''}</p></footer>`;
  const out = doc(lang, title ? `${title} | ${name}` : name, toHtml(body));
  return input.preview ? { status: 200, headers: { ...PREVIEW_HEADERS }, html: out } : { status: 200, headers: liveHeaders(page.doc.seo.noindex), html: out };
}
