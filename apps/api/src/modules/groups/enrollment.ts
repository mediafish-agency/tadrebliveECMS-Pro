/**
 * Enrollment: capacity check under SELECT … FOR UPDATE on the group, waitlist when full (on request),
 * grade-mismatch warnings, and an automatic student plan from the group's default plan.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, type EnrollRequest, type EnrollResponse, type L, type ScheduleSlot } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { enrollments } from '../../db/tenant.schema.js';
import { apiError } from '../../core/http/errors.js';
import { maxDate } from '../billing/dates.js';
import { createStudentPlan, loadTemplate } from '../billing/plans.js';
import { loadCenter, one, pgArray, rows } from '../billing/sql.js';

export interface LockedGroup {
  id: number;
  name: string;
  gradeId: number;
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
  groupFull: { ar: 'المجموعة كاملة', en: 'Group is full' },
  groupClosed: { ar: 'المجموعة دي مقفولة، مينفعش نضيف فيها طلاب', en: 'This group is closed' },
  alreadyEnrolled: { ar: 'الطالب مشترك في المجموعة دي بالفعل', en: 'Student is already enrolled in this group' },
  alreadyWaitlisted: { ar: 'الطالب على قائمة الانتظار بالفعل', en: 'Student is already on the waitlist' },
  studentNotFound: { ar: 'الطالب ده مش موجود', en: 'Student not found' },
  gradeMismatch: { ar: 'الطالب في صف دراسي غير صف المجموعة', en: "Student's grade differs from the group's grade" },
  studentInactive: { ar: 'الطالب ده مش مستمر (موقوف أو منسحب)', en: 'Student is not active' },
} satisfies Record<string, L>;

/** Lock the group row (serializes enrollments of this group) and count its active enrollments. */
export async function lockGroup(tx: TenantConn, groupId: number, excludeEnrollmentId: number | null = null): Promise<LockedGroup> {
  const g = await one<LockedGroup>(tx, sql`
    select g.id, g.name, g.grade_id as "gradeId", g.capacity, g.state, g.active, g.start_date as "startDate", g.end_date as "endDate",
      g.default_plan_id as "defaultPlanId", g.schedule,
      (select count(*)::int from enrollments e where e.group_id = g.id and e.state = 'active'
        ${excludeEnrollmentId ? sql`and e.id <> ${excludeEnrollmentId}` : sql``}) as "activeCount"
    from groups g where g.id = ${groupId} for update of g`);
  if (!g) throw apiError(404, 'group_not_found', { ar: 'المجموعة دي مش موجودة', en: 'Group not found' });
  return g;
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
  return res;
}

/** Make sure an active enrollment has its plan (enrollment created by the generic engine / waitlist promotion). */
export async function ensureEnrollmentPlan(tx: TenantConn, enrollmentId: number, userId: number | null): Promise<void> {
  const e = await one<{ id: number; studentId: number; groupId: number; state: string; startDate: string; defaultPlanId: number; hasPlan: boolean }>(tx, sql`
    select e.id, e.student_id as "studentId", e.group_id as "groupId", e.state, e.start_date as "startDate", g.default_plan_id as "defaultPlanId",
      exists (select 1 from student_plans sp where sp.enrollment_id = e.id and sp.state = 'active') as "hasPlan"
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e || e.state !== 'active' || e.hasPlan) return;
  await createStudentPlan(tx, { studentId: e.studentId, enrollmentId: e.id, planId: e.defaultPlanId, startDate: e.startDate }, userId, { fresh: true });
}
