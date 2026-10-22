/**
 * L-T — the six P3 question types end to end over HTTP (the real guards and study scope, like quiz-learner.int):
 *   - AUTHORING: every key checked BY ITS TYPE (numeric with tolerance and units, short_text normalized, cloze naming the
 *     stem's blanks exactly — a blank anywhere else refused —, matching with stable prompts, ordering with every item,
 *     essay with a grader's guide); prompts are never reused once retired;
 *   - TAKING: the view carries matching's prompts and every choice BY PLACE, numeric says only that a unit is required;
 *     saves are checked by the item's type; scores at submit (numeric «٩٫٨», normalized Arabic, partial cloze, matching by
 *     place, ordering); an answered essay waits for a grader — the result says «بانتظار التصحيح» and «الاختبارات» gets
 *     nothing until it is graded;
 *   - GRADING: the queue, per-item grades (0 … points, else 422 learn_grade_invalid), who and when, `graded` once nothing
 *     waits, the exam result written then; the review shows the grade and the feedback;
 *   - THE KEY NEVER SERVED EARLY: both walkers (forbiddenPortalKeys + forbiddenLearnKeys(phase)) on every learner answer
 *     AND, beyond them, the P3 keys' own inner names (`numeric`, `tolerance`, `texts`, `match`, `manual`, `guide`,
 *     `accepted`) until the full review; the full review gives the key BY PLACE (and the essay's guide);
 *   - PRINT: the P3 keys as text, matching's prompts, the bubble sheet.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { doc, guardianStudies, openLearnWorld, portalToken, setLearning, setPortal, startLearnApp, type CallResult, type LearnApp } from './authoring-harness.js';
import { courseWithQuiz, groupWith, quiz } from './quiz-harness.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { docText, forbiddenLearnKeys, forbiddenPortalKeys, type LearnPhase } from '@ecms/shared';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningQuizModule } from '../../src/learning/quiz/learning-quiz.module.js';
import { PortalModule } from '../../src/portal/portal.module.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let learner: string;
let bank = 0;
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  h = await startLearnApp(world, { imports: [LearningAuthoringModule, LearningQuizModule, PortalModule] });
  await setPortal(world, true);
  await setLearning(world, { listed: true, enabled: true });
  await guardianStudies(world);
  learner = await portalToken(world, world.identityId, 'fam-p3');
  bank = (await h.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك الأنواع الجديدة', en: '' } } })).body.id;
});
afterAll(async () => {
  await h?.close();
  if (world.up) await world.end();
}, 120_000);

function A(): Promise<string> {
  return h!.staff(world.users.teacher);
}
const L = (p: string) => `/api/portal/student/${world.studentId}/learn${p}`;
const call = (m: string, p: string, body?: unknown) => h!.call(m, L(p), { token: learner, body });

/** The P3 keys' inner names: never in a learner answer before the full review (beyond the shared walker). */
const P3_KEY_NAMES = ['numeric', 'tolerance', 'texts', 'match', 'manual', 'guide', 'accepted'];
function p3Keys(payload: unknown): string[] {
  const hits: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (P3_KEY_NAMES.includes(k)) hits.push(`${path}.${k}`);
      // a document's own nodes are content, not keys
      if (k !== 'stem' && k !== 'doc' && k !== 'explanation') walk(x, `${path}.${k}`);
    }
  };
  walk(payload, '');
  return hits;
}
/** Every learner answer: no-store, both walkers for its phase, and the P3 names before the full review. */
function clean(r: CallResult, phase: LearnPhase): CallResult {
  expect(r.headers.get('cache-control')).toBe('no-store');
  expect(forbiddenPortalKeys(r.json), r.text).toEqual([]);
  expect(forbiddenLearnKeys(r.json, phase), r.text).toEqual([]);
  if (phase !== 'review') expect(p3Keys(r.json), r.text).toEqual([]);
  return r;
}

const para = (...inline: unknown[]) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: inline }] });
const text = (t: string) => ({ type: 'text', text: t });
const blank = (id: string) => ({ type: 'blank', attrs: { id } });
const opts = (label: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, doc: doc(`${label} ${i + 1}`), pinned: false }));

async function create(body: Record<string, unknown>): Promise<CallResult> {
  return h!.call('POST', '/api/learning/questions', { token: A(), body: { bankId: bank, points: 2, choices: [], ...body } });
}
const id = (r: CallResult): number => {
  if (r.status !== 201) throw new Error(`question: ${r.status} ${r.text}`);
  return r.body.question.id as number;
};

/** The six P3 questions (+ ids), made through the API. */
async function sixTypes(): Promise<Record<'numeric' | 'short' | 'cloze' | 'matching' | 'ordering' | 'essay', number>> {
  return {
    numeric: id(await create({ type: 'numeric', stem: doc('عجلة الجاذبية الأرضية تقريبًا'), answer: { numeric: [{ value: 9.8, tolerance: 0.1, mode: 'abs' }], unit: { accepted: ['م/ث²', 'm/s²'], required: true } } })),
    short: id(await create({ type: 'short_text', stem: doc('عاصمة مصر'), answer: { texts: ['القاهرة', 'Cairo'], match: 'normalized' } })),
    cloze: id(await create({
      type: 'cloze', stem: para(text('الماء يغلي عند '), blank('b1'), text(' درجة ويتجمد عند '), blank('b2'), text(' درجة')),
      answer: { blanks: { b1: { texts: ['100', 'مئة'], match: 'normalized' }, b2: { texts: ['0', 'صفر'], match: 'normalized' } } }, scoring: { mode: 'proportional' },
    })),
    matching: id(await create({
      type: 'matching', stem: doc('صِل كل عالم باكتشافه'), choices: opts('اكتشاف', 4), prompts: [1, 2, 3].map((i) => ({ id: `p${i}`, doc: doc(`عالم ${i}`) })),
      answer: { pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } }, scoring: { mode: 'proportional' },
    })),
    ordering: id(await create({ type: 'ordering', stem: doc('رتّب المراحل'), choices: opts('مرحلة', 4), answer: { order: ['c2', 'c1', 'c4', 'c3'] }, scoring: { mode: 'proportional' } })),
    essay: id(await create({ type: 'essay', stem: doc('اشرح قانون أوم'), points: 5, answer: { manual: true, guide: doc('المقاومة = الجهد ÷ التيار') } })),
  };
}

describe.skipIf(!world.up)('authoring the P3 types: each key checked by its type', () => {
  it('valid keys are stored normalized; wrong shapes, missing blanks, a partial order, foreign ids are refused with their code', async (t) => {
    need(t);
    const ids = await sixTypes();
    const g = (qid: number) => h!.call('GET', `/api/learning/questions/${qid}`, { token: A() });
    expect((await g(ids.numeric)).body.current.answer).toEqual({ numeric: [{ value: 9.8, tolerance: 0.1, mode: 'abs' }], unit: { accepted: ['م/ث²', 'm/s²'], required: true } });
    expect((await g(ids.matching)).body.current).toMatchObject({ prompts: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], answer: { pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } }, scoring: { mode: 'proportional' } });
    expect((await g(ids.essay)).body).toMatchObject({ type: 'essay', current: { answer: { manual: true, guide: { type: 'doc' } }, scoring: { mode: 'all_or_nothing' } } });
    const bad = async (body: Record<string, unknown>, code: string) => {
      const r = await create(body);
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect(r.text).toContain(code);
    };
    await bad({ type: 'numeric', stem: doc('س'), answer: { numeric: [{ value: 1, tolerance: 0, mode: 'abs' }], unit: { accepted: [], required: true } } }, 'unit_accepted');
    await bad({ type: 'numeric', stem: doc('س'), answer: { texts: ['1'], match: 'exact' } }, 'shape');
    await bad({ type: 'short_text', stem: doc('س'), answer: { texts: ['أ'], match: 'normalized' }, choices: opts('x', 2) }, 'no_choices');
    await bad({ type: 'cloze', stem: para(text('أ '), blank('b1')), answer: { blanks: { b1: { texts: ['x'], match: 'exact' }, b2: { texts: ['y'], match: 'exact' } } } }, 'blanks_mismatch');
    await bad({ type: 'cloze', stem: doc('لا فراغات'), answer: { blanks: { b1: { texts: ['x'], match: 'exact' } } } }, 'blanks_required');
    await bad({ type: 'mcq_single', stem: para(text('س '), blank('b1')), choices: opts('x', 2), answer: { correct: ['c1'] } }, 'blank_cloze_only');
    await bad({ type: 'matching', stem: doc('س'), choices: opts('x', 3), prompts: [{ id: 'p1', doc: doc('a') }, { id: 'p2', doc: doc('b') }, { id: 'p3', doc: doc('c') }], answer: { pairs: { p1: 'c1', p2: 'c2' } } }, 'every_prompt');
    await bad({ type: 'matching', stem: doc('س'), choices: opts('x', 3), prompts: [{ id: 'p1', doc: doc('a') }, { id: 'p2', doc: doc('b') }], answer: { pairs: { p1: 'c1', p2: 'c9' } } }, 'unknown_choice');
    await bad({ type: 'mcq_single', stem: doc('س'), choices: opts('x', 2), prompts: [{ id: 'p1', doc: doc('a') }], answer: { correct: ['c1'] } }, 'matching_only');
    await bad({ type: 'ordering', stem: doc('س'), choices: opts('x', 4), answer: { order: ['c1', 'c2', 'c3'] } }, 'order_all_items');
    // security review #5: an ordering question needs at least 3 items (2 = a coin toss)
    await bad({ type: 'ordering', stem: doc('س'), choices: opts('x', 2), answer: { order: ['c1', 'c2'] } }, 'ordering_count');
    await bad({ type: 'essay', stem: doc('س'), answer: { manual: true, guide: null }, choices: opts('x', 2) }, 'no_choices');
    // the list filters by the new types
    const list = await h!.call('GET', `/api/learning/questions?bankId=${bank}&type=cloze`, { token: A() });
    expect(list.body.rows.map((r: { id: number; type: string }) => r.type)).toEqual(['cloze']);
  });

  it('matching\'s prompt ids are stable: a prompt removed in one version is never reused by a later one', async (t) => {
    need(t);
    const body = { type: 'matching', stem: doc('صل'), choices: opts('y', 3), prompts: [1, 2, 3].map((i) => ({ id: `p${i}`, doc: doc(`ع ${i}`) })), answer: { pairs: { p1: 'c1', p2: 'c2', p3: 'c3' } } };
    const qid = id(await create(body));
    const v2 = await h!.call('PATCH', `/api/learning/questions/${qid}`, { token: A(), body: { ...body, bankId: bank, points: 2, prompts: body.prompts.slice(0, 2), answer: { pairs: { p1: 'c1', p2: 'c2' } } } });
    expect(v2.body.question.current).toMatchObject({ versionNo: 2, prompts: [{ id: 'p1' }, { id: 'p2' }] });
    const back = await h!.call('PATCH', `/api/learning/questions/${qid}`, { token: A(), body: { ...body, bankId: bank, points: 2 } });
    expect(back).toMatchObject({ status: 422 });
    expect(back.text).toContain('prompt_retired');
  });
});

describe.skipIf(!world.up)('security review #5: an ordering question of 2 items saved before the rule', () => {
  it('is never published as a fixed item (422 ordering_too_few at its place), never drawn by a pool; with 3 items it is', async (t) => {
    need(t);
    const own = (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك الترتيب', en: '' } } })).body.id as number;
    const make = (n: number) => h!.call('POST', '/api/learning/questions', { token: A(), body: {
      bankId: own, type: 'ordering', points: 1, stem: doc('رتّب'), choices: opts('خطوة', n), answer: { order: opts('خطوة', n).map((c) => c.id) },
    } });
    const old = id(await make(3));
    const fine = id(await make(4));
    // what a save before the rule could store: a version of 2 items (versions are immutable: a new one, made current)
    await world.db.execute(sql`
      with v as (select * from lrn_question_versions where id = (select current_version_id from lrn_questions where id = ${old})),
      n as (
        insert into lrn_question_versions (question_id, version_no, stem, choices, prompts, answer, explanation, points, scoring, hash, created_by)
        select question_id, version_no + 1, stem, choices - 2, prompts, jsonb_build_object('order', jsonb_build_array('c1', 'c2')), explanation, points, scoring, 'two-items', created_by from v
        returning id
      )
      update lrn_questions set current_version_id = (select id from n) where id = ${old}`);
    // a fixed item: the publish names it
    const fixed = await h!.call('POST', '/api/learning/quizzes', { token: A(), body: { title: { ar: 'ترتيب', en: '' }, items: [fine, old].map((questionId) => ({ kind: 'question', questionId })) } });
    expect(fixed.status, fixed.text).toBe(201);
    const pub = await h!.call('POST', `/api/learning/quizzes/${fixed.body.id}/publish`, { token: A() });
    expect(pub.status, pub.text).toBe(422);
    expect(pub.json).toMatchObject({ code: 'validation', issues: [{ path: 'items.1', code: 'ordering_too_few' }] });
    // a pool over the bank: only the 4-item question is a candidate (2 asked → too small; 1 asked → published, never the old one)
    const pool = (count: number) => h!.call('POST', '/api/learning/quizzes', { token: A(), body: { title: { ar: 'مجموعة', en: '' }, items: [{ kind: 'pool', pool: { bankIds: [own], count } }] } });
    const two = (await pool(2)).body.id as number;
    expect(await h!.call('POST', `/api/learning/quizzes/${two}/publish`, { token: A() })).toMatchObject({ status: 422, code: 'learn_pool_too_small', json: { details: { candidates: 1, count: 2 } } });
    const one = (await pool(1)).body.id as number;
    expect((await h!.call('POST', `/api/learning/quizzes/${one}/publish`, { token: A() })).status).toBe(200);
    const cands = await world.db.execute(sql`select items from lrn_quiz_publications where quiz_id = ${one}`);
    const fineQv = (await world.db.execute(sql`select current_version_id as qv from lrn_questions where id = ${fine}`)).rows[0] as { qv: number };
    expect((cands.rows[0] as { items: { candidates: number[] }[] }).items[0]!.candidates).toEqual([Number(fineQv.qv)]);
  });
});

describe.skipIf(!world.up)('taking the P3 types (the key never served; places; per-type checks)', () => {
  it('view → saves by place → submit → the result waits for the grader → queue → per-item grade → graded; the exam follows only then', async (t) => {
    need(t);
    const q = await sixTypes();
    const mcq = id(await create({ type: 'mcq_single', stem: doc('اختر'), choices: opts('اختيار', 3), answer: { correct: ['c2'] } }));
    const order = [q.numeric, q.short, q.cloze, q.matching, q.ordering, q.essay, mcq];
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, review: 'answers_after_submit' }, items: order.map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const g = await groupWith(world, `GP3${quizId}`, [world.studentId]);
    expect((await h!.call('PUT', `/api/learning/quizzes/${quizId}/exams`, { token: A(), body: { groupIds: [g], scaleTo: 20 } })).status).toBe(200);
    const examId = ((await world.db.execute(sql`select exam_id from lrn_exam_links where quiz_id = ${quizId}`)).rows[0] as { exam_id: number }).exam_id;

    const v = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn').body;
    expect(v.items.map((i: { type: string }) => i.type)).toEqual(['numeric', 'short_text', 'cloze', 'matching', 'ordering', 'essay', 'mcq_single']);
    // numeric: «a unit is required» and nothing about which
    expect(v.items[0]).toEqual({ itemNo: 1, type: 'numeric', stem: expect.any(Object), choices: [], unitRequired: true, response: null });
    // matching: prompts and options by place, in the attempt's order
    const m = v.items[3];
    expect(m.prompts.map((p: { id: string }) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(m.choices.map((c: { id: string }) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    const placeOf = (item: { choices: { id: string; doc: unknown }[] }, label: string) => item.choices.find((c) => docText(c.doc as never).trim() === label)!.id;
    const promptOf = (item: { prompts: { id: string; doc: unknown }[] }, label: string) => item.prompts.find((c) => docText(c.doc as never).trim() === label)!.id;
    // the cloze's blanks are the stem's own nodes (no key beside them)
    expect(JSON.stringify(v.items[2].stem)).toContain('"blank"');

    // a save of another type's shape is refused; then every answer BY PLACE
    expect(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 1, response: { text: '9.8' } }] })).toMatchObject({ status: 422 });
    expect(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 5, response: { order: ['c1', 'c2'] } }] })).toMatchObject({ status: 422 });
    // security review #14b: a response of another type's shape (or a string where a list goes) reached toStored's
    // `.map` and answered 500 — now 422 validation answers / response, checked by the item's type first
    for (const [item, response] of [
      [5, { choices: 'c1' }], [5, { order: 5 }], [5, { order: 'c1c2' }], [4, { order: 'abc' }], [4, { pairs: ['c1'] }], [7, { choices: 'abc' }],
      [7, { choice: 3 }], [1, { choices: [1, 2] }], [6, { doc: 'نص' }], [3, { blanks: 'x' }],
    ] as const) {
      const r = await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item, response }] });
      expect(r, `${item} ${JSON.stringify(response)}`).toMatchObject({ status: 422, code: 'validation', json: { issues: [{ path: 'answers', code: 'response' }] } });
      const n = await call('POST', `/attempts/${v.attemptId}/next`, { item, response });
      expect(n.status, `next ${item} ${JSON.stringify(response)}: ${n.text}`).toBeLessThan(500);
    }
    // security review #9: a hand-made autosave whose essay carries what the box never writes — a link, a heading, a
    // table, a list, a mark — is refused (the grader's view and the review would draw it)
    for (const bad of [
      para({ type: 'text', text: 'سجّل دخولك هنا', marks: [{ type: 'link', attrs: { href: 'https://evil.example/login' } }] }),
      { type: 'doc', schemaVersion: 1, content: [{ type: 'heading', attrs: { level: 2 }, content: [text('عنوان')] }] },
      { type: 'doc', schemaVersion: 1, content: [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [para(text('خلية')).content[0]] }] }] }] },
      { type: 'doc', schemaVersion: 1, content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [para(text('بند')).content[0]] }] }] },
      para({ type: 'text', text: 'عريض', marks: [{ type: 'bold' }] }),
    ]) {
      const r = await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 6, response: { doc: bad } }] });
      expect(r, JSON.stringify(bad).slice(0, 80)).toMatchObject({ status: 422, code: 'validation' });
    }
    const essayDoc = para(text('المقاومة تساوي الجهد مقسومًا على التيار '), { type: 'inlineMath', attrs: { latex: 'R = \\frac{V}{I}' } });
    const answers = [
      { item: 1, response: { number: '٩٫٨٥', unit: 'م/ث²' } },
      { item: 2, response: { text: 'القاهره' } },
      { item: 3, response: { blanks: { b1: '١٠٠', b2: 'ثلاثة' } } },
      { item: 4, response: { pairs: { [promptOf(m, 'عالم 1')]: placeOf(m, 'اكتشاف 2'), [promptOf(m, 'عالم 2')]: placeOf(m, 'اكتشاف 3'), [promptOf(m, 'عالم 3')]: placeOf(m, 'اكتشاف 1') } } },
      { item: 5, response: { order: ['مرحلة 2', 'مرحلة 1', 'مرحلة 4', 'مرحلة 3'].map((l) => placeOf(v.items[4], l)) } },
      { item: 6, response: { doc: essayDoc } },
      { item: 7, response: { choice: placeOf(v.items[6], 'اختيار 3') } },
    ];
    clean(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers }), 'learn');
    // a resume gives the answers back as sent (by place)
    const again = clean(await call('GET', `/attempts/${v.attemptId}`), 'learn').body;
    expect(again.items.map((i: { response: unknown }) => i.response)).toEqual(answers.map((x) => x.response));
    // stored by the stored ids
    const stored = (await world.db.execute(sql`select response from lrn_attempt_answers where attempt_id = ${v.attemptId} and item_no = 4`)).rows[0] as { response: unknown };
    expect(stored.response).toEqual({ pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } });

    const result = clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result').body;
    // 2 + 2 + 1 (one blank of two) + 2 + 2 + 0 (the essay waits) + 0 = 9 of 17
    expect(result).toMatchObject({ status: 'submitted', score: 9, maxScore: 17, pendingGrading: true });
    const exam = async () => (await world.db.execute(sql`select score::float as s from exam_results where exam_id = ${examId} and student_id = ${world.studentId}`)).rows;
    expect(await exam()).toEqual([]);

    const review = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result').body;
    expect(review.items.map((i: { correct: boolean | null }) => i.correct)).toEqual([true, true, false, true, true, null, false]);
    expect(review.items[3].prompts).toHaveLength(3);

    // the grader's queue, the per-item grade
    const queue = await h!.call('GET', `/api/learning/grading?quizId=${quizId}`, { token: A() });
    expect(queue.body).toEqual([expect.objectContaining({ attemptId: v.attemptId, quizId, pending: 1, student: expect.objectContaining({ id: world.studentId }) })]);
    const detail = (await h!.call('GET', `/api/learning/attempts/${v.attemptId}`, { token: A() })).body;
    expect(detail.items[5]).toMatchObject({ type: 'essay', response: { doc: essayDoc }, manualScore: null, gradedBy: null });
    // the staff's detail: stored ids, in the attempt's own order
    expect(detail.items[3]).toMatchObject({ response: { pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } }, answer: { pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } } });
    expect(detail.items[3].prompts.map((p: { id: string }) => p.id).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(await h!.call('POST', `/api/learning/attempts/${v.attemptId}/grade`, { token: A(), body: { items: [{ itemNo: 6, manualScore: 6 }] } })).toMatchObject({ status: 422, code: 'learn_grade_invalid' });
    // a short answer may be graded by hand too (its automatic score stays beside it)
    const graded = await h!.call('POST', `/api/learning/attempts/${v.attemptId}/grade`, { token: A(), body: { items: [{ itemNo: 6, manualScore: 4, feedback: 'شرح جيد، ينقصه مثال' }] } });
    expect(graded.body).toMatchObject({ status: 'graded', needsGrading: false, score: 13 });
    expect(graded.body.items[5]).toMatchObject({ manualScore: 4, feedback: 'شرح جيد، ينقصه مثال', gradedBy: 'teacher', gradedAt: expect.any(String) });
    expect((await h!.call('GET', `/api/learning/grading?quizId=${quizId}`, { token: A() })).body).toEqual([]);
    expect(await exam()).toEqual([{ s: Math.round((13 / 17) * 20 * 100) / 100 }]);
    const after = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result').body;
    expect(after.items[5]).toMatchObject({ manualScore: 4, feedback: 'شرح جيد، ينقصه مثال' });
    expect(after.score).toBe(13);
  });

  it('the full review after the close: the key BY PLACE (pairs, order), the accepted texts, the essay\'s guide — and only then', async (t) => {
    need(t);
    const q = await sixTypes();
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, review: 'full_after_close' }, items: [q.matching, q.ordering, q.short, q.essay].map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const v = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn').body;
    clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result');
    const before = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result').body;
    expect(before.items).toEqual([]);
    expect((await h!.call('POST', `/api/learning/quizzes/${quizId}/close`, { token: A() })).status).toBe(200);
    const full = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'review').body;
    const [m, o, s, e] = full.items;
    const label = (item: { choices: { id: string; doc: unknown }[] }, place: string) => docText(item.choices.find((c) => c.id === place)!.doc as never).trim();
    const prompt = (item: { prompts: { id: string; doc: unknown }[] }, place: string) => docText(item.prompts.find((c) => c.id === place)!.doc as never).trim();
    const pairs = Object.fromEntries(Object.entries(m.answer.pairs as Record<string, string>).map(([p, c]) => [prompt(m, p), label(m, c)]));
    expect(pairs).toEqual({ 'عالم 1': 'اكتشاف 2', 'عالم 2': 'اكتشاف 3', 'عالم 3': 'اكتشاف 1' });
    expect((o.answer.order as string[]).map((c) => label(o, c))).toEqual(['مرحلة 2', 'مرحلة 1', 'مرحلة 4', 'مرحلة 3']);
    expect(s.answer).toEqual({ texts: ['القاهرة', 'Cairo'], match: 'normalized' });
    expect(e.answer).toMatchObject({ manual: true, guide: { type: 'doc' } });
  });

  it('one per page without going back carries the P3 types through `next` too', async (t) => {
    need(t);
    const q = await sixTypes();
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, onePerPage: true, allowBack: false, review: 'score' }, items: [q.numeric, q.cloze].map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const v = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn').body;
    expect(v.items).toHaveLength(1);
    const n2 = clean(await call('POST', `/attempts/${v.attemptId}/next`, { item: 1, response: { number: '9,8', unit: 'm/s²' } }), 'learn').body;
    expect(n2.items[0]).toMatchObject({ itemNo: 2, type: 'cloze' });
    expect(await call('POST', `/attempts/${v.attemptId}/next`, { item: 2, response: { blanks: { b9: 'x' } } })).toMatchObject({ status: 422 });
    clean(await call('POST', `/attempts/${v.attemptId}/next`, { item: 2, response: { blanks: { b1: '100', b2: '0' } } }), 'learn');
    const r = clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result').body;
    expect(r).toMatchObject({ score: 4, maxScore: 4, pendingGrading: false });
  });
});

describe.skipIf(!world.up)('print: the P3 keys as text and the bubble sheet', () => {
  it('matching prints its prompts numbered and options lettered; the key page words every type; sheet=1 gives the bubbles', async (t) => {
    need(t);
    const q = await sixTypes();
    const mcq = id(await create({ type: 'mcq_single', stem: doc('اختر'), choices: opts('اختيار', 5), answer: { correct: ['c4'] } }));
    const tf = id(await create({ type: 'true_false', stem: doc('صح أم خطأ'), answer: { value: false } }));
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, shuffleChoices: false }, items: [q.numeric, q.short, q.cloze, q.matching, q.ordering, q.essay, mcq, tf].map((questionId) => ({ kind: 'question', questionId })) });
    const p = (await h!.call('GET', `/api/learning/quizzes/${quizId}/print?form=A&key=1&sheet=1`, { token: A() })).body;
    expect(p.items[3].prompts.map((x: { letter: string }) => x.letter)).toEqual(['1', '2', '3']);
    expect(p.items[3].choices.map((x: { letter: string }) => x.letter)).toEqual(['أ', 'ب', 'ج', 'د']);
    const key = p.answerKey.map((k: { letters: string[] }) => k.letters);
    expect(key[0]).toEqual(['9.8 ± 0.1 م/ث²']);
    expect(key[1]).toEqual(['القاهرة أو Cairo']);
    expect(key[2]).toEqual(['(1) 100 أو مئة', '(2) 0 أو صفر']);
    // matching's options are always shuffled: its key follows the printed letters
    const letterOf = (cid: string) => p.items[3].choices[[...Array(4).keys()].find((k) => docText(p.items[3].choices[k].doc).trim() === `اكتشاف ${cid.slice(1)}`)!].letter;
    expect(key[3]).toEqual([`1-${letterOf('c2')}`, `2-${letterOf('c3')}`, `3-${letterOf('c1')}`]);
    expect(key[4]).toHaveLength(4);
    expect(key[5]).toEqual(['يصححه المدرس']);
    expect(key[6]).toEqual(['د']);
    expect(key[7]).toEqual(['خطأ']);
    expect(p.sheet).toEqual({ rows: [0, 0, 0, 0, 0, 0, 5, 2].map((bubbles, i) => ({ no: i + 1, bubbles })), letters: ['أ', 'ب', 'ج', 'د', 'هـ'] });
    const plain = (await h!.call('GET', `/api/learning/quizzes/${quizId}/print?form=A`, { token: A() })).body;
    expect(plain.sheet).toBeUndefined();
    expect(plain.answerKey).toBeNull();
  });
});
