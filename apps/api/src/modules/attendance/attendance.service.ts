/**
 * Attendance (كشف الحضور): day cards, the sheet of one session, and the batched save.
 * Save = one transaction: a single INSERT … SELECT FROM unnest(...) ON CONFLICT DO UPDATE, the session
 * marked done, then per-session plan charges (create / reopen / cancel) and credit application.
 */
import { sql } from 'drizzle-orm';
import type { AttendanceMark, AttendanceSheet, AttendanceSheetRow, Lang, SaveAttendanceResponse, SessionCard } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { sessionCharge, type DiscountType } from '../billing/billing.logic.js';
import { applyCredit, cancelCharges } from '../billing/ledger.js';
import { loadCenter, one, pgArray, rows, toIso } from '../billing/sql.js';
import { ensureSessionsForDate } from '../groups/sessions.js';
import { sessionCards, teacherFilter, toCard } from './session-cards.js';

const notFound = () => apiError(404, 'session_not_found', { ar: 'الحصة دي مش موجودة', en: 'Session not found' });

/** Cards for one day; missing sessions of active groups are generated first (idempotent). */
export async function dayCards(conn: TenantConn, date: string, teacherId: number | null, lang: Lang): Promise<SessionCard[]> {
  await ensureSessionsForDate(conn, date, teacherId);
  const cards = await sessionCards(conn, sql`s.date = ${date}::date and ${teacherFilter(teacherId)}`, lang);
  return cards.map(toCard);
}

export async function attendanceSheet(conn: TenantConn, sessionId: number, teacherId: number | null, lang: Lang): Promise<AttendanceSheet> {
  const [card] = await sessionCards(conn, sql`s.id = ${sessionId} and ${teacherFilter(teacherId)}`, lang);
  if (!card) throw notFound();
  const [center, sheetRows] = await Promise.all([
    loadCenter(conn),
    rows<AttendanceSheetRow & { checkInAt: Date | string | null }>(conn, sql`
      with enr as (
        select e.id as enrollment_id, e.student_id from enrollments e
        where e.group_id = ${card.groupId} and e.state = 'active'
          and e.start_date <= ${card.date}::date and (e.end_date is null or e.end_date >= ${card.date}::date)
      ),
      marks as (select a.student_id, a.status, a.note, a.check_in_at, a.enrollment_id from attendance a where a.session_id = ${sessionId}),
      ids as (select student_id from enr union select student_id from marks)
      select st.id as "studentId", st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name,
        st.phone, st.guardian_phone as "guardianPhone", coalesce(enr.enrollment_id, m.enrollment_id) as "enrollmentId",
        m.status, m.note, m.check_in_at as "checkInAt", coalesce(b.due_now, 0)::float8 as "balanceDue", (enr.student_id is null) as guest
      from ids
      join students st on st.id = ids.student_id
      left join enr on enr.student_id = st.id
      left join marks m on m.student_id = st.id
      left join student_balances b on b.student_id = st.id
      order by guest, st.name_ar`),
  ]);
  const { teacherId: _t, topic, startsAt, ...session } = card;
  return {
    session: { ...session, topic, startsAt: toIso(startsAt)!, lateAfterMin: center.lateAfterMin },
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

interface PerSessionPlan {
  id: number;
  studentId: number;
  enrollmentId: number | null;
  amount: number;
  discountType: DiscountType;
  discountValue: number;
  chargeableStatuses: string[];
}

/** Last mark per student wins (a double tap in the UI must not fail the batch). */
function dedupe(marks: readonly AttendanceMark[]): AttendanceMark[] {
  const m = new Map<number, AttendanceMark>();
  for (const x of marks) m.set(x.studentId, x);
  return [...m.values()];
}

export async function saveAttendance(
  tx: TenantConn, sessionId: number, input: readonly AttendanceMark[], teacherId: number | null, userId: number | null,
): Promise<SaveAttendanceResponse> {
  const s = await one<LockedSession>(tx, sql`
    select s.id, s.group_id as "groupId", s.date, s.state, g.teacher_id as "groupTeacherId", s.teacher_id as "teacherId"
    from class_sessions s join groups g on g.id = s.group_id where s.id = ${sessionId} for update of s`);
  if (!s) throw notFound();
  if (teacherId !== null && s.groupTeacherId !== teacherId && s.teacherId !== teacherId) throw notFound();
  if (s.state === 'cancelled') {
    throw apiError(409, 'session_cancelled', { ar: 'الحصة دي اتلغت، مينفعش نسجل فيها حضور', en: 'This session was cancelled' });
  }

  const marks = dedupe(input);
  if (!marks.length) return { saved: 0, charged: 0 };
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
  return { saved: saved.length, charged };
}

/**
 * Per-session plans: a chargeable status creates (or reopens) the session charge; any other status
 * cancels it and returns its allocations to credit. Then credit is applied for the touched students.
 */
async function settleSessionCharges(tx: TenantConn, s: LockedSession, marks: readonly { studentId: number; status: string }[]): Promise<number> {
  if (!marks.length) return 0;
  const plans = await rows<PerSessionPlan>(tx, sql`
    select sp.id, sp.student_id as "studentId", sp.enrollment_id as "enrollmentId", sp.amount::float8 as amount,
      sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", sp.chargeable_statuses as "chargeableStatuses"
    from student_plans sp join enrollments e on e.id = sp.enrollment_id
    where e.group_id = ${s.groupId} and sp.state = 'active' and sp.type = 'per_session' and sp.start_date <= ${s.date}::date
      and (sp.end_date is null or sp.end_date >= ${s.date}::date)
      and sp.student_id = any(${pgArray(marks.map((m) => m.studentId))}::int[])`);
  if (!plans.length) return 0;

  const planOf = new Map(plans.map((p) => [p.studentId, p]));
  const charge: PerSessionPlan[] = [];
  const release: PerSessionPlan[] = [];
  for (const m of marks) {
    const p = planOf.get(m.studentId);
    if (p) (p.chargeableStatuses.includes(m.status) ? charge : release).push(p);
  }

  let created: { id: number; studentId: number }[] = [];
  if (charge.length) {
    const amounts = charge.map((p) => sessionCharge(p.amount, { type: p.discountType, value: p.discountValue }));
    created = await rows(tx, sql`
      insert into installments (student_plan_id, student_id, enrollment_id, group_id, kind, seq_no, session_id, due_date, amount, discount_amount)
      select v.plan_id, v.student_id, v.enrollment_id, ${s.groupId}, 'session', 1, ${s.id}, ${s.date}::date, v.amount, v.discount
      from unnest(${pgArray(charge.map((p) => p.id))}::int[], ${pgArray(charge.map((p) => p.studentId))}::int[],
                  ${pgArray(charge.map((p) => p.enrollmentId))}::int[], ${pgArray(amounts.map((a) => a.amount))}::numeric[],
                  ${pgArray(amounts.map((a) => a.discountAmount))}::numeric[]) as v(plan_id, student_id, enrollment_id, amount, discount)
      on conflict (student_plan_id, session_id) where session_id is not null do update set
        state = 'open', paid_amount = 0, amount = excluded.amount, discount_amount = excluded.discount_amount, note = null
      where installments.state = 'cancelled'
      returning id, student_id as "studentId"`);
    if (created.length) {
      await tx.execute(sql`
        update attendance a set charge_id = v.id
        from unnest(${pgArray(created.map((c) => c.id))}::int[], ${pgArray(created.map((c) => c.studentId))}::int[]) as v(id, student_id)
        where a.session_id = ${s.id} and a.student_id = v.student_id`);
    }
  }

  let released: number[] = [];
  if (release.length) {
    const open = await rows<{ id: number }>(tx, sql`
      select id from installments
      where session_id = ${s.id} and student_plan_id = any(${pgArray(release.map((p) => p.id))}::int[]) and state in ('open', 'paid')`);
    if (open.length) {
      released = await cancelCharges(tx, open.map((o) => o.id), 'attendance changed');
      await tx.execute(sql`
        update attendance set charge_id = null
        where session_id = ${s.id} and student_id = any(${pgArray(release.map((p) => p.studentId))}::int[])`);
    }
  }

  await applyCredit(tx, [...created.map((c) => c.studentId), ...released]);
  return created.length;
}
