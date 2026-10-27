/**
 * The AES-128 content keys of protected videos (L-V1; docs/PHASE9-LMS-PLAN.md §5.1 step 7, §6.3, §11.5; tenant
 * `lrn_media_keys`, 0019):
 *   - the worker generates 16 CSPRNG bytes per 60-s group and sends them with PUT WORKER_PATHS.keys BEFORE any segment;
 *     the API SEALS each with the KEK (core/crypto/secret-box.ts, ECMS_SECRET_KEY; AES-256-GCM) bound by its AAD to the
 *     center's database, the media, the attempt and the group — `ecms:lrn-key:{db}:{media}:{attempt}:{group}` — so a
 *     sealed value copied to another row, attempt or center never opens;
 *   - the key route opens them in memory only: an LRU of OPENED keys (LEARNING_PLAYBACK.openedKeyTtlSec = 5 min,
 *     ≤ openedKeyMax = 20 000), loaded a whole attempt at a time (one read per media per 5 minutes at most, §12.2);
 *   - a key is NEVER logged, never in an error, a DTO, an export or a URL (the log-scrub spec greps every log line of a
 *     playback for its base64 and hex). KEK rotation: ECMS_SECRET_KEYS_OLD opens older values (`needsReseal`).
 */
import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { LEARNING_PLAYBACK } from '@ecms/shared';
import { secretBox } from '../../core/crypto/secret-box.js';
import type { TenantConn } from '../../db/types.js';

export const KEY_BYTES = 16;

/** AAD of one sealed content key. */
export const lrnKeyAad = (dbName: string, mediaId: number, attempt: number, group: number): string => `ecms:lrn-key:${dbName}:${mediaId}:${attempt}:${group}`;

/** Seal one 16-byte key (throws SecretBoxError `key_missing` without ECMS_SECRET_KEY). */
export function sealContentKey(dbName: string, mediaId: number, attempt: number, group: number, key: Buffer): string {
  if (key.length !== KEY_BYTES) throw new Error('content key: 16 bytes');
  return secretBox().seal(key.toString('base64'), lrnKeyAad(dbName, mediaId, attempt, group));
}

/** Open one sealed key (throws on a wrong AAD / a tampered value). */
export function openContentKey(dbName: string, mediaId: number, attempt: number, group: number, sealed: string): Buffer {
  const k = Buffer.from(secretBox().open(sealed, lrnKeyAad(dbName, mediaId, attempt, group)).plain, 'base64');
  if (k.length !== KEY_BYTES) throw new Error('content key: bad length');
  return k;
}

/** Constant-time equality of two keys. */
export const sameKey = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);

/**
 * The stored keys of an attempt, opened (group → key). Used by the worker's PUT (an idempotent repeat) and the
 * key route's loader.
 */
export async function loadAttemptKeys(conn: TenantConn, dbName: string, mediaId: number, attempt: number): Promise<Map<number, Buffer>> {
  const r = await conn.execute(sql`select group_no, key_sealed from lrn_media_keys where media_id = ${mediaId} and attempt = ${attempt} order by group_no`);
  const out = new Map<number, Buffer>();
  for (const row of r.rows as { group_no: number; key_sealed: string }[]) out.set(Number(row.group_no), openContentKey(dbName, mediaId, attempt, Number(row.group_no), row.key_sealed));
  return out;
}

/** The opened-key LRU (per process; a whole attempt per entry). */
export class OpenedKeys {
  private readonly lru = new LRUCache<string, Map<number, Buffer>>({
    max: Math.max(1, Math.floor(LEARNING_PLAYBACK.openedKeyMax / 60)),
    maxSize: LEARNING_PLAYBACK.openedKeyMax,
    sizeCalculation: (m) => Math.max(1, m.size),
    ttl: LEARNING_PLAYBACK.openedKeyTtlSec * 1000,
  });

  private readonly loading = new Map<string, Promise<Map<number, Buffer>>>();

  /** The key of `group`, opened (null when the attempt has no such group). Loads the attempt once per TTL. */
  async get(conn: TenantConn, dbName: string, mediaId: number, attempt: number, group: number): Promise<Buffer | null> {
    const k = `${dbName}:${mediaId}:${attempt}`;
    let m = this.lru.get(k);
    if (!m) {
      let p = this.loading.get(k);
      if (!p) {
        p = loadAttemptKeys(conn, dbName, mediaId, attempt).finally(() => this.loading.delete(k));
        this.loading.set(k, p);
      }
      m = await p;
      if (m.size) this.lru.set(k, m);
    }
    return m.get(group) ?? null;
  }

  /** Drop an attempt (its keys were replaced or deleted). */
  forget(dbName: string, mediaId: number): void {
    for (const k of [...this.lru.keys()]) if (k.startsWith(`${dbName}:${mediaId}:`)) this.lru.delete(k);
  }

  /** Drop every attempt of a center's database (center-wipe.ts: the database was dropped). */
  forgetDb(dbName: string): void {
    for (const k of [...this.lru.keys()]) if (k.startsWith(`${dbName}:`)) this.lru.delete(k);
  }

  clear(): void {
    this.lru.clear();
  }

  get size(): number {
    return this.lru.size;
  }
}
