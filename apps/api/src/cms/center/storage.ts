/**
 * Files of a center's website media library (docs/SAAS-DESIGN.md §6 «Media»): stored at
 * `FILES_DIR/t<tenantId>/<aa>/<sha256>-<suffix>.<ext>` and served by Caddy at `/files/t<tenantId>/…` (immutable,
 * nosniff, sandboxed — the same file_server as the platform's `/files/p/…`). `<suffix>` is a variant's width, `og` (the
 * Open Graph crop) or `logo` (the center's logo, copied at publish so the public site never asks the API for it). Like
 * the platform library (core/media/storage.ts, which also gives the root), every file of an item is named after the
 * item's address — its stripped original's sha256 — so a path never changes meaning; writes go to a temp file renamed
 * into place. Paths are built here only, checked against one pattern, and never leave the center's own directory.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { FILES_PATH_PREFIX, type CmsMediaMime } from '@ecms/shared';
import { filesRoot, MEDIA_EXT } from '../../core/media/storage.js';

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

function absolute(tenantId: number, rel: string): string {
  if (!relRe(tenantId).test(rel)) throw new Error('center media path: not a media file path of this center');
  const root = filesRoot();
  const abs = resolve(join(root, rel));
  if (!abs.startsWith(root + sep + `t${tenantId}` + sep)) throw new Error('center media path: outside the center’s directory');
  return abs;
}

/** Write one file (idempotent: the name is its content's address). */
export async function writeCenterMediaFile(tenantId: number, rel: string, bytes: Buffer): Promise<void> {
  const abs = absolute(tenantId, rel);
  await mkdir(dirname(abs), { recursive: true, mode: 0o755 });
  const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, bytes, { mode: 0o644, flag: 'wx' });
    await rename(tmp, abs);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** Remove files of a deleted item (best effort: a missing file is fine). */
export async function removeCenterMediaFiles(tenantId: number, rels: readonly string[]): Promise<void> {
  for (const rel of rels) {
    try {
      await rm(absolute(tenantId, rel), { force: true });
    } catch (e) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'center media file not removed', tenantId, rel, err: e instanceof Error ? e.message : String(e) }));
    }
  }
}
