/**
 * The portal's push producers (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9 «Portal producers»; @ecms/shared PORTAL_PUSH_KINDS).
 * An event — a student marked absent or late, a check-in at the kiosk, an exam's results published, a session cancelled
 * or moved, a payment recorded — writes, IN the producer's transaction (hooks.ts: a savepoint of it), ONE statement:
 *   1. the students it is about, narrowed by kind (late: still `late` on that session; arrived: present or late; the
 *      results: those with a result; a session: its group's members on its date; absent: the sweep's own list);
 *   2. the identities that FOLLOW each student now — the access rule of portal/data/access.service.ts read backwards
 *      (students.guardian_phone while allow_guardians, students.phone while allow_students, portal_contacts; the student
 *      active and of an allowed status; minus portal_blocks) — phone identities only, active, the CURRENT privacy notice
 *      accepted (a code identity follows nobody: it studies);
 *   3. one `portal_notifications` row per (identity, student) — `params` ids and dates only, `dedupe_key`
 *      `<kind>:<…ids>:<student>` (a producer that runs twice writes once);
 *   4. one `push_outbox` row per such notification × the identity's live, push-enabled app devices — only where the
 *      identity's PortalPushPrefs switch of that kind is on (`arrived` off by default) — due at the event's time (late:
 *      the mark + 5 minutes) moved past the quiet hours (22:00–07:00 Cairo → 07:00).
 * Only while the portal is OPEN for the center (portal-state.ts) — and the caller (hooks.ts) runs nothing unless
 * `apps.push` is on and the center listed. Everything is re-checked at send (push-drain.ts).
 * The absences: the attendance sweep (every 5 minutes, the centers in use) asks portalAbsencesDue() — the taken
 * sessions that ended 15 minutes ago or more (≤ 24 h), absent students not covered by the same lesson in another group.
 */
import { sql, type SQL } from 'drizzle-orm';
import { PORTAL_PRIVACY_NOTICE, PORTAL_PUSH_KINDS, portalPushKindShown, portalPushPrefs, type PortalNotifParams, type PortalPushKind } from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { portalState } from '../../portal/portal-state.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { SESSION_OVER_AFTER } from '../notifications/digests.js';
import { membersOn } from '../marks/roster.js';
import type { PortalPushEvent } from './hooks.js';
import { quietSql } from './push-outbox.js';

export interface PortalEventResult {
  notifications: number;
  queued: number;
}

/** The students of an event, narrowed by kind (step 1 of the module comment). */
export async function eventStudents(conn: TenantConn, kind: PortalPushKind, params: PortalNotifParams, given: readonly number[]): Promise<number[]> {
  const ids = [...new Set(given.filter((x) => Number.isInteger(x) && x > 0))];
  const session = params.sessionId ?? null;
  switch (kind) {
    case 'attendance.late':
    case 'attendance.arrived': {
      if (!session || !ids.length) return [];
      const statuses = kind === 'attendance.late' ? ['late'] : ['present', 'late'];
      return (await rows<{ id: number }>(conn, sql`select a.student_id as id from attendance a
        where a.session_id = ${session}::int and a.student_id = any(${pgArray(ids)}::int[]) and a.status = any(${pgArray(statuses)}::text[])
        order by a.student_id`)).map((r) => r.id);
    }
    case 'exam.results_published':
      if (!params.examId) return [];
      return (await rows<{ id: number }>(conn, sql`select distinct r.student_id as id from exam_results r
        where r.exam_id = ${params.examId}::int and (r.score is not null or r.absent) order by 1`)).map((r) => r.id);
    case 'session.cancelled':
    case 'session.moved': {
      if (!session) return [];
      const s = await one<{ groupId: number; date: string }>(conn, sql`select group_id as "groupId", to_char(date, 'YYYY-MM-DD') as date from class_sessions where id = ${session}::int`);
      if (!s) return [];
      // a moved session: its members on the day it was planned (`params.date`) and on the new one
      const days = [...new Set([s.date, ...(params.date ? [params.date] : [])])];
      const parts = days.map((d) => membersOn(s.groupId, d));
      return (await rows<{ id: number }>(conn, sql`select distinct m.student_id as id from (${sql.join(parts, sql` union `)}) m order by 1`)).map((r) => r.id);
    }
    default:
      return ids;
  }
}

/**
 * A portal device whose sign-in is still live (alias `d`): its family has a live refresh row — a phone not opened past the
 * sliding expiry (60 days) is signed out even before its absolute cap, and gets no push (P8-Q; the guard's own rule).
 */
export const PORTAL_FAMILY_LIVE = sql`exists (select 1 from portal_sessions fs_live where fs_live.family_id = d.family_id
  and fs_live.identity_id = d.identity_id and fs_live.revoked_at is null and fs_live.expires_at > now())`;

/** Steps 2–4 for the given students (see the module comment). */
async function writeRows(conn: TenantConn, kind: PortalPushKind, params: PortalNotifParams, key: string, studentIds: readonly number[], dueAt: Date | null): Promise<PortalEventResult> {
  if (!studentIds.length) return { notifications: 0, queued: 0 };
  const def = PORTAL_PUSH_KINDS[kind];
  const pref = def.pref;
  const prefDefault = portalPushPrefs({})[pref];
  const due: SQL = dueAt ? sql`${dueAt.toISOString()}::timestamptz` : sql`now()`;
  const r = await one<{ notifications: number; queued: number }>(conn, sql`
    with ps as (select allow_guardians, allow_students, allowed_statuses from portal_settings where id = 1),
    s as (select unnest(${pgArray([...studentIds])}::int[]) as student_id),
    f as (
      select st.id as student_id, st.guardian_phone as phone from s join students st on st.id = s.student_id cross join ps
        where ps.allow_guardians and st.guardian_phone is not null
      union
      select st.id, st.phone from s join students st on st.id = s.student_id cross join ps where ps.allow_students and st.phone is not null
      union
      select c.student_id, c.phone_e164 from s join portal_contacts c on c.student_id = s.student_id
    ),
    fs as (
      select distinct f.student_id, i.id as identity_id, i.push_prefs
      from f join students st on st.id = f.student_id cross join ps
      join portal_identities i on i.phone_e164 = f.phone and i.kind = 'phone' and i.status = 'active'
        and i.accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}::int
      where st.active and st.status = any(ps.allowed_statuses)
        and not exists (select 1 from portal_blocks b where b.phone_e164 = f.phone and b.student_id = f.student_id)
    ),
    n as (
      insert into portal_notifications (identity_id, student_id, kind, params, dedupe_key)
      select fs.identity_id, fs.student_id, ${kind}::text, ${JSON.stringify(params)}::jsonb, ${key}::text || ':' || fs.student_id from fs
      on conflict (identity_id, dedupe_key) where dedupe_key is not null do nothing
      returning id, identity_id, student_id
    ),
    q as (
      insert into push_outbox (target, device_id, kind, data, dedupe_key, ttl_sec, due_at)
      select 'portal', d.id, ${kind}::text,
        jsonb_build_object('v', '1', 'k', ${kind}::text, 'r', ${def.route}::text, 'id', n.id::text, 'sid', n.student_id::text),
        'p:' || n.id || ':' || d.id, ${def.ttlSec}::int, ${quietSql(due)}
      from n join fs on fs.identity_id = n.identity_id and fs.student_id = n.student_id
      join portal_devices d on d.identity_id = n.identity_id
        and d.revoked_at is null and d.hard_expires_at > now() and d.push_token is not null and d.push_enabled
        and ${PORTAL_FAMILY_LIVE}
      where coalesce((fs.push_prefs ->> ${pref}::text)::boolean, ${prefDefault}::boolean)
      on conflict (dedupe_key) do nothing
      returning 1
    )
    select (select count(*) from n)::int as notifications, (select count(*) from q)::int as queued`);
  return { notifications: r?.notifications ?? 0, queued: r?.queued ?? 0 };
}

/** One portal event (hooks.ts portalPushEvent → here, in a savepoint). Nothing while the portal is not open. */
export async function writePortalEvent(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>, ev: PortalPushEvent): Promise<PortalEventResult> {
  const st = await portalState(conn, tenant);
  // a section the center hides (or money while `showMoney` is off) is never told (P8-Q)
  if (!st.open || !st.settings || !portalPushKindShown(ev.kind, st.settings)) return { notifications: 0, queued: 0 };
  const students = await eventStudents(conn, ev.kind, ev.params, ev.studentIds);
  return writeRows(conn, ev.kind, ev.params, ev.key, students, ev.dueAt ?? null);
}

/**
 * The attendance sweep's absences (see the module comment): one `attendance.absent` event per due session, its absent
 * students (not covered by the same lesson elsewhere, not yet told). Resolves the totals. `sessionIds` limits it (tests).
 */
export async function portalAbsencesDue(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>, o: { sessionIds?: readonly number[] } = {}): Promise<PortalEventResult> {
  const st = await portalState(conn, tenant);
  if (!st.open || !st.settings || !portalPushKindShown('attendance.absent', st.settings)) return { notifications: 0, queued: 0 };
  const only = o.sessionIds ? sql`and x.id = any(${pgArray(o.sessionIds)}::int[])` : sql``;
  const due = await rows<{ sessionId: number; groupId: number; date: string; students: number[] }>(conn, sql`
    select x.id as "sessionId", x.group_id as "groupId", to_char(x.date, 'YYYY-MM-DD') as date, array_agg(a.student_id order by a.student_id) as students
    from class_sessions x join attendance a on a.session_id = x.id and a.status = 'absent'
    where x.state <> 'cancelled' and x.attendance_taken_at is not null
      and x.date between (now() at time zone 'Africa/Cairo')::date - 1 and (now() at time zone 'Africa/Cairo')::date
      and ((x.date + x.end_time) at time zone 'Africa/Cairo') > now() - interval '24 hours'
      and ((x.date + x.end_time) at time zone 'Africa/Cairo') + ${SESSION_OVER_AFTER}::interval <= now()
      and ecms_covered_by(a.student_id, x.id) is null
      and not exists (select 1 from portal_notifications pn where pn.dedupe_key = 'attendance.absent:' || x.id || ':' || a.student_id)
      ${only}
    group by x.id, x.group_id, x.date`);
  const total: PortalEventResult = { notifications: 0, queued: 0 };
  for (const s of due) {
    const r = await writeRows(conn, 'attendance.absent', { sessionId: s.sessionId, groupId: s.groupId, date: s.date }, `attendance.absent:${s.sessionId}`, s.students, null);
    total.notifications += r.notifications;
    total.queued += r.queued;
  }
  return total;
}

