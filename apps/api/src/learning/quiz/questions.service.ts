/**
 * «بنك الأسئلة» — banks and versioned questions (L-Q1; docs/PHASE9-LMS-PLAN.md §8.1–§8.2; @ecms/shared learning/quiz.ts).
 *
 * - BANKS belong to a teacher (or the center: teacher_id null, learning:manage); `shared` lets the center's other
 *   teachers READ them and draw from them in their quizzes (never write). A teacher-limited user lists their own banks and
 *   the shared ones; another teacher's private bank (or a question in it) is 404 learn_item_not_found.
 * - QUESTIONS have a stable id; every content change writes a NEW IMMUTABLE VERSION (`version_no + 1`; the table's
 *   trigger refuses any UPDATE of a version) and moves `current_version_id` (a deferred FK). A PATCH whose content is the
 *   same (sha256 of the canonical JSON = `hash`) changes only the question's metadata. Choice ids (c1 … c10) and
 *   matching's prompt ids (p1 … p10) are stable: an id retired in an earlier version is never reused (regrade compares
 *   by id). The key is checked BY THE TYPE (@ecms/shared questionAnswerSchemaFor — never a union of shapes, L-T):
 *     mcq_single 2–10 choices, exactly one correct; mcq_multi 2–10, at least one; true_false no choices and `{value}`;
 *     numeric `{numeric: [{value, tolerance, mode}], unit}` (a required unit names its accepted spellings); short_text
 *     `{texts, match}`; cloze `{blanks}` naming EXACTLY the stem's `blank` nodes (a blank anywhere else is refused);
 *     matching 2–10 prompts + 2–10 options (`choices`; extra options are distractors), `{pairs}` gives every prompt one
 *     option; ordering 3–10 items (`choices`; fewer: `ordering_count`, security review #5), `{order}` is all of them; essay `{manual: true, guide}` (a grader's guide,
 *     a document). Pins only on the choice types. Proportional scoring: mcq_multi, cloze, matching, ordering.
 *   points 0 < p ≤ 100 (2 decimals). Every document (stem, each choice and prompt, explanation, an essay's guide)
 *   passes the content check (KaTeX, live images).
 * - search_text = the normalized Arabic (eg/arabic.ts normalizeArabic) of the stem's and choices' plain text
 *   (docText: formulas kept as their LaTeX source); the list's `q` matches it (the trigram index when pg_trgm exists).
 *   «يوجد سؤال مشابه»: `duplicateOf` names an ACTIVE question of the same bank with the same search text.
 * - New questions are `active` (they may enter pools); «إيقاف» (retire) / «تفعيل» (activate). usedBy = the quizzes whose
 *   items or publications use any version.
 */
import { createHash } from 'node:crypto';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import {
  docPreview, docText, lrnDocBlanks, normalizeAnswerText, normalizeArabic, questionAnswerSchemaFor, QUIZ_LIMITS,
  type AnyQuestionAnswer, type AnyQuestionType, type L, type LrnBankDto, type LrnDoc, type LrnQuestionChoice, type LrnQuestionDto,
  type LrnQuestionListResponse, type LrnQuestionPrompt, type LrnQuestionRow, type LrnQuestionSaveResponse, type QuestionAnswerP3, type QuestionScoring,
  type QuestionStatus, type TextMatchMode,
} from '@ecms/shared';
import { ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnBanks, lrnQuestions, lrnQuestionVersions } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { assertContents } from '../authoring/content-check.js';
import { assertWrite, authorScope, canRead, ownerForNew, type AuthorScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { docMediaFor } from '../media/doc-media.js';
import type { BankWriteBody, QuestionListQuery, QuestionWriteBody } from './schemas.js';

const validation = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });
const now = sql`now()` as unknown as Date;
const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();

export type BankRow = typeof lrnBanks.$inferSelect;
export type VersionRow = typeof lrnQuestionVersions.$inferSelect;

/** Canonical JSON (sorted keys): the version's hash. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** The search text of a question (normalized Arabic; formulas as their LaTeX; matching's prompts after the options). */
export function questionSearchText(stem: LrnDoc, choices: readonly { doc: LrnDoc }[], prompts: readonly { doc: LrnDoc }[] = []): string {
  return normalizeArabic([docText(stem), ...choices.map((c) => docText(c.doc)), ...prompts.map((p) => docText(p.doc))].join(' ').replace(/\s+/g, ' ').trim()).slice(0, 20_000);
}

/** Types whose scoring may be proportional (the rest are all or nothing). */
const PROPORTIONAL_TYPES: ReadonlySet<AnyQuestionType> = new Set(['mcq_multi', 'cloze', 'matching', 'ordering']);
/** Types answered by picking among `choices` with pins («كل ما سبق»). */
const PINNED_TYPES: ReadonlySet<AnyQuestionType> = new Set(['mcq_single', 'mcq_multi']);
/** Types without choices. */
const NO_CHOICE_TYPES: ReadonlySet<AnyQuestionType> = new Set(['true_false', 'numeric', 'short_text', 'cloze', 'essay']);

/** Accepted texts: trimmed, one per normalized spelling (the first kept). */
function acceptedTexts(texts: readonly string[], match: TextMatchMode): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of texts.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    const k = normalizeAnswerText(t, match);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** The validated content of one question write (everything a version holds). */
export interface CheckedQuestion {
  type: AnyQuestionType;
  stem: LrnDoc;
  choices: LrnQuestionChoice[];
  /** matching's prompts (null for every other type) */
  prompts: LrnQuestionPrompt[] | null;
  answer: AnyQuestionAnswer;
  explanation: LrnDoc | null;
  points: number;
  scoring: QuestionScoring;
  hash: string;
  searchText: string;
}

/**
 * The rules of a question's content (per type, ids, the key) and its documents' content check. `retiredIds` = choice ids
 * of earlier versions no longer in the latest one (never reused); `retiredPrompts` the same for matching's prompts.
 */
export async function checkQuestion(
  conn: TenantConn, b: Pick<QuestionWriteBody, 'type' | 'stem' | 'choices' | 'prompts' | 'answer' | 'explanation' | 'points' | 'scoring'>,
  retiredIds: ReadonlySet<string> = new Set(), retiredPrompts: ReadonlySet<string> = new Set(),
): Promise<CheckedQuestion> {
  const type = b.type;
  const ids = b.choices.map((c) => c.id);
  if (new Set(ids).size !== ids.length) throw validation('choices', 'duplicate_id');
  const retired = ids.find((x) => retiredIds.has(x));
  if (retired) throw validation('choices', 'choice_retired');
  const promptsIn = b.prompts ?? [];
  const pids = promptsIn.map((p) => p.id);
  if (type !== 'matching' && promptsIn.length) throw validation('prompts', 'matching_only');
  if (new Set(pids).size !== pids.length) throw validation('prompts', 'duplicate_id');
  if (pids.some((x) => retiredPrompts.has(x))) throw validation('prompts', 'prompt_retired');
  // security review #5: an ordering question needs at least 3 items (2 = a coin toss)
  if (type === 'ordering' && b.choices.length < QUIZ_LIMITS.orderingMin) throw validation('choices', 'ordering_count');
  // mcq_single is read with mcq_multi's shape so that two correct choices answer `one_correct` (P1's code)
  const parsed = questionAnswerSchemaFor(type === 'mcq_single' ? 'mcq_multi' : type).safeParse(b.answer);
  if (!parsed.success) throw validation('answer', type === 'true_false' ? 'true_false_value' : type === 'mcq_single' || type === 'mcq_multi' ? 'correct' : 'shape');
  const key = parsed.data;
  if (NO_CHOICE_TYPES.has(type)) {
    if (b.choices.length) throw validation('choices', type === 'true_false' ? 'true_false_no_choices' : 'no_choices');
  } else if (b.choices.length < QUIZ_LIMITS.choicesMin || b.choices.length > QUIZ_LIMITS.choicesMax) {
    throw validation('choices', 'count');
  }
  if (type === 'mcq_single' || type === 'mcq_multi') {
    const correct = [...new Set((key as { correct: string[] }).correct)];
    if (correct.some((c) => !ids.includes(c))) throw validation('answer', 'unknown_choice');
    if (type === 'mcq_single' && correct.length !== 1) throw validation('answer', 'one_correct');
    if (b.choices.every((c) => c.pinned)) throw validation('choices', 'all_pinned');
  }
  if (type === 'matching') {
    if (pids.length < 2 || pids.length > QUIZ_LIMITS.promptsMax) throw validation('prompts', 'count');
    const pairs = (key as { pairs: Record<string, string> }).pairs;
    if (Object.keys(pairs).length !== pids.length || pids.some((p) => !pairs[p])) throw validation('answer', 'every_prompt');
    if (Object.values(pairs).some((c) => !ids.includes(c))) throw validation('answer', 'unknown_choice');
  }
  if (type === 'ordering') {
    const order = (key as { order: string[] }).order;
    if (order.length !== ids.length || order.some((c) => !ids.includes(c))) throw validation('answer', 'order_all_items');
  }
  if (type === 'numeric') {
    const u = (key as { unit: { accepted: string[]; required: boolean } | null }).unit;
    if (u?.required && !u.accepted.some((x) => x.trim())) throw validation('answer', 'unit_accepted');
  }
  const essayGuide = type === 'essay' ? ((key as { guide: unknown }).guide ?? null) : null;
  const docs = await assertContents(conn, [
    { field: 'stem', doc: b.stem, kind: 'stem' },
    ...b.choices.map((c, i) => ({ field: `choices.${i}.doc`, doc: c.doc, kind: 'choice' as const })),
    ...promptsIn.map((p, i) => ({ field: `prompts.${i}.doc`, doc: p.doc, kind: 'choice' as const })),
    { field: 'answer.guide', doc: essayGuide, kind: 'explanation', optional: true },
    { field: 'explanation', doc: b.explanation, kind: 'explanation', optional: true },
  ]);
  const stem = docs[0]!;
  const blanks = lrnDocBlanks(stem);
  if (type !== 'cloze' && blanks.length) throw validation('stem', 'blank_cloze_only');
  const pinnable = PINNED_TYPES.has(type);
  const choices: LrnQuestionChoice[] = b.choices.map((c, i) => ({ id: c.id, doc: docs[i + 1]!, pinned: pinnable ? c.pinned : false }));
  const prompts: LrnQuestionPrompt[] | null = type === 'matching' ? promptsIn.map((p, i) => ({ id: p.id, doc: docs[1 + b.choices.length + i]! })) : null;
  const guide = docs[docs.length - 2] ?? null;
  const explanation = docs[docs.length - 1] ?? null;
  let answer: AnyQuestionAnswer;
  switch (type) {
    case 'true_false': answer = { value: (key as { value: boolean }).value }; break;
    case 'mcq_single': case 'mcq_multi': answer = { correct: ids.filter((x) => (key as { correct: string[] }).correct.includes(x)) }; break;
    case 'numeric': {
      const k = key as Extract<QuestionAnswerP3, { numeric: unknown }>;
      const accepted = k.unit ? [...new Set(k.unit.accepted.map((x) => x.trim()).filter(Boolean))] : [];
      answer = { numeric: k.numeric.map((n) => ({ value: n.value, tolerance: n.tolerance, mode: n.mode })), unit: k.unit ? { accepted, required: k.unit.required } : null };
      break;
    }
    case 'short_text': {
      const k = key as Extract<QuestionAnswerP3, { texts: unknown }>;
      const texts = acceptedTexts(k.texts, k.match);
      if (!texts.length) throw validation('answer', 'texts');
      answer = { texts, match: k.match };
      break;
    }
    case 'cloze': {
      const k = (key as { blanks: Record<string, { texts: string[]; match: TextMatchMode }> }).blanks;
      const keyIds = Object.keys(k);
      if (!blanks.length) throw validation('stem', 'blanks_required');
      if (keyIds.length !== blanks.length || blanks.some((id) => !k[id])) throw validation('answer', 'blanks_mismatch');
      const out: Record<string, { texts: string[]; match: TextMatchMode }> = {};
      for (const id of blanks) {
        const texts = acceptedTexts(k[id]!.texts, k[id]!.match);
        if (!texts.length) throw validation(`answer.blanks.${id}`, 'texts');
        out[id] = { texts, match: k[id]!.match };
      }
      answer = { blanks: out };
      break;
    }
    case 'matching': {
      const pairs = (key as { pairs: Record<string, string> }).pairs;
      answer = { pairs: Object.fromEntries(pids.map((p) => [p, pairs[p]!])) };
      break;
    }
    case 'ordering': answer = { order: [...(key as { order: string[] }).order] }; break;
    case 'essay': answer = { manual: true, guide }; break;
  }
  const scoring: QuestionScoring = { mode: PROPORTIONAL_TYPES.has(type) ? (b.scoring?.mode ?? 'all_or_nothing') : 'all_or_nothing' };
  const points = Math.round(b.points * 100) / 100;
  // P1's hash is unchanged (no `prompts` key for a question without prompts): an unchanged P1 save stays «لم يتغير شيء»
  const hash = createHash('sha256').update(canonical({ type, stem, choices, ...(prompts ? { prompts } : {}), answer, explanation, points, scoring })).digest('hex');
  return { type, stem, choices, prompts, answer, explanation, points, scoring, hash, searchText: questionSearchText(stem, choices, prompts ?? []) };
}

/** The quizzes using any version of each question (draft items, or a publication's fixed items / pool candidates). */
export async function questionUsage(conn: TenantConn, questionIds: readonly number[]): Promise<Map<number, number>> {
  if (!questionIds.length) return new Map();
  const r = await conn.execute(sql`
    with v as (select id, question_id from lrn_question_versions where question_id = any(${pgArray(questionIds)}::int[])),
    uses as (
      select i.question_id, i.quiz_id from lrn_quiz_items i where i.question_id = any(${pgArray(questionIds)}::int[])
      union
      select v.question_id, p.quiz_id from lrn_quiz_publications p
        cross join lateral jsonb_array_elements(p.items) it
        join v on v.id = (it->>'qv')::int or (it ? 'candidates' and (it->'candidates') @> to_jsonb(v.id))
    )
    select question_id as id, count(distinct quiz_id)::int as n from uses group by question_id`);
  return new Map((r.rows as { id: number; n: number }[]).map((x) => [Number(x.id), Number(x.n)]));
}

@Injectable()
export class LearningQuestionsService {
  /* ---------------------------------------------------------------- banks */

  private bankDto(b: BankRow & { teacherName: string | null; questionCount: number }): LrnBankDto {
    return {
      id: b.id, title: b.title as L, teacher: b.teacherId ? { id: b.teacherId, name: b.teacherName ?? '' } : null, subjectId: b.subjectId, gradeId: b.gradeId,
      shared: b.shared, archived: !!b.archivedAt, questionCount: b.questionCount,
    };
  }

  private bankRows(where: SQL): SQL {
    const name = ctx().lang === 'en' ? sql`coalesce(t.name_en, t.name_ar)` : sql`t.name_ar`;
    return sql`
      select b.id, b.title, b.teacher_id as "teacherId", b.subject_id as "subjectId", b.grade_id as "gradeId", b.shared, b.archived_at as "archivedAt",
        ${name} as "teacherName", (select count(*)::int from lrn_questions q where q.bank_id = b.id and q.status <> 'retired') as "questionCount"
      from lrn_banks b left join teachers t on t.id = b.teacher_id where ${where}`;
  }

  /** The bank (404 outside the scope: another teacher's private bank). `use` = read and draw (own or shared). */
  async bank(conn: TenantConn, s: AuthorScope, id: number): Promise<BankRow> {
    const [b] = await conn.select().from(lrnBanks).where(eq(lrnBanks.id, id)).limit(1);
    if (!b || (!canRead(s, b.teacherId) && !b.shared)) throw learnError('learn_item_not_found');
    return b;
  }

  /** GET LEARNING_PATHS.banks (own + shared for a teacher-limited user; archived last). */
  async listBanks(): Promise<LrnBankDto[]> {
    const s = authorScope();
    const list = await rows<BankRow & { teacherName: string | null; questionCount: number }>(tdb(), sql`
      ${this.bankRows(s.limited ? sql`(b.teacher_id = ${s.teacherId} or b.shared)` : sql`true`)} order by (b.archived_at is not null), b.id desc`);
    return list.map((b) => this.bankDto(b));
  }

  private async bankDtoOf(conn: TenantConn, id: number): Promise<LrnBankDto> {
    const b = await one<BankRow & { teacherName: string | null; questionCount: number }>(conn, this.bankRows(sql`b.id = ${id}`));
    if (!b) throw learnError('learn_item_not_found');
    return this.bankDto(b);
  }

  /** POST LEARNING_PATHS.banks */
  async createBank(b: BankWriteBody): Promise<LrnBankDto> {
    const s = authorScope();
    if (!b.title) throw validation('title', 'required');
    const owner = ownerForNew(s, b.teacherId);
    return runInTx(async (tx) => {
      const [row] = await tx.insert(lrnBanks).values({
        title: b.title!, teacherId: owner, subjectId: b.subjectId ?? null, gradeId: b.gradeId ?? null, shared: b.shared ?? false, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnBanks.id });
      return this.bankDtoOf(tx, row!.id);
    });
  }

  /** PATCH LEARNING_PATHS.bank(id): only its owner (or a manager); a shared bank is read-only to the others. */
  async patchBank(id: number, b: BankWriteBody): Promise<LrnBankDto> {
    const s = authorScope();
    return runInTx(async (tx) => {
      const [bank] = await tx.select().from(lrnBanks).where(eq(lrnBanks.id, id)).for('update');
      if (!bank || (!canRead(s, bank.teacherId) && !bank.shared)) throw learnError('learn_item_not_found');
      assertWrite(s, bank.teacherId);
      const set: Partial<typeof lrnBanks.$inferInsert> = {};
      if (b.title) set.title = b.title;
      if (b.subjectId !== undefined) set.subjectId = b.subjectId;
      if (b.gradeId !== undefined) set.gradeId = b.gradeId;
      if (b.shared !== undefined) set.shared = b.shared;
      if (b.archived !== undefined) set.archivedAt = b.archived ? now : null;
      if (b.teacherId !== undefined && b.teacherId !== bank.teacherId) {
        if (s.limited || (b.teacherId === null && !s.manage)) throw learnError('learn_manage_only');
        set.teacherId = b.teacherId;
        await tx.execute(sql`update lrn_questions set teacher_id = ${b.teacherId} where bank_id = ${id}`);
      }
      await tx.update(lrnBanks).set({ ...set, updatedAt: now, updatedBy: s.userId }).where(eq(lrnBanks.id, id));
      return this.bankDtoOf(tx, id);
    });
  }

  /* ---------------------------------------------------------------- questions: reads */

  /** GET LEARNING_PATHS.questions — 60 a page, newest first (`before` = the last id). */
  async list(q: QuestionListQuery): Promise<LrnQuestionListResponse> {
    const s = authorScope();
    const conn = tdb();
    const term = q.q ? normalizeArabic(q.q) : null;
    const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = sql.join([
      s.limited ? sql`(b.teacher_id = ${s.teacherId} or b.shared)` : sql`true`,
      q.bankId ? sql`q.bank_id = ${q.bankId}` : sql`true`,
      q.type ? sql`q.type = ${q.type}` : sql`true`,
      q.tags?.length ? sql`q.tags && ${pgArray(q.tags)}::text[]` : sql`true`,
      q.difficulty?.length ? sql`q.difficulty = any(${pgArray(q.difficulty)}::int[])` : sql`true`,
      q.gradeId ? sql`q.grade_id = ${q.gradeId}` : sql`true`,
      q.subjectId ? sql`q.subject_id = ${q.subjectId}` : sql`true`,
      q.unit ? sql`q.unit_label = ${q.unit}` : sql`true`,
      q.status ? sql`q.status = ${q.status}` : sql`true`,
      like ? sql`q.search_text ilike ${like}` : sql`true`,
      q.before ? sql`q.id < ${q.before}` : sql`true`,
    ], sql` and `);
    const list = await rows<{ id: number; bankId: number; type: AnyQuestionType; status: QuestionStatus; difficulty: number | null; tags: string[]; unitLabel: string | null; lessonLabel: string | null; stem: LrnDoc; versionNo: number; updatedAt: Date }>(conn, sql`
      select q.id, q.bank_id as "bankId", q.type, q.status, q.difficulty, q.tags, q.unit_label as "unitLabel", q.lesson_label as "lessonLabel",
        v.stem, v.version_no as "versionNo", q.updated_at as "updatedAt"
      from lrn_questions q join lrn_banks b on b.id = q.bank_id join lrn_question_versions v on v.id = q.current_version_id
      where ${where}
      order by q.id desc limit ${QUIZ_LIMITS.questionsPage + 1}`);
    const page = list.slice(0, QUIZ_LIMITS.questionsPage);
    const usage = await questionUsage(conn, page.map((r) => r.id));
    const out: LrnQuestionRow[] = page.map((r) => ({
      id: r.id, bankId: r.bankId, type: r.type, status: r.status, difficulty: r.difficulty, tags: r.tags, unitLabel: r.unitLabel, lessonLabel: r.lessonLabel,
      stemPreview: docPreview(r.stem), versionNo: r.versionNo, usedBy: usage.get(r.id) ?? 0, updatedAt: iso(r.updatedAt),
    }));
    return { rows: out, next: list.length > QUIZ_LIMITS.questionsPage ? page[page.length - 1]!.id : null };
  }

  /** The question (404 outside the scope) and its bank. */
  async loadQuestion(conn: TenantConn, s: AuthorScope, id: number, o: { forUpdate?: boolean } = {}): Promise<{ q: typeof lrnQuestions.$inferSelect; bank: BankRow }> {
    const base = conn.select().from(lrnQuestions).where(eq(lrnQuestions.id, id)).limit(1);
    const [q] = o.forUpdate ? await base.for('update') : await base;
    if (!q) throw learnError('learn_item_not_found');
    const bank = await this.bank(conn, s, q.bankId);
    return { q, bank };
  }

  /** GET LEARNING_PATHS.question(id): the current version, the history, usedBy, docMedia. */
  async get(id: number, conn: TenantConn = tdb()): Promise<LrnQuestionDto> {
    const s = authorScope();
    const { q } = await this.loadQuestion(conn, s, id);
    const versions = await conn.select().from(lrnQuestionVersions).where(eq(lrnQuestionVersions.questionId, id)).orderBy(lrnQuestionVersions.versionNo);
    const cur = versions.find((v) => v.id === q.currentVersionId) ?? versions[versions.length - 1]!;
    const usage = await questionUsage(conn, [id]);
    const guide = 'manual' in cur.answer ? cur.answer.guide : null;
    return {
      docMedia: await docMediaFor(conn, [cur.stem, ...cur.choices.map((c) => c.doc), ...(cur.prompts ?? []).map((p) => p.doc), guide, cur.explanation]),
      id: q.id, bankId: q.bankId, type: q.type, status: q.status, gradeId: q.gradeId, subjectId: q.subjectId, unitLabel: q.unitLabel, lessonLabel: q.lessonLabel,
      tags: q.tags, difficulty: q.difficulty,
      current: {
        id: cur.id, versionNo: cur.versionNo, stem: cur.stem, choices: cur.choices, ...(cur.prompts ? { prompts: cur.prompts } : {}), answer: cur.answer,
        explanation: cur.explanation ?? null, points: cur.points, scoring: cur.scoring, createdAt: iso(cur.createdAt),
      },
      history: versions.map((v) => ({ id: v.id, versionNo: v.versionNo, createdAt: iso(v.createdAt) })).reverse(),
      usedBy: usage.get(id) ?? 0,
    };
  }

  /** An ACTIVE question of the same bank with the same search text (other than `except`). */
  async duplicateOf(conn: TenantConn, bankId: number, searchText: string, except?: number): Promise<number | null> {
    if (!searchText) return null;
    const d = await one<{ id: number }>(conn, sql`
      select id from lrn_questions where bank_id = ${bankId} and status = 'active' and search_text = ${searchText}
        ${except ? sql`and id <> ${except}` : sql``} order by id limit 1`);
    return d?.id ?? null;
  }

  /* ---------------------------------------------------------------- questions: writes */

  /** The bank a write goes to: this scope's to write (a shared bank of another teacher is read-only). */
  async writableBank(conn: TenantConn, s: AuthorScope, bankId: number): Promise<BankRow> {
    const bank = await this.bank(conn, s, bankId);
    assertWrite(s, bank.teacherId);
    if (bank.archivedAt) throw validation('bankId', 'archived');
    return bank;
  }

  /** Insert one checked question (+ version 1) in `tx` (the import writer shares it). */
  async insertQuestion(tx: TenantConn, s: AuthorScope, bank: BankRow, meta: Pick<QuestionWriteBody, 'gradeId' | 'subjectId' | 'unitLabel' | 'lessonLabel' | 'tags' | 'difficulty'>, c: CheckedQuestion): Promise<number> {
    const [q] = await tx.insert(lrnQuestions).values({
      bankId: bank.id, type: c.type, gradeId: meta.gradeId ?? bank.gradeId ?? null, subjectId: meta.subjectId ?? bank.subjectId ?? null,
      unitLabel: meta.unitLabel || null, lessonLabel: meta.lessonLabel || null, tags: meta.tags ?? [], difficulty: meta.difficulty ?? null, status: 'active',
      searchText: c.searchText, teacherId: bank.teacherId, createdBy: s.userId, updatedBy: s.userId,
    }).returning({ id: lrnQuestions.id });
    const [v] = await tx.insert(lrnQuestionVersions).values({
      questionId: q!.id, versionNo: 1, stem: c.stem, choices: c.choices, prompts: c.prompts, answer: c.answer, explanation: c.explanation, points: c.points,
      scoring: c.scoring, hash: c.hash, createdBy: s.userId,
    }).returning({ id: lrnQuestionVersions.id });
    await tx.update(lrnQuestions).set({ currentVersionId: v!.id }).where(eq(lrnQuestions.id, q!.id));
    return q!.id;
  }

  /** POST LEARNING_PATHS.questions — a question and its version 1. */
  async create(b: QuestionWriteBody): Promise<LrnQuestionSaveResponse> {
    const s = authorScope();
    const { id, dup } = await runInTx(async (tx) => {
      const bank = await this.writableBank(tx, s, b.bankId);
      const c = await checkQuestion(tx, b);
      const dupOf = await this.duplicateOf(tx, bank.id, c.searchText);
      return { id: await this.insertQuestion(tx, s, bank, b, c), dup: dupOf };
    });
    const question = await this.get(id);
    return { question, usedBy: 0, duplicateOf: dup };
  }

  /** PATCH LEARNING_PATHS.question(id) — a new version when the content changed (else the metadata only). */
  async patch(id: number, b: QuestionWriteBody): Promise<LrnQuestionSaveResponse> {
    const s = authorScope();
    const dup = await runInTx(async (tx) => {
      const { q, bank } = await this.loadQuestion(tx, s, id, { forUpdate: true });
      assertWrite(s, bank.teacherId);
      if (b.type !== q.type) throw validation('type', 'immutable');
      const target = b.bankId === q.bankId ? bank : await this.writableBank(tx, s, b.bankId);
      const versions = await tx.select().from(lrnQuestionVersions).where(eq(lrnQuestionVersions.questionId, id)).orderBy(lrnQuestionVersions.versionNo);
      const latest = versions[versions.length - 1]!;
      const latestIds = new Set(latest.choices.map((c) => c.id));
      const retired = new Set(versions.flatMap((v) => v.choices.map((c) => c.id)).filter((x) => !latestIds.has(x)));
      const latestPrompts = new Set((latest.prompts ?? []).map((p) => p.id));
      const retiredPrompts = new Set(versions.flatMap((v) => (v.prompts ?? []).map((p) => p.id)).filter((x) => !latestPrompts.has(x)));
      const c = await checkQuestion(tx, b, retired, retiredPrompts);
      let currentVersionId = q.currentVersionId;
      if (c.hash !== latest.hash) {
        const [v] = await tx.insert(lrnQuestionVersions).values({
          questionId: id, versionNo: latest.versionNo + 1, stem: c.stem, choices: c.choices, prompts: c.prompts, answer: c.answer, explanation: c.explanation,
          points: c.points, scoring: c.scoring, hash: c.hash, createdBy: s.userId,
        }).returning({ id: lrnQuestionVersions.id });
        currentVersionId = v!.id;
      }
      await tx.update(lrnQuestions).set({
        bankId: target.id, teacherId: target.teacherId, gradeId: b.gradeId !== undefined ? b.gradeId : q.gradeId, subjectId: b.subjectId !== undefined ? b.subjectId : q.subjectId,
        unitLabel: b.unitLabel !== undefined ? (b.unitLabel || null) : q.unitLabel, lessonLabel: b.lessonLabel !== undefined ? (b.lessonLabel || null) : q.lessonLabel,
        tags: b.tags ?? q.tags, difficulty: b.difficulty !== undefined ? b.difficulty : q.difficulty, searchText: c.searchText, currentVersionId,
        updatedAt: now, updatedBy: s.userId,
      }).where(eq(lrnQuestions.id, id));
      return this.duplicateOf(tx, target.id, c.searchText, id);
    });
    const question = await this.get(id);
    return { question, usedBy: question.usedBy, duplicateOf: dup };
  }

  /** POST LEARNING_PATHS.questionAction(id, 'retire' | 'activate') */
  async setStatus(id: number, status: 'retired' | 'active'): Promise<LrnQuestionDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const { bank } = await this.loadQuestion(tx, s, id, { forUpdate: true });
      assertWrite(s, bank.teacherId);
      await tx.update(lrnQuestions).set({ status, updatedAt: now, updatedBy: s.userId }).where(and(eq(lrnQuestions.id, id)));
    });
    return this.get(id);
  }

}
