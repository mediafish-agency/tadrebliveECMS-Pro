/**
 * The closed list of page types the public site reports (docs/SAAS-DESIGN.md §1.6 RUM): every rendered page names one in
 * its config block (`SiteClientConfig.pageType`, `html[data-ecms-site]`), and site.js sends it with each Core Web
 * Vitals beacon. A1's `POST API.publicSite.rum` accepts only these values (`isSitePageType()`), so a forged beacon can
 * never create a new `web_vitals_daily` row key. Re-exported by the seam (api.ts).
 *
 * CMS page kinds map onto it (`standard` → `page`, `system_404` → `not-found`, `system_500` → `error`); the site's own
 * views (blog, help, /signin) add theirs. A new type is an addition here AND in the RUM check (one list, imported).
 */
import type { CmsPageKind } from '@ecms/shared';

export const SITE_PAGE_TYPES = [
  'home', 'features', 'feature', 'pricing', 'contact', 'demo', 'about', 'legal', 'landing', 'page', 'not-found', 'error',
  'blog', 'blog-tag', 'blog-post', 'help', 'help-category', 'help-article', 'help-search', 'signin', 'signin-find',
] as const;
export type SitePageType = (typeof SITE_PAGE_TYPES)[number];

const TYPES: ReadonlySet<string> = new Set(SITE_PAGE_TYPES);

/** true for a value of SITE_PAGE_TYPES (the RUM intake's check). */
export const isSitePageType = (v: unknown): v is SitePageType => typeof v === 'string' && TYPES.has(v);

/** The page type of a CMS page kind. */
export const PAGE_KIND_TYPES: Readonly<Record<CmsPageKind, SitePageType>> = {
  home: 'home', features: 'features', feature: 'feature', pricing: 'pricing', contact: 'contact', demo: 'demo', about: 'about', legal: 'legal',
  landing: 'landing', system_404: 'not-found', system_500: 'error', standard: 'page',
};
