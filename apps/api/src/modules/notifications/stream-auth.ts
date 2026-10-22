/**
 * Signed-out streams: invalidateUserCache (deactivation, password reset, roles changed, sessions revoked, settings…)
 * makes the hub re-check the open streams of that user (of the whole center when no user is given) once the change
 * committed, with ONE query:
 *   - account gone or deactivated → `bye signed_out` (no reconnect);
 *   - token_version changed (password changed or reset) or no live refresh session left (sessions revoked, roles
 *     changed) → `reauth`: the client refreshes, and the refresh decides — the device that changed its own password
 *     holds the new session and reconnects; a revoked device fails to refresh and signs out;
 *   - anything else (a settings change, another role's permissions) → nothing.
 * Phase 8 (P8-A1): an «ECMS Pro» app stream (HubStream.familyId) is judged by ITS OWN device and family, not by «any
 * session» — the device ended (logout, «تسجيل الخروج من الأجهزة الأخرى», an admin's revoke, a password change or
 * reset, the cap, reuse…), its absolute cap passed, or its family has no live row left → `bye signed_out` at once (its
 * refresh is refused anyway); a token_version change → `reauth`; another device's revocation leaves it open.
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { onUserInvalidated } from '../../auth/user-cache.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../billing/sql.js';
import { afterCommit } from './bus.js';
import { notificationHub, type NotificationHub } from './hub.js';

const log = new Logger('NotificationsStream');

interface Standing {
  id: number;
  active: boolean;
  tokenVersion: number;
  hasSession: boolean;
}

/** The app streams' families that still have a live device and a live refresh row. */
async function liveAppFamilies(conn: TenantConn, families: string[]): Promise<Set<string>> {
  if (!families.length) return new Set();
  const live = await rows<{ familyId: string }>(conn, sql`
    select d.family_id as "familyId" from staff_devices d
    where d.family_id = any(${pgArray(families)}::text[]) and d.revoked_at is null and d.hard_expires_at > now()
      and exists (select 1 from user_sessions s where s.family_id = d.family_id and s.user_id = d.user_id and s.revoked_at is null and s.expires_at > now())`);
  return new Set(live.map((r) => r.familyId));
}

/** Re-check the streams of a user (or a center) against the database. Returns how many were closed / re-authed. */
export async function recheckStreams(conn: TenantConn, tenantId: number, userId?: number, hub: NotificationHub = notificationHub()): Promise<number> {
  const streams = hub.streams(tenantId, userId);
  if (!streams.length) return 0;
  const ids = [...new Set(streams.map((s) => s.userId))];
  const list = await rows<Standing>(conn, sql`
    select u.id, u.active, u.token_version as "tokenVersion",
      exists (select 1 from user_sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as "hasSession"
    from users u where u.id = any(${pgArray(ids)}::int[])`);
  const by = new Map(list.map((r) => [r.id, r]));
  const appFamilies = [...new Set(streams.map((s) => s.familyId).filter((f): f is string => !!f))];
  const liveFamilies = await liveAppFamilies(conn, appFamilies);
  let n = 0;
  for (const s of streams) {
    const u = by.get(s.userId);
    if (!u || !u.active) {
      hub.close(s, 'signed_out');
      n++;
    } else if (s.familyId) {
      // an app stream: its own device and family decide
      if (!liveFamilies.has(s.familyId)) {
        hub.close(s, 'signed_out');
        n++;
      } else if (u.tokenVersion !== s.tokenVersion) {
        hub.reauth(s);
        n++;
      }
    } else if (u.tokenVersion !== s.tokenVersion || !u.hasSession) {
      hub.reauth(s);
      n++;
    }
  }
  return n;
}

/** Hook the hub to invalidateUserCache; returns the unsubscribe function (module destroy). */
export function watchSignOuts(hub: NotificationHub = notificationHub()): () => void {
  return onUserInvalidated((tenantId, userId) => {
    if (!hub.streams(tenantId, userId).length) return;
    const c = maybeCtx();
    const own = c?.tenant?.id === tenantId ? c.db : null;
    afterCommit(() => {
      const record = hub.tenantsWithStreams().find((t) => t.id === tenantId);
      const lease = own ? null : record ? tenantPools().leaseIfOpen(record.dbName) : null;
      const conn = own ?? lease?.db;
      if (!conn) return;
      void recheckStreams(conn as TenantConn, tenantId, userId, hub)
        .catch((e: unknown) => log.warn(`stream re-check failed: ${e instanceof Error ? e.message : String(e)}`))
        .finally(() => lease?.release());
    });
  });
}
