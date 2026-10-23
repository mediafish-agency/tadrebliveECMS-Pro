/**
 * Quiz results → «الاختبارات» (L-Q1; docs/PHASE9-LMS-PLAN.md §8.9, D20): lrn_exam_links is the ONLY bridge — exams and
 * exam_results keep their meaning, publishing stays a staff action in «الاختبارات», so the portal's results tab and the
 * WhatsApp result messages work unchanged.
 *   - LINK («تسجيل الدرجة في الاختبارات», PUT LEARNING_PATHS.quizExams; learning:teach + exam:create): one exam per
 *     group, ONE series (modules/marks/exams.service.ts createExams, with the series' key when the quiz already has one):
 *     title = the quiz's, date = the window's end (Cairo) or today, max_score = scaleTo or the quiz's total, note
 *     «اختبار إلكتروني»; every group in the user's scope (a teacher-limited user's own groups: else 403
 *     learn_exam_link_forbidden) and equivalent (same teacher, subject, grade: else 422 exam_groups_invalid); a group
 *     left out loses its link (its exam stays in «الاختبارات», with whatever was typed there).
 *   - RESULTS (syncQuizResults: after a submit, an auto-submit, a grade, a void, a link): for each linked exam, each
 *     student with a finalized attempt gets `scorePolicy`'s ratio (best / last / average of score ÷ max) × the exam's
 *     max_score, upserted through saveExamResults (so the sheet's rules hold: a student not on the exam's sheet is
 *     skipped); a student whose attempts were all voided loses the result only when it is still the quiz's (note
 *     «اختبار إلكتروني»). Off while lrn_settings.results_to_exams is off. An attempt waiting for a grader (an answered
 *     essay, L-T: `needs_grading`) counts only once graded — its score is provisional until then.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, EXAM_ERRORS, FINAL_ATTEMPT_STATUSES, MARKS_LIMITS, QuizSettingsSchema, type ScorePolicy } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { createExams, saveExamResults, type Actor } from '../../modules/marks/exams.service.js';
import { learnError } from '../learning-http.js';

/** exam_results.note of a quiz's result (what tells it from a mark typed in «الاختبارات»). */
export const QUIZ_RESULT_NOTE = 'اختبار إلكتروني';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The ratio (0–1) a student's finalized attempts give under the policy (null = none). */
export function policyRatio(policy: ScorePolicy, attempts: readonly { score: number; maxScore: number; submittedAt: Date | string }[]): number | null {
  const list = attempts.filter((a) => a.maxScore > 0).map((a) => ({ r: Math.max(0, Math.min(1, a.score / a.maxScore)), at: new Date(a.submittedAt).getTime() }));
  if (!list.length) return null;
  if (policy === 'last') return list.sort((a, b) => b.at - a.at)[0]!.r;
  if (policy === 'average') return list.reduce((n, x) => n + x.r, 0) / list.length;
  return Math.max(...list.map((x) => x.r));
}

/** Write the quiz's results into its linked exams (all students, or `studentIds`). */
export async function syncQuizResults(tx: TenantConn, quizId: number, actor: Actor, studentIds?: readonly number[]): Promise<void> {
  const cfg = await one<{ on: boolean }>(tx, sql`select results_to_exams as on from lrn_settings where id = 1`);
  if (cfg && !cfg.on) return;
  const links = await rows<{ examId: number; maxScore: number }>(tx, sql`
    select l.exam_id as "examId", e.max_score as "maxScore" from lrn_exam_links l join exams e on e.id = l.exam_id where l.quiz_id = ${quizId} order by l.exam_id`);
  if (!links.length) return;
  const pub = await one<{ settings: unknown }>(tx, sql`select p.settings from lrn_quizzes q join lrn_quiz_publications p on p.id = q.publication_id where q.id = ${quizId}`);
  const policy = QuizSettingsSchema.parse(pub?.settings ?? {}).scorePolicy;
  const attempts = await rows<{ studentId: number; score: number; maxScore: number; submittedAt: Date }>(tx, sql`
    select student_id as "studentId", score, max_score as "maxScore", submitted_at as "submittedAt" from lrn_attempts
    where quiz_id = ${quizId} and status = any(${pgArray([...FINAL_ATTEMPT_STATUSES])}::text[]) and score is not null and max_score > 0
      and not needs_grading
      ${studentIds ? sql`and student_id = any(${pgArray([...studentIds])}::int[])` : sql``}`);
  const byStudent = new Map<number, typeof attempts>();
  for (const a of attempts) byStudent.set(a.studentId, [...(byStudent.get(a.studentId) ?? []), a]);
  const withNone = (studentIds ?? []).filter((id) => !byStudent.has(id));
  for (const link of links) {
    const results: { studentId: number; score: number | null; absent: boolean; note: string | null }[] = [];
    for (const [studentId, list] of byStudent) {
      const r = policyRatio(policy, list);
      if (r !== null) results.push({ studentId, score: round2(r * link.maxScore), absent: false, note: QUIZ_RESULT_NOTE });
    }
    if (withNone.length) {
      const ours = await rows<{ studentId: number }>(tx, sql`
        select student_id as "studentId" from exam_results where exam_id = ${link.examId} and note = ${QUIZ_RESULT_NOTE}
          and student_id = any(${pgArray(withNone)}::int[])`);
      for (const o of ours) results.push({ studentId: o.studentId, score: null, absent: false, note: null });
    }
    if (results.length) await saveExamResults(tx, link.examId, results, null, actor);
  }
}

/**
 * PUT LEARNING_PATHS.quizExams: link the quiz to one exam per group (see the file comment). `teacherId` = the user's
 * teacher scope (modules/billing/access.ts teacherScope()); `total` = the quiz's total points (the default max score).
 */
export async function linkQuizExams(
  tx: TenantConn, quiz: { id: number; title: string; availableUntil: string | null }, groupIds: readonly number[], scaleTo: number | null, total: number,
  teacherId: number | null, actor: Actor,
): Promise<void> {
  if (groupIds.length) {
    const groups = await rows<{ id: number; teacherId: number; subjectId: number; gradeId: number }>(tx, sql`
      select id, teacher_id as "teacherId", subject_id as "subjectId", grade_id as "gradeId" from groups where id = any(${pgArray([...groupIds])}::int[])`);
    const outside = groupIds.filter((id) => {
      const g = groups.find((x) => x.id === id);
      return !g || (teacherId !== null && g.teacherId !== teacherId);
    });
    if (outside.length) throw learnError('learn_exam_link_forbidden', { groupIds: outside });
  }
  const links = await rows<{ id: number; examId: number; groupId: number; seriesKey: string; teacherId: number; subjectId: number; gradeId: number }>(tx, sql`
    select l.id, l.exam_id as "examId", l.group_id as "groupId", e.series_key as "seriesKey", g.teacher_id as "teacherId", g.subject_id as "subjectId", g.grade_id as "gradeId"
    from lrn_exam_links l join exams e on e.id = l.exam_id join groups g on g.id = l.group_id
    where l.quiz_id = ${quiz.id} order by l.id for update of l`);
  const maxScore = round2(scaleTo ?? Math.max(total, 0.01));
  const gone = links.filter((l) => !groupIds.includes(l.groupId));
  if (gone.length) await tx.execute(sql`delete from lrn_exam_links where id = any(${pgArray(gone.map((l) => l.id))}::int[])`);
  const kept = links.filter((l) => groupIds.includes(l.groupId));
  const fresh = groupIds.filter((id) => !links.some((l) => l.groupId === id));
  // one series: the new groups must be equivalent to the kept ones (createExams checks them among themselves)
  if (fresh.length && kept.length) {
    const ref = kept[0]!;
    const bad = await rows<{ id: number }>(tx, sql`
      select id from groups where id = any(${pgArray(fresh)}::int[])
        and (teacher_id, subject_id, grade_id) is distinct from (${ref.teacherId}::int, ${ref.subjectId}::int, ${ref.gradeId}::int)`);
    if (bad.length) throw tableError(EXAM_ERRORS, 'exam_groups_invalid', { groupIds: bad.map((b) => b.id) });
  }
  const title = quiz.title.trim().slice(0, MARKS_LIMITS.examTitleMax) || QUIZ_RESULT_NOTE;
  for (const l of kept) {
    await tx.execute(sql`update lrn_exam_links set scale_to = ${scaleTo} where id = ${l.id}`);
    await tx.execute(sql`update exams set max_score = ${maxScore}, title = ${title}, updated_at = now(), updated_by = ${actor.userId}::int where id = ${l.examId}`);
  }
  if (fresh.length) {
    const examDate = quiz.availableUntil ? cairoDate(quiz.availableUntil) : cairoToday();
    const made = await createExams(tx, { groupIds: fresh, title, examDate, maxScore, notes: QUIZ_RESULT_NOTE }, teacherId, actor, kept.length ? { seriesKey: kept[0]!.seriesKey } : {});
    for (const e of made.exams) {
      await tx.execute(sql`insert into lrn_exam_links (quiz_id, exam_id, group_id, scale_to, created_by) values (${quiz.id}, ${e.id}, ${e.groupId}, ${scaleTo}, ${actor.userId})`);
    }
  }
  await syncQuizResults(tx, quiz.id, actor);
}

/** An instant's Cairo calendar date (YYYY-MM-DD). */
export function cairoDate(instant: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
}
