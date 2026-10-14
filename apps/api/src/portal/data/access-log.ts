/**
 * `portal_access_log` — who viewed what (docs/SAAS-DESIGN.md §7 «Privacy»): one row per data call of the portal
 * (A7's PortalDataController): the identity, the student (null for the children list), the PortalRouteKey and the time.
 * NEVER a phone, a query string or an IP: the identity id is the only link to a person. The rows are deleted after
 * PORTAL_LIMITS.accessLogRetentionDays (180, R18) by P1's retention (portal/retention.ts purgePortalData, the daily
 * center pass) — the one place that deletes them.
 */
import { sql } from 'drizzle-orm';
import type { PortalRouteKey } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';

/** Append one access row (in the request's transaction: it commits with the read it records). */
export async function logPortalAccess(conn: TenantConn, identityId: number, studentId: number | null, routeKey: PortalRouteKey): Promise<void> {
  await conn.execute(sql`insert into portal_access_log (identity_id, student_id, route_key) values (${identityId}, ${studentId}, ${routeKey})`);
}
