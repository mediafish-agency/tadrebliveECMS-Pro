/**
 * L-Q1 the learner's quiz over HTTP (the real guards: PortalAuthGuard, LearningGateGuard; since p9-int the REAL portal
 * resolver and L-A2's study scope — the world's guardian studies while guardians_can_study, authoring-harness.ts
 * guardianStudies). The gates:
 *   «key never served»  EVERY learner answer of a whole attempt goes through forbiddenPortalKeys() and
 *                       forbiddenLearnKeys(phase) — 'learn' before submit, 'result' after, 'review' only for the full
 *                       review once the quiz is closed; the items carry exactly {itemNo, type, stem, choices, response};
 *                       docMedia covers only what is shown (an explanation's image only in the full review);
 *   «deadline + grace»  saves are accepted until deadline + graceSec; past it the attempt is finalized with what was
 *                       saved (auto_submitted) and the save answers 409 learn_attempt_closed; the sweeper does the same;
 *   «one-per-page cursor» only the cursor's item is served; another item is refused; `next` advances; an earlier item
 *                       is never served again.
 * Plus: the access path (a published quiz lesson of a published course, the course rule, the release, the sequential
 * rule), the window, the attempts allowed, resume, the review modes, the study scope (404 portal_student_not_found).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { PHONE } from '../portal/fixtures.js';
import { asStaff, doc, guardianStudies, openLearnWorld, portalToken, setLearning, setPortal, startLearnApp, type CallResult, type LearnApp } from './authoring-harness.js';
import { courseWithQuiz, question, quiz } from './quiz-harness.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { docText, forbiddenLearnKeys, forbiddenPortalKeys, type LearnPhase } from '@ecms/shared';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { LearningStorageQuota } from '../../src/learning/media/storage-quota.js';
import { LearningAttemptsService } from '../../src/learning/quiz/attempts.service.js';
import { LearningQuizModule } from '../../src/learning/quiz/learning-quiz.module.js';
import { PortalModule } from '../../src/portal/portal.module.js';
import { webpVp8 } from '../helpers/images.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let dir = '';
let learner: string;
let bank = 0;
const qs: number[] = [];
let imgStem = 0;
let imgExplain = 0;
const need = (t: TestContext) => { if (!h) t.skip(); };


beforeAll(async () => {
  if (!world.up) return;
  dir = await mkdtemp(join(tmpdir(), 'lrn-ql-'));
  setLocalMediaRootsForTests({ public: dir, private: `${dir}-private` });
  // the REAL portal resolver and study scope (PortalModule's PortalAccessService, L-A2's guard hunk; p9-int)
  h = await startLearnApp(world, { imports: [LearningAuthoringModule, LearningQuizModule, PortalModule] });
  await setPortal(world, true);
  await setLearning(world, { listed: true, enabled: true });
  await guardianStudies(world);
  learner = await portalToken(world, world.identityId, 'fam-ql');
  const t = h.staff(world.users.teacher);
  bank = (await h.call('POST', '/api/learning/banks', { token: t, body: { title: { ar: 'بنك الفيزياء', en: '' } } })).body.id;
  const svc = new LearningMediaService(new LearningStorageQuota());
  const img = (w: number) => asStaff(world, { id: world.users.owner, isOwner: true }, () => svc.uploadImage({ v640: [{ buffer: webpVp8(w, 200), size: 0 }] }, JSON.stringify({ sha256: 'a'.repeat(64), width: w, height: 200, name: 'x' })));
  imgStem = (await img(301)).id;
  imgExplain = (await img(302)).id;
  // q0 carries an image in its stem and one in its explanation
  const q0 = await h.call('POST', '/api/learning/questions', {
    token: t, body: {
      bankId: bank, type: 'mcq_single', stem: doc('انظر إلى الشكل', { imageId: imgStem, latex: 'V = IR' }), points: 2, answer: { correct: ['c3'] },
      choices: [1, 2, 3, 4].map((i) => ({ id: `c${i}`, doc: doc(`اختيار ${i}`), pinned: i === 4 })), explanation: doc('الشرح', { imageId: imgExplain }),
    },
  });
  qs.push(q0.body.question.id);
  qs.push(await question(h, t, bank, { correct: ['c1'], explanation: 'لأن' }));
  qs.push(await question(h, t, bank, { type: 'mcq_multi', correct: ['c1', 'c4'], points: 3 }));
  qs.push(await question(h, t, bank, { type: 'true_false', value: false }));
  for (let i = 0; i < 4; i++) qs.push(await question(h, t, bank, { tags: ['pool'], correct: ['c2'] }));
});

afterAll(async () => {
  await h?.close();
  setLocalMediaRootsForTests({ public: null, private: null });
  if (dir) {
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}-private`, { recursive: true, force: true });
  }
  if (world.up) await world.end();
}, 120_000);

const teacher = () => h!.staff(world.users.teacher);
const sid = () => world.studentId;
const L = (p: string) => `/api/portal/student/${sid()}/learn${p}`;
/** Every learner answer: both walkers, the phase given; no-store. */
function clean(r: CallResult, phase: LearnPhase): CallResult {
  expect(r.headers.get('cache-control')).toBe('no-store');
  expect(forbiddenPortalKeys(r.json), r.text).toEqual([]);
  expect(forbiddenLearnKeys(r.json, phase), r.text).toEqual([]);
  return r;
}
const call = (m: string, p: string, body?: unknown) => h!.call(m, L(p), { token: learner, body });
/**
 * The place (`c1` = the first shown) at which an item of `view` shows the choice stored as `stored` — p9-int: the
 * learner names choices by place, never by stored id (the choices' text is «اختيار <n>» for the stored `c<n>`).
 */
type ViewItems = { items: { itemNo: number; choices: { id: string; doc: unknown }[] }[] };
const place = (view: ViewItems, itemNo: number, stored: string): string =>
  view.items.find((i) => i.itemNo === itemNo)!.choices.find((c) => docText(c.doc as never).trim() === `اختيار ${stored.slice(1)}`)!.id;

async function setup(settings: Record<string, unknown>, items?: unknown[]): Promise<{ quizId: number; lessonId: number; courseId: number; unitId: number }> {
  const quizId = await quiz(h!, teacher(), {
    settings: { shuffleItems: false, shuffleChoices: true, ...settings },
    items: items ?? [
      { kind: 'question', questionId: qs[0] }, { kind: 'question', questionId: qs[1] }, { kind: 'question', questionId: qs[2] }, { kind: 'question', questionId: qs[3] },
      { kind: 'pool', pool: { bankIds: [bank], tags: ['pool'], count: 2 } },
    ],
  });
  const c = await courseWithQuiz(h!, teacher(), world, quizId);
  return { quizId, ...c };
}

describe.skipIf(!world.up)('the learner\'s quiz: a whole attempt through the walkers (gate: the key is never served)', () => {
  it('intro → start → view → autosave → submit → review (answers_after_submit): every answer clean for its phase', async (t) => {
    need(t);
    const { quizId } = await setup({ review: 'answers_after_submit', attempts: 2, timeLimitSec: 600 });
    const intro = clean(await call('GET', `/quizzes/${quizId}`), 'result');
    expect(intro.body).toMatchObject({ quizId, attemptsAllowed: 2, attemptsUsed: 0, questions: 6, review: 'answers_after_submit', inProgress: null, previous: [], blocked: null, timeLimitSec: 600 });
    const start = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn');
    expect(start.status).toBe(200);
    const v = start.body;
    expect(v).toMatchObject({ quizId, status: 'in_progress', total: 6, cursor: 0, onePerPage: false, savedAt: null });
    expect(new Date(v.deadlineAt).getTime() - new Date(v.serverNow).getTime()).toBeGreaterThan(590_000);
    expect(v.items).toHaveLength(6);
    for (const it of v.items) expect(Object.keys(it).sort()).toEqual(['choices', 'itemNo', 'response', 'stem', 'type']);
    expect(docText(v.items[0].choices.at(-1).doc)).toBe('اختيار 4'); // pinned: the last place
    expect(v.items[0].choices.map((c: { id: string }) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']); // places, never the stored ids
    // docMedia: the stem's image, never the explanation's (not shown)
    expect(Object.keys(v.docMedia)).toEqual([String(imgStem)]);
    expect(JSON.stringify(v)).not.toContain(`"mediaId":${imgExplain}`);
    // resume (any device): the same attempt and layout
    const again = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn');
    expect(again.body.attemptId).toBe(v.attemptId);
    expect(again.body.items.map((i: { choices: { id: string }[] }) => i.choices.map((c) => c.id))).toEqual(v.items.map((i: { choices: { id: string }[] }) => i.choices.map((c) => c.id)));
    // answers: q0 right (c3), q1 wrong, q2 half, q3 right; a response for a choice the item does not have is refused
    expect((await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 1, response: { choice: 'c9' } }] })).status).toBe(422);
    expect((await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 4, response: { choice: 'c1' } }] })).status).toBe(422);
    const saved = clean(await call('PUT', `/attempts/${v.attemptId}/answers`, {
      answers: [{ item: 1, response: { choice: place(v, 1, 'c3') } }, { item: 2, response: { choice: place(v, 2, 'c4') } }, { item: 3, response: { choices: [place(v, 3, 'c1')] } }, { item: 4, response: { value: false } }],
      events: { hidden: 2, blur: 1 },
    }), 'learn');
    expect(saved.body.savedAt).toEqual(expect.any(String));
    const view = clean(await call('GET', `/attempts/${v.attemptId}`), 'learn');
    expect(view.body.items.map((i: { response: unknown }) => i.response)).toEqual([{ choice: place(v, 1, 'c3') }, { choice: place(v, 2, 'c4') }, { choices: [place(v, 3, 'c1')] }, { value: false }, null, null]);
    // stored by the stored ids (scored against the key)
    expect((await world.db.execute(sql`select response from lrn_attempt_answers where attempt_id = ${v.attemptId} and item_no = 1`)).rows).toEqual([{ response: { choice: 'c3' } }]);
    expect(view.body.savedAt).toEqual(expect.any(String));
    const res = clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result');
    // q0 right (2) + q1 wrong + q2 one of two (all-or-nothing: 0) + q3 right (1)
    expect(res.body).toMatchObject({ attemptId: v.attemptId, status: 'submitted', review: 'answers_after_submit', score: 3, maxScore: 9, pendingGrading: false });
    // idempotent
    expect((await call('POST', `/attempts/${v.attemptId}/submit`)).body).toMatchObject({ status: 'submitted', score: 3 });
    // saving after the submit
    expect(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [] })).toMatchObject({ status: 409, code: 'learn_attempt_closed' });
    // a finalized attempt's view serves no item
    expect(clean(await call('GET', `/attempts/${v.attemptId}`), 'learn').body).toMatchObject({ status: 'submitted', items: [] });
    const review = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result');
    expect(review.body).toMatchObject({ review: 'answers_after_submit', score: 3, maxScore: 9 });
    expect(review.body.items.map((i: { correct: boolean | null }) => i.correct)).toEqual([true, false, false, true, null, null]);
    expect(Object.keys(review.body.docMedia)).toEqual([String(imgStem)]);
    const intro2 = clean(await call('GET', `/quizzes/${quizId}`), 'result');
    expect(intro2.body).toMatchObject({ attemptsUsed: 1, inProgress: null, blocked: null, previous: [{ attemptId: v.attemptId, attemptNo: 1, status: 'submitted', score: 3, maxScore: 9, reviewable: true }] });
    // the anti-cheat counters are recorded (flags only; staff see them)
    // (Q2 adds the server's own signals and fingerprints beside them: anti-cheat.ts; the harness spreads requests over addresses)
    expect((await world.db.execute(sql`select flags from lrn_attempts where id = ${v.attemptId}`)).rows[0]).toMatchObject({ flags: { hidden: 2, blur: 1 } });
    // the access log: one row per start and per submit, never per save
    const log = await world.db.execute(sql`select count(*)::int as n from portal_access_log where identity_id = ${world.identityId} and route_key = 'learn'`);
    expect((log.rows[0] as { n: number }).n).toBe(2);
  });

  it('full_after_close: the score only until the quiz closes; then the key and the explanations (phase review), their images too', async (t) => {
    need(t);
    const { quizId } = await setup({ review: 'full_after_close', showExplanations: true });
    const v = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 1, response: { choice: place(v, 1, 'c3') } }] });
    clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result');
    const before = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result');
    expect(before.body).toMatchObject({ review: 'full_after_close', score: 2, items: [], docMedia: {} });
    expect((await h!.call('POST', `/api/learning/quizzes/${quizId}/close`, { token: teacher() })).body.status).toBe('closed');
    const after = clean(await call('GET', `/attempts/${v.attemptId}/review`), 'review');
    expect(after.body.items[0]).toMatchObject({ answer: { correct: [place(v, 1, 'c3')] }, response: { choice: place(v, 1, 'c3') }, correct: true, explanation: { type: 'doc' } });
    expect(forbiddenLearnKeys(after.json, 'result').length).toBeGreaterThan(0); // it IS the key: only after the close
    expect(Object.keys(after.body.docMedia).sort()).toEqual([String(imgStem), String(imgExplain)].sort());
    // closed: no new attempt
    expect(await call('POST', `/quizzes/${quizId}/attempts`)).toMatchObject({ status: 409, code: 'learn_quiz_closed' });
    expect(clean(await call('GET', `/quizzes/${quizId}`), 'result').body.blocked).toBe('closed');
  });

  it('review none: «تم التسليم» and nothing else; score: the score only', async (t) => {
    need(t);
    for (const mode of ['none', 'score'] as const) {
      const { quizId } = await setup({ review: mode });
      const v = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
      const res = clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result');
      if (mode === 'none') {
        expect(res.body).not.toHaveProperty('score');
        expect(clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result').body).toEqual({ attemptId: v.attemptId, review: 'none', items: [], docMedia: {} });
        expect(clean(await call('GET', `/quizzes/${quizId}`), 'result').body.previous[0]).not.toHaveProperty('score');
      } else {
        expect(res.body).toMatchObject({ score: 0, maxScore: 9 });
        expect(clean(await call('GET', `/attempts/${v.attemptId}/review`), 'result').body).toMatchObject({ review: 'score', score: 0, items: [] });
      }
    }
  });
});

describe.skipIf(!world.up)('deadline + grace (gate)', () => {
  it('saves until deadline + graceSec; past it: finalized with what was saved (auto_submitted), 409 learn_attempt_closed', async (t) => {
    need(t);
    const { quizId } = await setup({ timeLimitSec: 60, graceSec: 30, review: 'score', attempts: 3 });
    const v = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    await world.db.execute(sql`update lrn_attempts set deadline_at = now() - interval '10 seconds' where id = ${v.attemptId}`);
    expect((await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 1, response: { choice: place(v, 1, 'c3') } }] })).status).toBe(200);
    await world.db.execute(sql`update lrn_attempts set deadline_at = now() - interval '40 seconds' where id = ${v.attemptId}`);
    expect(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 2, response: { choice: 'c1' } }] })).toMatchObject({ status: 409, code: 'learn_attempt_closed' });
    const [row] = (await world.db.execute(sql`select status, score::float as score from lrn_attempts where id = ${v.attemptId}`)).rows as { status: string; score: number }[];
    expect(row).toEqual({ status: 'auto_submitted', score: 2 });
    expect(clean(await call('GET', `/attempts/${v.attemptId}`), 'learn').body.status).toBe('auto_submitted');
    // the sweeper: another attempt left open past its window
    const w = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    expect(w.attemptId).not.toBe(v.attemptId);
    await world.db.execute(sql`update lrn_attempts set deadline_at = now() - interval '31 seconds' where id = ${w.attemptId}`);
    const svc = h!.app.get(LearningAttemptsService);
    expect(await svc.finalizeExpired(world.db)).toBe(1);
    expect((await world.db.execute(sql`select status from lrn_attempts where id = ${w.attemptId}`)).rows).toEqual([{ status: 'auto_submitted' }]);
    expect(await svc.finalizeExpired(world.db)).toBe(0);
    // the deadline is the window's end when it comes first
    const until = new Date(Date.now() + 20_000).toISOString();
    const q2 = await setup({ timeLimitSec: 3600, availableUntil: until });
    const x = (await call('POST', `/quizzes/${q2.quizId}/attempts`)).body;
    expect(new Date(x.deadlineAt).toISOString()).toBe(until);
  });
});

describe.skipIf(!world.up)('one per page without going back (gate: the cursor)', () => {
  it('serves only the cursor\'s item; refuses another; `next` saves and advances; earlier items never come back', async (t) => {
    need(t);
    const { quizId } = await setup({ onePerPage: true, allowBack: false, review: 'answers_after_submit' });
    const v = clean(await call('POST', `/quizzes/${quizId}/attempts`), 'learn').body;
    expect(v).toMatchObject({ onePerPage: true, allowBack: false, cursor: 1, total: 6 });
    expect(v.items.map((i: { itemNo: number }) => i.itemNo)).toEqual([1]);
    expect(await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 2, response: { choice: 'c1' } }] }))
      .toMatchObject({ status: 422, body: { issues: [{ code: 'item_not_current' }] } });
    expect((await call('PUT', `/attempts/${v.attemptId}/answers`, { answers: [{ item: 1, response: { choice: 'c1' } }] })).status).toBe(200);
    expect(await call('POST', `/attempts/${v.attemptId}/next`, { item: 2, response: null })).toMatchObject({ status: 422 });
    let cur = clean(await call('POST', `/attempts/${v.attemptId}/next`, { item: 1, response: { choice: place(v, 1, 'c3') } }), 'learn').body;
    expect(cur).toMatchObject({ cursor: 2, items: [{ itemNo: 2 }] });
    const reread = clean(await call('GET', `/attempts/${v.attemptId}`), 'learn').body;
    expect(reread.items.map((i: { itemNo: number }) => i.itemNo)).toEqual([2]);
    expect(JSON.stringify(reread)).not.toContain('"itemNo":1');
    for (let n = 2; n <= 6; n++) cur = clean(await call('POST', `/attempts/${v.attemptId}/next`, { item: n, response: null }), 'learn').body;
    expect(cur).toMatchObject({ cursor: 7, items: [] });
    expect(await call('POST', `/attempts/${v.attemptId}/next`, { item: 7, response: null })).toMatchObject({ status: 422 });
    const res = clean(await call('POST', `/attempts/${v.attemptId}/submit`), 'result').body;
    expect(res.score).toBe(2); // item 1 saved by `next` as c3 (right)
    // a quiz with going back: `next` is not its route
    const free = await setup({});
    const f = (await call('POST', `/quizzes/${free.quizId}/attempts`)).body;
    expect(await call('POST', `/attempts/${f.attemptId}/next`, { item: 1, response: null })).toMatchObject({ status: 422, body: { issues: [{ code: 'not_one_per_page' }] } });
  });
});

describe.skipIf(!world.up)('the learner\'s access, the window, the attempts', () => {
  it('outside the study scope: 404 portal_student_not_found (no oracle); another student\'s attempt: 404', async (t) => {
    need(t);
    const { quizId } = await setup({ attempts: 5 });
    const v = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    // the real study scope: guardians no longer study → the guardian still FOLLOWS the student, studies nobody
    await guardianStudies(world, false);
    try {
      expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 404, code: 'portal_student_not_found' });
      expect(await call('GET', `/attempts/${v.attemptId}`)).toMatchObject({ status: 404, code: 'portal_student_not_found' });
    } finally {
      await guardianStudies(world);
    }
    // a second child of the same guardian studies too; another student's attempt through its path: 404
    const other = ((await world.db.execute(sql`insert into students (code, name_ar, guardian_phone) values ('ST09001', 'طالب آخر', ${PHONE}) returning id`)).rows[0] as { id: number }).id;
    try {
      expect(await h!.call('GET', `/api/portal/student/${other}/learn/attempts/${v.attemptId}`, { token: learner })).toMatchObject({ status: 404, code: 'learn_not_found' });
    } finally {
      await world.db.execute(sql`update students set guardian_phone = null where id = ${other}`);
    }
    // a staff token never opens a learner route
    expect((await h!.call('GET', L(`/quizzes/${quizId}`), { token: teacher() })).status).toBe(401);
  });

  it('the path: no published quiz lesson → 404; the course rule (a suspended student) → 403; a release date → 423 {opensAt}; sequential → 423 {after}', async (t) => {
    need(t);
    const { quizId, lessonId, unitId, courseId } = await setup({});
    await world.db.execute(sql`update lrn_lessons set status = 'draft' where id = ${lessonId}`);
    expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 404, code: 'learn_not_found' });
    await world.db.execute(sql`update lrn_lessons set status = 'published' where id = ${lessonId}`);
    // the course rule: no rule opens the course to the student → 403 (the student is in the study scope)
    const rules = (await world.db.execute(sql`delete from lrn_access_rules where course_id = ${courseId} returning kind`)).rows;
    expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 403, code: 'learn_no_access' });
    for (const r of rules as { kind: string }[]) await world.db.execute(sql`insert into lrn_access_rules (course_id, kind) values (${courseId}, ${r.kind})`);
    // a suspended student is outside both scopes (the portal's and learning's statuses: active): the guard answers first
    await world.db.execute(sql`update students set status = 'suspended' where id = ${sid()}`);
    expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 401, code: 'portal_no_access' });
    await world.db.execute(sql`update students set status = 'active' where id = ${sid()}`);
    await world.db.execute(sql`update lrn_units set release = '{"type":"date","at":"2099-01-01"}' where id = ${unitId}`);
    expect(await call('POST', `/quizzes/${quizId}/attempts`)).toMatchObject({ status: 423, code: 'learn_lesson_locked', body: { details: { opensAt: '2099-01-01' } } });
    await world.db.execute(sql`update lrn_units set release = '{"type":"now"}' where id = ${unitId}`);
    // sequential after a text lesson
    const q2 = await quiz(h!, teacher(), { items: [{ kind: 'question', questionId: qs[1] }] });
    const c2 = await courseWithQuiz(h!, teacher(), world, q2, { sequentialAfterText: true });
    expect(await call('GET', `/quizzes/${q2}`)).toMatchObject({ status: 423, body: { details: { after: c2.textLessonId } } });
    await world.db.execute(sql`insert into lrn_progress (student_id, lesson_id, course_id, status, completed_at) values (${sid()}, ${c2.textLessonId}, ${c2.courseId}, 'completed', now())`);
    expect((await call('GET', `/quizzes/${q2}`)).status).toBe(200);
  });

  it('the window and the attempts: not open (409 {opensAt}); used up (409); resume; a voided attempt and a reopen give one more each', async (t) => {
    need(t);
    const from = new Date(Date.now() + 3_600_000).toISOString();
    const early = await setup({ availableFrom: from });
    expect(await call('POST', `/quizzes/${early.quizId}/attempts`)).toMatchObject({ status: 409, code: 'learn_quiz_not_open', body: { details: { opensAt: from } } });
    expect(clean(await call('GET', `/quizzes/${early.quizId}`), 'result').body.blocked).toBe('not_open');
    const { quizId } = await setup({ attempts: 1 });
    const a1 = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    expect(clean(await call('GET', `/quizzes/${quizId}`), 'result').body).toMatchObject({ inProgress: a1.attemptId, blocked: null });
    await call('POST', `/attempts/${a1.attemptId}/submit`);
    expect(await call('POST', `/quizzes/${quizId}/attempts`)).toMatchObject({ status: 409, code: 'learn_attempts_used' });
    expect(clean(await call('GET', `/quizzes/${quizId}`), 'result').body.blocked).toBe('attempts_used');
    // staff: void (a reason) → it no longer counts
    expect((await h!.call('POST', `/api/learning/attempts/${a1.attemptId}/void`, { token: teacher(), body: { reason: 'انقطع الاتصال' } })).body.status).toBe('void');
    const a2 = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    expect(a2.attemptId).not.toBe(a1.attemptId);
    await call('POST', `/attempts/${a2.attemptId}/submit`);
    expect(await call('POST', `/quizzes/${quizId}/attempts`)).toMatchObject({ status: 409, code: 'learn_attempts_used' });
    // reopen: one extra attempt
    await h!.call('POST', `/api/learning/attempts/${a2.attemptId}/reopen`, { token: teacher() });
    expect(clean(await call('GET', `/quizzes/${quizId}`), 'result').body).toMatchObject({ attemptsAllowed: 2, attemptsUsed: 1, blocked: null });
    expect((await call('POST', `/quizzes/${quizId}/attempts`)).status).toBe(200);
    // the void attempt shows in the intro without a score and is not reviewable
    const prev = clean(await call('GET', `/quizzes/${quizId}`), 'result').body.previous;
    expect(prev.find((p: { attemptId: number }) => p.attemptId === a1.attemptId)).toEqual({ attemptId: a1.attemptId, attemptNo: 1, status: 'void', submittedAt: expect.any(String), reviewable: false });
  });

  it('learning closed for the center: 404 learn_disabled; the learning notice not accepted: 403 learn_notice_required', async (t) => {
    need(t);
    const { quizId } = await setup({});
    await world.db.execute(sql`update lrn_settings set enabled = false`);
    try {
      expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 404, code: 'learn_disabled' });
    } finally {
      await world.db.execute(sql`update lrn_settings set enabled = true`);
    }
    await world.db.execute(sql`update portal_identities set learning_notice_version = null where id = ${world.identityId}`);
    try {
      expect(await call('GET', `/quizzes/${quizId}`)).toMatchObject({ status: 403, code: 'learn_notice_required' });
    } finally {
      learner = await portalToken(world, world.identityId, 'fam-ql');
    }
  });
});

describe.skipIf(!world.up)('the security review\'s cases (p9-int)', () => {
  it('full_after_close: the key waits while any attempt of the quiz can still be written — a close leaves running attempts their time', async (t) => {
    need(t);
    const { quizId } = await setup({ review: 'full_after_close', timeLimitSec: 3600, attempts: 2 });
    const first = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    await call('POST', `/attempts/${first.attemptId}/submit`);
    const second = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    expect(second.attemptId).not.toBe(first.attemptId);
    expect((await h!.call('POST', `/api/learning/quizzes/${quizId}/close`, { token: teacher() })).body.status).toBe('closed');
    // the second attempt still has its hour: the first one's review shows the score only, never the key
    const early = clean(await call('GET', `/attempts/${first.attemptId}/review`), 'result');
    expect(early.body).toMatchObject({ review: 'full_after_close', items: [] });
    expect((await call('PUT', `/attempts/${second.attemptId}/answers`, { answers: [{ item: 1, response: { choice: 'c1' } }] })).status).toBe(200);
    // once nothing can be written any more, the key
    await call('POST', `/attempts/${second.attemptId}/submit`);
    const after = clean(await call('GET', `/attempts/${first.attemptId}/review`), 'review');
    expect(after.body.items[0]).toHaveProperty('answer');
  });

  it('full_after_close follows the quiz\'s LIVE window: an attempt of an old publication whose window passed gets no key while the extended one runs', async (t) => {
    need(t);
    const until = new Date(Date.now() + 3_000).toISOString();
    const { quizId } = await setup({ review: 'full_after_close', attempts: 2, availableUntil: until, graceSec: 0 });
    const a = (await call('POST', `/quizzes/${quizId}/attempts`)).body;
    await call('POST', `/attempts/${a.attemptId}/submit`);
    // the teacher extends the window (publication 2); then publication 1's window passes
    const dto = (await h!.call('GET', `/api/learning/quizzes/${quizId}`, { token: teacher() })).body;
    expect((await h!.call('PATCH', `/api/learning/quizzes/${quizId}`, { token: teacher(), body: { rowVersion: dto.rowVersion, settings: { availableUntil: new Date(Date.now() + 86_400_000).toISOString() } } })).status).toBe(200);
    expect((await h!.call('POST', `/api/learning/quizzes/${quizId}/publish`, { token: teacher() })).status).toBe(200);
    await new Promise((r) => setTimeout(r, Math.max(0, new Date(until).getTime() - Date.now()) + 300));
    const r = clean(await call('GET', `/attempts/${a.attemptId}/review`), 'result');
    expect(r.body).toMatchObject({ items: [] });
  });

  it('a classmate\'s requests on another student\'s attempt id (404) never throttle that student\'s autosave', async (t) => {
    need(t);
    const { quizId } = await setup({ review: 'score', attempts: 3 });
    // a second child of the same guardian: it studies too (its own path)
    const victim = ((await world.db.execute(sql`insert into students (code, name_ar, guardian_phone) values ('ST09002', 'طالبة أخرى', ${PHONE}) returning id`)).rows[0] as { id: number }).id;
    const V = (p: string) => `/api/portal/student/${victim}/learn${p}`;
    try {
      const va = (await h!.call('POST', V(`/quizzes/${quizId}/attempts`), { token: learner })).body;
      expect(va.attemptId).toEqual(expect.any(Number));
      for (let i = 0; i < 61; i++) {
        expect((await call('PUT', `/attempts/${va.attemptId}/answers`, { answers: [] })).status).toBe(404);
      }
      expect((await h!.call('PUT', V(`/attempts/${va.attemptId}/answers`), { token: learner, body: { answers: [{ item: 1, response: { choice: 'c1' } }] } })).status).toBe(200);
    } finally {
      await world.db.execute(sql`update students set guardian_phone = null where id = ${victim}`);
    }
  });
});
