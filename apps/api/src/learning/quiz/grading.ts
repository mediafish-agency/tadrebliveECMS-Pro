/**
 * «التصحيح اليدوي» — the grading queue (L-T; @ecms/shared LrnGradingQueueRow; LEARNING_PATHS.gradingQueue): the finalized
 * attempts that wait for a grader (`needs_grading`: an answered essay without a manual score), oldest submission first,
 * with how many items are still pending; `quizId` narrows it to one quiz. quiz:grade; a teacher-limited grader sees their
 * own quizzes' attempts only. Short answers are graded on the same screen (any item's score may be set by hand), but they
 * never hold an attempt in the queue: they are scored automatically.
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { FINAL_ATTEMPT_STATUSES, MANUAL_QUESTION_TYPES, type L, type LrnGradingQueueRow } from '@ecms/shared';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import { graderScope, ownedFilter } from '../authoring/scope.js';
import type { GradingQueueQuery } from './schemas.js';

const iso = (v: Date | string | null): string | null => (v === null ? null : (v instanceof Date ? v : new Date(v)).toISOString());

@Injectable()
export class LearningGradingService {
  /** GET LEARNING_PATHS.gradingQueue ?quizId */
  async queue(q: GradingQueueQuery): Promise<LrnGradingQueueRow[]> {
    const s = graderScope();
    const list = await rows<{ attemptId: number; quizId: number; quizTitle: L; studentId: number; code: string; name: string; submittedAt: Date | null; pending: number }>(tdb(), sql`
      select a.id as "attemptId", a.quiz_id as "quizId", z.title as "quizTitle", s.id as "studentId", s.code, s.name_ar as name, a.submitted_at as "submittedAt",
        (select count(*)::int from lrn_attempt_answers x join lrn_question_versions v on v.id = x.qv_id join lrn_questions qq on qq.id = v.question_id
          where x.attempt_id = a.id and qq.type = any(${pgArray([...MANUAL_QUESTION_TYPES])}::text[]) and x.response is not null and x.manual_score is null) as pending
      from lrn_attempts a join lrn_quizzes z on z.id = a.quiz_id join students s on s.id = a.student_id
      where a.needs_grading and a.status = any(${pgArray([...FINAL_ATTEMPT_STATUSES])}::text[]) and ${ownedFilter(s, sql`z.teacher_id`)}
        ${q.quizId ? sql`and a.quiz_id = ${q.quizId}` : sql``}
      order by a.submitted_at nulls last, a.id limit 500`);
    return list.map((r) => ({
      attemptId: r.attemptId, quizId: r.quizId, quizTitle: r.quizTitle, student: { id: r.studentId, code: r.code, name: r.name },
      submittedAt: iso(r.submittedAt), pending: r.pending,
    }));
  }
}
