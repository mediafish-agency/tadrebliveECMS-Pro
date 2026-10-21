/**
 * A lesson's state for one student — ONE rule for every reader (p9-int; docs/CONTRACTS.md «Phase 9 — integration»
 * items 21–22): the learner's outline, course cards, lesson view and summary (learner.service.ts), the quiz engine's
 * reachable() and the «اختبارات متاحة» list (quiz/attempts.service.ts), the staff's progress reads (access/**).
 *
 * DONE (lessonDoneSql): the student's lrn_progress row is `completed` — or, for a QUIZ lesson, derived (never written)
 * from the attempts: a finalized attempt of its quiz that is not void (FINAL_ATTEMPT_STATUSES: submitted,
 * auto_submitted, graded). A void attempt takes the lesson back to open. The plan's completion rule asks no passing
 * score (`passPct` only labels the result «ناجح»), so none is asked here.
 *
 * THE GATES (gates(), §3.4, in order): access (the course, or the lesson's unit, open to the student through
 * COURSE_ACCESS — or the lesson a free preview) → the unit's release, then the lesson's (`date`: the Cairo day; `drip`:
 * N days after the student first opened the course; `session`: P2, locked) → sequential (the previous published,
 * non-preview lesson done; free previews exempt). A done lesson stays reachable. Reports still in the progress buffer
 * count (`pendingDone`).
 *
 * A QUIZ is reached (reachableQuizLesson) through a PUBLISHED `quiz` lesson of a PUBLISHED course whose gate is not
 * locked — the same courseGates() the outline shows, so the list, the outline and the attempt start never disagree.
 */
import { FINAL_ATTEMPT_STATUSES, cairoToday, type L, type LrnLessonKind, type LrnRelease } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import type { CourseAccess, StudentCourseAccess } from '../contracts.js';
import { progressBuffer } from './progress-buffer.js';

const DAY_MS = 86_400_000;

/** The attempt statuses that complete a quiz lesson (a void attempt never does). */
export const QUIZ_DONE_STATUSES: readonly string[] = FINAL_ATTEMPT_STATUSES;

/**
 * Is lesson `l` (a table alias of lrn_lessons with `id`, `kind`, `quiz_id`) done for `studentId`? One SQL fragment for
 * every reader: progress completed, or a quiz lesson with a finalized, non-void attempt of its quiz.
 */
export function lessonDoneSql(l: string, studentId: number | SQL): SQL {
  const a = sql.raw(l);
  return sql`(exists (select 1 from lrn_progress dp where dp.lesson_id = ${a}.id and dp.student_id = ${studentId} and dp.status = 'completed')
    or (${a}.kind = 'quiz' and exists (select 1 from lrn_attempts da where da.quiz_id = ${a}.quiz_id and da.student_id = ${studentId}
      and da.status = any(${pgArray([...QUIZ_DONE_STATUSES])}::text[]))))`;
}

export interface LessonRow {
  id: number; unitId: number; unitTitle: L; unitRelease: LrnRelease | null; kind: LrnLessonKind; title: L; durationSec: number | null; freePreview: boolean;
  release: LrnRelease | null; quizId: number | null;
  /** the student's state: lrn_progress's, a quiz lesson's derived from its attempts (lessonDoneSql) */
  status: 'started' | 'completed' | null; positionSec: number | null; completedAt: Date | string | null;
}

export interface LessonGate {
  state: 'locked' | 'open' | 'done';
  lock: 'date' | 'sequential' | 'session' | 'views' | null;
  opensAt: string | null;
  /** sequential: the lesson to complete first */
  after: number | null;
  /** the course (or the lesson's unit) is open to the student, or the lesson is a free preview */
  accessible: boolean;
}

/** The published lessons of a course in outline order (units by sort, lessons by sort), with the student's state. */
export async function outline(conn: TenantConn, courseId: number, studentId: number): Promise<LessonRow[]> {
  const done = sql`da.quiz_id = l.quiz_id and da.student_id = ${studentId} and da.status = any(${pgArray([...QUIZ_DONE_STATUSES])}::text[])`;
  return rows<LessonRow>(conn, sql`
    select l.id, l.unit_id as "unitId", u.title as "unitTitle", u.release as "unitRelease", l.kind, l.title, l.duration_sec as "durationSec",
      l.free_preview as "freePreview", l.release, l.quiz_id as "quizId",
      case when l.kind = 'quiz' then (case when exists (select 1 from lrn_attempts da where ${done}) then 'completed' end) else p.status end as status,
      p.position_sec as "positionSec",
      case when l.kind = 'quiz' then (select min(da.submitted_at) from lrn_attempts da where ${done}) else p.completed_at end as "completedAt"
    from lrn_lessons l join lrn_units u on u.id = l.unit_id
      left join lrn_progress p on p.lesson_id = l.id and p.student_id = ${studentId}
    where l.course_id = ${courseId} and l.status = 'published'
    order by u.sort, u.id, l.sort, l.id`);
}

/** When the student first opened the course (the earliest progress of its lessons), for `drip` releases. */
export async function firstOpened(conn: TenantConn, courseId: number, studentId: number): Promise<Date | null> {
  const r = await rows<{ at: Date | string | null }>(conn, sql`select min(first_at) as at from lrn_progress where course_id = ${courseId} and student_id = ${studentId}`);
  return r[0]?.at ? new Date(r[0].at) : null;
}

/** The release check of one release (null = open), as of today (Cairo). */
function released(r: LrnRelease | null | undefined, today: string, first: Date | null): { lock: LessonGate['lock']; opensAt: string | null } | null {
  if (!r || r.type === 'now') return null;
  if (r.type === 'date') {
    const at = String(r.at).slice(0, 10);
    return at > today ? { lock: 'date', opensAt: at } : null;
  }
  if (r.type === 'drip') {
    const opens = cairoToday(new Date((first ?? new Date()).getTime() + Math.max(0, r.days) * DAY_MS));
    return opens > today ? { lock: 'date', opensAt: opens } : null;
  }
  // `session` (P2): opens once the student's group held that session — not in P1
  return { lock: 'session', opensAt: null };
}

/** Every lesson's gate (outline order), with the pending reports merged. */
export function gates(lessons: LessonRow[], access: StudentCourseAccess | undefined, sequential: boolean, first: Date | null, pendingDone: Set<number>): Map<number, LessonGate> {
  const today = cairoToday();
  const out = new Map<number, LessonGate>();
  let prev: { id: number; done: boolean } | null = null;
  for (const l of lessons) {
    const done = l.status === 'completed' || pendingDone.has(l.id);
    const accessible = l.freePreview || (!!access && (access.whole || access.unitIds.includes(l.unitId)));
    let g: LessonGate = { state: done ? 'done' : 'open', lock: null, opensAt: null, after: null, accessible };
    if (!accessible) g = { ...g, state: 'locked' };
    else {
      const rel = released(l.unitRelease, today, first) ?? released(l.release, today, first);
      if (rel) g = { ...g, state: 'locked', lock: rel.lock, opensAt: rel.opensAt };
      else if (!done && sequential && !l.freePreview && prev && !prev.done) g = { ...g, state: 'locked', lock: 'sequential', after: prev.id };
    }
    out.set(l.id, g);
    if (!l.freePreview) prev = { id: l.id, done };
  }
  return out;
}

export const pct = (done: number, total: number) => (total ? Math.min(100, Math.round((done * 100) / total)) : 0);

/** Lesson ids the student reported done that are still in the progress buffer (not flushed yet). */
export const pendingDoneOf = (dbName: string, studentId: number): Set<number> =>
  new Set(progressBuffer.pendingOfStudent(dbName, studentId).filter((e) => e.completed).map((e) => e.lessonId));

export interface CourseGates {
  lessons: LessonRow[];
  gates: Map<number, LessonGate>;
  /** the student's access to the course (undefined: none) */
  access: StudentCourseAccess | undefined;
}

/** A published course's outline and gates for one student. `sequential` = the course's setting. */
export async function courseGates(conn: TenantConn, dbName: string, studentId: number, courseId: number, sequential: boolean, access: CourseAccess): Promise<CourseGates> {
  const a = (await access.forStudent(conn, studentId)).find((x) => x.courseId === courseId);
  const lessons = await outline(conn, courseId, studentId);
  return { lessons, access: a, gates: gates(lessons, a, sequential, await firstOpened(conn, courseId, studentId), pendingDoneOf(dbName, studentId)) };
}

export type QuizReach =
  | { kind: 'open'; courseId: number; lessonId: number }
  /** a published quiz lesson the student may study, but locked now (the first lock met: its details) */
  | { kind: 'locked'; gate: LessonGate }
  /** no published quiz lesson of a published course the student may study */
  | { kind: 'no_access' }
  /** no published quiz lesson of a published course at all */
  | { kind: 'none' };

/**
 * Does the student reach quiz `quizId` now? Through its published `quiz` lessons of published courses, in course order,
 * each gated exactly like the outline (courseGates). `memo` shares one course's gates between quizzes (the list).
 */
export async function reachableQuizLesson(
  conn: TenantConn, dbName: string, studentId: number, quizId: number, access: CourseAccess, memo: Map<number, Promise<CourseGates>> = new Map(),
): Promise<QuizReach> {
  const lessons = await rows<{ id: number; courseId: number; sequential: boolean }>(conn, sql`
    select l.id, l.course_id as "courseId", coalesce((c.settings->>'sequential')::boolean, false) as sequential
    from lrn_lessons l join lrn_courses c on c.id = l.course_id
    where l.quiz_id = ${quizId} and l.kind = 'quiz' and l.status = 'published' and c.status = 'published'
    order by l.course_id, l.id`);
  if (!lessons.length) return { kind: 'none' };
  let locked: LessonGate | null = null;
  for (const l of lessons) {
    let cg = memo.get(l.courseId);
    if (!cg) memo.set(l.courseId, (cg = courseGates(conn, dbName, studentId, l.courseId, l.sequential, access)));
    const g = (await cg).gates.get(l.id);
    if (!g || !g.accessible) continue;
    if (g.state === 'locked') {
      locked ??= g;
      continue;
    }
    return { kind: 'open', courseId: l.courseId, lessonId: l.id };
  }
  return locked ? { kind: 'locked', gate: locked } : { kind: 'no_access' };
}
