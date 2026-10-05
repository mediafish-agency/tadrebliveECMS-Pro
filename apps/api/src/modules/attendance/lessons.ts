/**
 * Lesson numbers («رقم الحصة»): the same lesson attended in another group counts as attended.
 *
 * Equivalent groups share the group teacher, subject and grade (groups.teacher_id, not a session substitute). The teacher
 * numbers each session; sessions with the same number in equivalent groups are the same lesson. A member's own session
 * is COVERED when they were present / late in another equivalent group's session of that lesson within 90 days (their
 * own present / late / excused mark wins) — the SQL function ecms_covered_by (tenant migration 0004) is the one rule,
 * used here, by the session cards, the reminders, the dashboard and the attendance model. Derived, never stored; no
 * billing change (a visit stays free).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { CoveredBy, SessionLessonRequest, SessionLessonResponse } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { audit } from '../billing/ledger.js';
import { one, rows } from '../billing/sql.js';
import { teacherFilter } from './session-cards.js';
import { sessionCancelled, sessionNotFound } from './settlement.js';

/** In a teacher-limited user's scope (aliases x = class_sessions, g = groups): own group or substitute; null = all. */
const inScope = (teacherId: number | null): SQL => (teacherId === null ? sql`true` : sql`(g.teacher_id = ${teacherId} or x.teacher_id = ${teacherId})`);

type CoverageRow = Omit<CoveredBy, 'hidden'> & { studentId: number; inScope: boolean };

function mask(r: CoverageRow): { studentId: number; coveredBy: CoveredBy } {
  const { studentId, inScope: visible, ...rest } = r;
  return {
    studentId,
    coveredBy: visible ? { ...rest, hidden: false } : { ...rest, sessionId: null, groupName: null, hidden: true },
  };
}

/**
 * The members of the session's group (active enrollment on its date: the sheet's member rule) whose session is covered
 * by another group's session of the same lesson, with that session (masked outside a teacher's scope).
 */
export async function sessionCoverage(
  conn: TenantConn, sessionId: number, teacherId: number | null,
): Promise<{ studentId: number; coveredBy: CoveredBy }[]> {
  const list = await rows<CoverageRow>(conn, sql`
    with y as (select id, group_id, date, lesson_no from class_sessions where id = ${sessionId}),
    members as (
      select e.student_id, ecms_covered_by(e.student_id, y.id) as covering
      from y join enrollments e on e.group_id = y.group_id and e.state = 'active'
        and e.start_date <= y.date and (e.end_date is null or e.end_date >= y.date)
      where y.lesson_no is not null
    )
    select m.student_id as "studentId", x.id as "sessionId", g.name as "groupName", x.date,
      to_char(x.start_time, 'HH24:MI') as "startTime", x.lesson_no as "lessonNo", ${inScope(teacherId)} as "inScope"
    from members m
    join class_sessions x on x.id = m.covering
    join groups g on g.id = x.group_id
    order by m.student_id`);
  return list.map(mask);
}

/**
 * Suggested number for a session without one: the number an equivalent group already gave its session at the same
 * position in the same Saturday–Friday week (the most used one when they differ); otherwise this group's last number
 * (the latest numbered session before this one) + 1; null when there is nothing to go on or the session has a number.
 */
export async function suggestLessonNo(conn: TenantConn, sessionId: number): Promise<number | null> {
  const r = await one<{ lessonNo: number | null; fromPeers: number | null; next: number | null }>(conn, sql`
    with y as (
      select s.id, s.group_id, s.date, s.start_time, s.lesson_no, g.teacher_id, g.subject_id, g.grade_id,
        s.date - ((extract(dow from s.date)::int + 1) % 7) as week_start
      from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId}
    ),
    pos as (
      select count(*)::int as n from class_sessions s, y
      where s.group_id = y.group_id and s.state <> 'cancelled' and s.date between y.week_start and y.week_start + 6
        and (s.date, s.start_time, s.id) <= (y.date, y.start_time, y.id)
    ),
    peers as (
      select x.lesson_no, row_number() over (partition by x.group_id order by x.date, x.start_time, x.id)::int as n
      from y join groups gx on gx.teacher_id = y.teacher_id and gx.subject_id = y.subject_id and gx.grade_id = y.grade_id
        and gx.id <> y.group_id
      join class_sessions x on x.group_id = gx.id and x.state <> 'cancelled' and x.date between y.week_start and y.week_start + 6
    )
    select y.lesson_no as "lessonNo",
      (select p.lesson_no from peers p, pos where p.n = pos.n and p.lesson_no is not null
        group by p.lesson_no order by count(*) desc, p.lesson_no limit 1) as "fromPeers",
      (select s.lesson_no + 1 from class_sessions s
        where s.group_id = y.group_id and s.id <> y.id and s.lesson_no is not null and (s.date, s.start_time) < (y.date, y.start_time)
        order by s.date desc, s.start_time desc limit 1) as "next"
    from y`);
  if (!r || r.lessonNo !== null) return null;
  return r.fromPeers ?? r.next ?? null;
}

/**
 * PATCH /api/sessions/:id/lesson — set (or clear, null) the session's lesson number and, when given, its title. Same
 * access as marking the sheet (attendance:mark and the teacher scope: 404 outside it); a cancelled session refuses
 * (409). Audited like a session edit. Returns the new values, the suggestion now and the sheet's coverage.
 */
export async function setSessionLesson(
  tx: TenantConn, sessionId: number, input: SessionLessonRequest, teacherId: number | null,
  actor: { userId: number | null; ip: string | null },
): Promise<SessionLessonResponse> {
  const s = await one<{ id: number; state: string; lessonNo: number | null; topic: string | null }>(tx, sql`
    select s.id, s.state, s.lesson_no as "lessonNo", s.topic
    from class_sessions s join groups g on g.id = s.group_id
    where s.id = ${sessionId} and ${teacherFilter(teacherId)}
    for update of s`);
  if (!s) throw sessionNotFound();
  if (s.state === 'cancelled') throw sessionCancelled();
  const topic = input.topic === undefined ? s.topic : (input.topic?.trim() || null);
  if (input.lessonNo !== s.lessonNo || topic !== s.topic) {
    await tx.execute(sql`update class_sessions set lesson_no = ${input.lessonNo}::smallint, topic = ${topic} where id = ${s.id}`);
    const changes: Record<string, [unknown, unknown]> = {};
    if (input.lessonNo !== s.lessonNo) changes['lessonNo'] = [s.lessonNo, input.lessonNo];
    if (topic !== s.topic) changes['topic'] = [s.topic, topic];
    await audit(tx, { userId: actor.userId, model: 'session', recordId: s.id, action: 'update', changes, ip: actor.ip });
  }
  const [suggestedLessonNo, coverage] = await Promise.all([suggestLessonNo(tx, s.id), sessionCoverage(tx, s.id, teacherId)]);
  return { lessonNo: input.lessonNo, topic, suggestedLessonNo, coverage };
}
