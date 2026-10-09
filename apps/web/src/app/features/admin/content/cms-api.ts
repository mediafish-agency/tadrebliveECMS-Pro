import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, CMS_IF_MATCH_HEADER, cmsRevTag,
  type CmsCreatePageRequest, type CmsGlobalDto, type CmsGlobalKey, type CmsMediaDto, type CmsMediaUploadMeta, type CmsPageDto, type CmsPageListItem,
  type CmsPostDto, type CmsPreviewTokenResponse, type CmsPublishRequest, type CmsPublishResponse, type CmsSaveDraftResponse, type CmsSavePageDraftRequest,
  type CmsSavePostDraftRequest, type CmsVersionDto, type PlatformSecretStatus, type PlatformSecretWrite, type PlatformSettingDto, type PlatformSettingKey, type PlatformSettings,
} from '@ecms/shared';
import { mediaFormData, type PreparedMedia } from '../../../shared/site-editor/image-prepare';

const ifMatch = (rev: number) => new HttpHeaders({ [CMS_IF_MATCH_HEADER]: cmsRevTag(rev) });

/**
 * POST (CmsPreviewTokenResponse): a post's 5-minute preview token — `API.platform.cms.postPreviewToken` on saas-p1-int
 * (A2 serves it); NOT in this branch's @ecms/shared routes.ts, so the URL is built here until the merge. An API without
 * it (404) leaves the post editor on its own approximate preview (markdown-lite).
 */
export const postPreviewTokenUrl = (id: number) => `${API.platform.cms.postDraft(id).replace(/\/draft$/, '')}/preview-token`;

/**
 * POST (CmsPreviewTokenResponse): a post's 24-hour «معاينة على الهاتف» link — `API.platform.cms.postShareLink` on
 * saas-p1-int (A2 serves it); NOT in this branch's @ecms/shared routes.ts, so the URL is built here until the merge.
 */
export const postShareLinkUrl = (id: number) => `${API.platform.cms.postDraft(id).replace(/\/draft$/, '')}/share-link`;

/**
 * POST {youtubeId} (CmsMediaDto): capture a YouTube video's poster into the media library (A2's media controller,
 * `cms:edit`) — `API.platform.cms.youtubePoster` with CmsYoutubePosterRequest on saas-p1-int; built here until the merge.
 */
export const CMS_YOUTUBE_POSTER_URL = `${API.platform.cms.media}/youtube-poster`;

/**
 * OWNER: W2. The platform CMS endpoints (API.platform.cms.*, docs/SAAS-DESIGN.md §9 Phase 1 endpoints; A2 serves
 * them) plus the analytics settings and the write-only secrets the consent & analytics screen edits (A3). Drafts are
 * saved with `If-Match: "<rev>"` (cmsRevTag); 409 cms_stale_draft means another editor saved in between.
 */
@Injectable({ providedIn: 'root' })
export class CmsApi {
  private readonly http = inject(HttpClient);

  /* ------------------------------------------------------------------ pages */

  pages(archived = false): Observable<CmsPageListItem[]> {
    return this.http.get<CmsPageListItem[]>(API.platform.cms.pages, { params: archived ? { archived: '1' } : {} });
  }
  createPage(body: CmsCreatePageRequest): Observable<CmsPageDto> {
    return this.http.post<CmsPageDto>(API.platform.cms.pages, body);
  }
  page(id: number): Observable<CmsPageDto> {
    return this.http.get<CmsPageDto>(API.platform.cms.pageDraft(id));
  }
  /** the answer carries the stored `draft` when the server filled a video poster in */
  savePage(id: number, rev: number, body: CmsSavePageDraftRequest): Observable<CmsSaveDraftResponse & { draft?: unknown }> {
    return this.http.put<CmsSaveDraftResponse & { draft?: unknown }>(API.platform.cms.pageDraft(id), body, { headers: ifMatch(rev) });
  }
  publishPage(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse> {
    return this.http.post<CmsPublishResponse>(API.platform.cms.pagePublish(id), body);
  }
  versions(id: number): Observable<CmsVersionDto[]> {
    return this.http.get<CmsVersionDto[]>(API.platform.cms.pageVersions(id));
  }
  restore(id: number, versionNo: number): Observable<unknown> {
    return this.http.post(API.platform.cms.restoreVersion(id, versionNo), {});
  }
  previewToken(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(API.platform.cms.previewToken(id), {});
  }
  shareLink(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(API.platform.cms.shareLink(id), {});
  }

  /* ------------------------------------------------------------------ globals */

  global<T>(key: CmsGlobalKey): Observable<CmsGlobalDto<T>> {
    return this.http.get<CmsGlobalDto<T>>(API.platform.cms.global(key));
  }
  /** PUT `{draft}` with If-Match */
  saveGlobal<T>(key: CmsGlobalKey, rev: number, draft: T): Observable<CmsSaveDraftResponse> {
    return this.http.put<CmsSaveDraftResponse>(API.platform.cms.global(key), { draft }, { headers: ifMatch(rev) });
  }
  /** POST `{draftRev}` (the revision being published, like CmsPublishRequest) */
  publishGlobal(key: CmsGlobalKey, draftRev: number): Observable<unknown> {
    return this.http.post(API.platform.cms.globalPublish(key), { draftRev });
  }

  /* ------------------------------------------------------------------ posts (blog / help) */

  post(id: number): Observable<CmsPostDto> {
    return this.http.get<CmsPostDto>(API.platform.cms.postDraft(id));
  }
  savePost(id: number, rev: number, body: CmsSavePostDraftRequest): Observable<CmsSaveDraftResponse> {
    return this.http.put<CmsSaveDraftResponse>(API.platform.cms.postDraft(id), body, { headers: ifMatch(rev) });
  }
  publishPost(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse> {
    return this.http.post<CmsPublishResponse>(API.platform.cms.postPublish(id), body);
  }
  postPreviewToken(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(postPreviewTokenUrl(id), {});
  }
  postShareLink(id: number): Observable<CmsPreviewTokenResponse> {
    return this.http.post<CmsPreviewTokenResponse>(postShareLinkUrl(id), {});
  }

  /* ------------------------------------------------------------------ media */

  media(opts: { q?: string; before?: number } = {}): Observable<CmsMediaDto[]> {
    let params = new HttpParams();
    if (opts.q) params = params.set('q', opts.q);
    if (opts.before) params = params.set('before', String(opts.before));
    return this.http.get<CmsMediaDto[]>(API.platform.cms.media, { params });
  }
  uploadMedia(media: PreparedMedia, meta: CmsMediaUploadMeta): Observable<CmsMediaDto> {
    return this.http.post<CmsMediaDto>(API.platform.cms.media, mediaFormData(media, meta));
  }
  updateMedia(id: number, meta: Partial<CmsMediaUploadMeta>): Observable<CmsMediaDto> {
    return this.http.patch<CmsMediaDto>(API.platform.cms.mediaItem(id), meta);
  }
  deleteMedia(id: number): Observable<unknown> {
    return this.http.delete(API.platform.cms.mediaItem(id));
  }
  youtubePoster(youtubeId: string): Observable<CmsMediaDto> {
    return this.http.post<CmsMediaDto>(CMS_YOUTUBE_POSTER_URL, { youtubeId });
  }

  /* ------------------------------------------------------------------ platform settings and secrets (A3) */

  setting<K extends PlatformSettingKey>(key: K): Observable<PlatformSettingDto<K>> {
    return this.http.get<PlatformSettingDto<K>>(API.platform.settings(key));
  }
  /** PUT `{value, version}` (the version loaded; 409 setting_stale when someone saved in between) */
  saveSetting<K extends PlatformSettingKey>(key: K, value: PlatformSettings[K], version: number): Observable<PlatformSettingDto<K>> {
    return this.http.put<PlatformSettingDto<K>>(API.platform.settings(key), { value, version });
  }
  secrets(): Observable<PlatformSecretStatus[]> {
    return this.http.get<PlatformSecretStatus[]>(API.platform.secrets);
  }
  /** write-only (PlatformSecretWrite): the answer says whether a value is set, never the value */
  setSecret(key: string, value: string): Observable<PlatformSecretStatus> {
    return this.http.put<PlatformSecretStatus>(API.platform.secret(key), { value } satisfies PlatformSecretWrite);
  }
}
