/**
 * Host → center lookup through tenant_domains (verified only) joined with tenants.
 * LRU: 2000 hosts, 5 min TTL; unknown hosts are cached for 30 s. Concurrent lookups of one host are
 * de-duplicated by lru-cache's fetchMethod. Single process → platform mutations call invalidate*() directly.
 */
import { Injectable } from '@nestjs/common';
import { and, eq, getTableColumns, isNotNull } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { platformDb } from '../../db/platform-db.js';
import { tenantDomains, tenants } from '../../db/platform.schema.js';
import type { TenantRecord } from '../../db/types.js';

type Entry = { tenant: TenantRecord } | { missing: true };

const HIT_TTL_MS = 5 * 60_000;
const MISS_TTL_MS = 30_000;

@Injectable()
export class TenantResolver {
  private readonly cache = new LRUCache<string, Entry>({
    max: 2000,
    ttl: HIT_TTL_MS,
    fetchMethod: async (host, _stale, { options }) => {
      const tenant = await this.lookup(host);
      if (tenant) return { tenant };
      options.ttl = MISS_TTL_MS;
      return { missing: true };
    },
  });

  /** The center serving `host`, or null (unknown or unverified domain). */
  async resolve(host: string): Promise<TenantRecord | null> {
    const e = await this.cache.fetch(host);
    return e && 'tenant' in e ? e.tenant : null;
  }

  invalidateHost(host: string): void {
    this.cache.delete(host.toLowerCase());
  }

  invalidateTenant(tenantId: number): void {
    for (const [host, e] of this.cache.entries()) if ('tenant' in e && e.tenant.id === tenantId) this.cache.delete(host);
  }

  clear(): void {
    this.cache.clear();
  }

  private async lookup(host: string): Promise<TenantRecord | null> {
    const rows = await platformDb()
      .select(getTableColumns(tenants))
      .from(tenantDomains)
      .innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId))
      .where(and(eq(tenantDomains.domain, host), isNotNull(tenantDomains.verifiedAt)))
      .limit(1);
    return rows[0] ?? null;
  }
}
