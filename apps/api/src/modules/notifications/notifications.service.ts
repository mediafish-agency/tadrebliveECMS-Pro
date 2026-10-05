/**
 * The current user's notifications (own receipts only): list / poll / read / delete, the stream's opening state
 * (hello + replay), and the menu badge counts. Plain functions over a connection: the controllers pass tdb().
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  NOTIF_LIMITS, cairoToday, canSeeBalances, isTeacherLimited, userCan,
  type NavBadges, type NotifCategory, type NotificationItem, type NotificationPage, type NotificationPoll,
} from '@ecms/shared';
import type { AuthUser } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, rows } from '../billing/sql.js';
import { teacherFilter } from '../attendance/session-cards.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { cachedBadge } from './badge-cache.js';
import { toItem } from './deliver.js';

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
 * The fallback while the stream is down: items newer than `after`, oldest first. With no `after` (0), the newest
 * page (still oldest first). When more are waiting than a page holds, `lastId` is the last item returned (the next
 * poll continues from it); otherwise the newest id the user has.
 */
export async function pollNotifications(conn: TenantConn, userId: number, after: number): Promise<NotificationPoll> {
  const max = NOTIF_LIMITS.pageSizeMax;
  let list: ItemRow[];
  let truncated = false;
  if (after > 0) {
    list = await items(conn, userId, sql`r.notification_id > ${after}`, 'asc', max + 1);
    truncated = list.length > max;
    if (truncated) list = list.slice(0, max);
  } else {
    list = (await items(conn, userId, sql`true`, 'desc', max)).reverse();
  }
  const hello = await helloState(conn, userId);
  const out = list.map(toItem);
  return { items: out, unread: hello.unread, lastId: truncated ? out[out.length - 1]!.id : Math.max(after, hello.lastId) };
}

/** The stream's first event: unread total and the newest notification id the user has (0 = none). */
export async function helloState(conn: TenantConn, userId: number): Promise<{ unread: number; lastId: number }> {
  const r = await one<{ unread: number; lastId: number }>(conn, sql`
    select (select count(*)::int from notification_receipts where user_id = ${userId} and read_at is null) as unread,
      coalesce((select max(notification_id) from notification_receipts where user_id = ${userId}), 0)::int8 as "lastId"`);
  return { unread: r?.unread ?? 0, lastId: Number(r?.lastId ?? 0) };
}

/** What a reconnecting stream missed (after its Last-Event-ID), oldest first, at most `limit`. */
export async function missedSince(conn: TenantConn, userId: number, lastEventId: number, limit = 50): Promise<NotificationItem[]> {
  return (await items(conn, userId, sql`r.notification_id > ${lastEventId}`, 'asc', limit)).map(toItem);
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

/** Centers whose sessions for today were generated by this process (once per center per Cairo day). */
const ensured = new Map<number, string>();

async function ensureToday(conn: TenantConn, tenantId: number, today: string): Promise<void> {
  if (ensured.get(tenantId) === today) return;
  ensured.set(tenantId, today);
  try {
    await ensureSessionsForDate(conn, today);
  } catch {
    ensured.delete(tenantId); // try again next time; the count below still runs
  }
}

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
      await ensureToday(conn, tenantId, today);
      const r = await one<{ n: number }>(conn, sql`
        select count(*)::int as n from class_sessions s join groups g on g.id = s.group_id
        where s.date = ${today}::date and s.state <> 'cancelled' and s.attendance_taken_at is null
          and coalesce(s.starts_at, (s.date + s.start_time) at time zone 'Africa/Cairo') <= now()
          and ${teacherFilter(teacherId)}`);
      return r?.n ?? 0;
    });
  }
  return out;
}
