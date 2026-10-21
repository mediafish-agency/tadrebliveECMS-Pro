/**
 * Phase 9 integration (p9-int, L-Q; docs/CONTRACTS.md «Phase 9 — integration» items 21–22): a quiz lesson's state is ONE
 * rule (learner/lesson-state.ts) for every reader, on the learning world (the whole LearningModule, the real resolver):
 *  21. «اختبارات متاحة» (`GET courses` → upcomingQuizzes) lists exactly the quizzes the attempt routes open: a
 *      course-bound quiz without a published quiz lesson is NOT listed (and its intro is 404); with one it is listed
 *      and opens; a future unit release or the sequential rule takes it off the list (the intro: 423);
 *  22. a quiz lesson is DONE for the student once an attempt of its quiz is finalized and not void — derived, never
 *      written: the outline's ✓, the course's progressPct, the course card, the lesson view, the guardian's summary and
 *      the staff's learners list all follow; voiding the attempt takes it back to open.
 */
import { addCourse, addRule, addStudent, codeIdentity, openLearningWorld, phoneIdentity, sql, type CourseSeed } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARN_PATHS, forbiddenLearnKeys, forbiddenPortalKeys, type LearnCourseView, type LearnCoursesResponse, type LearnSummary } from '@ecms/shared';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const GUARDIAN = '+201000000821';
const para = (text: string) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
let sid = 0;
let learner = '';
let guardian = '';
let teacher = '';
let course: CourseSeed;

const get = <T>(path: string, token = learner) => w.call<T & { code?: string; details?: Record<string, unknown> }>('GET', path, { token });
const S = () => LEARN_PATHS.student(sid);
const clean = (body: unknown) => {
  expect(forbiddenPortalKeys(body)).toEqual([]);
  expect(forbiddenLearnKeys(body, 'learn')).toEqual([]);
};

/** A published quiz of teacher A bound to `courseId` (one question) → its id. */
async function quiz(courseId: number | null, title: string): Promise<number> {
  const bank = await w.call<{ id: number }>('POST', '/api/learning/banks', { token: teacher, body: { title: { ar: `بنك ${title}`, en: '' } } });
  const q = await w.call<{ question: { id: number } }>('POST', '/api/learning/questions', {
    token: teacher, body: {
      bankId: bank.body.id, type: 'mcq_single', stem: para(`سؤال ${title}`), points: 1, answer: { correct: ['c1'] },
      choices: [1, 2].map((i) => ({ id: `c${i}`, doc: para(`اختيار ${i}`), pinned: false })), explanation: null, tags: [], difficulty: null,
    },
  });
  const z = await w.call<{ id: number }>('POST', '/api/learning/quizzes', { token: teacher, body: { title: { ar: title, en: '' }, courseId, items: [{ kind: 'question', questionId: q.body.question.id }] } });
  expect(z.status, JSON.stringify(z.body)).toBe(201);
  expect((await w.call('POST', `/api/learning/quizzes/${z.body.id}/publish`, { token: teacher })).status).toBe(200);
  return z.body.id;
}
const quizLesson = async (courseId: number, unitId: number, quizId: number, sort: number) => Number(((await w.c1.db.execute(sql`
  insert into lrn_lessons (course_id, unit_id, kind, title, status, sort, quiz_id)
  values (${courseId}, ${unitId}, 'quiz', '{"ar":"الاختبار","en":"Quiz"}'::jsonb, 'published', ${sort}, ${quizId}) returning id`)).rows[0] as { id: number }).id);
const listed = async () => (await get<LearnCoursesResponse>(S().courses)).body.upcomingQuizzes.map((q) => q.quizId);

beforeAll(async () => {
  if (!w.up) return;
  teacher = await w.staff('teacherA');
  sid = await addStudent(w.c1, { name: 'ريم عادل', guardianPhone: GUARDIAN });
  learner = await w.portal(await codeIdentity(w.c1, sid));
  guardian = await w.portal(await phoneIdentity(w.c1, GUARDIAN));
  // one unit of two text lessons; open to every student
  course = await addCourse(w.c1, { units: 1, lessonsPerUnit: 2 });
  await addRule(w.c1, course.id, { kind: 'all_students' });
});

describe.skipIf(!w.up)('«اختبارات متاحة» lists what the attempt routes open (item 21)', () => {
  it('a course-bound quiz without a lesson is not listed (intro 404); with a published lesson it is, and opens; a release or the sequential rule takes it off', async () => {
    const z = await quiz(course.id, 'اختبار بلا درس');
    expect(await listed()).not.toContain(z);
    expect((await get(S().quiz(z))).body).toMatchObject({ code: 'learn_not_found' });
    const lessonId = await quizLesson(course.id, course.units[0]!, z, 5);
    expect(await listed()).toContain(z);
    const intro = await get(S().quiz(z));
    expect(intro.status).toBe(200);
    clean(intro.body);
    const list = await get<LearnCoursesResponse>(S().courses);
    clean(list.body);
    expect(list.body.upcomingQuizzes.find((q) => q.quizId === z)).toMatchObject({ courseId: course.id, title: { ar: 'اختبار بلا درس' } });
    // the unit opens next month: neither listed nor reachable
    await w.c1.db.execute(sql`update lrn_units set release = '{"type":"date","at":"2099-01-01"}'::jsonb where id = ${course.units[0]}`);
    expect(await listed()).not.toContain(z);
    expect((await get(S().quiz(z))).body).toMatchObject({ code: 'learn_lesson_locked', details: { opensAt: '2099-01-01' } });
    await w.c1.db.execute(sql`update lrn_units set release = '{"type":"now"}'::jsonb where id = ${course.units[0]}`);
    // sequential: the two text lessons first
    await w.c1.db.execute(sql`update lrn_courses set settings = '{"sequential":true}'::jsonb where id = ${course.id}`);
    expect(await listed()).not.toContain(z);
    expect((await get(S().quiz(z))).body).toMatchObject({ code: 'learn_lesson_locked', details: { after: course.lessons[0]![1] } });
    for (const l of course.lessons[0]!) {
      await w.c1.db.execute(sql`insert into lrn_progress (student_id, lesson_id, course_id, status, completed_at) values (${sid}, ${l}, ${course.id}, 'completed', now())`);
    }
    expect(await listed()).toContain(z);
    expect((await get(S().quiz(z))).status).toBe(200);
    await w.c1.db.execute(sql`update lrn_courses set settings = '{}'::jsonb where id = ${course.id}`);
    await w.c1.db.execute(sql`delete from lrn_lessons where id = ${lessonId}`);
    expect(await listed()).not.toContain(z);
  });
});

describe.skipIf(!w.up)('a quiz lesson is done by its attempts — derived, never written (item 22)', () => {
  it('submit → ✓ done and the course percentage rises (outline, card, lesson, summary, staff); void → open again', async () => {
    const z = await quiz(course.id, 'اختبار الوحدة');
    const lessonId = await quizLesson(course.id, course.units[0]!, z, 9);
    const stateOf = async () => {
      const v = (await get<LearnCourseView>(S().course(course.id))).body;
      clean(v);
      return { state: v.units.flatMap((u) => u.lessons).find((l) => l.id === lessonId)!.state, pct: v.progressPct };
    };
    const card = async () => (await get<LearnCoursesResponse>(S().courses)).body.mine.find((c) => c.id === course.id)!.progressPct;
    const summary = async () => (await get<LearnSummary>(LEARN_PATHS.student(sid).summary, guardian)).body.courses.find((c) => c.courseId === course.id)!;
    const staff = async () => ((await w.call<{ rows: { studentId: number; progressPct: number }[] }>('GET', `/api/learning/courses/${course.id}/learners`, { token: teacher })).body.rows.find((r) => r.studentId === sid))!.progressPct;
    // the two text lessons are done (the spec above), the quiz lesson not yet: 2 of 3
    expect(await stateOf()).toEqual({ state: 'open', pct: 67 });
    expect(await card()).toBe(67);
    expect(await summary()).toMatchObject({ completedLessons: 2, lessons: 3, progressPct: 67 });
    expect(await staff()).toBe(67);
    // an attempt in progress is not done
    const a = await w.call<{ attemptId: number }>('POST', S().attempts(z), { token: learner });
    expect(a.status).toBe(200);
    expect((await stateOf()).state).toBe('open');
    // submitted: done everywhere
    expect((await w.call('POST', S().submit(a.body.attemptId), { token: learner })).status).toBe(200);
    expect(await stateOf()).toEqual({ state: 'done', pct: 100 });
    expect(await card()).toBe(100);
    expect(await summary()).toMatchObject({ completedLessons: 3, progressPct: 100 });
    expect(await staff()).toBe(100);
    const lesson = await get<{ progress: { status: string; completedAt: string | null } }>(S().lesson(lessonId));
    expect(lesson.body.progress).toMatchObject({ status: 'completed', completedAt: expect.any(String) });
    // nothing was written to lrn_progress for the quiz lesson
    expect((await w.c1.db.execute(sql`select 1 from lrn_progress where lesson_id = ${lessonId}`)).rows).toHaveLength(0);
    // void (staff) → open again
    expect((await w.call('POST', `/api/learning/attempts/${a.body.attemptId}/void`, { token: teacher, body: { reason: 'محاولة مكررة' } })).status).toBe(200);
    expect(await stateOf()).toEqual({ state: 'open', pct: 67 });
    expect(await summary()).toMatchObject({ completedLessons: 2 });
    expect(await staff()).toBe(67);
  });
});
