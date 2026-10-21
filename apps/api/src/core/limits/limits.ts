/**
 * Center limits (L-A1; docs/PHASE9-LMS-PLAN.md §2.4, D11, F10; @ecms/shared limits.ts). The effective value of a key:
 *
 *   tenants.limits[key] ?? activePlan(tenant).limits[key] ?? LIMIT_DEFAULTS[key]      (resolveLimitValue)
 *
 * — whitelisted keys with positive integer values only (anything else in the stored jsonb is ignored). The active plan
 * is `subscriptions.plan_id` (one subscription per center); a center without a subscription has no plan values.
 *
 * Reads: ONE platform query (tenants ⟕ subscriptions ⟕ plans) per center, cached for LIMITS_CACHE_TTL_MS (a plan edited
 * in the console reaches its centers within that time; a center's own write calls bump(), which drops the entry and the
 * TenantResolver's record at once). The tenant part prefers a TenantRecord already in hand (the request's cached record:
 * the same `tenants.limits` the request saw, and the site-media path's behaviour before Phase 9), else the row read here.
 * A read failure throws (no silent default: a default may be higher than the center's plan).
 *
 * Module-level functions so that code outside Nest's injection (the site-media service's quota, jobs) uses the same cache
 * as LIMITS_RESOLVER (limits.service.ts).
 */
import { resolveAllLimits, resolveLimitValue, type LimitKey, type LimitSource } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import { maybeCtx } from '../tenancy/tenant-context.js';

/** How long a center's stored values are reused before the platform is read again. */
export const LIMITS_CACHE_TTL_MS = 60_000;

export interface StoredLimits {
  /** `tenants.limits` (null: no such center) */
  tenant: unknown;
  /** the active plan's `plans.limits` (null: no subscription) */
  plan: unknown;
}

export type EffectiveLimit = { value: number; source: LimitSource };

const cache = new LRUCache<number, StoredLimits>({ max: 2000, ttl: LIMITS_CACHE_TTL_MS });

/** The stored values of a center (cached). */
export async function storedLimits(tenantId: number, conn: PlatformConn = platformDb()): Promise<StoredLimits> {
  const hit = cache.get(tenantId);
  if (hit) return hit;
  const r = await conn.execute(sql`
    select t.limits as tenant, p.limits as plan
    from tenants t left join subscriptions s on s.tenant_id = t.id left join plans p on p.id = s.plan_id
    where t.id = ${tenantId}
    limit 1`);
  const row = r.rows[0] as { tenant: unknown; plan: unknown } | undefined;
  const out: StoredLimits = { tenant: row?.tenant ?? null, plan: row?.plan ?? null };
  cache.set(tenantId, out);
  return out;
}

/** The tenant part to use: the record in hand, else the request's own record for this center, else the stored row. */
function tenantPart(tenantId: number, stored: StoredLimits, record?: Pick<TenantRecord, 'id' | 'limits'> | null): unknown {
  if (record && record.id === tenantId) return record.limits;
  const t = maybeCtx()?.tenant;
  if (t && t.id === tenantId) return t.limits;
  return stored.tenant;
}

/** The effective value of one key for a center (and where it comes from). */
export async function resolveTenantLimit(tenantId: number, key: LimitKey, record?: Pick<TenantRecord, 'id' | 'limits'> | null): Promise<EffectiveLimit> {
  const stored = await storedLimits(tenantId);
  return resolveLimitValue(key, tenantPart(tenantId, stored, record), stored.plan);
}

/** Every key's effective value for a center. */
export async function resolveTenantLimits(tenantId: number, record?: Pick<TenantRecord, 'id' | 'limits'> | null): Promise<Record<LimitKey, EffectiveLimit>> {
  const stored = await storedLimits(tenantId);
  return resolveAllLimits(tenantPart(tenantId, stored, record), stored.plan);
}

/** Drop a center's cached values (after a console write of its limits or of its plan). */
export function bumpTenantLimits(tenantId: number): void {
  cache.delete(tenantId);
}

/** Drop every center's cached values (a plan's limits changed: every center on it). */
export function bumpAllTenantLimits(): void {
  cache.clear();
}
