import { tdb } from '../../core/tenancy/tenant-context.js';
import { offlineState } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';

/** This database's epoch: new whenever the database is, because migration 0028 makes it (a center reset rebuilds the database). */
export async function currentEpoch(conn: TenantConn = tdb()): Promise<string> {
  const [r] = await conn.select({ epoch: offlineState.epoch }).from(offlineState).limit(1);
  // the migration makes the row; a database without it is not one a PC may work on
  if (!r) throw new Error('offline_state has no row');
  return r.epoch;
}
