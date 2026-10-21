/**
 * «بنك الأسئلة» — banks and versioned questions (L-Q1; docs/PHASE9-LMS-PLAN.md §8.1–§8.2; @ecms/shared learning/quiz.ts).
 *
 * - BANKS belong to a teacher (or the center: teacher_id null, learning:manage); `shared` lets the center's other
 *   teachers READ them and draw from them in their quizzes (never write). A teacher-limited user lists their own banks and
 *   the shared ones; another teacher's private bank (or a question in it) is 404 learn_item_not_found.
 * - QUESTIONS have a stable id; every content change writes a NEW IMMUTABLE VERSION (`version_no + 1`; the table's
 *   trigger refuses any UPDATE of a version) and moves `current_version_id` (a deferred FK). A PATCH whose content is the
 *   same (sha256 of the canonical JSON = `hash`) changes only the question's metadata. Choice ids (c1 … c10) are stable:
 *   an id retired in an earlier version is never reused (regrade, P2, compares by id). Per type: mcq_single 2–10 choices,
 *   exactly one correct; mcq_multi 2–10, at least one correct; true_false no choices and `{value}`; points 0 < p ≤ 100
 *   (2 decimals). Every document (stem, each choice, explanation) passes the content check (KaTeX, live images).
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
  docPreview, docText, normalizeArabic, QUIZ_LIMITS,
  type L, type LrnBankDto, type LrnDoc, type LrnQuestionChoice, type LrnQuestionDto, type LrnQuestionListResponse, type LrnQuestionRow,
  type LrnQuestionSaveResponse, type QuestionAnswer, type QuestionScoring, type QuestionStatus, type QuestionType,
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

/** The search text of a question (normalized Arabic; formulas as their LaTeX). */
export function questionSearchText(stem: LrnDoc, choices: readonly { doc: LrnDoc }[]): string {
  return normalizeArabic([docText(stem), ...choices.map((c) => docText(c.doc))].join(' ').replace(/\s+/g, ' ').trim()).slice(0, 20_000);
}

/** The validated content of one question write (everything a version holds). */
export interface CheckedQuestion {
  type: QuestionType;
  stem: LrnDoc;
  choices: LrnQuestionChoice[];
  answer: QuestionAnswer;
  explanation: LrnDoc | null;
  points: number;
  scoring: QuestionScoring;
  hash: string;
  searchText: string;
}

/**
 * The rules of a question's content (per type, ids, the key) and its documents' content check. `retiredIds` = choice ids
 * of earlier versions no longer in the latest one (never reused).
 */
export async function checkQuestion(conn: TenantConn, b: Pick<QuestionWriteBody, 'type' | 'stem' | 'choices' | 'answer' | 'explanation' | 'points' | 'scoring'>, retiredIds: ReadonlySet<string> = new Set()): Promise<CheckedQuestion> {
  const ids = b.choices.map((c) => c.id);
  if (new Set(ids).size !== ids.length) throw validation('choices', 'duplicate_id');
  const retired = ids.find((x) => retiredIds.has(x));
  if (retired) throw validation('choices', 'choice_retired');
  if (b.type === 'true_false') {
    if (b.choices.length) throw validation('choices', 'true_false_no_choices');
    if (!('value' in b.answer)) throw validation('answer', 'true_false_value');
  } else {
    if (b.choices.length < QUIZ_LIMITS.choicesMin || b.choices.length > QUIZ_LIMITS.choicesMax) throw validation('choices', 'count');
    if (!('correct' in b.answer)) throw validation('answer', 'correct');
    const correct = [...new Set(b.answer.correct)];
    if (correct.some((c) => !ids.includes(c))) throw validation('answer', 'unknown_choice');
    if (b.type === 'mcq_single' && correct.length !== 1) throw validation('answer', 'one_correct');
    if (b.choices.every((c) => c.pinned)) throw validation('choices', 'all_pinned');
  }
  const docs = await assertContents(conn, [
    { field: 'stem', doc: b.stem, kind: 'stem' },
    ...b.choices.map((c, i) => ({ field: `choices.${i}.doc`, doc: c.doc, kind: 'choice' as const })),
    { field: 'explanation', doc: b.explanation, kind: 'explanation', optional: true },
  ]);
  const stem = docs[0]!;
  const choices: LrnQuestionChoice[] = b.choices.map((c, i) => ({ id: c.id, doc: docs[i + 1]!, pinned: c.pinned }));
  const explanation = docs[docs.length - 1] ?? null;
  const answer: QuestionAnswer = 'value' in b.answer ? { value: b.answer.value } : { correct: ids.filter((x) => (b.answer as { correct: string[] }).correct.includes(x)) };
  const scoring: QuestionScoring = { mode: b.type === 'mcq_multi' ? (b.scoring?.mode ?? 'all_or_nothing') : 'all_or_nothing' };
  const points = Math.round(b.points * 100) / 100;
  const hash = createHash('sha256').update(canonical({ type: b.type, stem, choices, answer, explanation, points, scoring })).digest('hex');
  return { type: b.type, stem, choices, answer, explanation, points, scoring, hash, searchText: questionSearchText(stem, choices) };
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
    const list = await rows<{ id: number; bankId: number; type: QuestionType; status: QuestionStatus; difficulty: number | null; tags: string[]; unitLabel: string | null; lessonLabel: string | null; stem: LrnDoc; versionNo: number; updatedAt: Date }>(conn, sql`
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
    return {
      docMedia: await docMediaFor(conn, [cur.stem, ...cur.choices.map((c) => c.doc), cur.explanation]),
      id: q.id, bankId: q.bankId, type: q.type, status: q.status, gradeId: q.gradeId, subjectId: q.subjectId, unitLabel: q.unitLabel, lessonLabel: q.lessonLabel,
      tags: q.tags, difficulty: q.difficulty,
      current: {
        id: cur.id, versionNo: cur.versionNo, stem: cur.stem, choices: cur.choices, answer: cur.answer, explanation: cur.explanation ?? null, points: cur.points,
        scoring: cur.scoring, createdAt: iso(cur.createdAt),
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
      questionId: q!.id, versionNo: 1, stem: c.stem, choices: c.choices, answer: c.answer, explanation: c.explanation, points: c.points, scoring: c.scoring,
      hash: c.hash, createdBy: s.userId,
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
      const c = await checkQuestion(tx, b, retired);
      let currentVersionId = q.currentVersionId;
      if (c.hash !== latest.hash) {
        const [v] = await tx.insert(lrnQuestionVersions).values({
          questionId: id, versionNo: latest.versionNo + 1, stem: c.stem, choices: c.choices, answer: c.answer, explanation: c.explanation, points: c.points,
          scoring: c.scoring, hash: c.hash, createdBy: s.userId,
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
