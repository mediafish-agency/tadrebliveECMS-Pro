/**
 * «المحاولة» — attempts (L-Q1; docs/PHASE9-LMS-PLAN.md §8.4–§8.5, §11.3, D19; @ecms/shared quiz.ts / dto.ts).
 *
 * THE LEARNER (the study scope; the controller checks `:id ∈ ctx().portal.learnerIds`):
 *   - a quiz is reached through a PUBLISHED quiz lesson of a PUBLISHED course whose gate is open for the student
 *     (learner/lesson-state.ts reachableQuizLesson — since p9-int the learner outline's own rule: COURSE_ACCESS, live;
 *     the unit's and the lesson's release, `drip` included; the sequential rule, free previews exempt, a quiz lesson
 *     done by its attempts): else 404 learn_not_found (no such quiz lesson) / 403 learn_no_access / 423
 *     learn_lesson_locked {opensAt | after};
 *   - START (one transaction, the student's quiz lock): the window (409 learn_quiz_not_open {opensAt} /
 *     learn_quiz_closed), the attempts left (settings.attempts + the extra ones staff opened: 409 learn_attempts_used);
 *     an attempt in progress is RESUMED (any device); a `seed` from crypto.randomInt, the LAYOUT stored (layout.ts:
 *     seeded pools, item order, choice permutations), deadline_at = min(start + timeLimit, availableUntil);
 *   - the VIEW carries serverNow and deadlineAt (the client counts down from the server's clock); every item, or — one per
 *     page WITHOUT going back — only the item at the cursor (earlier ones are never served again until the review);
 *     never a key, a correctness, a score, points, an explanation, a version id (forbiddenLearnKeys 'learn');
 *   - AUTOSAVE (PUT answers, ≤ 60 a minute per attempt) and NEXT are accepted until deadline + graceSec; past it the
 *     attempt is finalized with what was saved (auto_submitted) and the call answers 409 learn_attempt_closed;
 *   - SUBMIT scores every item with scoreResponse() (pure, shared) and writes the results to the linked exams
 *     (exam-link.ts); the answer depends on the review mode (phase 'result'); a second submit answers the same result;
 *   - REVIEW: none → nothing; score → score / max; answers_after_submit → the learner's answers marked right / wrong
 *     (never the key); full_after_close → the key and (showExplanations) the explanations, ONLY once the quiz is closed
 *     (closed, or past availableUntil) — before that, the score only. docMedia covers only what is shown.
 *   - The SWEEPER (sweeper.ts, every minute) and every read finalize attempts past deadline + grace.
 * THE STAFF (quiz:grade, a teacher-limited grader's own quizzes): the attempts list (flags), the detail WITH the key,
 * grade (manual scores per item), void with a reason (audited; the exams follow), reopen («إتاحة محاولة إضافية»: one
 * extra attempt for that student, kept as flags.extraAttempts on the attempt).
 *
 * L-T (the P3 types end to end): every save is checked BY THE ITEM'S TYPE (places.ts: @ecms/shared
 * questionResponseSchemaFor, the ids of the attempt's own layout, ≤ 4 KB — an essay's document ≤ 12 KB, text / math /
 * chemistry only); matching's prompts and ordering's items go by place through `promptPerm` / `perm`; a numeric item says
 * only whether a unit is required (never the accepted ones); an ANSWERED essay sets `needs_grading` at submit (the score
 * is provisional — «بانتظار التصحيح» — and stays out of «الاختبارات» until graded); grading is per item (manual_score,
 * feedback, graded_by / graded_at), an attempt is `graded` once no answered essay waits; the review shows a graded item's
 * score and feedback and, in the full review, the key in places (and an essay's guide).
 * Q2: the anti-cheat flags (anti-cheat.ts: flags only, never a fail); the key a review or the detail shows is the one the
 * item was scored against (`lrn_attempt_answers.qv_id`: a regrade moves it to the new version).
 */
import { randomInt } from 'node:crypto';
import { Inject, Injectable, Optional, UnprocessableEntityException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import {
  FINAL_ATTEMPT_STATUSES, MANUAL_QUESTION_TYPES, questionResponseSchemaFor, scoreResponse,
  type AnyQuestionResponse, type AnyQuestionType, type AttemptAnswersRequest, type AttemptItemView, type AttemptLayoutItem, type AttemptResult, type AttemptReview,
  type AttemptStatus, type AttemptView, type L, type LearnAttemptSummary, type LrnAttemptDetailDto, type LrnAttemptRow, type LrnDoc, type QuizIntro,
  type QuizSettings,
} from '@ecms/shared';
import { currentPortal } from '../../portal/contracts.js';
import { logPortalAccess } from '../../portal/data/access-log.js';
import { ctx, currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { actor } from '../../modules/billing/access.js';
import { audit } from '../../modules/billing/ledger.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { assertRead, graderScope, quizReaderScope, type AuthorScope } from '../authoring/scope.js';
import { CourseAccessService } from '../access/course-access.service.js';
import { COURSE_ACCESS, type CourseAccess } from '../contracts.js';
import { reachableQuizLesson } from '../learner/lesson-state.js';
import { learnError } from '../learning-http.js';
import { docMediaFor } from '../media/doc-media.js';
import { addEvents, medianAnswerMs, noteWriter, samePattern, signalFlags, writerPrint } from './anti-cheat.js';
import { syncQuizResults } from './exam-link.js';
import { buildLayout, layoutMax, publicationSize, type PubItem } from './layout.js';
import { answerShown, hasAnswer, responseProblem, toShown, toStored } from './places.js';
import { layoutVersions, readQuizSettings, type FullVersion } from './quizzes.service.js';
import type { AttemptAnswersBody, AttemptGradeBody, AttemptListQuery, AttemptNextBody, AttemptVoidBody } from './schemas.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const iso = (v: Date | string | null): string | null => (v === null || v === undefined ? null : (v instanceof Date ? v : new Date(v)).toISOString());
const validation = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });

/** One item of an attempt as the Excel export writes it (exportItems). */
export interface ExportItem {
  itemNo: number;
  type: AnyQuestionType;
  points: number;
  score: number;
  correct: boolean | null;
  manualScore: number | null;
  feedback: string | null;
}

interface AttemptRow {
  id: number;
  quizId: number;
  publicationId: number;
  studentId: number;
  attemptNo: number;
  seed: number;
  layout: AttemptLayoutItem[];
  cursor: number;
  startedAt: Date;
  deadlineAt: Date | null;
  submittedAt: Date | null;
  status: AttemptStatus;
  score: number | null;
  maxScore: number | null;
  needsGrading: boolean;
  flags: Record<string, number>;
}

const ATTEMPT_COLS = sql`a.id, a.quiz_id as "quizId", a.publication_id as "publicationId", a.student_id as "studentId", a.attempt_no as "attemptNo",
  a.seed, a.layout, a.cursor, a.started_at as "startedAt", a.deadline_at as "deadlineAt", a.submitted_at as "submittedAt", a.status, a.score,
  a.max_score as "maxScore", a.needs_grading as "needsGrading", a.flags`;

const FINAL = new Set<AttemptStatus>(FINAL_ATTEMPT_STATUSES);
const SAVES_PER_MINUTE = 60;

/** The end of an attempt's saving window: deadline + grace (null = none). */
const closesAt = (a: Pick<AttemptRow, 'deadlineAt'>, s: Pick<QuizSettings, 'graceSec'>): number | null =>
  a.deadlineAt ? new Date(a.deadlineAt).getTime() + s.graceSec * 1000 : null;

/** Is the quiz closed for the review `full_after_close` (and for new attempts)? */
export const quizClosed = (status: string, s: Pick<QuizSettings, 'availableUntil'>, now = Date.now()): boolean =>
  status === 'closed' || (!!s.availableUntil && new Date(s.availableUntil).getTime() < now);

/** One-per-page WITHOUT going back: only the cursor's item is served. */
const cursorMode = (s: Pick<QuizSettings, 'onePerPage' | 'allowBack'>): boolean => s.onePerPage && !s.allowBack;

const MANUAL: ReadonlySet<string> = new Set(MANUAL_QUESTION_TYPES);

/** A layout item's view of its version for the learner: choices (and matching's prompts) by place. */
function placedDocs(l: AttemptLayoutItem, v: FullVersion): Pick<AttemptItemView, 'choices' | 'prompts'> {
  return {
    choices: l.perm.map((id, k) => ({ id: `c${k + 1}`, doc: v.choicesFull.find((c) => c.id === id)!.doc })),
    ...(v.type === 'matching' ? { prompts: (l.promptPerm ?? []).map((id, k) => ({ id: `p${k + 1}`, doc: v.promptsFull?.find((p) => p.id === id)?.doc ?? v.stem })) } : {}),
  };
}

/**
 * COURSE_ACCESS for a module graph without L-A1's provider: the same class over the same SQL functions (a fresh
 * instance, no state). Since the integration LearningSettingsModule's CourseAccessService is always injected in the app
 * (test/learning/integration-seams.int.spec.ts); the plan does not remove the fallback, so it stays (the same rule).
 */
const fallbackAccess: CourseAccess = new CourseAccessService();

@Injectable()
export class LearningAttemptsService {
  /** saves per attempt in the last minute */
  private readonly saves = new Map<string, number[]>();

  constructor(@Optional() @Inject(COURSE_ACCESS) private readonly access?: CourseAccess) {}

  /* ================================================================ access */

  /**
   * The quiz (published or closed, with a live publication) the student may take now — or the reason why not. The
   * path is learner/lesson-state.ts reachableQuizLesson() (p9-int item 21): a published quiz lesson of a published
   * course, gated exactly as the learner's outline shows it (access, the unit's and the lesson's release, sequential —
   * a quiz lesson done by its attempts counts), the very rule «اختبارات متاحة» lists by.
   */
  async reachable(conn: TenantConn, studentId: number, quizId: number): Promise<{ quiz: { id: number; title: L; instructions: LrnDoc | null; status: string; publicationId: number }; pub: { id: number; items: PubItem[]; settings: QuizSettings } }> {
    const quiz = await one<{ id: number; title: L; instructions: LrnDoc | null; status: string; publicationId: number | null }>(conn, sql`
      select id, title, instructions, status, publication_id as "publicationId" from lrn_quizzes where id = ${quizId}`);
    if (!quiz || !quiz.publicationId || (quiz.status !== 'published' && quiz.status !== 'closed')) throw learnError('learn_not_found');
    const r = await reachableQuizLesson(conn, currentTenant().dbName, studentId, quizId, this.access ?? fallbackAccess);
    if (r.kind === 'none') throw learnError('learn_not_found');
    if (r.kind === 'no_access') throw learnError('learn_no_access');
    if (r.kind === 'locked') {
      const g = r.gate;
      throw learnError('learn_lesson_locked', g.lock === 'sequential' ? { after: g.after } : { opensAt: g.opensAt });
    }
    const pub = await one<{ id: number; items: PubItem[]; settings: unknown }>(conn, sql`select id, items, settings from lrn_quiz_publications where id = ${quiz.publicationId}`);
    return { quiz: { ...quiz, publicationId: quiz.publicationId }, pub: { id: pub!.id, items: pub!.items, settings: readQuizSettings(pub!.settings) } };
  }

  /* ================================================================ finalizing */

  /**
   * Score and close one attempt (in `tx`): every layout item scored against its version's key (an essay waits for a
   * grader: `needs_grading` when one was answered); the score, the max, the status; the anti-cheat flags of the server
   * (anti-cheat.ts: fast answers, the same pattern); the exams. A no-op unless it is still in progress.
   */
  async finalize(tx: TenantConn, attemptId: number, status: 'submitted' | 'auto_submitted'): Promise<void> {
    const a = await one<AttemptRow & { settings: unknown }>(tx, sql`
      select ${ATTEMPT_COLS}, p.settings from lrn_attempts a join lrn_quiz_publications p on p.id = a.publication_id where a.id = ${attemptId} for update of a`);
    if (!a || a.status !== 'in_progress') return;
    const settings = readQuizSettings(a.settings);
    const versions = await layoutVersions(tx, a.layout.map((l) => l.qv));
    const savedRows = await rows<{ itemNo: number; response: AnyQuestionResponse | null; savedAt: Date }>(tx, sql`
      select item_no as "itemNo", response, saved_at as "savedAt" from lrn_attempt_answers where attempt_id = ${attemptId}`);
    const saved = new Map(savedRows.map((x) => [x.itemNo, x.response]));
    let total = 0;
    let pending = false;
    const itemNos: number[] = [];
    const qvs: number[] = [];
    const correct: (boolean | null)[] = [];
    const scores: number[] = [];
    a.layout.forEach((l, i) => {
      const v = versions.get(l.qv);
      const response = saved.get(i + 1) ?? null;
      const r = v ? scoreResponse(v.type, v.answer, v.scoring, l.points, response) : { correct: null, score: 0 };
      if (v && MANUAL.has(v.type) && hasAnswer(response)) pending = true;
      total += r.score;
      itemNos.push(i + 1);
      qvs.push(l.qv);
      correct.push(r.correct);
      scores.push(r.score);
    });
    if (itemNos.length) {
      await tx.execute(sql`
        insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response, correct, score)
        select ${attemptId}, v.item_no, v.qv, null, v.correct, v.score
        from unnest(${pgArray(itemNos)}::int[], ${pgArray(qvs)}::int[], ${pgArray(correct)}::boolean[], ${pgArray(scores)}::numeric[]) as v(item_no, qv, correct, score)
        on conflict (attempt_id, item_no) do update set correct = excluded.correct, score = excluded.score, qv_id = excluded.qv_id`);
    }
    const flags = settings.antiCheat.recordEvents ? await this.serverFlags(tx, a, settings, savedRows) : a.flags;
    await tx.execute(sql`
      update lrn_attempts set status = ${status}, submitted_at = now(), score = ${round2(total)}, max_score = ${layoutMax(a.layout)}, needs_grading = ${pending},
        flags = ${JSON.stringify(flags)}::jsonb
      where id = ${attemptId}`);
    await syncQuizResults(tx, a.quizId, { userId: null, ip: null }, [a.studentId]);
  }

  /** The server's flags at submit (anti-cheat.ts): fast answers; the same pattern as another student's attempt. */
  private async serverFlags(tx: TenantConn, a: AttemptRow, settings: QuizSettings, saves: { itemNo: number; response: AnyQuestionResponse | null; savedAt: Date }[]): Promise<Record<string, number>> {
    const flags = { ...a.flags };
    const median = medianAnswerMs({
      cursor: cursorMode(settings), startedAt: new Date(a.startedAt).getTime(), submittedAt: Date.now(), hiddenMs: Number(flags['hidden_ms'] ?? flags['hiddenMs'] ?? 0),
      saves: saves.map((x) => ({ itemNo: x.itemNo, savedAt: new Date(x.savedAt).getTime(), answered: hasAnswer(x.response) })),
    });
    if (median !== null) {
      flags['_median_ms'] = Math.round(median);
      if (median < settings.antiCheat.fastAnswerSec * 1000) flags['fast_answers'] = 1;
    }
    const pairs = await rows<{ other: number; common: number; same: number; wrongSame: number }>(tx, sql`
      select o.attempt_id as other, count(*)::int as common, count(*) filter (where o.response = m.response)::int as same,
        count(*) filter (where o.response = m.response and o.correct = false and m.correct = false)::int as "wrongSame"
      from lrn_attempt_answers m
      join lrn_attempts oa on oa.quiz_id = ${a.quizId} and oa.id <> ${a.id} and oa.student_id <> ${a.studentId}
        and oa.status = any(${pgArray([...FINAL_ATTEMPT_STATUSES])}::text[])
      join lrn_attempt_answers o on o.attempt_id = oa.id and o.qv_id = m.qv_id and o.response is not null
      where m.attempt_id = ${a.id} and m.response is not null
      group by o.attempt_id having count(*) >= 5
      order by count(*) filter (where o.response = m.response and o.correct = false and m.correct = false) desc, o.attempt_id desc limit 20`);
    const match = pairs.find((x) => samePattern(x));
    if (match) flags['same_pattern'] = match.other;
    return flags;
  }

  /**
   * The sweeper's pass (and the staff list's): attempts in progress past deadline + grace are finalized with what was
   * saved (auto_submitted), each in its own short transaction. Returns how many.
   */
  async finalizeExpired(db: TenantConn, o: { quizId?: number; limit?: number } = {}): Promise<number> {
    const due = await rows<{ id: number }>(db, sql`
      select a.id from lrn_attempts a join lrn_quiz_publications p on p.id = a.publication_id
      where a.status = 'in_progress' and a.deadline_at is not null
        and a.deadline_at + make_interval(secs => coalesce((p.settings->>'graceSec')::int, 30)) < now()
        ${o.quizId ? sql`and a.quiz_id = ${o.quizId}` : sql``}
      order by a.deadline_at limit ${o.limit ?? 200}`);
    for (const d of due) await db.transaction(async (tx) => this.finalize(tx as unknown as TenantConn, d.id, 'auto_submitted'));
    return due.length;
  }

  /* ================================================================ the learner */

  /** The attempt of this student (404 otherwise), finalized first when its window is over. */
  private async attemptOf(conn: TenantConn, studentId: number, attemptId: number): Promise<{ a: AttemptRow; settings: QuizSettings; quizStatus: string; title: L }> {
    let a = await one<AttemptRow>(conn, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId} and a.student_id = ${studentId}`);
    if (!a) throw learnError('learn_not_found');
    const meta = await one<{ settings: unknown; status: string; title: L }>(conn, sql`
      select p.settings, q.status, q.title from lrn_quiz_publications p join lrn_quizzes q on q.id = p.quiz_id where p.id = ${a.publicationId}`);
    const settings = readQuizSettings(meta?.settings);
    const end = closesAt(a, settings);
    if (a.status === 'in_progress' && end !== null && Date.now() > end) {
      await runInTx((tx) => this.finalize(tx, a!.id, 'auto_submitted'));
      a = (await one<AttemptRow>(conn, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId}`))!;
    }
    return { a, settings, quizStatus: meta?.status ?? 'closed', title: meta?.title ?? { ar: '', en: '' } };
  }

  /** The taker's view (phase 'learn'). */
  private async view(conn: TenantConn, a: AttemptRow, settings: QuizSettings): Promise<AttemptView> {
    const total = a.layout.length;
    const cm = cursorMode(settings);
    const indexes = a.status !== 'in_progress' ? [] : cm ? (a.cursor < total ? [a.cursor] : []) : a.layout.map((_, i) => i);
    const versions = await layoutVersions(conn, indexes.map((i) => a.layout[i]!.qv));
    const answers = await rows<{ itemNo: number; response: AnyQuestionResponse | null; savedAt: Date }>(conn, sql`
      select item_no as "itemNo", response, saved_at as "savedAt" from lrn_attempt_answers where attempt_id = ${a.id} order by item_no`);
    const byNo = new Map(answers.map((x) => [x.itemNo, x.response]));
    const items: AttemptItemView[] = indexes.map((i) => {
      const l = a.layout[i]!;
      const v = versions.get(l.qv)!;
      const unit = v.type === 'numeric' && 'numeric' in v.answer && !!v.answer.unit?.required;
      return { itemNo: i + 1, type: v.type, stem: v.stem, ...placedDocs(l, v), ...(unit ? { unitRequired: true } : {}), response: toShown(l, byNo.get(i + 1) ?? null) };
    });
    const last = answers.reduce<Date | null>((m, x) => (!m || new Date(x.savedAt) > m ? new Date(x.savedAt) : m), null);
    return {
      docMedia: await docMediaFor(conn, items.flatMap((it) => [it.stem, ...it.choices.map((c) => c.doc), ...(it.prompts ?? []).map((p) => p.doc)])),
      attemptId: a.id, quizId: a.quizId, status: a.status, serverNow: new Date().toISOString(), deadlineAt: iso(a.deadlineAt),
      onePerPage: settings.onePerPage, allowBack: settings.allowBack, cursor: cm ? a.cursor + 1 : 0, total, items, savedAt: iso(last),
    };
  }

  /** Attempts used / allowed of a student on a quiz (void ones do not count; reopened ones add one each). */
  private async counts(conn: TenantConn, quizId: number, studentId: number, settings: QuizSettings): Promise<{ used: number; allowed: number; inProgress: number | null }> {
    const r = await one<{ used: number; extra: number; open: number | null }>(conn, sql`
      select count(*) filter (where status <> 'void')::int as used, coalesce(sum((flags->>'extraAttempts')::int), 0)::int as extra,
        max(id) filter (where status = 'in_progress') as open
      from lrn_attempts where quiz_id = ${quizId} and student_id = ${studentId}`);
    return { used: r?.used ?? 0, allowed: settings.attempts + (r?.extra ?? 0), inProgress: r?.open ?? null };
  }

  /** GET LEARN_PATHS.student(id).quiz(quizId) — QuizIntro (phase 'result'). */
  async intro(studentId: number, quizId: number): Promise<QuizIntro> {
    const conn = tdb();
    const { quiz, pub } = await this.reachable(conn, studentId, quizId);
    const s = pub.settings;
    const open = await one<{ id: number }>(conn, sql`select id from lrn_attempts where quiz_id = ${quizId} and student_id = ${studentId} and status = 'in_progress'`);
    if (open) await this.attemptOf(conn, studentId, open.id); // finalized here when its window is over
    const c = await this.counts(conn, quizId, studentId, s);
    const list = await rows<AttemptRow>(conn, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.quiz_id = ${quizId} and a.student_id = ${studentId} and a.status <> 'in_progress' order by a.attempt_no`);
    const closed = quizClosed(quiz.status, s);
    const previous: LearnAttemptSummary[] = list.map((a) => {
      const final = FINAL.has(a.status);
      return {
        attemptId: a.id, attemptNo: a.attemptNo, status: a.status, submittedAt: iso(a.submittedAt),
        ...(final && s.review !== 'none' && a.score !== null ? { score: a.score, maxScore: a.maxScore ?? 0 } : {}),
        // full_after_close before the close shows the score only — still something to open
        reviewable: final && s.review !== 'none',
      };
    });
    const now = Date.now();
    const blocked: QuizIntro['blocked'] = s.availableFrom && new Date(s.availableFrom).getTime() > now ? 'not_open'
      : closed ? 'closed' : !c.inProgress && c.used >= c.allowed ? 'attempts_used' : null;
    return {
      docMedia: await docMediaFor(conn, [quiz.instructions]),
      quizId, title: quiz.title, instructions: quiz.instructions ?? null, timeLimitSec: s.timeLimitSec, attemptsAllowed: c.allowed, attemptsUsed: c.used,
      availableFrom: s.availableFrom, availableUntil: s.availableUntil, questions: publicationSize(pub.items), review: s.review, onePerPage: s.onePerPage,
      allowBack: s.allowBack, inProgress: c.inProgress, previous, blocked,
    };
  }

  /** POST LEARN_PATHS.student(id).attempts(quizId) — start, or resume the one in progress. */
  async start(studentId: number, quizId: number): Promise<AttemptView> {
    const p = currentPortal();
    const id = await runInTx(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lrn_attempt:${quizId}:${studentId}`}))`);
      const { quiz, pub } = await this.reachable(tx, studentId, quizId);
      const s = pub.settings;
      const open = await one<AttemptRow>(tx, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.quiz_id = ${quizId} and a.student_id = ${studentId} and a.status = 'in_progress'`);
      if (open) {
        const end = closesAt(open, readQuizSettings((await one<{ settings: unknown }>(tx, sql`select settings from lrn_quiz_publications where id = ${open.publicationId}`))?.settings));
        if (end === null || Date.now() <= end) return open.id;
        await this.finalize(tx, open.id, 'auto_submitted');
      }
      const now = Date.now();
      if (s.availableFrom && new Date(s.availableFrom).getTime() > now) throw learnError('learn_quiz_not_open', { opensAt: s.availableFrom });
      if (quizClosed(quiz.status, s, now)) throw learnError('learn_quiz_closed');
      const c = await this.counts(tx, quizId, studentId, s);
      if (c.used >= c.allowed) throw learnError('learn_attempts_used', { allowed: c.allowed });
      const qvs = pub.items.flatMap((it) => (it.kind === 'question' ? [it.qv] : it.candidates));
      const seed = randomInt(0, 2 ** 31 - 1);
      const layout = buildLayout(pub.items, await layoutVersions(tx, qvs), s, seed);
      const limitEnd = s.timeLimitSec ? now + s.timeLimitSec * 1000 : null;
      const windowEnd = s.availableUntil ? new Date(s.availableUntil).getTime() : null;
      const deadline = limitEnd !== null || windowEnd !== null ? new Date(Math.min(limitEnd ?? Infinity, windowEnd ?? Infinity)) : null;
      const no = await one<{ n: number }>(tx, sql`select coalesce(max(attempt_no), 0)::int as n from lrn_attempts where quiz_id = ${quizId} and student_id = ${studentId}`);
      const flags = s.antiCheat.recordEvents ? noteWriter({}, writerPrint(p.familyId, ctx().ip, new Date(now))) : {};
      const row = await one<{ id: number }>(tx, sql`
        insert into lrn_attempts (quiz_id, publication_id, student_id, identity_id, attempt_no, seed, layout, deadline_at, max_score, flags)
        values (${quizId}, ${pub.id}, ${studentId}, ${p.identityId}, ${(no?.n ?? 0) + 1}, ${seed}, ${JSON.stringify(layout)}::jsonb,
          ${deadline ? deadline.toISOString() : null}::timestamptz, ${layoutMax(layout)}, ${JSON.stringify(flags)}::jsonb)
        returning id`);
      await logPortalAccess(tx, p.identityId, studentId, 'learn');
      return row!.id;
    });
    return this.get(studentId, id);
  }

  /** GET LEARN_PATHS.student(id).attempt(attemptId) */
  async get(studentId: number, attemptId: number): Promise<AttemptView> {
    const conn = tdb();
    const { a, settings } = await this.attemptOf(conn, studentId, attemptId);
    return this.view(conn, a, settings);
  }

  /**
   * ≤ 60 saves a minute per attempt (the IP bucket is skipped on these routes: a classroom shares one address). Counted
   * only AFTER the attempt is known to be this student's and writable, per center (p9-int, the security review: keyed by
   * the bare attempt id and counted first, a classmate's 404s could throttle another student's autosave — attempt ids
   * are sequential and repeat in every center).
   */
  private rate(attemptId: number, now = Date.now()): void {
    const key = `${currentTenant().dbName}:${attemptId}`;
    const list = (this.saves.get(key) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= SAVES_PER_MINUTE) {
      this.saves.set(key, list);
      throw new ThrottlerException();
    }
    list.push(now);
    this.saves.set(key, list);
    if (this.saves.size > 20_000) for (const k of [...this.saves.keys()].slice(0, 10_000)) this.saves.delete(k);
  }

  /** The open attempt for a write: in progress and within deadline + grace (else finalized → 409 learn_attempt_closed). */
  private async writable(studentId: number, attemptId: number): Promise<{ a: AttemptRow; settings: QuizSettings }> {
    const { a, settings } = await this.attemptOf(tdb(), studentId, attemptId);
    if (a.status !== 'in_progress') throw learnError('learn_attempt_closed');
    return { a, settings };
  }

  private async saveOne(tx: TenantConn, a: AttemptRow, itemNo: number, shown: AnyQuestionResponse | null): Promise<void> {
    const l = a.layout[itemNo - 1];
    if (!l) throw validation('answers', 'item');
    let response: AnyQuestionResponse | null = null;
    if (shown !== null) {
      const v = (await layoutVersions(tx, [l.qv])).get(l.qv)!;
      // security review #14b: the shape BY THE ITEM'S TYPE before anything reads it (`{choices: 'x'}` on an ordering
      // item reached toStored's `.map` and answered 500): 422 validation answers / response, like every other bad save
      if (!questionResponseSchemaFor(v.type).safeParse(shown).success) throw validation('answers', 'response');
      response = toStored(l, shown);
      if (response === null || responseProblem(v, l, response)) throw validation('answers', 'response');
    }
    await tx.execute(sql`
      insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response, saved_at) values (${a.id}, ${itemNo}, ${l.qv}, ${response === null ? null : JSON.stringify(response)}::jsonb, now())
      on conflict (attempt_id, item_no) do update set response = excluded.response, saved_at = now()`);
  }

  /** The anti-cheat flags after a write (the client's counters; the writer's session and address), when recorded. */
  private async noteFlags(tx: TenantConn, a: AttemptRow, settings: QuizSettings, events: AttemptAnswersRequest['events']): Promise<void> {
    if (!settings.antiCheat.recordEvents) return;
    const cur = await one<{ flags: Record<string, number> }>(tx, sql`select flags from lrn_attempts where id = ${a.id}`);
    let flags = cur?.flags ?? {};
    if (events) flags = addEvents(flags, events);
    flags = noteWriter(flags, writerPrint(currentPortal().familyId, ctx().ip, a.startedAt));
    if (JSON.stringify(flags) !== JSON.stringify(cur?.flags ?? {})) await tx.execute(sql`update lrn_attempts set flags = ${JSON.stringify(flags)}::jsonb where id = ${a.id}`);
  }

  /** PUT LEARN_PATHS.student(id).answers(attemptId) — the batch autosave. */
  async saveAnswers(studentId: number, attemptId: number, b: AttemptAnswersBody | AttemptAnswersRequest): Promise<{ savedAt: string }> {
    const { a, settings } = await this.writable(studentId, attemptId);
    this.rate(attemptId);
    const cm = cursorMode(settings);
    await runInTx(async (tx) => {
      const locked = await one<{ status: string; cursor: number }>(tx, sql`select status, cursor from lrn_attempts where id = ${attemptId} for update`);
      if (locked?.status !== 'in_progress') throw learnError('learn_attempt_closed');
      for (const x of b.answers) {
        if (cm && x.item !== locked.cursor + 1) throw validation('answers', 'item_not_current');
        await this.saveOne(tx, a, x.item, x.response as AnyQuestionResponse | null);
      }
      await this.noteFlags(tx, a, settings, b.events);
    });
    return { savedAt: new Date().toISOString() };
  }

  /** POST LEARN_PATHS.student(id).next(attemptId) — one per page without going back: save the current item, advance. */
  async next(studentId: number, attemptId: number, b: AttemptNextBody): Promise<AttemptView> {
    const { a, settings } = await this.writable(studentId, attemptId);
    this.rate(attemptId);
    if (!cursorMode(settings)) throw validation('item', 'not_one_per_page');
    await runInTx(async (tx) => {
      const locked = await one<{ status: string; cursor: number }>(tx, sql`select status, cursor from lrn_attempts where id = ${attemptId} for update`);
      if (locked?.status !== 'in_progress') throw learnError('learn_attempt_closed');
      if (b.item !== locked.cursor + 1 || locked.cursor >= a.layout.length) throw validation('item', 'item_not_current');
      await this.saveOne(tx, a, b.item, b.response as AnyQuestionResponse | null);
      await tx.execute(sql`update lrn_attempts set cursor = cursor + 1 where id = ${attemptId}`);
      await this.noteFlags(tx, a, settings, undefined);
    });
    return this.get(studentId, attemptId);
  }

  /** The result as the review mode allows (phase 'result'). */
  private result(a: AttemptRow, settings: QuizSettings): AttemptResult {
    const showScore = settings.review !== 'none' && a.score !== null;
    const max = a.maxScore ?? 0;
    return {
      attemptId: a.id, status: a.status, submittedAt: iso(a.submittedAt) ?? new Date().toISOString(), review: settings.review,
      ...(showScore ? { score: a.score!, maxScore: max } : {}),
      ...(showScore && settings.passPct !== null && max > 0 ? { passed: (a.score! / max) * 100 >= settings.passPct } : {}),
      pendingGrading: a.needsGrading,
    };
  }

  /** POST LEARN_PATHS.student(id).submit(attemptId) — idempotent once submitted. */
  async submit(studentId: number, attemptId: number): Promise<AttemptResult> {
    const p = currentPortal();
    const { a: first, settings } = await this.attemptOf(tdb(), studentId, attemptId);
    if (first.status === 'void') throw learnError('learn_attempt_closed');
    if (first.status === 'in_progress') {
      await runInTx(async (tx) => {
        await this.finalize(tx, attemptId, 'submitted');
        await logPortalAccess(tx, p.identityId, studentId, 'learn');
      });
    }
    const { a } = await this.attemptOf(tdb(), studentId, attemptId);
    return this.result(a, settings);
  }

  /**
   * The key opens (`full_after_close`) only once nobody can still use it (p9-int, the security review; plan §8.5): the
   * quiz closed by its CURRENT state — `closed`, or the LIVE publication's `availableUntil` + graceSec passed (never an
   * old publication's window: a teacher may have extended it) — and no attempt of the quiz still writable (in progress
   * with no deadline, or before its deadline + grace: a close leaves running attempts their time).
   */
  private async fullReviewOpen(conn: TenantConn, quizId: number): Promise<boolean> {
    const q = await one<{ status: string; settings: unknown }>(conn, sql`
      select q.status, p.settings from lrn_quizzes q left join lrn_quiz_publications p on p.id = q.publication_id where q.id = ${quizId}`);
    if (!q) return false;
    const s = readQuizSettings(q.settings);
    const closed = q.status === 'closed' || (!!s.availableUntil && new Date(s.availableUntil).getTime() + s.graceSec * 1000 < Date.now());
    if (!closed) return false;
    const writing = await one<{ x: number }>(conn, sql`
      select 1 as x from lrn_attempts a join lrn_quiz_publications p on p.id = a.publication_id
      where a.quiz_id = ${quizId} and a.status = 'in_progress'
        and (a.deadline_at is null or a.deadline_at + make_interval(secs => coalesce((p.settings->>'graceSec')::int, 30)) > now())
      limit 1`);
    return !writing;
  }

  /** GET LEARN_PATHS.student(id).review(attemptId) — per the review mode (phase 'result', or 'review' after close). */
  async review(studentId: number, attemptId: number): Promise<AttemptReview> {
    const conn = tdb();
    const { a, settings } = await this.attemptOf(conn, studentId, attemptId);
    if (!FINAL.has(a.status)) throw learnError('learn_not_found');
    const mode = settings.review;
    const base: AttemptReview = { attemptId: a.id, review: mode, items: [], docMedia: {} };
    if (mode === 'none') return base;
    const scored = a.score !== null ? { score: a.score, maxScore: a.maxScore ?? 0 } : {};
    const full = mode === 'full_after_close' && (await this.fullReviewOpen(conn, a.quizId));
    if (mode === 'score' || (mode === 'full_after_close' && !full)) return { ...base, ...scored };
    const answers = new Map((await rows<{ itemNo: number; qvId: number; response: AnyQuestionResponse | null; correct: boolean | null; manualScore: number | null; feedback: string | null }>(conn, sql`
      select item_no as "itemNo", qv_id as "qvId", response, correct, manual_score as "manualScore", feedback from lrn_attempt_answers where attempt_id = ${a.id}`)).map((x) => [x.itemNo, x]));
    const versions = await layoutVersions(conn, [...a.layout.map((l) => l.qv), ...[...answers.values()].map((x) => x.qvId)]);
    const keyDocs: (LrnDoc | null)[] = [];
    const items: AttemptReview['items'] = a.layout.map((l, i) => {
      const v = versions.get(l.qv)!;
      const ans = answers.get(i + 1);
      // the key the item was scored against (a regrade moves qv_id to the new version)
      const k = versions.get(ans?.qvId ?? l.qv) ?? v;
      if (full && 'manual' in k.answer) keyDocs.push(k.answer.guide);
      return {
        itemNo: i + 1, type: v.type, stem: v.stem, ...placedDocs(l, v),
        response: toShown(l, ans?.response ?? null), correct: ans?.correct ?? null,
        ...(ans?.manualScore !== null && ans?.manualScore !== undefined ? { manualScore: ans.manualScore } : {}),
        ...(ans?.feedback ? { feedback: ans.feedback } : {}),
        ...(full ? { answer: answerShown(l, k.answer), ...(settings.showExplanations ? { explanation: k.explanation ?? null } : {}) } : {}),
      };
    });
    const docs = items.flatMap((it) => [it.stem, ...it.choices.map((c) => c.doc), ...(it.prompts ?? []).map((p) => p.doc), ...(full && settings.showExplanations ? [it.explanation ?? null] : [])]);
    return { ...base, ...scored, items, docMedia: await docMediaFor(conn, [...docs, ...keyDocs]) };
  }

  /* ================================================================ the staff */

  /** The quiz a grader may see (404 otherwise); `s` the caller's scope (default: a grader's — 403 without quiz:grade). */
  private async gradedQuiz(conn: TenantConn, quizId: number, s: AuthorScope = graderScope()): Promise<{ id: number; teacherId: number | null }> {
    const q = await one<{ id: number; teacherId: number | null }>(conn, sql`select id, teacher_id as "teacherId" from lrn_quizzes where id = ${quizId}`);
    if (!q) throw learnError('learn_item_not_found');
    assertRead(s, q.teacherId);
    return q;
  }

  private rowOf(a: AttemptRow & { code: string; name: string }): LrnAttemptRow {
    return {
      id: a.id, student: { id: a.studentId, code: a.code, name: a.name }, attemptNo: a.attemptNo, status: a.status, score: a.score, maxScore: a.maxScore,
      needsGrading: a.needsGrading, startedAt: iso(a.startedAt)!, submittedAt: iso(a.submittedAt),
      durationSec: a.submittedAt ? Math.max(0, Math.round((new Date(a.submittedAt).getTime() - new Date(a.startedAt).getTime()) / 1000)) : null,
      flags: signalFlags(a.flags) as Record<string, number>,
    };
  }

  /**
   * GET LEARNING_PATHS.quizAttempts(id) ?status&flagged (expired attempts are finalized first) — an author's or a
   * grader's (quizReaderScope, p9-int); the detail and the grading stay quiz:grade.
   */
  async list(quizId: number, q: Pick<AttemptListQuery, 'status' | 'flagged'> & { needsGrading?: boolean }): Promise<LrnAttemptRow[]> {
    const s = quizReaderScope();
    const conn = tdb();
    await this.gradedQuiz(conn, quizId, s);
    await this.finalizeExpired(conn, { quizId });
    const list = await rows<AttemptRow & { code: string; name: string }>(conn, sql`
      select ${ATTEMPT_COLS}, s.code, s.name_ar as name from lrn_attempts a join students s on s.id = a.student_id
      where a.quiz_id = ${quizId} ${q.status ? sql`and a.status = ${q.status}` : sql``} ${q.needsGrading ? sql`and a.needs_grading` : sql``}
      order by s.name_ar, a.attempt_no`);
    return list.map((a) => this.rowOf(a)).filter((r) => !q.flagged || Object.keys(r.flags).length > 0);
  }

  /**
   * The per-item rows of a quiz's attempts for the Excel export (security review #14e: three queries for any number of
   * attempts — the layouts, the answers, the versions' types — where the export read every attempt's detail one by one).
   * The same values as detail()'s items: the type of the layout's version, the item's points, the automatic score
   * (0 without an answer), right / wrong (null without one), the grader's score and feedback. The caller checked the
   * quiz (list()); attempts of another quiz are left out.
   */
  async exportItems(quizId: number, attemptIds: readonly number[], conn: TenantConn = tdb()): Promise<Map<number, ExportItem[]>> {
    const out = new Map<number, ExportItem[]>();
    if (!attemptIds.length) return out;
    const attempts = await rows<{ id: number; layout: AttemptLayoutItem[] }>(conn, sql`
      select id, layout from lrn_attempts where quiz_id = ${quizId} and id = any(${pgArray([...attemptIds])}::int[])`);
    const answers = await rows<{ attemptId: number; itemNo: number; correct: boolean | null; score: number | null; manualScore: number | null; feedback: string | null }>(conn, sql`
      select attempt_id as "attemptId", item_no as "itemNo", correct, score, manual_score as "manualScore", feedback
      from lrn_attempt_answers where attempt_id = any(${pgArray(attempts.map((a) => Number(a.id)))}::int[])`);
    const qvs = [...new Set(attempts.flatMap((a) => a.layout.map((l) => l.qv)))];
    const types = new Map((qvs.length ? await rows<{ id: number; type: AnyQuestionType }>(conn, sql`
      select v.id, q.type from lrn_question_versions v join lrn_questions q on q.id = v.question_id where v.id = any(${pgArray(qvs)}::int[])`) : [])
      .map((v) => [Number(v.id), v.type]));
    const byItem = new Map(answers.map((x) => [`${Number(x.attemptId)}:${Number(x.itemNo)}`, x]));
    for (const a of attempts) {
      out.set(Number(a.id), a.layout.map((l, i) => {
        const x = byItem.get(`${Number(a.id)}:${i + 1}`);
        return {
          itemNo: i + 1, type: types.get(l.qv)!, points: l.points, score: x?.score ?? 0, correct: x?.correct ?? null,
          manualScore: x?.manualScore ?? null, feedback: x?.feedback ?? null,
        };
      }));
    }
    return out;
  }

  /** GET LEARNING_PATHS.attempt(id) — the staff's full view (the key included; stored ids, in the attempt's order). */
  async detail(attemptId: number, conn: TenantConn = tdb()): Promise<LrnAttemptDetailDto> {
    const a = await one<AttemptRow & { code: string; name: string }>(conn, sql`
      select ${ATTEMPT_COLS}, s.code, s.name_ar as name from lrn_attempts a join students s on s.id = a.student_id where a.id = ${attemptId}`);
    if (!a) throw learnError('learn_item_not_found');
    await this.gradedQuiz(conn, a.quizId);
    const answers = new Map((await rows<{ itemNo: number; qvId: number; response: AnyQuestionResponse | null; correct: boolean | null; score: number | null; manualScore: number | null; feedback: string | null; gradedBy: string | null; gradedAt: Date | null }>(conn, sql`
      select x.item_no as "itemNo", x.qv_id as "qvId", x.response, x.correct, x.score, x.manual_score as "manualScore", x.feedback, u.name as "gradedBy", x.graded_at as "gradedAt"
      from lrn_attempt_answers x left join users u on u.id = x.graded_by where x.attempt_id = ${attemptId}`)).map((x) => [x.itemNo, x]));
    const versions = await layoutVersions(conn, [...a.layout.map((l) => l.qv), ...[...answers.values()].map((x) => x.qvId)]);
    return {
      ...this.rowOf(a), quizId: a.quizId,
      items: a.layout.map((l, i) => {
        const v = versions.get(l.qv)!;
        const x = answers.get(i + 1);
        const k = versions.get(x?.qvId ?? l.qv) ?? v;
        return {
          itemNo: i + 1, qv: l.qv, type: v.type, stem: v.stem, choices: l.perm.map((id) => v.choicesFull.find((c) => c.id === id)!),
          ...(v.type === 'matching' ? { prompts: (l.promptPerm ?? []).map((id) => v.promptsFull?.find((p) => p.id === id) ?? { id, doc: v.stem }) } : {}),
          answer: k.answer, response: x?.response ?? null, correct: x?.correct ?? null, score: x?.score ?? 0, points: l.points,
          manualScore: x?.manualScore ?? null, feedback: x?.feedback ?? null, gradedBy: x?.gradedBy ?? null, gradedAt: iso(x?.gradedAt ?? null),
        };
      }),
    };
  }

  /**
   * POST LEARNING_PATHS.attemptAction(id, 'grade') — per-item manual scores (0 … the item's points: else 422
   * learn_grade_invalid {itemNo, points}; null clears one), the grader's feedback, who and when; the attempt's score is
   * Σ (manual ?? automatic); `graded` once no answered essay waits (until then `needs_grading`, the score provisional and
   * out of «الاختبارات»); audited; the exams follow.
   */
  async grade(attemptId: number, b: AttemptGradeBody): Promise<LrnAttemptDetailDto> {
    const who = actor();
    await runInTx(async (tx) => {
      const a = await one<AttemptRow>(tx, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId} for update`);
      if (!a) throw learnError('learn_item_not_found');
      await this.gradedQuiz(tx, a.quizId);
      if (!FINAL.has(a.status)) throw learnError('learn_attempt_closed');
      for (const it of b.items) {
        const l = a.layout[it.itemNo - 1];
        if (!l) throw validation('items', 'item');
        if (it.manualScore !== null && (it.manualScore > l.points || it.manualScore < 0)) throw learnError('learn_grade_invalid', { itemNo: it.itemNo, points: l.points });
        await tx.execute(sql`
          insert into lrn_attempt_answers (attempt_id, item_no, qv_id, manual_score, feedback, graded_by, graded_at)
          values (${attemptId}, ${it.itemNo}, ${l.qv}, ${it.manualScore}, ${it.feedback ?? null}, ${it.manualScore === null ? null : who.userId}, ${it.manualScore === null ? null : sql`now()`})
          on conflict (attempt_id, item_no) do update set manual_score = excluded.manual_score, feedback = coalesce(excluded.feedback, lrn_attempt_answers.feedback),
            graded_by = excluded.graded_by, graded_at = excluded.graded_at`);
      }
      const t = await one<{ t: number; pending: number }>(tx, sql`
        select coalesce(sum(coalesce(x.manual_score, x.score, 0)), 0) as t,
          count(*) filter (where q.type = any(${pgArray([...MANUAL])}::text[]) and x.response is not null and x.manual_score is null)::int as pending
        from lrn_attempt_answers x left join lrn_question_versions v on v.id = x.qv_id left join lrn_questions q on q.id = v.question_id
        where x.attempt_id = ${attemptId}`);
      const pendingLeft = (t?.pending ?? 0) > 0;
      const score = round2(Number(t?.t ?? 0));
      const status = pendingLeft ? a.status : 'graded';
      await tx.execute(sql`
        update lrn_attempts set score = ${score}, status = ${status}, needs_grading = ${pendingLeft}, graded_by = ${who.userId}, graded_at = now()
        where id = ${attemptId}`);
      await audit(tx, { userId: who.userId, model: 'lrn-attempt', recordId: attemptId, action: 'update', ip: who.ip, changes: { score: [a.score, score], status: [a.status, status], items: b.items.map((x) => x.itemNo) } });
      await syncQuizResults(tx, a.quizId, who, [a.studentId]);
    });
    return this.detail(attemptId);
  }

  /** POST LEARNING_PATHS.attemptAction(id, 'void') — with a reason (audited); the exams follow. */
  async void(attemptId: number, b: AttemptVoidBody): Promise<LrnAttemptDetailDto> {
    const who = actor();
    await runInTx(async (tx) => {
      const a = await one<AttemptRow>(tx, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId} for update`);
      if (!a) throw learnError('learn_item_not_found');
      await this.gradedQuiz(tx, a.quizId);
      if (a.status === 'void') return;
      await tx.execute(sql`update lrn_attempts set status = 'void', void_reason = ${b.reason}, submitted_at = coalesce(submitted_at, now()) where id = ${attemptId}`);
      await audit(tx, { userId: who.userId, model: 'lrn-attempt', recordId: attemptId, action: 'void', ip: who.ip, changes: { status: [a.status, 'void'], reason: [null, b.reason] } });
      await syncQuizResults(tx, a.quizId, who, [a.studentId]);
    });
    return this.detail(attemptId);
  }

  /** POST LEARNING_PATHS.attemptAction(id, 'reopen') — «إتاحة محاولة إضافية»: one more attempt for that student. */
  async reopen(attemptId: number): Promise<LrnAttemptDetailDto> {
    const who = actor();
    await runInTx(async (tx) => {
      const a = await one<AttemptRow>(tx, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId} for update`);
      if (!a) throw learnError('learn_item_not_found');
      await this.gradedQuiz(tx, a.quizId);
      const extra = (a.flags?.['extraAttempts'] ?? 0) + 1;
      await tx.execute(sql`update lrn_attempts set flags = flags || jsonb_build_object('extraAttempts', ${extra}::int) where id = ${attemptId}`);
      await audit(tx, { userId: who.userId, model: 'lrn-attempt', recordId: attemptId, action: 'reopen', ip: who.ip, changes: { extraAttempts: [extra - 1, extra] } });
    });
    return this.detail(attemptId);
  }
}
