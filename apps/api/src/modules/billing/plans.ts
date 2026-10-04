/**
 * Student plans: snapshot a payment-plan template onto a student (optionally per enrollment)
 * and create its installments in the same transaction.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { addDays, type AssignPlanRequest, type InstallmentPreview } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { installments, paymentPlans, studentPlans } from '../../db/tenant.schema.js';
import { apiError } from '../../core/http/errors.js';
import { generateInstallments, type DiscountType, type PlanSnapshot, type PlannedInstallment } from './billing.logic.js';
import { minDate } from './dates.js';
import { applyCredit, cancelCharges, lockStudents } from './ledger.js';
import { loadCenter, one, pgArray, rows } from './sql.js';

export interface PlanInput extends AssignPlanRequest {
  studentId: number;
}

/** Preview input: the student is optional (only used to check the enrollment belongs to them). */
export interface PreviewInput extends AssignPlanRequest {
  studentId?: number;
}

export interface EnrollmentInfo {
  id: number;
  studentId: number;
  groupId: number;
  groupEndDate: string | null;
  schedule: { day: number }[];
}

export type PlanTemplate = typeof paymentPlans.$inferSelect;

/** Already-loaded rows a caller can pass to save round trips (bulk enrollment). */
export interface PlanPrefetch {
  template?: PlanTemplate;
  enrollment?: EnrollmentInfo;
  academicYearEnd?: string | null;
  /** brand-new enrollment: there is no previous plan to close */
  fresh?: boolean;
}

export async function loadTemplate(conn: TenantConn, planId: number): Promise<PlanTemplate> {
  const [plan] = await conn.select().from(paymentPlans).where(eq(paymentPlans.id, planId)).limit(1);
  if (!plan) throw apiError(404, 'plan_not_found', { ar: 'خطة الدفع دي مش موجودة', en: 'Payment plan not found' });
  return plan;
}

async function loadEnrollment(conn: TenantConn, enrollmentId: number, studentId?: number): Promise<EnrollmentInfo> {
  const e = await one<EnrollmentInfo>(conn, sql`
    select e.id, e.student_id as "studentId", e.group_id as "groupId", g.end_date as "groupEndDate", g.schedule
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e) throw apiError(404, 'enrollment_not_found', { ar: 'الاشتراك ده مش موجود', en: 'Enrollment not found' });
  if (studentId !== undefined && e.studentId !== studentId) {
    throw apiError(422, 'enrollment_mismatch', { ar: 'الاشتراك ده مش بتاع الطالب ده', en: 'Enrollment belongs to another student' });
  }
  return e;
}

function snapshotOf(plan: PlanTemplate): PlanSnapshot {
  return {
    type: plan.type,
    amount: plan.amount,
    installmentsCount: plan.installmentsCount,
    intervalMonths: plan.intervalMonths,
    dueDay: plan.dueDay,
    registrationFee: plan.registrationFee,
    prorateFirstMonth: plan.prorateFirstMonth,
  };
}

async function planInstallments(
  conn: TenantConn, input: PreviewInput, plan: PlanTemplate, enr: EnrollmentInfo | null, academicYearEnd?: string | null,
): Promise<PlannedInstallment[]> {
  const yearEnd = academicYearEnd !== undefined ? academicYearEnd : (await loadCenter(conn)).academicYearEnd;
  return generateInstallments(snapshotOf(plan), {
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    discount: { type: input.discountType ?? 'none', value: input.discountValue ?? 0 },
    academicYearEnd: yearEnd,
    groupEndDate: enr?.groupEndDate ?? null,
    scheduleDays: enr?.schedule.map((s) => s.day) ?? [],
  });
}

/**
 * Charges a plan gives up when it is closed from `from`: everything still live (open or paid) that is due on or
 * after `from`. Per-session charges stay: they bill attendance that already happened. (Fragment over `installments i`.)
 */
const closableFrom = (from: string): SQL => sql`i.kind <> 'session' and i.state in ('open', 'paid') and i.due_date >= ${from}::date`;

/**
 * One-off kinds billed once per student and group. Monthly charges are billed once per period.
 * Course 'installment' rows are not deduplicated: a new installment plan is a new payment schedule.
 */
const ONCE_PER_GROUP: ReadonlySet<string> = new Set(['registration', 'full']);

/** What is already billed (live: not cancelled) for a student in a group, across all enrollments and plans. */
export interface BilledSoFar {
  /** period_month of live monthly charges */
  months: ReadonlySet<string>;
  /** ONCE_PER_GROUP kinds with a live charge */
  once: ReadonlySet<string>;
}

/**
 * Live charges the student already has for this group (any enrollment, any plan, paid or not).
 * `closing`: leave out what closing that enrollment's active plan from `from` would cancel
 * (the preview cannot write, so it simulates the close).
 */
export async function billedSoFar(
  conn: TenantConn, studentId: number, groupId: number, closing?: { enrollmentId: number; from: string },
): Promise<BilledSoFar> {
  const billed = await rows<{ kind: string; periodMonth: string | null }>(conn, sql`
    select distinct i.kind, i.period_month as "periodMonth"
    from installments i
    where i.student_id = ${studentId} and i.group_id = ${groupId} and i.state <> 'cancelled'
      and i.kind in ('monthly', 'registration', 'full')
      ${closing ? sql`and not (${closableFrom(closing.from)} and i.student_plan_id in (
        select sp.id from student_plans sp where sp.enrollment_id = ${closing.enrollmentId} and sp.state = 'active'))` : sql``}`);
  return {
    months: new Set(billed.filter((b) => b.kind === 'monthly' && b.periodMonth).map((b) => b.periodMonth!)),
    once: new Set(billed.filter((b) => ONCE_PER_GROUP.has(b.kind)).map((b) => b.kind)),
  };
}

/** Planned charges minus the periods / one-off kinds that are already billed (pure). */
export function withoutBilled(planned: readonly PlannedInstallment[], billed: BilledSoFar): PlannedInstallment[] {
  return planned.filter((p) => (p.kind === 'monthly' ? !(p.periodMonth && billed.months.has(p.periodMonth)) : !billed.once.has(p.kind)));
}

/** What a plan assignment would generate (no writes): the same rules as createStudentPlan, skips included. */
export async function previewPlan(conn: TenantConn, input: PreviewInput): Promise<InstallmentPreview[]> {
  const plan = await loadTemplate(conn, input.planId);
  const enr = input.enrollmentId ? await loadEnrollment(conn, input.enrollmentId, input.studentId) : null;
  let planned = await planInstallments(conn, input, plan, enr);
  if (enr) planned = withoutBilled(planned, await billedSoFar(conn, enr.studentId, enr.groupId, { enrollmentId: enr.id, from: input.startDate }));
  return planned.map(({ kind, seqNo, periodMonth, dueDate, amount, discountAmount }) => ({ kind, seqNo, periodMonth, dueDate, amount, discountAmount }));
}

/**
 * Cancel installments (row-locked, students locked first like every money movement). Money allocated to them
 * goes back to the payments as credit (رصيد): the period is not delivered, so the student does not pay for it,
 * and the receipt itself never changes. Returns the affected student ids — the caller re-applies credit.
 */
async function cancelWhere(tx: TenantConn, where: SQL, note: string): Promise<{ cancelled: number; studentIds: number[] }> {
  const owners = await rows<{ studentId: number }>(tx, sql`select distinct i.student_id as "studentId" from installments i where ${where}`);
  if (!owners.length) return { cancelled: 0, studentIds: [] };
  const locked = await lockStudents(tx, owners.map((o) => o.studentId));
  const doomed = await rows<{ id: number }>(tx, sql`
    select i.id from installments i where ${where} and i.student_id = any(${pgArray(locked)}::int[]) order by i.id for update of i`);
  return { cancelled: doomed.length, studentIds: await cancelCharges(tx, doomed.map((d) => d.id), note) };
}

/**
 * Close the enrollment's active plan from `from`: every charge due on or after `from` is cancelled — unpaid,
 * partly paid or prepaid alike; what was paid on them becomes credit. Returns the affected student ids.
 */
async function closeActivePlans(tx: TenantConn, enrollmentId: number, from: string, note: string): Promise<number[]> {
  // student lock before the plan row: the same order as assign-plan / payments (no deadlock with them)
  const owner = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from enrollments where id = ${enrollmentId}`);
  if (owner) await lockStudents(tx, [owner.studentId]);
  const closed = await rows<{ id: number }>(tx, sql`
    update student_plans set state = 'closed', updated_at = now()
    where enrollment_id = ${enrollmentId} and state = 'active' returning id`);
  if (!closed.length) return [];
  const r = await cancelWhere(tx, sql`i.student_plan_id = any(${pgArray(closed.map((c) => c.id))}::int[]) and ${closableFrom(from)}`, note);
  return r.studentIds;
}

/** Create a student plan (snapshot) + its installments, then spend existing credit on them. */
export async function createStudentPlan(
  tx: TenantConn, input: PlanInput, userId: number | null = null, pre: PlanPrefetch = {},
): Promise<{ studentPlanId: number; installments: number }> {
  const plan = pre.template?.id === input.planId ? pre.template : await loadTemplate(tx, input.planId);
  const enr = !input.enrollmentId ? null
    : pre.enrollment?.id === input.enrollmentId ? pre.enrollment : await loadEnrollment(tx, input.enrollmentId, input.studentId);
  const released = enr && !pre.fresh ? await closeActivePlans(tx, enr.id, input.startDate, 'plan changed') : [];

  const discountType: DiscountType = input.discountType ?? 'none';
  const [sp] = await tx.insert(studentPlans).values({
    studentId: input.studentId,
    enrollmentId: enr?.id ?? null,
    planId: plan.id,
    type: plan.type,
    amount: plan.amount,
    installmentsCount: plan.installmentsCount,
    intervalMonths: plan.intervalMonths,
    dueDay: plan.dueDay,
    registrationFee: plan.registrationFee,
    chargeableStatuses: plan.chargeableStatuses,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    discountType,
    discountValue: discountType === 'none' ? 0 : (input.discountValue ?? 0),
    discountReason: input.discountReason ?? null,
    discountNote: input.discountNote ?? null,
    createdBy: userId,
    updatedBy: userId,
  }).returning({ id: studentPlans.id });

  let planned = await planInstallments(tx, input, plan, enr, pre.academicYearEnd);
  // Plan change, re-enrollment, reactivation: never bill a month (or the registration fee) twice for the same
  // student and group — the new plan starts from the first period that is not billed yet.
  if (enr) planned = withoutBilled(planned, await billedSoFar(tx, input.studentId, enr.groupId));
  if (planned.length) {
    await tx.insert(installments).values(planned.map((p) => ({
      studentPlanId: sp!.id,
      studentId: input.studentId,
      enrollmentId: enr?.id ?? null,
      groupId: enr?.groupId ?? null,
      kind: p.kind,
      seqNo: p.seqNo,
      periodMonth: p.periodMonth,
      dueDate: p.dueDate,
      amount: p.amount,
      discountAmount: p.discountAmount,
    }))).onConflictDoNothing();
  }
  // New charges and/or money released by the closed plan: spend the credit, oldest due first.
  if (planned.length || released.length) await applyCredit(tx, [input.studentId, ...released]);
  return { studentPlanId: sp!.id, installments: planned.length };
}

/** Active plan of an enrollment, if any. */
export async function activePlanId(conn: TenantConn, enrollmentId: number): Promise<number | null> {
  const [r] = await conn.select({ id: studentPlans.id }).from(studentPlans)
    .where(and(eq(studentPlans.enrollmentId, enrollmentId), eq(studentPlans.state, 'active'))).limit(1);
  return r?.id ?? null;
}

/**
 * Enrollment stopped (withdrawn / suspended / completed): close its active plan and cancel every charge due on or
 * after `from` — or from the day after the enrollment's end date when that is earlier (a withdrawal recorded late).
 * Partly or fully prepaid future charges are cancelled too and their money becomes credit (رصيد), which is then
 * spent on the student's other open charges (oldest due first) or stays as credit to refund. Keeping them would
 * leave the residual open — the student turns overdue for a month they will not attend — or charge for it.
 */
export async function closeEnrollmentPlans(tx: TenantConn, enrollmentId: number, from: string): Promise<void> {
  const e = await one<{ endDate: string | null }>(tx, sql`select end_date as "endDate" from enrollments where id = ${enrollmentId}`);
  const stop = e?.endDate ? minDate([from, addDays(e.endDate, 1)]) : from;
  const released = await closeActivePlans(tx, enrollmentId, stop, 'enrollment ended');
  if (released.length) await applyCredit(tx, released);
}

/**
 * A group ends earlier (closed, or its end date moved back): cancel its monthly charges for periods that start
 * after `after` (the group's last billable day), paid or not; paid parts become credit and are re-applied.
 * Plans and enrollments are left as they are. Returns the number of cancelled charges.
 * Called from the group afterUpdate hook: `closeBillingAfter(tx, { groupId, after: newEndDate })` when the end
 * date moves earlier, `closeBillingAfter(tx, { groupId, after: min(endDate, today) })` when the group closes.
 */
export async function closeBillingAfter(tx: TenantConn, opts: { groupId: number; after: string }): Promise<number> {
  const where = sql`i.group_id = ${opts.groupId} and i.kind = 'monthly' and i.state in ('open', 'paid')
    and i.period_month > ${opts.after}::date`;
  const r = await cancelWhere(tx, where, 'group ended');
  if (r.studentIds.length) await applyCredit(tx, r.studentIds);
  return r.cancelled;
}

/**
 * Before enrollments are hard-deleted (engine DELETE): refuse with 409 in_use when any money was applied to
 * their charges (withdraw instead, which keeps the history); otherwise close their plans and cancel all their
 * charges, so nothing keeps billing a student plan whose enrollment no longer exists.
 */
export async function releaseEnrollmentBilling(tx: TenantConn, enrollmentIds: readonly number[]): Promise<void> {
  if (!enrollmentIds.length) return;
  const ids = pgArray(enrollmentIds);
  const theirs = sql`(i.enrollment_id = any(${ids}::int[])
    or i.student_plan_id in (select sp.id from student_plans sp where sp.enrollment_id = any(${ids}::int[])))`;
  const owners = await rows<{ studentId: number }>(tx, sql`select student_id as "studentId" from enrollments where id = any(${ids}::int[])`);
  await lockStudents(tx, owners.map((o) => o.studentId));
  const paid = await one<{ id: number }>(tx, sql`
    select i.id from installments i
    where ${theirs} and (i.paid_amount > 0 or exists (select 1 from payment_allocations pa where pa.installment_id = i.id))
    limit 1`);
  if (paid) {
    throw apiError(409, 'in_use', {
      ar: 'الاشتراك ده عليه مدفوعات، مينفعش يتمسح. سجّل الطالب منسحب بدل كده',
      en: 'This enrollment has payments and cannot be deleted; withdraw the student instead',
    }, { model: 'enrollment', reason: 'has_payments' });
  }
  await tx.execute(sql`
    update student_plans set state = 'closed', updated_at = now()
    where enrollment_id = any(${ids}::int[]) and state = 'active'`);
  await tx.execute(sql`
    update installments i set state = 'cancelled', note = 'enrollment deleted'
    where ${theirs} and i.state in ('open', 'paid')`);
}

/**
 * Opening balance from import ("رصيد سابق"): one installment of kind 'opening', due today.
 * Idempotent per student — re-importing the same file never charges the opening balance twice.
 */
export async function addOpeningBalance(tx: TenantConn, studentId: number, amount: number, dueDate: string): Promise<boolean> {
  const added = await rows<{ id: number }>(tx, sql`
    insert into installments (student_id, kind, seq_no, due_date, amount, note)
    select ${studentId}, 'opening', 1, ${dueDate}::date, ${amount}, 'رصيد سابق'
    where not exists (select 1 from installments where student_id = ${studentId} and kind = 'opening' and state <> 'cancelled')
    returning id`);
  if (added.length) await applyCredit(tx, [studentId]);
  return added.length > 0;
}
