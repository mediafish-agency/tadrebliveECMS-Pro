/**
 * In-process cache of the center-level menu badge counts (GET /api/notifications/badges), 30 s per center and scope
 * (e.g. `overdue`, `att:all`, `att:<teacherId>`). Dropped for the whole center when a write that may change them
 * commits (notifyBadges), so the refetch a `badges` hint triggers sees fresh numbers.
 */
import { LRUCache } from 'lru-cache';

export const BADGE_CACHE_TTL_MS = 30_000;

const cache = new LRUCache<string, number>({ max: 5000, ttl: BADGE_CACHE_TTL_MS });

const key = (tenantId: number, scope: string) => `${tenantId}|${scope}`;

/** The cached count, or compute (and cache) it. */
export async function cachedBadge(tenantId: number, scope: string, compute: () => Promise<number>): Promise<number> {
  const k = key(tenantId, scope);
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const n = await compute();
  cache.set(k, n);
  return n;
}

export function invalidateBadgeCache(tenantId: number): void {
  const prefix = `${tenantId}|`;
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}
