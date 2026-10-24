/**
 * The student page's «التعلّم» tab (L-A1; docs/PHASE9-LMS-PLAN.md §4.2, §10.2): GET LEARNING_PATHS.student(id)
 * (learning:teach) and «إعادة ضبط الأجهزة» DELETE LEARNING_PATHS.studentDevices(id) / studentDevice(id, deviceId)
 * (learning:manage). What the tab shows, per viewer:
 *   courses     the courses the student may study now (ecms_course_access) and the ones with progress, each with its
 *               sources (`paid_*` → `allowed` without canSeeBalances), progress % and last activity — a teacher-limited
 *               user only their own courses;
 *   attempts    the student's quiz attempts (a teacher-limited user: their quizzes / their courses' quizzes);
 *   devices     learning:manage only (else []);
 *   credential  «بيانات الدخول إلى التعلّم» (learning:manage or portal:access, else null): none / active / disabled / locked —
 *               never the PIN, never its hash.
 * A missing student is 404 learn_item_not_found. Releasing devices is audited `lrn-device` (ids and counts only).
 */
import { canManagePortalAccess, localizeDeviceLabel, type AttemptStatus, type L, type LrnDeviceDto, type LrnLearnerSource, type LrnStudentTabDto } from '@ecms/shared';
import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ctx, currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import type { CourseAccess } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { assertManage, iso, lrnAudit, lrnViewer } from '../settings/common.js';
import { shownSources } from './course-access.service.js';
import { lessonDoneSql } from '../learner/lesson-state.js';

/** The credential state of a student's code identity (A2's tables: lrn_student_pins + the code identity). */
export async function credentialState(conn: TenantConn, studentId: number): Promise<NonNullable<LrnStudentTabDto['credential']>> {
  const r = await one<{ status: 'active' | 'disabled'; lockedUntil: Date | string | null; issuedAt: Date | string; lastUsedAt: Date | string | null }>(conn, sql`
    select status, locked_until as "lockedUntil", issued_at as "issuedAt", last_used_at as "lastUsedAt" from lrn_student_pins where student_id = ${studentId}`);
  if (!r) return { state: 'none', issuedAt: null, lastUsedAt: null };
  const locked = r.status === 'active' && r.lockedUntil && new Date(r.lockedUntil).getTime() > Date.now();
  return { state: r.status === 'disabled' ? 'disabled' : locked ? 'locked' : 'active', issuedAt: iso(r.issuedAt), lastUsedAt: iso(r.lastUsedAt) };
}

export async function studentTab(conn: TenantConn, studentId: number, access: CourseAccess): Promise<LrnStudentTabDto> {
  const v = lrnViewer();
  const student = await one<{ id: number }>(conn, sql`select id from students where id = ${studentId}`);
  if (!student) throw learnError('learn_item_not_found');
  const open = await access.forStudent(conn, studentId);
  const sourcesOf = new Map<number, LrnLearnerSource[]>(open.map((c) => [c.courseId, c.sources]));
  const scope = v.teacherId === null ? sql`true` : sql`c.teacher_id = ${v.teacherId}::int`;
  const courses = await rows<{ courseId: number; title: L; lessons: number; completed: number; lastAt: Date | string | null }>(conn, sql`
    select c.id as "courseId", c.title,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as lessons,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published' and ${lessonDoneSql('l', studentId)}) as completed,
      (select max(p.last_at) from lrn_progress p where p.course_id = c.id and p.student_id = ${studentId}) as "lastAt"
    from lrn_courses c
    where (c.id = any(${pgArray(open.map((c) => c.courseId))}::int[])
        or exists (select 1 from lrn_progress p where p.course_id = c.id and p.student_id = ${studentId}))
      and ${scope}
    order by c.sort, c.id`);
  const quizScope = v.teacherId === null ? sql`true`
    : sql`(q.teacher_id = ${v.teacherId}::int or exists (select 1 from lrn_courses qc where qc.id = q.course_id and qc.teacher_id = ${v.teacherId}::int))`;
  const attempts = await rows<{ attemptId: number; quizId: number; quizTitle: L; status: AttemptStatus; score: number | null; maxScore: number | null; submittedAt: Date | string | null }>(conn, sql`
    select a.id as "attemptId", a.quiz_id as "quizId", q.title as "quizTitle", a.status, a.score, a.max_score as "maxScore", a.submitted_at as "submittedAt"
    from lrn_attempts a join lrn_quizzes q on q.id = a.quiz_id
    where a.student_id = ${studentId} and ${quizScope}
    order by a.started_at desc, a.id desc limit 100`);
  const devices: LrnDeviceDto[] = v.manage
    ? (await rows<{ id: number; kind: 'web' | 'app'; label: string | null; firstSeen: Date | string; lastSeen: Date | string; releasedAt: Date | string | null }>(conn, sql`
        select id, kind, label, first_seen as "firstSeen", last_seen as "lastSeen", released_at as "releasedAt"
        from lrn_devices where student_id = ${studentId} order by (released_at is null) desc, last_seen desc limit 50`))
      // Q1: the label in the reader's language (stored in Arabic: learning/video/devices.ts)
      .map((d) => ({ id: d.id, kind: d.kind, label: localizeDeviceLabel(d.label, ctx().lang), firstSeen: iso(d.firstSeen) ?? '', lastSeen: iso(d.lastSeen) ?? '', released: d.releasedAt !== null }))
    : [];
  const credential = v.manage || canManagePortalAccess(currentUser()) ? await credentialState(conn, studentId) : null;
  return {
    studentId,
    courses: courses.map((c) => ({
      courseId: c.courseId, title: c.title, sources: shownSources(sourcesOf.get(c.courseId) ?? [], v.money),
      progressPct: c.lessons ? Math.min(100, Math.round((c.completed * 100) / c.lessons)) : 0, lastActivityAt: iso(c.lastAt),
    })),
    attempts: attempts.map((a) => ({ ...a, submittedAt: iso(a.submittedAt) })),
    devices,
    credential,
  };
}

/** DELETE LEARNING_PATHS.studentDevices(id) / studentDevice(id, deviceId) — «إعادة ضبط الأجهزة» (learning:manage). */
export async function releaseDevices(studentId: number, deviceId?: number): Promise<void> {
  const v = lrnViewer();
  assertManage(v);
  await runInTx(async (tx) => {
    if (!(await one(tx, sql`select 1 from students where id = ${studentId}`))) throw learnError('learn_item_not_found');
    if (deviceId !== undefined && !(await one(tx, sql`select 1 from lrn_devices where id = ${deviceId} and student_id = ${studentId}`))) {
      throw new NotFoundException({ code: 'not_found' });
    }
    const r = await tx.execute(sql`
      update lrn_devices set released_at = now(), released_by = ${v.userId}
      where student_id = ${studentId} and released_at is null ${deviceId !== undefined ? sql`and id = ${deviceId}` : sql``}`);
    const n = r.rowCount ?? 0;
    if (n) await lrnAudit(tx, 'lrn-device', deviceId ?? null, 'update', { studentId: [null, studentId], released: [null, n] });
  });
}
