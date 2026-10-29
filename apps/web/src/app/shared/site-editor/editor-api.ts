/**
 * The seam between the site editor (shared/site-editor/**) and the API it edits through. The editor is written once and
 * used twice (docs/SAAS-DESIGN.md §5.3): scope 'platform' — the marketing site, implemented over API.platform.cms.*
 * by features/admin/content/platform-editor-api.ts — and scope 'center' (Phase 3, a center's own website, implemented
 * over API.website.* by features/website/center-editor-api.ts). Nothing in shared/site-editor calls HttpClient itself:
 * it receives a SiteEditorApi through SITE_EDITOR_API and the block catalog of its scope through SITE_EDITOR_CATALOG
 * (the `BlockCatalog` seam of @ecms/shared; PLATFORM_BLOCK_CATALOG unless the scope provides another).
 *
 * Every optional member below is a center-scope addition (Phase 3, W5): absent, the editor behaves exactly as it did
 * for the platform before (the platform adapter sets none of them).
 */
import { InjectionToken } from '@angular/core';
import type { Observable } from 'rxjs';
import {
  PLATFORM_BLOCK_CATALOG,
  type AnyPageDoc, type AnySection, type BlockCatalog, type CmsMediaDto, type CmsMediaKind, type CmsMediaUploadMeta, type CmsMediaVideoUploadMeta, type CmsPageDto, type CmsPageListItem,
  type CmsPreviewTokenResponse, type CmsPublishIssue, type CmsPublishRequest, type CmsPublishResponse, type CmsSaveDraftResponse,
  type CmsSavePageDraftRequest, type CmsVersionDto, type L, type SeoDefaultsGlobal,
} from '@ecms/shared';
import type { PreparedMedia } from './image-prepare';

export type SiteEditorScope = 'platform' | 'center';

/**
 * The page shapes at the API boundary are the platform CMS's (CmsPageDto, CmsPageListItem, CmsSavePageDraftRequest):
 * a scope adapter maps its own DTOs onto them — a center's CenterSitePageDto carries a CenterPageKind in `kind` and a
 * CenterPageDoc in `draft` (features/website/center-editor-api.ts). The editor reads `kind` only as a string (through
 * pageAddress / publicPath / bilingualKinds) and the draft only through the scope's catalog (SITE_EDITOR_CATALOG).
 */
export type EditorPageDto = CmsPageDto;
export type EditorPageListItem = CmsPageListItem;
export type EditorSaveDraftRequest = CmsSavePageDraftRequest;
/**
 * A publish problem: the CMS's, plus the codes a scope adds (a center: `consent_missing`, `site_payload_too_large`;
 * their texts come from SiteEditorTexts.issue).
 */
export type EditorPublishIssue = Omit<CmsPublishIssue, 'code'> & { code: CmsPublishIssue['code'] | (string & {}) };

/** The block catalog the editor edits with (the scope's; the platform's when nothing else is provided). */
export const SITE_EDITOR_CATALOG = new InjectionToken<BlockCatalog>('SITE_EDITOR_CATALOG', { providedIn: 'root', factory: () => PLATFORM_BLOCK_CATALOG });

/** The media quota of a scope that has one (a center's site_media: CenterMediaQuota). */
export interface MediaQuotaView {
  usedBytes: number;
  maxBytes: number;
  usedCount: number;
  maxCount: number;
}

/**
 * Texts only a scope knows (the editor's own strings are the `cms` i18n scope's). The center adapter translates them
 * with the `website` scope; the platform sets none.
 */
export interface SiteEditorTexts {
  /** a publish issue code the cms scope has no text for (null = the cms text) */
  issue?(code: string): string | null;
  /** the line under a guardian-consent toggle once the server stamped it («أكّدها … في …») */
  consentStamp?(stamp: { at: string; by: number }): string;
  /** the line under a consent toggle that is on but not saved / stamped yet */
  consentPending?(): string;
  /** the warning of an item that names a student or shows a photo while the consent toggle is off */
  consentNeeded?(): string;
  /** why the page's English switch is off (the site offers Arabic only); null = it may be switched */
  englishBlocked?(): string | null;
  /** the label of a same-site built-in target of the link picker (BuiltInTarget.key) */
  builtIn?(key: string): string;
  /** the media library's quota line («المساحة المستخدمة: … من …») */
  quota?(q: MediaQuotaView): string;
}

/** A same-site path that is no CMS page but always exists (the link picker's «صفحات ثابتة»). */
export interface BuiltInTarget {
  href: string;
  key: string;
}

/** The media library «مكتبة الوسائط» (cms_media; Phase 3: site_media). */
export interface MediaLibraryApi {
  /** newest first; `before` = the last id of the previous page (cursor), `q` searches the alt texts; Phase 7: one `kind` */
  list(opts?: { q?: string; before?: number; kind?: CmsMediaKind }): Observable<CmsMediaDto[]>;
  /** the browser-made variants (image-prepare.ts) + the alt text / focal point */
  upload(media: PreparedMedia, meta: CmsMediaUploadMeta): Observable<CmsMediaDto>;
  update(id: number, meta: Partial<CmsMediaUploadMeta>): Observable<CmsMediaDto>;
  /** 409 cms_media_in_use while a page or post still uses it */
  remove(id: number): Observable<unknown>;
  /** the scope's storage quota (a center: CenterMediaQuota from API.website.status); absent = no quota shown */
  quota?(): Observable<MediaQuotaView>;
  /**
   * A YouTube video's poster, fetched once by the server from i.ytimg.com into the library (a video section's
   * «صورة الغلاف»; a draft save also fills a missing one by itself)
   */
  capturePoster(youtubeId: string): Observable<CmsMediaDto>;
  /**
   * Phase 7 (the platform only; absent = the scope takes images only): an MP4 and its meta — the alt text and its
   * poster, an image of the library (MediaStore.uploadVideo captures and uploads it first)
   */
  uploadVideo?(video: Blob, meta: CmsMediaVideoUploadMeta): Observable<CmsMediaDto>;
}

/** A page draft's endpoints (If-Match on save) plus what the editor's pickers need. */
export interface SiteEditorApi {
  readonly scope: SiteEditorScope;
  loadPage(id: number): Observable<EditorPageDto>;
  /**
   * PUT with `If-Match: "<rev>"`; 409 cms_stale_draft when another editor saved in between. The answer carries the
   * stored `draft` when the server filled something in (a video poster captured from YouTube; a center's guardian
   * consent stamps).
   */
  saveDraft(id: number, rev: number, body: EditorSaveDraftRequest): Observable<CmsSaveDraftResponse & { draft?: unknown }>;
  /** 422 cms_publish_invalid with CmsPublishIssue[] in `details`; 409 cms_stale_draft */
  publish(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse>;
  versions(id: number): Observable<CmsVersionDto[]>;
  /** copies a version into the draft (not published until «نشر») */
  restore(id: number, versionNo: number): Observable<unknown>;
  /** the editor's 5-minute iframe token */
  previewToken(id: number): Observable<CmsPreviewTokenResponse>;
  /** the 24-hour «معاينة على الهاتف» link */
  shareLink(id: number): Observable<CmsPreviewTokenResponse>;
  /** the link picker's «صفحة» list and the broken-link check */
  pages(): Observable<EditorPageListItem[]>;
  readonly media: MediaLibraryApi;
  /**
   * Where a page of `kind` may live on this site: a fixed address (the home page, pricing…), or a slug under `prefix`
   * (a free page under 'p/', a feature under 'features/'…). Absent = any valid slug.
   */
  pageAddress?(kind: string): PageAddressRule;
  /** the Arabic public path of a page ('/', '/about', '/p/summer'); absent = the platform's (links.ts pagePublicPath) */
  publicPath?(page: { kind: string; slug: string }): string | null;
  /** a valid page address (slug) and its length limit; absent = CMS_SLUG_RE, 120 */
  readonly slugRule?: { re: RegExp; max: number };
  /** same-site routes that are no CMS page (the link picker's «صفحات ثابتة»); absent = the marketing site's */
  readonly builtInTargets?: readonly BuiltInTarget[];
  /** paths the broken-link check accepts besides the pages (trailing `*` = and below); absent = links.ts BUILT_IN_PATHS */
  readonly builtInPaths?: readonly string[];
  /** the page kinds that must be offered in English (publish check); absent = publish-check.ts BILINGUAL_PAGE_KINDS */
  readonly bilingualKinds?: ReadonlySet<string>;
  /** «جدولة النشر» (a center publishes now only); absent = true */
  readonly canSchedule?: boolean;
  /** the site's name in the SEO previews; absent = «ECMS Pro» */
  siteName?(): L | null;
  /** problems of a section the catalog's zod schema cannot see (a center: the guardian consent, `consent_missing`) */
  sectionIssues?(section: AnySection): EditorPublishIssue[];
  /** images the scope draws as decoration, whose alt text the publish check never asks for (a center: a video's poster) */
  decorativeMedia?(sectionType: string, path: string): boolean;
  /**
   * Takes the draft the server stored (its answer to a save) into the doc on screen; null = nothing to take. `clean` =
   * nothing changed on screen since that save was sent, so the server's draft may replace it as a whole (a center: the
   * server stamps the guardian consents); otherwise only what the server filled in, without losing what was typed
   * meanwhile. The video posters the editor adopts itself first, in both scopes.
   */
  adoptServerDraft?(mine: AnyPageDoc, server: AnyPageDoc, clean: boolean): AnyPageDoc | null;
  readonly texts?: SiteEditorTexts;
  /**
   * The site's live SEO defaults (the SEO panel's previews: the `<title>` template, and the description and share image
   * a page without its own falls back to); absent / null = «{page} | {site}» and no fallbacks.
   */
  seoDefaults?(): Observable<SeoDefaultsView | null>;
}

/** What the SEO previews take from the site's SEO defaults. */
export type SeoDefaultsView = Pick<SeoDefaultsGlobal, 'titleTemplate' | 'description' | 'ogImageMediaId'>;

/** The address rule of a page kind (SiteEditorApi.pageAddress). */
export type PageAddressRule = { fixed: true } | { fixed: false; prefix: string };

export const SITE_EDITOR_API = new InjectionToken<SiteEditorApi>('SITE_EDITOR_API');

/** What the signed-in user may do in the editor (cms:edit, cms:publish, media:manage on the platform). */
export interface SiteEditorAccess {
  edit: boolean;
  publish: boolean;
  media: boolean;
}

export const SITE_EDITOR_ACCESS = new InjectionToken<() => SiteEditorAccess>('SITE_EDITOR_ACCESS');

/**
 * SEO-B: the public site's origin the SEO previews show (Google's result, the share cards) — a center's canonical
 * address (its custom domain when it is the main one, else its subdomain), never the host the builder happens to run
 * on. Optional: without it the editor shows AppContext.siteOrigin (the marketing origin on the console).
 */
export const SITE_EDITOR_ORIGIN = new InjectionToken<() => string>('SITE_EDITOR_ORIGIN');
