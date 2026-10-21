/**
 * A course's learners «المتعلمون» and its analytics «إحصاءات المقرر» (L-A1; docs/PHASE9-LMS-PLAN.md §3.2, §4.2,
 * §10.4): both from ecms_course_learners (the set-based mirror; never the per-student function in a loop) and
 * lrn_progress / lrn_attempts by (course_id, student_id). The course must be in the user's scope (staffCourse: another
 * teacher's course 404). A user without canSeeBalances sees `paid_*` sources as `allowed` («مسموح») and may not filter by
 * them (403 learn_money_rule_forbidden). Teachers see aggregates and completion, never a minute-by-minute timeline.
 *   learners  ?source&q&page — 50 a page, by name; per student: code, name (request language), the current group (the
 *             course teacher's first), every source, progress % (completed published lessons / published lessons), the
 *             last activity;
 *   analytics learners today; per published lesson: started, completed, the average watched % (video / YouTube with a
 *             duration); per quiz of the course: final attempts and their average %.
 */
import { cairoToday, type LrnCourseAnalyticsDto, type LrnCourseLearnerRow, type LrnCourseLearnersResponse, type LrnLearnerSource, type L } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../../modules/billing/sql.js';
import { iso, lrnViewer, nameIn, staffCourse } from '../settings/common.js';
import { assertMoneySource, matchingCount } from './access-rules.service.js';
import { shownSources } from './course-access.service.js';
import { QUIZ_DONE_STATUSES, lessonDoneSql } from '../learner/lesson-state.js';

export const LRN_LEARNERS_PAGE = 50;

const MONEY_SOURCES = ['paid_month', 'paid_full'];

/** GET LEARNING_PATHS.courseLearners(id) */
export async function courseLearners(conn: TenantConn, courseId: number, q: { source?: LrnLearnerSource | undefined; q?: string | undefined; page: number }): Promise<LrnCourseLearnersResponse> {
  const v = lrnViewer();
  const course = await staffCourse(conn, courseId, { viewer: v });
  assertMoneySource(q.source, v);
  const today = cairoToday();
  const lang = maybeCtx()?.lang ?? 'ar';
  const source = q.source === 'allowed'
    ? sql`l.sources && ${pgArray(MONEY_SOURCES)}::text[]`
    : q.source ? sql`${q.source}::text = any(l.sources)` : sql`true`;
  const search = q.q ? sql`s.search_text like '%' || ecms_norm(${q.q}) || '%'` : sql`true`;
  const published = Number((await one<{ n: number }>(conn, sql`select count(*)::int as n from lrn_lessons where course_id = ${course.id} and status = 'published'`))?.n ?? 0);
  const list = await rows<{
    studentId: number; code: string; nameAr: string; nameEn: string | null; group: string | null; sources: LrnLearnerSource[];
    completed: number; lastAt: Date | string | null; total: number;
  }>(conn, sql`
    with l as (
      select student_id, array_agg(distinct source order by source) as sources from ecms_course_learners(${course.id}::int, ${today}::date) group by student_id
    )
    select s.id as "studentId", s.code, s.name_ar as "nameAr", s.name_en as "nameEn", l.sources,
      (select g.name from enrollments e join groups g on g.id = e.group_id
        where e.student_id = s.id and e.state = 'active' and e.start_date <= ${today}::date and (e.end_date is null or e.end_date >= ${today}::date)
        order by (g.teacher_id is not distinct from ${course.teacherId}::int) desc, g.id limit 1) as "group",
      coalesce(p.completed, 0)::int as completed, p.last_at as "lastAt", count(*) over ()::int as total
    from l join students s on s.id = l.student_id
    left join lateral (
      -- done: learner/lesson-state.ts lessonDoneSql (a quiz lesson by its attempts; p9-int)
      select (select count(*) from lrn_lessons ls where ls.course_id = ${course.id} and ls.status = 'published' and ${lessonDoneSql('ls', sql`s.id`)}) as completed,
        (select max(pr.last_at) from lrn_progress pr where pr.course_id = ${course.id} and pr.student_id = s.id) as last_at
    ) p on true
    where ${source} and ${search}
    order by s.name_ar, s.id
    limit ${LRN_LEARNERS_PAGE} offset ${(q.page - 1) * LRN_LEARNERS_PAGE}`);
  const out: LrnCourseLearnerRow[] = list.map((r) => ({
    studentId: r.studentId, code: r.code, name: nameIn(r.nameAr, r.nameEn, lang), group: r.group,
    sources: shownSources(r.sources, v.money), progressPct: published ? Math.min(100, Math.round((r.completed * 100) / published)) : 0,
    lastActivityAt: iso(r.lastAt),
  }));
  let total = list[0]?.total ?? 0;
  if (!list.length && q.page > 1) {
    total = Number((await one<{ n: number }>(conn, sql`
      with l as (select student_id, array_agg(distinct source) as sources from ecms_course_learners(${course.id}::int, ${today}::date) group by student_id)
      select count(*)::int as n from l join students s on s.id = l.student_id where ${source} and ${search}`))?.n ?? 0);
  }
  return { rows: out, total, page: q.page };
}

/** GET LEARNING_PATHS.courseAnalytics(id) */
export async function courseAnalytics(conn: TenantConn, courseId: number): Promise<LrnCourseAnalyticsDto> {
  const v = lrnViewer();
  const course = await staffCourse(conn, courseId, { viewer: v });
  const learners = await matchingCount(course.status === 'published' ? course : { ...course, status: 'archived' }, conn);
  const [lessons, quizzes] = [
    await rows<{ lessonId: number; title: L; kind: LrnCourseAnalyticsDto['lessons'][number]['kind']; started: number; completed: number; avgWatchPct: number | null }>(conn, sql`
      select l.id as "lessonId", l.title, l.kind,
        -- a quiz lesson's funnel from its attempts (learner/lesson-state.ts: done = a finalized, non-void attempt; p9-int)
        case when l.kind = 'quiz' then (select count(distinct a.student_id) from lrn_attempts a where a.quiz_id = l.quiz_id and a.status <> 'void')::int
          else count(p.student_id)::int end as started,
        case when l.kind = 'quiz' then (select count(distinct a.student_id) from lrn_attempts a where a.quiz_id = l.quiz_id and a.status = any(${pgArray([...QUIZ_DONE_STATUSES])}::text[]))::int
          else (count(p.student_id) filter (where p.status = 'completed'))::int end as completed,
        case when l.kind in ('video', 'youtube') and coalesce(l.duration_sec, 0) > 0
          then round(avg(least(100.0, p.watched_sec * 100.0 / l.duration_sec)), 1)::float8 end as "avgWatchPct"
      from lrn_lessons l join lrn_units u on u.id = l.unit_id left join lrn_progress p on p.lesson_id = l.id
      where l.course_id = ${course.id} and l.status = 'published'
      group by l.id, u.sort, u.id
      order by u.sort, u.id, l.sort, l.id`),
    await rows<{ quizId: number; title: L; attempts: number; avgPct: number | null }>(conn, sql`
      select q.id as "quizId", q.title,
        (count(a.id) filter (where a.status in ('submitted', 'auto_submitted', 'graded')))::int as attempts,
        round(avg(a.score * 100.0 / nullif(a.max_score, 0)) filter (where a.status in ('submitted', 'auto_submitted', 'graded')), 1)::float8 as "avgPct"
      from lrn_quizzes q left join lrn_attempts a on a.quiz_id = q.id
      where q.course_id = ${course.id} and q.status <> 'archived'
      group by q.id order by q.id`),
  ];
  return { learners, lessons, quizzes };
}
