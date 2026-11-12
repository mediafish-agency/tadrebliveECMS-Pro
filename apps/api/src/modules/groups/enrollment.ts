/**
 * Enrollment: capacity check under SELECT … FOR UPDATE on the group, waitlist when full (on request),
 * grade-mismatch warnings, and an automatic student plan from the group's default plan.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, type EnrollRequest, type EnrollResponse, type L, type RefundClosedPlan, type ScheduleSlot } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { enrollments } from '../../db/tenant.schema.js';
import { apiError } from '../../core/http/errors.js';
import type { DiscountType } from '../billing/billing.logic.js';
import { maxDate } from '../billing/dates.js';
import { lockStudents } from '../billing/ledger.js';
import { closeEnrollmentPlans, closeGeneralPlans, createStudentPlan, loadTemplate, moveEnrollmentCharges } from '../billing/plans.js';
import { replanEnrollmentFromStart } from '../billing/replan.js';
import { loadCenter, one, pgArray, rows } from '../billing/sql.js';
import { noteCapacity } from '../notifications/events.js';
import { trustedScope } from '../../registry/scope.js';
import { writeAudit, type AuditEntry } from '../../registry/write/audit.js';
import { validateWrite } from '../../registry/write/validator.js';
import { lockRows, updateRecord } from '../../registry/write-ops.js';

export interface LockedGroup {
  id: number;
  name: string;
  gradeId: number;
  teacherId: number;
  capacity: number;
  state: string;
  active: boolean;
  startDate: string;
  endDate: string | null;
  defaultPlanId: number;
  schedule: ScheduleSlot[];
  activeCount: number;
}

export const MSG = {
  groupFull: { ar: 'المجموعة مكتملة', en: 'Group is full' },
  groupClosed: { ar: 'هذه المجموعة مغلقة، ولا يمكن إضافة طلاب إليها', en: 'This group is closed' },
  alreadyEnrolled: { ar: 'الطالب مشترك في هذه المجموعة بالفعل', en: 'Student is already enrolled in this group' },
  alreadyWaitlisted: { ar: 'الطالب مسجل في قائمة الانتظار بالفعل', en: 'Student is already on the waitlist' },
  studentNotFound: { ar: 'هذا الطالب غير موجود', en: 'Student not found' },
  gradeMismatch: { ar: 'الصف الدراسي للطالب يختلف عن الصف الدراسي للمجموعة', en: "Student's grade differs from the group's grade" },
  studentInactive: { ar: 'هذا الطالب غير مستمر (موقوف أو منسحب)', en: 'Student is not active' },
  startAfterEnd: { ar: 'لا يمكن أن يكون تاريخ البداية بعد تاريخ نهاية الاشتراك', en: "The start date can't be after the enrollment's end date" },
  startAfterGroupEnd: { ar: 'لا يمكن أن يكون تاريخ البداية بعد تاريخ نهاية المجموعة', en: "The start date can't be after the group's end date" },
} satisfies Record<string, L>;

/**
 * Lock the group row (serializes enrollments of this group), THEN count its active enrollments.
 * Two statements on purpose: under READ COMMITTED a statement's snapshot is taken when it starts, i.e. before it
 * waits for the row lock, so a count inside the locking SELECT misses the enrollment committed by the transaction
 * it waited for (two concurrent enrollments could both take the last seat). The second statement gets a fresh
 * snapshot taken after the lock is held.
 */
export async function lockGroup(tx: TenantConn, groupId: number, excludeEnrollmentId: number | null = null): Promise<LockedGroup> {
  const g = await one<Omit<LockedGroup, 'activeCount'>>(tx, sql`
    select g.id, g.name, g.grade_id as "gradeId", g.teacher_id as "teacherId", g.capacity, g.state, g.active, g.start_date as "startDate", g.end_date as "endDate",
      g.default_plan_id as "defaultPlanId", g.schedule
    from groups g where g.id = ${groupId} for update of g`);
  if (!g) throw apiError(404, 'group_not_found', { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' });
  const c = await one<{ n: number }>(tx, sql`
    select count(*)::int as n from enrollments e where e.group_id = ${groupId} and e.state = 'active'
      ${excludeEnrollmentId ? sql`and e.id <> ${excludeEnrollmentId}` : sql``}`);
  return { ...g, activeCount: c?.n ?? 0 };
}

export function assertGroupOpen(g: LockedGroup): void {
  if (g.state === 'closed' || !g.active) throw apiError(409, 'group_closed', MSG.groupClosed);
}

/** Default enrollment start: today, or the group's start date when it has not started yet. */
export const defaultStartDate = (g: Pick<LockedGroup, 'startDate'>): string => maxDate([cairoToday(), g.startDate]);

interface StudentLite {
  id: number;
  gradeId: number | null;
  status: string;
  active: boolean;
}

/**
 * Enroll students in a group (POST /api/groups/:id/enroll and the import hook).
 * Per-student problems are reported, not thrown, so one bad row never blocks the rest.
 */
export async function enrollStudents(tx: TenantConn, groupId: number, req: EnrollRequest, userId: number | null = null): Promise<EnrollResponse> {
  const res: EnrollResponse = { enrolled: [], waitlisted: [], errors: [], warnings: [] };
  const g = await lockGroup(tx, groupId);
  assertGroupOpen(g);
  const ids = [...new Set(req.studentIds)];
  if (!ids.length) return res;

  const [students, open] = await Promise.all([
    rows<StudentLite>(tx, sql`
      select id, grade_id as "gradeId", status, active from students where id = any(${pgArray(ids)}::int[])`),
    rows<{ studentId: number; state: string }>(tx, sql`
      select student_id as "studentId", state from enrollments
      where group_id = ${groupId} and student_id = any(${pgArray(ids)}::int[]) and state in ('active', 'waitlist', 'suspended')`),
  ]);
  const byId = new Map(students.map((s) => [s.id, s]));
  const openBy = new Map(open.map((o) => [o.studentId, o.state]));
  const startDate = req.startDate ?? defaultStartDate(g);
  let seats = g.capacity - g.activeCount;
  const toInsert: { studentId: number; state: 'active' | 'waitlist' }[] = [];

  for (const studentId of ids) {
    const s = byId.get(studentId);
    if (!s) {
      res.errors.push({ studentId, code: 'student_not_found', message: MSG.studentNotFound });
      continue;
    }
    const existing = openBy.get(studentId);
    if (existing) {
      res.errors.push({ studentId, code: 'already_enrolled', message: existing === 'waitlist' ? MSG.alreadyWaitlisted : MSG.alreadyEnrolled });
      continue;
    }
    if (!s.active || s.status !== 'active') res.warnings.push({ studentId, code: 'student_inactive', message: MSG.studentInactive });
    if (s.gradeId != null && s.gradeId !== g.gradeId) res.warnings.push({ studentId, code: 'grade_mismatch', message: MSG.gradeMismatch });
    if (seats > 0) {
      seats--;
      toInsert.push({ studentId, state: 'active' });
    } else if (req.waitlist) {
      toInsert.push({ studentId, state: 'waitlist' });
    } else {
      res.errors.push({ studentId, code: 'group_full', message: MSG.groupFull });
    }
  }
  if (!toInsert.length) return res;

  // the students in id order before anything else touches them (the insert's foreign-key locks included), like every
  // money movement: no deadlock with a whole-center monthly run
  await lockStudents(tx, toInsert.map((t) => t.studentId));
  const created = await tx.insert(enrollments).values(toInsert.map((t) => ({
    studentId: t.studentId, groupId, state: t.state, startDate, createdBy: userId, updatedBy: userId,
  }))).returning({ id: enrollments.id, studentId: enrollments.studentId, state: enrollments.state });

  const actives = created.filter((c) => c.state === 'active');
  if (actives.length) {
    const planId = req.planId ?? g.defaultPlanId;
    const [template, center] = await Promise.all([loadTemplate(tx, planId), loadCenter(tx)]);
    for (const e of actives) {
      await createStudentPlan(tx, {
        studentId: e.studentId,
        enrollmentId: e.id,
        planId,
        startDate,
        discountType: req.discountType ?? 'none',
        discountValue: req.discountValue ?? 0,
        discountReason: req.discountReason ?? null,
      }, userId, {
        template,
        academicYearEnd: center.academicYearEnd,
        fresh: true,
        enrollment: { id: e.id, studentId: e.studentId, groupId, groupEndDate: g.endDate, schedule: g.schedule },
      });
    }
  }
  for (const c of created) (c.state === 'active' ? res.enrolled : res.waitlisted).push(c.studentId);
  const seatsBefore = g.capacity - g.activeCount;
  await noteCapacity(tx, g, seatsBefore, seatsBefore - res.enrolled.length, res.waitlisted.length);
  return res;
}

interface EnrollmentBillingRow {
  id: number;
  studentId: number;
  groupId: number;
  state: string;
  startDate: string;
  endDate: string | null;
  groupStartDate: string;
  defaultPlanId: number;
  hasPlan: boolean;
  /** inserted by the current transaction (engine create / import) — not a promotion or reactivation */
  createdNow: boolean;
  /**
   * terms of the enrollment's latest earlier plan (reactivation keeps the student's plan and discount, and the price
   * when «تعديل الخطة» set one: termsFrom)
   */
  lastPlan: {
    planId: number | null; discountType: DiscountType; discountValue: number; discountReason: string | null; discountNote: string | null;
    amount: number; termsFrom: string | null;
  } | null;
}

/**
 * First billable day when an existing enrollment becomes active (waitlist promotion, reactivation after a
 * withdrawal/suspension): the activation day — never earlier than the enrollment's own start or the group's start.
 */
export const activationStartDate = (enrollmentStart: string, groupStart: string, today: string): string =>
  maxDate([enrollmentStart, groupStart, today]);

/**
 * Make sure an active enrollment has its plan.
 * - Enrollment created in this transaction (generic engine / import): billed from its start date as entered.
 * - Waitlist promotion or reactivation: billed from the activation day (activationStartDate), not from the
 *   original start date; a promoted waitlist entry also gets that start date (it starts now). A reactivated
 *   enrollment keeps its previous plan and discount, and months already billed are skipped (createStudentPlan).
 */
export async function ensureEnrollmentPlan(tx: TenantConn, enrollmentId: number, userId: number | null): Promise<void> {
  const e = await one<EnrollmentBillingRow>(tx, sql`
    select e.id, e.student_id as "studentId", e.group_id as "groupId", e.state, e.start_date as "startDate", e.end_date as "endDate",
      g.start_date as "groupStartDate", g.default_plan_id as "defaultPlanId", e.created_at = now() as "createdNow",
      exists (select 1 from student_plans sp where sp.enrollment_id = e.id and sp.state = 'active') as "hasPlan",
      (select json_build_object('planId', sp.plan_id, 'discountType', sp.discount_type, 'discountValue', sp.discount_value::float8,
          'discountReason', sp.discount_reason, 'discountNote', sp.discount_note, 'amount', sp.amount::float8, 'termsFrom', sp.terms_from)
        from student_plans sp where sp.enrollment_id = e.id order by sp.id desc limit 1) as "lastPlan"
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e || e.state !== 'active' || e.hasPlan) return;

  let startDate = e.startDate;
  if (!e.createdNow) {
    startDate = activationStartDate(e.startDate, e.groupStartDate, cairoToday());
    if (!e.lastPlan && startDate !== e.startDate) {
      // promoted from the waitlist: the enrollment starts now (rosters and the account follow start_date)
      await tx.execute(sql`update enrollments set start_date = ${startDate}::date, updated_at = now() where id = ${e.id}`);
    }
  }
  const last = e.lastPlan;
  await createStudentPlan(tx, {
    studentId: e.studentId,
    enrollmentId: e.id,
    planId: last?.planId ?? e.defaultPlanId,
    startDate,
    endDate: e.endDate && e.endDate >= startDate ? e.endDate : null,
    discountType: last?.discountType ?? 'none',
    discountValue: last?.discountValue ?? 0,
    discountReason: last?.discountReason ?? null,
    discountNote: last?.discountNote ?? null,
  }, userId, { fresh: true, ...(last?.termsFrom && last.planId ? { amount: last.amount } : {}) });
}

/**
 * Billing side of an enrollment update (the enrollment afterUpdate hook): billing runs only while the enrollment
 * is active. Becoming active creates the plan (ensureEnrollmentPlan); any other state — withdrawn, suspended,
 * completed, back to the waitlist — closes the plan and cancels the charges from today (or the day after the
 * enrollment's end date when earlier), moving prepaid amounts to credit (closeEnrollmentPlans). A new start date of an
 * active enrollment re-plans its dues from that date (replanEnrollmentFromStart: a form edit, an import and the
 * list's «تعديل جماعي» alike); not active: the date only. A new group takes the enrollment's charges of the current
 * month and later along (moveEnrollmentCharges), first.
 */
export async function syncEnrollmentBilling(tx: TenantConn, enrollmentId: number, changed: Record<string, unknown>, userId: number | null): Promise<void> {
  const groupId = changed['groupId'];
  if (typeof groupId === 'number') await moveEnrollmentCharges(tx, enrollmentId, groupId, userId);
  const state = changed['state'];
  if (state === 'active') await ensureEnrollmentPlan(tx, enrollmentId, userId);
  else if (typeof state === 'string') await closeEnrollmentPlans(tx, enrollmentId, cairoToday());
  else if ('startDate' in changed) await replanEnrollmentFromStart(tx, enrollmentId, userId);
}

/**
 * An enrollment's dates as an edit would leave them (enrollment beforeUpdate; the row is locked by the engine): the start
 * never after the enrollment's end (422 start_after_end) nor, when the start changes, after the group's end (422
 * start_after_group_end — a plan ignores an end before its start and would bill on). Only when a date changes, so an
 * unrelated edit of an old record is never refused.
 */
export async function checkEnrollmentDates(tx: TenantConn, id: number, values: Record<string, unknown>): Promise<void> {
  if (!('startDate' in values) && !('endDate' in values)) return;
  const cur = await one<{ startDate: string; endDate: string | null; groupEndDate: string | null }>(tx, sql`
    select e.start_date as "startDate", e.end_date as "endDate", g.end_date as "groupEndDate"
    from enrollments e join groups g on g.id = e.group_id where e.id = ${id}`);
  if (!cur) return;
  const start = typeof values['startDate'] === 'string' ? values['startDate'] : cur.startDate;
  const end = 'endDate' in values ? (typeof values['endDate'] === 'string' ? values['endDate'] : null) : cur.endDate;
  if (start === cur.startDate && end === cur.endDate) return;
  if (end && start > end) throw apiError(422, 'start_after_end', MSG.startAfterEnd, { id, startDate: start, endDate: end });
  if (start !== cur.startDate && cur.groupEndDate && start > cur.groupEndDate) {
    throw apiError(422, 'start_after_group_end', MSG.startAfterGroupEnd, { id, startDate: start, groupEndDate: cur.groupEndDate });
  }
}

/* ------------------------------------------------------------------ withdraw from all groups (refunds) */

/** Enrollment states a «سحب الطالب من جميع المجموعات» ends. */
export const OPEN_ENROLLMENT_STATES = ['active', 'waitlist', 'suspended'] as const;
export type OpenEnrollmentState = (typeof OPEN_ENROLLMENT_STATES)[number];

/**
 * Lock the student's open enrollments (id order) BEFORE the student row: the engine's order for an enrollment edit
 * (enrollment row, then the student lock in the billing hook), so a refund that withdraws the student does not deadlock
 * with a concurrent enrollment PATCH. FOR NO KEY UPDATE: it still waits for (and blocks) an engine edit's FOR UPDATE,
 * but not the KEY SHARE locks of inserts that reference the enrollment (a plan, an attendance row). Returns the ids.
 */
export async function lockOpenEnrollments(tx: TenantConn, studentId: number): Promise<number[]> {
  const r = await rows<{ id: number }>(tx, sql`
    select id from enrollments where student_id = ${studentId} and state in ('active', 'waitlist', 'suspended') order by id for no key update`);
  return r.map((x) => x.id);
}

/**
 * End date of an enrollment withdrawn today: today, but never before its start (an enrollment that has not started
 * yet ends on its start day) and never after an end it already had.
 */
export const withdrawEndDate = (startDate: string, endDate: string | null, today: string): string =>
  maxDate([startDate, endDate && endDate < today ? endDate : today]);

export interface WithdrawnEnrollment {
  enrollmentId: number;
  groupId: number;
  groupName: string;
  previousState: OpenEnrollmentState;
}

/** What «سحب الطالب من جميع المجموعات» ended. */
export interface StudentWithdrawal {
  enrollments: WithdrawnEnrollment[];
  /** general plans (no enrollment) closed with the student */
  plans: RefundClosedPlan[];
}

/**
 * «سحب الطالب من جميع المجموعات» (a refund that deactivates the student): every open enrollment (active, waitlist,
 * suspended) gets state 'withdrawn', its end date (withdrawEndDate) and the reason; the student's general plans (no
 * enrollment: they bill the student, not a group) close from today the same way (closeGeneralPlans); then the student's
 * status becomes 'withdrawn' («منسحب»). Enrollments and the student go through the engine's write path (trustedScope,
 * lockRows, validateWrite, updateRecord), so the enrollment hooks close the plans exactly as a manual withdrawal does
 * (syncEnrollmentBilling → closeEnrollmentPlans: charges due from today cancelled, what was paid on them back to
 * credit, a paid registration fee kept), with the same stamps and audit. Every audit entry (the plan closes too) carries
 * the reason and the refund number (`refundNo`, none in a preview).
 *
 * The caller checked payment:refund (an accountant has no enrollment:update: trustedScope skips that check), holds the
 * student lock and locked the open enrollments first (lockOpenEnrollments).
 */
export async function withdrawStudent(
  tx: TenantConn, studentId: number, opts: { reason: string; refundNo?: string | null },
): Promise<StudentWithdrawal> {
  const today = cairoToday();
  const tag = (entry: AuditEntry): AuditEntry => ({
    ...entry,
    changes: { ...entry.changes, reason: [null, opts.reason], ...(opts.refundNo ? { refundNo: [null, opts.refundNo] } : {}) },
  });

  const open = await rows<{ id: number; groupId: number; groupName: string; state: OpenEnrollmentState; startDate: string; endDate: string | null }>(tx, sql`
    select e.id, e.group_id as "groupId", g.name as "groupName", e.state, e.start_date as "startDate", e.end_date as "endDate"
    from enrollments e join groups g on g.id = e.group_id
    where e.student_id = ${studentId} and e.state in ('active', 'waitlist', 'suspended')
    order by e.id`);
  const done: WithdrawnEnrollment[] = [];
  if (open.length) {
    const ew = trustedScope('enrollment', tx);
    const locked = await lockRows(ew, open.map((e) => e.id), ['state', 'endDate', 'withdrawReason']);
    const audit: AuditEntry[] = [];
    // the caller refuses teacher-limited users (canRefund): every open enrollment is in scope; never a partial withdrawal
    const missing = open.filter((e) => !locked.has(e.id));
    if (missing.length) {
      throw apiError(403, 'record_rule', { ar: 'لا يمكنك سحب الطالب من مجموعات خارج نطاق صلاحياتك', en: 'Some of these groups are outside your access rules' },
        { model: 'enrollment', ids: missing.map((e) => e.id) });
    }
    for (const e of open) {
      const old = locked.get(e.id)!;
      const values = validateWrite(ew.binding, { state: 'withdrawn', endDate: withdrawEndDate(e.startDate, e.endDate, today), withdrawReason: opts.reason }, 'update');
      if (await updateRecord(ew, old, values, { audit })) {
        done.push({ enrollmentId: e.id, groupId: e.groupId, groupName: e.groupName, previousState: e.state });
      }
    }
    await writeAudit(ew, audit.map(tag));
  }

  // general plans: closed from today like an enrollment that ends
  const closed = await closeGeneralPlans(tx, studentId, today);
  const plans: RefundClosedPlan[] = [];
  if (closed.length) {
    const names = await rows<{ id: number; ar: string | null; en: string | null }>(tx, sql`
      select sp.id, pp.name_ar as ar, coalesce(nullif(pp.name_en, ''), pp.name_ar) as en
      from student_plans sp left join payment_plans pp on pp.id = sp.plan_id where sp.id = any(${pgArray(closed.map((c) => c.studentPlanId))}::int[])`);
    for (const c of closed) {
      const n = names.find((x) => x.id === c.studentPlanId);
      plans.push({ studentPlanId: c.studentPlanId, type: c.type, planName: n?.ar ? { ar: n.ar, en: n.en ?? n.ar } : null });
    }
    await writeAudit(trustedScope('student-plan', tx), closed.map((c) => tag({ recordId: c.studentPlanId, action: 'update', changes: { state: ['active', 'closed'] } })));
  }

  const sw = trustedScope('student', tx);
  const student = (await lockRows(sw, [studentId], ['status'])).get(studentId);
  if (student && student['status'] !== 'withdrawn') {
    const audit: AuditEntry[] = [];
    await updateRecord(sw, student, validateWrite(sw.binding, { status: 'withdrawn' }, 'update'), { audit });
    await writeAudit(sw, audit.map(tag));
  }
  return { enrollments: done, plans };
}
