/**
 * One pg.Pool per center database, kept in an LRU (env TENANT_POOLS_MAX, default 30).
 * Each pool: max TENANT_POOL_MAX connections, 120 s idle timeout (stays warm through user think time),
 * keepAlive, and 'error' listeners on the pool AND on every connection it opens: a broken tenant DB, or a
 * connection dropped in the middle of a transaction, must never crash the process (the query in flight
 * rejects instead).
 *
 * Eviction never cuts off work in progress. An evicted pool is *retired*: requests that still hold its handle
 * keep using it, its connections close after a short idle timeout, and it is ended only once nothing has used
 * it for a while (no lease, no checked-out or queued connection, quiet for `quietMs`). Asking for the same
 * database again revives the retired pool instead of opening a second one. Long-running work can
 * `retain(db)` the pool so it is never ended under it; request handling can use `lease(dbName)`.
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

/** A counted hold on a tenant pool: the pool is not ended while any lease is open. */
export interface TenantPoolLease extends TenantPoolEntry {
  /** Idempotent. */
  release(): void;
}

export interface TenantPoolTimings {
  /** A retired pool is ended after this long without any use (and with no lease / checked-out client). */
  quietMs: number;
  /** Bound for leaked leases: after this long retired, only checked-out / queued clients keep a pool alive. */
  maxRetiredMs: number;
  /** Idle timeout of the connections of a retired pool. */
  retiredIdleMs: number;
  /** How often retired pools are checked. */
  sweepMs: number;
}

const POOL_IDLE_TTL_MS = 30 * 60_000;
const CONN_IDLE_MS = 120_000;
const DEFAULT_TIMINGS: TenantPoolTimings = { quietMs: 10 * 60_000, maxRetiredMs: 2 * 60 * 60_000, retiredIdleMs: 5_000, sweepMs: 15_000 };

interface PoolState {
  dbName: string;
  entry: TenantPoolEntry;
  leases: number;
  lastUsed: number;
  retiredAt: number | null;
}

type PoolWithOptions = pg.Pool & { options: { idleTimeoutMillis?: number } };

const warn = (msg: string, extra: Record<string, unknown>) => console.warn(JSON.stringify({ level: 'warn', msg, ...extra }));

/**
 * pg-pool listens for 'error' only on IDLE clients. A client checked out for a transaction has no listener, so a
 * dropped connection (PG restart, pg_terminate_backend, idle_in_transaction_session_timeout, network) emits an
 * unhandled 'error' and kills the process. Give every client a listener for its whole life (the query in flight
 * still rejects with "Connection terminated unexpectedly", and pg-pool discards the client on release).
 */
export function guardPoolClients(pool: pg.Pool, label: string, extra: Record<string, unknown> = {}): void {
  const checkedOut = new WeakSet<pg.PoolClient>();
  pool.on('error', (err) => warn(`${label} pool error`, { ...extra, err: err.message }));
  pool.on('connect', (client) => {
    client.on('error', (err: Error) => {
      // errors of idle clients are reported (and the client removed) by pg-pool through the pool 'error' above
      if (checkedOut.has(client)) warn(`${label} connection lost`, { ...extra, err: err.message });
    });
  });
  pool.on('acquire', (client) => checkedOut.add(client));
  pool.on('release', (_err, client) => checkedOut.delete(client));
}

export class TenantPools {
  private closing = false;
  private readonly lru: LRUCache<string, PoolState>;
  /** evicted pools that may still be in use (dbName → state) */
  private readonly retired = new Map<string, PoolState>();
  private readonly byDb = new WeakMap<TenantDb, PoolState>();
  private sweeper: NodeJS.Timeout | null = null;
  private readonly timings: TenantPoolTimings;

  constructor(
    private readonly maxPools = env().TENANT_POOLS_MAX,
    private readonly poolMax = env().TENANT_POOL_MAX,
    timings: Partial<TenantPoolTimings> = {},
  ) {
    this.timings = { ...DEFAULT_TIMINGS, ...timings };
    this.lru = new LRUCache<string, PoolState>({
      max: this.maxPools,
      ttl: POOL_IDLE_TTL_MS,
      updateAgeOnGet: true,
      ttlAutopurge: true,
      dispose: (state, _key, reason) => {
        if (reason === 'evict' || reason === 'expire') this.retire(state);
      },
    });
  }

  get(dbName: string): TenantPoolEntry {
    return this.state(dbName).entry;
  }

  /** Like get(), and keeps the pool from being ended until release() (e.g. for the life of a request). */
  lease(dbName: string): TenantPoolLease {
    const s = this.state(dbName);
    return { ...s.entry, release: this.hold(s) };
  }

  /**
   * A lease on the pool of `dbName` only when it is open and live right now; null otherwise. Never opens a pool,
   * never revives a retired one and never touches the LRU order (background sweeps must not evict the pools live
   * requests use, nor keep idle centers warm).
   */
  leaseIfOpen(dbName: string): TenantPoolLease | null {
    if (this.closing) return null;
    const s = this.lru.peek(dbName);
    return s ? { ...s.entry, release: this.hold(s) } : null;
  }

  /** Keep the pool behind `db` alive until the returned function is called. No-op for handles not made here. */
  retain(db: TenantDb | null | undefined): () => void {
    const s = db ? this.byDb.get(db) : undefined;
    return s ? this.hold(s) : () => undefined;
  }

  /** Drop the pool for `dbName` now (before DROP DATABASE) and wait for it to close. */
  async evictNow(dbName: string): Promise<void> {
    const s = this.lru.peek(dbName) ?? this.retired.get(dbName);
    this.lru.delete(dbName);
    this.retired.delete(dbName);
    if (s) await s.entry.pool.end().catch(() => undefined);
  }

  get size(): number {
    return this.lru.size;
  }

  /** Evicted pools that are not ended yet. */
  get retiredCount(): number {
    return this.retired.size;
  }

  /** End every pool immediately (graceful shutdown / CLI exit). */
  async closeAll(): Promise<void> {
    this.closing = true;
    const states = [...this.lru.values(), ...this.retired.values()];
    this.lru.clear();
    this.retired.clear();
    this.stopSweeper();
    await Promise.all(states.map((s) => s.entry.pool.end().catch(() => undefined)));
    this.closing = false;
  }

  /** End the retired pools nobody uses any more (runs on a timer; callable directly). */
  sweep(now = Date.now()): void {
    for (const [dbName, s] of this.retired) {
      if (!this.canEnd(s, now)) continue;
      this.retired.delete(dbName);
      void s.entry.pool.end().catch(() => undefined);
    }
    if (this.retired.size === 0) this.stopSweeper();
  }

  private state(dbName: string): PoolState {
    if (this.closing) throw new Error('tenant pools are closing');
    let s = this.lru.get(dbName);
    if (s) return s;
    s = this.retired.get(dbName);
    if (s) {
      // revive: the requests still using it and the new ones share one pool
      this.retired.delete(dbName);
      s.retiredAt = null;
      (s.entry.pool as PoolWithOptions).options.idleTimeoutMillis = CONN_IDLE_MS;
    } else {
      s = this.open(dbName);
    }
    this.lru.set(dbName, s);
    return s;
  }

  private open(dbName: string): PoolState {
    const pool = new pg.Pool({
      ...baseConn(),
      database: dbName,
      max: this.poolMax,
      idleTimeoutMillis: CONN_IDLE_MS,
      connectionTimeoutMillis: 8_000,
      keepAlive: true,
      application_name: 'ecms-api',
      query_timeout: 25_000,
    });
    guardPoolClients(pool, 'tenant', { dbName });
    const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    const s: PoolState = { dbName, entry: { pool, db }, leases: 0, lastUsed: Date.now(), retiredAt: null };
    const touch = () => (s.lastUsed = Date.now());
    pool.on('acquire', touch);
    pool.on('release', touch);
    this.byDb.set(db, s);
    return s;
  }

  private hold(s: PoolState): () => void {
    s.leases++;
    s.lastUsed = Date.now();
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      s.leases--;
      s.lastUsed = Date.now();
    };
  }

  private retire(s: PoolState): void {
    if (this.closing) return;
    s.retiredAt = Date.now();
    // connections released from now on close quickly; the ones idle right now follow their own timer
    (s.entry.pool as PoolWithOptions).options.idleTimeoutMillis = this.timings.retiredIdleMs;
    this.retired.set(s.dbName, s);
    if (!this.sweeper) {
      this.sweeper = setInterval(() => this.sweep(), this.timings.sweepMs);
      this.sweeper.unref();
    }
  }

  private canEnd(s: PoolState, now: number): boolean {
    const pool = s.entry.pool;
    if (pool.totalCount - pool.idleCount > 0 || pool.waitingCount > 0) return false; // checked out / queued
    if (s.retiredAt !== null && now - s.retiredAt >= this.timings.maxRetiredMs) return true;
    return s.leases === 0 && now - s.lastUsed >= this.timings.quietMs;
  }

  private stopSweeper(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
  }
}

let shared: TenantPools | null = null;
/** Process-wide pool manager (API and CLIs). */
export function tenantPools(): TenantPools {
  shared ??= new TenantPools();
  return shared;
}

/**
 * Keep the process-wide pool behind `db` from being ended (after an LRU eviction) until the returned function
 * is called — for long work such as exports and imports. No-op for handles that do not come from tenantPools().
 */
export function retainTenantPool(db: TenantDb | null | undefined): () => void {
  return shared ? shared.retain(db) : () => undefined;
}
