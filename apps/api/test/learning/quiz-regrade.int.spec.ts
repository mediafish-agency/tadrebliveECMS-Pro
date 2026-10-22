/**
 * Q2 gate «regrade dry run = apply» (learning/quiz/regrade.ts; docs/PHASE9-LMS-PLAN.md §8.5): a wrong key fixed in a new
 * version, then «إعادة التصحيح»:
 *   - the DRY RUN lists the changes and writes NOTHING (scores, items, regraded_at, audit_log, exam_results unchanged);
 *   - the APPLY answers exactly what the dry run said (the same body but `applied`) and writes it: the items scored
 *     against the new version (their qv_id moved: the full review shows the key they were scored by), the attempts'
 *     scores, regraded_at, one audit row per changed attempt, the linked «الاختبارات» results (examUpdated);
 *   - a second dry run finds nothing left to change; a grader's manual score is kept; `attemptIds` narrows it;
 *   - refused: a question the quiz never used, an unknown version, a target naming a choice the drawn version lacks
 *     (422 learn_regrade_invalid {reason}); another teacher's quiz (404); quiz:grade only.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { PHONE } from '../portal/fixtures.js';
import { doc, guardianStudies, openLearnWorld, portalToken, setLearning, setPortal, startLearnApp, type LearnApp } from './authoring-harness.js';
import { courseWithQuiz, groupWith, quiz } from './quiz-harness.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { docText } from '@ecms/shared';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningQuizModule } from '../../src/learning/quiz/learning-quiz.module.js';
import { PortalModule } from '../../src/portal/portal.module.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let learner: string;
const students: number[] = [];
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  h = await startLearnApp(world, { imports: [LearningAuthoringModule, LearningQuizModule, PortalModule] });
  await setPortal(world, true);
  await setLearning(world, { listed: true, enabled: true });
  await guardianStudies(world);
  students.push(world.studentId);
  for (const [code, name] of [['ST00002', 'مريم أحمد'], ['ST00003', 'عمر أحمد']] as const) {
    students.push(((await world.db.execute(sql`insert into students (code, name_ar, guardian_phone) values (${code}, ${name}, ${PHONE}) returning id`)).rows[0] as { id: number }).id);
  }
  learner = await portalToken(world, world.identityId, 'fam-rg');
});
afterAll(async () => {
  await h?.close();
  if (world.up) await world.end();
}, 120_000);

const A = () => h!.staff(world.users.teacher);
const choices = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, doc: doc(`اختيار ${i + 1}`), pinned: false }));
const L = (sid: number, p: string) => `/api/portal/student/${sid}/learn${p}`;
const place = (item: { choices: { id: string; doc: unknown }[] }, stored: string) => item.choices.find((c) => docText(c.doc as never).trim() === `اختيار ${stored.slice(1)}`)!.id;

/** A bank, a question with a WRONG key (c2), a true / false one, a quiz of both linked to a group, three students' answers. */
async function setup(review: 'score' | 'full_after_close' = 'score'): Promise<{ quizId: number; qx: number; qy: number; examId: number; attempts: number[] }> {
  const bank = (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك', en: '' } } })).body.id;
  const qx = (await h!.call('POST', '/api/learning/questions', { token: A(), body: { bankId: bank, type: 'mcq_single', stem: doc('سؤال بمفتاح خاطئ'), choices: choices(4), answer: { correct: ['c2'] }, points: 3 } })).body.question.id;
  const qy = (await h!.call('POST', '/api/learning/questions', { token: A(), body: { bankId: bank, type: 'true_false', stem: doc('صواب أم خطأ'), choices: [], answer: { value: true }, points: 1 } })).body.question.id;
  const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, review }, items: [{ kind: 'question', questionId: qx }, { kind: 'question', questionId: qy }] });
  await courseWithQuiz(h!, A(), world, quizId);
  const g = await groupWith(world, `GR${quizId}`, students);
  expect((await h!.call('PUT', `/api/learning/quizzes/${quizId}/exams`, { token: A(), body: { groupIds: [g], scaleTo: 10 } })).status).toBe(200);
  const examId = ((await world.db.execute(sql`select exam_id from lrn_exam_links where quiz_id = ${quizId}`)).rows[0] as { exam_id: number }).exam_id;
  const picks = ['c3', 'c2', 'c1'];
  const attempts: number[] = [];
  for (const [i, sid] of students.entries()) {
    const v = (await h!.call('POST', L(sid, `/quizzes/${quizId}/attempts`), { token: learner })).body;
    await h!.call('PUT', L(sid, `/attempts/${v.attemptId}/answers`), { token: learner, body: { answers: [{ item: 1, response: { choice: place(v.items[0], picks[i]!) } }, { item: 2, response: { value: true } }] } });
    await h!.call('POST', L(sid, `/attempts/${v.attemptId}/submit`), { token: learner });
    attempts.push(v.attemptId);
  }
  return { quizId, qx, qy, examId, attempts };
}

/** Everything a regrade may touch, as one comparable snapshot. */
async function state(quizId: number, examId: number): Promise<unknown> {
  const q = async (s: ReturnType<typeof sql>) => (await world.db.execute(s)).rows;
  return {
    attempts: await q(sql`select id, score::float, regraded_at from lrn_attempts where quiz_id = ${quizId} order by id`),
    items: await q(sql`select x.attempt_id, x.item_no, x.qv_id, x.score::float, x.correct from lrn_attempt_answers x join lrn_attempts a on a.id = x.attempt_id where a.quiz_id = ${quizId} order by 1, 2`),
    audit: await q(sql`select record_id, action from audit_log where model = 'lrn-attempt' and action = 'regrade' order by id`),
    exam: await q(sql`select student_id, score::float from exam_results where exam_id = ${examId} order by student_id`),
  };
}

describe.skipIf(!world.up)('regrade: the dry run is the apply', () => {
  it('a wrong key fixed in version 2: the dry run lists the changes and writes nothing; the apply writes exactly them', async (t) => {
    need(t);
    const s = await setup();
    const before = await state(s.quizId, s.examId);
    // the scores as first graded: c3 ✗ (1/4), c2 ✓ (4/4), c1 ✗ (1/4)
    expect((before as { attempts: { score: number }[] }).attempts.map((a) => a.score)).toEqual([1, 4, 1]);
    const fix = await h!.call('PATCH', `/api/learning/questions/${s.qx}`, { token: A(), body: { bankId: (await h!.call('GET', `/api/learning/questions/${s.qx}`, { token: A() })).body.bankId, type: 'mcq_single', stem: doc('سؤال بمفتاح خاطئ'), choices: choices(4), answer: { correct: ['c3'] }, points: 3 } });
    expect(fix.body.question.current.versionNo).toBe(2);

    const dry = await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, apply: false } });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({
      applied: false, questionId: s.qx, fromVersionNos: [1], toVersionNo: 2, unchanged: 1,
      changes: [
        { attemptId: s.attempts[0], student: { id: students[0] }, before: 1, after: 4, examUpdated: true },
        { attemptId: s.attempts[1], student: { id: students[1] }, before: 4, after: 1, examUpdated: true },
      ],
    });
    expect(await state(s.quizId, s.examId)).toEqual(before);

    const apply = await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, apply: true } });
    expect(apply.body).toEqual({ ...dry.body, applied: true });
    const after = await state(s.quizId, s.examId) as { attempts: { score: number; regraded_at: unknown }[]; items: { item_no: number; qv_id: number }[]; audit: unknown[]; exam: { score: number }[] };
    expect(after.attempts.map((a) => a.score)).toEqual([4, 1, 1]);
    expect(after.attempts.map((a) => a.regraded_at !== null)).toEqual([true, true, true]);
    const v2 = fix.body.question.current.id;
    expect(after.items.filter((x) => x.item_no === 1).map((x) => x.qv_id)).toEqual([v2, v2, v2]);
    expect(after.audit).toEqual([{ record_id: s.attempts[0], action: 'regrade' }, { record_id: s.attempts[1], action: 'regrade' }]);
    expect(after.exam.map((e) => e.score)).toEqual([10, 2.5, 2.5]);

    // nothing left: a second run changes nothing
    const again = await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, apply: false } });
    expect(again.body).toMatchObject({ changes: [], unchanged: 3 });
  });

  it('a grader\'s manual score is kept; attemptIds narrow the run; a back-regrade to version 1 restores the scores', async (t) => {
    need(t);
    const s = await setup();
    const bankId = (await h!.call('GET', `/api/learning/questions/${s.qx}`, { token: A() })).body.bankId;
    await h!.call('PATCH', `/api/learning/questions/${s.qx}`, { token: A(), body: { bankId, type: 'mcq_single', stem: doc('سؤال بمفتاح خاطئ'), choices: choices(4), answer: { correct: ['c3'] }, points: 3 } });
    // the third student's item 1 graded by hand (2 of 3)
    await h!.call('POST', `/api/learning/attempts/${s.attempts[2]}/grade`, { token: A(), body: { items: [{ itemNo: 1, manualScore: 2 }] } });
    const only = await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, apply: true, attemptIds: [s.attempts[0], s.attempts[2]] } });
    expect(only.body.changes.map((c: { attemptId: number }) => c.attemptId)).toEqual([s.attempts[0]]);
    expect(only.body.unchanged).toBe(1);
    const scores = async () => (await world.db.execute(sql`select score::float as s from lrn_attempts where quiz_id = ${s.quizId} order by id`)).rows.map((r) => (r as { s: number }).s);
    expect(await scores()).toEqual([4, 4, 3]);
    const back = await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, toVersionNo: 1, apply: true } });
    expect(back.body).toMatchObject({ toVersionNo: 1, fromVersionNos: [1] });
    expect(await scores()).toEqual([1, 4, 3]);
  });

  it('the full review shows the key the item was scored against (after a regrade: the new version\'s)', async (t) => {
    need(t);
    const s = await setup('full_after_close');
    const bankId = (await h!.call('GET', `/api/learning/questions/${s.qx}`, { token: A() })).body.bankId;
    await h!.call('PATCH', `/api/learning/questions/${s.qx}`, { token: A(), body: { bankId, type: 'mcq_single', stem: doc('سؤال بمفتاح خاطئ'), choices: choices(4), answer: { correct: ['c3'] }, points: 3 } });
    await h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token: A(), body: { questionId: s.qx, apply: true } });
    await h!.call('POST', `/api/learning/quizzes/${s.quizId}/close`, { token: A() });
    const r = (await h!.call('GET', L(students[0]!, `/attempts/${s.attempts[0]}/review`), { token: learner })).body;
    const item = r.items[0];
    expect(item.correct).toBe(true);
    expect(item.answer.correct.map((p: string) => docText(item.choices.find((c: { id: string }) => c.id === p).doc).trim())).toEqual(['اختيار 3']);
  });

  it('refused: a question the quiz never used, an unknown version, an incompatible target; another teacher\'s quiz; graders only', async (t) => {
    need(t);
    const s = await setup();
    const bankId = (await h!.call('GET', `/api/learning/questions/${s.qx}`, { token: A() })).body.bankId;
    const other = (await h!.call('POST', '/api/learning/questions', { token: A(), body: { bankId, type: 'true_false', stem: doc('سؤال آخر'), choices: [], answer: { value: false }, points: 1 } })).body.question.id;
    const rg = (body: Record<string, unknown>, token = A()) => h!.call('POST', `/api/learning/quizzes/${s.quizId}/regrade`, { token, body: { apply: false, ...body } });
    expect(await rg({ questionId: other })).toMatchObject({ status: 422, code: 'learn_regrade_invalid', body: { details: { reason: 'not_in_quiz' } } });
    expect(await rg({ questionId: s.qx, toVersionNo: 9 })).toMatchObject({ status: 422, body: { details: { reason: 'version' } } });
    // version 2 adds a fifth choice and makes it the key: the attempts never saw it
    await h!.call('PATCH', `/api/learning/questions/${s.qx}`, { token: A(), body: { bankId, type: 'mcq_single', stem: doc('سؤال بمفتاح خاطئ'), choices: choices(5), answer: { correct: ['c5'] }, points: 3 } });
    expect(await rg({ questionId: s.qx })).toMatchObject({ status: 422, body: { details: { reason: 'incompatible', versionNo: 1 } } });
    expect(await rg({ questionId: s.qx }, h!.staff(world.teacherB_user))).toMatchObject({ status: 404 });
    expect((await rg({ questionId: s.qx }, h!.staff(world.users.secretary))).status).toBe(403);
  });
});
