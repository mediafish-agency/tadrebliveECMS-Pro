/**
 * The question bank's Excel import and template (L-Q1; docs/PHASE9-LMS-PLAN.md §8.8; @ecms/shared
 * QUESTION_IMPORT_COLUMNS, ANSWER_LETTERS). It reuses the import pipeline's pieces (import-export/**: the bounded
 * streaming xlsx reader `readXlsx`, the job staging `ImportStore` and its 2-hour sweep, the workbook styles) with a
 * QUESTION WRITER of its own (a question and its version 1 per row), so no import-export file changes.
 *
 *   POST questions/import  (multipart `file` + `bankId`) → LrnQuestionImportPreview: every row parsed and checked exactly
 *          as a save checks it (questions.service.ts checkQuestion: the type rules, the documents' content check with
 *          KaTeX), its issues as CODES (the SPA words them): stem_required · choices_required · answer_required ·
 *          answer_invalid · points_invalid · difficulty_invalid · labels_invalid · content_invalid:<field> ·
 *          latex_invalid:<field> · duplicate_in_file; `duplicateOf` = an active look-alike already in the bank. The
 *          preview is staged with the job (IMPORT_DIR/<slug>/<jobId>/lrn-questions.json), for the same user, 2 hours.
 *   POST questions/import/:jobId/commit → {created, skipped}: the valid rows that are not duplicates, re-checked, written
 *          in ONE transaction; the job is then gone (a second commit is 404).
 *   GET  questions/template?lang → the template workbook (the headers of QUESTION_IMPORT_COLUMNS, two examples, notes).
 * Cells: `$…$` → an inline formula, `$$…$$` → a block formula, `\ce{…}` → chemistry (balanced braces), `\$` → a dollar
 * sign, a line break → a hard break. «الإجابة»: أ/ب/ج/د/هـ, A–E or 1–5 (several, separated by «،» «,» «;» or spaces, for
 * a multiple-answer question); «صواب» / «خطأ» (True / False) with no choices → a true / false question.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import {
  ANSWER_LETTERS, IMPORT_LIMITS, normalizeArabic, normalizeHeader, QUESTION_IMPORT_COLUMNS, QUIZ_LIMITS,
  type Lang, type LrnBlock, type LrnDoc, type LrnInline, type LrnQuestionImportPreview, type LrnQuestionImportResult, type LrnQuestionWrite,
  type QuestionImportColumn,
} from '@ecms/shared';
import { looksLikeXlsx, readXlsx } from '../../import-export/parse/xlsx-reader.js';
import { cellToText, type Cell } from '../../import-export/parse/cell.js';
import { IMPORT_JOB_TTL_MS, ImportStore } from '../../import-export/store/import-store.js';
import { HEADER_FILL, HEADER_FONT, REQUIRED_FILL, sheetViews, workbookBuffer } from '../../import-export/xlsx/styles.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { authorScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { checkQuestion, LearningQuestionsService, questionSearchText } from './questions.service.js';

/** Rows of one import (each is KaTeX-checked: a bank grows in steps). */
export const QUESTION_IMPORT_MAX_ROWS = 1000;
const PREVIEW_FILE = 'lrn-questions.json';

/* ------------------------------------------------------------------ cells → documents */

/** A cell's text as a content document (see the file comment). An empty cell is an empty paragraph. */
export function cellToDoc(raw: string): LrnDoc {
  const s = raw.replace(/\r\n?/g, '\n').trim();
  const blocks: LrnBlock[] = [];
  let inline: LrnInline[] = [];
  let buf = '';
  const flushText = () => {
    if (!buf) return;
    buf.split('\n').forEach((part, i) => {
      if (i > 0) inline.push({ type: 'hardBreak' });
      if (part) inline.push({ type: 'text', text: part });
    });
    buf = '';
  };
  const flushPara = () => {
    flushText();
    while (inline.length && inline[inline.length - 1]!.type === 'hardBreak') inline.pop();
    while (inline.length && inline[0]!.type === 'hardBreak') inline.shift();
    if (inline.length) blocks.push({ type: 'paragraph', content: inline });
    inline = [];
  };
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('\\$', i)) {
      buf += '$';
      i += 2;
      continue;
    }
    if (s.startsWith('$$', i)) {
      const end = s.indexOf('$$', i + 2);
      const latex = end > i + 2 ? s.slice(i + 2, end).trim() : '';
      if (latex) {
        flushPara();
        blocks.push({ type: 'blockMath', attrs: { latex } });
        i = end + 2;
        continue;
      }
    }
    if (s[i] === '$') {
      let end = i + 1;
      while (end < s.length && (s[end] !== '$' || s[end - 1] === '\\') && s[end] !== '\n') end++;
      const latex = end < s.length && s[end] === '$' ? s.slice(i + 1, end).trim() : '';
      if (latex) {
        flushText();
        inline.push({ type: 'inlineMath', attrs: { latex } });
        i = end + 1;
        continue;
      }
    }
    if (s.startsWith('\\ce{', i)) {
      let depth = 0;
      let j = i + 3;
      for (; j < s.length; j++) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}' && --depth === 0) break;
      }
      const ce = j < s.length ? s.slice(i + 4, j).trim() : '';
      if (ce) {
        flushText();
        inline.push({ type: 'chem', attrs: { ce } });
        i = j + 1;
        continue;
      }
    }
    buf += s[i];
    i++;
  }
  flushPara();
  return { type: 'doc', schemaVersion: 1, content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

const isEmptyCell = (c: Cell | undefined): boolean => c === null || c === undefined || cellToText(c).trim() === '';

/** «الإجابة» → choice indexes (0-based), or null when unreadable. */
export function parseAnswerLetters(raw: string): number[] | null {
  const parts = raw.trim().split(/[\s،,;؛/]+/).filter(Boolean);
  if (!parts.length) return null;
  const out: number[] = [];
  const ar = ANSWER_LETTERS.ar.map((l) => normalizeArabic(l));
  for (const p of parts) {
    const n = normalizeArabic(p).replace(/[().\-]/g, '');
    let idx = ar.indexOf(n);
    if (idx < 0 && n === 'ه') idx = 4;
    if (idx < 0 && /^[a-e]$/.test(n)) idx = n.charCodeAt(0) - 97;
    if (idx < 0 && /^[1-9]$/.test(n)) idx = Number(n) - 1;
    if (idx < 0) return null;
    if (!out.includes(idx)) out.push(idx);
  }
  return out.sort((a, b) => a - b);
}

const TRUE_WORDS = new Set(['صح', 'صحيح', 'صواب', 'نعم', 'true', 't', '✓', '✔']);
const FALSE_WORDS = new Set(['خطا', 'غلط', 'خاطي', 'لا', 'false', 'f', '✗', '✘', 'x']);

/** «صواب» / «خطأ» (True / False) → the value, else null. */
export function parseTrueFalse(raw: string): boolean | null {
  const n = normalizeArabic(raw.trim()).replace(/[.!]/g, '');
  if (TRUE_WORDS.has(n)) return true;
  if (FALSE_WORDS.has(n)) return false;
  return null;
}

/** The column of each template field in the sheet's headers (by its Arabic or English header, or its key). */
export function mapHeaders(headers: readonly string[]): { map: Partial<Record<QuestionImportColumn, number>>; missing: QuestionImportColumn[] } {
  const map: Partial<Record<QuestionImportColumn, number>> = {};
  const norm = headers.map((h) => normalizeHeader(h));
  for (const col of QUESTION_IMPORT_COLUMNS) {
    const want = new Set([normalizeHeader(col.header.ar), normalizeHeader(col.header.en), normalizeHeader(col.key)]);
    const i = norm.findIndex((h) => want.has(h));
    if (i >= 0) map[col.key] = i;
  }
  const missing = QUESTION_IMPORT_COLUMNS.filter((c) => c.required && map[c.key] === undefined).map((c) => c.key);
  return { map, missing };
}

/** One sheet row → a question write, or the issue codes of what cannot be read. */
export function rowToQuestion(bankId: number, cells: readonly Cell[], map: Partial<Record<QuestionImportColumn, number>>): { question: LrnQuestionWrite | null; issues: string[] } {
  const cell = (k: QuestionImportColumn): Cell => (map[k] === undefined ? null : (cells[map[k]!] ?? null));
  const text = (k: QuestionImportColumn): string => (isEmptyCell(cell(k)) ? '' : cellToText(cell(k)).trim());
  const issues: string[] = [];
  if (!text('stem')) issues.push('stem_required');
  const letters = ['a', 'b', 'c', 'd', 'e'] as const;
  const choices = letters.map((k, i) => ({ i, text: text(k) })).filter((c) => c.text);
  const answerRaw = text('answer');
  if (!answerRaw) issues.push('answer_required');
  let type: LrnQuestionWrite['type'] = 'mcq_single';
  let answer: LrnQuestionWrite['answer'] = { correct: [] };
  const tf = !choices.length ? parseTrueFalse(answerRaw) : null;
  if (tf !== null) {
    type = 'true_false';
    answer = { value: tf };
  } else if (answerRaw) {
    if (choices.length < 2) issues.push('choices_required');
    const idx = parseAnswerLetters(answerRaw);
    if (!idx || idx.some((x) => !choices.some((c) => c.i === x))) issues.push('answer_invalid');
    else {
      type = idx.length > 1 ? 'mcq_multi' : 'mcq_single';
      answer = { correct: idx.map((x) => `c${x + 1}`) };
    }
  }
  const pointsRaw = text('points');
  const points = pointsRaw ? Number(pointsRaw.replace(',', '.')) : 1;
  if (!Number.isFinite(points) || points <= 0 || points > QUIZ_LIMITS.pointsMax || Math.abs(points * 100 - Math.round(points * 100)) > 1e-6) issues.push('points_invalid');
  const diffRaw = text('difficulty');
  const difficulty = diffRaw ? Number(diffRaw) : null;
  if (difficulty !== null && !(Number.isInteger(difficulty) && difficulty >= 1 && difficulty <= 5)) issues.push('difficulty_invalid');
  const unitLabel = text('unit') || null;
  const lessonLabel = text('lesson') || null;
  const tags = [...new Set(text('tags').split(/[،,;؛]+/).map((t) => t.trim()).filter(Boolean))];
  if ((unitLabel?.length ?? 0) > QUIZ_LIMITS.labelMax || (lessonLabel?.length ?? 0) > QUIZ_LIMITS.labelMax || tags.length > QUIZ_LIMITS.tagsMax || tags.some((t) => t.length > QUIZ_LIMITS.tagMax)) {
    issues.push('labels_invalid');
  }
  if (issues.length) return { question: null, issues };
  const explanation = text('explanation');
  return {
    question: {
      bankId, type, unitLabel, lessonLabel, tags, difficulty, stem: cellToDoc(text('stem')),
      choices: type === 'true_false' ? [] : choices.map((c) => ({ id: `c${c.i + 1}`, doc: cellToDoc(c.text), pinned: false })),
      answer, explanation: explanation ? cellToDoc(explanation) : null, points: Math.round(points * 100) / 100,
      ...(type === 'mcq_multi' ? { scoring: { mode: 'all_or_nothing' as const } } : {}),
    },
    issues,
  };
}

/** A question's write → its issues as checkQuestion sees them (content / latex / the type rules), [] when it passes. */
export async function questionIssues(conn: TenantConn, q: LrnQuestionWrite): Promise<string[]> {
  try {
    await checkQuestion(conn, { ...q, choices: q.choices.map((c) => ({ ...c, doc: c.doc as unknown })), explanation: q.explanation ?? undefined } as never);
    return [];
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const body = e.getResponse() as { code?: string; details?: { issues?: { path: string }[] }; issues?: { path: string; code: string }[] };
    const field = (p: string) => p.split('.')[0] === 'choices' ? `choices.${p.split('.')[1]}` : p.split('.')[0];
    if (body.code === 'learn_latex_invalid' || body.code === 'learn_content_invalid') {
      const code = body.code === 'learn_latex_invalid' ? 'latex_invalid' : 'content_invalid';
      return [...new Set((body.details?.issues ?? []).map((i) => `${code}:${field(i.path)}`))];
    }
    if (body.code === 'validation') return (body.issues ?? []).map((i) => `${i.code === 'count' ? 'choices_required' : 'answer_invalid'}`);
    throw e;
  }
}

/* ------------------------------------------------------------------ preview and commit */

interface StagedPreview {
  tenantId: number;
  userId: number;
  bankId: number;
  createdAt: string;
  rows: LrnQuestionImportPreview['rows'];
}

export const importStore = new ImportStore();

/** Parse, check and stage an upload (the caller checked the bank is writable). */
export async function previewImport(conn: TenantConn, o: { tenantId: number; slug: string; userId: number; bankId: number; file: Buffer }): Promise<LrnQuestionImportPreview> {
  if (!looksLikeXlsx(o.file)) throw learnError('learn_import_invalid', { reason: 'not_xlsx', rows: [] });
  const sheet = await readXlsx(o.file, undefined, 1);
  const { map, missing } = mapHeaders(sheet.headers);
  if (missing.length) throw learnError('learn_import_invalid', { reason: 'columns', missing, rows: [] });
  if (sheet.rows.length > QUESTION_IMPORT_MAX_ROWS) throw learnError('learn_import_invalid', { reason: 'too_many_rows', max: QUESTION_IMPORT_MAX_ROWS, rows: [] });
  const seen = new Map<string, number>();
  const rows: LrnQuestionImportPreview['rows'] = [];
  for (const r of sheet.rows) {
    const parsed = rowToQuestion(o.bankId, r.cells, map);
    let issues = parsed.issues;
    let duplicateOf: number | null = null;
    if (parsed.question) {
      issues = await questionIssues(conn, parsed.question);
      const st = questionSearchText(parsed.question.stem, parsed.question.choices);
      if (seen.has(st)) issues.push('duplicate_in_file');
      else seen.set(st, r.rowNo);
      const d = await conn.execute(sql`select id from lrn_questions where bank_id = ${o.bankId} and status = 'active' and search_text = ${st} order by id limit 1`);
      duplicateOf = (d.rows[0] as { id: number } | undefined)?.id ?? null;
    }
    rows.push({ row: r.rowNo, question: issues.length ? null : parsed.question, issues, duplicateOf });
  }
  const jobId = await importStore.create(o.slug, o.file, 'xlsx');
  const staged: StagedPreview = { tenantId: o.tenantId, userId: o.userId, bankId: o.bankId, createdAt: new Date().toISOString(), rows };
  await mkdir(importStore.dir(o.slug, jobId), { recursive: true });
  await writeFile(join(importStore.dir(o.slug, jobId), PREVIEW_FILE), JSON.stringify(staged));
  const valid = rows.filter((x) => x.question).length;
  return { jobId, bankId: o.bankId, rows, valid, invalid: rows.length - valid };
}

/** The staged preview of this user's job (404 learn_not_found when gone, expired, or someone else's). */
export async function stagedPreview(slug: string, jobId: string, tenantId: number, userId: number): Promise<StagedPreview> {
  if (!importStore.isJobId(jobId)) throw learnError('learn_not_found');
  try {
    const p = JSON.parse(await readFile(join(importStore.dir(slug, jobId), PREVIEW_FILE), 'utf8')) as StagedPreview;
    if (p.tenantId !== tenantId || p.userId !== userId || Date.now() - Date.parse(p.createdAt) > IMPORT_JOB_TTL_MS) throw new Error('not yours');
    return p;
  } catch {
    throw learnError('learn_not_found');
  }
}

export type { LrnQuestionImportResult };

/* ------------------------------------------------------------------ the template */

const EXAMPLES: Record<Lang, Partial<Record<QuestionImportColumn, string | number>>[]> = {
  ar: [
    {
      stem: 'إذا كانت $f(x) = x^2 + 3x$ فإن $f\'(2)$ تساوي', a: '$4$', b: '$7$', c: '$10$', d: '$13$', answer: 'ب', points: 2, difficulty: 2,
      unit: 'التفاضل', lesson: 'قواعد الاشتقاق', tags: 'اشتقاق، دوال', explanation: '$f\'(x) = 2x + 3$ ومنها $f\'(2) = 7$',
    },
    {
      stem: 'أيٌّ مما يلي معادلة موزونة؟', a: '\\ce{2H2 + O2 -> 2H2O}', b: '\\ce{H2 + O2 -> H2O}', c: '\\ce{CH4 + 2O2 -> CO2 + 2H2O}', d: '\\ce{N2 + H2 -> NH3}',
      answer: 'أ، ج', points: 2, difficulty: 3, unit: 'الكيمياء', lesson: 'وزن المعادلات', tags: 'معادلات',
    },
  ],
  en: [
    {
      stem: 'If $f(x) = x^2 + 3x$, then $f\'(2)$ equals', a: '$4$', b: '$7$', c: '$10$', d: '$13$', answer: 'B', points: 2, difficulty: 2,
      unit: 'Calculus', lesson: 'Differentiation rules', tags: 'derivatives, functions', explanation: '$f\'(x) = 2x + 3$, so $f\'(2) = 7$',
    },
    {
      stem: 'Which of these equations are balanced?', a: '\\ce{2H2 + O2 -> 2H2O}', b: '\\ce{H2 + O2 -> H2O}', c: '\\ce{CH4 + 2O2 -> CO2 + 2H2O}', d: '\\ce{N2 + H2 -> NH3}',
      answer: 'A, C', points: 2, difficulty: 3, unit: 'Chemistry', lesson: 'Balancing equations', tags: 'equations',
    },
  ],
};

const NOTES: Record<Lang, string[]> = {
  ar: [
    'اكتب سؤالًا واحدًا في كل صف، والاختيارات في الأعمدة أ إلى هـ (اختياران على الأقل).',
    '«الإجابة»: حرف الاختيار الصحيح (أ أو ب …)، أو أكثر من حرف تفصل بينها فاصلة لسؤال له أكثر من إجابة صحيحة.',
    'لسؤال صواب أو خطأ: اترك الاختيارات فارغة، واكتب في «الإجابة» صواب أو خطأ.',
    'المعادلات: اكتبها بين علامتي $ مثل $x^2+1$، أو بين $$ و$$ لتظهر في سطر مستقل.',
    'الكيمياء: \\ce{…} مثل \\ce{2H2 + O2 -> 2H2O}.',
    '«الدرجة» رقم أكبر من صفر (الافتراضي 1)، و«الصعوبة» من 1 إلى 5، و«الوسوم» تفصل بينها فاصلة.',
    `الحد الأقصى ${QUESTION_IMPORT_MAX_ROWS} سؤال في الملف الواحد.`,
  ],
  en: [
    'One question per row; the choices go in columns A to E (at least two).',
    '"Answer": the letter of the correct choice (A, B …), or several letters separated by commas for a question with several correct answers.',
    'For a true / false question: leave the choices empty and write True or False in "Answer".',
    'Formulas: between $ signs, e.g. $x^2+1$, or between $$ and $$ for a formula on its own line.',
    'Chemistry: \\ce{…}, e.g. \\ce{2H2 + O2 -> 2H2O}.',
    '"Points" is a number above zero (default 1); "Difficulty" is 1 to 5; "Tags" are separated by commas.',
    `At most ${QUESTION_IMPORT_MAX_ROWS} questions per file.`,
  ],
};

/** The template workbook (GET LEARNING_PATHS.questionsTemplate). */
export async function questionTemplate(lang: Lang): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(lang === 'ar' ? 'الأسئلة' : 'Questions', { views: sheetViews(lang) });
  ws.columns = QUESTION_IMPORT_COLUMNS.map((c) => ({ header: c.header[lang], key: c.key, width: c.key === 'stem' || c.key === 'explanation' ? 48 : c.key.length === 1 ? 22 : 14 }));
  const head = ws.getRow(1);
  head.font = HEADER_FONT;
  QUESTION_IMPORT_COLUMNS.forEach((c, i) => {
    head.getCell(i + 1).fill = c.required ? REQUIRED_FILL : HEADER_FILL;
  });
  for (const ex of EXAMPLES[lang]) ws.addRow(ex);
  ws.getColumn('stem').alignment = { wrapText: true, vertical: 'top' };
  const notes = wb.addWorksheet(lang === 'ar' ? 'تعليمات' : 'Instructions', { views: [{ rightToLeft: lang === 'ar' }] });
  notes.getColumn(1).width = 110;
  NOTES[lang].forEach((line) => notes.addRow([line]));
  return workbookBuffer(wb);
}

/* ------------------------------------------------------------------ the service */

@Injectable()
export class LearningQuestionImportService {
  constructor(private readonly questions: LearningQuestionsService) {}

  /** POST LEARNING_PATHS.questionsImport (multipart: `file`, `bankId`). */
  async preview(file: Buffer | undefined, bankIdRaw: unknown): Promise<LrnQuestionImportPreview> {
    const s = authorScope();
    const bankId = Number(bankIdRaw);
    if (!Number.isInteger(bankId) || bankId <= 0) throw new UnprocessableEntityException({ code: 'validation', issues: [{ path: 'bankId', code: 'required' }] });
    if (!file?.length) throw learnError('learn_import_invalid', { reason: 'file', rows: [] });
    if (file.length > IMPORT_LIMITS.maxBytes) throw learnError('learn_upload_too_large', { limit: IMPORT_LIMITS.maxBytes });
    const conn = tdb();
    await this.questions.writableBank(conn, s, bankId);
    const t = currentTenant();
    return previewImport(conn, { tenantId: t.id, slug: t.slug, userId: s.userId, bankId, file });
  }

  /** POST LEARNING_PATHS.questionsImportCommit(jobId): the valid, non-duplicate rows, re-checked, in ONE transaction. */
  async commit(jobId: string): Promise<LrnQuestionImportResult> {
    const s = authorScope();
    const t = currentTenant();
    const staged = await stagedPreview(t.slug, jobId, t.id, s.userId);
    const result = await runInTx(async (tx) => {
      const bank = await this.questions.writableBank(tx, s, staged.bankId);
      let created = 0;
      let skipped = 0;
      const seen = new Set<string>();
      for (const r of staged.rows) {
        if (!r.question) {
          skipped++;
          continue;
        }
        const c = await checkQuestion(tx, { ...r.question, explanation: r.question.explanation ?? undefined } as never);
        if (seen.has(c.searchText) || (await this.questions.duplicateOf(tx, bank.id, c.searchText)) !== null) {
          skipped++;
          continue;
        }
        seen.add(c.searchText);
        await this.questions.insertQuestion(tx, s, bank, r.question, c);
        created++;
      }
      return { created, skipped };
    });
    await importStore.remove(t.slug, jobId);
    return result;
  }
}
