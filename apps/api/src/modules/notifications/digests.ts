/**
 * Scheduled producers. Every one is idempotent through dedupe keys (a restart, a second tick or a new job instance
 * never sends twice) and best-effort (an error is logged, never fails the caller).
 *
 * dailyNotifications — run by the monthly-billing job once per center per Cairo day, right after billing, on the
 * job's own short-lived pool:
 *   - `billing.monthly_ran` (months billed > 0) to report:finance, key monthly-billing:<date>;
 *   - `dues.overdue_digest` (students with overdue money, how many and how much) to the money audience,
 *     key overdue-digest:<date>;
 *   - catch-up `attendance.not_taken` for yesterday's sessions (centers nobody had open when the sweep ran), same
 *     keys as the sweep (att-missing:<sessionId>);
 *   - retention: notifications older than NOTIF_LIMITS.retentionDays, then notifications nobody received (older than a
 *     day; announcements stay in the history), deleted in batches of RETENTION_BATCH.
 *
 * deliverNotTaken — «attendance not taken»: sessions still `scheduled` without attendance 15 minutes after their end
 * (Cairo time), to the session's / group's teacher and the `attendance:mark` holders who are not teacher-limited.
 * ONE statement for every due session of the center.
 */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { NOTIF_LIMITS, addDays } from '@ecms/shared';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { TEACHER_LIMITED_SQL, expandPerms } from './audience.js';
import { publish } from './bus.js';
import { deliver, toItem, type Delivery } from './deliver.js';
import { MONEY_PERMS } from './events.js';

const log = new Logger('Notifications');

export const RETENTION_BATCH = 5000;
/** a center's retention never runs longer than this many batches per day */
const RETENTION_MAX_BATCHES = 200;
/** a session counts as «not taken» this long after its end */
export const NOT_TAKEN_AFTER = '15 minutes';

export type NotTakenWindow = { recent: true } | { date: string };

type Row = Parameters<typeof toItem>[0] & { userId: number };

/** Insert the «attendance not taken» notifications due now (or for one past date) with their receipts. */
export async function deliverNotTaken(conn: TenantConn, window: NotTakenWindow): Promise<Delivery[]> {
  const when: SQL = 'date' in window
    ? sql`x.date = ${window.date}::date`
    : sql`x.date between (now() at time zone 'Africa/Cairo')::date - 1 and (now() at time zone 'Africa/Cairo')::date
        and ((x.date + x.end_time) at time zone 'Africa/Cairo') > now() - interval '24 hours'`;
  const list = await rows<Row>(conn, sql`
    with due as (
      select x.id as session_id, x.group_id, x.date, to_char(x.start_time, 'HH24:MI') as start_time,
        to_char(x.end_time, 'HH24:MI') as end_time, g.name as group_name, g.teacher_id as g_teacher, x.teacher_id as s_teacher
      from class_sessions x join groups g on g.id = x.group_id
      where x.state = 'scheduled' and x.attendance_taken_at is null and ${when}
        and ((x.date + x.end_time) at time zone 'Africa/Cairo') + ${NOT_TAKEN_AFTER}::interval <= now()
        and not exists (select 1 from notifications n where n.dedupe_key = 'att-missing:' || x.id)
    ),
    rcpt as materialized (
      select d.session_id, u.id as user_id
      from due d join users u on u.active and (
        u.teacher_id in (d.g_teacher, d.s_teacher)
        or ((u.is_owner or exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
              where ur.user_id = u.id and r.permissions && ${pgArray(expandPerms(['attendance:mark']))}::text[]))
            and not ${TEACHER_LIMITED_SQL}))
      where not exists (select 1 from user_settings us
        where us.user_id = u.id and us.notification_prefs -> 'muted' @> jsonb_build_array('attendance'::text))
    ),
    n as (
      insert into notifications (kind, category, severity, params, link, ref, dedupe_key)
      select 'attendance.not_taken', 'attendance', 'warning',
        jsonb_build_object('sessionId', d.session_id, 'groupId', d.group_id, 'groupName', d.group_name, 'date', d.date,
          'startTime', d.start_time, 'endTime', d.end_time),
        '/attendance/' || d.session_id, jsonb_build_object('sessionId', d.session_id, 'groupId', d.group_id), 'att-missing:' || d.session_id
      from due d
      where exists (select 1 from rcpt where rcpt.session_id = d.session_id)
      on conflict (dedupe_key) where dedupe_key is not null do nothing
      returning id, kind, category, severity, params, title, body, link, created_at, (ref ->> 'sessionId')::int as session_id
    ),
    r as (
      insert into notification_receipts (user_id, notification_id, category)
      select rcpt.user_id, n.id, 'attendance' from n join rcpt on rcpt.session_id = n.session_id
      on conflict do nothing
      returning user_id, notification_id
    )
    select r.user_id as "userId", n.id, n.kind, n.category, n.severity, n.params, n.title, n.body, n.link, n.created_at as "createdAt"
    from r join n on n.id = r.notification_id`);
  const items = new Map<number, ReturnType<typeof toItem>>();
  return list.map((r) => {
    let item = items.get(Number(r.id));
    if (!item) items.set(Number(r.id), (item = toItem(r)));
    return { userId: r.userId, item };
  });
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
  const orphans = await purge(conn, sql`n.created_at < now() - interval '1 day' and n.kind <> 'announcement'
    and not exists (select 1 from notification_receipts r where r.notification_id = n.id)`);
  return { old, orphans };
}

export interface DailyResult {
  monthlyRan: number;
  overdueDigest: number;
  notTaken: number;
  purged: number;
}

/** The daily pass of one center (see the file comment). Never throws. */
export async function dailyNotifications(db: TenantDb, tenant: TenantRecord, asOf: string, o: { billed: number }): Promise<DailyResult> {
  const out: DailyResult = { monthlyRan: 0, overdueDigest: 0, notTaken: 0, purged: 0 };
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
  await step('attendance not taken (yesterday)', async () => {
    const d = await deliverNotTaken(conn, { date: addDays(asOf, -1) });
    publish(tenant.id, d);
    out.notTaken = d.length;
  });
  await step('retention', async () => {
    const r = await purgeNotifications(conn);
    out.purged = r.old + r.orphans;
  });
  return out;
}
