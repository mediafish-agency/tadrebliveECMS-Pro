/**
 * The page types the public site reports (docs/SAAS-DESIGN.md §1.6 RUM): the closed list is @ecms/shared
 * `SITE_PAGE_TYPES` (site/dto.ts; A1's RUM intake checks it with `isSitePageType()`), re-exported here and by the seam
 * (api.ts). This file maps the CMS page kinds onto it.
 */
import type { CmsPageKind, SitePageType } from '@ecms/shared';

export { SITE_PAGE_TYPES, isSitePageType, type SitePageType } from '@ecms/shared';

/** The page type of a CMS page kind. */
export const PAGE_KIND_TYPES: Readonly<Record<CmsPageKind, SitePageType>> = {
  home: 'home', features: 'features', feature: 'feature', pricing: 'pricing', contact: 'contact', demo: 'demo', about: 'about', legal: 'legal',
  landing: 'landing', system_404: 'not-found', system_500: 'error', standard: 'page',
};
