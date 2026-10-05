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

/** Called after a center user's cached principal was dropped (userId undefined = every user of the center). */
export type UserInvalidatedListener = (tenantId: number, userId: number | undefined) => void;

const listeners = new Set<UserInvalidatedListener>();

/**
 * Listen to invalidateUserCache (e.g. the notification hub re-checks the live streams of that user: a deactivated
 * account, a password reset or sessions revoked end them). Returns the unsubscribe function.
 */
export function onUserInvalidated(listener: UserInvalidatedListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function invalidateUserCache(tenantId: number, userId?: number): void {
  invalidateScope(tenantId, userId);
  for (const l of listeners) {
    try {
      l(tenantId, userId);
    } catch {
      // a listener never breaks the write that invalidated the cache
    }
  }
}

export function invalidatePlatformAdminCache(adminId?: number): void {
  invalidateScope('platform', adminId);
}
