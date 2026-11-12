/**
 * Student plans: snapshot a payment-plan template onto a student (optionally per enrollment)
 * and create its installments in the same transaction.
 */
import { Logger } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { addDays, cairoToday, type AssignPlanRequest, type InstallmentPreview } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { installments, paymentPlans, studentPlans } from '../../db/tenant.schema.js';
import { apiError } from '../../core/http/errors.js';
import {
  DEFAULT_MONTHS, MAX_MONTHS, generateInstallments, monthlyRunEnd, type DiscountType, type GenerateOptions, type PlanSnapshot,
  type PlannedInstallment,
} from './billing.logic.js';
import { addMonths, minDate, monthStart } from './dates.js';
import { applyCredit, audit, cancelCharges, lockStudents } from './ledger.js';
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
  /** enrollment end (a monthly plan never bills a month after it) */
  endDate?: string | null;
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
  /** the price instead of the template's (a reactivation keeps a price «تعديل الخطة» set) */
  amount?: number;
}

export async function loadTemplate(conn: TenantConn, planId: number): Promise<PlanTemplate> {
  const [plan] = await conn.select().from(paymentPlans).where(eq(paymentPlans.id, planId)).limit(1);
  if (!plan) throw apiError(404, 'plan_not_found', { ar: 'خطة الدفع هذه غير موجودة', en: 'Payment plan not found' });
  return plan;
}

async function loadEnrollment(conn: TenantConn, enrollmentId: number, studentId?: number): Promise<EnrollmentInfo> {
  const e = await one<EnrollmentInfo>(conn, sql`
    select e.id, e.student_id as "studentId", e.group_id as "groupId", e.end_date as "endDate", g.end_date as "groupEndDate", g.schedule
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e) throw apiError(404, 'enrollment_not_found', { ar: 'هذا الاشتراك غير موجود', en: 'Enrollment not found' });
  if (studentId !== undefined && e.studentId !== studentId) {
    throw apiError(422, 'enrollment_mismatch', { ar: 'هذا الاشتراك لا يخص هذا الطالب', en: 'Enrollment belongs to another student' });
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

/**
 * Generation options of a plan assignment. A monthly plan's end is its run's end (monthlyRunEnd — the earliest of
 * the end it was given and the enrollment / group / academic-year end, else 10 months): it is stored with the plan,
 * so a later academic year or a longer group never bills months the plan did not cover (an earlier end still stops it).
 */
async function planOptions(
  conn: TenantConn, input: PreviewInput, plan: PlanTemplate, enr: EnrollmentInfo | null, academicYearEnd?: string | null,
): Promise<GenerateOptions> {
  const yearEnd = academicYearEnd !== undefined ? academicYearEnd : (await loadCenter(conn)).academicYearEnd;
  const opts: GenerateOptions = {
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    enrollmentEndDate: enr?.endDate ?? null,
    discount: { type: input.discountType ?? 'none', value: input.discountValue ?? 0 },
    academicYearEnd: yearEnd,
    groupEndDate: enr?.groupEndDate ?? null,
    scheduleDays: enr?.schedule.map((s) => s.day) ?? [],
    asOf: cairoToday(), // monthly: up to the current month; ensureMonthlyCharges adds the next ones
  };
  if (plan.type === 'monthly') opts.endDate = monthlyRunEnd(opts);
  return opts;
}

/**
 * A monthly plan bills each month as it starts: closing it now for a plan that starts in a later month would leave
 * the months in between unbilled. Such a change is made from the current month, or when the new month starts.
 */
async function assertPlanChangeStart(conn: TenantConn, enrollmentId: number, startDate: string): Promise<void> {
  if (monthStart(startDate) <= monthStart(cairoToday())) return;
  const monthly = await one<{ id: number }>(conn, sql`
    select id from student_plans where enrollment_id = ${enrollmentId} and state = 'active' and type = 'monthly' limit 1`);
  if (monthly) {
    throw apiError(422, 'plan_change_later_month', {
      ar: 'الخطة الحالية شهرية: يجب أن يبدأ التغيير من هذا الشهر، أو غيّرها عند بداية الشهر الجديد',
      en: 'The current plan is monthly: start the change this month, or change it when the new month starts',
    });
  }
}

/**
 * Charges a plan gives up when it is closed from `from`: everything still live (open or paid) that is due on or
 * after `from`. Per-session charges stay: they bill attendance that already happened. (Fragment over `installments i`.)
 */
const closableFrom = (from: string): SQL => sql`i.kind <> 'session' and i.state in ('open', 'paid') and i.due_date >= ${from}::date`;

/**
 * A registration fee with money on it is never cancelled when an enrollment ends or a plan is closed for a withdrawal:
 * a registration fee is not refundable, so its money must not turn into credit (an unpaid one is still cancelled).
 * Not for a plan change: the new plan skips a live fee (withoutBilled). (Fragment over `installments i`.)
 */
const keepsPaidRegistration: SQL = sql`not (i.kind = 'registration' and i.paid_amount > 0)`;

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
 * Live charges the student already has for this group (any enrollment, any plan, paid or not) or for this enrollment
 * (any group: an enrollment moved to another group keeps the charges it was billed before the move).
 * `closing`: leave out what closing that enrollment's active plan from `from` would cancel
 * (the preview cannot write, so it simulates the close).
 */
export async function billedSoFar(
  conn: TenantConn, studentId: number, groupId: number, enrollmentId: number | null, closing?: { enrollmentId: number; from: string },
): Promise<BilledSoFar> {
  const billed = await rows<{ kind: string; periodMonth: string | null }>(conn, sql`
    select distinct i.kind, i.period_month as "periodMonth"
    from installments i
    where i.student_id = ${studentId} and (i.group_id = ${groupId}${enrollmentId ? sql` or i.enrollment_id = ${enrollmentId}` : sql``})
      and i.state <> 'cancelled' and i.kind in ('monthly', 'registration', 'full')
      ${closing ? sql`and not (${closableFrom(closing.from)} and i.student_plan_id in (
        select sp.id from student_plans sp where sp.enrollment_id = ${closing.enrollmentId} and sp.state = 'active'))` : sql``}`);
  return {
    months: new Set(billed.filter((b) => b.kind === 'monthly' && b.periodMonth).map((b) => b.periodMonth!)),
    once: new Set(billed.filter((b) => ONCE_PER_GROUP.has(b.kind)).map((b) => b.kind)),
  };
}

/**
 * installments.note of a charge a refund cancelled («استرداد»), a marker like 'plan changed'. A refunded month of an
 * enrollment counts as billed for that enrollment: a plan change or the monthly run never bills it again (a brand-new
 * enrollment or a reactivation may). Keep it byte-identical.
 */
export const REFUND_NOTE = 'refunded';

/** Months of this enrollment a refund cancelled (period_month 'YYYY-MM-01'). */
async function refundedMonths(conn: TenantConn, enrollmentId: number): Promise<string[]> {
  const r = await rows<{ periodMonth: string }>(conn, sql`
    select distinct period_month as "periodMonth" from installments
    where enrollment_id = ${enrollmentId} and kind = 'monthly' and state = 'cancelled' and note = ${REFUND_NOTE} and period_month is not null`);
  return r.map((x) => x.periodMonth);
}

/** `billed` plus the months a refund cancelled for this enrollment (a plan change must not bill them again). */
async function withRefundedMonths(conn: TenantConn, billed: BilledSoFar, enrollmentId: number): Promise<BilledSoFar> {
  const refunded = await refundedMonths(conn, enrollmentId);
  return refunded.length ? { months: new Set([...billed.months, ...refunded]), once: billed.once } : billed;
}

/** Planned charges minus the periods / one-off kinds that are already billed (pure). */
export function withoutBilled(planned: readonly PlannedInstallment[], billed: BilledSoFar): PlannedInstallment[] {
  return planned.filter((p) => (p.kind === 'monthly' ? !(p.periodMonth && billed.months.has(p.periodMonth)) : !billed.once.has(p.kind)));
}

/** What a plan assignment would generate (no writes): the same rules as createStudentPlan, skips included. */
export async function previewPlan(conn: TenantConn, input: PreviewInput): Promise<InstallmentPreview[]> {
  const plan = await loadTemplate(conn, input.planId);
  const enr = input.enrollmentId ? await loadEnrollment(conn, input.enrollmentId, input.studentId) : null;
  if (enr) await assertPlanChangeStart(conn, enr.id, input.startDate);
  let planned = generateInstallments(snapshotOf(plan), await planOptions(conn, input, plan, enr));
  if (enr) {
    const billed = await billedSoFar(conn, enr.studentId, enr.groupId, enr.id, { enrollmentId: enr.id, from: input.startDate });
    planned = withoutBilled(planned, await withRefundedMonths(conn, billed, enr.id));
  }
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
 * partly paid or prepaid alike; what was paid on them becomes credit. `keepPaidRegistration` (an enrollment that
 * ends): a registration fee with money on it stays (keepsPaidRegistration). Returns the affected student ids.
 */
async function closeActivePlans(tx: TenantConn, enrollmentId: number, from: string, note: string, keepPaidRegistration = false): Promise<number[]> {
  // student lock before the plan row: the same order as assign-plan / payments (no deadlock with them)
  const owner = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from enrollments where id = ${enrollmentId}`);
  if (owner) await lockStudents(tx, [owner.studentId]);
  const closed = await rows<{ id: number }>(tx, sql`
    update student_plans set state = 'closed', updated_at = now()
    where enrollment_id = ${enrollmentId} and state = 'active' returning id`);
  if (!closed.length) return [];
  const r = await cancelWhere(tx, sql`i.student_plan_id = any(${pgArray(closed.map((c) => c.id))}::int[]) and ${closableFrom(from)}
    ${keepPaidRegistration ? sql`and ${keepsPaidRegistration}` : sql``}`, note);
  return r.studentIds;
}

/** A student plan closed with the student (refunds: «سحب الطالب من جميع المجموعات»). */
export interface ClosedGeneralPlan {
  studentPlanId: number;
  type: string;
  planId: number | null;
}

/**
 * Close the student's general plans (an active plan with no enrollment: it bills the student, not a group) from `from`,
 * like an enrollment that ends: the charges due on or after `from` are cancelled (a paid registration fee stays), what
 * was paid on them becomes credit, then the credit is applied. The caller holds the student lock. Returns the plans.
 */
export async function closeGeneralPlans(tx: TenantConn, studentId: number, from: string): Promise<ClosedGeneralPlan[]> {
  await lockStudents(tx, [studentId]);
  const closed = await rows<ClosedGeneralPlan>(tx, sql`
    update student_plans set state = 'closed', updated_at = now()
    where student_id = ${studentId} and enrollment_id is null and state = 'active'
    returning id as "studentPlanId", type, plan_id as "planId"`);
  if (!closed.length) return [];
  const r = await cancelWhere(tx, sql`i.student_plan_id = any(${pgArray(closed.map((c) => c.studentPlanId))}::int[]) and ${closableFrom(from)}
    and ${keepsPaidRegistration}`, 'student withdrawn');
  if (r.studentIds.length) await applyCredit(tx, r.studentIds);
  return closed;
}

/**
 * Create a student plan (snapshot) + its installments, then spend existing credit on them.
 * A monthly plan gets its months up to the current one; ensureMonthlyCharges adds each later month when it starts.
 */
export async function createStudentPlan(
  tx: TenantConn, input: PlanInput, userId: number | null = null, pre: PlanPrefetch = {},
): Promise<{ studentPlanId: number; installments: number }> {
  const template = pre.template?.id === input.planId ? pre.template : await loadTemplate(tx, input.planId);
  const plan = pre.amount !== undefined ? { ...template, amount: pre.amount } : template;
  const enr = !input.enrollmentId ? null
    : pre.enrollment?.id === input.enrollmentId ? pre.enrollment : await loadEnrollment(tx, input.enrollmentId, input.studentId);
  if (enr && !pre.fresh) await assertPlanChangeStart(tx, enr.id, input.startDate);
  const released = enr && !pre.fresh ? await closeActivePlans(tx, enr.id, input.startDate, 'plan changed') : [];

  const opts = await planOptions(tx, input, plan, enr, pre.academicYearEnd);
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
    endDate: opts.endDate ?? null,
    discountType,
    discountValue: discountType === 'none' ? 0 : (input.discountValue ?? 0),
    discountReason: input.discountReason ?? null,
    discountNote: input.discountNote ?? null,
    createdBy: userId,
    updatedBy: userId,
  }).returning({ id: studentPlans.id });

  let planned = generateInstallments(snapshotOf(plan), opts);
  // Plan change, re-enrollment, reactivation: never bill a month (or the registration fee) twice for the same
  // student and group, nor for the same enrollment (moved to another group) — the new plan starts from the first
  // period that is not billed yet.
  // A plan change (not a brand-new enrollment or a reactivation) never bills a month a refund took back either.
  if (enr) {
    const billed = await billedSoFar(tx, input.studentId, enr.groupId, enr.id);
    planned = withoutBilled(planned, pre.fresh ? billed : await withRefundedMonths(tx, billed, enr.id));
  }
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
 * after `from` — or from the day after the enrollment's end date when that is earlier (a withdrawal recorded late) —
 * except a registration fee with money on it (never refundable: it stays as it is).
 * Partly or fully prepaid future charges are cancelled too and their money becomes credit (رصيد), which is then
 * spent on the student's other open charges (oldest due first) or stays as credit to refund. Keeping them would
 * leave the residual open — the student turns overdue for a month they will not attend — or charge for it.
 */
export async function closeEnrollmentPlans(tx: TenantConn, enrollmentId: number, from: string): Promise<void> {
  const e = await one<{ endDate: string | null }>(tx, sql`select end_date as "endDate" from enrollments where id = ${enrollmentId}`);
  const stop = e?.endDate ? minDate([from, addDays(e.endDate, 1)]) : from;
  const released = await closeActivePlans(tx, enrollmentId, stop, 'enrollment ended', true);
  if (released.length) await applyCredit(tx, released);
}

/**
 * An enrollment moved to another group (its group edited): its live charges of `from`'s month and later follow it to
 * `groupId` — monthly charges by their month, the others by their due date. Earlier months and per-session charges keep
 * the group they were billed in (the attendance happened there). Money, balances and receipts do not change; the
 * groups' reports, the «already billed» checks and the LMS (its trigger re-queues the month) follow the new group.
 * Revenue the accounting already recognised keeps the group it was booked under. Returns the charges moved.
 */
export async function moveEnrollmentCharges(
  tx: TenantConn, enrollmentId: number, groupId: number, userId: number | null, from: string = monthStart(cairoToday()),
): Promise<number> {
  const owner = await one<{ studentId: number }>(tx, sql`select student_id as "studentId" from enrollments where id = ${enrollmentId}`);
  if (!owner) return 0;
  await lockStudents(tx, [owner.studentId]);
  const since = monthStart(from);
  const moved = await rows<{ id: number; groupId: number | null; kind: string; periodMonth: string | null }>(tx, sql`
    with doomed as (
      select i.id, i.group_id from installments i
      where i.student_id = ${owner.studentId} and i.enrollment_id = ${enrollmentId} and i.kind <> 'session' and i.state in ('open', 'paid')
        and i.group_id is distinct from ${groupId}
        and (case when i.kind = 'monthly' then i.period_month else i.due_date end) >= ${since}::date
      order by i.id for update
    )
    update installments i set group_id = ${groupId} from doomed d where i.id = d.id
    returning i.id, d.group_id as "groupId", i.kind, i.period_month as "periodMonth"`);
  if (moved.length) {
    await audit(tx, {
      userId, model: 'enrollment', recordId: enrollmentId, action: 'update',
      changes: {
        chargesMovedToGroup: [null, groupId],
        charges: [null, moved.map((m) => `${m.id}:${m.kind === 'monthly' ? m.periodMonth : m.kind}:g${m.groupId}`)],
      },
    });
  }
  return moved.length;
}

/**
 * A group ends earlier (closed, or its end date moved back): cancel its monthly charges for periods that start
 * after `after` (the group's last billable day), paid or not; paid parts become credit and are re-applied.
 * Plans and enrollments are left as they are. Returns the number of cancelled charges.
 * Called from the group afterUpdate hook: `closeBillingAfter(tx, { groupId, after: newEndDate })` when the end
 * date moves earlier, `closeBillingAfter(tx, { groupId, after: min(endDate, today) })` when the group closes.
 * A charge names the group it is billed in: a group move takes the current month and later along
 * (moveEnrollmentCharges), so the months of a student who moved out are not this group's.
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
      ar: 'لا يمكن حذف هذا الاشتراك لوجود مدفوعات عليه. سجّل الطالب منسحبًا بدلًا من ذلك',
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

/* ------------------------------------------------------------------ months as they come */

/**
 * Note of the future monthly charges cancelled when billing switched to "up to the current month" (tenant migration
 * 0002, which returned what was paid on them to credit). Such a month is billed again when it comes:
 * ensureMonthlyCharges reopens the row, because the unique (plan, month) index refuses a second one.
 */
/** Stored marker (installments.note), compared by the queries above and in account.ts: keep it byte-identical; it is deliberately colloquial — migration 0002 and existing rows carry it. */
export const FUTURE_MONTH_NOTE = 'اتلغى: الشهور بتتحسب لحد الشهر الحالي';

export interface MissingMonth {
  planId: number;
  studentId: number;
  periodMonth: string;
  /** this plan's FUTURE_MONTH_NOTE row for the month: reopened instead of inserting a new one */
  reopenId: number | null;
}

/**
 * The end of the run the previous version billed for a plan stored without an end (it generated every month up
 * front): the last day of its last generated month, or of its start month when it has none (every month it covered
 * was billed by another plan, e.g. a mid-month plan change). Migration 0002 stores it; a plan assigned by the old
 * process during a deploy gets it here. Plans assigned by this version always have an end (monthlyRunEnd).
 * (SQL expression over `sp` = student_plans.)
 */
const LEGACY_RUN_END = sql`(coalesce(
  (select max(l.period_month) from installments l where l.student_plan_id = sp.id and l.kind = 'monthly'),
  date_trunc('month', sp.start_date::timestamp)::date) + interval '1 month' - interval '1 day')::date`;

/**
 * Active monthly plans (optionally of some students) with the run of months they bill by `asOf` — from the start
 * month to `last`: `asOf`'s month, or earlier when the plan's run ends (at the earliest plan / enrollment / group /
 * academic-year end that is not before the start — LEGACY_RUN_END for a plan without an end —, else after
 * DEFAULT_MONTHS; at most MAX_MONTHS: the rules of generateInstallments). A plan whose enrollment is no longer
 * active, or whose group is closed, bills no further month. Columns: id, student_id, group_id, first, last
 * (last < first: nothing is due yet).
 */
function monthlyRuns(asOf: string, studentIds?: readonly number[]): SQL {
  const current = monthStart(asOf);
  return sql`
    select p.id, p.student_id, p.group_id, p.enrollment_id, p.first,
      least(${current}::date, case when p.stop is null then (p.first + make_interval(months => ${DEFAULT_MONTHS - 1}))::date
        else least(date_trunc('month', p.stop::timestamp)::date, (p.first + make_interval(months => ${MAX_MONTHS - 1}))::date) end) as last
    from (
      select sp.id, sp.student_id, e.group_id, sp.enrollment_id, date_trunc('month', sp.start_date::timestamp)::date as first,
        least(
          case when sp.end_date >= sp.start_date then sp.end_date end,
          case when sp.end_date is null then ${LEGACY_RUN_END} end,
          case when e.end_date >= sp.start_date then e.end_date end,
          case when g.end_date >= sp.start_date then g.end_date end,
          case when c.academic_year_end >= sp.start_date then c.academic_year_end end) as stop
      from student_plans sp
      left join enrollments e on e.id = sp.enrollment_id
      left join groups g on g.id = e.group_id
      left join center_settings c on c.id = 1
      where sp.state = 'active' and sp.type = 'monthly' and sp.start_date < ${addMonths(current, 1)}::date
        and (sp.enrollment_id is null or (e.state = 'active' and g.state <> 'closed'))
        ${studentIds ? sql`and sp.student_id = any(${pgArray(studentIds)}::int[])` : sql``}
    ) p`;
}

/**
 * Students that may have a month to bill by `asOf`: one of their active monthly plans does not have its latest due
 * month (the month that just started, a reopenable FUTURE_MONTH_NOTE month), and no other plan bills that month for
 * the student in that group or for the same enrollment (a plan changed mid-month, an enrollment moved to another
 * group). Probes per plan — the cheap check of a whole-center run;
 * missingMonths then looks at those students month by month.
 */
export async function studentsToBill(conn: TenantConn, asOf: string): Promise<number[]> {
  // the plans without their latest month first (one index probe each, usually none), then the other-plan check on
  // those only — over every plan it would hash the whole installments table
  const r = await rows<{ studentId: number }>(conn, sql`
    with c as materialized (
      select r.student_id, r.group_id, r.enrollment_id, r.last
      from (${monthlyRuns(asOf)}) r
      where r.last >= r.first and not exists (
        select 1 from installments o
        where o.student_plan_id = r.id and o.kind = 'monthly' and o.period_month = r.last
          and not (o.state = 'cancelled' and o.note is not distinct from ${FUTURE_MONTH_NOTE}))
    )
    select distinct c.student_id as "studentId" from c
    where not exists (
      select 1 from installments x
      where x.student_id = c.student_id and x.group_id = c.group_id and x.kind = 'monthly' and x.period_month = c.last
        and (x.state <> 'cancelled' or (x.note = ${REFUND_NOTE} and x.enrollment_id = c.enrollment_id)))
      and not exists (
        select 1 from installments y
        where y.student_id = c.student_id and y.enrollment_id = c.enrollment_id and y.kind = 'monthly' and y.period_month = c.last
          and (y.state <> 'cancelled' or y.note = ${REFUND_NOTE}))`);
  return r.map((x) => x.studentId);
}

/**
 * Months that these students' active monthly plans should bill by `asOf` and do not: every period of the plan's run
 * (monthlyRuns) minus the periods the plan already has in any state (except a FUTURE_MONTH_NOTE one, reopened), the
 * periods the student is billed for in that group, or for the same enrollment in any group, by another plan
 * (billedSoFar), and the periods a refund took back from the same enrollment (REFUND_NOTE: a plan change in the month
 * never bills it again).
 */
export function missingMonths(conn: TenantConn, asOf: string, studentIds: readonly number[]): Promise<MissingMonth[]> {
  if (!studentIds.length) return Promise.resolve([]);
  return rows<MissingMonth>(conn, sql`
    with m as (
      select r.id, r.student_id, r.group_id, r.enrollment_id, gs::date as period
      from (${monthlyRuns(asOf, studentIds)}) r
      cross join lateral generate_series(r.first::timestamp, r.last::timestamp, interval '1 month') gs
    )
    select m.id as "planId", m.student_id as "studentId", m.period as "periodMonth", o.id as "reopenId"
    from m
    left join installments o on o.student_plan_id = m.id and o.kind = 'monthly' and o.period_month = m.period
    where (o.id is null or (o.state = 'cancelled' and o.note = ${FUTURE_MONTH_NOTE}))
      -- (no group: nothing matches) kept out of an OR, so this stays an index anti-join
      and not exists (
        select 1 from installments x
        where x.student_id = m.student_id and x.group_id = m.group_id and x.kind = 'monthly' and x.period_month = m.period
          and (x.state <> 'cancelled' or (x.note = ${REFUND_NOTE} and x.enrollment_id = m.enrollment_id)))
      -- the same enrollment in any group (moved: its earlier charges name the old one); another anti-join, not an OR
      and not exists (
        select 1 from installments y
        where y.student_id = m.student_id and y.enrollment_id = m.enrollment_id and y.kind = 'monthly' and y.period_month = m.period
          and (y.state <> 'cancelled' or y.note = ${REFUND_NOTE}))
    order by m.student_id, m.id, m.period`);
}

interface PlanForMonths {
  id: number;
  studentId: number;
  enrollmentId: number | null;
  groupId: number | null;
  amount: number;
  dueDay: number;
  startDate: string;
  endDate: string | null;
  enrollmentEndDate: string | null;
  groupEndDate: string | null;
  academicYearEnd: string | null;
  schedule: { day: number }[] | null;
  discountType: DiscountType;
  discountValue: number;
  prorateFirstMonth: boolean | null;
}

export interface EnsureMonthlyOptions {
  /** only this student's plans (default: every student) */
  studentId?: number;
  /** today (Cairo) by default */
  asOf?: string;
}

/**
 * Bill the months that have started: every active monthly plan (optionally one student's) gets its missing periods
 * up to the current month — with the amount, discount, due day and first-month proration it would have had up
 * front — then the students' credit (money paid ahead) is spent on them, oldest due first.
 * A whole center looks at the students studentsToBill flags; one student is looked at month by month.
 * Safe to repeat and to run concurrently: the students are locked first (the order of every money movement) and
 * the missing months looked up again under the lock; an insert never adds a (plan, month) that exists
 * (installments_plan_month_uq). `tx` must be a transaction. Returns the number of months billed.
 * Runs from MonthlyBillingJob every day, and lazily (refreshMonthlyCharges) before money due is shown or collected.
 */
export async function ensureMonthlyCharges(tx: TenantConn, opts: EnsureMonthlyOptions = {}): Promise<number> {
  const asOf = opts.asOf ?? cairoToday();
  return billMonths(tx, asOf, opts.studentId !== undefined ? [opts.studentId] : await studentsToBill(tx, asOf));
}

/**
 * Rows per multi-row INSERT of charges: the extended query protocol counts a statement's parameters in 16 bits
 * (≤ 65 535) and an installment row binds 10 — 1000 rows stay far below, whatever the center's size.
 */
export const INSERT_CHUNK = 1000;

/** Above this many students the month-by-month lookup is left to the transaction (with JIT off). */
const LOOKUP_FIRST_MAX = 50;
/** Students per transaction of a whole-center run: the student locks are held briefly. */
const BATCH = 500;

/**
 * Lazy form of ensureMonthlyCharges for the screens that show or collect money due (like ensureSessionsForDate):
 * one cheap lookup, and transactions (BATCH students each) only when a month is missing (the daily job has not run).
 */
export async function refreshMonthlyCharges(conn: TenantConn, opts: EnsureMonthlyOptions = {}): Promise<number> {
  const asOf = opts.asOf ?? cairoToday();
  const scope = opts.studentId !== undefined ? [opts.studentId] : await studentsToBill(conn, asOf);
  if (!scope.length) return 0;
  // the usual case — a few students, e.g. one whose month is billed by an earlier plan: no transaction
  if (scope.length <= LOOKUP_FIRST_MAX && !(await missingMonths(conn, asOf, scope)).length) return 0;
  let billed = 0;
  for (let i = 0; i < scope.length; i += BATCH) {
    const part = scope.slice(i, i + BATCH);
    billed += await conn.transaction((tx) => billMonths(tx as unknown as TenantConn, asOf, part));
  }
  return billed;
}

const log = new Logger('MonthlyBilling');

/**
 * refreshMonthlyCharges for read screens (student account, dashboard, dues reminders): a failure (a lock timeout, a
 * deadlock with another money movement) is logged and the screen shows what is billed so far; the daily job and
 * the next read bill the month.
 */
export async function refreshMonthlyChargesQuietly(conn: TenantConn, opts: EnsureMonthlyOptions = {}): Promise<number> {
  try {
    return await refreshMonthlyCharges(conn, opts);
  } catch (e) {
    log.warn(`monthly charges not refreshed${opts.studentId !== undefined ? ` (student ${opts.studentId})` : ''}: ${(e as Error).message}`);
    return 0;
  }
}

/** ensureMonthlyCharges for these students. */
async function billMonths(tx: TenantConn, asOf: string, scope: readonly number[]): Promise<number> {
  if (!scope.length) return 0;
  // a whole center on the 1st of a month: the series-per-plan estimate is far above the real cost and would make
  // Postgres JIT-compile the lookup (~10x slower)
  if (scope.length > LOOKUP_FIRST_MAX) await tx.execute(sql`set local jit = off`);
  const found = await missingMonths(tx, asOf, scope);
  if (!found.length) return 0;
  const locked = await lockStudents(tx, found.map((f) => f.studentId));
  const missing = await missingMonths(tx, asOf, locked);
  if (!missing.length) return 0;

  // TODO(r5): snapshot prorate_first_month on student_plans — the first month reads the live template's flag here
  const plans = await rows<PlanForMonths>(tx, sql`
    select sp.id, sp.student_id as "studentId", sp.enrollment_id as "enrollmentId", e.group_id as "groupId", sp.amount::float8 as amount,
      sp.due_day as "dueDay", sp.start_date as "startDate", coalesce(sp.end_date, ${LEGACY_RUN_END}) as "endDate",
      e.end_date as "enrollmentEndDate", g.end_date as "groupEndDate",
      (select c.academic_year_end from center_settings c where c.id = 1) as "academicYearEnd", g.schedule,
      sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", pp.prorate_first_month as "prorateFirstMonth"
    from student_plans sp
    left join enrollments e on e.id = sp.enrollment_id
    left join groups g on g.id = e.group_id
    left join payment_plans pp on pp.id = sp.plan_id
    where sp.id = any(${pgArray([...new Set(missing.map((m) => m.planId))])}::int[])`);
  const byPlan = new Map(plans.map((p) => [p.id, p]));
  const generated = new Map<number, Map<string, PlannedInstallment>>();
  const monthsOf = (p: PlanForMonths): Map<string, PlannedInstallment> => {
    let months = generated.get(p.id);
    if (!months) {
      const planned = generateInstallments(
        { type: 'monthly', amount: p.amount, installmentsCount: 1, intervalMonths: 1, dueDay: p.dueDay, registrationFee: 0, prorateFirstMonth: !!p.prorateFirstMonth },
        {
          startDate: p.startDate, endDate: p.endDate, enrollmentEndDate: p.enrollmentEndDate, groupEndDate: p.groupEndDate,
          academicYearEnd: p.academicYearEnd, discount: { type: p.discountType, value: p.discountValue },
          scheduleDays: (p.schedule ?? []).map((s) => s.day), asOf,
        },
      );
      months = new Map(planned.map((r) => [r.periodMonth!, r]));
      generated.set(p.id, months);
    }
    return months;
  };

  const fresh: (typeof installments.$inferInsert)[] = [];
  const reopen: { id: number; row: PlannedInstallment; groupId: number | null }[] = [];
  for (const m of missing) {
    const p = byPlan.get(m.planId);
    const row = p ? monthsOf(p).get(m.periodMonth) : undefined;
    if (!p || !row) continue; // the lookup and the generator follow the same rules: a guard only
    if (m.reopenId) {
      reopen.push({ id: m.reopenId, row, groupId: p.groupId });
    } else {
      fresh.push({
        studentPlanId: p.id, studentId: p.studentId, enrollmentId: p.enrollmentId, groupId: p.groupId, kind: 'monthly',
        seqNo: row.seqNo, periodMonth: row.periodMonth, dueDate: row.dueDate, amount: row.amount, discountAmount: row.discountAmount,
      });
    }
  }

  const billed: { studentId: number }[] = [];
  // in statements of INSERT_CHUNK rows (same transaction): one statement binds at most 65 535 parameters, and a whole
  // center's months (thousands of rows × 10) overflowed it — "bind message has N parameter formats but 0 parameters"
  for (let i = 0; i < fresh.length; i += INSERT_CHUNK) {
    billed.push(...await tx.insert(installments).values(fresh.slice(i, i + INSERT_CHUNK)).onConflictDoNothing().returning({ studentId: installments.studentId }));
  }
  if (reopen.length) {
    billed.push(...await rows<{ studentId: number }>(tx, sql`
      update installments i set state = 'open', note = null, due_date = v.due_date, amount = v.amount, discount_amount = v.discount_amount,
        group_id = coalesce(v.group_id, i.group_id)
      from unnest(${pgArray(reopen.map((r) => r.id))}::int[], ${pgArray(reopen.map((r) => r.row.dueDate))}::date[],
                  ${pgArray(reopen.map((r) => r.row.amount))}::numeric[], ${pgArray(reopen.map((r) => r.row.discountAmount))}::numeric[],
                  ${pgArray(reopen.map((r) => r.groupId))}::int[])
        as v(id, due_date, amount, discount_amount, group_id)
      where i.id = v.id and i.state = 'cancelled' and i.note = ${FUTURE_MONTH_NOTE}
        and i.paid_amount = 0 and not exists (select 1 from payment_allocations pa where pa.installment_id = i.id)
      returning i.student_id as "studentId"`));
  }
  // money paid ahead (credit) pays the new months
  if (billed.length) await applyCredit(tx, billed.map((b) => b.studentId));
  return billed.length;
}

/**
 * Monthly charges of active plans for months that have not started yet (left by a version that billed every month up
 * front — a plan assigned by the old process while a deploy switches versions): cancelled like migration 0002 did, paid parts back
 * to credit (spent on the student's open charges), and reopened when their month comes. Returns the number cancelled.
 * Run by the daily job before it bills the current month.
 */
export async function cancelFutureMonths(conn: TenantConn, asOf: string = cairoToday()): Promise<number> {
  // active plans only: a closed plan's later months were kept on purpose (closed from a later date)
  const where = sql`i.kind = 'monthly' and i.state in ('open', 'paid') and i.period_month >= ${addMonths(monthStart(asOf), 1)}::date
    and i.student_plan_id in (select sp.id from student_plans sp where sp.state = 'active')`;
  if (!(await one<{ id: number }>(conn, sql`select i.id from installments i where ${where} limit 1`))) return 0;
  return conn.transaction(async (t) => {
    const tx = t as unknown as TenantConn;
    const r = await cancelWhere(tx, where, FUTURE_MONTH_NOTE);
    if (r.studentIds.length) await applyCredit(tx, r.studentIds);
    return r.cancelled;
  });
}

/**
 * Credit released by migration 0002 while older charges of the student are still open (the future months were paid
 * through a manual or per-group allocation): spent now, oldest due first — what billing the next month would do —
 * so the student does not show overdue with credit in hand. Nothing to do once spent. Run by the daily job;
 * returns the number of allocations made.
 */
export async function spendReleasedCredit(conn: TenantConn): Promise<number> {
  const r = await rows<{ studentId: number }>(conn, sql`
    select distinct p.student_id as "studentId" from payments p
    where p.state = 'posted' and p.unallocated_amount > 0
      and exists (select 1 from installments i where i.student_id = p.student_id and i.state = 'open' and i.residual > 0)
      and exists (select 1 from installments f where f.student_id = p.student_id and f.state = 'cancelled' and f.note = ${FUTURE_MONTH_NOTE})`);
  if (!r.length) return 0;
  return conn.transaction((tx) => applyCredit(tx as unknown as TenantConn, r.map((x) => x.studentId)));
}
