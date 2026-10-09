import { inject, type Provider } from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { SITE_EDITOR_ACCESS, SITE_EDITOR_API, type SiteEditorAccess, type SiteEditorApi } from '../../../shared/site-editor/editor-api';
import { CmsApi } from './cms-api';
import { platformPageAddress } from './content-meta';

/** The site editor's API for scope 'platform' (the marketing site): API.platform.cms.* through CmsApi. */
export function platformEditorApi(api: CmsApi): SiteEditorApi {
  return {
    scope: 'platform',
    loadPage: (id) => api.page(id),
    saveDraft: (id, rev, body) => api.savePage(id, rev, body),
    publish: (id, body) => api.publishPage(id, body),
    versions: (id) => api.versions(id),
    restore: (id, v) => api.restore(id, v),
    previewToken: (id) => api.previewToken(id),
    shareLink: (id) => api.shareLink(id),
    pages: () => api.pages(),
    pageAddress: platformPageAddress,
    media: {
      list: (opts) => api.media(opts),
      upload: (media, meta) => api.uploadMedia(media, meta),
      update: (id, meta) => api.updateMedia(id, meta),
      remove: (id) => api.deleteMedia(id),
      capturePoster: (youtubeId) => api.youtubePoster(youtubeId),
    },
  };
}

/** cms:edit / cms:publish / media:manage of the signed-in platform admin (platform-perms.ts). */
export function cmsAccess(auth: AuthService): SiteEditorAccess {
  return { edit: auth.can('cms:edit'), publish: auth.can('cms:publish'), media: auth.can('media:manage') };
}

/** Provided once for every /admin/content screen (content.routes.ts). */
export function platformEditorProviders(): Provider[] {
  return [
    { provide: SITE_EDITOR_API, useFactory: () => platformEditorApi(inject(CmsApi)) },
    { provide: SITE_EDITOR_ACCESS, useFactory: () => { const auth = inject(AuthService); return () => cmsAccess(auth); } },
  ];
}
