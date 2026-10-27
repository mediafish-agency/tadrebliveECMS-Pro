/**
 * The drop guard against the local docker Postgres (5433): a throw-away platform DB and throw-away center databases
 * `ecms_t_wg…` only (never another one). dropTenantDatabase drops a center's own database (and is a no-op once it is
 * gone), refuses the platform database whatever the row says, and provisioning's failure path (ProvisioningService.fail)
 * goes through it: a half-provisioned center's database is dropped, a hand-edited row naming the platform database is
 * refused and that database stays. Skipped when the database is not reachable.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform-test-db.js';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TenantResolver } from '../../../src/core/tenancy/tenant-resolver.service.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import { tenants } from '../../../src/db/platform.schema.js';
import { ProvisioningService } from '../../../src/platform/provisioning.service.js';
import * as guard from '../../../src/platform/wipe/db-guard.js';

vi.mock('../../../src/platform/wipe/db-guard.js', async (orig) => {
  const m = await orig<typeof import('../../../src/platform/wipe/db-guard.js')>();
  return { ...m, dropTenantDatabase: vi.fn(m.dropTenantDatabase) };
});

const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const exists = (name: string) => withClient(TEST_PLATFORM_DB, 'ecms-test', async (c) => ((await c.query('select 1 from pg_database where datname = $1', [name])).rowCount ?? 0) > 0);
const create = (name: string) => withClient(TEST_PLATFORM_DB, 'ecms-test', async (c) => void (await c.query(`CREATE DATABASE ${c.escapeIdentifier(name)}`)));
const made: string[] = [];

const up = await createTestPlatformDb();

describe.skipIf(!up)('the drop guard (integration)', () => {
  beforeAll(async () => {
    for (const n of [`ecms_t_wga${suffix}`, `ecms_t_wgb${suffix}`]) {
      await create(n);
      made.push(n);
    }
  });

  afterAll(async () => {
    // only the databases this spec created
    await withClient(TEST_PLATFORM_DB, 'ecms-test', async (c) => {
      for (const n of made) await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(n)} WITH (FORCE)`).catch(() => undefined);
    });
    await dropTestPlatformDb();
  }, 60_000);

  it('drops the center’s own database, then is a no-op', async () => {
    const t = { slug: `wga${suffix}`, dbName: `ecms_t_wga${suffix}` };
    expect(await exists(t.dbName)).toBe(true);
    expect(await withClient(TEST_PLATFORM_DB, 'ecms-test', (c) => guard.dropTenantDatabase(c, t))).toBe(true);
    expect(await exists(t.dbName)).toBe(false);
    expect(await withClient(TEST_PLATFORM_DB, 'ecms-test', (c) => guard.dropTenantDatabase(c, t))).toBe(false);
  });

  it('refuses the platform database and postgres before sending anything', async () => {
    await expect(withClient(TEST_PLATFORM_DB, 'ecms-test', (c) => guard.dropTenantDatabase(c, { slug: 'demo', dbName: TEST_PLATFORM_DB }))).rejects.toBeInstanceOf(guard.TenantDbGuardError);
    await expect(withClient(TEST_PLATFORM_DB, 'ecms-test', (c) => guard.dropTenantDatabase(c, { slug: 'demo', dbName: 'postgres' }))).rejects.toBeInstanceOf(guard.TenantDbGuardError);
    expect(await exists(TEST_PLATFORM_DB)).toBe(true);
  });

  it('provisioning’s failure path drops through the guard', async () => {
    const svc = new ProvisioningService(new TenantResolver());
    const drop = vi.mocked(guard.dropTenantDatabase);
    drop.mockClear();
    // a half-provisioned center (its database exists) whose owner credentials are gone: provisioning fails at once
    const [row] = await platformDb().insert(tenants).values({ slug: `wgb${suffix}`, nameAr: 'مركز', dbName: `ecms_t_wgb${suffix}`, status: 'provisioning' }).returning();
    await expect(svc.run(row!.id)).rejects.toThrow(/owner credentials are missing/);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop.mock.calls[0]![1]).toMatchObject({ slug: `wgb${suffix}`, dbName: `ecms_t_wgb${suffix}` });
    expect(await exists(`ecms_t_wgb${suffix}`)).toBe(false);
    const [after] = await platformDb().select().from(tenants).where(eq(tenants.id, row!.id));
    expect(after!.status).toBe('failed');

    // a hand-edited row naming the platform database: refused (logged), the database stays
    drop.mockClear();
    const [bad] = await platformDb().insert(tenants).values({ slug: `wgc${suffix}`, nameAr: 'مركز', dbName: TEST_PLATFORM_DB, status: 'provisioning' }).returning();
    await expect(svc.run(bad!.id)).rejects.toThrow(/owner credentials are missing/);
    expect(drop).toHaveBeenCalledTimes(1);
    await expect(drop.mock.results[0]!.value).rejects.toBeInstanceOf(guard.TenantDbGuardError);
    expect(await exists(TEST_PLATFORM_DB)).toBe(true);
  });
});
