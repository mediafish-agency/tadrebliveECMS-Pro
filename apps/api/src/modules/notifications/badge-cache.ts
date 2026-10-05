/**
 * In-process cache of the center-level menu badge counts (GET /api/notifications/badges), 30 s per center and scope
 * (e.g. `overdue`, `att:all`, `att:<teacherId>`). Dropped for the whole center when a write that may change them
 * commits (notifyBadges), so the refetch a `badges` hint triggers sees fresh numbers.
 */
import { LRUCache } from 'lru-cache';

export const BADGE_CACHE_TTL_MS = 30_000;

const cache = new LRUCache<string, number>({ max: 5000, ttl: BADGE_CACHE_TTL_MS });

const key = (tenantId: number, scope: string) => `${tenantId}|${scope}`;

/** Computations in progress (single flight: a herd of refetches after one hint runs ONE query per key). */
const inflight = new Map<string, { promise: Promise<number>; generation: number }>();
/** Bumped by invalidation: a computation started before it is not cached (it may have read old data). */
const generations = new Map<number, number>();

/** The cached count, or compute (and cache) it — at most one computation per center and scope at a time. */
export function cachedBadge(tenantId: number, scope: string, compute: () => Promise<number>): Promise<number> {
  const k = key(tenantId, scope);
  const hit = cache.get(k);
  if (hit !== undefined) return Promise.resolve(hit);
  const generation = generations.get(tenantId) ?? 0;
  const running = inflight.get(k);
  if (running && running.generation === generation) return running.promise;
  const promise = compute().then(
    (n) => {
      if ((generations.get(tenantId) ?? 0) === generation) cache.set(k, n);
      return n;
    },
  ).finally(() => {
    if (inflight.get(k)?.promise === promise) inflight.delete(k);
  });
  inflight.set(k, { promise, generation });
  return promise;
}

export function invalidateBadgeCache(tenantId: number): void {
  generations.set(tenantId, (generations.get(tenantId) ?? 0) + 1);
  const prefix = `${tenantId}|`;
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}
