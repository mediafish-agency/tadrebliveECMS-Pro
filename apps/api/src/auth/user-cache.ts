/**
 * In-process cache of authenticated principals (perms, tokenVersion, teacherId) for 60 s, so an
 * authenticated request does not hit the DB before its own query.
 * Contract used by A3 (users/roles changes): call invalidateUserCache after changing a user's roles,
 * a role's permissions (userId omitted = whole tenant), deactivation or password change.
 */
import { LRUCache } from 'lru-cache';
import type { AuthUser } from '../core/tenancy/tenant-context.js';

const USER_TTL_MS = 60_000;
const cache = new LRUCache<string, AuthUser>({ max: 5000, ttl: USER_TTL_MS });

export type CacheScope = number | 'platform';

export const userCacheKey = (scope: CacheScope, userId: number): string => `${scope}:${userId}`;

export function getCachedUser(scope: CacheScope, userId: number): AuthUser | undefined {
  return cache.get(userCacheKey(scope, userId));
}

export function setCachedUser(scope: CacheScope, user: AuthUser): void {
  cache.set(userCacheKey(scope, user.id), user);
}

function invalidateScope(scope: CacheScope, userId?: number): void {
  if (userId !== undefined) {
    cache.delete(userCacheKey(scope, userId));
    return;
  }
  const prefix = `${scope}:`;
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
}

export function invalidateUserCache(tenantId: number, userId?: number): void {
  invalidateScope(tenantId, userId);
}

export function invalidatePlatformAdminCache(adminId?: number): void {
  invalidateScope('platform', adminId);
}
