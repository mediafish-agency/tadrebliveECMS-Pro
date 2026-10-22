/**
 * The push queue's writers (P8-A3; tenant `push_outbox`, 0018; the wa_outbox pattern). A row is ONE push to ONE device:
 * `target` staff | portal, `device_id` the staff_devices / portal_devices id, `data` = PushData without `s` (the drain
 * adds the device's PUBLIC id), `ttl_sec` the kind's, `due_at` when it may go, `dedupe_key` — the same event never queues
 * twice for a device (`n:<notification>:<device>` staff, `p:<portal notification>:<device>` portal). Rows are queued only
 * for devices that can receive now (live, a token, the device's switch on) — and re-checked at send (push-drain.ts).
 *
 *   enqueueStaffDeliveries(conn, deliveries)   the staff hook: every delivery whose kind is in STAFF_PUSH_KINDS × the
 *                                              user's live, push-enabled app devices (staff mode; never a kiosk); the
 *                                              receipts already left out the users who muted the category (audience.ts)
 *   enqueueStaffChat(conn, …)                  `chat.inbound` (push only): the given users × their devices, collapse key
 *                                              `chat:<conversationId>`, one row per inbound message
 * The portal's rows are written with its notifications (portal-events.ts). The caller wakes the worker after its commit.
 */
import { sql, type SQL } from 'drizzle-orm';
import { MOBILE_LIMITS, STAFF_PUSH_KINDS, isStaffPushKind } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray } from '../billing/sql.js';
import type { Delivery } from '../notifications/deliver.js';

/**
 * The portal's quiet hours (MOBILE_LIMITS.push.portalQuietHours, 22:00–07:00 Cairo) on a timestamptz SQL expression: a
 * time inside them becomes the next 07:00 Cairo, any other stays.
 */
export function quietSql(t: SQL): SQL {
  const { from, to } = MOBILE_LIMITS.push.portalQuietHours;
  const local = sql`(${t} at time zone 'Africa/Cairo')`;
  return sql`(case
    when ${local}::time >= ${from}::time then ((${local}::date + 1) + ${to}::time) at time zone 'Africa/Cairo'
    when ${local}::time < ${to}::time then (${local}::date + ${to}::time) at time zone 'Africa/Cairo'
    else ${t} end)`;
}

/**
 * A staff device whose sign-in is still live (alias `d`): its family has a live refresh row — the guard's own rule
 * (auth/mobile/staff-devices.ts liveStaffDevice). A phone not opened past the sliding expiry (30 days) is signed out even
 * before its absolute cap, and gets no push (P8-Q).
 */
export const STAFF_FAMILY_LIVE = sql`exists (select 1 from user_sessions fs_live where fs_live.family_id = d.family_id
  and fs_live.user_id = d.user_id and fs_live.revoked_at is null and fs_live.expires_at > now())`;

/** A live device that can receive a push now (alias `d`). */
const RECEIVES = sql`d.revoked_at is null and d.hard_expires_at > now() and d.push_token is not null and d.push_enabled and ${STAFF_FAMILY_LIVE}`;

/** The staff hook's rows (see the module comment). Resolves how many were queued. */
export async function enqueueStaffDeliveries(conn: TenantConn, deliveries: readonly Delivery[]): Promise<number> {
  const list = deliveries.filter((d) => isStaffPushKind(d.item.kind));
  if (!list.length) return 0;
  const users = list.map((d) => d.userId);
  const nids = list.map((d) => d.item.id);
  const kinds = list.map((d) => d.item.kind);
  const routes = list.map((d) => STAFF_PUSH_KINDS[d.item.kind as keyof typeof STAFF_PUSH_KINDS].route);
  const ttls = list.map((d) => STAFF_PUSH_KINDS[d.item.kind as keyof typeof STAFF_PUSH_KINDS].ttlSec);
  const res = await conn.execute(sql`
    insert into push_outbox (target, device_id, kind, data, dedupe_key, ttl_sec, due_at)
    select 'staff', d.id, x.kind, jsonb_build_object('v', '1', 'k', x.kind, 'r', x.route, 'id', x.nid::text),
      'n:' || x.nid || ':' || d.id, x.ttl, now()
    from unnest(${pgArray(users)}::int[], ${pgArray(nids)}::bigint[], ${pgArray(kinds)}::text[], ${pgArray(routes)}::text[], ${pgArray(ttls)}::int[])
      as x(user_id, nid, kind, route, ttl)
    join users u on u.id = x.user_id and u.active
    join staff_devices d on d.user_id = x.user_id and d.mode = 'staff' and ${RECEIVES}
    on conflict (dedupe_key) do nothing`);
  return res.rowCount ?? 0;
}

/** `chat.inbound` to these users' devices (see the module comment). Resolves how many were queued. */
export async function enqueueStaffChat(conn: TenantConn, userIds: readonly number[], conversationId: number, messageId: number): Promise<number> {
  if (!userIds.length) return 0;
  const def = STAFF_PUSH_KINDS['chat.inbound'];
  const res = await conn.execute(sql`
    insert into push_outbox (target, device_id, kind, data, collapse_key, dedupe_key, ttl_sec, due_at)
    select 'staff', d.id, 'chat.inbound', jsonb_build_object('v', '1', 'k', 'chat.inbound', 'r', ${def.route}::text, 'id', ${String(conversationId)}::text),
      ${`chat:${conversationId}`}::text, 'c:' || ${messageId}::bigint || ':' || d.id, ${def.ttlSec}::int, now()
    from users u join staff_devices d on d.user_id = u.id and d.mode = 'staff' and ${RECEIVES}
    where u.id = any(${pgArray([...new Set(userIds)])}::int[]) and u.active
    on conflict (dedupe_key) do nothing`);
  return res.rowCount ?? 0;
}
