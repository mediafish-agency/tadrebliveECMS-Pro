/**
 * COURSE_ACCESS (learning/contracts.ts) — L-A1's provider over the two SQL functions of tenant 0017 (docs/PHASE9-LMS-PLAN.md
 * §3.2): `ecms_course_access(student, on)` (what ONE student may study on a Cairo day: one row per matching rule or live
 * grant, published courses only) and its set-based mirror `ecms_course_learners(course, on)` (staff lists and
 * analytics; never the per-student function in a loop).
 *
 * LIVE: nothing is cached across requests — a voided payment, a withdrawal, a revoked grant or a switched setting takes
 * effect on the next call. Inside ONE request the per-student answer is memoized (the learner's page asks once per
 * student and day; `canStudyUnit` reuses it), keyed by the request context — a call outside a request (a job) is never
 * memoized. `on` defaults to today in Cairo.
 */
import { Injectable } from '@nestjs/common';
import { cairoToday, type LrnLearnerSource } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';
import type { CourseAccess, StudentCourseAccess } from '../contracts.js';

interface AccessRow {
  courseId: number;
  unitId: number | null;
  source: LrnLearnerSource;
}

/** The request's memo (per context object: one request). */
const memo = new WeakMap<object, Map<string, Promise<StudentCourseAccess[]>>>();

/** Group the function's rows per course (whole course, or the units opened; every source once). */
export function groupAccess(list: AccessRow[]): StudentCourseAccess[] {
  const by = new Map<number, StudentCourseAccess>();
  for (const r of list) {
    let c = by.get(r.courseId);
    if (!c) by.set(r.courseId, (c = { courseId: r.courseId, whole: false, unitIds: [], sources: [] }));
    if (r.unitId === null) c.whole = true;
    else if (!c.unitIds.includes(r.unitId)) c.unitIds.push(r.unitId);
    if (!c.sources.includes(r.source)) c.sources.push(r.source);
  }
  const out = [...by.values()].sort((a, b) => a.courseId - b.courseId);
  for (const c of out) {
    c.unitIds.sort((a, b) => a - b);
    c.sources.sort();
    if (c.whole) c.unitIds = [];
  }
  return out;
}

/** The raw rows of ecms_course_access for one student (exported for the specs). */
export function courseAccessRows(conn: TenantConn, studentId: number, on: string = cairoToday()): Promise<AccessRow[]> {
  return rows<AccessRow>(conn, sql`
    select course_id as "courseId", unit_id as "unitId", source from ecms_course_access(${studentId}::int, ${on}::date)
    order by course_id, unit_id nulls first, source`);
}

export interface CourseLearner {
  studentId: number;
  unitIds: number[] | 'all';
  sources: LrnLearnerSource[];
}

@Injectable()
export class CourseAccessService implements CourseAccess {
  forStudent(conn: TenantConn, studentId: number, on: string = cairoToday()): Promise<StudentCourseAccess[]> {
    const c = maybeCtx();
    const key = `${studentId}|${on}`;
    let m = c ? memo.get(c) : undefined;
    if (c && !m) memo.set(c, (m = new Map()));
    const hit = m?.get(key);
    if (hit) return hit;
    const p = courseAccessRows(conn, studentId, on).then(groupAccess);
    m?.set(key, p);
    // a failed read is never memoized
    p.catch(() => m?.delete(key));
    return p;
  }

  async canStudyUnit(conn: TenantConn, studentId: number, courseId: number, unitId: number, on?: string): Promise<boolean> {
    const c = (await this.forStudent(conn, studentId, on)).find((x) => x.courseId === courseId);
    return !!c && (c.whole || c.unitIds.includes(unitId));
  }

  async learners(conn: TenantConn, courseId: number, on: string = cairoToday()): Promise<CourseLearner[]> {
    const list = await rows<{ studentId: number; unitId: number | null; source: LrnLearnerSource }>(conn, sql`
      select student_id as "studentId", unit_id as "unitId", source from ecms_course_learners(${courseId}::int, ${on}::date)
      order by student_id, unit_id nulls first, source`);
    const by = new Map<number, CourseLearner>();
    for (const r of list) {
      let l = by.get(r.studentId);
      if (!l) by.set(r.studentId, (l = { studentId: r.studentId, unitIds: [], sources: [] }));
      if (r.unitId === null) l.unitIds = 'all';
      else if (l.unitIds !== 'all' && !l.unitIds.includes(r.unitId)) l.unitIds.push(r.unitId);
      if (!l.sources.includes(r.source)) l.sources.push(r.source);
    }
    for (const l of by.values()) {
      if (l.unitIds !== 'all') l.unitIds.sort((a, b) => a - b);
      l.sources.sort();
    }
    return [...by.values()];
  }
}

/** A learner source as a user without money access sees it: `paid_*` → `allowed` (never «شهر مدفوع» to a teacher). */
export function shownSources(sources: readonly LrnLearnerSource[], money: boolean): LrnLearnerSource[] {
  if (money) return [...sources];
  const out: LrnLearnerSource[] = [];
  for (const s of sources) {
    const v: LrnLearnerSource = s === 'paid_month' || s === 'paid_full' ? 'allowed' : s;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}
