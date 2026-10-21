/**
 * The learner's reads (L-A4; docs/PHASE9-LMS-PLAN.md §3.4, §4.4). Every answer is a WHITELIST DTO of @ecms/shared
 * learning/dto.ts (forbiddenPortalKeys + forbiddenLearnKeys('learn' | 'result') find nothing: the teacher is
 * `teacherName`, a lesson's notes `body`, never an id of a teacher, a storage key or a hash). The caller checked the
 * scope (`:id` ∈ learnerIds — the summary: studentIds).
 *
 * A course is studied when COURSE_ACCESS opens it (whole, or the lesson's unit; live, once per request) — or, lesson by
 * lesson, by its free preview (any signed-in learner of the center). The gates of §3.4, in order: published (course and
 * lesson; else 404 learn_not_found) → access (403 learn_no_access) → release of the unit, then of the lesson (`date`:
 * the Cairo day; `drip`: N days after the student first opened the course; `session`: P2 — locked) → sequential (the
 * previous published lesson completed; free previews exempt) → 423 learn_lesson_locked {opensAt} / {after}. A done
 * lesson stays reachable. Visible-but-locked courses (visibility ≠ hidden) show their outline, every lesson locked but
 * the free previews; a hidden one without access is 404. Progress shown merges the reports still in the buffer.
 */
import {
  LEARNING_PRIVACY_NOTICE, LRN_UPLOAD_LIMITS, cairoToday, lrnDocsMediaIds, type L, type Lang, type LearnCourseCard, type LearnCourseView, type LearnCoursesResponse,
  type LearnLessonItem, type LearnLessonView, type LearnMe, type LearnSummary, type LrnDoc, type LrnDocMedia, type LrnFileLink, type LrnLessonKind, type LrnProtection,
  type LrnRelease, type ReviewMode,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import type { PortalPrincipal } from '../../portal/contracts.js';
import type { CourseAccess, LearningStore, StudentCourseAccess } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { iso, nameIn } from '../settings/common.js';
import { progressBuffer } from './progress-buffer.js';

const DAY_MS = 86_400_000;
const lang = (): Lang => maybeCtx()?.lang ?? 'ar';
const teacherL = (ar: string | null, en: string | null): L | null => (ar ? { ar, en: en ?? ar } : null);

/* ------------------------------------------------------------------ images of documents (docMedia) */

/** The public variants of every image of these documents: live images of this center only (lrnDocsMediaIds). */
export async function docMediaOf(conn: TenantConn, docs: readonly (LrnDoc | null | undefined)[]): Promise<LrnDocMedia> {
  const ids = lrnDocsMediaIds(docs);
  if (!ids.length) return {};
  const found = await rows<{ id: number; variants: { w: number; path: string }[] | null }>(conn, sql`
    select id, variants from lrn_media where id = any(${pgArray(ids)}::int[]) and kind = 'image' and deleted_at is null and status = 'ready'`);
  const out: LrnDocMedia = {};
  for (const m of found) out[m.id] = (m.variants ?? []).map((v) => ({ w: v.w, path: v.path }));
  return out;
}

/** The cover's public path (the 640 variant, else the first). */
const coverOf = (variants: { w: number; path: string }[] | null | undefined): string | null =>
  (variants ?? []).find((v) => v.w === 640)?.path ?? variants?.[0]?.path ?? null;

/* ------------------------------------------------------------------ me / notice */

export async function learnMe(conn: TenantConn, p: PortalPrincipal, accepted: number | null = p.learningNoticeVersion): Promise<LearnMe> {
  const list = p.learnerIds.length
    ? await rows<{ id: number; code: string; nameAr: string; nameEn: string | null; gradeAr: string | null; gradeEn: string | null }>(conn, sql`
        select s.id, s.code, s.name_ar as "nameAr", s.name_en as "nameEn", g.name_ar as "gradeAr", g.name_en as "gradeEn"
        from students s left join grades g on g.id = s.grade_id where s.id = any(${pgArray(p.learnerIds)}::int[]) order by s.id`)
    : [];
  return {
    learners: list.map((s) => ({ id: s.id, code: s.code, name: nameIn(s.nameAr, s.nameEn, lang()), grade: s.gradeAr ? nameIn(s.gradeAr, s.gradeEn, lang()) : null })),
    followed: p.studentIds.length,
    notice: { required: LEARNING_PRIVACY_NOTICE.version, accepted },
    codeIdentity: p.identityKind === 'code',
  };
}

/* ------------------------------------------------------------------ the outline and its gates */

interface CourseRow {
  id: number; title: L; summary: L; description: LrnDoc | null; status: string; visibility: string; settings: { sequential?: boolean } | null;
  teacherAr: string | null; teacherEn: string | null; cover: { w: number; path: string }[] | null;
}
interface LessonRow {
  id: number; unitId: number; unitTitle: L; unitRelease: LrnRelease | null; kind: LrnLessonKind; title: L; durationSec: number | null; freePreview: boolean;
  release: LrnRelease | null; status: 'started' | 'completed' | null; positionSec: number | null; completedAt: Date | string | null;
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

async function courseRow(conn: TenantConn, courseId: number): Promise<CourseRow | null> {
  return (await rows<CourseRow>(conn, sql`
    select c.id, c.title, c.summary, c.description, c.status, c.visibility, c.settings, t.name_ar as "teacherAr", t.name_en as "teacherEn", m.variants as cover
    from lrn_courses c left join teachers t on t.id = c.teacher_id
      left join lrn_media m on m.id = c.cover_media_id and m.kind = 'image' and m.deleted_at is null
    where c.id = ${courseId}`))[0] ?? null;
}

/** The published lessons of a course in outline order (units by sort, lessons by sort), with the student's progress. */
async function outline(conn: TenantConn, courseId: number, studentId: number): Promise<LessonRow[]> {
  return rows<LessonRow>(conn, sql`
    select l.id, l.unit_id as "unitId", u.title as "unitTitle", u.release as "unitRelease", l.kind, l.title, l.duration_sec as "durationSec",
      l.free_preview as "freePreview", l.release, p.status, p.position_sec as "positionSec", p.completed_at as "completedAt"
    from lrn_lessons l join lrn_units u on u.id = l.unit_id
      left join lrn_progress p on p.lesson_id = l.id and p.student_id = ${studentId}
    where l.course_id = ${courseId} and l.status = 'published'
    order by u.sort, u.id, l.sort, l.id`);
}

/** When the student first opened the course (the earliest progress of its lessons), for `drip` releases. */
async function firstOpened(conn: TenantConn, courseId: number, studentId: number): Promise<Date | null> {
  const r = await rows<{ at: Date | string | null }>(conn, sql`select min(first_at) as at from lrn_progress where course_id = ${courseId} and student_id = ${studentId}`);
  return r[0]?.at ? new Date(r[0].at) : null;
}

const cairoDayOf = (d: Date): string => cairoToday(d);

/** The release check of one release (null = open), as of today (Cairo). */
function released(r: LrnRelease | null | undefined, today: string, first: Date | null): { lock: LessonGate['lock']; opensAt: string | null } | null {
  if (!r || r.type === 'now') return null;
  if (r.type === 'date') {
    const at = String(r.at).slice(0, 10);
    return at > today ? { lock: 'date', opensAt: at } : null;
  }
  if (r.type === 'drip') {
    const opens = cairoDayOf(new Date((first ?? new Date()).getTime() + Math.max(0, r.days) * DAY_MS));
    return opens > today ? { lock: 'date', opensAt: opens } : null;
  }
  // `session` (P2): opens once the student's group held that session — not in P1
  return { lock: 'session', opensAt: null };
}

/** Every lesson's gate (outline order), with the pending reports merged. */
function gates(lessons: LessonRow[], access: StudentCourseAccess | undefined, sequential: boolean, first: Date | null, pendingDone: Set<number>): Map<number, LessonGate> {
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

const pct = (done: number, total: number) => (total ? Math.min(100, Math.round((done * 100) / total)) : 0);

/* ------------------------------------------------------------------ courses */

export async function learnCourses(conn: TenantConn, dbName: string, studentId: number, access: CourseAccess): Promise<LearnCoursesResponse> {
  const open = await access.forStudent(conn, studentId);
  const openIds = open.map((c) => c.courseId);
  const pending = progressBuffer.pendingOfStudent(dbName, studentId);
  const list = await rows<{
    id: number; title: L; summary: L; visibility: string; teacherAr: string | null; teacherEn: string | null; cover: { w: number; path: string }[] | null;
    lessons: number; durationSec: number; completed: number[]; lessonIds: number[];
  }>(conn, sql`
    select c.id, c.title, c.summary, c.visibility, t.name_ar as "teacherAr", t.name_en as "teacherEn", m.variants as cover,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as lessons,
      (select coalesce(sum(l.duration_sec), 0)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as "durationSec",
      array(select p.lesson_id from lrn_progress p join lrn_lessons l on l.id = p.lesson_id
        where p.course_id = c.id and p.student_id = ${studentId} and p.status = 'completed' and l.status = 'published') as completed,
      array(select l.id from lrn_lessons l where l.course_id = c.id and l.status = 'published') as "lessonIds"
    from lrn_courses c left join teachers t on t.id = c.teacher_id
      left join lrn_media m on m.id = c.cover_media_id and m.kind = 'image' and m.deleted_at is null
    where c.status = 'published' and (c.id = any(${pgArray(openIds)}::int[]) or c.visibility <> 'hidden')
    order by c.sort, c.id`);
  const card = (c: (typeof list)[number], accessOpen: boolean): LearnCourseCard => {
    const done = new Set([...c.completed, ...pending.filter((e) => e.completed && c.lessonIds.includes(e.lessonId)).map((e) => e.lessonId)]);
    return {
      id: c.id, title: c.title, summary: c.summary, teacherName: teacherL(c.teacherAr, c.teacherEn), coverUrl: coverOf(c.cover), lessons: c.lessons,
      durationSec: c.durationSec, progressPct: accessOpen ? pct(done.size, c.lessons) : 0, access: accessOpen ? 'open' : 'locked',
    };
  };
  const mine = list.filter((c) => openIds.includes(c.id)).map((c) => card(c, true));
  const locked = list.filter((c) => !openIds.includes(c.id)).map((c) => card(c, false));
  const resume = (await rows<{ courseId: number; lessonId: number; title: L }>(conn, sql`
    select p.course_id as "courseId", p.lesson_id as "lessonId", l.title
    from lrn_progress p join lrn_lessons l on l.id = p.lesson_id and l.status = 'published'
      join lrn_courses c on c.id = p.course_id and c.status = 'published'
    where p.student_id = ${studentId} and p.status = 'started' and p.course_id = any(${pgArray(openIds)}::int[])
    order by p.last_at desc limit 1`))[0] ?? null;
  const now = new Date().toISOString();
  const quizzes = openIds.length
    ? await rows<{ quizId: number; courseId: number | null; title: L; availableUntil: string | null }>(conn, sql`
        select q.id as "quizId", q.course_id as "courseId", q.title, coalesce(qp.settings, q.settings)->>'availableUntil' as "availableUntil"
        from lrn_quizzes q left join lrn_quiz_publications qp on qp.id = q.publication_id
        where q.status = 'published' and q.course_id = any(${pgArray(openIds)}::int[])
          and (coalesce(qp.settings, q.settings)->>'availableUntil' is null or coalesce(qp.settings, q.settings)->>'availableUntil' > ${now})
        order by coalesce(qp.settings, q.settings)->>'availableUntil' nulls last, q.id limit 20`)
    : [];
  return { mine, locked, resume, upcomingQuizzes: quizzes };
}

/** GET LEARN_PATHS.student(id).course(courseId) */
export async function learnCourse(conn: TenantConn, dbName: string, studentId: number, courseId: number, access: CourseAccess): Promise<LearnCourseView> {
  const c = await courseRow(conn, courseId);
  if (!c || c.status !== 'published') throw learnError('learn_not_found');
  const a = (await access.forStudent(conn, studentId)).find((x) => x.courseId === courseId);
  if (!a && c.visibility === 'hidden') throw learnError('learn_not_found');
  const lessons = await outline(conn, courseId, studentId);
  const pendingDone = new Set(progressBuffer.pendingOfStudent(dbName, studentId).filter((e) => e.completed).map((e) => e.lessonId));
  const g = gates(lessons, a, c.settings?.sequential === true, await firstOpened(conn, courseId, studentId), pendingDone);
  const units: LearnCourseView['units'] = [];
  for (const l of lessons) {
    let u = units.at(-1);
    if (!u || u.id !== l.unitId) units.push((u = { id: l.unitId, title: l.unitTitle, lessons: [] }));
    const x = g.get(l.id)!;
    const item: LearnLessonItem = { id: l.id, kind: l.kind, title: l.title, durationSec: l.durationSec, state: x.state, opensAt: x.opensAt, lock: x.lock, freePreview: l.freePreview };
    u.lessons.push(item);
  }
  const done = lessons.filter((l) => g.get(l.id)!.state === 'done').length;
  return {
    docMedia: await docMediaOf(conn, [c.description]),
    course: { id: c.id, title: c.title, summary: c.summary, description: c.description, teacherName: teacherL(c.teacherAr, c.teacherEn), coverUrl: coverOf(c.cover) },
    units,
    progressPct: a ? pct(done, lessons.length) : 0,
    nextLessonId: lessons.find((l) => g.get(l.id)!.state === 'open')?.id ?? null,
  };
}

/* ------------------------------------------------------------------ one lesson */

interface LessonFull {
  id: number; courseId: number; kind: LrnLessonKind; title: L; body: LrnDoc | null; youtubeId: string | null; quizId: number | null; durationSec: number | null;
  protection: LrnProtection; allowDownload: boolean; mediaId: number | null; status: string; courseStatus: string;
}

/** A published lesson of a published course, gated for the student (§3.4). */
export async function gatedLesson(conn: TenantConn, dbName: string, studentId: number, lessonId: number, access: CourseAccess): Promise<{ lesson: LessonFull; order: LessonRow[] }> {
  const lesson = (await rows<LessonFull>(conn, sql`
    select l.id, l.course_id as "courseId", l.kind, l.title, l.body, l.youtube_id as "youtubeId", l.quiz_id as "quizId", l.duration_sec as "durationSec",
      l.protection, l.allow_download as "allowDownload", l.media_id as "mediaId", l.status, c.status as "courseStatus"
    from lrn_lessons l join lrn_courses c on c.id = l.course_id where l.id = ${lessonId}`))[0];
  if (!lesson || lesson.status !== 'published' || lesson.courseStatus !== 'published') throw learnError('learn_not_found');
  const course = (await rows<{ settings: { sequential?: boolean } | null; visibility: string }>(conn, sql`select settings, visibility from lrn_courses where id = ${lesson.courseId}`))[0]!;
  const a = (await access.forStudent(conn, studentId)).find((x) => x.courseId === lesson.courseId);
  const order = await outline(conn, lesson.courseId, studentId);
  const pendingDone = new Set(progressBuffer.pendingOfStudent(dbName, studentId).filter((e) => e.completed).map((e) => e.lessonId));
  const g = gates(order, a, course.settings?.sequential === true, await firstOpened(conn, lesson.courseId, studentId), pendingDone).get(lessonId);
  if (!g || !g.accessible) {
    // a hidden course says nothing about its lessons
    if (!a && course.visibility === 'hidden') throw learnError('learn_not_found');
    throw learnError('learn_no_access');
  }
  if (g.state === 'locked') {
    throw learnError('learn_lesson_locked', g.lock === 'sequential' ? { after: g.after } : g.opensAt ? { opensAt: g.opensAt } : { lock: g.lock });
  }
  return { lesson, order };
}

/** GET LEARN_PATHS.student(id).lesson(lessonId) */
export async function learnLesson(conn: TenantConn, dbName: string, studentId: number, lessonId: number, access: CourseAccess): Promise<LearnLessonView> {
  const { lesson, order } = await gatedLesson(conn, dbName, studentId, lessonId, access);
  const at = order.findIndex((l) => l.id === lessonId);
  const mine = order[at]!;
  const pending = progressBuffer.pendingFor(dbName, studentId, lessonId);
  const status = mine.status === 'completed' || pending?.completed ? 'completed' : mine.status === 'started' || pending ? 'started' : 'none';
  let video: LearnLessonView['video'] = null;
  if (lesson.kind === 'video') {
    const m = (await rows<{ durationMs: number | null; poster: string | null }>(conn, sql`select duration_ms as "durationMs", poster_path as poster from lrn_media where id = ${lesson.mediaId}`))[0];
    video = { durationSec: lesson.durationSec ?? Math.round((m?.durationMs ?? 0) / 1000), protection: lesson.protection, posterUrl: m?.poster ?? null };
  }
  return {
    docMedia: await docMediaOf(conn, [lesson.body]),
    id: lesson.id, courseId: lesson.courseId, kind: lesson.kind, title: lesson.title, body: lesson.body,
    youtubeId: lesson.kind === 'youtube' ? lesson.youtubeId : null,
    pdf: lesson.kind === 'pdf' ? { download: lesson.allowDownload } : null,
    quizId: lesson.kind === 'quiz' ? lesson.quizId : null,
    video,
    prevLessonId: order[at - 1]?.id ?? null,
    nextLessonId: order[at + 1]?.id ?? null,
    progress: {
      status, positionSec: pending?.position ?? mine.positionSec ?? 0,
      completedAt: iso(mine.completedAt) ?? (pending?.completed ? pending.lastAt.toISOString() : null),
    },
  };
}

/** GET LEARN_PATHS.student(id).pdf(lessonId): a 5-minute presigned GET of the PDF (attachment only when downloads are allowed). */
export async function learnPdf(conn: TenantConn, dbName: string, studentId: number, lessonId: number, access: CourseAccess, store: LearningStore | null): Promise<LrnFileLink> {
  const { lesson } = await gatedLesson(conn, dbName, studentId, lessonId, access);
  if (lesson.kind !== 'pdf') throw learnError('learn_not_found');
  const m = (await rows<{ srcKey: string | null; status: string; title: string | null }>(conn, sql`
    select src_key as "srcKey", status, title from lrn_media where id = ${lesson.mediaId} and kind = 'pdf' and deleted_at is null`))[0];
  if (!m || m.status !== 'ready' || !m.srcKey || !store) throw learnError('learn_media_not_ready');
  const ttl = LRN_UPLOAD_LIMITS.pdfUrlTtlSec;
  const disposition = lesson.allowDownload ? 'attachment' : 'inline';
  const name = `${(m.title || 'lesson').replace(/["\\\r\n]/g, '').slice(0, 100)}.pdf`;
  const url = await store.presignGet(m.srcKey, ttl, { disposition: `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`, contentType: 'application/pdf' });
  return { url, expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), disposition };
}

/* ------------------------------------------------------------------ the guardian's summary (follow scope) */

export async function learnSummary(conn: TenantConn, studentId: number, access: CourseAccess): Promise<LearnSummary> {
  const openIds = (await access.forStudent(conn, studentId)).map((c) => c.courseId);
  const courses = await rows<{ courseId: number; title: L; lessons: number; completed: number; lastAt: Date | string | null }>(conn, sql`
    select c.id as "courseId", c.title,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as lessons,
      (select count(*)::int from lrn_progress p join lrn_lessons l on l.id = p.lesson_id
        where p.course_id = c.id and p.student_id = ${studentId} and p.status = 'completed' and l.status = 'published') as completed,
      (select max(p.last_at) from lrn_progress p where p.course_id = c.id and p.student_id = ${studentId}) as "lastAt"
    from lrn_courses c
    where c.status = 'published' and (c.id = any(${pgArray(openIds)}::int[]) or exists (select 1 from lrn_progress p where p.course_id = c.id and p.student_id = ${studentId}))
    order by c.sort, c.id`);
  const quizzes = await rows<{ quizId: number; title: L; submittedAt: Date | string; score: number | null; maxScore: number | null; review: ReviewMode | null }>(conn, sql`
    select a.quiz_id as "quizId", q.title, a.submitted_at as "submittedAt", a.score, a.max_score as "maxScore", qp.settings->>'review' as review
    from lrn_attempts a join lrn_quizzes q on q.id = a.quiz_id join lrn_quiz_publications qp on qp.id = a.publication_id
    where a.student_id = ${studentId} and a.status in ('submitted', 'auto_submitted', 'graded') and a.submitted_at is not null
    order by a.submitted_at desc limit 50`);
  return {
    studentId,
    courses: courses.map((c) => ({ courseId: c.courseId, title: c.title, progressPct: pct(c.completed, c.lessons), completedLessons: c.completed, lessons: c.lessons, lastActivityAt: iso(c.lastAt) })),
    quizzes: quizzes.map((q) => ({
      quizId: q.quizId, title: q.title, submittedAt: iso(q.submittedAt) ?? '',
      // the score only as the quiz's review mode shows it to the student (never while `none`)
      ...(q.review !== 'none' && q.score !== null ? { score: q.score, ...(q.maxScore !== null ? { maxScore: q.maxScore } : {}) } : {}),
    })),
  };
}

