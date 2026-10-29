/**
 * The data site-kit renders, as the callers load it (ecms-site: the published rows; the API's preview: the drafts).
 * The seam (api.ts) re-exports these under the same names; everything here is plain data, never a DB row object.
 */
import type {
  AnnouncementGlobal, CmsMediaDto, CmsPageKind, ConsentTextsGlobal, ContactGlobal, FooterGlobal, L, Lang, NavGlobal, PlatformSettings,
  SaasPlansResponse, SeoDefaultsGlobal, SitePageDoc, SiteSeo, SocialGlobal,
} from '@ecms/shared';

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
  /**
   * Phase 7 (P7-B): the browser tags' public ids — present only while `analytics.browserTags` is on, at least one vendor
   * is enabled with its id, and the console lives on its own host (ecms-site's env: CONSOLE_HOST set,
   * CONSOLE_ALSO_ON_PLATFORM off). The renderer still emits them only on a TAG_PAGE_TYPES page of the live site whose
   * consent texts name the vendors (TAGS_MIN_CONSENT_VERSION). Absent / null = no third-party script anywhere.
   */
  tags?: SiteTagIds | null;
}

/** The enabled vendors' public ids (tracking.ts SiteTagsConfig without the script). */
export interface SiteTagIds {
  ga4?: string;
  gads?: string;
  meta?: string;
  tiktok?: string;
}

/**
 * A media row a page references (block images, OG image, logos): variants, size and alt text. Phase 7: `kind` (absent =
 * an image), a video's `durationMs` and `posterMediaId` (its poster must be in the same map for the `<video poster>`).
 */
export type SiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>
  & Partial<Pick<CmsMediaDto, 'kind' | 'durationMs' | 'posterMediaId'>>;

/** SEO-A: the brand icons ecms-site links, versioned. */
export interface SiteBrandUrls {
  favicon: string;
  markSvg: string;
  appleTouch: string;
  mark192: string;
  mark512: string;
}

/** The site bundle's URLs: ecms-site hashes the files at boot (`/site.css?v=<sha8>`). */
export interface SiteAssetUrls {
  css: string;
  js: string;
  /** Phase 7: site.js's SRI (`sha384-…`, its bytes as served); absent = no integrity attribute */
  jsIntegrity?: string;
  /** Phase 7: the browser tags' bootstrap `/site-tags.js?v=<sha8>` and its SRI (loaded by site.js after consent) */
  tagsJs?: string;
  tagsJsIntegrity?: string;
  /** the Rubik woff2 subset each language's page preloads (`/media/rubik-arabic-…woff2`), when known */
  fonts?: Partial<Record<Lang, string>>;
  /**
   * SEO-A: the other subset a page in this language also needs early (an Arabic page's spaces, digits and Latin words are
   * in the Latin file: without it they reflow when it arrives — the desktop CLS of /pricing)
   */
  fontsAlso?: Partial<Record<Lang, string>>;
  /**
   * SEO-A: the icons as versioned URLs (`/favicon.ico?v=<sha8>`, `/brand/mark.svg?v=…`: Caddy serves `?v=` immutable);
   * absent = the plain paths
   */
  brand?: SiteBrandUrls;
  /** SEO-A: the mock screens' stylesheet (`/site-mocks.css?v=<sha8>`), linked only by pages that show a mock screen */
  mocksCss?: string;
}

/** A published blog post or help article (`cms_posts`, status published, `body` = body_published). */
export interface SitePostView {
  id: number;
  kind: 'blog' | 'help';
  slug: string;
  categoryId: number | null;
  title: L;
  excerpt: L;
  /** the published Markdown */
  body: L;
  coverMediaId: number | null;
  authorName: L | null;
  tags: string[];
  seo: SiteSeo;
  langs: Lang[];
  /** ISO timestamps */
  publishedAt: string;
  updatedAt: string | null;
  featured: boolean;
}

/** An active blog / help category. */
export interface SiteCategoryView {
  id: number;
  kind: 'blog' | 'help';
  slug: string;
  name: L;
  description: L;
  icon: string | null;
  sort: number;
}

/** Posts the data-bound blocks (`blog-latest`, `help-search`) and the blog / help views read: newest first. */
export interface SitePostsView {
  blog: readonly SitePostView[];
  help: readonly SitePostView[];
  categories: readonly SiteCategoryView[];
}
