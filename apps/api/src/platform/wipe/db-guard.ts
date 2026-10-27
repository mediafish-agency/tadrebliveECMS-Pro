/**
 * The ONLY way a center's database is dropped (center-wipe.ts; provisioning's failure path and the wipe engine's `drop`
 * step). The production database server is shared with other clients: a name that is not exactly this center's own
 * database is refused before any SQL is sent.
 *
 * assertTenantDbName(t) — every one of:
 *   - db_name === tenantDbName(slug, TENANT_DB_PREFIX) (the row was not edited by hand, the slug names this database);
 *   - TENANT_DB_PREFIX starts with `ecms_`, and db_name starts with it;
 *   - db_name is not PLATFORM_DB (nor `postgres` / a template: those never start with `ecms_`);
 *   - db_name matches ^ecms_[a-z0-9_]+$ (no quoting games).
 * dropTenantDatabase(admin, t): the guard, then the center's pool is ended (tenantPools().evictNow: no connection of ours
 * stays open on it), then `DROP DATABASE IF EXISTS … WITH (FORCE)` on `admin` — a plain client connected to the platform
 * database (the role may only reach ecms_*), never inside a transaction (DROP DATABASE refuses one). An autovacuum worker
 * busy on a freshly migrated database cannot be terminated by FORCE (42501): it is retried a few times.
 */
import { env } from '../../config/env.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantRecord } from '../../db/types.js';
import type { pg } from '../../db/pg.js';
import { tenantDbName } from '../validation.js';

const SAFE_DB_NAME = /^ecms_[a-z0-9_]+$/;

export class TenantDbGuardError extends Error {
  constructor(readonly why: string) {
    super(`refusing to drop the database: ${why}`);
    this.name = 'TenantDbGuardError';
  }
}

type GuardEnv = { TENANT_DB_PREFIX: string; PLATFORM_DB: string };

/** Throws TenantDbGuardError unless `t.dbName` is exactly this center's own database (see the file comment). */
export function assertTenantDbName(t: Pick<TenantRecord, 'slug' | 'dbName'>, e: GuardEnv = env()): void {
  const prefix = e.TENANT_DB_PREFIX;
  if (!prefix.startsWith('ecms_')) throw new TenantDbGuardError('TENANT_DB_PREFIX must start with ecms_');
  if (!SAFE_DB_NAME.test(t.dbName)) throw new TenantDbGuardError('not an ecms_ database name');
  if (!t.dbName.startsWith(prefix)) throw new TenantDbGuardError('not under TENANT_DB_PREFIX');
  if (t.dbName === e.PLATFORM_DB) throw new TenantDbGuardError('the platform database');
  let expected: string;
  try {
    expected = tenantDbName(t.slug, prefix);
  } catch {
    throw new TenantDbGuardError('the slug names no database');
  }
  if (t.dbName !== expected) throw new TenantDbGuardError('the database is not the slug’s');
}

/** Whether the center's database exists (after the guard: a refused name is never even looked up). */
export async function tenantDatabaseExists(admin: pg.Client, t: Pick<TenantRecord, 'slug' | 'dbName'>): Promise<boolean> {
  assertTenantDbName(t);
  const r = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [t.dbName]);
  return (r.rowCount ?? 0) > 0;
}

/** Drop the center's database (see the file comment); true when it existed. */
export async function dropTenantDatabase(admin: pg.Client, t: Pick<TenantRecord, 'slug' | 'dbName'>): Promise<boolean> {
  assertTenantDbName(t);
  await tenantPools().evictNow(t.dbName);
  const existed = await tenantDatabaseExists(admin, t);
  for (let attempt = 1; ; attempt++) {
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(t.dbName)} WITH (FORCE)`);
      return existed;
    } catch (e) {
      if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
}
