/**
 * «إعادة التصحيح» — regrade (Q2; docs/PHASE9-LMS-PLAN.md §8.5; @ecms/shared LrnRegradeRequest / LrnRegradeResponse).
 * When a key was wrong the teacher edits the question (a new version), then regrades: every FINALIZED attempt of the
 * quiz that drew any version of that question has the stored responses of those items scored again against the TARGET
 * version's key (`toVersionNo`, default the current one; choice / prompt / blank ids are stable across versions). quiz:grade,
 * a teacher-limited grader's own quizzes.
 *
 *   - THE DRY RUN IS THE APPLY: both run the very same writes in ONE transaction — the item rows (score, correct, and
 *     `qv_id` = the target version: the key a review then shows), each attempt's score (Σ manual ?? automatic: a grader's
 *     manual score is kept), `regraded_at`, an audit_log row per changed attempt, then the linked «الاختبارات» results
 *     (exam-link.ts syncQuizResults, read back to say which changed) — and the dry run ROLLS BACK. So what the dry run
 *     lists is exactly what the apply writes (quiz-regrade.int.spec.ts compares them).
 *   - Refused (422 learn_regrade_invalid {reason}): `not_in_quiz` (no attempt drew it and no publication holds it),
 *     `version` (no such version), `incompatible` {versionNo} (the target names a choice, prompt or blank the drawn
 *     version does not have, or ordering's items differ — those attempts saw other options: edit the question instead).
 *   - An essay is graded by hand: never regraded (its items are left as they are).
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  FINAL_ATTEMPT_STATUSES, lrnDocBlanks, MANUAL_QUESTION_TYPES, scoreResponse,
  type AnyQuestionResponse, type AttemptLayoutItem, type LrnRegradeResponse,
} from '@ecms/shared';
import { runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { actor } from '../../modules/billing/access.js';
import { audit } from '../../modules/billing/ledger.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { assertRead, graderScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { syncQuizResults } from './exam-link.js';
import { layoutVersions, type FullVersion } from './quizzes.service.js';
import type { RegradeBody } from './schemas.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const MANUAL: ReadonlySet<string> = new Set(MANUAL_QUESTION_TYPES);

/** Thrown inside the transaction to roll the dry run back with its answer. */
class DryRun extends Error {
  constructor(readonly result: LrnRegradeResponse) {
    super('dry run');
  }
}

/** Can `target`'s key score responses given to `from` (the ids it names exist there)? */
export function compatible(from: FullVersion, target: FullVersion): boolean {
  if (from.type !== target.type) return false;
  const ids = new Set(from.choices.map((c) => c.id));
  const a = target.answer;
  if ('correct' in a) return a.correct.every((c) => ids.has(c));
  if ('pairs' in a) {
    const prompts = new Set((from.prompts ?? []).map((p) => p.id));
    return Object.entries(a.pairs).every(([p, c]) => prompts.has(p) && ids.has(c));
  }
  if ('order' in a) return a.order.length === ids.size && a.order.every((c) => ids.has(c));
  if ('blanks' in a) {
    const blanks = new Set(lrnDocBlanks(from.stem));
    return Object.keys(a.blanks).every((b) => blanks.has(b));
  }
  return true;
}

@Injectable()
export class LearningRegradeService {
  /** POST LEARNING_PATHS.quizRegrade(id) — a dry run (`apply: false`) or the apply; the same answer either way. */
  async regrade(quizId: number, b: RegradeBody): Promise<LrnRegradeResponse> {
    const s = graderScope();
    try {
      return await runInTx(async (tx) => {
        const quiz = await one<{ id: number; teacherId: number | null }>(tx, sql`select id, teacher_id as "teacherId" from lrn_quizzes where id = ${quizId} for update`);
        if (!quiz) throw learnError('learn_item_not_found');
        assertRead(s, quiz.teacherId);
        const result = await this.run(tx, quizId, b);
        if (!b.apply) throw new DryRun({ ...result, applied: false });
        return result;
      });
    } catch (e) {
      if (e instanceof DryRun) return e.result;
      throw e;
    }
  }

  /** The regrade's writes in `tx` (the caller commits them, or rolls the dry run back). */
  private async run(tx: TenantConn, quizId: number, b: RegradeBody): Promise<LrnRegradeResponse> {
    const who = actor();
    const versions = await rows<{ id: number; versionNo: number }>(tx, sql`
      select id, version_no as "versionNo" from lrn_question_versions where question_id = ${b.questionId} order by version_no`);
    const used = await one<{ x: number }>(tx, sql`
      select 1 as x from lrn_quiz_publications p cross join lateral jsonb_array_elements(p.items) it
      where p.quiz_id = ${quizId} and ((it->>'qv')::int = any(${pgArray(versions.map((v) => v.id))}::int[])
        or (it ? 'candidates' and exists (select 1 from jsonb_array_elements(it->'candidates') c where c::int = any(${pgArray(versions.map((v) => v.id))}::int[]))))
      limit 1`);
    if (!versions.length || !used) throw learnError('learn_regrade_invalid', { reason: 'not_in_quiz' });
    const q = await one<{ currentVersionId: number }>(tx, sql`select current_version_id as "currentVersionId" from lrn_questions where id = ${b.questionId}`);
    const targetRow = b.toVersionNo !== undefined ? versions.find((v) => v.versionNo === b.toVersionNo) : versions.find((v) => v.id === q?.currentVersionId);
    if (!targetRow) throw learnError('learn_regrade_invalid', { reason: 'version' });
    const qvIds = new Set(versions.map((v) => v.id));

    const attempts = await rows<{ id: number; studentId: number; code: string; name: string; score: number | null; layout: AttemptLayoutItem[] }>(tx, sql`
      select a.id, a.student_id as "studentId", s.code, s.name_ar as name, a.score, a.layout
      from lrn_attempts a join students s on s.id = a.student_id
      where a.quiz_id = ${quizId} and a.status = any(${pgArray([...FINAL_ATTEMPT_STATUSES])}::text[])
        and exists (select 1 from jsonb_array_elements(a.layout) l where (l->>'qv')::int = any(${pgArray([...qvIds])}::int[]))
        ${b.attemptIds?.length ? sql`and a.id = any(${pgArray(b.attemptIds)}::int[])` : sql``}
      order by a.id
      for update of a`);
    const answers = attempts.length ? await rows<{ attemptId: number; itemNo: number; qvId: number; response: AnyQuestionResponse | null; score: number | null; correct: boolean | null; manualScore: number | null }>(tx, sql`
      select attempt_id as "attemptId", item_no as "itemNo", qv_id as "qvId", response, score, correct, manual_score as "manualScore"
      from lrn_attempt_answers where attempt_id = any(${pgArray(attempts.map((a) => a.id))}::int[])`) : [];
    const byAttempt = new Map<number, typeof answers>();
    for (const x of answers) byAttempt.set(x.attemptId, [...(byAttempt.get(x.attemptId) ?? []), x]);
    const vmap = await layoutVersions(tx, [targetRow.id, ...attempts.flatMap((a) => a.layout.map((l) => l.qv)).filter((v) => qvIds.has(v)), ...answers.map((x) => x.qvId).filter((v) => qvIds.has(v))]);
    const target = vmap.get(targetRow.id)!;
    const from = new Set<number>();
    const changes: LrnRegradeResponse['changes'] = [];
    const changedStudents = new Set<number>();
    let unchanged = 0;
    const examBefore = await this.examScores(tx, quizId, attempts.map((a) => a.studentId));

    for (const a of attempts) {
      const mine = byAttempt.get(a.id) ?? [];
      let total = 0;
      let touched = false;
      for (let i = 0; i < a.layout.length; i++) {
        const l = a.layout[i]!;
        const x = mine.find((y) => y.itemNo === i + 1);
        const drawn = qvIds.has(l.qv);
        if (!drawn || MANUAL.has(target.type)) {
          total += x?.manualScore ?? x?.score ?? 0;
          continue;
        }
        const shown = vmap.get(l.qv)!;
        from.add(shown.versionNo);
        if (!compatible(shown, target)) throw learnError('learn_regrade_invalid', { reason: 'incompatible', versionNo: shown.versionNo });
        const r = scoreResponse(target.type, target.answer, target.scoring, l.points, x?.response ?? null);
        total += x?.manualScore ?? r.score;
        if (!x || x.score !== r.score || x.correct !== r.correct || x.qvId !== target.id) {
          touched = true;
          await tx.execute(sql`
            insert into lrn_attempt_answers (attempt_id, item_no, qv_id, response, score, correct) values (${a.id}, ${i + 1}, ${target.id}, null, ${r.score}, ${r.correct})
            on conflict (attempt_id, item_no) do update set qv_id = excluded.qv_id, score = excluded.score, correct = excluded.correct`);
        }
      }
      const after = round2(total);
      const before = a.score ?? 0;
      if (touched || after !== before) {
        await tx.execute(sql`update lrn_attempts set score = ${after}, regraded_at = now() where id = ${a.id}`);
      }
      if (after !== before) {
        await audit(tx, { userId: who.userId, model: 'lrn-attempt', recordId: a.id, action: 'regrade', ip: who.ip, changes: { score: [before, after], questionId: b.questionId, toVersionNo: target.versionNo } });
        changes.push({ attemptId: a.id, student: { id: a.studentId, code: a.code, name: a.name }, before, after, examUpdated: false });
        changedStudents.add(a.studentId);
      } else {
        unchanged++;
      }
    }
    if (changedStudents.size) {
      await syncQuizResults(tx, quizId, who, [...changedStudents]);
      const examAfter = await this.examScores(tx, quizId, [...changedStudents]);
      for (const c of changes) c.examUpdated = (examBefore.get(c.student.id) ?? '') !== (examAfter.get(c.student.id) ?? '');
    }
    return { applied: true, questionId: b.questionId, fromVersionNos: [...from].sort((x, y) => x - y), toVersionNo: target.versionNo, changes, unchanged };
  }

  /** The linked exams' results of these students, one comparable string each. */
  private async examScores(tx: TenantConn, quizId: number, studentIds: readonly number[]): Promise<Map<number, string>> {
    if (!studentIds.length) return new Map();
    const list = await rows<{ studentId: number; v: string }>(tx, sql`
      select r.student_id as "studentId", string_agg(r.exam_id || ':' || coalesce(r.score::text, '-'), ',' order by r.exam_id) as v
      from exam_results r join lrn_exam_links l on l.exam_id = r.exam_id
      where l.quiz_id = ${quizId} and r.student_id = any(${pgArray([...studentIds])}::int[]) group by r.student_id`);
    return new Map(list.map((x) => [x.studentId, x.v]));
  }
}
