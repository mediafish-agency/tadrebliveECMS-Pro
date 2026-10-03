/**
 * Student plans: snapshot a payment-plan template onto a student (optionally per enrollment)
 * and create its installments in the same transaction.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { AssignPlanRequest, InstallmentPreview } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { installments, paymentPlans, studentPlans } from '../../db/tenant.schema.js';
import { apiError } from '../../core/http/errors.js';
import { generateInstallments, type DiscountType, type PlanSnapshot, type PlannedInstallment } from './billing.logic.js';
import { applyCredit } from './ledger.js';
import { loadCenter, one, rows } from './sql.js';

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

/** What a plan assignment would generate (no writes). */
export async function previewPlan(conn: TenantConn, input: PreviewInput): Promise<InstallmentPreview[]> {
  const plan = await loadTemplate(conn, input.planId);
  const enr = input.enrollmentId ? await loadEnrollment(conn, input.enrollmentId, input.studentId) : null;
  const planned = await planInstallments(conn, input, plan, enr);
  return planned.map(({ kind, seqNo, periodMonth, dueDate, amount, discountAmount }) => ({ kind, seqNo, periodMonth, dueDate, amount, discountAmount }));
}

/**
 * Close the enrollment's previous active plan: its unpaid future installments are cancelled,
 * anything already (partly) paid stays as it is.
 */
async function closeActivePlans(tx: TenantConn, enrollmentId: number, from: string): Promise<void> {
  const closed = await rows<{ id: number }>(tx, sql`
    update student_plans set state = 'closed', updated_at = now()
    where enrollment_id = ${enrollmentId} and state = 'active' returning id`);
  if (!closed.length) return;
  await tx.execute(sql`
    update installments set state = 'cancelled', note = coalesce(note, 'plan changed')
    where student_plan_id = any(${sql.param(closed.map((c) => c.id))}::int[])
      and state = 'open' and paid_amount = 0 and due_date >= ${from}::date`);
}

/** Create a student plan (snapshot) + its installments, then spend existing credit on them. */
export async function createStudentPlan(
  tx: TenantConn, input: PlanInput, userId: number | null = null, pre: PlanPrefetch = {},
): Promise<{ studentPlanId: number; installments: number }> {
  const plan = pre.template?.id === input.planId ? pre.template : await loadTemplate(tx, input.planId);
  const enr = !input.enrollmentId ? null
    : pre.enrollment?.id === input.enrollmentId ? pre.enrollment : await loadEnrollment(tx, input.enrollmentId, input.studentId);
  if (enr && !pre.fresh) await closeActivePlans(tx, enr.id, input.startDate);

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

  const planned = await planInstallments(tx, input, plan, enr, pre.academicYearEnd);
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
    await applyCredit(tx, [input.studentId]);
  }
  return { studentPlanId: sp!.id, installments: planned.length };
}

/** Active plan of an enrollment, if any. */
export async function activePlanId(conn: TenantConn, enrollmentId: number): Promise<number | null> {
  const [r] = await conn.select({ id: studentPlans.id }).from(studentPlans)
    .where(and(eq(studentPlans.enrollmentId, enrollmentId), eq(studentPlans.state, 'active'))).limit(1);
  return r?.id ?? null;
}

/**
 * Enrollment ended (withdrawn / completed): close its active plan and cancel unpaid installments due after `from`.
 */
export async function closeEnrollmentPlans(tx: TenantConn, enrollmentId: number, from: string): Promise<void> {
  await closeActivePlans(tx, enrollmentId, from);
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
