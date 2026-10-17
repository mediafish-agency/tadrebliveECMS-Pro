/**
 * Content-addressed storage of the media library (docs/SAAS-DESIGN.md §5.3): every file of a media item lives at
 * `p/<aa>/<sha256>-<w>.<ext>` (`<aa>` = the first two hex digits of the item's sha256, `<w>` = the variant's width; the
 * Open Graph crop is `-og.jpg`), public as `/files/p/…`. Every file of an item is named after the item's address (its
 * stripped original's sha256), not its own bytes: the media service writes an item's files only while the item is new
 * or being revived (never under a live item), so a path never changes meaning.
 *
 * The bytes go through the public ObjectStore (core/storage/object-store.ts publicMedia(), Phase 5 S1):
 *  - MEDIA_STORAGE=local (the default): FILES_DIR/<rel> exactly as before Phase 5 — written to a temp file renamed into
 *    place (a reader never sees half a file), served by Caddy at `/files/*` (immutable, nosniff, sandboxed). Production
 *    sets FILES_DIR=/var/lib/ecms/files (outside the release directory);
 *  - MEDIA_STORAGE=spaces: the bucket key `files/<rel>` (public-read, immutable, Content-MD5), served by the CDN at
 *    `MEDIA_CDN_BASE/files/<rel>`; a PUT that fails answers 503 media_storage_unavailable (the service writes its row
 *    only after every PUT; a file already sent stays: content-addressed, a retry rewrites the same bytes).
 * The database keeps the relative `/files/…` path either way (@ecms/shared mediaHref resolves it at output).
 */
import { createHash } from 'node:crypto';
import { FILES_PATH_PREFIX, MEDIA_STORAGE_ERRORS, type CmsMediaMime } from '@ecms/shared';
import { tableError } from '../http/errors.js';
import { localPublicRoot, publicMedia, PUBLIC_CACHE_CONTROL, setLocalMediaRootsForTests } from '../storage/object-store.js';
import { mapLimit, PUT_CONCURRENCY } from '../storage/spaces-store.js';

export const MEDIA_EXT: Record<CmsMediaMime, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4' };
/** The content type of a stored file, by its extension (every stored name ends in one of MEDIA_EXT's). */
const MIME_OF_EXT: Readonly<Record<string, CmsMediaMime>> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' };

const SHA_RE = /^[0-9a-f]{64}$/;
const SUFFIX_RE = /^(?:[1-9][0-9]{0,4}|og)$/;
/** A stored file's path below FILES_DIR (what `/files/` serves): `p/<aa>/<sha>-<suffix>.<ext>` (Phase 7: `.mp4` too). */
const REL_RE = /^p\/[0-9a-f]{2}\/[0-9a-f]{64}-(?:[1-9][0-9]{0,4}|og)\.(?:png|jpg|webp|mp4)$/;

/** The absolute local storage root (FILES_DIR; object-store.ts localPublicRoot()). */
export function filesRoot(): string {
  return localPublicRoot();
}

/** Tests only: store under `dir` (null = FILES_DIR again). */
export function setFilesRootForTests(dir: string | null): void {
  setLocalMediaRootsForTests({ public: dir });
}

/** The relative path of one file of a media item (`suffix` = the width, or 'og'). */
export function mediaRelPath(sha256: string, suffix: number | 'og', mime: CmsMediaMime): string {
  const s = String(suffix);
  if (!SHA_RE.test(sha256) || !SUFFIX_RE.test(s)) throw new Error('media path: bad sha256 or suffix');
  return `p/${sha256.slice(0, 2)}/${sha256}-${s}.${MEDIA_EXT[mime]}`;
}

/** The public URL path of a stored file (`/files/p/…`). */
export const mediaPublicPath = (rel: string): string => `${FILES_PATH_PREFIX}${rel}`;

/** The relative path of a public `/files/p/…` path, or null when it is not one of ours. */
export function relFromPublicPath(path: string): string | null {
  if (!path.startsWith(FILES_PATH_PREFIX)) return null;
  const rel = path.slice(FILES_PATH_PREFIX.length);
  return REL_RE.test(rel) ? rel : null;
}

/** The content type of a stored file's name (`….webp` → image/webp). */
export function mediaMimeOfRel(rel: string): CmsMediaMime {
  const mime = MIME_OF_EXT[rel.slice(rel.lastIndexOf('.') + 1)];
  if (!mime) throw new Error('media path: not a media file name');
  return mime;
}

/**
 * Put one checked file into the public store (shared with cms/center/storage.ts). Spaces: Content-MD5 and the immutable
 * Cache-Control, and any failure is 503 media_storage_unavailable (logged without the key's secret: SpacesError names
 * the operation, the key and the status only). Local: exactly the disk write of before Phase 5.
 */
export async function putPublicMediaFile(rel: string, bytes: Buffer): Promise<void> {
  const store = publicMedia();
  if (store.kind === 'local') return store.put(rel, bytes, { contentType: mediaMimeOfRel(rel) });
  try {
    await store.put(rel, bytes, { contentType: mediaMimeOfRel(rel), cacheControl: PUBLIC_CACHE_CONTROL, contentMd5: createHash('md5').update(bytes).digest('base64') });
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'media upload failed', store: 'spaces', rel, err: e instanceof Error ? e.message : String(e) }));
    throw tableError(MEDIA_STORAGE_ERRORS, 'media_storage_unavailable');
  }
}

/**
 * Run `put` over the files of one item: one after the other on disk (as before Phase 5), up to PUT_CONCURRENCY (4) at
 * once to the bucket; the first failure rejects once the others have ended (the caller writes no row).
 */
export async function forEachUpload<T>(files: readonly T[], put: (f: T) => Promise<void>): Promise<void> {
  if (publicMedia().kind === 'local') {
    for (const f of files) await put(f);
    return;
  }
  await mapLimit(files, PUT_CONCURRENCY, put);
}

/** Write one file (idempotent: the name is its content's address). */
export async function writeMediaFile(rel: string, bytes: Buffer): Promise<void> {
  if (!REL_RE.test(rel)) throw new Error('media path: not a media file path');
  await putPublicMediaFile(rel, bytes);
}

/** Write the files of one item (disk: in order; Spaces: ≤ 4 at once). */
export async function writeMediaFiles(files: readonly { rel: string; bytes: Buffer }[]): Promise<void> {
  for (const f of files) if (!REL_RE.test(f.rel)) throw new Error('media path: not a media file path');
  await forEachUpload(files, (f) => putPublicMediaFile(f.rel, f.bytes));
}

/** Remove the files of a deleted item (best-effort: a missing file is fine; a failure is a warning line). */
export async function removeMediaFiles(rels: readonly string[]): Promise<void> {
  const ok: string[] = [];
  for (const rel of rels) {
    if (REL_RE.test(rel)) ok.push(rel);
    else console.warn(JSON.stringify({ level: 'warn', msg: 'media file not removed', rel, err: 'media path: not a media file path' }));
  }
  if (ok.length) await publicMedia().delete(ok);
}
