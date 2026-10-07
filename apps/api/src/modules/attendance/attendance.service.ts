/**
 * Attendance (كشف الحضور): day cards, the sheet of one session, the batched save, and taking a guest off the sheet.
 * Save = one transaction: the guest guard (guests.ts), a single INSERT … SELECT FROM unnest(...) ON CONFLICT DO UPDATE,
 * the session marked done, then per-session plan charges (create / reopen / cancel) and credit application.
 */
import { sql } from 'drizzle-orm';
import type { AttendanceMark, AttendanceSheet, AttendanceSheetRow, Lang, SaveAttendanceResponse, SessionCard } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { applyCredit, audit, lockStudents } from '../billing/ledger.js';
import { loadCenter, one, pgArray, rows, toIso } from '../billing/sql.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { notify, notifyBadges } from '../notifications/bus.js';
import { guestsJoined } from '../notifications/events.js';
import { classifyGuests, parallelSessions } from './guests.js';
import { sessionCoverage, suggestLessonNo } from './lessons.js';
import { sessionCards, teacherFilter, toCard } from './session-cards.js';
import { releaseMarkCharges, sessionCancelled, sessionNotFound as notFound, settleSessionCharges } from './settlement.js';

/** Cards for one day; missing sessions of active groups are generated first (idempotent). */
export async function dayCards(conn: TenantConn, date: string, teacherId: number | null, lang: Lang): Promise<SessionCard[]> {
  await ensureSessionsForDate(conn, date, teacherId);
  const cards = await sessionCards(conn, sql`s.date = ${date}::date and ${teacherFilter(teacherId)}`, lang);
  return cards.map(toCard);
}

/** What the user may see on the sheet besides the roster: phones / guardian (`student:read`), balances (canSeeBalances). */
export interface SheetVisibility {
  contacts: boolean;
  balances: boolean;
}

export async function attendanceSheet(
  conn: TenantConn, sessionId: number, teacherId: number | null, lang: Lang, see: SheetVisibility = { contacts: true, balances: true },
): Promise<AttendanceSheet> {
  const [card] = await sessionCards(conn, sql`s.id = ${sessionId} and ${teacherFilter(teacherId)}`, lang);
  if (!card) throw notFound();
  const [center, parallel, coverage, suggestedLessonNo, sheetRows] = await Promise.all([
    loadCenter(conn),
    parallelSessions(conn, sessionId, teacherId, lang, 'filter'),
    sessionCoverage(conn, sessionId, teacherId),
    suggestLessonNo(conn, sessionId),
    rows<AttendanceSheetRow & { checkInAt: Date | string | null }>(conn, sql`
      with enr as (
        select e.id as enrollment_id, e.student_id from enrollments e
        where e.group_id = ${card.groupId} and e.state = 'active'
          and e.start_date <= ${card.date}::date and (e.end_date is null or e.end_date >= ${card.date}::date)
      ),
      marks as (select a.student_id, a.status, a.note, a.check_in_at, a.enrollment_id from attendance a where a.session_id = ${sessionId}),
      ids as (select student_id from enr union select student_id from marks)
      select st.id as "studentId", st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.name_ar as "nameAr",
        ${see.contacts
          ? sql`st.phone, st.guardian_phone as "guardianPhone", st.guardian_name as "guardianName", st.whatsapp,`
          : sql`null as phone, null as "guardianPhone", null as "guardianName", null as whatsapp,`}
        coalesce(enr.enrollment_id, m.enrollment_id) as "enrollmentId", m.status, m.note, m.check_in_at as "checkInAt",
        ${see.balances ? sql`coalesce((select b.due_now from student_balances b where b.student_id = st.id), 0)::float8` : sql`0::float8`} as "balanceDue",
        (enr.student_id is null) as guest
      from ids
      join students st on st.id = ids.student_id
      left join enr on enr.student_id = st.id
      left join marks m on m.student_id = st.id
      order by guest, st.name_ar`),
  ]);
  const { teacherId: _t, topic, startsAt, lessonNo, ...session } = card;
  // members who attended this lesson in another equivalent group (and have no present / late / excused mark here)
  const covered = new Map(coverage.map((c) => [c.studentId, c.coveredBy]));
  return {
    session: {
      ...session, topic, startsAt: toIso(startsAt)!, lateAfterMin: center.lateAfterMin, lessonNo, suggestedLessonNo, parallel,
      marks: {
        recitation: { enabled: center.marksRecitationEnabled, max: center.marksRecitationMax },
        homework: { enabled: center.marksHomeworkEnabled, max: center.marksHomeworkMax },
      },
    },
    rows: sheetRows.map((r) => ({ ...r, checkInAt: toIso(r.checkInAt), coveredBy: r.guest ? null : (covered.get(r.studentId) ?? null) })),
  };
}

interface LockedSession {
  id: number;
  groupId: number;
  date: string;
  state: string;
  groupTeacherId: number;
  teacherId: number | null;
}

/** The session row, locked (first in the lock order); 404 outside the teacher's scope, 409 when cancelled. */
async function lockSession(tx: TenantConn, sessionId: number, teacherId: number | null): Promise<LockedSession> {
  const s = await one<LockedSession>(tx, sql`
    select s.id, s.group_id as "groupId", s.date, s.state, g.teacher_id as "groupTeacherId", s.teacher_id as "teacherId"
    from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId} for update of s`);
  if (!s) throw notFound();
  if (teacherId !== null && s.groupTeacherId !== teacherId && s.teacherId !== teacherId) throw notFound();
  if (s.state === 'cancelled') throw sessionCancelled();
  return s;
}

export const memberNotRemovable = () => apiError(409, 'member_not_removable', {
  ar: 'هذا الطالب مشترك في المجموعة، ولا يمكن إزالته من الكشف. سجّله غائبًا.',
  en: 'This student is enrolled in the group and cannot be removed from the sheet; mark them absent instead',
});

/**
 * DELETE /api/sessions/:id/attendance/:studentId — take a GUEST off the sheet (added by mistake): one transaction under
 * the save's locks (session row → the attendance row → the student). A member of the group on the session date (the
 * sheet's member rule) is never removed: 409 member_not_removable (mark them absent). No mark on the session: nothing to
 * do (idempotent). Any charge tied to the mark is released first (paid parts back to credit, charge_id cleared), then
 * the row is deleted and the freed credit applied. Audited (audit_log 'attendance' delete: the row itself is gone).
 * Returns whether a mark was removed.
 */
export async function removeGuestMark(
  tx: TenantConn, sessionId: number, studentId: number, teacherId: number | null, actor: { userId: number | null; ip: string | null },
): Promise<boolean> {
  const s = await lockSession(tx, sessionId, teacherId);
  const member = await one<{ yes: boolean }>(tx, sql`
    select true as yes from enrollments e
    where e.group_id = ${s.groupId} and e.student_id = ${studentId} and e.state = 'active'
      and e.start_date <= ${s.date}::date and (e.end_date is null or e.end_date >= ${s.date}::date)
    limit 1`);
  if (member) throw memberNotRemovable();
  const mark = await one<{ id: number; status: string; note: string | null; checkInAt: Date | string | null; markedBy: number | null }>(tx, sql`
    select id, status, note, check_in_at as "checkInAt", marked_by as "markedBy"
    from attendance where session_id = ${s.id} and student_id = ${studentId} for update`);
  if (!mark) return false;

  await lockStudents(tx, [studentId]);
  const released = await releaseMarkCharges(tx, s.id, studentId);
  await tx.execute(sql`delete from attendance where id = ${mark.id}`);
  if (released.students.length) await applyCredit(tx, released.students);
  await audit(tx, {
    userId: actor.userId, model: 'attendance', recordId: mark.id, action: 'delete', ip: actor.ip,
    changes: {
      sessionId: s.id, studentId, status: mark.status, note: mark.note, checkInAt: toIso(mark.checkInAt), markedBy: mark.markedBy,
      guest: true, chargesCancelled: released.cancelled,
    },
  });
  notifyBadges({ attendance: [s.groupTeacherId, s.teacherId] });
  return true;
}

/** Last mark per student wins (a double tap in the UI must not fail the batch). */
function dedupe(marks: readonly AttendanceMark[]): AttendanceMark[] {
  const m = new Map<number, AttendanceMark>();
  for (const x of marks) m.set(x.studentId, x);
  return [...m.values()];
}

/**
 * PUT /api/sessions/:id/attendance. `guestsConfirmed`: students the user confirmed as guests on the sheet. A NEW
 * non-member without it (or archived / inactive) is not saved and comes back in `rejected` (rejectedGuests); every
 * other mark is saved. Guests are never charged.
 */
export async function saveAttendance(
  tx: TenantConn, sessionId: number, input: readonly AttendanceMark[], teacherId: number | null, userId: number | null,
  guestsConfirmed: readonly number[] = [],
): Promise<SaveAttendanceResponse> {
  const s = await lockSession(tx, sessionId, teacherId);

  const all = dedupe(input);
  if (!all.length) return { saved: 0, charged: 0, rejected: [], marksRejected: [], savedMarks: [] };
  const { rejected, newGuests } = await classifyGuests(tx, s, all.map((m) => m.studentId), new Set(guestsConfirmed));
  const refused = new Set(rejected.map((r) => r.studentId));
  const marks = all.filter((m) => !refused.has(m.studentId));
  if (!marks.length) return { saved: 0, charged: 0, rejected, marksRejected: [], savedMarks: [] };
  const saved = await rows<{ studentId: number; status: string }>(tx, sql`
    insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, check_in_at, marked_by, note, updated_at)
    select ${sessionId}, v.student_id,
      (select e.id from enrollments e where e.group_id = ${s.groupId} and e.student_id = v.student_id
         and e.state in ('active', 'suspended', 'waitlist') order by (e.state = 'active') desc, e.id desc limit 1),
      ${s.groupId}, ${s.date}::date, v.status,
      case when v.status in ('present', 'late') then now() end, ${userId}::int, nullif(v.note, ''), now()
    from unnest(${pgArray(marks.map((m) => m.studentId))}::int[], ${pgArray(marks.map((m) => m.status))}::text[],
                ${pgArray(marks.map((m) => m.note ?? null))}::text[]) as v(student_id, status, note)
    join students st on st.id = v.student_id
    on conflict (session_id, student_id) do update set
      status = excluded.status,
      note = excluded.note,
      marked_by = excluded.marked_by,
      updated_at = now(),
      check_in_at = case when excluded.status in ('present', 'late') then coalesce(attendance.check_in_at, now()) end,
      enrollment_id = coalesce(attendance.enrollment_id, excluded.enrollment_id)
    returning student_id as "studentId", status`);

  await tx.execute(sql`update class_sessions set state = 'done', attendance_taken_at = now() where id = ${sessionId}`);
  const charged = await settleSessionCharges(tx, s, saved);
  // a student of another group attended: told now (the absences summary comes once the session is over, digests.ts)
  const attended = new Set(saved.filter((m) => m.status === 'present' || m.status === 'late').map((m) => m.studentId));
  await notify(guestsJoined(s, newGuests.filter((id) => attended.has(id)), userId));
  notifyBadges({ attendance: [s.groupTeacherId, s.teacherId] });
  return { saved: saved.length, charged, rejected, marksRejected: [], savedMarks: [] };
}
