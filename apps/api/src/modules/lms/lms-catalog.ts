/**
 * The current instance's LMS catalog (get_catalog, pages of 200, at most 25), compacted for the mapping grid and the
 * course picker. Cached per (tenant, environment, instance) for LMS_TIMING.catalogTtlSec in a 10-entry LRU; `refresh`
 * bypasses the cache, at most once per REFRESH_MIN_MS per key (a refresh storm serves the fresh copy).
 */
import { LRUCache } from 'lru-cache';
import { LMS_TIMING, type LmsCatalogCourse, type LmsCatalogResponse } from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { LmsTransportError } from './lms-client.js';
import { lmsError, lmsErrorCodeOf } from './lms-errors.js';
import { lmsClient, recordEvents, type ClientContext } from './lms-runtime.js';
import { credentialsOf, loadSettings, scopeOf } from './lms-settings.js';

const REFRESH_MIN_MS = 15_000;
const cache = new LRUCache<string, LmsCatalogResponse>({ max: 10, ttl: LMS_TIMING.catalogTtlSec * 1000 });

const keyOf = (tenantId: number, environment: string, instanceId: number) => `${tenantId}:${environment}:${instanceId}`;

/** Forget a center's cached catalogs (settings changed). */
export function invalidateCatalog(tenantId: number): void {
  for (const k of [...cache.keys()]) if (k.startsWith(`${tenantId}:`)) cache.delete(k);
}

/** GET API.lms.catalog. 409 lms_not_configured without keys / instance; LMS refusals → 422 / 502. */
export async function getCatalog(tenant: TenantRecord, conn: TenantConn, o: { refresh?: boolean } = {}): Promise<LmsCatalogResponse> {
  const row = await loadSettings(conn);
  const scope = scopeOf(row);
  const key = keyOf(tenant.id, scope.environment, scope.instanceId);
  const hit = cache.get(key);
  if (hit && (!o.refresh || Date.now() - Date.parse(hit.fetchedAt) < REFRESH_MIN_MS)) return hit;

  const creds = credentialsOf(row, tenant);
  const calls: ClientContext['calls'] = [];
  try {
    const r = await lmsClient(creds, { tenant, calls }).getCatalogAll(scope.instanceId);
    if (r.outcome.kind !== 'ok' || !r.data) throw lmsError(lmsErrorCodeOf(r.outcome));
    const categories = new Map(r.data.categories.map((c) => [c.id, c.complete_name ?? c.name ?? null]));
    const courses: LmsCatalogCourse[] = r.data.courses.map((c) => ({
      id: c.id, name: c.name, shortName: c.short_name, displayName: c.display_name, categoryId: c.category_id,
      categoryName: c.category_id != null ? (categories.get(c.category_id) ?? null) : null,
      groups: c.groups.map((g) => ({ id: g.id, name: g.name })), startDate: c.start_date, endDate: c.end_date,
    }));
    const out: LmsCatalogResponse = {
      environment: scope.environment, instanceId: scope.instanceId, courses, truncated: r.data.truncated, fetchedAt: new Date().toISOString(),
    };
    cache.set(key, out);
    return out;
  } catch (e) {
    if (e instanceof LmsTransportError) throw lmsError('lms_unreachable');
    throw e;
  } finally {
    await recordEvents(conn, calls).catch(() => undefined);
  }
}

/** The catalog's courses by id; refetched once when one of `needed` is missing from the cached copy. */
export async function catalogCourses(tenant: TenantRecord, conn: TenantConn, needed: readonly number[]): Promise<Map<number, LmsCatalogCourse>> {
  let cat = await getCatalog(tenant, conn);
  if (needed.some((id) => !cat.courses.some((c) => c.id === id))) cat = await getCatalog(tenant, conn, { refresh: true });
  return new Map(cat.courses.map((c) => [c.id, c]));
}
