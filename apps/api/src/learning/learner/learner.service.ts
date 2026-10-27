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
 * Phase 9b (player-embeds): a youtube / embed lesson's view carries `embed`, the frame the facade opens on the press
 * (authoring/embeds.ts lessonEmbed(): canonical only; null for every other kind).
 */
import {
  LEARNING_PRIVACY_NOTICE, type L, type Lang, type LearnCourseCard, type LearnCourseView, type LearnCoursesResponse,
  type LearnLessonItem, type LearnLessonView, type LearnMe, type LearnSummary, type LrnDoc, type LrnFileLink, type LrnLessonKind, type LrnProtection,
  type ReviewMode,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { teacherAvatarSql } from '../../portal/data/teacher-avatar.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import type { PortalPrincipal } from '../../portal/contracts.js';
import type { CourseAccess, LearningStore } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { iso, nameIn } from '../settings/common.js';
import { docMediaFor } from '../media/doc-media.js';
import { embedBlockedHosts, lessonEmbed } from '../authoring/embeds.js';
import { pdfLink } from '../media/media.service.js';
import { courseGates, lessonDoneSql, pct, reachableQuizLesson, type CourseGates, type LessonRow } from './lesson-state.js';
import { progressBuffer } from './progress-buffer.js';
import { videoViewsUsed } from '../video/views.js';

const lang = (): Lang => maybeCtx()?.lang ?? 'ar';
const teacherL = (ar: string | null, en: string | null): L | null => (ar ? { ar, en: en ?? ar } : null);

/* ------------------------------------------------------------------ images of documents (docMedia) */
// L-A3's docMediaFor (learning/media/doc-media.ts): live images of this center only, one query per DTO (p9-int dedupe).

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
  teacherAr: string | null; teacherEn: string | null; teacherAvatar: string | null; cover: { w: number; path: string }[] | null;
}
async function courseRow(conn: TenantConn, courseId: number): Promise<CourseRow | null> {
  return (await rows<CourseRow>(conn, sql`
    select c.id, c.title, c.summary, c.description, c.status, c.visibility, c.settings, t.name_ar as "teacherAr", t.name_en as "teacherEn",
      ${teacherAvatarSql(sql`c.teacher_id`)} as "teacherAvatar", m.variants as cover
    from lrn_courses c left join teachers t on t.id = c.teacher_id
      left join lrn_media m on m.id = c.cover_media_id and m.kind = 'image' and m.deleted_at is null
    where c.id = ${courseId}`))[0] ?? null;
}


/* ------------------------------------------------------------------ courses */

export async function learnCourses(conn: TenantConn, dbName: string, studentId: number, access: CourseAccess): Promise<LearnCoursesResponse> {
  const open = await access.forStudent(conn, studentId);
  const openIds = open.map((c) => c.courseId);
  const pending = progressBuffer.pendingOfStudent(dbName, studentId);
  const list = await rows<{
    id: number; title: L; summary: L; visibility: string; teacherAr: string | null; teacherEn: string | null; teacherAvatar: string | null;
    cover: { w: number; path: string }[] | null; lessons: number; durationSec: number; completed: number[]; lessonIds: number[];
  }>(conn, sql`
    select c.id, c.title, c.summary, c.visibility, t.name_ar as "teacherAr", t.name_en as "teacherEn", ${teacherAvatarSql(sql`c.teacher_id`)} as "teacherAvatar",
      m.variants as cover,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as lessons,
      (select coalesce(sum(l.duration_sec), 0)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as "durationSec",
      array(select l.id from lrn_lessons l where l.course_id = c.id and l.status = 'published' and ${lessonDoneSql('l', studentId)}) as completed,
      array(select l.id from lrn_lessons l where l.course_id = c.id and l.status = 'published') as "lessonIds"
    from lrn_courses c left join teachers t on t.id = c.teacher_id
      left join lrn_media m on m.id = c.cover_media_id and m.kind = 'image' and m.deleted_at is null
    where c.status = 'published' and (c.id = any(${pgArray(openIds)}::int[]) or c.visibility <> 'hidden')
    order by c.sort, c.id`);
  const card = (c: (typeof list)[number], accessOpen: boolean): LearnCourseCard => {
    const done = new Set([...c.completed, ...pending.filter((e) => e.completed && c.lessonIds.includes(e.lessonId)).map((e) => e.lessonId)]);
    return {
      id: c.id, title: c.title, summary: c.summary, teacherName: teacherL(c.teacherAr, c.teacherEn), teacherAvatar: c.teacherAvatar ?? null,
      coverUrl: coverOf(c.cover), lessons: c.lessons,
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
  return { mine, locked, resume, upcomingQuizzes: await upcomingQuizzes(conn, dbName, studentId, openIds, access) };
}

/**
 * «اختبارات متاحة» (p9-int item 21): the published quizzes with a published quiz lesson in an open course, still in their
 * window — each kept only when reachableQuizLesson() opens it now, the very rule the quiz's intro and attempt start
 * apply (quiz/attempts.service.ts reachable()): a quiz listed here never answers 404 / 403 / 423 when opened. The
 * course named is the lesson's that opens it.
 */
async function upcomingQuizzes(conn: TenantConn, dbName: string, studentId: number, openIds: number[], access: CourseAccess): Promise<LearnCoursesResponse['upcomingQuizzes']> {
  if (!openIds.length) return [];
  const now = new Date().toISOString();
  const until = sql`coalesce(qp.settings, q.settings)->>'availableUntil'`;
  const candidates = await rows<{ quizId: number; title: L; availableUntil: string | null }>(conn, sql`
    select q.id as "quizId", q.title, ${until} as "availableUntil"
    from lrn_quizzes q left join lrn_quiz_publications qp on qp.id = q.publication_id
    where q.status = 'published' and q.publication_id is not null
      and exists (select 1 from lrn_lessons l join lrn_courses c on c.id = l.course_id
        where l.quiz_id = q.id and l.kind = 'quiz' and l.status = 'published' and c.status = 'published' and l.course_id = any(${pgArray(openIds)}::int[]))
      and (${until} is null or ${until} > ${now})
    order by ${until} nulls last, q.id limit 40`);
  const memo = new Map<number, Promise<CourseGates>>();
  const out: LearnCoursesResponse['upcomingQuizzes'] = [];
  for (const q of candidates) {
    const r = await reachableQuizLesson(conn, dbName, studentId, q.quizId, access, memo);
    if (r.kind === 'open') out.push({ quizId: q.quizId, courseId: r.courseId, title: q.title, availableUntil: q.availableUntil });
    if (out.length >= 20) break;
  }
  return out;
}

/** GET LEARN_PATHS.student(id).course(courseId) */
export async function learnCourse(conn: TenantConn, dbName: string, studentId: number, courseId: number, access: CourseAccess): Promise<LearnCourseView> {
  const c = await courseRow(conn, courseId);
  if (!c || c.status !== 'published') throw learnError('learn_not_found');
  const a = (await access.forStudent(conn, studentId)).find((x) => x.courseId === courseId);
  if (!a && c.visibility === 'hidden') throw learnError('learn_not_found');
  const { lessons, gates: g } = await courseGates(conn, dbName, studentId, courseId, c.settings?.sequential === true, access);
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
    docMedia: await docMediaFor(conn, [c.description]),
    course: {
      id: c.id, title: c.title, summary: c.summary, description: c.description, teacherName: teacherL(c.teacherAr, c.teacherEn),
      teacherAvatar: c.teacherAvatar ?? null, coverUrl: coverOf(c.cover),
    },
    units,
    progressPct: a ? pct(done, lessons.length) : 0,
    nextLessonId: lessons.find((l) => g.get(l.id)!.state === 'open')?.id ?? null,
  };
}

/* ------------------------------------------------------------------ one lesson */

interface LessonFull {
  id: number; courseId: number; kind: LrnLessonKind; title: L; body: LrnDoc | null; youtubeId: string | null; quizId: number | null; durationSec: number | null;
  protection: LrnProtection; allowDownload: boolean; mediaId: number | null; status: string; courseStatus: string;
  /** P2: «عدد مرات المشاهدة» (null = unlimited) */
  maxViews: number | null;
  /** Phase 9b: the stored frame (youtube / embed lessons; read through lessonEmbed()) */
  embed: unknown;
}

/** A published lesson of a published course, gated for the student (§3.4). */
export async function gatedLesson(conn: TenantConn, dbName: string, studentId: number, lessonId: number, access: CourseAccess): Promise<{ lesson: LessonFull; order: LessonRow[] }> {
  const lesson = (await rows<LessonFull>(conn, sql`
    select l.id, l.course_id as "courseId", l.kind, l.title, l.body, l.youtube_id as "youtubeId", l.quiz_id as "quizId", l.duration_sec as "durationSec",
      l.protection, l.allow_download as "allowDownload", l.media_id as "mediaId", l.status, c.status as "courseStatus", l.embed, l.max_views as "maxViews"
    from lrn_lessons l join lrn_courses c on c.id = l.course_id where l.id = ${lessonId}`))[0];
  if (!lesson || lesson.status !== 'published' || lesson.courseStatus !== 'published') throw learnError('learn_not_found');
  const course = (await rows<{ settings: { sequential?: boolean } | null; visibility: string }>(conn, sql`select settings, visibility from lrn_courses where id = ${lesson.courseId}`))[0]!;
  const { lessons: order, gates: all, access: a } = await courseGates(conn, dbName, studentId, lesson.courseId, course.settings?.sequential === true, access);
  const g = all.get(lessonId);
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
    const durationSec = lesson.durationSec ?? Math.round((m?.durationMs ?? 0) / 1000);
    video = {
      durationSec, protection: lesson.protection, posterUrl: m?.poster ?? null,
      // Phase 9b (player-embeds' learner hunk, video-core's views.ts): «عدد مرات المشاهدة» and «في التطبيق فقط»
      maxViews: lesson.maxViews, viewsUsed: lesson.maxViews ? await videoViewsUsed(conn, studentId, lessonId, durationSec) : 0, appOnly: lesson.protection === 'app_only',
    };
  }
  return {
    docMedia: await docMediaFor(conn, [lesson.body]),
    id: lesson.id, courseId: lesson.courseId, kind: lesson.kind, title: lesson.title, body: lesson.body,
    youtubeId: lesson.kind === 'youtube' ? lesson.youtubeId : null,
    // Phase 9b: the frame of a youtube / embed lesson (canonical only: a row that fails the check frames nothing)
    embed: lessonEmbed(lesson, await embedBlockedHosts()),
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
/**
 * The PDF lesson's 5-minute link through LEARNING_STORE (L-A3's, injected; the learning bucket or the local store's HMAC'd
 * URL) — built by L-A3's pdfLink() (one Content-Disposition rule: an ASCII `filename` + the UTF-8 `filename*`). A file
 * that is not ready (still uploading, failed, deleted) is 409 learn_media_not_ready.
 */
export async function learnPdf(conn: TenantConn, dbName: string, studentId: number, lessonId: number, access: CourseAccess, store: LearningStore): Promise<LrnFileLink> {
  const { lesson } = await gatedLesson(conn, dbName, studentId, lessonId, access);
  if (lesson.kind !== 'pdf') throw learnError('learn_not_found');
  const m = (await rows<{ srcKey: string | null; status: string; title: string | null }>(conn, sql`
    select src_key as "srcKey", status, title from lrn_media where id = ${lesson.mediaId} and kind = 'pdf' and deleted_at is null`))[0];
  if (!m || m.status !== 'ready' || !m.srcKey) throw learnError('learn_media_not_ready');
  return pdfLink(m.srcKey, m.title || 'lesson', lesson.allowDownload ? 'attachment' : 'inline', store);
}

/* ------------------------------------------------------------------ the guardian's summary (follow scope) */

export async function learnSummary(conn: TenantConn, studentId: number, access: CourseAccess): Promise<LearnSummary> {
  const openIds = (await access.forStudent(conn, studentId)).map((c) => c.courseId);
  const courses = await rows<{ courseId: number; title: L; lessons: number; completed: number; lastAt: Date | string | null }>(conn, sql`
    select c.id as "courseId", c.title,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as lessons,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published' and ${lessonDoneSql('l', studentId)}) as completed,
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

