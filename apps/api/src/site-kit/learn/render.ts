/**
 * L-S1 — the render entry of the public learning pages (docs/PHASE9-LMS-PLAN.md §9.3) for ecms-site's center handler,
 * beside site-kit/center-api.ts's views (S2's seam, unchanged): what a `/learn*` path of a published center shows
 * (resolveLearnRoute), the page itself (renderLearnView) and its sitemap entries (learnSitemapEntries). The document is
 * the center's own (renderCenterDocument: its header, footer, theme, SEO head, site.js), the headers are the live
 * pages' (the §1.6 CSP through buildCsp — frame-src youtube-nocookie only with a preview facade —, `Cache-Control:
 * public, max-age=0, must-revalidate`, `Referrer-Policy: strict-origin-when-cross-origin`). A slug the catalog does not
 * hold is the center's 404 page (renderCenterView's not-found). Pure, like the rest of site-kit.
 */
import { LRN_MATH_ASSETS, isCenterSlug, type Lang } from '@ecms/shared';
import type { RenderResult } from '../api.js';
import { renderCenterView, type CenterViewRenderInput } from '../center-api.js';
import { renderCenterDocument } from '../blocks/center/layout.js';
import { centerModel, type CenterModel } from '../blocks/center/model.js';
import { tlOr } from '../blocks/center/seo.js';
import type { CenterCtx } from '../blocks/center/types.js';
import { buildCsp, type CspNeeds } from '../csp.js';
import type { SitemapEntry } from '../sitemap.js';
import { learnModel, type LearnModel } from './model.js';
import { LEARN_CSS } from './styles.js';
import { LRN_DOC_DEPTH_CSS } from '../learning-render.js';
import { catalogView, courseView, learnOffered, learnPath, type LearnViewResult } from './views.js';

export type LearnView = { kind: 'catalog' } | { kind: 'course'; slug: string };

export type LearnRoute = { lang: Lang; view: LearnView } | { lang: Lang; view: null };

export interface LearnRenderInput extends Omit<CenterViewRenderInput, 'view'> {
  view: LearnView;
  /**
   * security review #13: hosts no preview may frame besides the page's own (its origin, the platform's, the canonical
   * domain — always): ecms-site passes TENANT_BASE_DOMAIN and PLATFORM_HOST (every center's subdomain, the console)
   */
  blockedHosts?: readonly string[];
}

const hostOfUrl = (u: string | null | undefined): string | null => {
  try {
    return u ? new URL(u).hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** The hosts a preview of this page may never frame (its own origin's, the platform's, the center's canonical domain). */
export function learnBlockedHosts(input: Pick<LearnRenderInput, 'origin' | 'platformOrigin' | 'site' | 'blockedHosts'>): string[] {
  const hosts = [...(input.blockedHosts ?? []), hostOfUrl(input.origin), hostOfUrl(input.platformOrigin ?? 'https://ecms.tadreb.live'), input.site.canonicalDomain];
  return [...new Set(hosts.filter((h): h is string => !!h).map((h) => h.toLowerCase()))].sort();
}

/**
 * What a (normalized, no trailing slash) path shows: a learn view, `view: null` = the center's 404 (an unknown slug,
 * a deeper path, English while the site has none), or null = not a learn path at all.
 */
export function resolveLearnRoute(m: Pick<CenterModel, 'langs'>, learn: LearnModel | null, path: string): LearnRoute | null {
  let lang: Lang = 'ar';
  let rest = path;
  if (path === '/en/learn' || path.startsWith('/en/learn/')) {
    lang = 'en';
    rest = path.slice(3);
  }
  if (rest !== '/learn' && !rest.startsWith('/learn/')) return null;
  if (lang === 'en' && !m.langs.includes('en')) return { lang: 'ar', view: null };
  if (!learn) return { lang, view: null };
  if (rest === '/learn') return { lang, view: { kind: 'catalog' } };
  const slug = /^\/learn\/([^/]+)$/.exec(rest)?.[1];
  const course = slug && isCenterSlug(slug) ? learn.courses.find((c) => c.slug === slug) : undefined;
  // SEO-B: a course's English page only with an English title (learnOffered)
  return course && learnOffered(m, course, lang) ? { lang, view: { kind: 'course', slug: course.slug } } : { lang, view: null };
}

/** The sitemap entries of the catalog and its courses (per language the site offers). */
export function learnSitemapEntries(m: Pick<CenterModel, 'langs' | 'dataRefreshedAt' | 'publishedAt'>, learn: LearnModel | null): SitemapEntry[] {
  if (!learn) return [];
  const lastmod = m.dataRefreshedAt ?? m.publishedAt;
  const paths = (slug?: string, english = true): Partial<Record<Lang, string>> => (m.langs.includes('en') && english ? { ar: learnPath('ar', slug), en: learnPath('en', slug) } : { ar: learnPath('ar', slug) });
  return [{ paths: paths(), lastmod }, ...learn.courses.map((c) => ({ paths: paths(c.slug, learnOffered(m, c, 'en')), lastmod }))];
}

const BASE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } as const;

/** center-api.ts's live headers (its liveHeaders is private there): the same policy for the same needs. */
function liveHeaders(ctx: Pick<CenterCtx, 'needs' | 'origin' | 'mediaBase'>): Record<string, string> {
  const needs: CspNeeds = { ...ctx.needs, plainHttp: /^http:\/\//i.test(ctx.origin), mediaOrigin: ctx.mediaBase };
  return {
    ...BASE_HEADERS, 'Content-Security-Policy': buildCsp('site', needs), 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'public, max-age=0, must-revalidate',
  };
}

/** center-api.ts's render context (its contextOf is private there), for a view of no page. */
function contextOf(input: LearnRenderInput, m: CenterModel): CenterCtx {
  return {
    lang: input.lang, preview: false, origin: input.origin.replace(/\/+$/, ''), path: input.path, query: input.query ?? {}, tracking: {},
    m, page: null, name: tlOr(m.name, input.lang) || m.slug, platformOrigin: input.platformOrigin ?? 'https://ecms.tadreb.live',
    needs: {}, h1: false, jsonLd: [], forms: false, mediaBase: input.mediaBase?.trim().replace(/\/+$/, '') || null, lcp: null,
  };
}

/**
 * The learning styles (and KaTeX's stylesheet on a page with a formula) into the document's `<head>`. Its first
 * `</head>` is the real one: every text in the head is escaped and the JSON-LD block escapes `<`.
 */
function withLearnHead(doc: string, math: boolean, depth = false): string {
  const at = doc.indexOf('</head>');
  if (at < 0) return doc;
  // Phase 9b (depth): the callout / diagram / molecule styles only on a page that shows one (every other page: as before)
  const head = `${math ? `<link rel="stylesheet" href="${LRN_MATH_ASSETS.katexCss}">` : ''}<style>${LEARN_CSS}${depth ? LRN_DOC_DEPTH_CSS : ''}</style>`;
  return doc.slice(0, at) + head + doc.slice(at);
}

/** Render `/learn` or `/learn/<slug>` of a published center (an unknown course → the center's 404 page). */
export function renderLearnView(input: LearnRenderInput): RenderResult {
  const m = centerModel(input.site);
  const learn = learnModel(input.site, learnBlockedHosts(input));
  const course = input.view.kind === 'course' ? learn?.courses.find((c) => c.slug === (input.view as { slug: string }).slug) : null;
  if (!learn || (input.view.kind === 'course' && !course)) return renderCenterView({ ...input, view: { kind: 'not-found' } });
  const ctx = contextOf(input, m);
  const v: LearnViewResult = course ? courseView(ctx, learn, course) : catalogView(ctx, learn);
  const doc = renderCenterDocument({
    ctx, main: v.main, pageType: 'page', assets: input.assets, fontPreloads: input.fontPreloads, otherLangPath: v.otherLangPath, jsonLd: v.jsonLd,
    seo: { title: v.title, description: v.description, path: input.path, alternates: v.alternates, ogType: 'website', ogImageMediaId: null, noindex: false, ogImage: v.ogImage ?? null },
  });
  return { status: 200, headers: liveHeaders(ctx), html: withLearnHead(doc, v.math, /\sclass="[^"]*\blrn-(?:callout|diagram|molecule)\b/.test(v.main.html)) };
}
