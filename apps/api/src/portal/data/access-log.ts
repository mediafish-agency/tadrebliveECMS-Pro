/**
 * `portal_access_log` — who viewed what (docs/SAAS-DESIGN.md §7 «Privacy»): one row per data call of the portal
 * (A7's PortalDataController): the identity, the student (null for the children list), the PortalRouteKey and the time.
 * NEVER a phone, a query string or an IP: the identity id is the only link to a person, and P1's retention deletes the
 * rows after PORTAL_LIMITS.accessLogRetentionDays (180, R18). purgeAccessLog() is that deletion for one center, in
 * bounded batches, should retention.ts want to call it.
 */
import { sql } from 'drizzle-orm';
import { PORTAL_LIMITS, type PortalRouteKey } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';

/** Append one access row (in the request's transaction: it commits with the read it records). */
export async function logPortalAccess(conn: TenantConn, identityId: number, studentId: number | null, routeKey: PortalRouteKey): Promise<void> {
  await conn.execute(sql`insert into portal_access_log (identity_id, student_id, route_key) values (${identityId}, ${studentId}, ${routeKey})`);
}

/**
 * Delete the rows older than the retention (PORTAL_LIMITS.accessLogRetentionDays before `now`), `batch` rows a
 * statement (the oldest first, through portal_access_log_at_idx) until none is left or `maxBatches` ran. Returns the
 * number deleted.
 */
export async function purgeAccessLog(conn: TenantConn, now: Date = new Date(), o: { batch?: number; maxBatches?: number } = {}): Promise<number> {
  const batch = o.batch ?? 5000;
  const maxBatches = o.maxBatches ?? 100;
  const cutoff = new Date(now.getTime() - PORTAL_LIMITS.accessLogRetentionDays * 86_400_000);
  let total = 0;
  for (let i = 0; i < maxBatches; i++) {
    const r = await conn.execute(sql`
      delete from portal_access_log where id in (
        select id from portal_access_log where at < ${cutoff.toISOString()}::timestamptz order by at limit ${batch})`);
    const n = r.rowCount ?? 0;
    total += n;
    if (n < batch) break;
  }
  return total;
}
