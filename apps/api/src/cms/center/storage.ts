/**
 * Files of a center's website media library (docs/SAAS-DESIGN.md §6 «Media»): `t<tenantId>/<aa>/<sha256>-<suffix>.<ext>`,
 * public as `/files/t<tenantId>/…` (immutable, nosniff, sandboxed — the same rule as the platform's `/files/p/…`).
 * `<suffix>` is a variant's width, `og` (the Open Graph crop) or `logo` (the center's logo, copied at publish so the
 * public site never asks the API for it). Like the platform library (core/media/storage.ts), every file of an item is
 * named after the item's address — its stripped original's sha256 — so a path never changes meaning. Paths are built
 * here only, checked against one pattern, and never leave the center's own directory.
 *
 * The bytes go through the public ObjectStore exactly as the platform's (core/media/storage.ts putPublicMediaFile):
 * FILES_DIR/t<id>/… with MEDIA_STORAGE=local (a temp file renamed into place, as before Phase 5), the bucket key
 * `files/t<id>/…` with MEDIA_STORAGE=spaces (a failed PUT answers 503 media_storage_unavailable; the service writes its
 * row only after every PUT).
 */
import { FILES_PATH_PREFIX, type CmsMediaMime } from '@ecms/shared';
import { forEachUpload, MEDIA_EXT, putPublicMediaFile } from '../../core/media/storage.js';
import { publicMedia } from '../../core/storage/object-store.js';

const SHA_RE = /^[0-9a-f]{64}$/;
const SUFFIX_RE = /^(?:[1-9][0-9]{0,4}|og|logo)$/;
const TENANT_RE = /^[1-9][0-9]{0,9}$/;

/** `t<id>/<aa>/<sha>-<suffix>.<ext>` of THIS center. */
const relRe = (tenantId: number) => new RegExp(`^t${tenantId}/[0-9a-f]{2}/[0-9a-f]{64}-(?:[1-9][0-9]{0,4}|og|logo)\\.(?:png|jpg|webp)$`);

/** The relative path (below FILES_DIR) of one file of a center media item. */
export function centerMediaRelPath(tenantId: number, sha256: string, suffix: number | 'og' | 'logo', mime: CmsMediaMime): string {
  const s = String(suffix);
  if (!TENANT_RE.test(String(tenantId)) || !SHA_RE.test(sha256) || !SUFFIX_RE.test(s)) throw new Error('center media path: bad tenant, sha256 or suffix');
  return `t${tenantId}/${sha256.slice(0, 2)}/${sha256}-${s}.${MEDIA_EXT[mime]}`;
}

/** The public URL path of a stored file (`/files/t<id>/…`). */
export const centerMediaPublicPath = (rel: string): string => `${FILES_PATH_PREFIX}${rel}`;

/** The relative path of a public `/files/t<id>/…` path of THIS center, or null. */
export function centerRelFromPublicPath(tenantId: number, path: string): string | null {
  if (!path.startsWith(FILES_PATH_PREFIX)) return null;
  const rel = path.slice(FILES_PATH_PREFIX.length);
  return relRe(tenantId).test(rel) ? rel : null;
}

/** The sha256 a public path of this center names (the item's address), or null. */
export function centerShaOfPublicPath(tenantId: number, path: string): string | null {
  const rel = centerRelFromPublicPath(tenantId, path);
  return rel ? rel.split('/')[2]!.slice(0, 64) : null;
}

function check(tenantId: number, rel: string): string {
  if (!relRe(tenantId).test(rel)) throw new Error('center media path: not a media file path of this center');
  return rel;
}

/** Write one file (idempotent: the name is its content's address). */
export async function writeCenterMediaFile(tenantId: number, rel: string, bytes: Buffer): Promise<void> {
  await putPublicMediaFile(check(tenantId, rel), bytes);
}

/** Write the files of one item (disk: in order; Spaces: ≤ 4 at once). */
export async function writeCenterMediaFiles(tenantId: number, files: readonly { rel: string; bytes: Buffer }[]): Promise<void> {
  for (const f of files) check(tenantId, f.rel);
  await forEachUpload(files, (f) => putPublicMediaFile(f.rel, f.bytes));
}

/** Does a file of this center exist (the logo copy, cms/center/snapshot.ts)? Spaces: HEAD, positive answers cached. */
export async function centerMediaFileExists(tenantId: number, rel: string): Promise<boolean> {
  return (await publicMedia().head(check(tenantId, rel))) !== null;
}

/** Remove files of a deleted item (best effort: a missing file is fine; a failure is a warning line). */
export async function removeCenterMediaFiles(tenantId: number, rels: readonly string[]): Promise<void> {
  const ok: string[] = [];
  for (const rel of rels) {
    if (relRe(tenantId).test(rel)) ok.push(rel);
    else console.warn(JSON.stringify({ level: 'warn', msg: 'center media file not removed', tenantId, rel, err: 'center media path: not a media file path of this center' }));
  }
  if (ok.length) await publicMedia().delete(ok);
}
