/**
 * Pool robustness (review findings #13 and #37), against the local docker Postgres (skipped when it is down):
 *  - a connection dropped inside a transaction rejects the query instead of crashing the process;
 *  - an evicted tenant pool is never ended while a request still uses it.
 */
import '../core/test-env.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { dbReachable } from '../core/test-env.js';
import { closePlatformDb, platformDb, platformPool } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';

const ready = await dbReachable();
const DB = process.env['PLATFORM_DB'] ?? 'ecms_platform';
const OTHER = 'ecms_t_never_connected';

/** Fail the test if anything reaches the process-level crash handlers while `fn` runs. */
async function withoutCrash(fn: () => Promise<void>): Promise<unknown[]> {
  const crashes: unknown[] = [];
  const onCrash = (e: unknown) => crashes.push(e);
  process.on('uncaughtException', onCrash);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 100)); // let the socket 'end' / 'error' events fire
  } finally {
    process.off('uncaughtException', onCrash);
  }
  return crashes;
}

describe.skipIf(!ready)('#13 dropped connections inside a transaction', () => {
  it('tenant pool: every checked-out client has an error listener; the transaction rejects, the process survives', async () => {
    const pools = new TenantPools(2, 2);
    try {
      const { db, pool } = pools.get(DB);
      const client = await pool.connect();
      expect(client.listenerCount('error')).toBeGreaterThan(0);
      client.release();

      const crashes = await withoutCrash(async () => {
        await expect(db.transaction(async (tx) => {
          await tx.execute(sql`select pg_terminate_backend(pg_backend_pid())`);
        })).rejects.toThrow();
      });
      expect(crashes).toEqual([]);
      // the dead client was discarded; the pool keeps working
      expect((await pool.query('select 1 as x')).rows[0]).toEqual({ x: 1 });
    } finally {
      await pools.closeAll();
    }
  });

  it('platform pool: same guarantee', async () => {
    try {
      const client = await platformPool().connect();
      expect(client.listenerCount('error')).toBeGreaterThan(0);
      client.release();
      const crashes = await withoutCrash(async () => {
        await expect(platformDb().transaction(async (tx) => {
          await tx.execute(sql`select pg_terminate_backend(pg_backend_pid())`);
        })).rejects.toThrow();
      });
      expect(crashes).toEqual([]);
      expect((await platformPool().query('select 2 as x')).rows[0]).toEqual({ x: 2 });
    } finally {
      await closePlatformDb();
    }
  });
});

describe.skipIf(!ready)('#37 evicted tenant pools', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });

  it('is not ended while a client is checked out (open transaction), and keeps working afterwards', async () => {
    const pools = new TenantPools(1, 2);
    try {
      const a = pools.get(DB);
      const client = await a.pool.connect();
      await client.query('begin');
      fake();
      pools.get(OTHER); // evicts DB while its transaction is open
      vi.advanceTimersByTime(60_000);
      vi.useRealTimers();
      await client.query('commit');
      client.release();
      // the next chunk of a long import / export still runs on the evicted pool
      expect((await a.db.execute(sql`select 3 as x`)).rows[0]).toEqual({ x: 3 });
      expect(a.pool.ending).toBe(false);
    } finally {
      vi.useRealTimers();
      await pools.closeAll();
    }
  });

  it('a retained (leased) pool survives long pauses between queries; it is ended once released and quiet', async () => {
    const pools = new TenantPools(1, 2, { quietMs: 60_000, sweepMs: 1_000 });
    try {
      const a = pools.get(DB);
      const release = pools.retain(a.db);
      await a.db.execute(sql`select 1`);
      fake();
      pools.get(OTHER);
      vi.advanceTimersByTime(5 * 60_000); // e.g. an export waiting on a slow client between chunks
      vi.useRealTimers();
      expect((await a.db.execute(sql`select 4 as x`)).rows[0]).toEqual({ x: 4 });
      expect(a.pool.ending).toBe(false);

      release();
      fake();
      vi.advanceTimersByTime(30_000);
      pools.sweep(); // (normally on its own timer)
      expect(a.pool.ending).toBe(false); // released, but not quiet long enough yet
      vi.advanceTimersByTime(31_000);
      pools.sweep();
      expect(a.pool.ending).toBe(true);
      expect(pools.retiredCount).toBe(0);
    } finally {
      vi.useRealTimers();
      await pools.closeAll();
    }
  });

  it('a request that is still between queries is not cut off after the old 30 s grace', async () => {
    const pools = new TenantPools(1, 2);
    try {
      const a = pools.get(DB);
      await a.db.execute(sql`select 1`);
      fake();
      pools.get(OTHER);
      vi.advanceTimersByTime(31_000);
      vi.useRealTimers();
      expect((await a.db.execute(sql`select 5 as x`)).rows[0]).toEqual({ x: 5 });
    } finally {
      vi.useRealTimers();
      await pools.closeAll();
    }
  });

  it('asking for an evicted database again revives its retired pool instead of opening another', async () => {
    const pools = new TenantPools(1, 2);
    try {
      const first = pools.get(DB);
      pools.get(OTHER);
      expect(pools.retiredCount).toBe(1);
      const again = pools.get(DB);
      expect(again.pool).toBe(first.pool);
      expect(again.db).toBe(first.db);
      expect(pools.retiredCount).toBe(1); // OTHER is the retired one now
    } finally {
      await pools.closeAll();
    }
  });
});
