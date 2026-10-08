/**
 * runInPlatformTx() and the after-commit queue (docs/SAAS-DESIGN.md §1.4, correction 4), integration on a throw-away
 * platform database: an afterCommit() callback queued inside a platform transaction (a renderer purge, a worker
 * wake-up) runs only once the commit is visible to other connections, never after a rollback; nested transactions
 * (platform in tenant, tenant in platform) wait for every enclosing commit; jobs without a request context get one;
 * the engine's platform writes (inWriteTx) go through it. Skipped when the database is not reachable.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform/platform-test-db.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maybeCtx, runInPlatformTx, runInTx, runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb, TenantDb } from '../../src/db/types.js';
import { afterCommit } from '../../src/modules/notifications/bus.js';
import { inWriteTx, type EngineScope } from '../../src/registry/scope.js';

const up = await createTestPlatformDb();

describe.skipIf(!up)('runInPlatformTx: after-commit ordering (integration)', () => {
  /** a second connection: what other sessions (ecms-site, a worker) see */
  let observer: pg.Client;
  let pool: pg.Pool;
  let db: PlatformDb;
  let seq = 0;

  const visible = async (key: string): Promise<boolean> =>
    (await observer.query('select 1 from site_state where scope_key = $1', [key])).rowCount === 1;
  const insertScope = (tx: { execute: PlatformDb['execute'] }, key: string) =>
    tx.execute(sql`insert into site_state (scope_key, epoch) values (${key}, 1)`);
  const fresh = () => `t:${Date.now()}${++seq}`;
  const context = (extra: Partial<ReqCtx> = {}): ReqCtx => ({ kind: 'platform', tenant: null, db: null, platformDb: db, lang: 'ar', host: 'ecms.localhost', ...extra });

  beforeAll(async () => {
    pool = new pg.Pool({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: TEST_PLATFORM_DB, max: 4,
    });
    db = drizzle({ client: pool, schema: platformSchema, casing: 'snake_case' });
    observer = new pg.Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: TEST_PLATFORM_DB });
    await observer.connect();
  });

  afterAll(async () => {
    await observer?.end().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    if (up) await dropTestPlatformDb();
  });

  it('runs the callback after the commit, when other sessions see the write', async () => {
    const key = fresh();
    const seen: boolean[] = [];
    await runWithContext(context(), () => runInPlatformTx(async (tx) => {
      await insertScope(tx, key);
      afterCommit(() => void visible(key).then((v) => seen.push(v)));
      expect(seen).toEqual([]); // not before the commit
      expect(await visible(key)).toBe(false); // uncommitted
    }));
    await expect.poll(() => seen).toEqual([true]);
  });

  it('never runs it after a rollback', async () => {
    const key = fresh();
    let ran = 0;
    await expect(runWithContext(context(), () => runInPlatformTx(async (tx) => {
      await insertScope(tx, key);
      afterCommit(() => ran++);
      throw new Error('boom');
    }))).rejects.toThrow('boom');
    expect(ran).toBe(0);
    expect(await visible(key)).toBe(false);
    // the context is clean: the next transaction's callbacks do not inherit the dropped ones
    await runWithContext(context(), async () => {
      await runInPlatformTx(async () => afterCommit(() => ran++));
      expect(maybeCtx()!.txFrames).toEqual([]);
    });
    expect(ran).toBe(1);
  });

  it('nested platform transactions share one commit', async () => {
    const order: string[] = [];
    await runWithContext(context(), () => runInPlatformTx(async (outer) => {
      await runInPlatformTx(async (inner) => {
        expect(inner).toBe(outer);
        afterCommit(() => order.push('inner'));
      });
      expect(order).toEqual([]);
      afterCommit(() => order.push('outer'));
    }));
    expect(order).toEqual(['inner', 'outer']);
  });

  it('a platform transaction inside a tenant transaction waits for the tenant commit, and drops on its rollback', async () => {
    const tenantDb = drizzle({ client: pool }) as unknown as TenantDb; // any database will do for the tenant side
    const ctx = (): ReqCtx => context({ kind: 'tenant', db: tenantDb });
    const order: string[] = [];
    await runWithContext(ctx(), () => runInTx(async () => {
      await runInPlatformTx(async () => afterCommit(() => order.push('platform')));
      expect(order).toEqual([]); // the platform commit alone is not enough
      order.push('tenant-body');
    }));
    expect(order).toEqual(['tenant-body', 'platform']);

    let ran = 0;
    const key = fresh();
    await expect(runWithContext(ctx(), () => runInTx(async () => {
      await runInPlatformTx(async (tx) => {
        await insertScope(tx, key);
        afterCommit(() => ran++);
      });
      throw new Error('tenant rollback');
    }))).rejects.toThrow('tenant rollback');
    expect(ran).toBe(0);
    expect(await visible(key)).toBe(true); // the platform write itself had committed (two databases, two commits)
  });

  it('a tenant transaction inside a platform transaction waits for the platform commit', async () => {
    const tenantDb = drizzle({ client: pool }) as unknown as TenantDb;
    const order: string[] = [];
    await runWithContext(context({ kind: 'tenant', db: tenantDb }), () => runInPlatformTx(async () => {
      await runInTx(async () => afterCommit(() => order.push('tenant')));
      expect(order).toEqual([]);
    }));
    expect(order).toEqual(['tenant']);

    let ran = 0;
    await expect(runWithContext(context({ kind: 'tenant', db: tenantDb }), () => runInPlatformTx(async () => {
      await runInTx(async () => afterCommit(() => ran++));
      throw new Error('platform rollback');
    }))).rejects.toThrow('platform rollback');
    expect(ran).toBe(0);
  });

  it('works for jobs outside a request (its own context), and runs at once outside any transaction', async () => {
    const key = fresh();
    const seen: boolean[] = [];
    expect(maybeCtx()).toBeUndefined();
    await runInPlatformTx(async (tx) => {
      expect(maybeCtx()?.kind).toBe('public');
      await insertScope(tx, key);
      afterCommit(() => void visible(key).then((v) => seen.push(v)));
    }, db);
    await expect.poll(() => seen).toEqual([true]);
    let now = 0;
    afterCommit(() => now++);
    expect(now).toBe(1);
    // the default pool is the process-wide platform pool (PLATFORM_DB = the throw-away database)
    await runInPlatformTx(async (tx) => expect((await tx.execute(sql`select current_database() as d`)).rows[0]).toEqual({ d: TEST_PLATFORM_DB }));
    expect(platformDb()).toBeTruthy();
  });

  it('the engine writes platform models through it (inWriteTx)', async () => {
    const key = fresh();
    const seen: boolean[] = [];
    await runWithContext(context(), () => inWriteTx({ kind: 'platform', conn: db } as unknown as EngineScope, async (w) => {
      await insertScope(w.conn as unknown as PlatformDb, key);
      afterCommit(() => void visible(key).then((v) => seen.push(v)));
      expect(maybeCtx()!.ptx).toBe(w.conn);
    }));
    await expect.poll(() => seen).toEqual([true]);
    expect(maybeCtx()).toBeUndefined();
  });
});
