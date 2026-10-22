/**
 * The «ECMS Pro» app's retention (P8-A3; MOBILE_LIMITS.retention; docs/PHASE8-APPS-PLAN.md §2.9, §2.14), run for every
 * center by the daily center pass (PushModule registers it with registerDailyCenterHook), in bounded batches:
 *   - push_outbox: terminal rows (sent, failed, dropped, expired) 7 days after their last change; any row whose expiry
 *     passed more than 7 days ago (a row left queued while push was off and the drain never ran);
 *   - portal_notifications: 90 days;
 *   - staff_devices / portal_devices: 30 days after their revocation (a live device is never touched);
 *   - device_pairings: 7 days after they were used or expired.
 * Whether or not the center is listed (a center that left the list keeps nothing longer). Never throws to its caller
 * (the pass logs a failing hook and goes on).
 */
import { sql, type SQL } from 'drizzle-orm';
import { MOBILE_LIMITS } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';

export const PUSH_RETENTION_BATCH = 5000;
const MAX_BATCHES = 100;

export interface PushPurgeResult {
  outbox: number;
  portalNotifications: number;
  staffDevices: number;
  portalDevices: number;
  pairings: number;
}

/** Delete `table`'s rows matching `where` in batches; resolves how many went. */
async function purge(conn: TenantConn, table: SQL, where: SQL): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const r = await conn.execute(sql`with d as (select id from ${table} where ${where} limit ${PUSH_RETENTION_BATCH})
      delete from ${table} t using d where t.id = d.id`);
    const n = r.rowCount ?? 0;
    total += n;
    if (n < PUSH_RETENTION_BATCH) break;
  }
  return total;
}

export async function purgeAppData(conn: TenantConn): Promise<PushPurgeResult> {
  const r = MOBILE_LIMITS.retention;
  const outbox = await purge(conn, sql`push_outbox`, sql`(status in ('sent', 'failed', 'dropped', 'expired')
      and updated_at < now() - make_interval(days => ${r.outboxTerminalDays}))
    or due_at + make_interval(secs => ttl_sec) < now() - make_interval(days => ${r.outboxTerminalDays})`);
  const portalNotifications = await purge(conn, sql`portal_notifications`, sql`created_at < now() - make_interval(days => ${r.portalNotificationsDays})`);
  const pairings = await purge(conn, sql`device_pairings`, sql`coalesce(used_at, expires_at) < now() - make_interval(days => ${r.pairingsDays})`);
  const staffDevices = await purge(conn, sql`staff_devices`, sql`revoked_at < now() - make_interval(days => ${r.revokedDevicesDays})`);
  const portalDevices = await purge(conn, sql`portal_devices`, sql`revoked_at < now() - make_interval(days => ${r.revokedDevicesDays})`);
  return { outbox, portalNotifications, staffDevices, portalDevices, pairings };
}
