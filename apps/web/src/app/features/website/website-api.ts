import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, CMS_IF_MATCH_HEADER, cmsRevTag,
  type CenterCreatePageRequest, type CenterMediaDto, type CenterPublishRequest, type CenterPublishResponse, type CenterSavePageDraftRequest,
  type CenterSitePageDto, type CenterSitePageListItem, type CenterSiteSettingsDto, type CenterSiteSettingsWrite,
  type CenterSiteStatus, type CenterSitePublishRequest, type CenterStarterRequest, type CenterStarterResponse, type CmsMediaUploadMeta, type CmsPreviewTokenResponse, type CmsSaveDraftResponse,
  type CmsVersionDto, type CmsYoutubePosterRequest, type GroupPublicDto, type GroupPublicWrite, type TeacherProfileDto, type TeacherProfileWrite,
  type CenterSeoReadiness,
} from '@ecms/shared';
import { mediaFormData, type PreparedMedia } from '../../shared/site-editor/image-prepare';

const ifMatch = (rev: number) => new HttpHeaders({ [CMS_IF_MATCH_HEADER]: cmsRevTag(rev) });

/**
 * OWNER: W5. «الموقع الإلكتروني» — a center's website endpoints (API.website.*, docs/CONTRACTS.md «Phase 3 — step 0»;
 * A5 serves them on center hosts). `site:edit` unless noted; publishing needs `site:publish`; the teacher / group public
 * tabs also need teacher:update / group:update. Drafts and the settings are saved with `If-Match: "<draftRev>"`
 * (cmsRevTag): 409 cms_stale_draft means someone saved in between. Provided by the website routes (not root).
 */
@Injectable()
export class WebsiteApi {
  private readonly http = inject(HttpClient);

  /* ------------------------------------------------------------------ the site */

  status(): Observable<CenterSiteStatus> {
    return this.http.get<CenterSiteStatus>(API.website.status);
  }
  settings(): Observable<CenterSiteSettingsDto> {
    return this.http.get<CenterSiteSettingsDto>(API.website.settings);
  }
  /** any subset; 409 cms_stale_draft, 422 site_theme_contrast (ThemeContrastIssue[] in details) / site_canonical_invalid */
  saveSettings(rev: number, body: CenterSiteSettingsWrite): Observable<CenterSiteSettingsDto> {
    return this.http.put<CenterSiteSettingsDto>(API.website.settings, body, { headers: ifMatch(rev) });
  }
  /**
   * «نشر الموقع»: republish the settings / theme and rebuild the snapshot (site:publish); `rollback` = «التراجع عن آخر
   * نشر» (the previous snapshot's pages and layout, published as a new version)
   */
  publishSite(rollback = false): Observable<CenterPublishResponse> {
    return this.http.post<CenterPublishResponse>(API.website.publish, (rollback ? { rollback: true } : {}) satisfies CenterSitePublishRequest);
  }
  /** «إنشاء موقع مبدئي»: a draft of every fixed page from the center's data */
  starter(body: CenterStarterRequest): Observable<CenterStarterResponse> {
    return this.http.post<CenterStarterResponse>(API.website.starter, body);
  }

  /* ------------------------------------------------------------------ pages */

  pages(): Observable<CenterSitePageListItem[]> {
    return this.http.get<CenterSitePageListItem[]>(API.website.pages);
  }
  /** a custom page; 409 site_custom_pages_limit past 20, cms_slug_taken */
  createPage(body: CenterCreatePageRequest): Observable<CenterSitePageDto> {
    return this.http.post<CenterSitePageDto>(API.website.pages, body);
  }
  /** archive a custom page (fixed pages cannot be deleted) */
  deletePage(id: number): Observable<unknown> {
    return this.http.delete(API.website.page(id));
  }
  page(id: number): Observable<CenterSitePageDto> {
    return this.http.get<CenterSitePageDto>(API.website.pageDraft(id));
  }
  /** the answer carries the stored (consent-stamped) `draft` */
  savePage(id: number, rev: number, body: CenterSavePageDraftRequest): Observable<CmsSaveDraftResponse & { draft?: unknown }> {
    return this.http.put<CmsSaveDraftResponse & { draft?: unknown }>(API.website.pageDraft(id), body, { headers: ifMatch(rev) });
  }
  /** site:publish; 422 site_publish_invalid with CenterPublishIssue[] in details */
  publishPage(id: number, body: CenterPublishRequest): Observable<CenterPublishResponse> {
    return this.http.post<CenterPublishResponse>(API.website.pagePublish(id), body);
  }
  versions(id: number): Observable<CmsVersionDto[]> {
    return this.http.get<CmsVersionDto[]>(API.website.pageVersions(id));
  }
  restore(id: number, versionNo: number): Observable<unknown> {
    return this.http.post(API.website.pageRestore(id, versionNo), {});
  }
  previewToken(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(API.website.pagePreviewToken(id), {});
  }
  shareLink(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(API.website.pageShareLink(id), {});
  }

  /* ------------------------------------------------------------------ media (site_media, the quota in status) */

  media(opts: { q?: string; before?: number } = {}): Observable<CenterMediaDto[]> {
    let params = new HttpParams();
    if (opts.q) params = params.set('q', opts.q);
    if (opts.before) params = params.set('before', String(opts.before));
    return this.http.get<CenterMediaDto[]>(API.website.media, { params });
  }
  /** 409 site_media_quota when the quota is used up */
  uploadMedia(media: PreparedMedia, meta: CmsMediaUploadMeta): Observable<CenterMediaDto> {
    return this.http.post<CenterMediaDto>(API.website.media, mediaFormData(media, meta));
  }
  updateMedia(id: number, meta: Partial<CmsMediaUploadMeta>): Observable<CenterMediaDto> {
    return this.http.patch<CenterMediaDto>(API.website.mediaItem(id), meta);
  }
  deleteMedia(id: number): Observable<unknown> {
    return this.http.delete(API.website.mediaItem(id));
  }
  youtubePoster(youtubeId: string): Observable<CenterMediaDto> {
    return this.http.post<CenterMediaDto>(API.website.youtubePoster, { youtubeId } satisfies CmsYoutubePosterRequest);
  }

  /* ------------------------------------------------------------------ SEO-B: search engines */

  /** «جاهزية محركات البحث» */
  seo(): Observable<CenterSeoReadiness> {
    return this.http.get<CenterSeoReadiness>(API.website.seo);
  }
  /** the logo's PNG icons (`i128` / `i180` / `i256`) made from the logo `logoSha`; 409 site_logo_changed */
  saveLogoIcons(form: FormData): Observable<unknown> {
    return this.http.put(API.website.logoIcons, form);
  }
  /** an older media item's narrowest variant ≥ 320 px (same-origin bytes for the canvas) */
  mediaThumbSource(id: number): Observable<Blob> {
    return this.http.get(API.website.mediaThumb(id), { responseType: 'blob' });
  }
  /** its 320 px WebP (`w320`) */
  addMediaThumb(id: number, form: FormData): Observable<CenterMediaDto> {
    return this.http.post<CenterMediaDto>(API.website.mediaThumb(id), form);
  }
  /** the center's logo as uploaded (the public, same-origin copy) */
  logo(): Observable<Blob> {
    return this.http.get(API.publicLogo, { responseType: 'blob' });
  }

  /* ------------------------------------------------------------------ teachers and groups (the public catalog) */

  teachers(): Observable<TeacherProfileDto[]> {
    return this.http.get<TeacherProfileDto[]>(API.website.teachers);
  }
  /** teacher:update + site:edit */
  saveTeacher(teacherId: number, body: TeacherProfileWrite): Observable<TeacherProfileDto> {
    return this.http.put<TeacherProfileDto>(API.website.teacher(teacherId), body);
  }
  groups(): Observable<GroupPublicDto[]> {
    return this.http.get<GroupPublicDto[]>(API.website.groups);
  }
  /** group:update + site:edit */
  saveGroup(groupId: number, body: GroupPublicWrite): Observable<GroupPublicDto> {
    return this.http.put<GroupPublicDto>(API.website.group(groupId), body);
  }
}
