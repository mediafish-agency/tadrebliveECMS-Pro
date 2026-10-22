/**
 * The quizzes' Excel exports (Q2; docs/PHASE9-LMS-PLAN.md §8.8, §9.1):
 *   - GET LEARNING_PATHS.quizAttemptsExport(id) ?status&flagged&needsGrading (quiz:grade; a teacher-limited grader's own
 *     quizzes): «المحاولات» — a row per attempt (the student, the attempt, the status, the score and its share, the times,
 *     waiting for a grader, the anti-cheat flags in words: signals, never proof) — and «الإجابات» — a row per item (its
 *     type, score / points, right or wrong, a grader's score and feedback). The same rows as the attempts list.
 *   - GET LEARNING_PATHS.questionsExport ?bankId&lang (learning:teach; a bank the user may read): the bank IN THE IMPORT
 *     TEMPLATE (QUESTION_IMPORT_COLUMNS, import.ts reads it back): every non-retired choice question with ≤ 5 choices
 *     (true / false with «صواب» / «خطأ»); its documents as cells — `$…$`, `$$…$$`, `\ce{…}`, a literal `$` as `\$`, line
 *     breaks, an image as its `[alt]` (images are not carried by a spreadsheet). Every other question (the P3 types, more
 *     than five choices) is listed on a second sheet, «أسئلة لا يسعها النموذج», with its type and key in words — for
 *     reading, not for importing.
 * Both are built in memory (a quiz's attempts and a bank stay within the thousands) and sent as one file.
 */
import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import {
  ANSWER_LETTERS, FINAL_ATTEMPT_STATUSES, LRN_ATTEMPT_FLAG_LABELS, QUESTION_IMPORT_COLUMNS, QUESTION_TYPE_LABELS,
  type AnyQuestionAnswer, type AnyQuestionType, type AttemptStatus, type Lang, type LrnAttemptFlagKind, type LrnBlock, type LrnDoc, type LrnInline,
  type LrnQuestionChoice,
} from '@ecms/shared';
import { ctx, tdb } from '../../core/tenancy/tenant-context.js';
import { one, rows } from '../../modules/billing/sql.js';
import { HEADER_FILL, HEADER_FONT, sheetViews, workbookBuffer } from '../../import-export/xlsx/styles.js';
import { assertRead, authorScope, graderScope } from '../authoring/scope.js';
import { LearningAttemptsService } from './attempts.service.js';
import { printKey, type FullVersion } from './quizzes.service.js';
import { LearningQuestionsService } from './questions.service.js';
import type { AttemptListQuery, QuestionExportQuery } from './schemas.js';

const STATUS: Readonly<Record<AttemptStatus, { ar: string; en: string }>> = {
  in_progress: { ar: 'جارية', en: 'In progress' }, submitted: { ar: 'تم التسليم', en: 'Submitted' }, auto_submitted: { ar: 'سُلّمت تلقائيًا', en: 'Auto-submitted' },
  graded: { ar: 'تم التصحيح', en: 'Graded' }, void: { ar: 'ملغاة', en: 'Void' },
};
const YES = { ar: 'نعم', en: 'Yes' };
const NO = { ar: 'لا', en: 'No' };

/** A cell's text of a document (import.ts cellToDoc reads it back). */
export function docCell(doc: LrnDoc | null | undefined): string {
  if (!doc) return '';
  const inline = (c: LrnInline[] | undefined): string => (c ?? []).map((n) => {
    switch (n.type) {
      case 'text': return n.text.replace(/\$/g, '\\$');
      case 'hardBreak': return '\n';
      case 'inlineMath': return `$${n.attrs.latex}$`;
      case 'chem': return `\\ce{${n.attrs.ce}}`;
      case 'blank': return '____';
      default: return '';
    }
  }).join('');
  const block = (b: LrnBlock): string => {
    switch (b.type) {
      case 'paragraph': case 'heading': return inline(b.content);
      case 'bulletList': case 'orderedList': return b.content.map((li) => li.content.map(block).join('\n')).join('\n');
      case 'blockquote': case 'callout': return b.content.map(block).join('\n');
      case 'table': return b.content.map((r) => r.content.map((cell) => cell.content.map(block).join(' ')).join(' | ')).join('\n');
      case 'blockMath': return `$$${b.attrs.latex}$$`;
      case 'chemBlock': return `\\ce{${b.attrs.ce}}`;
      case 'image': case 'diagram': case 'molecule': return `[${b.attrs.alt}]`;
      default: return '';
    }
  };
  return doc.content.map(block).filter((x) => x !== '').join('\n');
}

const cairo = (v: Date | string | null): string => (v === null ? '' : new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(v)));

function header(ws: ExcelJS.Worksheet, cols: { header: string; key: string; width: number }[]): void {
  ws.columns = cols;
  const head = ws.getRow(1);
  head.font = HEADER_FONT;
  head.eachCell((c) => { c.fill = HEADER_FILL; });
}

@Injectable()
export class LearningQuizExportsService {
  constructor(private readonly attempts: LearningAttemptsService, private readonly questions: LearningQuestionsService) {}

  /** The attempts of a quiz as a workbook. */
  async attemptsWorkbook(quizId: number, q: Pick<AttemptListQuery, 'status' | 'flagged' | 'needsGrading'>): Promise<{ buffer: Buffer; name: string }> {
    graderScope();
    const lang: Lang = ctx().lang === 'en' ? 'en' : 'ar';
    const quiz = await one<{ title: { ar: string; en: string } }>(tdb(), sql`select title from lrn_quizzes where id = ${quizId}`);
    const list = await this.attempts.list(quizId, q);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ECMS Pro';
    const ws = wb.addWorksheet(lang === 'ar' ? 'المحاولات' : 'Attempts', { views: sheetViews(lang) });
    const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
    header(ws, [
      { header: t('الطالب', 'Student'), key: 'name', width: 28 }, { header: t('الكود', 'Code'), key: 'code', width: 12 },
      { header: t('المحاولة', 'Attempt'), key: 'no', width: 10 }, { header: t('الحالة', 'Status'), key: 'status', width: 16 },
      { header: t('الدرجة', 'Score'), key: 'score', width: 10 }, { header: t('من', 'Out of'), key: 'max', width: 10 },
      { header: t('النسبة %', 'Percent'), key: 'pct', width: 10 }, { header: t('بدأت', 'Started'), key: 'started', width: 18 },
      { header: t('سُلّمت', 'Submitted'), key: 'submitted', width: 18 }, { header: t('المدة (دقيقة)', 'Duration (min)'), key: 'minutes', width: 14 },
      { header: t('بانتظار التصحيح', 'Waiting for grading'), key: 'pending', width: 16 },
      { header: t('مؤشرات للمراجعة (ليست دليلًا)', 'Signals to review (not proof)'), key: 'flags', width: 48 },
    ]);
    for (const r of list) {
      const flags = Object.entries(r.flags).filter(([k]) => k in LRN_ATTEMPT_FLAG_LABELS)
        .map(([k, n]) => LRN_ATTEMPT_FLAG_LABELS[k as LrnAttemptFlagKind][lang].replace('{{n}}', String(n))).join('، ');
      ws.addRow({
        name: r.student.name, code: r.student.code, no: r.attemptNo, status: STATUS[r.status][lang], score: r.score, max: r.maxScore,
        pct: r.score !== null && r.maxScore ? Math.round((r.score / r.maxScore) * 1000) / 10 : null, started: cairo(r.startedAt), submitted: cairo(r.submittedAt),
        minutes: r.durationSec === null ? null : Math.round(r.durationSec / 6) / 10, pending: (r.needsGrading ? YES : NO)[lang], flags,
      });
    }
    const items = wb.addWorksheet(lang === 'ar' ? 'الإجابات' : 'Answers', { views: sheetViews(lang) });
    header(items, [
      { header: t('الطالب', 'Student'), key: 'name', width: 28 }, { header: t('الكود', 'Code'), key: 'code', width: 12 },
      { header: t('المحاولة', 'Attempt'), key: 'no', width: 10 }, { header: t('السؤال', 'Question'), key: 'item', width: 10 },
      { header: t('النوع', 'Type'), key: 'type', width: 26 }, { header: t('الدرجة', 'Score'), key: 'score', width: 10 },
      { header: t('من', 'Out of'), key: 'points', width: 10 }, { header: t('صحيحة', 'Right'), key: 'right', width: 10 },
      { header: t('درجة المصحح', "Grader's score"), key: 'manual', width: 14 }, { header: t('ملاحظة المصحح', "Grader's note"), key: 'feedback', width: 40 },
    ]);
    const finals = list.filter((x) => (FINAL_ATTEMPT_STATUSES as readonly string[]).includes(x.status));
    // every final attempt's items in three queries (security review #14e: one detail() per attempt before)
    const itemsOf = await this.attempts.exportItems(quizId, finals.map((r) => r.id));
    for (const r of finals) {
      for (const it of itemsOf.get(r.id) ?? []) {
        items.addRow({
          name: r.student.name, code: r.student.code, no: r.attemptNo, item: it.itemNo, type: QUESTION_TYPE_LABELS[it.type][lang],
          score: it.manualScore ?? it.score, points: it.points, right: it.correct === null ? '—' : (it.correct ? YES : NO)[lang],
          manual: it.manualScore, feedback: it.feedback ?? '',
        });
      }
    }
    const title = (quiz?.title[lang] || quiz?.title.ar || `quiz-${quizId}`).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80);
    return { buffer: await workbookBuffer(wb), name: `${title} - ${t('المحاولات', 'attempts')}.xlsx` };
  }

  /** A bank in the import template (+ the questions the template cannot hold). */
  async bankWorkbook(q: QuestionExportQuery): Promise<{ buffer: Buffer; name: string }> {
    const s = authorScope();
    const conn = tdb();
    const bank = await this.questions.bank(conn, s, q.bankId);
    assertRead(s, bank.teacherId);
    const lang = q.lang;
    const list = await rows<{ id: number; type: AnyQuestionType; difficulty: number | null; unitLabel: string | null; lessonLabel: string | null; tags: string[]; stem: LrnDoc; choices: LrnQuestionChoice[]; answer: AnyQuestionAnswer; explanation: LrnDoc | null; points: number }>(conn, sql`
      select q.id, q.type, q.difficulty, q.unit_label as "unitLabel", q.lesson_label as "lessonLabel", q.tags, v.stem, v.choices, v.answer, v.explanation, v.points
      from lrn_questions q join lrn_question_versions v on v.id = q.current_version_id
      where q.bank_id = ${q.bankId} and q.status <> 'retired' order by q.id`);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ECMS Pro';
    const ws = wb.addWorksheet(lang === 'ar' ? 'الأسئلة' : 'Questions', { views: sheetViews(lang) });
    ws.columns = QUESTION_IMPORT_COLUMNS.map((c) => ({ header: c.header[lang], key: c.key, width: c.key === 'stem' || c.key === 'explanation' ? 48 : c.key.length === 1 ? 22 : 14 }));
    ws.getRow(1).font = HEADER_FONT;
    ws.getRow(1).eachCell((c) => { c.fill = HEADER_FILL; });
    const other = wb.addWorksheet(lang === 'ar' ? 'أسئلة لا يسعها النموذج' : 'Other questions', { views: sheetViews(lang) });
    header(other, [
      { header: lang === 'ar' ? 'رقم السؤال' : 'Question no.', key: 'id', width: 12 }, { header: lang === 'ar' ? 'النوع' : 'Type', key: 'type', width: 24 },
      { header: lang === 'ar' ? 'السؤال' : 'Question', key: 'stem', width: 60 }, { header: lang === 'ar' ? 'الإجابة' : 'Answer', key: 'answer', width: 40 },
      { header: lang === 'ar' ? 'الدرجة' : 'Points', key: 'points', width: 10 },
    ]);
    const letters = ANSWER_LETTERS[lang];
    const tf = lang === 'ar' ? { t: 'صواب', f: 'خطأ' } : { t: 'True', f: 'False' };
    for (const x of list) {
      const fits = x.type === 'true_false' || ((x.type === 'mcq_single' || x.type === 'mcq_multi') && x.choices.length <= letters.length);
      if (fits) {
        const row: Record<string, string | number | null> = {
          stem: docCell(x.stem), points: x.points, difficulty: x.difficulty, unit: x.unitLabel ?? '', lesson: x.lessonLabel ?? '',
          tags: x.tags.join(lang === 'ar' ? '، ' : ', '), explanation: docCell(x.explanation),
        };
        x.choices.forEach((c, i) => { row[['a', 'b', 'c', 'd', 'e'][i]!] = docCell(c.doc); });
        const a = x.answer;
        row['answer'] = 'value' in a ? (a.value ? tf.t : tf.f) : 'correct' in a ? a.correct.map((cid) => letters[x.choices.findIndex((c) => c.id === cid)] ?? '').join(lang === 'ar' ? '، ' : ', ') : '';
        ws.addRow(row);
      } else {
        const v = { type: x.type, answer: x.answer, choices: x.choices.map((c) => ({ id: c.id, pinned: c.pinned })) } as unknown as FullVersion;
        const ids = x.choices.map((c) => c.id);
        const key = printKey(v, { perm: ids, promptPerm: 'pairs' in x.answer ? Object.keys(x.answer.pairs) : undefined }, lang, (k) => letters[k] ?? String(k + 1));
        other.addRow({ id: x.id, type: QUESTION_TYPE_LABELS[x.type][lang], stem: docCell(x.stem), answer: key.join(lang === 'ar' ? '، ' : ', '), points: x.points });
      }
    }
    if (!other.rowCount || other.rowCount <= 1) wb.removeWorksheet(other.id);
    const title = (bank.title as { ar: string; en: string })[lang] || (bank.title as { ar: string }).ar || `bank-${bank.id}`;
    return { buffer: await workbookBuffer(wb), name: `${title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80)}.xlsx` };
  }
}
