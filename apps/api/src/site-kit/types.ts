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
}

/**
 * A media row a page references (block images, OG image, logos): variants, size and alt text. Phase 7: `kind` (absent =
 * an image), a video's `durationMs` and `posterMediaId` (its poster must be in the same map for the `<video poster>`).
 */
export type SiteMediaView = Pick<CmsMediaDto, 'id' | 'mime' | 'width' | 'height' | 'variants' | 'ogVariant' | 'alt' | 'focal'>
  & Partial<Pick<CmsMediaDto, 'kind' | 'durationMs' | 'posterMediaId'>>;

/** The site bundle's URLs: ecms-site hashes the files at boot (`/site.css?v=<sha8>`). */
export interface SiteAssetUrls {
  css: string;
  js: string;
  /** the Rubik woff2 subset each language's page preloads (`/media/rubik-arabic-…woff2`), when known */
  fonts?: Partial<Record<Lang, string>>;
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
