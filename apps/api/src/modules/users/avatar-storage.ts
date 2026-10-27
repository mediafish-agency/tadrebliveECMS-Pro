/**
 * Files of the staff's photos «الصورة الشخصية» (@ecms/shared people.ts; docs/SAAS-DESIGN.md §6 «Media»):
 * `t<tenantId>/u/<aa>/<hex64>-{256,64}.webp`, public as `/files/t<tenantId>/u/…` (immutable, nosniff, sandboxed — the
 * rule of every `/files/` name). `<hex64>` is a RANDOM 256-bit name given to each upload (never the content's sha256: no
 * two rows ever share a file, so the old files are always deleted once the new row is committed, and a URL cannot be
 * derived from the picture's bytes); `<aa>` its first two digits. The row keeps the 256 px path only
 * (users.avatar_path, users_avatar_path_chk); the 64 px twin is beside it. Paths are built here only, checked against
 * one pattern of THIS center, and never leave the center's own directory.
 *
 * NOT the center's media library (cms/center/media.service.ts): that one is content-addressed (shared shas with the
 * website's media), counts against the site's quota and needs `site:edit`. The bytes go through the same public
 * ObjectStore (core/media/storage.ts putPublicMediaFile): FILES_DIR/t<id>/u/… locally, the bucket key
 * `files/t<id>/u/…` with MEDIA_STORAGE=spaces (a failed PUT answers 503 media_storage_unavailable). A center's wipe
 * purges `t<id>/` whole, these files included.
 */
import { randomBytes } from 'node:crypto';
import { AVATAR_LIMITS, FILES_PATH_PREFIX, type AvatarSize } from '@ecms/shared';
import { putPublicMediaFile } from '../../core/media/storage.js';
import { publicMedia } from '../../core/storage/object-store.js';

const TENANT_RE = /^[1-9][0-9]{0,9}$/;
const NAME_RE = /^[0-9a-f]{64}$/;

/** `t<id>/u/<aa>/<hex64>-<256|64>.webp` of THIS center (no other center, size, type, directory or `..`). */
export const avatarRelRe = (tenantId: number): RegExp => new RegExp(`^t${tenantId}/u/[0-9a-f]{2}/[0-9a-f]{64}-(?:256|64)\\.webp$`);

/** A fresh random name (256 bits, hex) for one upload. */
export const newAvatarName = (): string => randomBytes(32).toString('hex');

/** The relative path (below FILES_DIR) of one size of an upload named `name`. */
export function avatarRel(tenantId: number, name: string, px: AvatarSize): string {
  if (!TENANT_RE.test(String(tenantId)) || !NAME_RE.test(name) || !(AVATAR_LIMITS.px as readonly number[]).includes(px)) {
    throw new Error('avatar path: bad tenant, name or size');
  }
  return `t${tenantId}/u/${name.slice(0, 2)}/${name}-${px}.webp`;
}

/** The public path the row keeps (`/files/t<id>/u/…-256.webp`). */
export const avatarPublicPath = (tenantId: number, name: string): string => `${FILES_PATH_PREFIX}${avatarRel(tenantId, name, 256)}`;

/** Both files (256 then 64) of a stored public path of THIS center, or [] when it is not one. */
export function avatarRelsOf(tenantId: number, path: string | null | undefined): string[] {
  if (!path?.startsWith(FILES_PATH_PREFIX)) return [];
  const rel = path.slice(FILES_PATH_PREFIX.length);
  if (!rel.endsWith('-256.webp') || !avatarRelRe(tenantId).test(rel)) return [];
  return [rel, rel.replace(/-256\.webp$/, '-64.webp')];
}

/** Write one file of this center (the caller checked the bytes). */
export async function writeAvatarFile(tenantId: number, rel: string, bytes: Buffer): Promise<void> {
  if (!avatarRelRe(tenantId).test(rel)) throw new Error('avatar path: not an avatar file of this center');
  await putPublicMediaFile(rel, bytes);
}

/**
 * Remove files of this center (best effort: a missing file is fine; anything else is a warning line, never an error —
 * the row is already committed; an orphan file is public-read under an unguessable name, and the center's wipe purges it).
 */
export async function removeAvatarFiles(tenantId: number, rels: readonly string[]): Promise<void> {
  const ok: string[] = [];
  for (const rel of rels) {
    if (avatarRelRe(tenantId).test(rel)) ok.push(rel);
    else console.warn(JSON.stringify({ level: 'warn', msg: 'avatar file not removed', tenantId, rel, err: 'avatar path: not an avatar file of this center' }));
  }
  if (!ok.length) return;
  try {
    await publicMedia().delete(ok);
  } catch (e) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'avatar files not removed', tenantId, rels: ok, err: e instanceof Error ? e.message : String(e) }));
  }
}
