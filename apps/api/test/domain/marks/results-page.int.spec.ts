/**
 * The student's results «الدرجات» (modules/marks/results.ts): the public page `/s/<token>` and the staff tab.
 * Rows are inserted straight in SQL (past sessions, enrollments, attendance with marks, exams and results), so the
 * builder is tested on its own:
 * - the JSON key set is pinned (a whitelist: no phones, guardian, money, notes, ids, other students);
 * - cards per (subject, teacher), the attendance rate of the own groups, the Σ ÷ Σ averages and their ratings;
 * - an absence covered by another group's session is not listed, the visit is («في مجموعة أخرى»);
 * - unpublished exams never appear; an absent exam is listed and not averaged;
 * - regenerating the link invalidates the old one; an archived student is a 404 (null);
 * - a teacher-limited staff user sees the cards of their own groups only, and the results link of their own students
 *   only (an enrollment in their group, an attendance row on their session — a substitute's too —, an exam result in
 *   their group); the period rule.
 * Runs against the local tenant DB (ECMS_DOMAIN_TEST_DB) migrated to 0010.
 */
import '../../core/test-env.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { RESULTS_TOKEN_RE, addDays, type PublicResultsData, type StudentResultsData } from '@ecms/shared';
import { withTenant } from '../../helpers/tenant-ctx.js';
import { tdb } from '../../../src/core/tenancy/tenant-context.js';
import { MarksController } from '../../../src/modules/marks/marks.controller.js';
import { averageOf, publicResultsData, resultsPeriod } from '../../../src/modules/marks/results.js';
import { RUN, basics, createGroup, createStudents, createTeacher, engine, failure, openDomainDb, roleUser, today, type Basics } from '../sessions/fixtures.js';

const { db, end, up } = await openDomainDb();
const migrated = up && await db.execute(sql`select to_regclass('exam_results') is not null as ok`).then((r) => (r.rows[0] as { ok: boolean }).ok, () => false);
const controller = new MarksController();

/** Every key path of a JSON value (array items collapse to `[]`), sorted. */
function keyPaths(v: unknown, prefix = ''): string[] {
  if (Array.isArray(v)) return [...new Set(v.flatMap((x) => keyPaths(x, `${prefix}[]`)))].sort();
  if (v && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => [`${prefix}.${k}`, ...keyPaths(x, `${prefix}.${k}`)]).sort();
  }
  return [];
}

describe.skipIf(!migrated)('student results (public page and staff tab)', () => {
  let b: Basics;
  let t1: number;
  let t2: number;
  let g1: number;
  let g1b: number;
  let g3: number;
  let student: number;
  let token: string;
  const d = (n: number) => addDays(today, -n);

  async function session(groupId: number, date: string, lessonNo: number | null = null, state = 'done'): Promise<number> {
    const r = await db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time, state, lesson_no)
      values (${groupId}, ${date}::date, '08:00', '09:00', ${state}, ${lessonNo}) returning id`);
    return (r.rows[0] as { id: number }).id;
  }
  async function enrollment(groupId: number, studentId: number): Promise<number> {
    const r = await db.execute(sql`
      insert into enrollments (student_id, group_id, state, start_date) values (${studentId}, ${groupId}, 'active', ${d(200)}::date) returning id`);
    return (r.rows[0] as { id: number }).id;
  }
  async function mark(sessionId: number, groupId: number, enrollmentId: number | null, status: string, rec: [number, number] | null = null, hw: [number, number] | null = null, studentId = student) {
    const date = ((await db.execute(sql`select date from class_sessions where id = ${sessionId}`)).rows[0] as { date: string }).date;
    await db.execute(sql`
      insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, note,
        recitation_score, recitation_max, homework_score, homework_max)
      values (${sessionId}, ${studentId}, ${enrollmentId}::int, ${groupId}, ${date}::date, ${status}, 'ملاحظة داخلية',
        ${rec?.[0] ?? null}::numeric, ${rec?.[1] ?? null}::numeric, ${hw?.[0] ?? null}::numeric, ${hw?.[1] ?? null}::numeric)`);
  }
  async function exam(groupId: number, title: string, date: string, max: number, published: boolean): Promise<number> {
    const r = await db.execute(sql`
      insert into exams (group_id, title, exam_date, max_score, published_at, notes)
      values (${groupId}, ${title}, ${date}::date, ${max}, ${published ? sql`now()` : sql`null`}, 'ملاحظة') returning id`);
    return (r.rows[0] as { id: number }).id;
  }
  const result = (examId: number, score: number | null, absent = false, studentId = student) =>
    db.execute(sql`insert into exam_results (exam_id, student_id, score, absent, note) values (${examId}, ${studentId}, ${score}::numeric, ${absent}, 'سرّي')`);

  beforeAll(async () => {
    b = await basics(db);
    t1 = await createTeacher(db, 'مدرس النتائج');
    t2 = await createTeacher(db, 'مدرس ثان');
    const s2 = ((await db.execute(sql`insert into subjects (name_ar, code) values (${`مادة ثانية ${RUN}`}, ${`R2${RUN}`}) returning id`)).rows[0] as { id: number }).id;
    g1 = await createGroup(db, b, { teacherId: t1 });
    g1b = await createGroup(db, b, { teacherId: t1 }); // equivalent: same teacher, subject and grade
    g3 = await createGroup(db, b, { teacherId: t2, subjectId: s2 });
    [student] = await createStudents(db, b, 1) as [number];
    const [other] = await createStudents(db, b, 1);
    await db.execute(sql`update students set phone = '+201011112222', guardian_phone = '+201033334444', guardian_name = 'ولي أمر سري', notes = 'ملاحظات سرية' where id = ${student}`);
    token = ((await db.execute(sql`select results_token as t from students where id = ${student}`)).rows[0] as { t: string }).t;

    const e1 = await enrollment(g1, student);
    const e3 = await enrollment(g3, student);
    // group 1: present 8/10 + 9/10, late 10/10 recitation only, absent, absent covered by the visit to g1b (lesson 7)
    await mark(await session(g1, d(10), 1), g1, e1, 'present', [8, 10], [9, 10]);
    await mark(await session(g1, d(8), 2), g1, e1, 'late', [10, 10]);
    await mark(await session(g1, d(6), 3), g1, e1, 'absent');
    await mark(await session(g1, d(4), 7), g1, e1, 'absent');
    await mark(await session(g1b, d(3), 7), g1b, null, 'present', [5, 20]);
    // a cancelled session never counts, an old one is out of the period
    await mark(await session(g1, d(2), 8, 'cancelled'), g1, e1, 'present', [1, 10]);
    await mark(await session(g1, d(400), 9), g1, e1, 'present', [1, 10]);
    // another student's marks never show
    const shared = await session(g1, d(1), 10);
    await mark(shared, g1, null, 'present', [2, 10], null, other!);
    // group 3: excused, present without marks
    await mark(await session(g3, d(5)), g3, e3, 'excused');
    await mark(await session(g3, d(2)), g3, e3, 'present');

    await result(await exam(g1, 'اختبار منشور', d(7), 20, true), 18);
    await result(await exam(g1, 'اختبار غير منشور', d(5), 20, false), 1);
    await result(await exam(g1, 'اختبار غاب عنه', d(3), 10, true), null, true);
    await result(await exam(g3, 'اختبار المادة الثانية', d(2), 50, true), 20);
  });
  afterAll(() => end());

  const pub = () => withTenant(db, () => publicResultsData(tdb(), token, 'ar'));

  it('pins the whitelisted key set: no phones, guardian, money, notes, ids or other students', async () => {
    const data = (await pub())!;
    expect(keyPaths(data)).toEqual([
      '.center', '.center.logoUrl', '.center.nameAr', '.center.nameEn',
      '.period', '.period.academicYear', '.period.from', '.period.to',
      '.student', '.student.code', '.student.grade', '.student.name',
      '.subjects',
      '.subjects[].attendanceRate', '.subjects[].attended',
      '.subjects[].examResults', '.subjects[].examResults[].absent', '.subjects[].examResults[].date', '.subjects[].examResults[].max',
      '.subjects[].examResults[].percent', '.subjects[].examResults[].rating', '.subjects[].examResults[].score', '.subjects[].examResults[].title',
      '.subjects[].exams', '.subjects[].exams.count', '.subjects[].exams.max', '.subjects[].exams.percent', '.subjects[].exams.rating', '.subjects[].exams.score',
      '.subjects[].homework', '.subjects[].homework.count', '.subjects[].homework.max', '.subjects[].homework.percent', '.subjects[].homework.rating',
      '.subjects[].homework.score',
      '.subjects[].marked',
      '.subjects[].recitation', '.subjects[].recitation.count', '.subjects[].recitation.max', '.subjects[].recitation.percent',
      '.subjects[].recitation.rating', '.subjects[].recitation.score',
      '.subjects[].sessions', '.subjects[].sessions[].date', '.subjects[].sessions[].homework', '.subjects[].sessions[].homework.max',
      '.subjects[].sessions[].homework.score', '.subjects[].sessions[].lessonNo', '.subjects[].sessions[].otherGroup',
      '.subjects[].sessions[].recitation', '.subjects[].sessions[].recitation.max', '.subjects[].sessions[].recitation.score',
      '.subjects[].sessions[].status',
      '.subjects[].subject', '.subjects[].teacher',
    ].sort());
    const text = JSON.stringify(data);
    for (const secret of ['1011112222', '1033334444', 'ولي أمر سري', 'ملاحظات سرية', 'ملاحظة داخلية', 'سرّي', 'ملاحظة', token, 'غير منشور']) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it('one card per subject and teacher, with the own-group attendance rate and the Σ ÷ Σ averages', async () => {
    const data = (await pub())!;
    expect(data.period).toEqual({ from: d(120), to: today, academicYear: false });
    expect(data.student).toMatchObject({ code: expect.any(String), name: expect.stringContaining(RUN) });
    const c1 = data.subjects.find((s) => s.subject === `مادة ${RUN}`);
    const c2 = data.subjects.find((s) => s.subject === `مادة ثانية ${RUN}`);
    expect(data.subjects).toHaveLength(2);
    // group 1 (and its equivalent group): own marks present, late, absent, covered → 3 of 4
    expect(c1).toMatchObject({ attended: 3, marked: 4, attendanceRate: 75 });
    // recitation 8/10 + 10/10 + 5/20 (the visit counts in the averages) = 23/40 → 57.5 مقبول; homework 9/10 → ممتاز
    expect(c1!.recitation).toEqual({ score: 23, max: 40, percent: 57.5, rating: 'pass', count: 3 });
    expect(c1!.homework).toEqual({ score: 9, max: 10, percent: 90, rating: 'excellent', count: 1 });
    // exams: the published one only (18 / 20); the absence is listed, not averaged
    expect(c1!.exams).toEqual({ score: 18, max: 20, percent: 90, rating: 'excellent', count: 1 });
    expect(c1!.examResults).toEqual([
      { title: 'اختبار غاب عنه', date: d(3), max: 10, score: null, absent: true, percent: null, rating: null },
      { title: 'اختبار منشور', date: d(7), max: 20, score: 18, absent: false, percent: 90, rating: 'excellent' },
    ]);
    // the covered absence is not listed, the visit is (tagged); newest first; nothing cancelled or out of the period
    expect(c1!.sessions.map((s) => [s.date, s.lessonNo, s.status, s.otherGroup])).toEqual([
      [d(3), 7, 'present', true], [d(6), 3, 'absent', false], [d(8), 2, 'late', false], [d(10), 1, 'present', false],
    ]);
    expect(c1!.sessions[3]).toMatchObject({ recitation: { score: 8, max: 10 }, homework: { score: 9, max: 10 } });
    // group 3: excused counts as marked, not attended; no marks; 20 / 50 = 40 → ضعيف
    expect(c2).toMatchObject({ attended: 1, marked: 2, attendanceRate: 50, recitation: null, homework: null });
    expect(c2!.exams).toMatchObject({ percent: 40, rating: 'weak' });
  });

  it('the staff tab: the same cards, the student id, the link with result:send, and a teacher\'s own groups only', async () => {
    const owner = await withTenant(db, () => controller.results(student));
    expect(owner.student.id).toBe(student);
    expect(owner.resultsUrl).toMatch(new RegExp(`^http://test\\.ecms\\.localhost(:\\d+)?/s/${token}$`));
    expect(owner.canRegenerate).toBe(true);
    expect(owner.subjects).toHaveLength(2);

    const teacher = await withTenant(db, () => controller.results(student), roleUser('teacher', 9601, t2)) as StudentResultsData;
    expect(teacher.subjects).toHaveLength(1);
    expect(teacher.subjects[0]!.teacher).toContain('مدرس ثان');
    expect(teacher.resultsUrl).toMatch(/\/s\//); // teachers send results (result:send)
    expect(teacher.canRegenerate).toBe(false);

    const assistant = await withTenant(db, () => controller.results(student), roleUser('assistant', 9602));
    expect(assistant.resultsUrl).toBeNull();
    expect(await failure(withTenant(db, () => controller.results(2_000_000_000)))).toMatchObject({ status: 404 });
  });

  it('a teacher gets the results link of their own students only (it opens every subject)', async () => {
    const link = async (teacherId: number, studentId = student) =>
      (await withTenant(db, () => controller.results(studentId), roleUser('teacher', 9604, teacherId))).resultsUrl;
    // a teacher with no group of the student: no link (the cards are empty too)
    const stranger = await createTeacher(db, 'مدرس غريب');
    expect(await link(stranger)).toBeNull();
    // an enrollment in one of their groups, in any state
    const tE = await createTeacher(db, 'مدرس الاشتراك');
    const gE = await createGroup(db, b, { teacherId: tE });
    const enr = await db.execute(sql`
      insert into enrollments (student_id, group_id, state, start_date) values (${student}, ${gE}, 'withdrawn', ${d(30)}::date) returning id`);
    const tS = await createTeacher(db, 'مدرس بديل');
    const sub = await session(g1, d(9));
    const tX = await createTeacher(db, 'مدرس الاختبار');
    const gX = await createGroup(db, b, { teacherId: tX });
    const examX = await exam(gX, 'اختبار مجموعة أخرى', d(1), 10, false);
    try {
      expect(await link(tE)).toMatch(new RegExp(`/s/${token}$`));
      // an attendance row on a session they took as a substitute (another teacher's group)
      expect(await link(tS)).toBeNull();
      await db.execute(sql`update class_sessions set teacher_id = ${tS} where id = ${sub}`);
      await mark(sub, g1, null, 'present');
      expect(await link(tS)).toMatch(/\/s\//);
      // a result in an exam of their group (no enrollment, no attendance)
      expect(await link(tX)).toBeNull();
      await result(examX, 5);
      expect(await link(tX)).toMatch(/\/s\//);
      // the owner is not teacher-limited
      expect((await withTenant(db, () => controller.results(student))).resultsUrl).toMatch(/\/s\//);
    } finally {
      // the other tests count this student's rows
      await db.execute(sql`delete from exams where id = ${examX}`);
      await db.execute(sql`delete from attendance where session_id = ${sub}`);
      await db.execute(sql`delete from class_sessions where id = ${sub}`);
      await db.execute(sql`delete from enrollments where id = ${(enr.rows[0] as { id: number }).id}`);
    }
  });

  it('regenerating the link invalidates the old one (student:update, never a teacher)', async () => {
    expect(await failure(withTenant(db, () => controller.regenerate(student), roleUser('teacher', 9603, t1)))).toMatchObject({ status: 403 });
    const { resultsUrl } = await withTenant(db, () => controller.regenerate(student), roleUser('secretary', 9604));
    const fresh = resultsUrl.split('/s/')[1]!;
    expect(fresh).toMatch(RESULTS_TOKEN_RE);
    expect(fresh).not.toBe(token);
    expect(await pub()).toBeNull();
    const old = token;
    token = fresh;
    expect(await pub()).not.toBeNull();
    const audit = await db.execute(sql`select changes from audit_log where model = 'student' and record_id = ${student} order by id desc limit 1`);
    expect(JSON.stringify(audit.rows[0])).not.toContain(fresh);
    expect(JSON.stringify(audit.rows[0])).not.toContain(old);
  });

  it('an archived student is a 404 (null); an unknown token too', async () => {
    await db.execute(sql`update students set active = false where id = ${student}`);
    try {
      expect(await pub()).toBeNull();
    } finally {
      await db.execute(sql`update students set active = true where id = ${student}`);
    }
    expect(await withTenant(db, () => publicResultsData(tdb(), 'Zz9_-'.repeat(4) + 'ab', 'ar'))).toBeNull();
  });

  it('English names in the English page', async () => {
    await db.execute(sql`update students set name_en = ${`Results student ${RUN}`} where id = ${student}`);
    const en = (await withTenant(db, () => publicResultsData(tdb(), token, 'en'))) as PublicResultsData;
    expect(en.student.name).toBe(`Results student ${RUN}`);
  });

  it('the period: the academic year once it has started (to today at the latest), else the last 120 days', () => {
    expect(resultsPeriod({ academicYearStart: '2026-09-01', academicYearEnd: '2027-06-30' }, '2026-10-08'))
      .toEqual({ from: '2026-09-01', to: '2026-10-08', academicYear: true });
    expect(resultsPeriod({ academicYearStart: '2025-09-01', academicYearEnd: '2026-06-30' }, '2026-08-01'))
      .toEqual({ from: '2025-09-01', to: '2026-06-30', academicYear: true });
    expect(resultsPeriod({ academicYearStart: '2026-11-01', academicYearEnd: '2027-06-30' }, '2026-10-08'))
      .toEqual({ from: '2026-06-10', to: '2026-10-08', academicYear: false });
    expect(resultsPeriod({ academicYearStart: null, academicYearEnd: null }, '2026-10-08')).toMatchObject({ academicYear: false });
  });

  it('the registry models: exam (published, results count, average %) and exam-result (percent, rating), teacher-scoped', async () => {
    const exams = await withTenant(db, () => engine.search('exam', {
      domain: ['groupId', '=', g1], fields: ['title', 'published', 'resultsCount', 'avgPercent', 'teacherId', 'subjectId', 'maxScore'], order: 'examDate desc',
    }));
    expect(exams.records.map((e) => [e['title'], e['published'], e['resultsCount'], e['avgPercent']])).toEqual([
      ['اختبار غاب عنه', true, 1, null],
      ['اختبار غير منشور', false, 1, 5],
      ['اختبار منشور', true, 1, 90],
    ]);
    expect(exams.records[0]!['teacherId']).toMatchObject({ id: t1 });
    const results = await withTenant(db, () => engine.search('exam-result', {
      domain: ['studentId', '=', student], fields: ['examId', 'score', 'maxScore', 'absent', 'percent', 'rating', 'published'], order: 'examDate desc',
    }));
    expect(results.records.map((r) => [r['score'], r['maxScore'], r['absent'], r['percent'], r['rating'], r['published']])).toEqual([
      [20, 50, false, 40, 'weak', true],
      [null, 10, true, null, null, true],
      [1, 20, false, 5, 'weak', false],
      [18, 20, false, 90, 'excellent', true],
    ]);
    // a teacher sees their own groups' exams only (record rule)
    const mine = await withTenant(db, () => engine.search('exam-result', { domain: ['studentId', '=', student], fields: ['id'] }), roleUser('teacher', 9605, t2));
    expect(mine.total).toBe(1);
    const grouped = await withTenant(db, () => engine.readGroup('exam-result', { domain: ['studentId', '=', student], groupBy: ['rating'] }));
    expect(grouped.groups.map((g) => [g.key[0], g.count]).sort()).toEqual([[null, 1], ['excellent', 1], ['weak', 2]].sort());
  });

  it('averages add hundredths exactly', () => {
    expect(averageOf([{ score: 0.1, max: 0.2 }, { score: 0.2, max: 0.4 }])).toMatchObject({ score: 0.3, max: 0.6, percent: 50, rating: 'pass' });
    expect(averageOf([])).toBeNull();
  });
});
