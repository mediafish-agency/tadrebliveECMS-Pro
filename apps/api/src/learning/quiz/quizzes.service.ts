/**
 * «الاختبار الإلكتروني» — quizzes, pools, publications, the exams link and the print form (L-Q1; docs/PHASE9-LMS-PLAN.md
 * §8.3, §8.8, §8.9; @ecms/shared quiz.ts QuizSettingsSchema). The record rule is scope.ts' (a teacher-limited user's own
 * quizzes; a center-wide quiz — teacher_id null — learning:manage).
 *
 * - The quiz row is the DRAFT: its settings (QuizSettingsSchema, the §8.3 defaults; stored whole) and items (fixed
 *   questions — any readable, non-retired question; or pools over banks the author may draw from: own or shared).
 * - PUBLISH freezes an immutable lrn_quiz_publications row (trigger lrn_qp_immutable): every fixed item → its question's
 *   CURRENT version (the question must be active), every pool → the ids of its candidates' current versions at that
 *   moment (active questions matching the filters, minus the fixed items' questions), the settings, the total points;
 *   then the quiz points at it. A pool that could come up short is refused (422 learn_pool_too_small {poolIndex,
 *   candidates, count}): each pool must have its `count` plus every EARLIER overlapping pool's count (they may take
 *   from the same questions; layout.ts draws in item order). An ordering question of fewer than 3 items (saved before
 *   security review #5's rule) is refused as a fixed item (422 validation `ordering_too_few` at `items.<i>`) and never a
 *   pool's candidate; publications made before keep it (its items are shuffled uniformly, so the order shown tells
 *   nothing). Editing a published quiz edits the draft; the next publish
 *   makes version n + 1; attempts keep the publication they started on.
 * - CLOSE ends availability at once (no new attempt; those running finalize at their deadline); the review
 *   `full_after_close` opens. Publishing again reopens it.
 * - The print form (GET …/print?form=A|B&key=1): the live publication laid out with the fixed seed of the form
 *   (PRINT_FORM_SEEDS), choices lettered (أ ب ج … / A B C …), the answer key on request — staff only (learning:teach).
 */
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  ANSWER_LETTERS, docPreview, PRINT_FORM_SEEDS, QUIZ_LIMITS, QuizSettingsSchema,
  type AttemptLayoutItem, type LrnBubbleSheetDto, type AnyQuestionAnswer, type AnyQuestionType, type L, type LrnDoc, type LrnPrintQuizDto, type LrnQuestionPrompt, type LrnQuizDto, type LrnQuizItemDto,
  type LrnQuizPool, type LrnQuizRow, type QuestionScoring, type QuestionStatus, type QuizSettings,
} from '@ecms/shared';
import { can, ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnQuizItems, lrnQuizPublications, lrnQuizzes } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { actor } from '../../modules/billing/access.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { assertContent } from '../authoring/content-check.js';
import { assertRead, assertWrite, authorScope, canRead, ownerForNew, ownedFilter, quizReaderScope, type AuthorScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { docMediaFor } from '../media/doc-media.js';
import { linkQuizExams } from './exam-link.js';
import { buildLayout, publicationSize, type LayoutVersion, type PubItem } from './layout.js';
import { LearningQuestionsService } from './questions.service.js';
import type { PrintQuery, QuizExamsBody, QuizListQuery, QuizWriteBody } from './schemas.js';

type QuizRow = typeof lrnQuizzes.$inferSelect;
type ItemRow = typeof lrnQuizItems.$inferSelect;
const validation = (issues: { path: string; code: string }[]) => new UnprocessableEntityException({ code: 'validation', issues });
const now = sql`now()` as unknown as Date;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();

/** A stored settings object read with the defaults (a bad stored value never breaks a read: the defaults). */
export function readQuizSettings(stored: unknown): QuizSettings {
  const r = QuizSettingsSchema.safeParse(stored ?? {});
  return r.success ? r.data : QuizSettingsSchema.parse({});
}

/** The current versions of the active questions a pool matches (ordered by question id). */
export async function poolCandidates(conn: TenantConn, pool: LrnQuizPool, exclude: readonly number[] = []): Promise<{ qv: number; questionId: number; points: number }[]> {
  return rows(conn, sql`
    select q.current_version_id as qv, q.id as "questionId", v.points
    from lrn_questions q join lrn_banks b on b.id = q.bank_id join lrn_question_versions v on v.id = q.current_version_id
    where q.bank_id = any(${pgArray(pool.bankIds)}::int[]) and q.status = 'active' and b.archived_at is null
      ${pool.tags?.length ? sql`and q.tags && ${pgArray(pool.tags)}::text[]` : sql``}
      ${pool.difficulty?.length ? sql`and q.difficulty = any(${pgArray(pool.difficulty)}::int[])` : sql``}
      ${pool.gradeId ? sql`and q.grade_id = ${pool.gradeId}` : sql``}
      ${pool.subjectId ? sql`and q.subject_id = ${pool.subjectId}` : sql``}
      ${pool.unitLabel ? sql`and q.unit_label = ${pool.unitLabel}` : sql``}
      ${exclude.length ? sql`and q.id <> all(${pgArray([...exclude])}::int[])` : sql``}
      -- security review #5: an ordering question of fewer than 3 items (saved before the rule) never enters a pool
      and not (q.type = 'ordering' and jsonb_array_length(v.choices) < ${QUIZ_LIMITS.orderingMin})
    order by q.id`);
}

/** A version as the attempts, the review, the regrade and the print read it (layoutVersions). */
export type FullVersion = LayoutVersion & {
  stem: LrnDoc;
  choicesFull: { id: string; doc: LrnDoc; pinned: boolean }[];
  promptsFull: LrnQuestionPrompt[] | null;
  answer: AnyQuestionAnswer;
  explanation: LrnDoc | null;
  scoring: QuestionScoring;
  versionNo: number;
};

/** The versions a layout needs (type, choices, prompts, points, question, the key). */
export async function layoutVersions(conn: TenantConn, qvIds: readonly number[]): Promise<Map<number, FullVersion>> {
  if (!qvIds.length) return new Map();
  const list = await rows<{ id: number; questionId: number; versionNo: number; type: AnyQuestionType; choices: { id: string; doc: LrnDoc; pinned: boolean }[]; prompts: LrnQuestionPrompt[] | null; points: number; stem: LrnDoc; answer: AnyQuestionAnswer; explanation: LrnDoc | null; scoring: QuestionScoring }>(conn, sql`
    select v.id, v.question_id as "questionId", v.version_no as "versionNo", q.type, v.choices, v.prompts, v.points, v.stem, v.answer, v.explanation, v.scoring
    from lrn_question_versions v join lrn_questions q on q.id = v.question_id where v.id = any(${pgArray([...new Set(qvIds)])}::int[])`);
  return new Map(list.map((v) => [v.id, {
    ...v, choicesFull: v.choices, promptsFull: v.prompts ?? null, choices: v.choices.map((c) => ({ id: c.id, pinned: c.pinned })),
    prompts: v.prompts ? v.prompts.map((p) => ({ id: p.id })) : null, order: 'order' in v.answer ? v.answer.order : null,
  }]));
}

@Injectable()
export class LearningQuizzesService {
  constructor(private readonly questions: LearningQuestionsService) {}

  /* ---------------------------------------------------------------- reads */

  /** The quiz this scope may read (404 otherwise). */
  async loadQuiz(conn: TenantConn, s: AuthorScope, id: number, o: { forUpdate?: boolean } = {}): Promise<QuizRow> {
    const base = conn.select().from(lrnQuizzes).where(eq(lrnQuizzes.id, id)).limit(1);
    const [q] = o.forUpdate ? await base.for('update') : await base;
    if (!q) throw learnError('learn_item_not_found');
    assertRead(s, q.teacherId);
    return q;
  }

  private async itemsDto(conn: TenantConn, items: ItemRow[]): Promise<LrnQuizItemDto[]> {
    const qids = items.filter((i) => i.kind === 'question').map((i) => i.questionId!);
    const qs = qids.length ? await rows<{ id: number; type: AnyQuestionType; status: QuestionStatus; stem: LrnDoc }>(conn, sql`
      select q.id, q.type, q.status, v.stem from lrn_questions q join lrn_question_versions v on v.id = q.current_version_id where q.id = any(${pgArray(qids)}::int[])`) : [];
    const out: LrnQuizItemDto[] = [];
    for (const it of items) {
      if (it.kind === 'question') {
        const q = qs.find((x) => x.id === it.questionId);
        out.push({ kind: 'question', questionId: it.questionId!, points: it.points ?? null, type: q?.type ?? 'mcq_single', stemPreview: q ? docPreview(q.stem) : '', status: q?.status ?? 'retired' });
      } else {
        const pool = it.pool!;
        out.push({ kind: 'pool', pool, points: it.points ?? null, candidates: (await poolCandidates(conn, pool, qids)).length });
      }
    }
    return out;
  }

  /** GET LEARNING_PATHS.quiz(id) — an author's or a grader's (quizReaderScope; also the writes' answer) */
  async get(id: number, conn: TenantConn = tdb()): Promise<LrnQuizDto> {
    const s = quizReaderScope();
    const q = await this.loadQuiz(conn, s, id);
    const items = await conn.select().from(lrnQuizItems).where(eq(lrnQuizItems.quizId, id)).orderBy(lrnQuizItems.sort, lrnQuizItems.id);
    const pub = q.publicationId ? await one<{ id: number; versionNo: number; publishedAt: Date; totalPoints: number }>(conn, sql`
      select id, version_no as "versionNo", published_at as "publishedAt", total_points as "totalPoints" from lrn_quiz_publications where id = ${q.publicationId}`) : undefined;
    const links = await rows<{ examId: number; groupId: number; groupName: string; scaleTo: number | null }>(conn, sql`
      select l.exam_id as "examId", l.group_id as "groupId", g.name as "groupName", l.scale_to as "scaleTo"
      from lrn_exam_links l join groups g on g.id = l.group_id where l.quiz_id = ${id} order by g.name, l.id`);
    const teacher = q.teacherId ? await one<{ name: string }>(conn, sql`select ${ctx().lang === 'en' ? sql`coalesce(name_en, name_ar)` : sql`name_ar`} as name from teachers where id = ${q.teacherId}`) : undefined;
    const attempts = await one<{ n: number }>(conn, sql`select count(*)::int as n from lrn_attempts where quiz_id = ${id}`);
    return {
      docMedia: await docMediaFor(conn, [q.instructions]),
      id: q.id, courseId: q.courseId, teacher: q.teacherId ? { id: q.teacherId, name: teacher?.name ?? '' } : null, title: q.title as L, instructions: q.instructions ?? null,
      status: q.status, settings: readQuizSettings(q.settings), items: await this.itemsDto(conn, items),
      publication: pub ? { id: pub.id, versionNo: pub.versionNo, publishedAt: iso(pub.publishedAt), totalPoints: pub.totalPoints } : null,
      examLinks: links, attempts: attempts?.n ?? 0, rowVersion: q.rowVersion,
    };
  }

  /** GET LEARNING_PATHS.quizzes ?status&courseId — an author's or a grader's (quizReaderScope) */
  async list(q: QuizListQuery): Promise<LrnQuizRow[]> {
    const s = quizReaderScope();
    const name = ctx().lang === 'en' ? sql`coalesce(t.name_en, t.name_ar)` : sql`t.name_ar`;
    const list = await rows<{ id: number; title: L; status: LrnQuizRow['status']; courseId: number | null; teacherId: number | null; teacherName: string | null; items: number; attempts: number; publishedAt: Date | null }>(tdb(), sql`
      select z.id, z.title, z.status, z.course_id as "courseId", z.teacher_id as "teacherId", ${name} as "teacherName",
        (select count(*)::int from lrn_quiz_items i where i.quiz_id = z.id) as items,
        (select count(*)::int from lrn_attempts a where a.quiz_id = z.id) as attempts,
        (select p.published_at from lrn_quiz_publications p where p.id = z.publication_id) as "publishedAt"
      from lrn_quizzes z left join teachers t on t.id = z.teacher_id
      where ${ownedFilter(s, sql`z.teacher_id`)} and ${q.status ? sql`z.status = ${q.status}` : sql`z.status <> 'archived'`}
        ${q.courseId ? sql`and z.course_id = ${q.courseId}` : sql``}
      order by z.id desc limit 500`);
    return list.map((z) => ({
      id: z.id, title: z.title, status: z.status, courseId: z.courseId, teacher: z.teacherId ? { id: z.teacherId, name: z.teacherName ?? '' } : null,
      items: z.items, attempts: z.attempts, publishedAt: z.publishedAt ? iso(z.publishedAt) : null,
    }));
  }

  /* ---------------------------------------------------------------- writes */

  /** The merged, checked settings (422 validation with the setting's path). */
  private settingsOf(current: unknown, patch: Record<string, unknown> | undefined): QuizSettings {
    const merged = { ...readQuizSettings(current), ...(patch ?? {}) };
    const r = QuizSettingsSchema.safeParse(merged);
    if (!r.success) throw validation(r.error.issues.map((i) => ({ path: `settings.${i.path.join('.')}`, code: i.message })));
    return r.data;
  }

  /** Items this scope may use: readable non-retired questions; pools over banks it may draw from. */
  private async checkItems(conn: TenantConn, s: AuthorScope, items: NonNullable<QuizWriteBody['items']>): Promise<void> {
    const seen = new Set<number>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.kind === 'question') {
        if (seen.has(it.questionId)) throw validation([{ path: `items.${i}`, code: 'duplicate_question' }]);
        seen.add(it.questionId);
        const { q } = await this.questions.loadQuestion(conn, s, it.questionId);
        if (q.status === 'retired') throw validation([{ path: `items.${i}`, code: 'question_retired' }]);
      } else {
        for (const b of it.pool.bankIds) await this.questions.bank(conn, s, b);
      }
    }
  }

  private async writeItems(tx: TenantConn, quizId: number, items: NonNullable<QuizWriteBody['items']>): Promise<void> {
    await tx.delete(lrnQuizItems).where(eq(lrnQuizItems.quizId, quizId));
    if (!items.length) return;
    await tx.insert(lrnQuizItems).values(items.map((it, i) => (it.kind === 'question'
      ? { quizId, sort: i, kind: 'question' as const, questionId: it.questionId, points: it.points ?? null }
      : { quizId, sort: i, kind: 'pool' as const, pool: it.pool, points: it.points ?? null })));
  }

  private async assertCourse(conn: TenantConn, s: AuthorScope, courseId: number | null | undefined): Promise<void> {
    if (!courseId) return;
    const c = await one<{ teacherId: number | null }>(conn, sql`select teacher_id as "teacherId" from lrn_courses where id = ${courseId}`);
    if (!c || !canRead(s, c.teacherId)) throw learnError('learn_item_not_found');
  }

  /** POST LEARNING_PATHS.quizzes */
  async create(b: QuizWriteBody): Promise<LrnQuizDto> {
    const s = authorScope();
    if (!b.title) throw validation([{ path: 'title', code: 'required' }]);
    const owner = ownerForNew(s, b.teacherId);
    const id = await runInTx(async (tx) => {
      await this.assertCourse(tx, s, b.courseId);
      const settings = this.settingsOf({}, b.settings);
      const instructions = await assertContent(tx, b.instructions, 'instructions', 'instructions');
      if (b.items) await this.checkItems(tx, s, b.items);
      const [row] = await tx.insert(lrnQuizzes).values({
        courseId: b.courseId ?? null, teacherId: owner, title: b.title!, instructions, settings, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnQuizzes.id });
      if (b.items) await this.writeItems(tx, row!.id, b.items);
      return row!.id;
    });
    return this.get(id);
  }

  /** PATCH LEARNING_PATHS.quiz(id) — the draft (a published quiz keeps its publication until the next publish). */
  async patch(id: number, b: QuizWriteBody): Promise<LrnQuizDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const q = await this.loadQuiz(tx, s, id, { forUpdate: true });
      assertWrite(s, q.teacherId);
      if (b.rowVersion === undefined) throw validation([{ path: 'rowVersion', code: 'required' }]);
      if (b.rowVersion !== q.rowVersion) throw learnError('learn_stale', { current: q.rowVersion });
      const set: Partial<typeof lrnQuizzes.$inferInsert> = {};
      if (b.title) set.title = b.title;
      if (b.courseId !== undefined) {
        await this.assertCourse(tx, s, b.courseId);
        set.courseId = b.courseId;
      }
      if (b.teacherId !== undefined && b.teacherId !== q.teacherId) {
        if (s.limited || (b.teacherId === null && !s.manage)) throw learnError('learn_manage_only');
        set.teacherId = b.teacherId;
      }
      if (b.instructions !== undefined) set.instructions = await assertContent(tx, b.instructions, 'instructions', 'instructions');
      if (b.settings) set.settings = this.settingsOf(q.settings, b.settings);
      if (b.items) {
        await this.checkItems(tx, s, b.items);
        await this.writeItems(tx, id, b.items);
      }
      await tx.update(lrnQuizzes).set({ ...set, rowVersion: q.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnQuizzes.id, id));
    });
    return this.get(id);
  }

  /**
   * Freeze the draft: fixed items → current versions (active questions), pools → candidate versions (refused when one
   * could come up short), the total and the settings.
   */
  async freeze(conn: TenantConn, s: AuthorScope, q: QuizRow): Promise<{ items: PubItem[]; totalPoints: number; settings: QuizSettings }> {
    const settings = readQuizSettings(q.settings);
    const items = await conn.select().from(lrnQuizItems).where(eq(lrnQuizItems.quizId, q.id)).orderBy(lrnQuizItems.sort, lrnQuizItems.id);
    if (!items.length) throw validation([{ path: 'items', code: 'empty' }]);
    const fixedIds = items.filter((i) => i.kind === 'question').map((i) => i.questionId!);
    const fixed = fixedIds.length ? await rows<{ id: number; status: QuestionStatus; qv: number; points: number; type: AnyQuestionType; items: number }>(conn, sql`
      select q.id, q.status, q.current_version_id as qv, v.points, q.type, jsonb_array_length(v.choices)::int as items
      from lrn_questions q join lrn_question_versions v on v.id = q.current_version_id
      where q.id = any(${pgArray(fixedIds)}::int[])`) : [];
    const out: PubItem[] = [];
    const earlier: { set: Set<number>; count: number }[] = [];
    let total = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.kind === 'question') {
        const f = fixed.find((x) => x.id === it.questionId);
        if (!f || f.status !== 'active') throw validation([{ path: `items.${i}`, code: f ? 'question_not_active' : 'question_missing' }]);
        // security review #5: an ordering question of fewer than 3 items (saved before the rule) is not published
        if (f.type === 'ordering' && Number(f.items) < QUIZ_LIMITS.orderingMin) throw validation([{ path: `items.${i}`, code: 'ordering_too_few' }]);
        await this.questions.loadQuestion(conn, s, f.id);
        const pts = it.points ?? f.points;
        out.push({ kind: 'question', qv: f.qv, points: pts });
        total += pts;
        continue;
      }
      const pool = it.pool!;
      for (const b of pool.bankIds) await this.questions.bank(conn, s, b);
      const cands = await poolCandidates(conn, pool, fixedIds);
      const set = new Set(cands.map((c) => c.questionId));
      const reserved = earlier.filter((e) => [...e.set].some((x) => set.has(x))).reduce((n, e) => n + e.count, 0);
      if (cands.length < pool.count + reserved) throw learnError('learn_pool_too_small', { poolIndex: i, candidates: cands.length - reserved, count: pool.count });
      earlier.push({ set, count: pool.count });
      out.push({ kind: 'pool', candidates: cands.map((c) => c.qv), count: pool.count, points: it.points ?? null });
      const each = it.points ?? round2(cands.reduce((n, c) => n + c.points, 0) / cands.length);
      total += each * pool.count;
    }
    return { items: out, totalPoints: round2(total), settings };
  }

  /** POST LEARNING_PATHS.quizPublish(id) */
  async publish(id: number): Promise<LrnQuizDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const q = await this.loadQuiz(tx, s, id, { forUpdate: true });
      assertWrite(s, q.teacherId);
      const frozen = await this.freeze(tx, s, q);
      const n = await one<{ n: number }>(tx, sql`select coalesce(max(version_no), 0)::int as n from lrn_quiz_publications where quiz_id = ${id}`);
      const [pub] = await tx.insert(lrnQuizPublications).values({
        quizId: id, versionNo: (n?.n ?? 0) + 1, items: frozen.items, totalPoints: frozen.totalPoints, settings: frozen.settings, publishedBy: s.userId,
      }).returning({ id: lrnQuizPublications.id });
      await tx.update(lrnQuizzes).set({ status: 'published', publicationId: pub!.id, rowVersion: q.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnQuizzes.id, id));
    });
    return this.get(id);
  }

  /** POST LEARNING_PATHS.quizClose(id) */
  async close(id: number): Promise<LrnQuizDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const q = await this.loadQuiz(tx, s, id, { forUpdate: true });
      assertWrite(s, q.teacherId);
      if (q.status !== 'published') throw validation([{ path: 'status', code: 'not_published' }]);
      await tx.update(lrnQuizzes).set({ status: 'closed', rowVersion: q.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnQuizzes.id, id));
      // running attempts keep their own deadline; one without a deadline ends now (+ its grace): the sweeper finalizes it
      await tx.execute(sql`update lrn_attempts set deadline_at = now() where quiz_id = ${id} and status = 'in_progress' and deadline_at is null`);
    });
    return this.get(id);
  }

  /** PUT LEARNING_PATHS.quizExams(id) — learning:teach + exam:create (403 learn_exam_link_forbidden otherwise). */
  async setExams(id: number, b: QuizExamsBody): Promise<LrnQuizDto> {
    const s = authorScope();
    if (!can('exam:create')) throw learnError('learn_exam_link_forbidden');
    await runInTx(async (tx) => {
      const q = await this.loadQuiz(tx, s, id, { forUpdate: true });
      assertWrite(s, q.teacherId);
      const settings = readQuizSettings(q.settings);
      let total: number;
      if (q.publicationId) total = (await one<{ t: number }>(tx, sql`select total_points as t from lrn_quiz_publications where id = ${q.publicationId}`))?.t ?? 0;
      else total = (await this.freeze(tx, s, q).catch(() => ({ totalPoints: 0 }))).totalPoints;
      await linkQuizExams(tx, { id, title: (q.title as L).ar, availableUntil: settings.availableUntil }, b.groupIds, b.scaleTo, total, s.limited ? s.teacherId : null, actor());
    });
    return this.get(id);
  }

  /**
   * GET LEARNING_PATHS.quizPrint(id) ?form&key&sheet — the live publication (else the draft, frozen on the fly). L-T:
   * matching prints its prompts numbered and its options lettered; ordering its items lettered; numeric / short_text /
   * cloze / essay print answer space; the key of a P3 item is short text (printKey). Q2: `sheet=1` adds the bubble sheet's
   * rows (choice items: a bubble per choice, true / false two; the other types write on the paper: none).
   */
  async print(id: number, p: PrintQuery): Promise<LrnPrintQuizDto> {
    const s = authorScope();
    const conn = tdb();
    const q = await this.loadQuiz(conn, s, id);
    let frozen: { items: PubItem[]; totalPoints: number; settings: QuizSettings };
    if (q.publicationId) {
      const pub = await one<{ items: PubItem[]; totalPoints: number; settings: unknown }>(conn, sql`
        select items, total_points as "totalPoints", settings from lrn_quiz_publications where id = ${q.publicationId}`);
      frozen = { items: pub!.items, totalPoints: pub!.totalPoints, settings: readQuizSettings(pub!.settings) };
    } else {
      frozen = await this.freeze(conn, s, q);
    }
    const qvs = frozen.items.flatMap((it) => (it.kind === 'question' ? [it.qv] : it.candidates));
    const versions = await layoutVersions(conn, qvs);
    const layout = buildLayout(frozen.items, versions, frozen.settings, PRINT_FORM_SEEDS[p.form]);
    const lang = ctx().lang === 'en' ? 'en' : 'ar';
    const letters = ANSWER_LETTERS[lang];
    const letterAt = (k: number): string => letters[k] ?? SHEET_LETTERS[lang][k] ?? String(k + 1);
    const items = layout.map((l, i) => {
      const v = versions.get(l.qv)!;
      return {
        no: i + 1, type: v.type, stem: v.stem, points: l.points,
        choices: l.perm.map((cid, k) => ({ letter: letterAt(k), doc: v.choicesFull.find((c) => c.id === cid)!.doc })),
        ...(v.type === 'matching' ? { prompts: (l.promptPerm ?? []).map((pid, k) => ({ letter: String(k + 1), doc: v.promptsFull?.find((x) => x.id === pid)?.doc ?? v.stem })) } : {}),
      };
    });
    const answerKey = p.key ? layout.map((l, i) => ({ no: i + 1, letters: printKey(versions.get(l.qv)!, l, lang, letterAt) })) : null;
    const center = await one<{ nameAr: string; nameEn: string | null; logoUrl: string | null }>(conn, sql`
      select name_ar as "nameAr", name_en as "nameEn", logo_url as "logoUrl" from center_settings where id = 1`);
    return {
      docMedia: await docMediaFor(conn, [q.instructions, ...items.flatMap((it) => [it.stem, ...it.choices.map((c) => c.doc), ...(it.prompts ?? []).map((x) => x.doc)])]),
      center: { name: { ar: center?.nameAr ?? '', en: center?.nameEn ?? '' }, logoUrl: center?.logoUrl ?? null },
      quiz: { id: q.id, title: q.title as L, instructions: q.instructions ?? null, timeLimitSec: frozen.settings.timeLimitSec, totalPoints: frozen.totalPoints },
      form: p.form, items, answerKey,
      ...(p.sheet ? { sheet: bubbleSheet(items, lang) } : {}),
    };
  }
}

/** The bubbles' letters (up to ten choices). */
const SHEET_LETTERS = { ar: ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'], en: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] } as const;

/** The bubble sheet (Q2): a row per item — its choices' bubbles (true / false: two; the written types: none). */
export function bubbleSheet(items: readonly { no: number; type: AnyQuestionType; choices: unknown[] }[], lang: 'ar' | 'en'): LrnBubbleSheetDto {
  const rows = items.map((it) => ({
    no: it.no,
    bubbles: it.type === 'true_false' ? 2 : it.type === 'mcq_single' || it.type === 'mcq_multi' ? it.choices.length : 0,
  }));
  const max = Math.max(0, ...rows.map((r) => r.bubbles));
  const tf = lang === 'en' ? ['T', 'F'] : ['ص', 'خ'];
  return { rows, letters: max ? SHEET_LETTERS[lang].slice(0, Math.max(max, 2)) : tf };
}

const num = (n: number, lang: 'ar' | 'en'): string => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ar-EG-u-nu-latn', { maximumFractionDigits: 6 }).format(n);

/** The key of one printed item as short texts (the answer-key page). */
export function printKey(v: FullVersion, l: Pick<AttemptLayoutItem, 'perm' | 'promptPerm'>, lang: 'ar' | 'en', letterAt: (k: number) => string): string[] {
  const a = v.answer;
  const letterOf = (cid: string): string => letterAt(l.perm.indexOf(cid));
  const or = lang === 'en' ? ' or ' : ' أو ';
  if ('value' in a) return [lang === 'en' ? (a.value ? 'True' : 'False') : (a.value ? 'صواب' : 'خطأ')];
  if ('correct' in a) return a.correct.map(letterOf);
  if ('numeric' in a) {
    const unit = a.unit?.required ? ` ${a.unit.accepted[0] ?? ''}`.trimEnd() : '';
    return [a.numeric.map((k) => (k.tolerance > 0 ? `${num(k.value, lang)} ± ${k.mode === 'rel' ? `${num(k.tolerance * 100, lang)}%` : num(k.tolerance, lang)}` : num(k.value, lang)) + unit).join(or)];
  }
  if ('texts' in a) return [a.texts.join(or)];
  if ('blanks' in a) return Object.entries(a.blanks).map(([, b], i) => `(${i + 1}) ${b.texts.join(or)}`);
  if ('pairs' in a) return (l.promptPerm ?? Object.keys(a.pairs)).map((pid, i) => `${i + 1}-${a.pairs[pid] ? letterOf(a.pairs[pid]!) : '?'}`);
  if ('order' in a) return a.order.map(letterOf);
  return [lang === 'en' ? 'Graded by the teacher' : 'يصححه المدرس'];
}

export { publicationSize };
