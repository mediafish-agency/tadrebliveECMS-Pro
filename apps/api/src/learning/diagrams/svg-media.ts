/**
 * L-D — a server-rendered SVG (a diagram version's, a molecule's) stored as an `lrn_media` image (mime image/svg+xml),
 * the way learning images are (media.service.ts uploadImage): content-addressed by the sha256 of its bytes at
 * `t<id>/lrn/<aa>/<sha>.svg` in the PUBLIC media store (FILES_DIR or the media bucket: `files/<rel>`, public-read,
 * immutable, Content-MD5), counted in learningStorageBytes under the quota lock, the same SVG twice = one row. Only this
 * module writes SVG files, and only SVG text this server produced (diagram-svg.ts / molecule-svg.ts): never bytes from a
 * request. Caddy serves `t<id>/lrn/…svg` only, with `Content-Security-Policy: default-src 'none'; sandbox` and nosniff
 * (deploy/caddy/files.caddy); the renderers show it as `<img>` only.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { MEDIA_STORAGE_ERRORS } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { PUBLIC_CACHE_CONTROL, publicMedia } from '../../core/storage/object-store.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnMedia } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { learnError } from '../learning-http.js';
import type { AuthorScope } from '../authoring/scope.js';
import { shareContentWith } from '../media/doc-media.js';
import { lockQuota, storageUsed, type LearningStorageQuota } from '../media/storage-quota.js';

export const LRN_SVG_MIME = 'image/svg+xml';

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** The relative path of an SVG in the public store. */
export const lrnSvgRel = (tenantId: number, sha: string): string => `t${tenantId}/lrn/${sha.slice(0, 2)}/${sha}.svg`;

async function putSvg(rel: string, bytes: Buffer): Promise<void> {
  const store = publicMedia();
  if (store.kind === 'local') return store.put(rel, bytes, { contentType: LRN_SVG_MIME });
  try {
    await store.put(rel, bytes, { contentType: LRN_SVG_MIME, cacheControl: PUBLIC_CACHE_CONTROL, contentMd5: createHash('md5').update(bytes).digest('base64') });
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'media upload failed', store: 'spaces', rel, err: e instanceof Error ? e.message : String(e) }));
    throw tableError(MEDIA_STORAGE_ERRORS, 'media_storage_unavailable');
  }
}

/** The live SVG row of this content, if any. */
async function liveSvg(conn: TenantConn, sha: string): Promise<number | null> {
  const r = await conn.execute(sql`
    select id from lrn_media where kind = 'image' and sha256 = ${sha} and deleted_at is null and mime = ${LRN_SVG_MIME} limit 1`);
  const row = r.rows[0] as { id: number } | undefined;
  return row ? Number(row.id) : null;
}

/**
 * Store `svg` (this server's own output) and answer its lrn_media id and public path. 409 learn_quota_exceeded when the
 * center's learning storage is full; 503 media_storage_unavailable when the bucket refuses.
 */
export async function storeLrnSvg(
  quota: LearningStorageQuota, s: AuthorScope, svg: string, meta: { title: string; width: number; height: number },
): Promise<{ id: number; path: string }> {
  const t = currentTenant();
  const bytes = Buffer.from(svg, 'utf8');
  const sha = sha256(bytes);
  const rel = lrnSvgRel(t.id, sha);
  const path = `/files/${rel}`;
  const existing = await liveSvg(tdb(), sha);
  if (existing) {
    // another teacher's same drawing (a molecule both drew): the row becomes the center's, so both may use it (review #10)
    await shareContentWith(tdb(), existing, s);
    return { id: existing, path };
  }
  const { value: limit } = await quota.limit();
  const before = await storageUsed(tdb());
  if (before.used + before.reserved + bytes.length > limit) throw learnError('learn_quota_exceeded', { used: before.used, reserved: before.reserved, limit });
  await putSvg(rel, bytes);
  const width = Math.max(1, Math.round(meta.width));
  const height = Math.max(1, Math.round(meta.height));
  const save = () => runInTx(async (tx) => {
    await lockQuota(tx);
    const again = await liveSvg(tx, sha);
    if (again) {
      await shareContentWith(tx, again, s);
      return again;
    }
    const q = await storageUsed(tx);
    if (q.used + q.reserved + bytes.length > limit) throw learnError('learn_quota_exceeded', { used: q.used, reserved: q.reserved, limit });
    const [row] = await tx.insert(lrnMedia).values({
      kind: 'image', status: 'ready', title: meta.title.slice(0, 200) || sha.slice(0, 12), mime: LRN_SVG_MIME,
      ownerTeacherId: s.limited && s.teacherId! > 0 ? s.teacherId : null, sha256: sha,
      variants: [{ w: width, h: height, path, bytes: bytes.length, sha256: sha }], width, height, storedBytes: bytes.length,
      readyAt: sql`now()` as unknown as Date, createdBy: s.userId, updatedBy: s.userId,
    }).returning({ id: lrnMedia.id });
    return row!.id;
  });
  try {
    return { id: await save(), path };
  } catch (e) {
    if (pgError(e)?.code === '23505') return { id: await save(), path }; // the same SVG stored at the same moment
    throw e;
  }
}
