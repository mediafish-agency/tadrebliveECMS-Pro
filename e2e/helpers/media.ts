/**
 * Phase 7 P7-C e2e helpers: the library's test files (tiny real ones from apps/api/test/media/fixtures), uploads through
 * the API as the platform owner, and a published CMS page built from sections.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, cmsRevTag, type CmsMediaDto, type CmsPageDto, type L } from '@ecms/shared';
import type { Api } from './door.js';

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '../../apps/api/test/media/fixtures');
export const fixtureFile = (name: string): Buffer => readFileSync(resolve(FIXTURES, name));

/** An image of the library (one original, no variants), as the owner. */
export function uploadImage(api: Api, file: string, alt: L, mimeType = 'image/jpeg'): Promise<CmsMediaDto> {
  return api.upload<CmsMediaDto>(API.platform.cms.media, { original: { name: file, mimeType, buffer: fixtureFile(file) }, meta: JSON.stringify({ alt }) });
}

/** A video of the library with its poster (an image item), as the owner. */
export function uploadVideo(api: Api, file: string, alt: L, posterMediaId: number): Promise<CmsMediaDto> {
  return api.upload<CmsMediaDto>(API.platform.cms.mediaVideo, { video: { name: file, mimeType: 'video/mp4', buffer: fixtureFile(file) }, meta: JSON.stringify({ alt, posterMediaId }) });
}

/** A new standard page at `p/<slug>` with these sections, saved and published (both languages); its id. */
export async function publishPage(api: Api, slug: string, title: L, sections: unknown[]): Promise<number> {
  const page = await api.post<CmsPageDto>(API.platform.cms.pages, { slug: `p/${slug}`, kind: 'standard', title });
  const empty = { title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false };
  const saved = await api.put<{ draftRev: number }>(API.platform.cms.pageDraft(page.id), { draft: { sections, seo: empty }, title, langs: ['ar', 'en'] }, { 'If-Match': cmsRevTag(page.draftRev) });
  await api.post(API.platform.cms.pagePublish(page.id), { draftRev: saved.draftRev });
  return page.id;
}
