/**
 * OWNER: M1. The webhook's route lookup: hook key → the platform's wa_routes row + its center (tenants), cached briefly
 * in this process (LRU, 60 s; unknown keys 30 s) and dropped at once when the center's connection changes (save,
 * rotate-hook, disconnect: waConfigChanged). Only ACTIVE routes of active / suspended centers are returned.
 */
import { eq } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { WA_HOOK_KEY_RE } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import { tenants, waRoutes } from '../../db/platform.schema.js';
import type { TenantRecord } from '../../db/types.js';
import type { WaRouteRow } from './wa-creds.js';
import { onWaConfigChanged } from './wa-listeners.js';

export interface WaHookRoute {
  route: WaRouteRow;
  tenant: TenantRecord;
}

const cache = new LRUCache<string, { v: WaHookRoute | null }>({ max: 2000, ttl: 60_000 });
const NEGATIVE_TTL_MS = 30_000;

/** The route of a hook key, or null (unknown, disabled, or its center is gone). */
export async function waRouteByKey(key: string): Promise<WaHookRoute | null> {
  if (!WA_HOOK_KEY_RE.test(key)) return null;
  const hit = cache.get(key);
  if (hit) return hit.v;
  const [row] = await platformDb().select({ route: waRoutes, tenant: tenants }).from(waRoutes)
    .innerJoin(tenants, eq(tenants.id, waRoutes.tenantId)).where(eq(waRoutes.hookKey, key)).limit(1);
  const ok = row && row.route.status === 'active' && (row.tenant.status === 'active' || row.tenant.status === 'suspended');
  const v = ok ? { route: row.route, tenant: row.tenant } : null;
  cache.set(key, { v }, v ? undefined : { ttl: NEGATIVE_TTL_MS });
  return v;
}

/** Drop a center's cached route(s) (or everything). */
export function invalidateWaRoutes(tenantId?: number): void {
  if (tenantId === undefined) {
    cache.clear();
    return;
  }
  for (const [k, e] of cache.entries()) if (!e.v || e.v.tenant.id === tenantId) cache.delete(k);
}

onWaConfigChanged((tenantId) => invalidateWaRoutes(tenantId));
