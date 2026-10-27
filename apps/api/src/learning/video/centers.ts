/**
 * Reaching a center's database from a request that is not that center's (L-V1): the worker's calls arrive on the
 * CONSOLE host (a platform request), the sweeps run in the background. `onCenter(tenant, fn)` runs `fn` on the center's
 * shared pool (a lease, as a request would — never a pool of its own: the worker's calls are few and short) inside a
 * TENANT request context (notifications, runInTx and tdb() then work as in a center's own request). Specs swap the
 * connection (setVideoCenterDbForTests): their throw-away center databases are not in the pools.
 */
import { eq } from 'drizzle-orm';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';

let dbOverride: ((t: TenantRecord) => TenantDb | null) | null = null;
const records = new Map<number, { at: number; t: TenantRecord | null }>();
const RECORD_TTL_MS = 60_000;
// a wiped center's record is read again (its status changed: the worker and the sweeps must see it at once)
onTenantWiped('video-centers', (t) => records.delete(t.id));

/** Tests only: the database of a center (their own pools); null = the shared pools again. */
export function setVideoCenterDbForTests(f: ((t: TenantRecord) => TenantDb | null) | null): void {
  dbOverride = f;
  records.clear();
}

/** A center's record by id (cached 60 s; null when missing). */
export async function centerRecord(id: number): Promise<TenantRecord | null> {
  const hit = records.get(id);
  if (hit && Date.now() - hit.at < RECORD_TTL_MS) return hit.t;
  const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, id)).limit(1);
  records.set(id, { at: Date.now(), t: t ?? null });
  if (records.size > 5000) records.delete(records.keys().next().value!);
  return t ?? null;
}

/** Run `fn` on the center's database, in a tenant context for that center. */
export async function onCenter<T>(tenant: TenantRecord, fn: (db: TenantConn) => Promise<T>): Promise<T> {
  const own = dbOverride?.(tenant) ?? null;
  const lease = own ? null : tenantPools().lease(tenant.dbName);
  const db = (own ?? lease!.db) as TenantDb;
  try {
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'ar', host: '' };
    return await runWithContext(c, () => fn(db as unknown as TenantConn));
  } finally {
    lease?.release();
  }
}
