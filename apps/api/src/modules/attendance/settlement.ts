/**
 * Per-session plan charges ↔ attendance: the ONE settlement used by every path that changes what a
 * session charges — the sheet save, an attendance edit through the generic engine, a session that is
 * cancelled / restored / deleted.
 *
 * Lock order (all paths, so they never deadlock): class_sessions → attendance → students → installments/payments.
 * Payments lock the student first too, so a student's money changes happen one at a time.
 */
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { sessionCharge, type DiscountType } from '../billing/billing.logic.js';
import { applyCredit, cancelCharges, lockStudents } from '../billing/ledger.js';
import { one, pgArray, rows } from '../billing/sql.js';

export interface SessionRef {
  id: number;
  groupId: number;
  date: string;
  state: string;
}

export interface Mark {
  studentId: number;
  status: string;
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

export const sessionNotFound = () => apiError(404, 'session_not_found', { ar: 'هذه الحصة غير موجودة', en: 'Session not found' });

export const sessionCancelled = () =>
  apiError(409, 'session_cancelled', { ar: 'تم إلغاء هذه الحصة، ولا يمكن تسجيل الحضور فيها', en: 'This session was cancelled' });

/**
 * Per-session plans: a chargeable status creates (or reopens) the session charge — only for a member (the plan of an
 * enrollment in this group running on the session date). An existing charge is cancelled, its allocations going back
 * to credit, when its mark is no longer chargeable or the student no longer qualifies (now a guest: free). Then credit
 * is applied for the touched students. Returns how many charges were created or reopened.
 */
export async function settleSessionCharges(tx: TenantConn, s: Pick<SessionRef, 'id' | 'groupId' | 'date'>, marks: readonly Mark[]): Promise<number> {
  if (!marks.length) return 0;
  // Student row lock BEFORE any installment is touched (same rule as collectPayment): otherwise a payment
  // allocating to a charge we are about to cancel leaves its allocation on a cancelled row (or deadlocks).
  await lockStudents(tx, marks.map((m) => m.studentId));
  const studentIds = pgArray(marks.map((m) => m.studentId));
  // CREATING charges: only members — the plan of an enrollment in THIS group that is active on the session date. A
  // guest (a make-up visit from another group, or a member whose enrollment is paused / withdrawn / not running on
  // that date) is a free visit.
  const plans = await rows<PerSessionPlan>(tx, sql`
    select sp.id, sp.student_id as "studentId", sp.enrollment_id as "enrollmentId", sp.amount::float8 as amount,
      sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", sp.chargeable_statuses as "chargeableStatuses"
    from student_plans sp join enrollments e on e.id = sp.enrollment_id
    where e.group_id = ${s.groupId} and e.state = 'active' and e.start_date <= ${s.date}::date
      and (e.end_date is null or e.end_date >= ${s.date}::date)
      and sp.state = 'active' and sp.type = 'per_session' and sp.start_date <= ${s.date}::date
      and (sp.end_date is null or sp.end_date >= ${s.date}::date)
      and sp.student_id = any(${studentIds}::int[])`);
  // RELEASING: from what is charged now, whatever qualifies today (the enrollment's dates or state may have changed
  // since the charge was made: an end date moved earlier, a start date moved later).
  const existing = await liveSessionCharges(tx, s.id, marks.map((m) => m.studentId));
  if (!plans.length && !existing.length) return 0;

  const planOf = new Map(plans.map((p) => [p.studentId, p]));
  const statusOf = new Map(marks.map((m) => [m.studentId, m.status]));
  const charge = [...planOf.values()].filter((p) => p.chargeableStatuses.includes(statusOf.get(p.studentId)!));
  const release = existing.filter((i) => !planOf.has(i.studentId) || !(i.chargeableStatuses ?? []).includes(statusOf.get(i.studentId)!));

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

  const released = await releaseCharges(tx, s.id, release, 'attendance changed');
  await applyCredit(tx, [...created.map((c) => c.studentId), ...released]);
  return created.length;
}

/** The session charges of these students on this session that still count (open or paid), with their plan's statuses. */
function liveSessionCharges(
  tx: TenantConn, sessionId: number, studentIds: readonly number[],
): Promise<{ id: number; studentId: number; chargeableStatuses: string[] | null }[]> {
  return rows(tx, sql`
    select i.id, i.student_id as "studentId", sp.chargeable_statuses as "chargeableStatuses"
    from installments i left join student_plans sp on sp.id = i.student_plan_id
    where i.student_id = any(${pgArray(studentIds)}::int[]) and i.state in ('open', 'paid') and i.session_id = ${sessionId} and i.kind = 'session'`);
}

/**
 * The release step: cancel these session charges (whatever was paid on them goes back to the payments as credit) and
 * unlink them from the attendance rows. Returns the students whose credit changed: the caller applies it (applyCredit).
 */
async function releaseCharges(tx: TenantConn, sessionId: number, charges: readonly { id: number; studentId: number }[], note: string): Promise<number[]> {
  if (!charges.length) return [];
  const released = await cancelCharges(tx, charges.map((c) => c.id), note);
  await tx.execute(sql`
    update attendance set charge_id = null
    where session_id = ${sessionId} and student_id = any(${pgArray(charges.map((c) => c.studentId))}::int[])`);
  return released;
}

/**
 * A guest's mark is being deleted (taken off the sheet): release every charge of that mark, whatever qualifies now —
 * the attendance it billed is going away (a guest is normally free; this covers a charge left from when they were a
 * member). The caller holds the session and student locks (lock order above), deletes the row, then applies the
 * returned students' credit. Returns those students and how many charges were cancelled.
 */
export async function releaseMarkCharges(tx: TenantConn, sessionId: number, studentId: number): Promise<{ students: number[]; cancelled: number }> {
  const charges = await liveSessionCharges(tx, sessionId, [studentId]);
  return { students: await releaseCharges(tx, sessionId, charges, 'attendance removed'), cancelled: charges.length };
}

/**
 * One attendance row changed through the generic engine (the caller already holds its row lock):
 * settle it exactly like the sheet does. A cancelled session takes no attendance changes (same as the sheet).
 */
export async function settleAttendanceRow(tx: TenantConn, attendanceId: number): Promise<number> {
  const a = await one<Mark & { sessionId: number }>(tx, sql`
    select session_id as "sessionId", student_id as "studentId", status from attendance where id = ${attendanceId}`);
  if (!a) return 0;
  const s = await one<SessionRef>(tx, sql`
    select id, group_id as "groupId", date, state from class_sessions where id = ${a.sessionId}`);
  if (!s) return 0;
  if (s.state === 'cancelled') throw sessionCancelled();
  return settleSessionCharges(tx, s, [a]);
}

/** Lock the sessions, then all their attendance rows (lock order); returns the marks. */
async function lockSessionMarks(tx: TenantConn, sessionIds: readonly number[]): Promise<(Mark & { sessionId: number })[]> {
  const ids = pgArray([...new Set(sessionIds)]);
  await tx.execute(sql`select id from class_sessions where id = any(${ids}::int[]) order by id for update`);
  return rows(tx, sql`
    select session_id as "sessionId", student_id as "studentId", status
    from attendance where session_id = any(${ids}::int[]) order by id for update`);
}

/**
 * Sessions cancelled or deleted: cancel their per-session charges (whatever was paid on them goes back
 * to the payments as credit), unlink them from attendance, then spend the freed credit on other open items.
 * Returns how many charges were cancelled.
 */
export async function releaseSessionCharges(tx: TenantConn, sessionIds: readonly number[], note: string): Promise<number> {
  if (!sessionIds.length) return 0;
  const ids = pgArray([...new Set(sessionIds)]);
  const marks = await lockSessionMarks(tx, sessionIds);
  const charged = await rows<{ studentId: number }>(tx, sql`
    select distinct student_id as "studentId" from installments where session_id = any(${ids}::int[]) and kind = 'session'`);
  await lockStudents(tx, [...marks.map((m) => m.studentId), ...charged.map((c) => c.studentId)]);
  const open = await rows<{ id: number }>(tx, sql`
    select id from installments where session_id = any(${ids}::int[]) and kind = 'session' and state in ('open', 'paid')`);
  if (!open.length) return 0;
  const students = await cancelCharges(tx, open.map((o) => o.id), note);
  await tx.execute(sql`update attendance set charge_id = null where session_id = any(${ids}::int[]) and charge_id is not null`);
  await applyCredit(tx, students);
  return open.length;
}

/** A cancelled session was restored: its marks charge again (idempotent — open charges are left alone). */
export async function resettleSession(tx: TenantConn, sessionId: number): Promise<number> {
  const marks = await lockSessionMarks(tx, [sessionId]);
  if (!marks.length) return 0;
  const s = await one<SessionRef>(tx, sql`select id, group_id as "groupId", date, state from class_sessions where id = ${sessionId}`);
  if (!s || s.state === 'cancelled') return 0;
  return settleSessionCharges(tx, s, marks);
}
