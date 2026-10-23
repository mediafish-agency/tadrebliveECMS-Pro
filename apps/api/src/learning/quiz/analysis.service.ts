/**
 * GET LEARNING_PATHS.quizAnalysis(id) (quiz:grade; a teacher-limited grader's own quizzes) — the item analysis of
 * analysis.ts over the quiz's FINALIZED attempts (submitted, auto_submitted, graded; void ones never count), cached in
 * `lrn_item_stats`: one row per question version with p / d / r_pb and, in `distractors`, the whole item and the quiz's
 * figures under a FINGERPRINT of the attempts (ids, statuses, scores and the latest regrade / grading time). A read whose
 * fingerprint matches the cache answers from it; any change of the attempts (a submit, a grade, a void, a regrade)
 * recomputes and replaces the rows.
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  ANSWER_LETTERS, docPreview, FINAL_ATTEMPT_STATUSES,
  type AnyQuestionResponse, type AttemptLayoutItem, type LrnItemAnalysisDto,
} from '@ecms/shared';
import { ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { assertRead, graderScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { analyse, type AnalysisAttempt, type AnalysisVersion } from './analysis.js';
import { layoutVersions } from './quizzes.service.js';

const FINAL = pgArray([...FINAL_ATTEMPT_STATUSES]);
/** Types with partial credit under `proportional` scoring. */
const PARTIAL = new Set(['mcq_multi', 'cloze', 'matching', 'ordering']);

interface Cached {
  fp: string;
  item: LrnItemAnalysisDto['items'][number];
  quiz: Omit<LrnItemAnalysisDto, 'items' | 'computedAt' | 'quizId'>;
  order: number;
}

@Injectable()
export class LearningAnalysisService {
  async analysis(quizId: number): Promise<LrnItemAnalysisDto> {
    const s = graderScope();
    const conn = tdb();
    const quiz = await one<{ teacherId: number | null }>(conn, sql`select teacher_id as "teacherId" from lrn_quizzes where id = ${quizId}`);
    if (!quiz) throw learnError('learn_item_not_found');
    assertRead(s, quiz.teacherId);
    const fp = (await one<{ fp: string }>(conn, sql`
      select md5(coalesce(string_agg(id || ':' || status || ':' || coalesce(score::text, '') || ':' || coalesce(extract(epoch from greatest(regraded_at, graded_at))::text, ''), ',' order by id), '')
        || ':' || ${ctx().lang}) as fp
      from lrn_attempts where quiz_id = ${quizId} and status = any(${FINAL}::text[])`))!.fp;
    const cached = await rows<{ distractors: Cached | null; computedAt: Date }>(conn, sql`
      select distractors, computed_at as "computedAt" from lrn_item_stats where quiz_id = ${quizId}`);
    if (cached.length && cached.every((c) => c.distractors?.fp === fp)) {
      const list = cached.map((c) => c.distractors!).sort((a, b) => a.order - b.order);
      return { quizId, ...list[0]!.quiz, items: list.map((c) => c.item), computedAt: new Date(cached[0]!.computedAt).toISOString() };
    }
    const dto = await this.compute(conn, quizId);
    await runInTx(async (tx) => {
      await tx.execute(sql`delete from lrn_item_stats where quiz_id = ${quizId}`);
      const { items, computedAt: _c, quizId: _q, ...quizFigures } = dto;
      for (const [order, item] of items.entries()) {
        const payload: Cached = { fp, item, quiz: quizFigures, order };
        await tx.execute(sql`
          insert into lrn_item_stats (quiz_id, qv_id, n, p, d, rpb, distractors, computed_at)
          values (${quizId}, ${item.qv}, ${item.n}, ${item.p}, ${item.d}, ${item.rpb}, ${JSON.stringify(payload)}::jsonb, ${dto.computedAt}::timestamptz)
          on conflict (quiz_id, qv_id) do update set n = excluded.n, p = excluded.p, d = excluded.d, rpb = excluded.rpb, distractors = excluded.distractors,
            computed_at = excluded.computed_at`);
      }
    });
    return dto;
  }

  /** Read the finalized attempts and their items, then analyse them. */
  private async compute(conn: TenantConn, quizId: number): Promise<LrnItemAnalysisDto> {
    const attemptsRaw = await rows<{ id: number; score: number | null; maxScore: number | null; layout: AttemptLayoutItem[] }>(conn, sql`
      select id, score, max_score as "maxScore", layout from lrn_attempts where quiz_id = ${quizId} and status = any(${FINAL}::text[]) order by id`);
    const answers = attemptsRaw.length ? await rows<{ attemptId: number; itemNo: number; qvId: number; response: AnyQuestionResponse | null; score: number | null; manualScore: number | null }>(conn, sql`
      select attempt_id as "attemptId", item_no as "itemNo", qv_id as "qvId", response, score, manual_score as "manualScore"
      from lrn_attempt_answers where attempt_id = any(${pgArray(attemptsRaw.map((a) => a.id))}::int[])`) : [];
    const byKey = new Map(answers.map((x) => [`${x.attemptId}:${x.itemNo}`, x]));
    const qvs = [...new Set(attemptsRaw.flatMap((a) => a.layout.map((l) => l.qv)))];
    const versions = await layoutVersions(conn, qvs);
    const letters = ANSWER_LETTERS[ctx().lang === 'en' ? 'en' : 'ar'];
    const attempts: AnalysisAttempt[] = attemptsRaw.map((a) => ({
      id: a.id, score: a.score ?? 0, maxScore: a.maxScore ?? 0,
      items: a.layout.map((l, i) => {
        const x = byKey.get(`${a.id}:${i + 1}`);
        const r = x?.response ?? null;
        const chosen = !r ? [] : 'choice' in r ? [r.choice] : 'choices' in r ? r.choices : [];
        return { qv: l.qv, score: x?.manualScore ?? x?.score ?? 0, points: l.points, chosen };
      }),
    }));
    // the items in the order the quiz shows them most often: by the first attempt that drew each, then by version
    const firstSeen = new Map<number, number>();
    attemptsRaw.forEach((a, ai) => a.layout.forEach((l, i) => { if (!firstSeen.has(l.qv)) firstSeen.set(l.qv, ai * 1000 + i); }));
    const list: AnalysisVersion[] = qvs.sort((x, y) => (firstSeen.get(x)! - firstSeen.get(y)!)).map((qv) => {
      const v = versions.get(qv)!;
      const choiceType = v.type === 'mcq_single' || v.type === 'mcq_multi';
      return {
        qv, questionId: v.questionId, versionNo: v.versionNo, type: v.type, stemPreview: docPreview(v.stem),
        dichotomous: v.type !== 'essay' && (!PARTIAL.has(v.type) || v.scoring.mode === 'all_or_nothing'),
        choices: choiceType ? v.choicesFull.map((c, k) => ({ id: c.id, letter: letters[k] ?? String(k + 1) })) : [],
        key: choiceType && 'correct' in v.answer ? v.answer.correct : [],
      };
    });
    return analyse(quizId, attempts, list, new Date().toISOString());
  }
}
