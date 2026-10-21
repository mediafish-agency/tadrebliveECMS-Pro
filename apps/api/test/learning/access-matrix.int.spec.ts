/**
 * L-A1 — the access rule matrix and the query plans (docs/PHASE9-LMS-PLAN.md §3.1–§3.2, §13.2 row A1) over the REAL SQL
 * functions of tenant 0017 through COURSE_ACCESS (CourseAccessService): every rule kind × inside / outside its window ×
 * the student's status (allowed_statuses, archived), the enrollment's state and dates, the installment's settlement
 * (residual, state, month, scope group / family / grade, a group-less plan), the course's status, unit-level rules,
 * grants (live, revoked, dated); LIVE (a voided payment closes the month on the next call), memoized only inside one
 * request; the set-based mirror ecms_course_learners agrees with the per-student function for every course; and the
 * plan of ecms_course_access's body on a center of 3 000 students uses the student's own rows by index (no sequential
 * scan of students, enrollments, installments or grants).
 */
import { addCourse, addRule, addStudent, enroll, installment, openLearningWorld, sql, type Center } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { CourseAccessService, courseAccessRows } from '../../src/learning/access/course-access.service.js';

const w = await openLearningWorld();
const svc = new CourseAccessService();
const ON = '2026-10-15';
const MONTH = '2026-10-01';
let c: Center;

beforeAll(() => {
  if (w.up) c = w.c1;
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const courseOf = async (studentId: number, courseId: number, on = ON) => (await svc.forStudent(c.db, studentId, on)).find((x) => x.courseId === courseId) ?? null;
const opens = async (studentId: number, courseId: number, on = ON) => (await courseOf(studentId, courseId, on)) !== null;

/** A fresh published course with one rule; returns the course id. */
async function ruled(rule: Record<string, unknown>, o: { status?: 'draft' | 'published' | 'archived' } = {}): Promise<number> {
  const course = await addCourse(c, { status: o.status ?? 'published' });
  await addRule(c, course.id, rule);
  return course.id;
}

describe.skipIf(!w.up)('the rule matrix (ecms_course_access through COURSE_ACCESS)', () => {
  it('all_students: allowed statuses, archived students, the rule window, inactive rules, the course status', async () => {
    const course = await ruled({ kind: 'all_students' });
    const s = await addStudent(c);
    const suspended = await addStudent(c, { status: 'suspended' });
    const archived = await addStudent(c, { active: false });
    expect(await opens(s, course)).toBe(true);
    expect(await courseOf(s, course)).toEqual({ courseId: course, whole: true, unitIds: [], sources: ['all_students'] });
    expect(await opens(suspended, course)).toBe(false);
    expect(await opens(archived, course)).toBe(false);
    // the center widens learning's statuses: the suspended student studies, the archived one never
    await c.db.execute(sql`update lrn_settings set allowed_statuses = '{active,suspended}' where id = 1`);
    expect(await opens(suspended, course)).toBe(true);
    expect(await opens(archived, course)).toBe(false);
    await c.db.execute(sql`update lrn_settings set allowed_statuses = '{active}' where id = 1`);
    // the window (inclusive on both ends)
    for (const [startsOn, endsOn, inside] of [[ON, ON, true], ['2026-10-16', null, false], [null, '2026-10-14', false], ['2026-10-01', '2026-10-31', true]] as const) {
      const k = await ruled({ kind: 'all_students', starts_on: startsOn, ends_on: endsOn });
      expect(await opens(s, k), `${startsOn}…${endsOn}`).toBe(inside);
    }
    expect(await opens(s, await ruled({ kind: 'all_students', active: false }))).toBe(false);
    expect(await opens(s, await ruled({ kind: 'all_students' }, { status: 'draft' }))).toBe(false);
    expect(await opens(s, await ruled({ kind: 'all_students' }, { status: 'archived' }))).toBe(false);
  });

  it('group: a live enrollment in the group (state active, the day within its dates)', async () => {
    const course = await ruled({ kind: 'group', group_id: c.seeds.groups.a1 });
    const live = await addStudent(c);
    await enroll(c, live, c.seeds.groups.a1);
    const ended = await addStudent(c);
    await enroll(c, ended, c.seeds.groups.a1, { end: '2026-10-14' });
    const future = await addStudent(c);
    await enroll(c, future, c.seeds.groups.a1, { start: '2026-10-16' });
    const withdrawn = await addStudent(c);
    await enroll(c, withdrawn, c.seeds.groups.a1, { state: 'withdrawn' });
    const other = await addStudent(c);
    await enroll(c, other, c.seeds.groups.a2);
    const lastDay = await addStudent(c);
    await enroll(c, lastDay, c.seeds.groups.a1, { start: ON, end: ON });
    expect([await opens(live, course), await opens(ended, course), await opens(future, course), await opens(withdrawn, course), await opens(other, course), await opens(lastDay, course)])
      .toEqual([true, false, false, false, false, true]);
    // a status outside allowed_statuses closes it whatever the enrollment says
    await c.db.execute(sql`update students set status = 'withdrawn' where id = ${live}`);
    expect(await opens(live, course)).toBe(false);
  });

  it('group_family: any group of the teacher × subject × grade', async () => {
    const course = await ruled({ kind: 'group_family', teacher_id: c.seeds.teachers.a, subject_id: c.seeds.subjects.math, grade_id: c.seeds.grades.g1 });
    const [inA1, inA2, inA3, inB1] = [await addStudent(c), await addStudent(c), await addStudent(c), await addStudent(c)];
    await enroll(c, inA1, c.seeds.groups.a1);
    await enroll(c, inA2, c.seeds.groups.a2);
    await enroll(c, inA3, c.seeds.groups.a3);
    await enroll(c, inB1, c.seeds.groups.b1);
    expect([await opens(inA1, course), await opens(inA2, course), await opens(inA3, course), await opens(inB1, course)]).toEqual([true, true, false, false]);
  });

  it('grade: the student\'s grade; with a subject, also a live enrollment of that subject', async () => {
    const grade = await ruled({ kind: 'grade', grade_id: c.seeds.grades.g1 });
    const gradeMath = await ruled({ kind: 'grade', grade_id: c.seeds.grades.g1, subject_id: c.seeds.subjects.math });
    const g1 = await addStudent(c);
    const g1math = await addStudent(c);
    await enroll(c, g1math, c.seeds.groups.a1);
    const g1physics = await addStudent(c);
    await enroll(c, g1physics, c.seeds.groups.b1);
    const g2 = await addStudent(c, { gradeId: c.seeds.grades.g2 });
    const none = await addStudent(c, { gradeId: null });
    expect([await opens(g1, grade), await opens(g2, grade), await opens(none, grade)]).toEqual([true, false, false]);
    expect([await opens(g1, gradeMath), await opens(g1math, gradeMath), await opens(g1physics, gradeMath)]).toEqual([false, true, false]);
  });

  it('paid_month: a SETTLED monthly installment of that month on a group in scope (group / family / grade ± subject; a group-less plan uses the student\'s grade)', async () => {
    const byGroup = await ruled({ kind: 'paid_month', scope: 'group', group_id: c.seeds.groups.a1, period_month: MONTH });
    const byFamily = await ruled({ kind: 'paid_month', scope: 'family', teacher_id: c.seeds.teachers.a, subject_id: c.seeds.subjects.math, grade_id: c.seeds.grades.g1, period_month: MONTH });
    const byGrade = await ruled({ kind: 'paid_month', scope: 'grade', grade_id: c.seeds.grades.g1, period_month: MONTH });
    const byGradePhysics = await ruled({ kind: 'paid_month', scope: 'grade', grade_id: c.seeds.grades.g1, subject_id: c.seeds.subjects.physics, period_month: MONTH });
    const paidA1 = await addStudent(c);
    await installment(c, paidA1, { kind: 'monthly', groupId: c.seeds.groups.a1, month: MONTH });
    const paidA2 = await addStudent(c);
    await installment(c, paidA2, { kind: 'monthly', groupId: c.seeds.groups.a2, month: MONTH });
    const unpaid = await addStudent(c);
    await installment(c, unpaid, { kind: 'monthly', groupId: c.seeds.groups.a1, month: MONTH, paid: false });
    const partly = await addStudent(c);
    await c.db.execute(sql`insert into installments (student_id, group_id, kind, period_month, due_date, amount, paid_amount, state)
      values (${partly}, ${c.seeds.groups.a1}, 'monthly', ${MONTH}::date, ${MONTH}::date, 300, 299, 'open')`);
    const waived = await addStudent(c);
    await installment(c, waived, { kind: 'monthly', groupId: c.seeds.groups.a1, month: MONTH, state: 'waived' });
    const discounted = await addStudent(c);
    await c.db.execute(sql`insert into installments (student_id, group_id, kind, period_month, due_date, amount, discount_amount, paid_amount, state)
      values (${discounted}, ${c.seeds.groups.a1}, 'monthly', ${MONTH}::date, ${MONTH}::date, 300, 300, 0, 'open')`);
    const lastMonth = await addStudent(c);
    await installment(c, lastMonth, { kind: 'monthly', groupId: c.seeds.groups.a1, month: '2026-09-01' });
    const groupless = await addStudent(c);
    await installment(c, groupless, { kind: 'monthly', groupId: null, month: MONTH });
    const physics = await addStudent(c);
    await installment(c, physics, { kind: 'monthly', groupId: c.seeds.groups.b1, month: MONTH });
    const g2 = await addStudent(c, { gradeId: c.seeds.grades.g2 });
    await installment(c, g2, { kind: 'monthly', groupId: c.seeds.groups.a3, month: MONTH });
    const row = async (s: number) => [await opens(s, byGroup), await opens(s, byFamily), await opens(s, byGrade), await opens(s, byGradePhysics)];
    expect(await row(paidA1)).toEqual([true, true, true, false]);
    expect(await row(paidA2)).toEqual([false, true, true, false]);
    expect(await row(unpaid)).toEqual([false, false, false, false]);
    expect(await row(partly)).toEqual([false, false, false, false]);
    expect(await row(waived)).toEqual([false, false, false, false]);
    // a full discount settles the month (residual 0 on an open installment, the LMS reconcile's rule)
    expect(await row(discounted)).toEqual([true, true, true, false]);
    expect(await row(lastMonth)).toEqual([false, false, false, false]);
    expect(await row(groupless)).toEqual([false, false, true, false]);
    expect(await row(physics)).toEqual([false, false, true, true]);
    expect(await row(g2)).toEqual([false, false, false, false]);
    // LIVE: the payment is voided → closed on the very next call (nothing cached across calls outside a request)
    await c.db.execute(sql`update installments set paid_amount = 0 where student_id = ${paidA1}`);
    expect(await row(paidA1)).toEqual([false, false, false, false]);
    // a monthly installment never opens a paid_full rule; a session one never opens anything
    const session = await addStudent(c);
    await installment(c, session, { kind: 'session', groupId: c.seeds.groups.a1, month: MONTH });
    expect(await row(session)).toEqual([false, false, false, false]);
  });

  it('paid_full: a settled `full` installment on a group in scope', async () => {
    const full = await ruled({ kind: 'paid_full', scope: 'group', group_id: c.seeds.groups.a1 });
    const fullFamily = await ruled({ kind: 'paid_full', scope: 'family', teacher_id: c.seeds.teachers.a, subject_id: c.seeds.subjects.math, grade_id: c.seeds.grades.g1 });
    const paid = await addStudent(c);
    await installment(c, paid, { kind: 'full', groupId: c.seeds.groups.a2 });
    const monthly = await addStudent(c);
    await installment(c, monthly, { kind: 'monthly', groupId: c.seeds.groups.a1, month: MONTH });
    const unpaid = await addStudent(c);
    await installment(c, unpaid, { kind: 'full', groupId: c.seeds.groups.a1, paid: false });
    const a1 = await addStudent(c);
    await installment(c, a1, { kind: 'full', groupId: c.seeds.groups.a1 });
    expect([await opens(paid, full), await opens(paid, fullFamily)]).toEqual([false, true]);
    expect([await opens(monthly, full), await opens(monthly, fullFamily)]).toEqual([false, false]);
    expect([await opens(unpaid, full), await opens(unpaid, fullFamily)]).toEqual([false, false]);
    expect([await opens(a1, full), await opens(a1, fullFamily)]).toEqual([true, true]);
  });

  it('grants: live, dated, revoked; on a unit; on a draft course (closed until published)', async () => {
    const course = await addCourse(c, { units: 2 });
    const s = await addStudent(c);
    const grant = (o: { unit?: number | null; starts?: string; ends?: string | null; revoked?: boolean; course?: number }) => c.db.execute(sql`
      insert into lrn_grants (student_id, course_id, unit_id, starts_on, ends_on, revoked_at)
      values (${s}, ${o.course ?? course.id}, ${o.unit ?? null}, ${o.starts ?? '2026-10-01'}::date, ${o.ends ?? null}::date, ${o.revoked ? sql`now()` : null})`);
    await grant({ unit: course.units[1]! });
    expect(await courseOf(s, course.id)).toEqual({ courseId: course.id, whole: false, unitIds: [course.units[1]], sources: ['grant'] });
    expect(await svc.canStudyUnit(c.db, s, course.id, course.units[1]!, ON)).toBe(true);
    expect(await svc.canStudyUnit(c.db, s, course.id, course.units[0]!, ON)).toBe(false);
    const other = await addCourse(c);
    await grant({ course: other.id, starts: '2026-10-16' });
    await grant({ course: other.id, ends: '2026-10-14' });
    await grant({ course: other.id, revoked: true });
    expect(await opens(s, other.id)).toBe(false);
    await grant({ course: other.id, starts: ON, ends: ON });
    expect(await opens(s, other.id)).toBe(true);
    const draft = await addCourse(c, { status: 'draft' });
    await grant({ course: draft.id });
    expect(await opens(s, draft.id)).toBe(false);
    await c.db.execute(sql`update lrn_courses set status = 'published' where id = ${draft.id}`);
    expect(await opens(s, draft.id)).toBe(true);
    // a grant needs the student in allowed_statuses too
    await c.db.execute(sql`update students set status = 'graduated' where id = ${s}`);
    expect(await opens(s, other.id)).toBe(false);
  });

  it('unit-level rules open their unit only; several sources merge; the whole course wins', async () => {
    const course = await addCourse(c, { units: 3 });
    const s = await addStudent(c);
    await enroll(c, s, c.seeds.groups.a1);
    await addRule(c, course.id, { kind: 'group', group_id: c.seeds.groups.a1, unit_id: course.units[0] });
    await addRule(c, course.id, { kind: 'grade', grade_id: c.seeds.grades.g1, unit_id: course.units[2] });
    expect(await courseOf(s, course.id)).toEqual({ courseId: course.id, whole: false, unitIds: [course.units[0], course.units[2]].sort((a, b) => a! - b!), sources: ['grade', 'group'] });
    expect(await svc.canStudyUnit(c.db, s, course.id, course.units[1]!, ON)).toBe(false);
    await addRule(c, course.id, { kind: 'all_students' });
    expect(await courseOf(s, course.id)).toMatchObject({ whole: true, unitIds: [] });
    expect((await courseOf(s, course.id))!.sources.sort()).toEqual(['all_students', 'grade', 'group']);
  });

  it('memoized inside one request only: the same request sees one answer, the next request the change', async () => {
    const course = await ruled({ kind: 'all_students' });
    const s = await addStudent(c);
    const ctxOf = (): ReqCtx => ({ kind: 'tenant', tenant: c.tenant, db: c.db, platformDb: platformDb(), lang: 'ar', host: c.host });
    const r1 = ctxOf();
    await als.run(r1, async () => {
      expect(await opens(s, course)).toBe(true);
      await c.db.execute(sql`update students set active = false where id = ${s}`);
      expect(await opens(s, course)).toBe(true);
    });
    await als.run(ctxOf(), async () => {
      expect(await opens(s, course)).toBe(false);
    });
  });

  it('the set-based mirror ecms_course_learners agrees with the per-student function for every course of the matrix', async () => {
    const courses = (await c.db.execute(sql`select id from lrn_courses order by id`)).rows as { id: number }[];
    const students = (await c.db.execute(sql`select id from students order by id`)).rows as { id: number }[];
    expect(courses.length).toBeGreaterThan(20);
    for (const { id } of courses) {
      const mirror = (await svc.learners(c.db, id, ON)).map((l) => ({ studentId: l.studentId, unitIds: l.unitIds, sources: [...l.sources].sort() }));
      const per: typeof mirror = [];
      for (const { id: s } of students) {
        const a = await courseOf(s, id);
        if (a) per.push({ studentId: s, unitIds: a.whole ? 'all' : a.unitIds, sources: [...a.sources].sort() });
      }
      const norm = (l: typeof mirror) => l.map((x) => ({ ...x, unitIds: x.unitIds === 'all' ? 'all' : [...x.unitIds].sort((a, b) => a - b) })).sort((a, b) => a.studentId - b.studentId);
      expect(norm(mirror), `course ${id}`).toEqual(norm(per));
    }
  }, 120_000);
});

/* ------------------------------------------------------------------ query plans */

interface PlanNode { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: PlanNode[] }
const walk = (n: PlanNode, out: PlanNode[] = []): PlanNode[] => {
  out.push(n);
  for (const p of n.Plans ?? []) walk(p, out);
  return out;
};

describe.skipIf(!w.up)('the query plans (a center of 3 000 students)', () => {
  let big: Center;
  let sample = 0;
  beforeAll(async () => {
    big = w.c2;
    const { groups, grades, teachers, subjects } = big.seeds;
    await big.db.execute(sql`
      insert into students (code, name_ar, grade_id) select 'BIG' || g, 'طالب ' || g, case when g % 2 = 0 then ${grades.g1}::int else ${grades.g2}::int end
      from generate_series(1, 3000) g`);
    await big.db.execute(sql`
      insert into enrollments (student_id, group_id, state, start_date)
      select s.id, (array[${groups.a1}::int, ${groups.a2}::int, ${groups.a3}::int, ${groups.b1}::int])[1 + s.id % 4], 'active', '2026-01-01' from students s`);
    await big.db.execute(sql`
      insert into installments (student_id, group_id, kind, period_month, due_date, amount, paid_amount, state)
      select s.id, (array[${groups.a1}::int, ${groups.a2}::int, ${groups.a3}::int, ${groups.b1}::int])[1 + s.id % 4], 'monthly', m::date, m::date, 300, 300, 'paid'
      from students s, (values ('2026-09-01'), ('2026-10-01')) v(m)`);
    // 200 courses of one unit, five rules each (1 000 rules), and a grant for every student
    await big.db.execute(sql`
      insert into lrn_courses (slug, title, summary, teacher_id, status, visibility, sort)
      select 'big-' || g, jsonb_build_object('ar', 'مقرر ' || g, 'en', 'Course ' || g), '{"ar":"","en":""}'::jsonb, ${teachers.a}::int, 'published', 'portal', g
      from generate_series(1, 200) g`);
    await big.db.execute(sql`insert into lrn_units (course_id, title, sort) select id, '{"ar":"الوحدة","en":"Unit"}'::jsonb, 0 from lrn_courses`);
    await big.db.execute(sql`
      insert into lrn_access_rules (course_id, unit_id, kind, scope, group_id, teacher_id, subject_id, grade_id, period_month)
      select c.id, r.unit, r.kind, r.scope, r.grp, r.teacher, r.subject, r.grade, r.month::date
      from lrn_courses c join lrn_units u on u.course_id = c.id,
      lateral (values
        (null::int, 'group', null::text, ${groups.a1}::int, null::int, null::int, null::int, null::text),
        (null, 'group_family', null, null, ${teachers.a}::int, ${subjects.math}::int, ${grades.g1}::int, null),
        (u.id, 'grade', null, null, null, ${subjects.math}::int, ${grades.g1}::int, null),
        (null, 'paid_month', 'family', null, ${teachers.a}::int, ${subjects.math}::int, ${grades.g1}::int, ${MONTH}),
        (null, 'paid_full', 'grade', null, null, null, ${grades.g2}::int, null)
      ) r(unit, kind, scope, grp, teacher, subject, grade, month)`);
    await big.db.execute(sql`insert into lrn_grants (student_id, course_id) select s.id, (select min(id) from lrn_courses) + s.id % 200 from students s`);
    sample = ((await big.db.execute(sql`select id from students where code = 'BIG1234'`)).rows[0] as { id: number }).id;
    await big.db.execute(sql`analyze`);
  }, 120_000);

  it('ecms_course_access: the body reads the student\'s own enrollments, installments and grants by index — no sequential scan of them', async () => {
    const src = ((await big.db.execute(sql`select prosrc from pg_proc where proname = 'ecms_course_access'`)).rows[0] as { prosrc: string }).prosrc;
    const body = src.replaceAll('p_student', String(sample)).replaceAll('p_on', `'${ON}'::date`);
    const plan = ((await big.db.execute(sql.raw(`explain (format json) ${body}`))).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]!.Plan;
    const nodes = walk(plan);
    const seq = nodes.filter((n) => n['Node Type'] === 'Seq Scan').map((n) => n['Relation Name']);
    for (const t of ['students', 'enrollments', 'installments', 'lrn_grants']) expect(seq, JSON.stringify(nodes.map((n) => [n['Node Type'], n['Relation Name'], n['Index Name']]))).not.toContain(t);
    const indexes = nodes.map((n) => n['Index Name']).filter(Boolean);
    expect(indexes).toEqual(expect.arrayContaining(['enrollments_student_idx', 'installments_student_state_due_idx']));
    // and the answer is the function's
    const rows = await courseAccessRows(big.db, sample, ON);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('ecms_course_learners: one course\'s rules by its index; the whole course list in well under a second', async () => {
    const course = ((await big.db.execute(sql`select id from lrn_courses order by id limit 1`)).rows[0] as { id: number }).id;
    const src = ((await big.db.execute(sql`select prosrc from pg_proc where proname = 'ecms_course_learners'`)).rows[0] as { prosrc: string }).prosrc;
    const body = src.replaceAll('p_course', String(course)).replaceAll('p_on', `'${ON}'::date`);
    const plan = ((await big.db.execute(sql.raw(`explain (format json) ${body}`))).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]!.Plan;
    const nodes = walk(plan);
    expect(nodes.filter((n) => n['Node Type'] === 'Seq Scan').map((n) => n['Relation Name'])).not.toContain('lrn_access_rules');
    const t0 = performance.now();
    const learners = await svc.learners(big.db, course, ON);
    expect(performance.now() - t0).toBeLessThan(1000);
    // A's Math G1 family (a1, a2 groups: half the center) + G2's paid_full + the grant
    expect(learners.length).toBeGreaterThan(1000);
  });
});
