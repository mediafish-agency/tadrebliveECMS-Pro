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
 * grade (manual scores per item; P3 types — any type in P1), void with a reason (audited; the exams follow), reopen
 * («إتاحة محاولة إضافية»: one extra attempt for that student, kept as flags.extraAttempts on the attempt).
 */
import { randomInt } from 'node:crypto';
import { Inject, Injectable, Optional, UnprocessableEntityException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import {
  FINAL_ATTEMPT_STATUSES, scoreResponse,
  type AttemptAnswersRequest, type AttemptItemView, type AttemptLayoutItem, type AttemptResult, type AttemptReview, type AttemptStatus, type AttemptView,
  type L, type LearnAttemptSummary, type LrnAttemptDetailDto, type LrnAttemptRow, type LrnDoc, type QuestionAnswer, type QuestionResponse,
  type QuizIntro, type QuizSettings,
} from '@ecms/shared';
import { currentPortal } from '../../portal/contracts.js';
import { logPortalAccess } from '../../portal/data/access-log.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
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
import { syncQuizResults } from './exam-link.js';
import { buildLayout, layoutMax, publicationSize, type PubItem } from './layout.js';
import { layoutVersions, readQuizSettings } from './quizzes.service.js';
import type { AttemptGradeBody, AttemptListQuery, AttemptNextBody, AttemptVoidBody } from './schemas.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const iso = (v: Date | string | null): string | null => (v === null || v === undefined ? null : (v instanceof Date ? v : new Date(v)).toISOString());
const validation = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });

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
/** flags that are not anti-cheat signals */
const NON_SIGNAL_FLAGS = new Set(['extraAttempts']);
const SAVES_PER_MINUTE = 60;

/** The end of an attempt's saving window: deadline + grace (null = none). */
const closesAt = (a: Pick<AttemptRow, 'deadlineAt'>, s: Pick<QuizSettings, 'graceSec'>): number | null =>
  a.deadlineAt ? new Date(a.deadlineAt).getTime() + s.graceSec * 1000 : null;

/** Is the quiz closed for the review `full_after_close` (and for new attempts)? */
export const quizClosed = (status: string, s: Pick<QuizSettings, 'availableUntil'>, now = Date.now()): boolean =>
  status === 'closed' || (!!s.availableUntil && new Date(s.availableUntil).getTime() < now);

/** One-per-page WITHOUT going back: only the cursor's item is served. */
const cursorMode = (s: Pick<QuizSettings, 'onePerPage' | 'allowBack'>): boolean => s.onePerPage && !s.allowBack;

/**
 * The learner names a choice by its PLACE in the attempt (`c1` = the first shown, …), never by its stored id (p9-int,
 * the security review; plan §8.4: the choice ids' meaning is never in a learner DTO): stored ids keep the order the
 * teacher wrote them in (often the right answer first; the Excel import's column «أ» is c1), so serving them would undo
 * the shuffle. The attempt's layout `perm` (stored ids in display order) translates both ways; responses are stored and
 * scored with the stored ids.
 */
const shownId = (perm: readonly string[], stored: string): string => {
  const i = perm.indexOf(stored);
  return i < 0 ? stored : `c${i + 1}`;
};
const storedId = (perm: readonly string[], shown: string): string | null => {
  const m = /^c([1-9][0-9]?)$/.exec(shown);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= perm.length ? perm[n - 1]! : null;
};
/** A learner's response (places) → the stored ids (null: a place the item does not have). */
function toStored(perm: readonly string[], r: QuestionResponse): QuestionResponse | null {
  if ('value' in r) return r;
  if ('choice' in r) {
    const c = storedId(perm, r.choice);
    return c ? { choice: c } : null;
  }
  const cs = r.choices.map((c) => storedId(perm, c));
  return cs.every((c): c is string => !!c) ? { choices: cs } : null;
}
/** A stored response → the learner's places. */
function toShown(perm: readonly string[], r: QuestionResponse | null): QuestionResponse | null {
  if (!r || 'value' in r) return r;
  if ('choice' in r) return { choice: shownId(perm, r.choice) };
  return { choices: r.choices.map((c) => shownId(perm, c)) };
}
/** The key in the learner's places (the full review). */
function answerShown(perm: readonly string[], a: QuestionAnswer): QuestionAnswer {
  return 'value' in a ? a : { correct: a.correct.map((c) => shownId(perm, c)) };
}

/** A response fits the item (its type, the attempt's own choice ids — stored ids). */
function fits(type: string, perm: readonly string[], r: QuestionResponse): boolean {
  if (type === 'true_false') return 'value' in r;
  if (type === 'mcq_single') return 'choice' in r && perm.includes(r.choice);
  if (!('choices' in r)) return false;
  return new Set(r.choices).size === r.choices.length && r.choices.every((c) => perm.includes(c));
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
   * Score and close one attempt (in `tx`): every layout item scored against its version's key; the score, the max, the
   * status; the exams. A no-op unless it is still in progress.
   */
  async finalize(tx: TenantConn, attemptId: number, status: 'submitted' | 'auto_submitted'): Promise<void> {
    const a = await one<AttemptRow>(tx, sql`select ${ATTEMPT_COLS} from lrn_attempts a where a.id = ${attemptId} for update`);
    if (!a || a.status !== 'in_progress') return;
    const versions = await layoutVersions(tx, a.layout.map((l) => l.qv));
    const saved = new Map((await rows<{ itemNo: number; response: QuestionResponse | null }>(tx, sql`
      select item_no as "itemNo", response from lrn_attempt_answers where attempt_id = ${attemptId}`)).map((x) => [x.itemNo, x.response]));
    let total = 0;
    const itemNos: number[] = [];
    const qvs: number[] = [];
    const correct: (boolean | null)[] = [];
    const scores: number[] = [];
    a.layout.forEach((l, i) => {
      const v = versions.get(l.qv);
      const r = v ? scoreResponse(v.type, v.answer, v.scoring, l.points, saved.get(i + 1) ?? null) : { correct: null, score: 0 };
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
    await tx.execute(sql`
      update lrn_attempts set status = ${status}, submitted_at = now(), score = ${round2(total)}, max_score = ${layoutMax(a.layout)}
      where id = ${attemptId}`);
    await syncQuizResults(tx, a.quizId, { userId: null, ip: null }, [a.studentId]);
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
    const answers = await rows<{ itemNo: number; response: QuestionResponse | null; savedAt: Date }>(conn, sql`
      select item_no as "itemNo", response, saved_at as "savedAt" from lrn_attempt_answers where attempt_id = ${a.id} order by item_no`);
    const byNo = new Map(answers.map((x) => [x.itemNo, x.response]));
    const items: AttemptItemView[] = indexes.map((i) => {
      const l = a.layout[i]!;
      const v = versions.get(l.qv)!;
      return {
        itemNo: i + 1, type: v.type, stem: v.stem,
        choices: l.perm.map((id, k) => ({ id: `c${k + 1}`, doc: v.choicesFull.find((c) => c.id === id)!.doc })),
        response: toShown(l.perm, byNo.get(i + 1) ?? null),
      };
    });
    const last = answers.reduce<Date | null>((m, x) => (!m || new Date(x.savedAt) > m ? new Date(x.savedAt) : m), null);
    return {
      docMedia: await docMediaFor(conn, items.flatMap((it) => [it.stem, ...it.choices.map((c) => c.doc)])),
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
      const row = await one<{ id: number }>(tx, sql`
        insert into lrn_attempts (quiz_id, publication_id, student_id, identity_id, attempt_no, seed, layout, deadline_at, max_score)
        values (${quizId}, ${pub.id}, ${studentId}, ${p.identityId}, ${(no?.n ?? 0) + 1}, ${seed}, ${JSON.stringify(layout)}::jsonb,
          ${deadline ? deadline.toISOString() : null}::timestamptz, ${layoutMax(layout)})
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

  private async saveOne(tx: TenantConn, a: AttemptRow, itemNo: number, shown: QuestionResponse | null): Promise<void> {
    const l = a.layout[itemNo - 1];
    if (!l) throw validation('answers', 'item');
    const response = shown === null ? null : toStored(l.perm, shown);
    if (shown !== null && response === null) throw validation('answers', 'response');
    if (response !== null) {
      const v = (await layoutVersions(tx, [l.qv])).get(l.qv)!;
      if (!fits(v.type, l.perm, response)) throw validation('answers', 'response');
      if (Buffer.byteLength(JSON.stringify(response)) > 4096) throw validation('answers', 'response');
    }
    await tx.execute(sql`
      insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response, saved_at) values (${a.id}, ${itemNo}, ${l.qv}, ${response === null ? null : JSON.stringify(response)}::jsonb, now())
      on conflict (attempt_id, item_no) do update set response = excluded.response, saved_at = now()`);
  }

  /** PUT LEARN_PATHS.student(id).answers(attemptId) — the batch autosave. */
  async saveAnswers(studentId: number, attemptId: number, b: AttemptAnswersRequest): Promise<{ savedAt: string }> {
    const { a, settings } = await this.writable(studentId, attemptId);
    this.rate(attemptId);
    const cm = cursorMode(settings);
    await runInTx(async (tx) => {
      const locked = await one<{ status: string; cursor: number }>(tx, sql`select status, cursor from lrn_attempts where id = ${attemptId} for update`);
      if (locked?.status !== 'in_progress') throw learnError('learn_attempt_closed');
      for (const x of b.answers) {
        if (cm && x.item !== locked.cursor + 1) throw validation('answers', 'item_not_current');
        await this.saveOne(tx, a, x.item, x.response);
      }
      if (b.events && settings.antiCheat.recordEvents) {
        const add = Object.entries(b.events).filter(([, n]) => typeof n === 'number' && n > 0);
        if (add.length) {
          const flags = { ...a.flags };
          for (const [k, n] of add) flags[k] = Math.min(1e9, (flags[k] ?? 0) + (n as number));
          await tx.execute(sql`update lrn_attempts set flags = ${JSON.stringify(flags)}::jsonb where id = ${attemptId}`);
        }
      }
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
      await this.saveOne(tx, a, b.item, b.response);
      await tx.execute(sql`update lrn_attempts set cursor = cursor + 1 where id = ${attemptId}`);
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
    const versions = await layoutVersions(conn, a.layout.map((l) => l.qv));
    const answers = new Map((await rows<{ itemNo: number; response: QuestionResponse | null; correct: boolean | null }>(conn, sql`
      select item_no as "itemNo", response, correct from lrn_attempt_answers where attempt_id = ${a.id}`)).map((x) => [x.itemNo, x]));
    const items: AttemptReview['items'] = a.layout.map((l, i) => {
      const v = versions.get(l.qv)!;
      const ans = answers.get(i + 1);
      return {
        itemNo: i + 1, type: v.type, stem: v.stem, choices: l.perm.map((id, k) => ({ id: `c${k + 1}`, doc: v.choicesFull.find((c) => c.id === id)!.doc })),
        response: toShown(l.perm, ans?.response ?? null), correct: ans?.correct ?? null,
        ...(full ? { answer: answerShown(l.perm, v.answer), ...(settings.showExplanations ? { explanation: v.explanation ?? null } : {}) } : {}),
      };
    });
    const docs = items.flatMap((it) => [it.stem, ...it.choices.map((c) => c.doc), ...(full && settings.showExplanations ? [it.explanation ?? null] : [])]);
    return { ...base, ...scored, items, docMedia: await docMediaFor(conn, docs) };
  }

  /* ================================================================ the staff */

  /** The quiz a grader may see (404 otherwise); `s` the caller's scope (default: a grader's — 403 without quiz:grade). */
  private async gradedQuiz(conn: TenantConn, quizId: number, s: AuthorScope = graderScope()): Promise<{ id: number; teacherId: number | null }> {
    const q = await one<{ id: number; teacherId: number | null }>(conn, sql`select id, teacher_id as "teacherId" from lrn_quizzes where id = ${quizId}`);
    if (!q) throw learnError('learn_item_not_found');
    assertRead(s, q.teacherId);
    return q;
  }

  private signals(flags: Record<string, number>): Record<string, number> {
    return Object.fromEntries(Object.entries(flags ?? {}).filter(([k, v]) => !NON_SIGNAL_FLAGS.has(k) && typeof v === 'number' && v > 0));
  }

  private rowOf(a: AttemptRow & { code: string; name: string }): LrnAttemptRow {
    return {
      id: a.id, student: { id: a.studentId, code: a.code, name: a.name }, attemptNo: a.attemptNo, status: a.status, score: a.score, maxScore: a.maxScore,
      needsGrading: a.needsGrading, startedAt: iso(a.startedAt)!, submittedAt: iso(a.submittedAt),
      durationSec: a.submittedAt ? Math.max(0, Math.round((new Date(a.submittedAt).getTime() - new Date(a.startedAt).getTime()) / 1000)) : null,
      flags: this.signals(a.flags),
    };
  }

  /**
   * GET LEARNING_PATHS.quizAttempts(id) ?status&flagged (expired attempts are finalized first) — an author's or a
   * grader's (quizReaderScope, p9-int); the detail and the grading stay quiz:grade.
   */
  async list(quizId: number, q: AttemptListQuery): Promise<LrnAttemptRow[]> {
    const s = quizReaderScope();
    const conn = tdb();
    await this.gradedQuiz(conn, quizId, s);
    await this.finalizeExpired(conn, { quizId });
    const list = await rows<AttemptRow & { code: string; name: string }>(conn, sql`
      select ${ATTEMPT_COLS}, s.code, s.name_ar as name from lrn_attempts a join students s on s.id = a.student_id
      where a.quiz_id = ${quizId} ${q.status ? sql`and a.status = ${q.status}` : sql``}
      order by s.name_ar, a.attempt_no`);
    return list.map((a) => this.rowOf(a)).filter((r) => !q.flagged || Object.keys(r.flags).length > 0);
  }

  /** GET LEARNING_PATHS.attempt(id) — the staff's full view (the key included). */
  async detail(attemptId: number, conn: TenantConn = tdb()): Promise<LrnAttemptDetailDto> {
    const a = await one<AttemptRow & { code: string; name: string }>(conn, sql`
      select ${ATTEMPT_COLS}, s.code, s.name_ar as name from lrn_attempts a join students s on s.id = a.student_id where a.id = ${attemptId}`);
    if (!a) throw learnError('learn_item_not_found');
    await this.gradedQuiz(conn, a.quizId);
    const versions = await layoutVersions(conn, a.layout.map((l) => l.qv));
    const answers = new Map((await rows<{ itemNo: number; response: QuestionResponse | null; correct: boolean | null; score: number | null; manualScore: number | null; feedback: string | null }>(conn, sql`
      select item_no as "itemNo", response, correct, score, manual_score as "manualScore", feedback from lrn_attempt_answers where attempt_id = ${attemptId}`)).map((x) => [x.itemNo, x]));
    return {
      ...this.rowOf(a), quizId: a.quizId,
      items: a.layout.map((l, i) => {
        const v = versions.get(l.qv)!;
        const x = answers.get(i + 1);
        return {
          itemNo: i + 1, qv: l.qv, type: v.type, stem: v.stem, choices: l.perm.map((id) => v.choicesFull.find((c) => c.id === id)!), answer: v.answer,
          response: x?.response ?? null, correct: x?.correct ?? null, score: x?.score ?? 0, points: l.points, manualScore: x?.manualScore ?? null, feedback: x?.feedback ?? null,
        };
      }),
    };
  }

  /** POST LEARNING_PATHS.attemptAction(id, 'grade') — manual scores (≤ the item's points); the exams follow. */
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
        if (it.manualScore !== null && it.manualScore > l.points) throw validation('items', 'over_points');
        await tx.execute(sql`
          insert into lrn_attempt_answers (attempt_id, item_no, qv_id, manual_score, feedback) values (${attemptId}, ${it.itemNo}, ${l.qv}, ${it.manualScore}, ${it.feedback ?? null})
          on conflict (attempt_id, item_no) do update set manual_score = excluded.manual_score, feedback = coalesce(excluded.feedback, lrn_attempt_answers.feedback)`);
      }
      const total = await one<{ t: number }>(tx, sql`select coalesce(sum(coalesce(manual_score, score, 0)), 0) as t from lrn_attempt_answers where attempt_id = ${attemptId}`);
      await tx.execute(sql`
        update lrn_attempts set score = ${round2(Number(total?.t ?? 0))}, status = 'graded', needs_grading = false, graded_by = ${who.userId}, graded_at = now()
        where id = ${attemptId}`);
      await audit(tx, { userId: who.userId, model: 'lrn-attempt', recordId: attemptId, action: 'update', ip: who.ip, changes: { score: [a.score, round2(Number(total?.t ?? 0))], status: [a.status, 'graded'] } });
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
