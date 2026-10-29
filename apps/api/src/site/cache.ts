/**
 * ecms-site's caches (docs/SAAS-DESIGN.md §1.4 items 5–6, §8.2; total under 160 MB):
 *  - the HTML LRU (SITE_CACHE_MB, default 64 MB, 10-minute safety TTL), keyed `host|lang|path|allowlisted-query|epoch`.
 *    Tracking keys (utm_*, fbclid, gclid) and query keys the route does not read never reach the key, so random query
 *    strings cannot grow the cache; responses that depend on the query (`/help?q=`, `?sent=1`, `/signin?center=`) are
 *    never stored at all;
 *  - SEO-A: the entries of one center are its own — a center's keys start with centerKeyPrefix(tenantId) (production;
 *    center-handler.ts builds them so) — so a center's purge evicts only them, and a platform purge only the platform's
 *    (every key that is not a center's: `c|…`);
 *  - the payload LRU of the center sites (Phase 3): byte-bounded at 48 MB, each payload counted by its COMPACT JSON —
 *    the scale the API caps it on (CENTER_SITE_LIMITS.payloadMaxBytes, 512 KB), never jsonb's longer text — and one over
 *    that cap is not kept.
 */
import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { CENTER_SITE_LIMITS } from '@ecms/shared';

export const HTML_TTL_MS = 10 * 60_000;
export const PAYLOAD_CACHE_BYTES = 48 * 1024 * 1024;
export const PAYLOAD_MAX_BYTES = CENTER_SITE_LIMITS.payloadMaxBytes;

/** A stored response: everything ecms-site writes back, plus the weak ETag of the body. */
export interface CachedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  etag: string;
}

/** The weak ETag of a body (`W/"<27 base64url chars>"`). */
export const weakEtag = (body: Buffer): string => `W/"${createHash('sha1').update(body).digest('base64url')}"`;

/** Does `If-None-Match` name this ETag (weak comparison, lists and `*` included)? */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === '*') return true;
  const bare = (t: string) => t.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some((t) => bare(t) === bare(etag));
}

/**
 * The cache key of a request: host, language, path, the route's allowlisted query (sorted, normalized) and the epoch.
 * `allowed` lists the query keys the route reads; every other key (tracking or unknown) is left out.
 */
export function htmlCacheKey(host: string, lang: string, path: string, query: Readonly<Record<string, string>>, allowed: readonly string[], epoch: number): string {
  const q = allowed.filter((k) => Object.hasOwn(query, k)).sort().map((k) => `${k}=${encodeURIComponent(query[k]!)}`).join('&');
  return `${host}|${lang}|${path}|${q}|${epoch}`;
}

/** Every center's HTML-cache keys start with `c|` (center-handler.ts); the platform's never do. */
export const CENTER_KEY_MARK = 'c|';

/**
 * SEO-A: the prefix of one center's HTML-cache keys in production (`c|t<id>|<origin>|v<version>:<refreshed>|…`, built
 * by center-handler.ts). Development keys name the Host header instead (`c|<host>|…`): there a center's purge evicts
 * every center's entries (server.ts), which is what it did before.
 */
export const centerKeyPrefix = (tenantId: number): string => `${CENTER_KEY_MARK}t${tenantId}|`;

/** Whether a key is the platform's (not a center's). */
export const isPlatformKey = (key: string): boolean => !key.startsWith(CENTER_KEY_MARK);

export class HtmlCache {
  private readonly lru: LRUCache<string, CachedResponse>;
  hits = 0;
  misses = 0;

  constructor(maxBytes: number, ttlMs = HTML_TTL_MS) {
    this.lru = new LRUCache<string, CachedResponse>({
      maxSize: maxBytes,
      sizeCalculation: (v, k) => v.body.byteLength + Buffer.byteLength(k) + 512,
      ttl: ttlMs,
    });
  }

  get(key: string): CachedResponse | undefined {
    const v = this.lru.get(key);
    if (v) this.hits++;
    else this.misses++;
    return v;
  }

  set(key: string, value: CachedResponse): void {
    this.lru.set(key, value);
  }

  clear(): void {
    this.lru.clear();
  }

  /** Evict every entry whose key matches (SEO-A: one center's, or the platform's); the count evicted. */
  deleteWhere(match: (key: string) => boolean): number {
    let n = 0;
    for (const key of [...this.lru.keys()]) if (match(key)) { this.lru.delete(key); n++; }
    return n;
  }

  get size(): number {
    return this.lru.size;
  }

  get bytes(): number {
    return this.lru.calculatedSize;
  }
}

/** Phase 3: the center sites' publication payloads, bounded by bytes (a payload over 512 KB is never stored). */
export class PayloadCache<T> {
  private readonly lru: LRUCache<number, { value: T; bytes: number }>;

  constructor(maxBytes = PAYLOAD_CACHE_BYTES) {
    this.lru = new LRUCache<number, { value: T; bytes: number }>({ maxSize: maxBytes, sizeCalculation: (v) => v.bytes });
  }

  /** Store `value` (its size: `raw`'s UTF-8 length, or the byte count given); false when it is over the per-payload cap. */
  set(tenantId: number, value: T, raw: string | number): boolean {
    const bytes = typeof raw === 'number' ? raw : Buffer.byteLength(raw);
    if (bytes > PAYLOAD_MAX_BYTES) return false;
    this.lru.set(tenantId, { value, bytes });
    return true;
  }

  get(tenantId: number): T | undefined {
    return this.lru.get(tenantId)?.value;
  }

  delete(tenantId: number): void {
    this.lru.delete(tenantId);
  }

  get bytes(): number {
    return this.lru.calculatedSize;
  }

  get size(): number {
    return this.lru.size;
  }
}
