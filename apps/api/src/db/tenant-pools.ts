/**
 * One pg.Pool per center database, kept in an LRU (env TENANT_POOLS_MAX, default 30).
 * Each pool: max TENANT_POOL_MAX connections, 120 s idle timeout (stays warm through user think time),
 * keepAlive, its own 'error' listener (a broken tenant DB must never crash the process).
 * Evicted pools are ended 30 s later so in-flight requests can finish.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { LRUCache } from 'lru-cache';
import { env } from '../config/env.js';
import { baseConn, pg } from './pg.js';
import * as tenantSchema from './tenant.schema.js';
import type { TenantDb } from './types.js';

export interface TenantPoolEntry {
  pool: pg.Pool;
  db: TenantDb;
}

const EVICT_GRACE_MS = 30_000;
const POOL_IDLE_TTL_MS = 30 * 60_000;

export class TenantPools {
  private closing = false;
  private readonly draining = new Set<pg.Pool>();
  private readonly lru: LRUCache<string, TenantPoolEntry>;

  constructor(private readonly maxPools = env().TENANT_POOLS_MAX, private readonly poolMax = env().TENANT_POOL_MAX) {
    this.lru = new LRUCache<string, TenantPoolEntry>({
      max: this.maxPools,
      ttl: POOL_IDLE_TTL_MS,
      updateAgeOnGet: true,
      ttlAutopurge: true,
      dispose: (entry) => this.retire(entry.pool),
    });
  }

  get(dbName: string): TenantPoolEntry {
    if (this.closing) throw new Error('tenant pools are closing');
    let entry = this.lru.get(dbName);
    if (!entry) {
      const pool = new pg.Pool({
        ...baseConn(),
        database: dbName,
        max: this.poolMax,
        idleTimeoutMillis: 120_000,
        connectionTimeoutMillis: 8_000,
        keepAlive: true,
        application_name: 'ecms-api',
        query_timeout: 25_000,
      });
      pool.on('error', (err) => console.warn(JSON.stringify({ level: 'warn', msg: 'tenant pool error', dbName, err: err.message })));
      entry = { pool, db: drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) };
      this.lru.set(dbName, entry);
    }
    return entry;
  }

  /** Drop the pool for `dbName` now (before DROP DATABASE) and wait for it to close. */
  async evictNow(dbName: string): Promise<void> {
    const entry = this.lru.peek(dbName);
    if (!entry) return;
    this.draining.add(entry.pool); // keep dispose() from scheduling a delayed end
    this.lru.delete(dbName);
    this.draining.delete(entry.pool);
    await entry.pool.end().catch(() => undefined);
  }

  get size(): number {
    return this.lru.size;
  }

  /** End every pool immediately (graceful shutdown / CLI exit). */
  async closeAll(): Promise<void> {
    this.closing = true;
    const pools = [...this.lru.values()].map((e) => e.pool);
    for (const p of pools) this.draining.add(p);
    this.lru.clear();
    await Promise.all([...this.draining].map((p) => p.end().catch(() => undefined)));
    this.draining.clear();
    this.closing = false;
  }

  private retire(pool: pg.Pool): void {
    if (this.draining.has(pool)) return;
    this.draining.add(pool);
    setTimeout(() => {
      this.draining.delete(pool);
      void pool.end().catch(() => undefined);
    }, EVICT_GRACE_MS).unref();
  }
}

let shared: TenantPools | null = null;
/** Process-wide pool manager (API and CLIs). */
export function tenantPools(): TenantPools {
  shared ??= new TenantPools();
  return shared;
}
