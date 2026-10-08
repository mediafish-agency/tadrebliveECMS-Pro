/**
 * Scheduled producers. Every one is idempotent through dedupe keys (a restart, a second tick or a new job instance
 * never sends twice) and best-effort (an error is logged, never fails the caller).
 *
 * dailyNotifications — run by the monthly-billing job once per center per Cairo day, right after billing, on the
 * job's own short-lived pool:
 *   - `billing.monthly_ran` (months billed > 0) to report:finance, key monthly-billing:<date>;
 *   - `dues.overdue_digest` (students with overdue money, how many and how much) to the money audience,
 *     key overdue-digest:<date>;
 *   - catch-up of yesterday's session digests (centers nobody had open when the sweep ran), same keys as the sweep;
 *   - retention: notifications older than NOTIF_LIMITS.retentionDays, then notifications nobody received (older than a
 *     day; announcements and rows with a dedupe key stay until the retention, so a key is never re-armed), deleted in
 *     batches of RETENTION_BATCH.
 *
 * deliverSessionDigest — once a session is over (15 minutes after its end, Cairo time), ONE statement per kind for
 * every due session of the center:
 *   - `attendance.not_taken`: still `scheduled`, the sheet never saved — to the session's / group's teacher and the
 *     `attendance:mark` holders who are not teacher-limited; key att-missing:<sessionId>; `params.marked` = students
 *     already checked in at the reception or the kiosk (those never mark the session taken) — reserved: the web does not
 *     show it yet;
 *   - `attendance.absences`: attendance taken, with absent students NOT covered by the same lesson in another group
 *     (ecms_covered_by) — the final sheet, not the first autosave — to the session's / group's teacher and the
 *     `reminder:send` holders who are not teacher-limited; key absences:<sessionId>.
 *   Every due session gets its own row (its dedupe key: never reported twice). A user concerned by ONE of them gets
 *   that row; a user concerned by several gets ONE summary per run instead (`params.count` = how many sessions,
 *   link /attendance) — an admin never receives twenty notifications at once.
 */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NOTIF_KINDS, NOTIF_LIMITS, addDays } from '@ecms/shared';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { TEACHER_LIMITED_SQL, expandPerms } from './audience.js';
import { publish } from './bus.js';
import { deliver, toDeliveries, type DeliveredRow, type Delivery } from './deliver.js';
import { MONEY_PERMS } from './events.js';

const log = new Logger('Notifications');

export const RETENTION_BATCH = 5000;
/** a center's retention never runs longer than this many batches per day */
const RETENTION_MAX_BATCHES = 200;
/** a session is over (its digests are due) this long after its end */
export const SESSION_OVER_AFTER = '15 minutes';

export type SessionWindow = { recent: true } | { date: string };
export type SessionDigestKind = 'attendance.not_taken' | 'attendance.absences';

const DIGEST: Record<SessionDigestKind, { key: string; perm: string; where: SQL; count: SQL | null }> = {
  'attendance.not_taken': {
    key: 'att-missing:', perm: 'attendance:mark', where: sql`x.state = 'scheduled' and x.attendance_taken_at is null`, count: null,
  },
  'attendance.absences': {
    key: 'absences:', perm: 'reminder:send', where: sql`x.state <> 'cancelled' and x.attendance_taken_at is not null`,
    count: sql`(select count(*)::int from attendance a where a.session_id = x.id and a.status = 'absent' and ecms_covered_by(a.student_id, x.id) is null)`,
  },
};

/**
 * Deliver one digest kind for the sessions that are over: recent (ended in the last 24 h) for the sweep, or one past
 * date for the daily catch-up. `sessionIds` limits it to some sessions (tests on a shared database).
 */
export async function deliverSessionDigest(
  conn: TenantConn, kind: SessionDigestKind, window: SessionWindow, o: { sessionIds?: readonly number[] } = {},
): Promise<Delivery[]> {
  const d = DIGEST[kind];
  const severity = NOTIF_KINDS[kind].severity;
  const when: SQL = 'date' in window
    ? sql`x.date = ${window.date}::date`
    : sql`x.date between (now() at time zone 'Africa/Cairo')::date - 1 and (now() at time zone 'Africa/Cairo')::date
        and ((x.date + x.end_time) at time zone 'Africa/Cairo') > now() - interval '24 hours'`;
  const only = o.sessionIds ? sql`and x.id = any(${pgArray(o.sessionIds)}::int[])` : sql``;
  const count = d.count ?? sql`null::int`;
  const list = await rows<DeliveredRow>(conn, sql`
    with due0 as (
      select x.id as session_id, x.group_id, x.date, to_char(x.start_time, 'HH24:MI') as start_time,
        to_char(x.end_time, 'HH24:MI') as end_time, g.name as group_name, g.teacher_id as g_teacher, x.teacher_id as s_teacher,
        ${count} as absent,
        -- students already checked in at the reception (a check-in never marks the session taken)
        ${d.count ? sql`null::int` : sql`(select count(*)::int from attendance a where a.session_id = x.id)`} as marked
      from class_sessions x join groups g on g.id = x.group_id
      where ${d.where} and ${when} ${only}
        and ((x.date + x.end_time) at time zone 'Africa/Cairo') + ${SESSION_OVER_AFTER}::interval <= now()
        and not exists (select 1 from notifications n where n.dedupe_key = ${d.key}::text || x.id)
    ),
    due as (select * from due0 where ${d.count ? sql`absent > 0` : sql`true`}),
    rcpt as materialized (
      select d.session_id, u.id as user_id
      from due d join users u on u.active and (
        u.teacher_id in (d.g_teacher, d.s_teacher)
        or ((u.is_owner or exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
              where ur.user_id = u.id and r.permissions && ${pgArray(expandPerms([d.perm]))}::text[]))
            and not ${TEACHER_LIMITED_SQL}))
      where not exists (select 1 from user_settings us
        where us.user_id = u.id and us.notification_prefs -> 'muted' @> jsonb_build_array('attendance'::text))
    ),
    n as (
      insert into notifications (kind, category, severity, params, link, ref, dedupe_key)
      select ${kind}::text, 'attendance', ${severity}::text,
        jsonb_build_object('sessionId', d.session_id, 'groupId', d.group_id, 'groupName', d.group_name, 'date', d.date,
          'startTime', d.start_time) || ${d.count ? sql`jsonb_build_object('count', d.absent)` : sql`jsonb_build_object('endTime', d.end_time, 'marked', d.marked)`},
        '/attendance/' || d.session_id, jsonb_build_object('sessionId', d.session_id, 'groupId', d.group_id), ${d.key}::text || d.session_id
      from due d
      where exists (select 1 from rcpt where rcpt.session_id = d.session_id)
      on conflict (dedupe_key) where dedupe_key is not null do nothing
      returning id, kind, category, severity, params, title, body, link, created_at, (ref ->> 'sessionId')::int as session_id
    ),
    per_user as (
      select rcpt.user_id, count(*)::int as cnt, min(n.id) as only_id
      from n join rcpt on rcpt.session_id = n.session_id group by rcpt.user_id
    ),
    summary as (
      insert into notifications (kind, category, severity, params, link, ref)
      select ${kind}::text, 'attendance', ${severity}::text, jsonb_build_object('count', c.cnt), '/attendance', jsonb_build_object('summary', true)
      from (select distinct cnt from per_user where cnt > 1) c
      returning id, kind, category, severity, params, title, body, link, created_at, (params ->> 'count')::int as cnt
    ),
    r as (
      insert into notification_receipts (user_id, notification_id, category)
      select p.user_id, case when p.cnt = 1 then p.only_id else s.id end, 'attendance'
      from per_user p left join summary s on s.cnt = p.cnt
      on conflict do nothing
      returning user_id, notification_id
    ),
    items as (
      select id, kind, category, severity, params, title, body, link, created_at from n
      union all select id, kind, category, severity, params, title, body, link, created_at from summary
    )
    select r.user_id as "userId", i.id, i.kind, i.category, i.severity, i.params, i.title, i.body, i.link, i.created_at as "createdAt"
    from r join items i on i.id = r.notification_id`);
  return toDeliveries(list);
}

/** Both session digests (not taken, absences) for a window; returns the deliveries. */
export async function deliverSessionDigests(conn: TenantConn, window: SessionWindow, o: { sessionIds?: readonly number[] } = {}): Promise<Delivery[]> {
  return [
    ...(await deliverSessionDigest(conn, 'attendance.not_taken', window, o)),
    ...(await deliverSessionDigest(conn, 'attendance.absences', window, o)),
  ];
}

/** Delete in batches until a batch comes back short. Returns how many rows went. */
async function purge(conn: TenantConn, which: SQL): Promise<number> {
  let total = 0;
  for (let i = 0; i < RETENTION_MAX_BATCHES; i++) {
    const res = await conn.execute(sql`
      with d as (select n.id from notifications n where ${which} order by n.id limit ${RETENTION_BATCH})
      delete from notifications t using d where t.id = d.id`);
    const n = res.rowCount ?? 0;
    total += n;
    if (n < RETENTION_BATCH) break;
  }
  return total;
}

/** Retention: old notifications (receipts cascade), then notifications nobody holds any more. */
export async function purgeNotifications(conn: TenantConn): Promise<{ old: number; orphans: number }> {
  const old = await purge(conn, sql`n.created_at < now() - make_interval(days => ${NOTIF_LIMITS.retentionDays})`);
  // a row with a dedupe key stays until the retention even when nobody holds it: deleting it would re-arm its key
  const orphans = await purge(conn, sql`n.created_at < now() - interval '1 day' and n.kind <> 'announcement' and n.dedupe_key is null
    and not exists (select 1 from notification_receipts r where r.notification_id = n.id)`);
  return { old, orphans };
}

export interface DailyResult {
  monthlyRan: number;
  overdueDigest: number;
  /** receipts of yesterday's session digests (not taken, absences) */
  sessions: number;
  purged: number;
}

/** The daily pass of one center (see the file comment). Never throws. */
export async function dailyNotifications(db: TenantDb, tenant: TenantRecord, asOf: string, o: { billed: number }): Promise<DailyResult> {
  const out: DailyResult = { monthlyRan: 0, overdueDigest: 0, sessions: 0, purged: 0 };
  const conn = db as unknown as TenantConn;
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      log.warn(`daily notifications (${tenant.slug}) ${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  if (o.billed > 0) {
    await step('monthly billing', async () => {
      const d = await deliver(conn, {
        kind: 'billing.monthly_ran', params: { count: o.billed, month: asOf.slice(0, 7) }, link: '/m/installment',
        ref: { date: asOf }, audience: { perms: ['report:finance'] }, dedupeKey: `monthly-billing:${asOf}`,
      }, null);
      publish(tenant.id, d);
      out.monthlyRan = d.length;
    });
  }
  await step('overdue digest', async () => {
    const r = await one<{ n: number; amount: number }>(conn, sql`
      select count(*)::int as n, coalesce(sum(overdue), 0)::float8 as amount from student_balances where overdue > 0`);
    if (!r?.n) return;
    const d = await deliver(conn, {
      kind: 'dues.overdue_digest', params: { count: r.n, amount: r.amount }, link: '/reminders?tab=due&scope=overdue',
      ref: { date: asOf }, audience: { perms: MONEY_PERMS }, dedupeKey: `overdue-digest:${asOf}`,
    }, null);
    publish(tenant.id, d);
    out.overdueDigest = d.length;
  });
  await step('session digests (yesterday)', async () => {
    const d = await deliverSessionDigests(conn, { date: addDays(asOf, -1) });
    publish(tenant.id, d);
    out.sessions = d.length;
  });
  await step('retention', async () => {
    const r = await purgeNotifications(conn);
    out.purged = r.old + r.orphans;
  });
  return out;
}
