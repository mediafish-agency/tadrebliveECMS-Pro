/**
 * Attendance (كشف الحضور): day cards, the sheet of one session, and the batched save.
 * Save = one transaction: the guest guard (guests.ts), a single INSERT … SELECT FROM unnest(...) ON CONFLICT DO UPDATE,
 * the session marked done, then per-session plan charges (create / reopen / cancel) and credit application.
 */
import { sql } from 'drizzle-orm';
import type { AttendanceMark, AttendanceSheet, AttendanceSheetRow, Lang, SaveAttendanceResponse, SessionCard } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { loadCenter, one, pgArray, rows, toIso } from '../billing/sql.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { parallelSessions, rejectedGuests } from './guests.js';
import { sessionCards, teacherFilter, toCard } from './session-cards.js';
import { sessionCancelled, sessionNotFound as notFound, settleSessionCharges } from './settlement.js';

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
  const [center, parallel, sheetRows] = await Promise.all([
    loadCenter(conn),
    parallelSessions(conn, sessionId, teacherId, lang, 'filter'),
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
  const { teacherId: _t, topic, startsAt, ...session } = card;
  return {
    session: { ...session, topic, startsAt: toIso(startsAt)!, lateAfterMin: center.lateAfterMin, parallel },
    rows: sheetRows.map((r) => ({ ...r, checkInAt: toIso(r.checkInAt) })),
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
  const s = await one<LockedSession>(tx, sql`
    select s.id, s.group_id as "groupId", s.date, s.state, g.teacher_id as "groupTeacherId", s.teacher_id as "teacherId"
    from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId} for update of s`);
  if (!s) throw notFound();
  if (teacherId !== null && s.groupTeacherId !== teacherId && s.teacherId !== teacherId) throw notFound();
  if (s.state === 'cancelled') throw sessionCancelled();

  const all = dedupe(input);
  if (!all.length) return { saved: 0, charged: 0, rejected: [] };
  const rejected = await rejectedGuests(tx, s, all.map((m) => m.studentId), new Set(guestsConfirmed));
  const refused = new Set(rejected.map((r) => r.studentId));
  const marks = all.filter((m) => !refused.has(m.studentId));
  if (!marks.length) return { saved: 0, charged: 0, rejected };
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
  return { saved: saved.length, charged, rejected };
}
