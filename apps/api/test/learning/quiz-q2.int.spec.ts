/**
 * Q2 over HTTP: the item analysis route (the same numbers as analysis.ts on the fixture, cached until the attempts
 * change), the anti-cheat flags end to end (the client's counters under their flag names, another sign-in's write, fast
 * answers, the same pattern between two students — and a flag never changes a score or a status; recordEvents off records
 * none), the Excel exports (read back with exceljs; the bank's export goes back through the Excel import), and the Word
 * import's bulk check / commit.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { PHONE } from '../portal/fixtures.js';
import { doc, guardianStudies, openLearnWorld, portalToken, setLearning, setPortal, startLearnApp, type LearnApp } from './authoring-harness.js';
import { courseWithQuiz, question, quiz } from './quiz-harness.js';
import ExcelJS from 'exceljs';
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
  for (let i = 2; i <= 4; i++) {
    students.push(((await world.db.execute(sql`insert into students (code, name_ar, guardian_phone) values (${`ST0000${i}`}, ${`طالب ${i}`}, ${PHONE}) returning id`)).rows[0] as { id: number }).id);
  }
  learner = await portalToken(world, world.identityId, 'fam-q2');
});
afterAll(async () => {
  await h?.close();
  if (world.up) await world.end();
}, 120_000);

const A = () => h!.staff(world.users.teacher);
const L = (sid: number, p: string) => `/api/portal/student/${sid}/learn${p}`;
const place = (item: { choices: { id: string; doc: unknown }[] }, stored: string) => item.choices.find((c) => docText(c.doc as never).trim() === `اختيار ${stored.slice(1)}`)!.id;
const bankOf = async () => (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك التحليل', en: 'Analysis bank' } } })).body.id as number;

/** One student's attempt: answers by stored id (mcq) or value (true / false), then submit. */
async function take(sid: number, quizId: number, picks: (string | boolean)[], o: { events?: Record<string, number>; token?: string } = {}): Promise<number> {
  const token = o.token ?? learner;
  const v = (await h!.call('POST', L(sid, `/quizzes/${quizId}/attempts`), { token })).body;
  const answers = picks.map((p, i) => ({ item: i + 1, response: typeof p === 'boolean' ? { value: p } : { choice: place(v.items[i], p) } }));
  const saved = await h!.call('PUT', L(sid, `/attempts/${v.attemptId}/answers`), { token, body: { answers, ...(o.events ? { events: o.events } : {}) } });
  expect(saved.status, saved.text).toBe(200);
  await h!.call('POST', L(sid, `/attempts/${v.attemptId}/submit`), { token });
  return v.attemptId;
}

describe.skipIf(!world.up)('item analysis over HTTP (the hand-worked fixture of quiz-analysis.spec)', () => {
  it('four students → the fixture\'s numbers; cached until an attempt changes (a void recomputes)', async (t) => {
    need(t);
    const bank = await bankOf();
    const q11 = await question(h!, A(), bank, { correct: ['c2'] });
    const q12 = await question(h!, A(), bank, { type: 'true_false', value: true });
    const q13 = await question(h!, A(), bank, { type: 'true_false', value: true });
    const q14 = await question(h!, A(), bank, { correct: ['c1'], choices: 3 });
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, review: 'score', antiCheat: { recordEvents: false, fastAnswerSec: 3 } }, items: [q11, q12, q13, q14].map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const ids: number[] = [];
    ids.push(await take(students[0]!, quizId, ['c2', true, true, 'c3']));
    ids.push(await take(students[1]!, quizId, ['c2', true, false, 'c1']));
    ids.push(await take(students[2]!, quizId, ['c2', false, false, 'c1']));
    ids.push(await take(students[3]!, quizId, ['c1', false, false, 'c2']));
    const r = await h!.call('GET', `/api/learning/quizzes/${quizId}/analysis`, { token: A() });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ quizId, attempts: 4, approximate: true, mean: 2, sd: 1.2247, kr20: 0.5556 });
    expect(r.body.items.map((i: { p: number; d: number; rpb: number; flags: string[] }) => [i.p, i.d, i.rpb, i.flags])).toEqual([
      [0.75, 1, 0.8704, ['distractor_unused']], [0.5, 1, 0.5774, []], [0.25, 1, 0.1325, []], [0.5, 0, 0, ['low_discrimination', 'negative_rpb', 'distractor_upper']],
    ]);
    expect(r.body.items[0].distractors.map((d: { letter: string; all: number }) => [d.letter, d.all])).toEqual([['أ', 1], ['ب', 3], ['ج', 0], ['د', 0]]);
    expect((await world.db.execute(sql`select count(*)::int as n from lrn_item_stats where quiz_id = ${quizId}`)).rows).toEqual([{ n: 4 }]);
    const cached = await h!.call('GET', `/api/learning/quizzes/${quizId}/analysis`, { token: A() });
    expect(cached.body).toEqual(r.body);
    await h!.call('POST', `/api/learning/attempts/${ids[3]}/void`, { token: A(), body: { reason: 'تجربة التحليل' } });
    const fresh = await h!.call('GET', `/api/learning/quizzes/${quizId}/analysis`, { token: A() });
    expect(fresh.body.attempts).toBe(3);
    expect(fresh.body.computedAt).not.toBe(r.body.computedAt);
    // staff only, a grader's own quizzes
    expect((await h!.call('GET', `/api/learning/quizzes/${quizId}/analysis`, { token: h!.staff(world.teacherB_user) })).status).toBe(404);
    expect((await h!.call('GET', `/api/learning/quizzes/${quizId}/analysis`, { token: h!.staff(world.users.secretary) })).status).toBe(403);
  });
});

describe.skipIf(!world.up)('anti-cheat: flags only (signals for a teacher, never a fail)', () => {
  it('the client\'s counters, another sign-in, fast answers and the same pattern — scores and statuses untouched', async (t) => {
    need(t);
    const bank = await bankOf();
    const qs: number[] = [];
    for (let i = 0; i < 6; i++) qs.push(await question(h!, A(), bank, { correct: ['c1'] }));
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, attempts: 1, review: 'score', antiCheat: { recordEvents: true, fastAnswerSec: 30 } }, items: qs.map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const wrong = ['c2', 'c3', 'c2', 'c1', 'c1', 'c4'];
    const first = await take(students[0]!, quizId, wrong, { events: { hidden: 2, hiddenMs: 1500, copy: 1, contextMenu: 3, otherTab: 1 } });
    // another sign-in (a second session family) writes to the next student's attempt
    const other = await portalToken(world, world.identityId, 'fam-q2-other');
    const v = (await h!.call('POST', L(students[1]!, `/quizzes/${quizId}/attempts`), { token: learner })).body;
    await h!.call('PUT', L(students[1]!, `/attempts/${v.attemptId}/answers`), { token: other, body: { answers: wrong.map((c, i) => ({ item: i + 1, response: { choice: place(v.items[i], c) } })) } });
    await h!.call('POST', L(students[1]!, `/attempts/${v.attemptId}/submit`), { token: learner });
    const rows = (await h!.call('GET', `/api/learning/quizzes/${quizId}/attempts`, { token: A() })).body as { id: number; flags: Record<string, number>; score: number; status: string }[];
    const one = rows.find((r) => r.id === first)!;
    const two = rows.find((r) => r.id === v.attemptId)!;
    expect(one.flags).toMatchObject({ hidden: 2, hidden_ms: 1500, copy: 1, context_menu: 3, other_tab: 1, fast_answers: 1 });
    expect(Object.keys(one.flags).some((k) => k.startsWith('_'))).toBe(false);
    expect(two.flags).toMatchObject({ device_change: 1, fast_answers: 1, same_pattern: first });
    // signals, never a verdict: the scores are the answers' (2 of 6 right), the attempts submitted
    expect([one, two].map((r) => [r.score, r.status])).toEqual([[2, 'submitted'], [2, 'submitted']]);
    expect((await h!.call('GET', `/api/learning/quizzes/${quizId}/attempts?flagged=1`, { token: A() })).body).toHaveLength(2);
  });

  it('recordEvents off: nothing is recorded (no counters, no server signals)', async (t) => {
    need(t);
    const bank = await bankOf();
    const qs: number[] = [];
    for (let i = 0; i < 3; i++) qs.push(await question(h!, A(), bank, { correct: ['c1'] }));
    const quizId = await quiz(h!, A(), { settings: { shuffleItems: false, review: 'score', antiCheat: { recordEvents: false, fastAnswerSec: 60 } }, items: qs.map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    const id = await take(students[2]!, quizId, ['c1', 'c1', 'c2'], { events: { hidden: 5, paste: 2 } });
    expect((await world.db.execute(sql`select flags from lrn_attempts where id = ${id}`)).rows).toEqual([{ flags: {} }]);
  });
});

describe.skipIf(!world.up)('the Excel exports', () => {
  it('the attempts: a row per attempt with the flags in words; a row per answer', async (t) => {
    need(t);
    const bank = await bankOf();
    const q1 = await question(h!, A(), bank, { correct: ['c2'], points: 2 });
    const quizId = await quiz(h!, A(), { settings: { review: 'score' }, items: [{ kind: 'question', questionId: q1 }] });
    await courseWithQuiz(h!, A(), world, quizId);
    await take(students[3]!, quizId, ['c2'], { events: { blur: 2 } });
    const r = await fetch(`${h!.base}/api/learning/quizzes/${quizId}/attempts/export`, { headers: { authorization: `Bearer ${await A()}`, 'x-test-host': 'a' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('spreadsheetml');
    expect(decodeURIComponent(r.headers.get('content-disposition') ?? '')).toContain('المحاولات.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await r.arrayBuffer()) as never);
    const ws = wb.getWorksheet('المحاولات')!;
    expect(ws.getRow(1).getCell(1).value).toBe('الطالب');
    expect(ws.rowCount).toBe(2);
    const row = ws.getRow(2).values as unknown[];
    expect(row).toEqual(expect.arrayContaining(['طالب 4', 'ST00004', 'تم التسليم', 2, 2, 100, 'لا']));
    expect(String(row[12])).toContain('انتقل إلى نافذة أخرى 2 مرة');
    expect(wb.getWorksheet('الإجابات')!.getRow(2).values).toEqual(expect.arrayContaining(['طالب 4', 1, 'اختيار من متعدد (إجابة واحدة)', 2, 'نعم']));
  });

  it('security review #14e: the answers sheet in the same number of queries for 1 or 4 attempts, row for row each attempt\'s detail', async (t) => {
    need(t);
    const bank = await bankOf();
    const q1 = await question(h!, A(), bank, { correct: ['c2'], points: 2 });
    const q2 = await question(h!, A(), bank, { type: 'true_false', value: true, stem: 'الماء يغلي عند 100 درجة' });
    const quizId = await quiz(h!, A(), { settings: { review: 'score', shuffleItems: false }, items: [q1, q2].map((questionId) => ({ kind: 'question', questionId })) });
    await courseWithQuiz(h!, A(), world, quizId);
    // the queries of one export (the reads outside a transaction: every statement the export makes through the
    // center's pool — detail() per attempt was one of them)
    const pool = world.pool as unknown as { query: (...a: unknown[]) => unknown };
    const exportQueries = async (): Promise<{ n: number; rows: unknown[][] }> => {
      let n = 0;
      const query = pool.query;
      pool.query = function (this: unknown, ...a: unknown[]) { n++; return query.apply(this, a); };
      try {
        const r = await fetch(`${h!.base}/api/learning/quizzes/${quizId}/attempts/export`, { headers: { authorization: `Bearer ${await A()}`, 'x-test-host': 'a' } });
        expect(r.status).toBe(200);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(Buffer.from(await r.arrayBuffer()) as never);
        const ws = wb.getWorksheet('الإجابات')!;
        const rows: unknown[][] = [];
        for (let i = 2; i <= ws.rowCount; i++) rows.push((ws.getRow(i).values as unknown[]).slice(1));
        return { n, rows };
      } finally {
        pool.query = query;
      }
    };
    const attempts = [await take(students[0]!, quizId, ['c2', true])];
    const one = await exportQueries();
    expect(one.rows).toHaveLength(2);
    for (const [i, sid] of [1, 2, 3].map((k) => [k, students[k]!] as const)) attempts.push(await take(sid, quizId, [i % 2 ? 'c1' : 'c2', i === 2]));
    const four = await exportQueries();
    expect(four.rows).toHaveLength(8);
    expect(one.n).toBeGreaterThan(3);
    expect(four.n, `queries: ${one.n} for 1 attempt, ${four.n} for 4`).toBe(one.n);
    // row for row what each attempt's detail says (the export's order: the list's — by name, then attempt number)
    const expected: unknown[][] = [];
    const list = (await h!.call('GET', `/api/learning/quizzes/${quizId}/attempts`, { token: A() })).body as { id: number; student: { name: string; code: string }; attemptNo: number }[];
    for (const r of list) {
      const d = (await h!.call('GET', `/api/learning/attempts/${r.id}`, { token: A() })).body as { items: { itemNo: number; type: string; score: number; points: number; correct: boolean | null; manualScore: number | null }[] };
      for (const it of d.items) {
        expected.push([r.student.name, r.student.code, r.attemptNo, it.itemNo, it.type === 'true_false' ? 'صواب أو خطأ' : 'اختيار من متعدد (إجابة واحدة)', it.manualScore ?? it.score, it.points, it.correct === null ? '—' : it.correct ? 'نعم' : 'لا']);
      }
    }
    expect(four.rows.map((r) => r.slice(0, 8))).toEqual(expected);
    expect(attempts).toHaveLength(4);
  });

  it('the bank in the import template: the Excel import reads it back; the other types are listed apart', async (t) => {
    need(t);
    const bank = await bankOf();
    const created = await h!.call('POST', '/api/learning/questions', { token: A(), body: {
      bankId: bank, type: 'mcq_multi', stem: doc('أي مما يلي يكلف $5؟', { latex: 'x^2' }), choices: [1, 2, 3].map((i) => ({ id: `c${i}`, doc: doc(`اختيار ${i}`), pinned: false })),
      answer: { correct: ['c1', 'c3'] }, points: 2, difficulty: 3, tags: ['أسعار'], unitLabel: 'الأولى', explanation: doc('لأن', { ce: 'H2O' }),
    } });
    expect(created.status).toBe(201);
    await question(h!, A(), bank, { type: 'true_false', value: false, stem: 'الأرض مسطحة' });
    await h!.call('POST', '/api/learning/questions', { token: A(), body: { bankId: bank, type: 'short_text', stem: doc('عاصمة مصر'), choices: [], answer: { texts: ['القاهرة'], match: 'normalized' }, points: 1 } });
    const r = await fetch(`${h!.base}/api/learning/questions/export?bankId=${bank}&lang=ar`, { headers: { authorization: `Bearer ${await A()}`, 'x-test-host': 'a' } });
    expect(r.status).toBe(200);
    const buf = Buffer.from(await r.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as never);
    const ws = wb.getWorksheet('الأسئلة')!;
    expect(ws.getRow(2).getCell(1).value).toBe('أي مما يلي يكلف \\$5؟$x^2$');
    expect(ws.getRow(2).getCell(7).value).toBe('أ، ج');
    expect(ws.getRow(3).getCell(7).value).toBe('خطأ');
    expect(wb.getWorksheet('أسئلة لا يسعها النموذج')!.getRow(2).values).toEqual(expect.arrayContaining(['إجابة قصيرة', 'عاصمة مصر', 'القاهرة']));
    // the round trip: a new bank imports the file; the questions come back the same (as look-alikes of nothing)
    const bank2 = await bankOf();
    const form = new FormData();
    form.append('bankId', String(bank2));
    form.append('file', new Blob([buf]), 'bank.xlsx');
    const preview = await h!.call('POST', '/api/learning/questions/import', { token: A(), form });
    expect(preview.body).toMatchObject({ valid: 2, invalid: 0 });
    expect(preview.body.rows[0].question).toMatchObject({ type: 'mcq_multi', answer: { correct: ['c1', 'c3'] }, points: 2, difficulty: 3, tags: ['أسعار'], unitLabel: 'الأولى' });
    expect(docText(preview.body.rows[0].question.stem)).toBe('أي مما يلي يكلف $5؟$x^2$');
    expect(docText(preview.body.rows[0].question.explanation)).toBe('لأن\\ce{H2O}');
  });
});

describe.skipIf(!world.up)('the Word import\'s bulk route (the file never reaches the server)', () => {
  it('check: issues per question, look-alikes; commit: the valid ones in one go; only a writable bank', async (t) => {
    need(t);
    const bank = await bankOf();
    await question(h!, A(), bank, { stem: 'سؤال موجود', correct: ['c1'] });
    const mk = (stem: string, extra: Record<string, unknown> = {}) => ({
      bankId: 0, type: 'mcq_single', stem: doc(stem), choices: [1, 2, 3, 4].map((i) => ({ id: `c${i}`, doc: doc(`اختيار ${i}`), pinned: false })), answer: { correct: ['c1'] }, points: 1, ...extra,
    });
    const questions = [
      mk('سؤال جديد'),
      mk('سؤال موجود'),
      mk('سؤال بمعادلة خاطئة', { stem: doc('x', { latex: '\\frac{' }) }),
      mk('سؤال جديد'),
      { nonsense: true },
      mk('سؤال بلا إجابة', { answer: { correct: ['c9'] } }),
    ];
    const check = await h!.call('POST', '/api/learning/questions/bulk', { token: A(), body: { bankId: bank, questions, commit: false } });
    expect(check.status).toBe(200);
    expect(check.body.rows.map((r: { issues: string[]; duplicateOf: number | null }) => [r.issues, r.duplicateOf !== null])).toEqual([
      [[], false], [[], true], [['latex_invalid:stem'], false], [['duplicate_in_file'], false], [['invalid'], false], [['answer_invalid'], false],
    ]);
    expect(check.body).toMatchObject({ valid: 2, invalid: 4, created: 0 });
    const count = async () => (await world.db.execute(sql`select count(*)::int as n from lrn_questions where bank_id = ${bank}`)).rows[0];
    expect(await count()).toEqual({ n: 1 });
    const commit = await h!.call('POST', '/api/learning/questions/bulk', { token: A(), body: { bankId: bank, questions, commit: true } });
    expect(commit.body).toMatchObject({ created: 1 });
    expect(await count()).toEqual({ n: 2 });
    // another teacher's bank is not theirs to write
    expect((await h!.call('POST', '/api/learning/questions/bulk', { token: h!.staff(world.teacherB_user), body: { bankId: bank, questions: [mk('x')], commit: true } })).status).toBe(404);
  });
});
