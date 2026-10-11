/**
 * The signup's starter site and its database connection (integration, a throw-away `a5` center): the provisioning
 * callback `generateStarterSiteFor()` runs right after the center's database was seeded — under load its own short
 * connection used to fail now and then (signup.int.spec's starter check: «too many clients», a connect timeout), and
 * the new center had no drafts (a failure only logs: the signup goes on). Now:
 *  - the pool the provisioning just used (still open, its connection idle) is reused: no connection of its own;
 *  - otherwise ONE short private connection, and on a failure ONE retry after a backoff — never two connections at a
 *    time, never a third attempt; both failing → it throws (tenants.service logs it, the signup is not failed).
 */
import '../cms/cms-test-env.js';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { baseConn, pg } from '../../src/db/pg.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
import { generateStarterSiteFor, setStarterConnectionForTests } from '../../src/cms/center/starter.js';
import { openSiteTestEnv, type Center } from './fixtures.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const RETRY_MS = 300;

/** A pool factory that counts its pools, those open at once, and fails the first `fail` connections (a dead port). */
function factory(fail: number) {
  const seen = { made: 0, open: 0, maxOpen: 0, at: [] as number[] };
  setStarterConnectionForTests({
    retryMs: RETRY_MS,
    pool: (dbName) => {
      seen.made++;
      seen.at.push(Date.now());
      const dead = seen.made <= fail;
      const p = new pg.Pool({ ...baseConn(), ...(dead ? { port: 1, connectionTimeoutMillis: 500 } : {}), database: dbName, max: 1, idleTimeoutMillis: 1_000 });
      seen.open++;
      seen.maxOpen = Math.max(seen.maxOpen, seen.open);
      const end = p.end.bind(p);
      p.end = (async () => {
        seen.open--;
        return end();
      }) as typeof p.end;
      return p;
    },
  });
  return seen;
}

const pageCount = async () => ((await c.db.execute(sql`select count(*)::int as n from site_pages`)).rows[0] as { n: number }).n;

afterEach(async () => {
  setStarterConnectionForTests(null);
  await tenantPools().evictNow(c.tenant.dbName);
});

afterAll(async () => {
  await env.end();
});

describe.skipIf(!env.up)('the starter site after provisioning: its database connection', () => {
  it('reuses the pool the provisioning just used (open, its connection idle): no connection of its own', async () => {
    await tenantPools().get(c.tenant.dbName).db.execute(sql`select 1`); // the seed step's pool
    const seen = factory(0);
    const r = await generateStarterSiteFor(c.tenant.id);
    expect(r?.created).toHaveLength(7);
    expect(seen.made).toBe(0);
  });

  it('a connection failure: one retry after a backoff, on one private connection at a time — the drafts are written', async () => {
    await c.db.execute(sql`delete from site_pages`);
    const seen = factory(1);
    const r = await generateStarterSiteFor(c.tenant.id);
    expect(r?.created).toHaveLength(7);
    expect(await pageCount()).toBe(7);
    expect(seen.made).toBe(2);
    expect(seen.maxOpen).toBe(1);
    expect(seen.open).toBe(0);
    expect(seen.at[1]! - seen.at[0]!).toBeGreaterThanOrEqual(RETRY_MS);
  });

  it('two failures: it throws after the one retry (never a third attempt) — the provisioning callback logs it', async () => {
    await c.db.execute(sql`delete from site_pages`);
    const seen = factory(2);
    await expect(generateStarterSiteFor(c.tenant.id)).rejects.toThrow();
    expect(seen.made).toBe(2);
    expect(seen.maxOpen).toBe(1);
    expect(seen.open).toBe(0);
    expect(await pageCount()).toBe(0);
  });
});
