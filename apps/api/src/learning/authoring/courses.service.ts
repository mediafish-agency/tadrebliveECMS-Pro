/**
 * Courses, units and lessons «المقرر / الوحدة / الدرس» (L-A3; docs/PHASE9-LMS-PLAN.md §2.1, §4.2, §9.1; @ecms/shared
 * learning/dto.ts). Every route runs the record rule of scope.ts (a teacher-limited user only their own courses: 404
 * learn_item_not_found otherwise; a center-wide course — teacher_id null — is written with learning:manage only).
 *
 * - Content documents (a description, a lesson's body / notes) are checked on every write (content-check.ts: the
 *   strict schema and limits, KaTeX, live images of this center) and carry `docMedia` in their DTOs (doc-media.ts).
 * - Optimistic locking: a course PATCH / outline / publish carries the loaded `rowVersion` (409 learn_stale {current});
 *   a lesson PATCH its own. Adding / removing a unit or a lesson does not bump the course's version (the outline write
 *   lists every lesson, so a stale outline is refused anyway: 422 validation `outline_lessons`).
 * - A new course without a slug gets `draft-<8 hex>` (the column is unique and required): a PUBLIC course must get a
 *   chosen one before publishing (`public_needs_slug`).
 * - Publish checks (§9.1, learn_publish_blocked {checks}): ≥ 1 published lesson; every document still valid; a video /
 *   PDF lesson's file `ready`; a quiz lesson's quiz published; a YouTube lesson's id; a public course's slug and summary.
 *   A lesson is published on its own (the same checks for that lesson); the database's lrn_lessons_published_chk holds
 *   the presence part too. DELETE of a course ARCHIVES it (attempts and progress are never lost).
 * - Phase 9b (player-embeds): lessons from other platforms (embeds.ts) — a paste (`embed`: a share link or an embed
 *   code) on create / patch is parsed server-side and only its result stored; YouTube stays the `youtube` kind; the
 *   publish checks add `embed_missing` and `embed_notice` (a lesson's publish blocked only by the latter answers 409
 *   learn_embed_notice_required); a free preview may be a youtube, embed or text lesson (LRN_PREVIEW_LESSON_KINDS).
 */
import { randomBytes } from 'node:crypto';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import {
  DEFAULT_LRN_COURSE_SETTINGS, LRN_COURSE_LIMITS, LRN_DEFAULT_VISIBILITY, LRN_PREVIEW_LESSON_KINDS, type L, type LrnContentCheckResponse, type LrnEmbedCheckResponse, type LrnCourseDto, type LrnCourseRow, type LrnCourseSettings,
  type LrnDoc, type LrnLessonDto, type LrnLessonKind, type LrnLessonRow, type LrnMediaStatus, type LrnPublishCheck, type LrnRelease, type LrnUnitDto,
} from '@ecms/shared';
import { ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lrnCourses, lrnLessons, lrnUnits } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { isUniqueViolation, one, pgArray, rows } from '../../modules/billing/sql.js';
import { learnError } from '../learning-http.js';
import { docMediaFor, liveImageIds } from '../media/doc-media.js';
import { mediaUsage, toLrnMediaDto } from '../media/media.service.js';
import { assertContent, checkContent, storedContentOk } from './content-check.js';
import { checkEmbed, embedBlockedHosts, embedProviderOf, embedsNoticeAccepted, lessonEmbed, parseEmbedInput } from './embeds.js';
import { assertRead, assertWrite, authorScope, ownedFilter, ownerForNew, type AuthorScope } from './scope.js';
import type { ContentCheckBody, CourseCreateBody, EmbedInputBody, CourseListQuery, CoursePatchBody, LessonCreateBody, LessonPatchBody, OutlineBody, UnitWriteBody } from './schemas.js';

/** Auto slugs until the author picks one (a public course needs a chosen slug to publish). */
export const DRAFT_SLUG_RE = /^draft-[0-9a-f]{8}$/;
const draftSlug = (): string => `draft-${randomBytes(4).toString('hex')}`;

const validation = (path: string, code: string) => new UnprocessableEntityException({ code: 'validation', issues: [{ path, code }] });
const now = sql`now()` as unknown as Date;

/** A name column in the request language (alias.name_ar / name_en). */
const nameIn = (alias: string): SQL => (ctx().lang === 'en' ? sql.raw(`coalesce(${alias}.name_en, ${alias}.name_ar)`) : sql.raw(`${alias}.name_ar`));

interface CourseBase {
  id: number;
  slug: string;
  title: L;
  summary: L;
  description: LrnDoc | null;
  coverMediaId: number | null;
  teacherId: number | null;
  subjectId: number | null;
  gradeId: number | null;
  status: LrnCourseRow['status'];
  visibility: LrnCourseRow['visibility'];
  settings: Partial<LrnCourseSettings> | null;
  sort: number;
  publishedAt: Date | string | null;
  rowVersion: number;
  updatedAt: Date | string;
  teacherName: string | null;
  subjectName: string | null;
  gradeName: string | null;
  coverUrl: string | null;
  units: number;
  lessons: number;
  publishedLessons: number;
  learners: number;
}

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const ref = (id: number | null, name: string | null) => (id === null ? null : { id, name: name ?? '' });

function courseRowSql(where: SQL): SQL {
  return sql`
    select c.id, c.slug, c.title, c.summary, c.description, c.cover_media_id as "coverMediaId", c.teacher_id as "teacherId",
      c.subject_id as "subjectId", c.grade_id as "gradeId", c.status, c.visibility, c.settings, c.sort, c.published_at as "publishedAt",
      c.row_version as "rowVersion", c.updated_at as "updatedAt",
      ${nameIn('t')} as "teacherName", ${nameIn('s')} as "subjectName", ${nameIn('g')} as "gradeName",
      (select v->>'path' from lrn_media m cross join lateral jsonb_array_elements(m.variants) v
        where m.id = c.cover_media_id and m.kind = 'image' and m.status = 'ready' and m.deleted_at is null
        order by (v->>'w')::int limit 1) as "coverUrl",
      (select count(*)::int from lrn_units u where u.course_id = c.id) as units,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id) as lessons,
      (select count(*)::int from lrn_lessons l where l.course_id = c.id and l.status = 'published') as "publishedLessons",
      case when c.status = 'published' then (select count(distinct x.student_id)::int from ecms_course_learners(c.id) x) else 0 end as learners
    from lrn_courses c
    left join teachers t on t.id = c.teacher_id
    left join subjects s on s.id = c.subject_id
    left join grades g on g.id = c.grade_id
    where ${where}`;
}

function toRow(c: CourseBase): LrnCourseRow {
  return {
    id: c.id, slug: c.slug, title: c.title, status: c.status, visibility: c.visibility,
    teacher: ref(c.teacherId, c.teacherName), subject: ref(c.subjectId, c.subjectName), grade: ref(c.gradeId, c.gradeName),
    coverUrl: c.coverUrl, units: c.units, lessons: c.lessons, publishedLessons: c.publishedLessons, learners: c.learners,
    updatedAt: iso(c.updatedAt)!, publishedAt: iso(c.publishedAt),
  };
}

const courseSettings = (s: Partial<LrnCourseSettings> | null): LrnCourseSettings => ({ ...DEFAULT_LRN_COURSE_SETTINGS, ...(s ?? {}) });

interface LessonBase {
  id: number;
  unitId: number;
  courseId: number;
  kind: LrnLessonKind;
  title: L;
  status: LrnLessonRow['status'];
  durationSec: number | null;
  freePreview: boolean;
  lessonNo: number | null;
  sort: number;
  mediaStatus: LrnMediaStatus | null;
  /** Phase 9b: the stored frame's provider (embed lessons) and the YouTube id (the outline's platform chip) */
  embedProvider: string | null;
  youtubeId: string | null;
}

const lessonRowsSql = (where: SQL): SQL => sql`
  select l.id, l.unit_id as "unitId", l.course_id as "courseId", l.kind, l.title, l.status, l.duration_sec as "durationSec",
    l.free_preview as "freePreview", l.lesson_no as "lessonNo", l.sort, m.status as "mediaStatus",
    l.embed->>'provider' as "embedProvider", l.youtube_id as "youtubeId"
  from lrn_lessons l left join lrn_media m on m.id = l.media_id
  where ${where}
  order by l.sort, l.id`;

const toLessonRow = (l: LessonBase): LrnLessonRow => ({
  id: l.id, unitId: l.unitId, kind: l.kind, title: l.title, status: l.status, durationSec: l.durationSec, freePreview: l.freePreview,
  lessonNo: l.lessonNo, sort: l.sort, mediaStatus: l.mediaStatus, embedProvider: embedProviderOf(l.kind, l.embedProvider, l.youtubeId),
});

type LessonFull = typeof lrnLessons.$inferSelect;

@Injectable()
export class LearningCoursesService {
  /* ---------------------------------------------------------------- reads */

  /** GET LEARNING_PATHS.courses ?status&teacherId&q (archived only when asked for). */
  async list(q: CourseListQuery): Promise<LrnCourseRow[]> {
    const s = authorScope();
    const like = q.q ? `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = sql.join([
      ownedFilter(s, sql`c.teacher_id`),
      q.status ? sql`c.status = ${q.status}` : sql`c.status <> 'archived'`,
      q.teacherId ? sql`c.teacher_id = ${q.teacherId}` : sql`true`,
      like ? sql`(c.title->>'ar' ilike ${like} or c.title->>'en' ilike ${like} or c.slug ilike ${like})` : sql`true`,
    ], sql` and `);
    const list = await rows<CourseBase>(tdb(), sql`${courseRowSql(where)} order by c.sort, c.id desc limit 500`);
    return list.map(toRow);
  }

  /** The course (any status) of this scope, or 404. */
  private async base(conn: TenantConn, s: AuthorScope, id: number): Promise<CourseBase> {
    const c = await one<CourseBase>(conn, courseRowSql(sql`c.id = ${id}`));
    if (!c) throw learnError('learn_item_not_found');
    assertRead(s, c.teacherId);
    return c;
  }

  /** GET LEARNING_PATHS.course(id) */
  async get(id: number, conn: TenantConn = tdb()): Promise<LrnCourseDto> {
    const s = authorScope();
    const c = await this.base(conn, s, id);
    const units = await rows<{ id: number; title: L; sort: number; release: LrnRelease }>(conn, sql`
      select id, title, sort, release from lrn_units where course_id = ${id} order by sort, id`);
    const lessons = await rows<LessonBase>(conn, lessonRowsSql(sql`l.course_id = ${id}`));
    const { units: _u, ...row } = toRow(c);
    return {
      ...row,
      docMedia: await docMediaFor(conn, [c.description]),
      summary: c.summary, description: c.description, coverMediaId: c.coverMediaId, settings: courseSettings(c.settings), sort: c.sort,
      rowVersion: c.rowVersion,
      units: units.map((u): LrnUnitDto => ({
        id: u.id, courseId: id, title: u.title, sort: u.sort, release: u.release, lessons: lessons.filter((l) => l.unitId === u.id).map(toLessonRow),
      })),
    };
  }

  /* ---------------------------------------------------------------- course writes */

  private async assertRefs(conn: TenantConn, b: { teacherId?: number | null; subjectId?: number | null; gradeId?: number | null }): Promise<void> {
    const check = async (table: 'teachers' | 'subjects' | 'grades', id: number | null | undefined, path: string) => {
      if (id === null || id === undefined) return;
      const r = await conn.execute(sql`select 1 from ${sql.identifier(table)} where id = ${id}`);
      if (!r.rows.length) throw validation(path, 'not_found');
    };
    await check('teachers', b.teacherId, 'teacherId');
    await check('subjects', b.subjectId, 'subjectId');
    await check('grades', b.gradeId, 'gradeId');
  }

  /** POST LEARNING_PATHS.courses */
  async create(b: CourseCreateBody): Promise<LrnCourseDto> {
    const s = authorScope();
    const owner = ownerForNew(s, b.teacherId);
    const id = await runInTx(async (tx) => {
      await this.assertRefs(tx, { teacherId: owner, subjectId: b.subjectId, gradeId: b.gradeId });
      try {
        const [row] = await tx.insert(lrnCourses).values({
          slug: b.slug ?? draftSlug(), title: b.title, summary: b.summary ?? { ar: '', en: '' }, teacherId: owner, subjectId: b.subjectId ?? null,
          gradeId: b.gradeId ?? null, visibility: b.visibility ?? LRN_DEFAULT_VISIBILITY, settings: { ...DEFAULT_LRN_COURSE_SETTINGS }, createdBy: s.userId, updatedBy: s.userId,
        }).returning({ id: lrnCourses.id });
        return row!.id;
      } catch (e) {
        if (isUniqueViolation(e)) throw learnError('learn_slug_taken');
        throw e;
      }
    });
    return this.get(id);
  }

  /** The course row locked for a write (404 / 403 by the record rule; 409 learn_stale on a version mismatch). */
  private async lockCourse(tx: TenantConn, s: AuthorScope, id: number, rowVersion?: number): Promise<typeof lrnCourses.$inferSelect> {
    const [c] = await tx.select().from(lrnCourses).where(eq(lrnCourses.id, id)).for('update');
    if (!c) throw learnError('learn_item_not_found');
    assertWrite(s, c.teacherId);
    if (rowVersion !== undefined && rowVersion !== c.rowVersion) throw learnError('learn_stale', { current: c.rowVersion });
    return c;
  }

  /** PATCH LEARNING_PATHS.course(id) */
  async patch(id: number, b: CoursePatchBody): Promise<LrnCourseDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const c = await this.lockCourse(tx, s, id, b.rowVersion);
      const set: Partial<typeof lrnCourses.$inferInsert> = {};
      if (b.teacherId !== undefined && b.teacherId !== c.teacherId) {
        if (s.limited) throw learnError('learn_manage_only');
        if (b.teacherId === null && !s.manage) throw learnError('learn_manage_only');
        set.teacherId = b.teacherId;
      }
      await this.assertRefs(tx, { teacherId: set.teacherId, subjectId: b.subjectId, gradeId: b.gradeId });
      if (b.title) set.title = b.title;
      if (b.summary) set.summary = b.summary;
      if (b.slug !== undefined) set.slug = b.slug;
      if (b.subjectId !== undefined) set.subjectId = b.subjectId;
      if (b.gradeId !== undefined) set.gradeId = b.gradeId;
      if (b.visibility) set.visibility = b.visibility;
      if (b.sort !== undefined) set.sort = b.sort;
      if (b.description !== undefined) set.description = await assertContent(tx, b.description, 'description', 'description');
      if (b.coverMediaId !== undefined) {
        // security review #10: a teacher-limited author's own teacher's picture or the center's (another's = unknown)
        if (b.coverMediaId !== null && !(await liveImageIds(tx, [b.coverMediaId], s)).has(b.coverMediaId)) throw validation('coverMediaId', 'media_unknown');
        set.coverMediaId = b.coverMediaId;
      }
      if (b.settings) set.settings = { ...courseSettings(c.settings), ...Object.fromEntries(Object.entries(b.settings).filter(([, v]) => v !== undefined)) };
      try {
        await tx.update(lrnCourses).set({ ...set, rowVersion: c.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnCourses.id, id));
      } catch (e) {
        if (isUniqueViolation(e)) throw learnError('learn_slug_taken');
        throw e;
      }
    });
    return this.get(id);
  }

  /** DELETE LEARNING_PATHS.course(id): archive (nothing is lost; a course with attempts is never hard-deleted). */
  async archive(id: number): Promise<void> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const c = await this.lockCourse(tx, s, id);
      await tx.update(lrnCourses).set({ status: 'archived', rowVersion: c.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnCourses.id, id));
    });
  }

  /** The publish checks of one lesson (§9.1). */
  async lessonChecks(conn: TenantConn, l: Pick<LessonFull, 'id' | 'kind' | 'body' | 'mediaId' | 'quizId' | 'youtubeId' | 'embed'>): Promise<LrnPublishCheck[]> {
    const target = { kind: 'lesson' as const, id: l.id };
    const out: LrnPublishCheck[] = [];
    if (!(await storedContentOk(conn, l.body, 'lessonBody'))) out.push({ code: 'content_invalid', target });
    if (l.kind === 'video' || l.kind === 'pdf') {
      const m = l.mediaId ? await one<{ status: string; kind: string }>(conn, sql`select status, kind from lrn_media where id = ${l.mediaId} and deleted_at is null`) : undefined;
      if (!m || m.status !== 'ready' || m.kind !== l.kind) out.push({ code: 'media_not_ready', target });
    }
    if (l.kind === 'quiz') {
      const q = l.quizId ? await one<{ ok: boolean }>(conn, sql`select (status = 'published' and publication_id is not null) as ok from lrn_quizzes where id = ${l.quizId}`) : undefined;
      if (!q?.ok) out.push({ code: 'quiz_not_published', target });
    }
    if (l.kind === 'youtube' && !l.youtubeId) out.push({ code: 'content_invalid', target });
    // Phase 9b: an embed lesson needs a canonical frame, and (another platform than YouTube) the processor addendum v2
    if (l.kind === 'embed') {
      if (!lessonEmbed(l, await embedBlockedHosts(undefined, { strict: true }))) out.push({ code: 'embed_missing', target });
      else if (!(await embedsNoticeAccepted(conn))) out.push({ code: 'embed_notice', target });
    }
    return out;
  }

  /** The publish checks of a course (its published lessons included). */
  async courseChecks(conn: TenantConn, c: Pick<typeof lrnCourses.$inferSelect, 'id' | 'description' | 'visibility' | 'slug' | 'summary'>): Promise<LrnPublishCheck[]> {
    const target = { kind: 'course' as const, id: c.id };
    const out: LrnPublishCheck[] = [];
    const published = await tdb().select().from(lrnLessons).where(and(eq(lrnLessons.courseId, c.id), eq(lrnLessons.status, 'published')));
    if (!published.length) out.push({ code: 'no_published_lesson', target });
    if (!(await storedContentOk(conn, c.description, 'description'))) out.push({ code: 'content_invalid', target });
    for (const l of published) out.push(...(await this.lessonChecks(conn, l)));
    if (c.visibility === 'public') {
      if (DRAFT_SLUG_RE.test(c.slug)) out.push({ code: 'public_needs_slug', target });
      if (!c.summary?.ar?.trim()) out.push({ code: 'public_needs_summary', target });
    }
    return out;
  }

  /** POST LEARNING_PATHS.coursePublish(id) — 422 learn_publish_blocked {checks} */
  async publish(id: number): Promise<LrnCourseDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const c = await this.lockCourse(tx, s, id);
      const checks = await this.courseChecks(tx, c);
      if (checks.length) throw learnError('learn_publish_blocked', { checks });
      await tx.update(lrnCourses).set({
        status: 'published', publishedAt: c.publishedAt ?? now, rowVersion: c.rowVersion + 1, updatedAt: now, updatedBy: s.userId,
      }).where(eq(lrnCourses.id, id));
    });
    return this.get(id);
  }

  /** POST LEARNING_PATHS.courseUnpublish(id): back to draft (learners lose it at once; nothing is deleted). */
  async unpublish(id: number): Promise<LrnCourseDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const c = await this.lockCourse(tx, s, id);
      await tx.update(lrnCourses).set({ status: 'draft', rowVersion: c.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnCourses.id, id));
    });
    return this.get(id);
  }

  /**
   * PUT LEARNING_PATHS.courseOutline(id): the units in order (new ones without an id), each with ITS lessons in order;
   * every lesson of the course exactly once (422 validation `outline_lessons`); units left out are deleted (they are
   * empty by then). One transaction, the course locked.
   */
  async outline(id: number, b: OutlineBody): Promise<LrnCourseDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const c = await this.lockCourse(tx, s, id, b.rowVersion);
      const units = await tx.select({ id: lrnUnits.id }).from(lrnUnits).where(eq(lrnUnits.courseId, id)).for('update');
      const lessons = await tx.select({ id: lrnLessons.id }).from(lrnLessons).where(eq(lrnLessons.courseId, id)).for('update');
      const unitIds = new Set(units.map((u) => u.id));
      const listed = b.units.flatMap((u) => u.lessons);
      const lessonIds = new Set(lessons.map((l) => l.id));
      if (b.units.some((u) => u.id !== undefined && !unitIds.has(u.id))) throw validation('units', 'outline_units');
      if (new Set(b.units.filter((u) => u.id !== undefined).map((u) => u.id)).size !== b.units.filter((u) => u.id !== undefined).length) throw validation('units', 'outline_units');
      if (listed.length !== lessonIds.size || new Set(listed).size !== listed.length || listed.some((l) => !lessonIds.has(l))) throw validation('units', 'outline_lessons');
      const kept = new Set<number>();
      for (let i = 0; i < b.units.length; i++) {
        const u = b.units[i]!;
        let unitId = u.id;
        if (unitId === undefined) {
          const [row] = await tx.insert(lrnUnits).values({ courseId: id, title: u.title, sort: i, createdBy: s.userId, updatedBy: s.userId }).returning({ id: lrnUnits.id });
          unitId = row!.id;
        } else {
          await tx.update(lrnUnits).set({ title: u.title, sort: i, updatedAt: now, updatedBy: s.userId }).where(eq(lrnUnits.id, unitId));
        }
        kept.add(unitId);
        if (u.lessons.length) {
          await tx.execute(sql`
            update lrn_lessons l set unit_id = ${unitId}, sort = v.n - 1, updated_at = now(), updated_by = ${s.userId}
            from unnest(${pgArray(u.lessons)}::int[]) with ordinality as v(id, n)
            where l.id = v.id and l.course_id = ${id}`);
        }
      }
      const gone = [...unitIds].filter((u) => !kept.has(u));
      if (gone.length) await tx.execute(sql`delete from lrn_units where course_id = ${id} and id = any(${pgArray(gone)}::int[])`);
      await tx.update(lrnCourses).set({ rowVersion: c.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnCourses.id, id));
    });
    return this.get(id);
  }

  /* ---------------------------------------------------------------- units */

  private async unitDto(conn: TenantConn, unitId: number): Promise<LrnUnitDto> {
    const u = await one<{ id: number; courseId: number; title: L; sort: number; release: LrnRelease }>(conn, sql`
      select id, course_id as "courseId", title, sort, release from lrn_units where id = ${unitId}`);
    if (!u) throw learnError('learn_item_not_found');
    const lessons = await rows<LessonBase>(conn, lessonRowsSql(sql`l.unit_id = ${unitId}`));
    return { ...u, lessons: lessons.map(toLessonRow) };
  }

  /** The unit and its course, locked, for a write. */
  private async lockUnit(tx: TenantConn, s: AuthorScope, unitId: number) {
    const u = await one<{ id: number; courseId: number }>(tx, sql`select id, course_id as "courseId" from lrn_units where id = ${unitId} for update`);
    if (!u) throw learnError('learn_item_not_found');
    const c = await one<{ teacherId: number | null }>(tx, sql`select teacher_id as "teacherId" from lrn_courses where id = ${u.courseId}`);
    assertWrite(s, c?.teacherId ?? null);
    return u;
  }

  /** POST LEARNING_PATHS.courseUnits(courseId) */
  async createUnit(courseId: number, b: UnitWriteBody): Promise<LrnUnitDto> {
    const s = authorScope();
    if (!b.title) throw validation('title', 'required');
    return runInTx(async (tx) => {
      await this.lockCourse(tx, s, courseId);
      const n = await one<{ n: number; top: number }>(tx, sql`select count(*)::int as n, coalesce(max(sort), -1)::int as top from lrn_units where course_id = ${courseId}`);
      if ((n?.n ?? 0) >= LRN_COURSE_LIMITS.unitsMax) throw validation('units', 'too_many');
      const [row] = await tx.insert(lrnUnits).values({
        courseId, title: b.title!, sort: (n?.top ?? -1) + 1, release: b.release ?? { type: 'now' }, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnUnits.id });
      return this.unitDto(tx, row!.id);
    });
  }

  /** PATCH LEARNING_PATHS.unit(id) */
  async patchUnit(unitId: number, b: UnitWriteBody): Promise<LrnUnitDto> {
    const s = authorScope();
    return runInTx(async (tx) => {
      await this.lockUnit(tx, s, unitId);
      await tx.update(lrnUnits).set({ ...(b.title ? { title: b.title } : {}), ...(b.release ? { release: b.release } : {}), updatedAt: now, updatedBy: s.userId })
        .where(eq(lrnUnits.id, unitId));
      return this.unitDto(tx, unitId);
    });
  }

  /** DELETE LEARNING_PATHS.unit(id): only an empty unit (409 learn_unit_not_empty). */
  async deleteUnit(unitId: number): Promise<void> {
    const s = authorScope();
    await runInTx(async (tx) => {
      await this.lockUnit(tx, s, unitId);
      const n = await one<{ n: number }>(tx, sql`select count(*)::int as n from lrn_lessons where unit_id = ${unitId}`);
      if ((n?.n ?? 0) > 0) throw learnError('learn_unit_not_empty', { lessons: n!.n });
      await tx.delete(lrnUnits).where(eq(lrnUnits.id, unitId));
    });
  }

  /* ---------------------------------------------------------------- lessons */

  /** GET LEARNING_PATHS.lesson(id) */
  async getLesson(id: number, conn: TenantConn = tdb()): Promise<LrnLessonDto> {
    const s = authorScope();
    const l = await one<LessonFull & { mediaStatus: LrnMediaStatus | null; teacherId: number | null }>(conn, sql`
      select l.id, l.course_id as "courseId", l.unit_id as "unitId", l.kind, l.title, l.body, l.media_id as "mediaId", l.youtube_id as "youtubeId",
        l.quiz_id as "quizId", l.duration_sec as "durationSec", l.free_preview as "freePreview", l.protection, l.allow_download as "allowDownload",
        l.max_views as "maxViews", l.release, l.lesson_no as "lessonNo", l.status, l.sort, l.row_version as "rowVersion", l.updated_at as "updatedAt",
        l.embed, m.status as "mediaStatus", c.teacher_id as "teacherId"
      from lrn_lessons l join lrn_courses c on c.id = l.course_id left join lrn_media m on m.id = l.media_id
      where l.id = ${id}`);
    if (!l) throw learnError('learn_item_not_found');
    assertRead(s, l.teacherId);
    let media = null;
    if (l.mediaId) {
      const [m] = await conn.execute(sql`select m.*, t.name_ar as owner_name from lrn_media m left join teachers t on t.id = m.owner_teacher_id where m.id = ${l.mediaId}`).then((r) => r.rows as Record<string, unknown>[]);
      if (m) {
        const used = (await mediaUsage(conn, [l.mediaId])).get(l.mediaId) ?? 0;
        const row = snakeMedia(m);
        media = toLrnMediaDto(row, used, row.ownerTeacherId ? { id: row.ownerTeacherId, name: String(m['owner_name'] ?? '') } : null);
      }
    }
    const embed = lessonEmbed(l, await embedBlockedHosts());
    return {
      id: l.id, unitId: l.unitId, kind: l.kind, title: l.title, status: l.status, durationSec: l.durationSec, freePreview: l.freePreview, lessonNo: l.lessonNo,
      sort: l.sort, mediaStatus: l.mediaStatus, embedProvider: embedProviderOf(l.kind, embed?.provider ?? null, l.youtubeId), embed, docMedia: await docMediaFor(conn, [l.body]), courseId: l.courseId, body: l.body, mediaId: l.mediaId, media,
      youtubeId: l.youtubeId, quizId: l.quizId, protection: l.protection, allowDownload: l.allowDownload, maxViews: l.maxViews, release: l.release,
      rowVersion: l.rowVersion, updatedAt: iso(l.updatedAt as unknown as Date)!,
    };
  }

  /** A lesson's file: one of this scope, live, of the lesson's kind (video / pdf). */
  private async assertLessonMedia(conn: TenantConn, s: AuthorScope, kind: LrnLessonKind, mediaId: number): Promise<void> {
    if (kind !== 'video' && kind !== 'pdf') throw validation('mediaId', 'kind');
    const m = await one<{ kind: string; ownerTeacherId: number | null }>(conn, sql`
      select kind, owner_teacher_id as "ownerTeacherId" from lrn_media where id = ${mediaId} and deleted_at is null`);
    if (!m || (s.limited && m.ownerTeacherId !== s.teacherId)) throw learnError('learn_item_not_found');
    if (m.kind !== kind) throw validation('mediaId', 'kind');
  }

  /** A quiz lesson's quiz: one this scope may read (not archived). */
  private async assertLessonQuiz(conn: TenantConn, s: AuthorScope, quizId: number): Promise<void> {
    const q = await one<{ teacherId: number | null; status: string }>(conn, sql`select teacher_id as "teacherId", status from lrn_quizzes where id = ${quizId}`);
    if (!q || q.status === 'archived') throw learnError('learn_item_not_found');
    assertRead(s, q.teacherId);
  }

  /** POST LEARNING_PATHS.unitLessons(unitId) — a draft lesson at the end of the unit. */
  async createLesson(unitId: number, b: LessonCreateBody): Promise<LrnLessonDto> {
    const s = authorScope();
    const id = await runInTx(async (tx) => {
      const u = await this.lockUnit(tx, s, unitId);
      // Phase 9b: a paste decides the kind between `youtube` and `embed` (a YouTube video is always kind youtube)
      let kind = b.kind;
      let youtubeId = b.youtubeId ?? null;
      let embed: LessonFull['embed'] = null;
      if (b.embed) {
        if (kind !== 'youtube' && kind !== 'embed') throw validation('embed', 'kind');
        const p = parseEmbedInput(b.embed, await embedBlockedHosts(undefined, { strict: true }));
        kind = p.kind;
        youtubeId = p.youtubeId;
        embed = p.embed;
      }
      if (b.mediaId) await this.assertLessonMedia(tx, s, kind, b.mediaId);
      if (youtubeId && kind !== 'youtube') throw validation('youtubeId', 'kind');
      if (b.quizId && b.kind !== 'quiz') throw validation('quizId', 'kind');
      if (b.quizId) await this.assertLessonQuiz(tx, s, b.quizId);
      const n = await one<{ n: number; top: number }>(tx, sql`select count(*)::int as n, coalesce(max(sort), -1)::int as top from lrn_lessons where unit_id = ${unitId}`);
      if ((n?.n ?? 0) >= LRN_COURSE_LIMITS.lessonsPerUnitMax) throw validation('lessons', 'too_many');
      const [row] = await tx.insert(lrnLessons).values({
        courseId: u.courseId, unitId, kind, title: b.title, mediaId: b.mediaId ?? null, youtubeId, embed, quizId: b.quizId ?? null,
        sort: (n?.top ?? -1) + 1, createdBy: s.userId, updatedBy: s.userId,
      }).returning({ id: lrnLessons.id });
      return row!.id;
    });
    return this.getLesson(id);
  }

  /** The lesson and its course's owner, locked, for a write. */
  private async lockLesson(tx: TenantConn, s: AuthorScope, id: number, rowVersion?: number): Promise<LessonFull> {
    const [l] = await tx.select().from(lrnLessons).where(eq(lrnLessons.id, id)).for('update');
    if (!l) throw learnError('learn_item_not_found');
    const c = await one<{ teacherId: number | null }>(tx, sql`select teacher_id as "teacherId" from lrn_courses where id = ${l.courseId}`);
    assertWrite(s, c?.teacherId ?? null);
    if (rowVersion !== undefined && rowVersion !== l.rowVersion) throw learnError('learn_stale', { current: l.rowVersion });
    return l;
  }

  /** PATCH LEARNING_PATHS.lesson(id) — a published lesson stays publishable (422 learn_publish_blocked otherwise). */
  async patchLesson(id: number, b: LessonPatchBody): Promise<LrnLessonDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const l = await this.lockLesson(tx, s, id, b.rowVersion);
      const set: Partial<typeof lrnLessons.$inferInsert> = {};
      if (b.title) set.title = b.title;
      if (b.body !== undefined) set.body = await assertContent(tx, b.body, 'lessonBody', 'body');
      if (b.mediaId !== undefined) {
        if (b.mediaId !== null) await this.assertLessonMedia(tx, s, l.kind, b.mediaId);
        set.mediaId = b.mediaId;
      }
      if (b.embed !== undefined) {
        // Phase 9b: a new paste of the SAME kind (a YouTube video for a youtube lesson, another platform for an embed one)
        if (l.kind !== 'youtube' && l.kind !== 'embed') throw validation('embed', 'kind');
        if (b.embed === null) set.embed = null;
        else {
          const p = parseEmbedInput(b.embed, await embedBlockedHosts(undefined, { strict: true }));
          if (p.kind !== l.kind) throw learnError('learn_embed_invalid', { reason: 'unsupported' });
          set.embed = p.embed;
          if (p.youtubeId) set.youtubeId = p.youtubeId;
        }
      } else if (b.youtubeId !== undefined) {
        if (b.youtubeId !== null && l.kind !== 'youtube') throw validation('youtubeId', 'kind');
        set.youtubeId = b.youtubeId;
        // P1's id field: the stored frame (start, title) was of the previous video
        if (b.youtubeId !== l.youtubeId) set.embed = null;
      }
      if (b.quizId !== undefined) {
        if (b.quizId !== null && l.kind !== 'quiz') throw validation('quizId', 'kind');
        if (b.quizId !== null) await this.assertLessonQuiz(tx, s, b.quizId);
        set.quizId = b.quizId;
      }
      if (b.freePreview !== undefined) {
        if (b.freePreview && !LRN_PREVIEW_LESSON_KINDS.includes(l.kind)) throw validation('freePreview', 'kind');
        set.freePreview = b.freePreview;
      }
      if (b.durationSec !== undefined) set.durationSec = b.durationSec;
      if (b.protection !== undefined) set.protection = b.protection;
      if (b.allowDownload !== undefined) set.allowDownload = b.allowDownload;
      if (b.maxViews !== undefined) set.maxViews = b.maxViews;
      if (b.release !== undefined) set.release = b.release;
      if (b.lessonNo !== undefined) set.lessonNo = b.lessonNo;
      if (l.status === 'published') {
        const checks = await this.lessonChecks(tx, { ...l, ...set } as LessonFull);
        if (checks.length) throw learnError('learn_publish_blocked', { checks });
      }
      await tx.update(lrnLessons).set({ ...set, rowVersion: l.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnLessons.id, id));
    });
    return this.getLesson(id);
  }

  /** DELETE LEARNING_PATHS.lesson(id) (its progress goes with it; its file and quiz stay). */
  async deleteLesson(id: number): Promise<void> {
    const s = authorScope();
    await runInTx(async (tx) => {
      await this.lockLesson(tx, s, id);
      await tx.delete(lrnLessons).where(eq(lrnLessons.id, id));
    });
  }

  /** POST LEARNING_PATHS.lessonPublish(id) — 422 learn_publish_blocked {checks} */
  async publishLesson(id: number): Promise<LrnLessonDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const l = await this.lockLesson(tx, s, id);
      const checks = await this.lessonChecks(tx, l);
      // Phase 9b: what blocks only for the owner's processor addendum v2 is its own answer (the owner accepts it in the settings)
      if (checks.length && checks.every((c) => c.code === 'embed_notice')) throw learnError('learn_embed_notice_required');
      if (checks.length) throw learnError('learn_publish_blocked', { checks });
      await tx.update(lrnLessons).set({ status: 'published', rowVersion: l.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnLessons.id, id));
    });
    return this.getLesson(id);
  }

  /** POST LEARNING_PATHS.lessonUnpublish(id) */
  async unpublishLesson(id: number): Promise<LrnLessonDto> {
    const s = authorScope();
    await runInTx(async (tx) => {
      const l = await this.lockLesson(tx, s, id);
      await tx.update(lrnLessons).set({ status: 'draft', rowVersion: l.rowVersion + 1, updatedAt: now, updatedBy: s.userId }).where(eq(lrnLessons.id, id));
    });
    return this.getLesson(id);
  }

  /** POST LEARNING_PATHS.embedCheck (@ReadOnlySafe): the paste as the API would store it (nothing saved). */
  async embedCheck(b: EmbedInputBody): Promise<LrnEmbedCheckResponse> {
    authorScope();
    return checkEmbed(b);
  }

  /** POST LEARNING_PATHS.contentCheck (@ReadOnlySafe): the same check every write runs, answered as issues. */
  async contentCheck(b: ContentCheckBody): Promise<LrnContentCheckResponse> {
    authorScope();
    const r = await checkContent(tdb(), b.doc, b.kind);
    return r.ok ? { ok: true, issues: [] } : { ok: false, issues: r.issues };
  }
}

/** A raw lrn_media row (snake_case) as the drizzle row (the lesson DTO's file). */
function snakeMedia(r: Record<string, unknown>): Parameters<typeof toLrnMediaDto>[0] {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) out[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = v;
  for (const k of ['srcBytes', 'reservedBytes', 'storedBytes']) if (out[k] !== null && out[k] !== undefined) out[k] = Number(out[k]);
  for (const k of ['createdAt', 'updatedAt', 'readyAt', 'deletedAt']) if (out[k] && !(out[k] instanceof Date)) out[k] = new Date(out[k] as string);
  return out as unknown as Parameters<typeof toLrnMediaDto>[0];
}
