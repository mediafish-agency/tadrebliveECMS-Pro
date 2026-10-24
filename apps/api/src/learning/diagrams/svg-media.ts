/**
 * L-D — a server-rendered SVG (a diagram version's, a molecule's) stored as an `lrn_media` image (mime image/svg+xml),
 * the way learning images are (media.service.ts uploadImage): content-addressed by the sha256 of its bytes at
 * `t<id>/lrn/<aa>/<sha>.svg` in the PUBLIC media store (FILES_DIR or the media bucket: `files/<rel>`, public-read,
 * immutable, Content-MD5), counted in learningStorageBytes under the quota lock, the same SVG twice = one row. Only this
 * module writes SVG files, and only SVG text this server produced (diagram-svg.ts / molecule-svg.ts): never bytes from a
 * request. Caddy serves `t<id>/lrn/…svg` only, with `Content-Security-Policy: default-src 'none'; sandbox` and nosniff
 * (deploy/caddy/files.caddy) — from the disk, or, once the media live on Spaces, PROXIED from the media CDN with those
 * headers forced (security review #11: never a redirect to the CDN, which serves it without them); the renderers show
 * it as `<img>` only.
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
import type { AuthorScope } from '../authoring/scope.js';
import { shareContentWith } from '../media/doc-media.js';
// Phase 10 (B2): the usage is THE accounting rule (storageUsed) and the refusal carries `upsell` / `owner`
import { learnQuotaExceeded, lockQuota, storageUsed, type LearningStorageQuota } from '../media/storage-quota.js';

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

/** An SVG ready to be stored: its file written (or another live row holding it), its quota checked beforehand. */
export interface PreparedSvg {
  sha: string;
  rel: string;
  path: string;
  bytes: Buffer;
  limit: number;
  meta: { title: string; width: number; height: number };
  /** whether this call wrote the file (else a live row held it at step 1) */
  wrote: boolean;
}

/**
 * Step 1 of storing `svg` (this server's own output), OUTSIDE any transaction: the quota checked against what is used
 * now (409 learn_quota_exceeded), the file written (content-addressed: the same SVG twice is one file; 503
 * media_storage_unavailable when the bucket refuses). Nothing is counted until insertLrnSvgRow writes its row.
 */
export async function prepareLrnSvg(quota: LearningStorageQuota, svg: string, meta: { title: string; width: number; height: number }): Promise<PreparedSvg> {
  const t = currentTenant();
  const bytes = Buffer.from(svg, 'utf8');
  const sha = sha256(bytes);
  const rel = lrnSvgRel(t.id, sha);
  const path = `/files/${rel}`;
  const { value: limit } = await quota.limit();
  const prepared = { sha, rel, path, bytes, limit, meta, wrote: false };
  if (await liveSvg(tdb(), sha)) return prepared;
  const before = await storageUsed(tdb());
  if (before.used + before.reserved + bytes.length > limit) throw await learnQuotaExceeded(tdb(), { ...before, limit });
  await putSvg(rel, bytes);
  return { ...prepared, wrote: true };
}

/**
 * Step 2, INSIDE the caller's transaction (security review #14d: the row and whatever references it — a diagram
 * version — commit or roll back together, so a failed write never leaves an SVG row counted in the quota): the quota
 * lock, the live row of this content if there is one (made the center's when another teacher held it: review #10),
 * else the quota checked again and the row inserted. Its lrn_media id.
 */
export async function insertLrnSvgRow(tx: TenantConn, p: PreparedSvg, s: AuthorScope): Promise<number> {
  await lockQuota(tx);
  const again = await liveSvg(tx, p.sha);
  if (again) {
    await shareContentWith(tx, again, s);
    return again;
  }
  const q = await storageUsed(tx);
  if (q.used + q.reserved + p.bytes.length > p.limit) throw await learnQuotaExceeded(tx, { ...q, limit: p.limit });
  // a live row written since step 1 by another request is found above; a row of this content whose file was not written
  // here (soft-deleted since) needs the file again
  if (!p.wrote) await putSvg(p.rel, p.bytes);
  const width = Math.max(1, Math.round(p.meta.width));
  const height = Math.max(1, Math.round(p.meta.height));
  const [row] = await tx.insert(lrnMedia).values({
    kind: 'image', status: 'ready', title: p.meta.title.slice(0, 200) || p.sha.slice(0, 12), mime: LRN_SVG_MIME,
    ownerTeacherId: s.limited && s.teacherId! > 0 ? s.teacherId : null, sha256: p.sha,
    variants: [{ w: width, h: height, path: p.path, bytes: p.bytes.length, sha256: p.sha }], width, height, storedBytes: p.bytes.length,
    readyAt: sql`now()` as unknown as Date, createdBy: s.userId, updatedBy: s.userId,
  }).returning({ id: lrnMedia.id });
  return row!.id;
}

/**
 * The write around step 2: `work(tx, svgId)` in one transaction with the SVG's row; a unique violation (the same SVG
 * stored at the same moment by another request) runs it once more, finding that row. When it fails for good nothing is
 * counted: the row rolled back with the rest. The content-addressed file stays (another request may be storing the
 * same SVG at this moment; the next store of it reuses the file) — it is never counted in the quota without its row.
 */
export async function withLrnSvg<T>(p: PreparedSvg, s: AuthorScope, work: (tx: TenantConn, svgId: number) => Promise<T>): Promise<T> {
  const once = () => runInTx(async (tx) => work(tx, await insertLrnSvgRow(tx, p, s)));
  try {
    return await once();
  } catch (e) {
    if (pgError(e)?.code !== '23505') throw e;
    return await once();
  }
}

/**
 * Store `svg` on its own (a molecule) and answer its lrn_media id and public path. 409 learn_quota_exceeded when the
 * center's learning storage is full; 503 media_storage_unavailable when the bucket refuses.
 */
export async function storeLrnSvg(
  quota: LearningStorageQuota, s: AuthorScope, svg: string, meta: { title: string; width: number; height: number },
): Promise<{ id: number; path: string }> {
  const p = await prepareLrnSvg(quota, svg, meta);
  return { id: await withLrnSvg(p, s, async (_tx, id) => id), path: p.path };
}
