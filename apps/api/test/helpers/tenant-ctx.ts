/**
 * Test/dev helper: run code inside a tenant request context against a local database
 * created by `scripts/dev-tenant-db.sh <name>` (database ecms_t_<name> on the docker DB, port 5433).
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import '../../src/db/pg.js';
import { pg } from '../../src/db/pg.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import type { PlatformDb, TenantDb, TenantRecord } from '../../src/db/types.js';

const conn = { host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw' };

export function devTenantDb(name: string): { db: TenantDb; pool: pg.Pool } {
  const pool = new pg.Pool({ ...conn, database: `ecms_t_${name}`, max: 3 });
  return { db: drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }), pool };
}

export const testOwner: AuthUser = { id: 1, name: 'Owner', kind: 'tenant', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 };

export function withTenant<T>(db: TenantDb, fn: () => Promise<T>, user: AuthUser = testOwner): Promise<T> {
  // PLATFORM_DB: a run that must not reach the shared dev database points it at its own
  const platformPool = new pg.Pool({ ...conn, database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
  const c: ReqCtx = {
    kind: 'tenant',
    tenant: { id: 1, slug: 'test', nameAr: 'مركز تجريبي', dbName: 'ecms_t_test' } as TenantRecord,
    db,
    platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    user,
    lang: 'ar',
    host: 'test.ecms.localhost',
  };
  return runWithContext(c, fn).finally(() => platformPool.end());
}
