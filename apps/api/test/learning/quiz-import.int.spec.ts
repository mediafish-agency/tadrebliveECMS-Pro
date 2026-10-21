/**
 * L-Q1 gate «Excel round trip with LaTeX»: a workbook of questions with `$…$`, `$$…$$`, `\ce{…}`, Arabic text, several
 * answers and a true / false row goes through POST questions/import (the bounded xlsx reader, the same checks as a save)
 * → the preview (rendered documents, issue codes for the bad rows, the look-alike of an existing question) → commit (one
 * transaction; the job is gone after) → the stored versions give the cells back (docText). The downloadable template's
 * own examples import cleanly. Another teacher's job or bank is refused.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { doc, openLearnWorld, setLearning, startLearnApp, type LearnApp } from './authoring-harness.js';
import { question } from './quiz-harness.js';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { docText, type LrnDoc } from '@ecms/shared';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningQuizModule } from '../../src/learning/quiz/learning-quiz.module.js';

void _adminDb;
// before anything reads env() (the world's migrations do): the jobs go to a throw-away directory
const importDir = mkdtempSync(join(tmpdir(), 'lrn-imp-'));
process.env['IMPORT_DIR'] = importDir;
const world = await openLearnWorld();
let h: LearnApp | undefined;
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  h = await startLearnApp(world, { imports: [LearningAuthoringModule, LearningQuizModule] });
  await setLearning(world, { listed: true });
});
afterAll(async () => {
  await h?.close();
  await rm(importDir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);

const A = () => h!.staff(world.users.teacher);
const HEAD = ['السؤال', 'أ', 'ب', 'ج', 'د', 'هـ', 'الإجابة', 'الدرجة', 'الصعوبة', 'الوحدة', 'الدرس', 'الوسوم', 'الشرح'];

async function workbook(rows: (string | number | null)[][], headers = HEAD): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('الأسئلة');
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
function upload(file: Buffer, bankId: number, token = A()) {
  const form = new FormData();
  form.set('bankId', String(bankId));
  form.set('file', new Blob([new Uint8Array(file)]), 'questions.xlsx');
  return h!.call('POST', '/api/learning/questions/import', { token, form });
}

describe.skipIf(!world.up)('the Excel import (gate: round trip with LaTeX)', () => {
  it('cells with formulas and chemistry → preview → commit → the stored documents give the cells back', async (t) => {
    need(t);
    const bank = (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك الاستيراد', en: '' } } })).body.id;
    const existing = await question(h!, A(), bank, { stem: 'سؤال موجود من قبل', choices: 2, correct: ['c1'] });
    const ex = (await h!.call('GET', `/api/learning/questions/${existing}`, { token: A() })).body;
    void ex;
    const cells = {
      math: 'إذا كانت $f(x) = \\frac{1}{x}$ فإن $f\'(x)$ تساوي',
      block: 'احسب التكامل:\n$$\\int_0^1 x^2\\,\\mathrm{d}x$$',
      chem: 'ناتج التفاعل \\ce{2H2 + O2 -> 2H2O} هو',
    };
    const file = await workbook([
      [cells.math, '$-\\frac{1}{x^2}$', '$\\frac{1}{x^2}$', '$\\ln x$', '$x$', null, 'أ', 2, 3, 'التفاضل', 'المشتقات', 'اشتقاق، دوال', 'نستخدم $\\dv{}{x} x^{-1} = -x^{-2}$'],
      [cells.block, '$\\frac{1}{3}$', '$\\frac{1}{2}$', '$1$', null, null, 'A', 1, null, null, null, null, null],
      [cells.chem, 'الماء', 'الأكسجين', 'فوق أكسيد الهيدروجين', null, null, 'أ', null, null, null, null, null, null],
      ['أيٌّ مما يلي عناصر؟', 'الحديد', 'الماء', 'النحاس', 'الملح', null, 'أ، ج', 2, null, null, null, 'كيمياء', null],
      ['الشمس نجم.', null, null, null, null, null, 'صواب', null, null, null, null, null, null],
      ['سؤال بلا إجابة', 'أ', 'ب', null, null, null, null, null, null, null, null, null, null],
      ['سؤال بإجابة غير موجودة', 'أ', 'ب', null, null, null, 'د', null, null, null, null, null, null],
      ['معادلة خاطئة $\\frac{1}{$', 'x', 'y', null, null, null, 'أ', null, null, null, null, null, null],
      ['درجة غير صالحة', 'x', 'y', null, null, null, 'ب', -3, null, null, null, null, null],
      ['سؤال موجود من قبل', 'اختيار 1', 'اختيار 2', null, null, null, 'أ', null, null, null, null, null, null],
      [cells.chem, 'الماء', 'الأكسجين', 'فوق أكسيد الهيدروجين', null, null, 'أ', null, null, null, null, null, null],
    ]);
    const p = await upload(file, bank);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ bankId: bank, valid: 6, invalid: 5 });
    const byRow = new Map(p.body.rows.map((r: { row: number }) => [r.row, r]));
    const row = (n: number) => byRow.get(n) as { question: { type: string; stem: LrnDoc; choices: { id: string; doc: LrnDoc }[]; answer: unknown; points: number; tags: string[]; difficulty: number | null; explanation: LrnDoc | null } | null; issues: string[]; duplicateOf: number | null };
    expect(row(2).question).toMatchObject({ type: 'mcq_single', answer: { correct: ['c1'] }, points: 2, difficulty: 3, tags: ['اشتقاق', 'دوال'] });
    expect(docText(row(2).question!.stem)).toBe(cells.math);
    expect(row(2).question!.stem.content[0]).toMatchObject({ content: [{ type: 'text' }, { type: 'inlineMath', attrs: { latex: 'f(x) = \\frac{1}{x}' } }, { type: 'text' }, { type: 'inlineMath' }, { type: 'text' }] });
    expect(row(3).question!.stem.content.map((b) => b.type)).toEqual(['paragraph', 'blockMath']);
    expect(row(4).question!.stem.content[0]).toMatchObject({ content: [{ type: 'text' }, { type: 'chem', attrs: { ce: '2H2 + O2 -> 2H2O' } }, { type: 'text' }] });
    expect(row(5).question).toMatchObject({ type: 'mcq_multi', answer: { correct: ['c1', 'c3'] } });
    expect(row(6).question).toMatchObject({ type: 'true_false', answer: { value: true }, choices: [] });
    expect(row(7)).toMatchObject({ question: null, issues: ['answer_required'] });
    expect(row(8)).toMatchObject({ question: null, issues: ['answer_invalid'] });
    expect(row(9)).toMatchObject({ question: null, issues: ['latex_invalid:stem'] });
    expect(row(10)).toMatchObject({ question: null, issues: ['points_invalid'] });
    expect(row(11)).toMatchObject({ duplicateOf: existing, issues: [] });
    expect(row(12)).toMatchObject({ question: null, issues: ['duplicate_in_file'] });
    // another teacher cannot commit this job
    expect(await h!.call('POST', `/api/learning/questions/import/${p.body.jobId}/commit`, { token: h!.staff(world.teacherB_user) })).toMatchObject({ status: 404 });
    const c = await h!.call('POST', `/api/learning/questions/import/${p.body.jobId}/commit`, { token: A() });
    expect(c.body).toEqual({ created: 5, skipped: 6 });
    expect(await h!.call('POST', `/api/learning/questions/import/${p.body.jobId}/commit`, { token: A() })).toMatchObject({ status: 404, code: 'learn_not_found' });
    // the round trip: the stored versions give the cells back, through the API
    const list = (await h!.call('GET', `/api/learning/questions?bankId=${bank}`, { token: A() })).body.rows as { id: number }[];
    expect(list).toHaveLength(6);
    const stems = await world.db.execute(sql`select v.stem, v.explanation, v.choices from lrn_questions q join lrn_question_versions v on v.id = q.current_version_id where q.bank_id = ${bank} order by q.id`);
    const texts = (stems.rows as { stem: LrnDoc }[]).map((r) => docText(r.stem));
    expect(texts).toEqual(expect.arrayContaining([cells.math, cells.block.replace('\n', '\n'), cells.chem, 'الشمس نجم.']));
    const first = (stems.rows as { stem: LrnDoc; explanation: LrnDoc; choices: { doc: LrnDoc }[] }[]).find((r) => docText(r.stem) === cells.math)!;
    expect(docText(first.explanation)).toBe('نستخدم $\\dv{}{x} x^{-1} = -x^{-2}$');
    expect(first.choices.map((c) => docText(c.doc))).toEqual(['$-\\frac{1}{x^2}$', '$\\frac{1}{x^2}$', '$\\ln x$', '$x$']);
    expect(docText((stems.rows as { stem: LrnDoc }[]).find((r) => docText(r.stem).startsWith('احسب'))!.stem)).toBe('احسب التكامل:\n$$\\int_0^1 x^2\\,\\mathrm{d}x$$');
  });

  it('a file without the required columns, not an xlsx, or another teacher\'s bank: refused', async (t) => {
    need(t);
    const bank = (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك ٢', en: '' } } })).body.id;
    expect(await upload(await workbook([['x', 'y']], ['السؤال', 'أ']), bank)).toMatchObject({ status: 422, code: 'learn_import_invalid', body: { details: { reason: 'columns', missing: ['b', 'answer'] } } });
    expect(await upload(Buffer.from('not a workbook'), bank)).toMatchObject({ status: 422, code: 'learn_import_invalid', body: { details: { reason: 'not_xlsx' } } });
    expect(await upload(await workbook([['س', 'أ', 'ب', null, null, null, 'أ']]), bank, h!.staff(world.teacherB_user))).toMatchObject({ status: 404 });
    // English headers work too
    const en = await upload(await workbook([['Speed of light $c$?', '$3\\times10^8$ m/s', '340 m/s', null, null, null, 'A']], ['Question', 'A', 'B', 'C', 'D', 'E', 'Answer']), bank);
    expect(en.body).toMatchObject({ valid: 1, invalid: 0 });
  });

  it('the template downloads (Arabic and English) and its own examples import cleanly', async (t) => {
    need(t);
    const bank = (await h!.call('POST', '/api/learning/banks', { token: A(), body: { title: { ar: 'بنك النموذج', en: '' } } })).body.id;
    for (const lang of ['ar', 'en']) {
      const res = await fetch(`${h!.base}/api/learning/questions/template?lang=${lang}`, { headers: { authorization: `Bearer ${await A()}`, 'x-test-host': 'a' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('spreadsheetml');
      expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="/);
      const buf = Buffer.from(await res.arrayBuffer());
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as never);
      expect(wb.worksheets.map((w) => w.name)).toEqual(lang === 'ar' ? ['الأسئلة', 'تعليمات'] : ['Questions', 'Instructions']);
      const p = await upload(buf, bank);
      expect(p.body, JSON.stringify(p.body)).toMatchObject({ valid: 2, invalid: 0 });
      expect(p.body.rows[1].question).toMatchObject({ type: 'mcq_multi', answer: { correct: ['c1', 'c3'] } });
    }
    void doc;
  });
});
