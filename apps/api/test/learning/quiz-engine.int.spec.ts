/**
 * L-Q1 the staff's side over HTTP: banks and VERSIONED questions (a content change is a new immutable version — the
 * trigger refuses any UPDATE —, a metadata change is not; retired choice ids are never reused; the type rules; the
 * look-alike warning; teacher scoping with shared banks), quizzes and their FROZEN publications (pools' candidates at
 * publish, learn_pool_too_small, the next publish is version 2 while attempts keep theirs), the print forms (fixed seeds,
 * the key's letters), the gate «exams upsert» (the link creates one exam per group in one series; a finalized attempt
 * writes the scaled score under the score policy, «اختبار إلكتروني»; a void removes it; a new group joins the series),
 * and grading (manual scores, void, reopen; the grader scope).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { asStaff, doc, guardianStudies, openLearnWorld, portalToken, setLearning, setPortal, startLearnApp, type LearnApp } from './authoring-harness.js';
import { courseWithQuiz, groupWith, question, quiz } from './quiz-harness.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { docText } from '@ecms/shared';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningAttemptsService } from '../../src/learning/quiz/attempts.service.js';
import { LearningQuizModule } from '../../src/learning/quiz/learning-quiz.module.js';
import { LearningQuizzesService } from '../../src/learning/quiz/quizzes.service.js';
import { PortalModule } from '../../src/portal/portal.module.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let learner: string;
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  // the REAL portal resolver and study scope (PortalModule's PortalAccessService, L-A2's guard hunk; p9-int)
  h = await startLearnApp(world, { imports: [LearningAuthoringModule, LearningQuizModule, PortalModule] });
  await setPortal(world, true);
  await setLearning(world, { listed: true, enabled: true });
  await guardianStudies(world);
  learner = await portalToken(world, world.identityId, 'fam-qe');
});
afterAll(async () => {
  await h?.close();
  if (world.up) await world.end();
}, 120_000);

const A = () => h!.staff(world.users.teacher);
const B = () => h!.staff(world.teacherB_user);
const admin = () => h!.staff(world.users.admin);
const choices = (n: number, pinnedLast = false) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, doc: doc(`اختيار ${i + 1}`), pinned: pinnedLast && i === n - 1 }));
/** The place (`c1` = first shown) of the choice stored as `stored` in an attempt view (the choices read «اختيار <n>»; p9-int). */
type ViewItems = { items: { itemNo: number; choices: { id: string; doc: unknown }[] }[] };
const place = (view: ViewItems, itemNo: number, stored: string): string =>
  view.items.find((i) => i.itemNo === itemNo)!.choices.find((c) => docText(c.doc as never).trim() === `اختيار ${stored.slice(1)}`)!.id;
const bankOf = async (token: Promise<string>, shared = false) => (await h!.call('POST', '/api/learning/banks', { token, body: { title: { ar: 'بنك', en: '' }, shared } })).body.id as number;

describe.skipIf(!world.up)('the bank: versioned questions', () => {
  it('a content change is a new version; the same content is not; versions are immutable in the database', async (t) => {
    need(t);
    const bank = await bankOf(A());
    const body = { bankId: bank, type: 'mcq_single', stem: doc('ما وحدة قياس المقاومة؟', { latex: '\\Omega' }), choices: choices(4), answer: { correct: ['c2'] }, points: 2, tags: ['كهربية'] };
    const c = await h!.call('POST', '/api/learning/questions', { token: A(), body });
    expect(c.status).toBe(201);
    const q = c.body.question;
    expect(q).toMatchObject({ bankId: bank, type: 'mcq_single', status: 'active', tags: ['كهربية'], current: { versionNo: 1, points: 2, answer: { correct: ['c2'] }, scoring: { mode: 'all_or_nothing' } }, history: [{ versionNo: 1 }], usedBy: 0, docMedia: {} });
    expect(c.body.duplicateOf).toBeNull();
    // metadata only: no new version
    const meta = await h!.call('PATCH', `/api/learning/questions/${q.id}`, { token: A(), body: { ...body, tags: ['كهربية', 'مقاومة'], difficulty: 2 } });
    expect(meta.body.question).toMatchObject({ tags: ['كهربية', 'مقاومة'], difficulty: 2, current: { versionNo: 1 }, history: [{ versionNo: 1 }] });
    // content: version 2, the first one kept as it was
    const v2 = await h!.call('PATCH', `/api/learning/questions/${q.id}`, { token: A(), body: { ...body, answer: { correct: ['c3'] } } });
    expect(v2.body.question).toMatchObject({ current: { versionNo: 2, answer: { correct: ['c3'] } }, history: [{ versionNo: 2 }, { versionNo: 1 }] });
    const v1 = await world.db.execute(sql`select answer from lrn_question_versions where question_id = ${q.id} and version_no = 1`);
    expect(v1.rows).toEqual([{ answer: { correct: ['c2'] } }]);
    await expect(world.db.execute(sql`update lrn_question_versions set points = 5 where question_id = ${q.id}`)).rejects.toMatchObject({ cause: { code: '23001' } });
    // a choice id dropped in version 3 is never reused later
    await h!.call('PATCH', `/api/learning/questions/${q.id}`, { token: A(), body: { ...body, choices: choices(3), answer: { correct: ['c3'] } } });
    const reuse = await h!.call('PATCH', `/api/learning/questions/${q.id}`, { token: A(), body: { ...body, choices: choices(4), answer: { correct: ['c4'] } } });
    expect(reuse).toMatchObject({ status: 422, body: { issues: [{ path: 'choices', code: 'choice_retired' }] } });
    // the search text and the look-alike warning
    const st = await world.db.execute(sql`select search_text from lrn_questions where id = ${q.id}`);
    expect((st.rows[0] as { search_text: string }).search_text).toContain('\\omega');
    const twin = await h!.call('POST', '/api/learning/questions', { token: A(), body: { ...body, choices: choices(3), answer: { correct: ['c3'] } } });
    expect(twin.body.duplicateOf).toBe(q.id);
  });

  it('the rules per type and the content check; a bad formula has its path', async (t) => {
    need(t);
    const bank = await bankOf(A());
    const base = { bankId: bank, stem: doc('س'), points: 1 };
    const bad = async (body: Record<string, unknown>, code: string) => {
      const r = await h!.call('POST', '/api/learning/questions', { token: A(), body: { ...base, ...body } });
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(JSON.stringify(r.body)).toContain(code);
    };
    await bad({ type: 'mcq_single', choices: choices(4), answer: { correct: ['c1', 'c2'] } }, 'one_correct');
    await bad({ type: 'mcq_single', choices: choices(1), answer: { correct: ['c1'] } }, 'count');
    await bad({ type: 'mcq_single', choices: choices(4), answer: { correct: ['c7'] } }, 'unknown_choice');
    await bad({ type: 'mcq_single', choices: choices(4), answer: { value: true } }, 'correct');
    await bad({ type: 'true_false', choices: choices(2), answer: { value: true } }, 'true_false_no_choices');
    await bad({ type: 'mcq_multi', choices: [...choices(2), { id: 'c2', doc: doc('x'), pinned: false }], answer: { correct: ['c1'] } }, 'duplicate_id');
    await bad({ type: 'mcq_single', choices: choices(4), answer: { correct: ['c1'] }, points: 101 }, 'validation');
    await bad({ type: 'mcq_single', choices: choices(4), answer: { correct: ['c1'] }, points: 1.005 }, 'v.decimals');
    const latex = await h!.call('POST', '/api/learning/questions', { token: A(), body: { ...base, type: 'mcq_single', choices: [{ id: 'c1', doc: doc('أ', { latex: '\\frac{' }), pinned: false }, { id: 'c2', doc: doc('ب'), pinned: false }], answer: { correct: ['c1'] } } });
    expect(latex).toMatchObject({ status: 422, code: 'learn_latex_invalid', body: { details: { path: 'choices.0.doc.content.0.content.1.attrs.latex' } } });
    const tf = await h!.call('POST', '/api/learning/questions', { token: A(), body: { ...base, type: 'true_false', choices: [], answer: { value: false }, explanation: doc('لأن') } });
    expect(tf.body.question.current).toMatchObject({ choices: [], answer: { value: false }, explanation: { type: 'doc' } });
    const multi = await h!.call('POST', '/api/learning/questions', { token: A(), body: { ...base, type: 'mcq_multi', choices: choices(4), answer: { correct: ['c3', 'c1'] }, scoring: { mode: 'proportional' } } });
    expect(multi.body.question.current).toMatchObject({ answer: { correct: ['c1', 'c3'] }, scoring: { mode: 'proportional' } });
  });

  it('teacher scoping: B never reads A\'s private bank or its questions (404); a SHARED bank is readable, never writable', async (t) => {
    need(t);
    const priv = await bankOf(A());
    const shared = await bankOf(A(), true);
    const qp = await question(h!, A(), priv);
    const qs = await question(h!, A(), shared);
    const missing = await h!.call('GET', '/api/learning/questions/99999999', { token: B() });
    expect(missing).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    expect((await h!.call('GET', `/api/learning/questions/${qp}`, { token: B() })).text).toBe(missing.text);
    expect((await h!.call('GET', `/api/learning/questions/${qs}`, { token: B() })).status).toBe(200);
    expect(await h!.call('PATCH', `/api/learning/banks/${priv}`, { token: B(), body: { title: { ar: 'x', en: '' } } })).toMatchObject({ status: 404 });
    expect(await h!.call('PATCH', `/api/learning/banks/${shared}`, { token: B(), body: { title: { ar: 'x', en: '' } } })).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    expect(await h!.call('POST', `/api/learning/questions/${qs}/retire`, { token: B() })).toMatchObject({ status: 404 });
    expect(await h!.call('POST', '/api/learning/questions', { token: B(), body: { bankId: shared, type: 'true_false', stem: doc('x'), choices: [], answer: { value: true }, points: 1 } })).toMatchObject({ status: 404 });
    const banksB = (await h!.call('GET', '/api/learning/banks', { token: B() })).body.map((b: { id: number }) => b.id);
    expect(banksB).toContain(shared);
    expect(banksB).not.toContain(priv);
    const listB = (await h!.call('GET', '/api/learning/questions', { token: B() })).body.rows.map((r: { id: number }) => r.id);
    expect(listB).toContain(qs);
    expect(listB).not.toContain(qp);
    // B draws from the shared bank in a quiz of B's own; A's private bank is refused
    expect((await h!.call('POST', '/api/learning/quizzes', { token: B(), body: { title: { ar: 'ب', en: '' }, items: [{ kind: 'pool', pool: { bankIds: [shared], count: 1 } }] } })).status).toBe(201);
    expect((await h!.call('POST', '/api/learning/quizzes', { token: B(), body: { title: { ar: 'ب', en: '' }, items: [{ kind: 'question', questionId: qp }] } })).status).toBe(404);
    // the quiz of A is not B's
    const qa = await quiz(h!, A(), { items: [{ kind: 'question', questionId: qp }] }, { publish: false });
    expect(await h!.call('GET', `/api/learning/quizzes/${qa}`, { token: B() })).toMatchObject({ status: 404 });
    expect(await h!.call('GET', `/api/learning/quizzes/${qa}/attempts`, { token: B() })).toMatchObject({ status: 404 });
    expect((await h!.call('GET', `/api/learning/quizzes/${qa}`, { token: admin() })).status).toBe(200);
    // the list filters: tags, type, q (normalized Arabic)
    await question(h!, A(), priv, { stem: 'احسب المقاومة الكلية', tags: ['دوائر'], type: 'true_false' });
    const f = await h!.call('GET', `/api/learning/questions?bankId=${priv}&tags=${encodeURIComponent('دوائر')}&type=true_false&q=${encodeURIComponent('المقاومه')}`, { token: A() });
    expect(f.body.rows).toHaveLength(1);
    expect(f.body.rows[0]).toMatchObject({ type: 'true_false', tags: ['دوائر'], versionNo: 1, stemPreview: 'احسب المقاومة الكلية' });
  });
});

describe.skipIf(!world.up)('quizzes and frozen publications', () => {
  it('publish freezes versions and candidates; a short pool is refused; the next publish is version 2 — running attempts keep theirs', async (t) => {
    need(t);
    const bank = await bankOf(A());
    const fixed = await question(h!, A(), bank, { points: 3 });
    const pool = [];
    for (let i = 0; i < 3; i++) pool.push(await question(h!, A(), bank, { tags: ['p'] }));
    const short = await h!.call('POST', '/api/learning/quizzes', { token: A(), body: { title: { ar: 'ق', en: '' }, items: [{ kind: 'pool', pool: { bankIds: [bank], tags: ['p'], count: 2 } }, { kind: 'pool', pool: { bankIds: [bank], tags: ['p'], count: 2 } }] } });
    expect(await h!.call('POST', `/api/learning/quizzes/${short.body.id}/publish`, { token: A() })).toMatchObject({ status: 422, code: 'learn_pool_too_small', body: { details: { poolIndex: 1, count: 2 } } });
    const id = await quiz(h!, A(), { settings: { attempts: 3, review: 'score' }, items: [{ kind: 'question', questionId: fixed }, { kind: 'pool', pool: { bankIds: [bank], tags: ['p'], count: 2 }, points: 1.5 }] });
    const dto = (await h!.call('GET', `/api/learning/quizzes/${id}`, { token: A() })).body;
    expect(dto).toMatchObject({ status: 'published', publication: { versionNo: 1, totalPoints: 6 }, items: [{ kind: 'question', questionId: fixed, points: null }, { kind: 'pool', candidates: 3, points: 1.5 }] });
    const [pub1] = (await world.db.execute(sql`select items from lrn_quiz_publications where quiz_id = ${id} and version_no = 1`)).rows as { items: unknown[] }[];
    expect(pub1!.items).toEqual([{ kind: 'question', qv: expect.any(Number), points: 3 }, { kind: 'pool', candidates: expect.any(Array), count: 2, points: 1.5 }]);
    await expect(world.db.execute(sql`update lrn_quiz_publications set total_points = 1 where quiz_id = ${id}`)).rejects.toMatchObject({ cause: { code: '23001' } });
    // an attempt on v1, then a new version of the fixed question and a republish
    await courseWithQuiz(h!, A(), world, id);
    const a1 = (await h!.call('POST', `/api/portal/student/${world.studentId}/learn/quizzes/${id}/attempts`, { token: learner })).body;
    const qdto = (await h!.call('GET', `/api/learning/questions/${fixed}`, { token: A() })).body;
    await h!.call('PATCH', `/api/learning/questions/${fixed}`, { token: A(), body: { bankId: bank, type: 'mcq_single', stem: doc('سؤال معدّل'), choices: qdto.current.choices, answer: { correct: ['c1'] }, points: 3 } });
    const again = await h!.call('POST', `/api/learning/quizzes/${id}/publish`, { token: A() });
    expect(again.body.publication.versionNo).toBe(2);
    const [{ pub }] = (await world.db.execute(sql`select publication_id as pub from lrn_attempts where id = ${a1.attemptId}`)).rows as { pub: number }[];
    expect(pub).toBe(pub1 ? (await world.db.execute(sql`select id from lrn_quiz_publications where quiz_id = ${id} and version_no = 1`)).rows[0]!['id'] : 0);
    // the running attempt still shows the version it started with
    const view = (await h!.call('GET', `/api/portal/student/${world.studentId}/learn/attempts/${a1.attemptId}`, { token: learner })).body;
    expect(view.items.map((i: { stem: never }) => docText(i.stem))).not.toContain('سؤال معدّل');
    // a retired fixed question blocks the next publish; a question used by a quiz says so
    expect((await h!.call('GET', `/api/learning/questions/${fixed}`, { token: A() })).body.usedBy).toBe(1);
    await h!.call('POST', `/api/learning/questions/${fixed}/retire`, { token: A() });
    expect(await h!.call('POST', `/api/learning/quizzes/${id}/publish`, { token: A() })).toMatchObject({ status: 422, body: { issues: [{ code: 'question_not_active' }] } });
    // settings are checked whole (allowBack false needs onePerPage) and the version is checked
    const cur = (await h!.call('GET', `/api/learning/quizzes/${id}`, { token: A() })).body;
    expect(await h!.call('PATCH', `/api/learning/quizzes/${id}`, { token: A(), body: { rowVersion: cur.rowVersion, settings: { allowBack: false } } })).toMatchObject({ status: 422, body: { issues: [{ path: 'settings.allowBack' }] } });
    expect(await h!.call('PATCH', `/api/learning/quizzes/${id}`, { token: A(), body: { rowVersion: cur.rowVersion - 1, title: { ar: 'x', en: '' } } })).toMatchObject({ status: 409, code: 'learn_stale' });
  });

  it('the print form: fixed seeds (A ≠ B, each stable), lettered choices, the key on request', async (t) => {
    need(t);
    const bank = await bankOf(A());
    const items = [];
    for (let i = 0; i < 6; i++) items.push({ kind: 'question', questionId: await question(h!, A(), bank, { correct: [`c${(i % 4) + 1}`] }) });
    items.push({ kind: 'question', questionId: await question(h!, A(), bank, { type: 'true_false', value: false }) });
    const id = await quiz(h!, A(), { items, settings: { shuffleItems: true, shuffleChoices: true } });
    const a = (await h!.call('GET', `/api/learning/quizzes/${id}/print?form=A&key=1`, { token: A() })).body;
    const a2 = (await h!.call('GET', `/api/learning/quizzes/${id}/print?form=A&key=1`, { token: A() })).body;
    const b = (await h!.call('GET', `/api/learning/quizzes/${id}/print?form=B`, { token: A() })).body;
    expect(a2).toEqual(a);
    expect(b.answerKey).toBeNull();
    expect(JSON.stringify(b.items)).not.toBe(JSON.stringify(a.items));
    expect(a).toMatchObject({ form: 'A', center: { name: { ar: 'مركز النور' } }, quiz: { id, totalPoints: 7 } });
    expect(a.items).toHaveLength(7);
    expect(a.items[0].choices.map((c: { letter: string }) => c.letter)).toEqual(expect.arrayContaining(['أ', 'ب', 'ج', 'د']));
    const tf = a.items.findIndex((i: { type: string }) => i.type === 'true_false');
    expect(a.answerKey[tf]).toEqual({ no: tf + 1, letters: ['خطأ'] });
    for (const k of a.answerKey) expect(k.letters).toHaveLength(1);
    // the key letter is where the correct choice landed in that form
    const en = (await h!.call('GET', `/api/learning/quizzes/${id}/print?form=A&key=1`, { token: A(), headers: { 'x-test-lang': 'en' } })).body;
    expect(en.answerKey.map((k: { letters: string[] }) => k.letters[0])).toEqual(a.answerKey.map((k: { letters: string[] }) => ({ أ: 'A', ب: 'B', ج: 'C', د: 'D', خطأ: 'False' } as Record<string, string>)[k.letters[0]!]));
  });
});

describe.skipIf(!world.up)('results → «الاختبارات» (gate: the exams upsert)', () => {
  it('link → one exam per group in one series; a finalized attempt upserts the scaled score; void removes it; a new group joins the series', async (t) => {
    need(t);
    const g1 = await groupWith(world, 'GQ1', [world.studentId]);
    const g2 = await groupWith(world, 'GQ2', []);
    const gB = await groupWith(world, 'GQB', [], world.teacherB);
    const bank = await bankOf(A());
    const q1 = await question(h!, A(), bank, { correct: ['c1'], points: 2 });
    const q2 = await question(h!, A(), bank, { correct: ['c2'], points: 2 });
    const id = await quiz(h!, A(), { settings: { attempts: 3, scorePolicy: 'best', review: 'score', shuffleItems: false }, items: [{ kind: 'question', questionId: q1 }, { kind: 'question', questionId: q2 }] });
    await courseWithQuiz(h!, A(), world, id);
    // the teacher's own groups only; exam:create needed
    expect(await h!.call('PUT', `/api/learning/quizzes/${id}/exams`, { token: A(), body: { groupIds: [g1, gB], scaleTo: 20 } })).toMatchObject({ status: 403, code: 'learn_exam_link_forbidden' });
    const linked = await h!.call('PUT', `/api/learning/quizzes/${id}/exams`, { token: A(), body: { groupIds: [g1], scaleTo: 20 } });
    expect(linked.status).toBe(200);
    expect(linked.body.examLinks).toEqual([{ examId: expect.any(Number), groupId: g1, groupName: 'مجموعة GQ1', scaleTo: 20 }]);
    const examId = linked.body.examLinks[0].examId as number;
    const ex = (await world.db.execute(sql`select title, max_score::float as max, notes, series_key from exams where id = ${examId}`)).rows[0] as { title: string; max: number; notes: string; series_key: string };
    expect(ex).toMatchObject({ title: 'اختبار الوحدة الأولى', max: 20, notes: 'اختبار إلكتروني' });
    // attempt 1: one of two right → 10/20
    const L = (p: string) => `/api/portal/student/${world.studentId}/learn${p}`;
    const a1 = (await h!.call('POST', L(`/quizzes/${id}/attempts`), { token: learner })).body;
    await h!.call('PUT', L(`/attempts/${a1.attemptId}/answers`), { token: learner, body: { answers: [{ item: 1, response: { choice: place(a1, 1, 'c1') } }, { item: 2, response: { choice: place(a1, 2, 'c1') } }] } });
    await h!.call('POST', L(`/attempts/${a1.attemptId}/submit`), { token: learner });
    const res = async () => (await world.db.execute(sql`select score::float as score, note from exam_results where exam_id = ${examId} and student_id = ${world.studentId}`)).rows;
    expect(await res()).toEqual([{ score: 10, note: 'اختبار إلكتروني' }]);
    // attempt 2: both right → best = 20
    const a2 = (await h!.call('POST', L(`/quizzes/${id}/attempts`), { token: learner })).body;
    await h!.call('PUT', L(`/attempts/${a2.attemptId}/answers`), { token: learner, body: { answers: [{ item: 1, response: { choice: place(a2, 1, 'c1') } }, { item: 2, response: { choice: place(a2, 2, 'c2') } }] } });
    await h!.call('POST', L(`/attempts/${a2.attemptId}/submit`), { token: learner });
    expect(await res()).toEqual([{ score: 20, note: 'اختبار إلكتروني' }]);
    // void the best → back to 10; void both → the quiz's result goes
    await h!.call('POST', `/api/learning/attempts/${a2.attemptId}/void`, { token: A(), body: { reason: 'محاولة مكررة' } });
    expect(await res()).toEqual([{ score: 10, note: 'اختبار إلكتروني' }]);
    await h!.call('POST', `/api/learning/attempts/${a1.attemptId}/void`, { token: A(), body: { reason: 'محاولة مكررة' } });
    expect(await res()).toEqual([]);
    // a second group joins the same series; a group left out loses its link (the exam stays)
    const both = await h!.call('PUT', `/api/learning/quizzes/${id}/exams`, { token: A(), body: { groupIds: [g1, g2], scaleTo: null } });
    expect(both.body.examLinks.map((l: { groupId: number }) => l.groupId).sort()).toEqual([g1, g2].sort());
    const series = await world.db.execute(sql`select distinct series_key from exams e join lrn_exam_links l on l.exam_id = e.id where l.quiz_id = ${id}`);
    expect(series.rows).toEqual([{ series_key: ex.series_key }]);
    expect((await world.db.execute(sql`select max_score::float as m from exams where id = ${examId}`)).rows).toEqual([{ m: 4 }]);
    const one = await h!.call('PUT', `/api/learning/quizzes/${id}/exams`, { token: A(), body: { groupIds: [g2], scaleTo: null } });
    expect(one.body.examLinks.map((l: { groupId: number }) => l.groupId)).toEqual([g2]);
    expect((await world.db.execute(sql`select 1 from exams where id = ${examId}`)).rows).toHaveLength(1);
    // the attempts list and grading (manual score), the grader scope
    const list = await h!.call('GET', `/api/learning/quizzes/${id}/attempts`, { token: A() });
    expect(list.body.map((r: { status: string }) => r.status)).toEqual(['void', 'void']);
    expect((await h!.call('GET', `/api/learning/quizzes/${id}/attempts`, { token: h!.staff(world.assistant) })).status).toBe(200);
    expect(await h!.call('GET', `/api/learning/quizzes/${id}/attempts`, { token: h!.staff(world.users.secretary) })).toMatchObject({ status: 403 });
  });

  it('grading: a manual score per item (≤ its points) → graded, the exam follows; the detail carries the key (staff only)', async (t) => {
    need(t);
    const g = await groupWith(world, 'GQ3', [world.studentId]);
    const bank = await bankOf(A());
    const q1 = await question(h!, A(), bank, { correct: ['c1'], points: 5 });
    const id = await quiz(h!, A(), { settings: { review: 'score' }, items: [{ kind: 'question', questionId: q1 }] });
    await courseWithQuiz(h!, A(), world, id);
    await h!.call('PUT', `/api/learning/quizzes/${id}/exams`, { token: A(), body: { groupIds: [g], scaleTo: 10 } });
    const L = (p: string) => `/api/portal/student/${world.studentId}/learn${p}`;
    const a = (await h!.call('POST', L(`/quizzes/${id}/attempts`), { token: learner })).body;
    await h!.call('POST', L(`/attempts/${a.attemptId}/submit`), { token: learner });
    const detail = await h!.call('GET', `/api/learning/attempts/${a.attemptId}`, { token: A() });
    expect(detail.body).toMatchObject({ status: 'submitted', score: 0, maxScore: 5, items: [{ itemNo: 1, answer: { correct: ['c1'] }, response: null, score: 0, points: 5 }] });
    expect(await h!.call('POST', `/api/learning/attempts/${a.attemptId}/grade`, { token: A(), body: { items: [{ itemNo: 1, manualScore: 6 }] } })).toMatchObject({ status: 422 });
    const graded = await h!.call('POST', `/api/learning/attempts/${a.attemptId}/grade`, { token: A(), body: { items: [{ itemNo: 1, manualScore: 2.5, feedback: 'حل جزئي' }] } });
    expect(graded.body).toMatchObject({ status: 'graded', score: 2.5, items: [{ manualScore: 2.5, feedback: 'حل جزئي' }] });
    const linkExam = (await world.db.execute(sql`select exam_id from lrn_exam_links where quiz_id = ${id}`)).rows[0] as { exam_id: number };
    expect((await world.db.execute(sql`select score::float as s from exam_results where exam_id = ${linkExam.exam_id} and student_id = ${world.studentId}`)).rows).toEqual([{ s: 5 }]);
    const audit = await world.db.execute(sql`select action from audit_log where model = 'lrn-attempt' and record_id = ${a.attemptId}`);
    expect(audit.rows).toEqual([{ action: 'update' }]);
  });
});

describe.skipIf(!world.up)('graders reach the quizzes they grade (p9-int: learning:teach OR quiz:grade on the quiz reads)', () => {
  it('the assistant (quiz:grade only) lists quizzes, opens a quiz and its attempts, grades — and never writes a quiz or a bank', async (t) => {
    need(t);
    const bank = await bankOf(A());
    const q1 = await question(h!, A(), bank, { correct: ['c1'], points: 2 });
    const id = await quiz(h!, A(), { settings: { review: 'score' }, items: [{ kind: 'question', questionId: q1 }] });
    await courseWithQuiz(h!, A(), world, id);
    const L = (p: string) => `/api/portal/student/${world.studentId}/learn${p}`;
    const a = (await h!.call('POST', L(`/quizzes/${id}/attempts`), { token: learner })).body;
    await h!.call('POST', L(`/attempts/${a.attemptId}/submit`), { token: learner });
    const g = () => h!.staff(world.assistant);
    const list = await h!.call('GET', '/api/learning/quizzes', { token: g() });
    expect(list.status).toBe(200);
    expect(list.body.map((r: { id: number }) => r.id)).toContain(id);
    const one = await h!.call('GET', `/api/learning/quizzes/${id}`, { token: g() });
    expect(one).toMatchObject({ status: 200, body: { id, attempts: 1 } });
    const attempts = await h!.call('GET', `/api/learning/quizzes/${id}/attempts`, { token: g() });
    expect(attempts.body.map((r: { id: number }) => r.id)).toEqual([a.attemptId]);
    expect((await h!.call('GET', `/api/learning/attempts/${a.attemptId}`, { token: g() })).status).toBe(200);
    expect((await h!.call('POST', `/api/learning/attempts/${a.attemptId}/grade`, { token: g(), body: { items: [{ itemNo: 1, manualScore: 1 }] } })).body.status).toBe('graded');
    const writes: [string, string, unknown][] = [
      ['POST', '/api/learning/quizzes', { title: { ar: 'اختبار جديد', en: '' } }],
      ['PATCH', `/api/learning/quizzes/${id}`, { rowVersion: one.body.rowVersion, title: { ar: 'عنوان آخر', en: '' } }],
      ['POST', `/api/learning/quizzes/${id}/publish`, undefined],
      ['POST', `/api/learning/quizzes/${id}/close`, undefined],
      ['PUT', `/api/learning/quizzes/${id}/exams`, { groupIds: [], scaleTo: null }],
      ['GET', `/api/learning/quizzes/${id}/print`, undefined],
      ['GET', '/api/learning/banks', undefined],
      ['POST', '/api/learning/banks', { title: { ar: 'بنك', en: '' } }],
      ['GET', '/api/learning/questions', undefined],
    ];
    for (const [m, p, body] of writes) expect(await h!.call(m, p, { token: g(), body }), `${m} ${p}`).toMatchObject({ status: 403, code: 'forbidden' });
    // without any learning permission, the reads stay closed
    for (const p of ['/api/learning/quizzes', `/api/learning/quizzes/${id}`, `/api/learning/quizzes/${id}/attempts`]) {
      expect(await h!.call('GET', p, { token: h!.staff(world.users.secretary) }), p).toMatchObject({ status: 403, code: 'forbidden' });
    }
    expect((await h!.call('GET', `/api/learning/quizzes/${id}`, { token: A() })).body).toMatchObject({ title: { ar: 'اختبار الوحدة الأولى' }, status: 'published' });
  });

  it('a teacher-limited grader (quiz:grade only) reads only their own teacher\'s quizzes — another\'s is 404, like a missing one', async (t) => {
    need(t);
    const mine = await quiz(h!, B(), { items: [{ kind: 'question', questionId: await question(h!, B(), await bankOf(B()), {}) }] });
    const theirs = await quiz(h!, A(), { items: [{ kind: 'question', questionId: await question(h!, A(), await bankOf(A()), {}) }] });
    const quizzes = h!.app.get(LearningQuizzesService);
    const attempts = h!.app.get(LearningAttemptsService);
    // teacher B's user with ONLY quiz:grade (the `teacher` role, as a center may edit it): teacher-limited
    const grader = { id: world.teacherB_user, roles: ['teacher'], perms: new Set(['quiz:grade']), teacherId: world.teacherB };
    const ids = (await asStaff(world, grader, () => quizzes.list({}))).map((r) => r.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    expect((await asStaff(world, grader, () => quizzes.get(mine))).id).toBe(mine);
    await expect(asStaff(world, grader, () => quizzes.get(theirs))).rejects.toMatchObject({ response: { code: 'learn_item_not_found' } });
    expect(await asStaff(world, grader, () => attempts.list(mine, { flagged: false }))).toEqual([]);
    await expect(asStaff(world, grader, () => attempts.list(theirs, { flagged: false }))).rejects.toMatchObject({ response: { code: 'learn_item_not_found' } });
    // the service's own write rule: an author's scope (403 without learning:teach)
    await expect(asStaff(world, grader, () => quizzes.close(mine))).rejects.toMatchObject({ status: 403 });
    // no permission at all
    await expect(asStaff(world, { id: world.users.secretary, perms: new Set<string>() }, () => quizzes.list({}))).rejects.toMatchObject({ status: 403 });
  });
});
