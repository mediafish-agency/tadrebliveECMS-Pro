/**
 * A wiped center's files (center-wipe.ts; the `storage` step, and the hourly re-check after `recheck_at` for late
 * uploads — a presigned URL outlives the drop). Each store deletes the center's prefix, then LISTS IT AGAIN and requires
 * it empty (a store's delete is best effort): anything left fails the step (the job stays resumable). The step finishes
 * before a reset center reopens: media keys are content-addressed, so a late purge would delete files the new center
 * uploads again.
 *   public media     `t<id>/`          (core/storage publicMedia(): FILES_DIR or the media bucket's `files/`) — the site's
 *                                       and the learning images, the logo, the diagrams;
 *   private media    `t<id>/`          (privateMedia(): the WhatsApp inbox's files);
 *   learning files   `doc/t<id>/`, `src/t<id>/`, `up/doc/t<id>/`, `up/src/t<id>/` (learnStore(): the bucket or the disk);
 *   videos           `lrn/v/<32 hex>/` (videoStore(), when protected video is configured) — read from lrn_media before the
 *                                       drop (their keys carry no center id);
 *   imports          IMPORT_DIR/<slug>/ (the import jobs' staging).
 * Every prefix ends with `/` (`t5/` never matches `t50/`) and is built here from the center's numeric id; the platform's
 * own `p/` is never named. Nothing else of any store is listed or deleted.
 */
import { rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { SLUG_RE } from '@ecms/shared';
import { env } from '../../config/env.js';
import { learnStore } from '../../core/storage/learn-store.js';
import { privateMedia, publicMedia, walkFiles, type ObjectStore } from '../../core/storage/object-store.js';
import type { TenantRecord } from '../../db/types.js';
import { videoStore } from '../../learning/video/video-store.js';

const VIDEO_PREFIX = /^lrn\/v\/[0-9a-f]{32}\/$/;

export interface PurgeTarget {
  store: 'public' | 'private' | 'learning' | 'video' | 'imports';
  prefix: string;
  deleted: number;
}

export interface StoragePurgeResult {
  files: number;
  targets: PurgeTarget[];
}

export class StoragePurgeError extends Error {
  constructor(readonly store: PurgeTarget['store'], readonly prefix: string, readonly left: number) {
    super(`storage purge: ${left} object(s) left below ${store}:${prefix}`);
    this.name = 'StoragePurgeError';
  }
}

/** The center's media prefix (`t<id>/`). */
export function centerMediaPrefix(tenantId: number): string {
  if (!Number.isSafeInteger(tenantId) || tenantId < 1) throw new Error('storage purge: bad center id');
  return `t${tenantId}/`;
}

/** The center's learning folders. */
export const centerLearnPrefixes = (tenantId: number): string[] => {
  const t = centerMediaPrefix(tenantId);
  return [`doc/${t}`, `src/${t}`, `up/doc/${t}`, `up/src/${t}`];
};

async function firstLeft(list: AsyncIterable<{ key: string }>): Promise<number> {
  let n = 0;
  for await (const _o of list) if (++n >= 1000) break;
  return n;
}

async function purgeStore(store: Pick<ObjectStore, 'list' | 'deletePrefix'>, kind: PurgeTarget['store'], prefix: string): Promise<PurgeTarget> {
  const deleted = await store.deletePrefix(prefix);
  const left = await firstLeft(store.list(prefix));
  if (left) throw new StoragePurgeError(kind, prefix, left);
  return { store: kind, prefix, deleted };
}

/** IMPORT_DIR/<slug>/ removed; its files counted. */
async function purgeImports(slug: string): Promise<PurgeTarget> {
  if (!SLUG_RE.test(slug)) throw new Error('storage purge: bad slug');
  const root = resolve(env().IMPORT_DIR);
  const dir = resolve(join(root, slug));
  if (!dir.startsWith(root + sep)) throw new Error('storage purge: outside IMPORT_DIR');
  let deleted = 0;
  for await (const _f of walkFiles(dir)) deleted++;
  await rm(dir, { recursive: true, force: true });
  const left = await stat(dir).then(() => 1, () => 0);
  if (left) throw new StoragePurgeError('imports', `${slug}/`, left);
  return { store: 'imports', prefix: `${slug}/`, deleted };
}

/** Delete every file of the center (see the file comment); throws StoragePurgeError when a listing is not empty after. */
export async function purgeStorage(t: Pick<TenantRecord, 'id' | 'slug'>, videoPrefixes: readonly string[] = []): Promise<StoragePurgeResult> {
  const media = centerMediaPrefix(t.id);
  const targets: PurgeTarget[] = [];
  targets.push(await purgeStore(publicMedia(), 'public', media));
  targets.push(await purgeStore(privateMedia(), 'private', media));
  const learn = learnStore();
  for (const p of centerLearnPrefixes(t.id)) targets.push(await purgeStore(learn, 'learning', p));
  const videos = videoStore();
  for (const p of videoPrefixes) {
    if (!VIDEO_PREFIX.test(p)) throw new Error('storage purge: not a video prefix');
    if (!videos) {
      // protected video is no longer configured on this server: nothing can be listed (the bucket's lifecycle and the
      // operator's runbook cover it — docs/OPS.md §18)
      console.warn(JSON.stringify({ level: 'warn', msg: 'video prefixes not purged: no video store', tenantId: t.id, prefixes: videoPrefixes.length }));
      break;
    }
    targets.push(await purgeStore({ list: (x) => videos.list(x), deletePrefix: (x) => videos.deletePrefix(x) }, 'video', p));
  }
  targets.push(await purgeImports(t.slug));
  return { files: targets.reduce((n, x) => n + x.deleted, 0), targets };
}
