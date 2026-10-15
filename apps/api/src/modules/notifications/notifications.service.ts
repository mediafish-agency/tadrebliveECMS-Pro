/**
 * The current user's notifications (own receipts only): list / poll / read / delete, the stream's opening state
 * (hello + replay), and the menu badge counts. Plain functions over a connection: the controllers pass tdb().
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  NOTIF_LIMITS, cairoToday, canReadChat, canSeeBalances, isTeacherLimited, userCan,
  type NavBadges, type NotifCategory, type NotificationItem, type NotificationPage, type NotificationPoll,
} from '@ecms/shared';
import type { AuthUser } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { teacherFilter } from '../attendance/session-cards.js';
import { ensureTodayOnce } from '../groups/sessions.js';
import { TEACHER_LIMITED_SQL } from './audience.js';
import { cachedBadge } from './badge-cache.js';
import { toItem } from './deliver.js';
import { chatUnreadBadge } from '../../whatsapp/contracts.js';

type ItemRow = Parameters<typeof toItem>[0];

const ITEM_COLS = sql`n.id, n.kind, n.category, n.severity, n.params, n.title, n.body, n.link, n.created_at as "createdAt", r.read_at as "readAt"`;

function items(conn: TenantConn, userId: number, where: SQL, order: 'asc' | 'desc', limit: number): Promise<ItemRow[]> {
  return rows<ItemRow>(conn, sql`
    select ${ITEM_COLS}
    from notification_receipts r join notifications n on n.id = r.notification_id
    where r.user_id = ${userId} and ${where}
    order by r.notification_id ${order === 'asc' ? sql`asc` : sql`desc`}
    limit ${limit}`);
}

export async function unreadCount(conn: TenantConn, userId: number): Promise<number> {
  const r = await one<{ n: number }>(conn, sql`select count(*)::int as n from notification_receipts where user_id = ${userId} and read_at is null`);
  return r?.n ?? 0;
}

export interface ListQuery {
  before?: number;
  limit?: number;
  unread?: boolean;
  category?: NotifCategory;
}

/** Newest first, cursor = notification id. */
export async function listNotifications(conn: TenantConn, userId: number, q: ListQuery): Promise<NotificationPage> {
  const limit = Math.min(Math.max(q.limit ?? NOTIF_LIMITS.pageSize, 1), NOTIF_LIMITS.pageSizeMax);
  const where: SQL[] = [sql`true`];
  if (q.before) where.push(sql`r.notification_id < ${q.before}`);
  if (q.unread) where.push(sql`r.read_at is null`);
  if (q.category) where.push(sql`r.category = ${q.category}`);
  const list = await items(conn, userId, sql.join(where, sql` and `), 'desc', limit + 1);
  const unread = await unreadCount(conn, userId);
  const more = list.length > limit;
  const page = (more ? list.slice(0, limit) : list).map(toItem);
  return { items: page, nextBefore: more ? page[page.length - 1]!.id : null, unread };
}

/**
 * Notification ids are taken when the row is inserted but become visible at commit, so one with a smaller id can
 * appear after a bigger one was seen. A cursor (`after`, Last-Event-ID) therefore also returns the recent rows just
 * below it (last CURSOR_OVERLAP_SECONDS, at most CURSOR_OVERLAP_IDS ids back); the client de-duplicates by id.
 */
export const CURSOR_OVERLAP_SECONDS = 60;
export const CURSOR_OVERLAP_IDS = 200;

const afterCursor = (after: number): SQL => sql`(r.notification_id > ${after} or (r.notification_id > ${Math.max(after - CURSOR_OVERLAP_IDS, 0)}
  and n.created_at > now() - make_interval(secs => ${CURSOR_OVERLAP_SECONDS})))`;

const RECEIPTS = sql`notification_receipts r join notifications n on n.id = r.notification_id`;

/**
 * The fallback while the stream is down: items newer than `after` (with the cursor overlap), oldest first; with no
 * `after` (0), the newest page (still oldest first). `lastId` = the newest id returned (or `after` when none), so
 * the next poll continues exactly there; `unread` comes from the same statement (one snapshot).
 */
export async function pollNotifications(conn: TenantConn, userId: number, after: number): Promise<NotificationPoll> {
  const max = NOTIF_LIMITS.pageSizeMax;
  const page = after > 0
    ? sql`select ${ITEM_COLS} from ${RECEIPTS} where r.user_id = ${userId} and ${afterCursor(after)} order by r.notification_id asc limit ${max}`
    : sql`select ${ITEM_COLS} from ${RECEIPTS} where r.user_id = ${userId} order by r.notification_id desc limit ${max}`;
  const r = await one<{ unread: number; items: ItemRow[] | null }>(conn, sql`
    with page as (${page})
    select (select count(*)::int from notification_receipts where user_id = ${userId} and read_at is null) as unread,
      (select json_agg(page order by page.id) from page) as items`);
  const items = (r?.items ?? []).map(toItem);
  return { items, unread: r?.unread ?? 0, lastId: items.reduce((m, i) => Math.max(m, i.id), after) };
}

/**
 * A stream's opening, in ONE statement (one snapshot): the unread total, the newest notification id the user has
 * (0 = none) and — after a Last-Event-ID — what was missed (oldest first, with the cursor overlap, at most `limit`).
 */
export async function openingState(
  conn: TenantConn, userId: number, since: number | null, limit = 50,
): Promise<{ unread: number; lastId: number; missed: NotificationItem[] }> {
  const missed = since
    ? sql`select ${ITEM_COLS} from ${RECEIPTS} where r.user_id = ${userId} and ${afterCursor(since)} order by r.notification_id asc limit ${limit}`
    : sql`select ${ITEM_COLS} from ${RECEIPTS} where false`;
  const r = await one<{ unread: number; lastId: number; missed: ItemRow[] | null }>(conn, sql`
    with missed as (${missed})
    select (select count(*)::int from notification_receipts where user_id = ${userId} and read_at is null) as unread,
      coalesce((select max(notification_id) from notification_receipts where user_id = ${userId}), 0)::int8 as "lastId",
      (select json_agg(missed order by missed.id) from missed) as missed`);
  return { unread: r?.unread ?? 0, lastId: Number(r?.lastId ?? 0), missed: (r?.missed ?? []).map(toItem) };
}

/** Mark one read; null when the user has no such notification. */
export async function markRead(conn: TenantConn, userId: number, id: number): Promise<{ unread: number } | null> {
  const r = await one<{ found: boolean }>(conn, sql`
    with u as (
      update notification_receipts set read_at = now() where user_id = ${userId} and notification_id = ${id} and read_at is null returning 1
    )
    select exists (select 1 from notification_receipts where user_id = ${userId} and notification_id = ${id}) as found`);
  if (!r?.found) return null;
  return { unread: await unreadCount(conn, userId) };
}

export async function markAllRead(conn: TenantConn, userId: number, category?: NotifCategory): Promise<{ unread: number; changed: number }> {
  const res = await conn.execute(sql`
    update notification_receipts set read_at = now()
    where user_id = ${userId} and read_at is null ${category ? sql`and category = ${category}` : sql``}`);
  return { unread: await unreadCount(conn, userId), changed: res.rowCount ?? 0 };
}

/** Delete the user's receipt (the notification itself stays for its other recipients). */
export async function removeNotification(conn: TenantConn, userId: number, id: number): Promise<{ wasUnread: boolean } | null> {
  const r = await one<{ readAt: Date | null }>(conn, sql`
    delete from notification_receipts where user_id = ${userId} and notification_id = ${id} returning read_at as "readAt"`);
  return r ? { wasUnread: r.readAt === null } : null;
}

/* ------------------------------------------------------------------ menu badges */

/**
 * Menu badges the user may see: `unread` always; `overdueStudents` with canSeeBalances (never a teacher);
 * `attendancePending` with attendance:mark (a teacher counts their own sessions only). Center-level counts are cached
 * 30 s per center and scope (badge-cache.ts).
 */
export async function navBadges(conn: TenantConn, tenantId: number, user: AuthUser): Promise<NavBadges> {
  const out: NavBadges = { unread: await unreadCount(conn, user.id) };
  if (canSeeBalances(user)) {
    out.overdueStudents = await cachedBadge(tenantId, 'overdue', async () =>
      (await one<{ n: number }>(conn, sql`select count(*)::int as n from student_balances where overdue > 0`))?.n ?? 0);
  }
  if (userCan(user, 'attendance:mark')) {
    const teacherId = isTeacherLimited(user) ? (user.teacherId ?? -1) : null;
    out.attendancePending = await cachedBadge(tenantId, `att:${teacherId ?? 'all'}`, async () => {
      const today = cairoToday();
      await ensureTodayOnce(conn, tenantId, today);
      const r = await one<{ n: number }>(conn, sql`
        select count(*)::int as n from class_sessions s join groups g on g.id = s.group_id
        where s.date = ${today}::date and s.state <> 'cancelled' and s.attendance_taken_at is null
          and coalesce(s.starts_at, (s.date + s.start_time) at time zone 'Africa/Cairo') <= now()
          and ${teacherFilter(teacherId)}`);
      return r?.n ?? 0;
    });
  }
  // «طلبات الالتحاق» (Phase 3, A5): new website requests, for site-inquiry:read holders (never a teacher-limited user)
  if (userCan(user, 'site-inquiry:read') && !isTeacherLimited(user)) {
    out.inquiriesNew = await cachedBadge(tenantId, 'inquiries', async () =>
      (await one<{ n: number }>(conn, sql`select count(*)::int as n from site_inquiries where status = 'new'`))?.n ?? 0);
  }
  // «المحادثات» (Phase 5, C1's count through whatsapp/contracts.ts; null — no badge, no query — until C1 registers it)
  if (canReadChat(user)) {
    const chat = await chatUnreadBadge(conn, tenantId);
    if (chat !== null) out.chatUnread = chat;
  }
  return out;
}

/* ------------------------------------------------------------------ privacy */

/**
 * A user who became teacher-limited (roles changed) keeps no money notification: their money receipts are deleted
 * (they would never get new ones — audience.ts — and must not keep reading the old ones). `userIds` or every holder of
 * `roleId` (a role's edit). Returns how many receipts went.
 */
export async function dropHiddenReceipts(conn: TenantConn, who: { userIds: readonly number[] } | { roleId: number }): Promise<number> {
  const users = 'userIds' in who
    ? sql`u.id = any(${pgArray(who.userIds)}::int[])`
    : sql`exists (select 1 from user_roles x where x.user_id = u.id and x.role_id = ${who.roleId})`;
  const res = await conn.execute(sql`
    delete from notification_receipts r using users u
    where r.user_id = u.id and r.category = 'money' and ${users} and ${TEACHER_LIMITED_SQL}`);
  return res.rowCount ?? 0;
}
