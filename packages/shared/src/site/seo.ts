/**
 * SEO of the public sites (docs/SAAS-DESIGN.md §1.5): the per-page SEO fields (zod, stored in a page doc / post), the
 * editor's limits, hreflang codes, the allowlisted verification meta tags and the robots rules per host kind.
 */
import { z } from 'zod';

export const SEO_LIMITS = {
  /** the editor's counters and the publish check («عنوان الصفحة لمحركات البحث» ≤ 60, الوصف ≤ 160) */
  titleMax: 60,
  descriptionMax: 160,
  /** hard storage limits (a longer value is refused on save) */
  titleHardMax: 200,
  descriptionHardMax: 400,
} as const;

const seoText = (max: number) => z.object({ ar: z.string().max(max), en: z.string().max(max) });

/** Per-page SEO (`cms_pages.draft.seo`, `cms_posts.seo`). Empty texts fall back to the page title / seo_defaults. */
export const siteSeoSchema = z.object({
  title: seoText(SEO_LIMITS.titleHardMax),
  description: seoText(SEO_LIMITS.descriptionHardMax),
  /** the 1200×630 JPEG OG variant of this media item */
  ogImageMediaId: z.number().int().positive().nullable(),
  /**
   * SEO-A (additive, optional): the share image of the ENGLISH page (`/en/…`), when it has its own — the showcase's
   * `og.<name>.en` renders (docs/SITE.md §12). Absent / null = `ogImageMediaId` in both languages.
   */
  ogImageMediaIdEn: z.number().int().positive().nullable().optional(),
  noindex: z.boolean(),
});
export type SiteSeo = z.infer<typeof siteSeoSchema>;

export const emptySeo = (): SiteSeo => ({ title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false });

/** `<link rel="alternate" hreflang>` codes; x-default is the Arabic page. */
export const HREFLANG = { ar: 'ar-EG', en: 'en', default: 'x-default' } as const;

/** The only `<meta name>` verification tags the SEO defaults may carry (values: [A-Za-z0-9_-], ≤ 100). */
export const VERIFICATION_META_NAMES = ['google-site-verification', 'facebook-domain-verification', 'msvalidate.01'] as const;
export type VerificationMetaName = (typeof VERIFICATION_META_NAMES)[number];
export const VERIFICATION_VALUE_RE = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * `Disallow:` lines of robots.txt (an unpublished center gets `Disallow: /`). SEO-A: the SPA's own pages on each host
 * too (`/download`, `/downloads`, `/app`); every SPA answer also carries `X-Robots-Tag: noindex, nofollow` (Caddy, spa.caddy).
 * The token pages (`/r/`, `/s/`, `/portal`) stay disallowed: crawlers never fetch them at all.
 */
export const ROBOTS_DISALLOW = {
  platform: ['/admin', '/signup', '/download', '/downloads', '/app', '/api', '/__preview'],
  center: ['/admin', '/login', '/subscription', '/m/', '/pos', '/kiosk', '/print', '/r/', '/s/', '/portal', '/download', '/downloads', '/app', '/api', '/__preview'],
} as const;

/**
 * The `Cache-Control` of a cacheable, indexable platform HTML answer (SEO-A, the owner's edge-cache decision): browsers
 * revalidate every time (ETag → 304), a shared cache (Cloudflare's Cache Rule, docs/OPS.md §4.9) keeps it 60 s and may
 * serve it stale for 10 minutes while it fetches the new one. Never on a noindex page, a preview, an error or an answer
 * that depends on the query (those stay `public, max-age=0, must-revalidate` or `no-store`).
 */
export const SITE_EDGE_CACHE_CONTROL = 'public, max-age=0, s-maxage=60, stale-while-revalidate=600';

/** An IndexNow key (indexnow.org: 8–128 characters of [A-Za-z0-9-]); its file is `/<key>.txt` at every host's root. */
export const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/;

/** Open Graph image size (a JPEG variant made in the browser). */
export const OG_IMAGE = { width: 1200, height: 630, mime: 'image/jpeg' } as const;

/** `<title>`: «{page} | {site}», or the site name alone on the home page / when the page has no title. */
export function seoTitle(page: string | null | undefined, site: string): string {
  const p = (page ?? '').trim();
  return p && p !== site ? `${p} | ${site}` : site;
}
