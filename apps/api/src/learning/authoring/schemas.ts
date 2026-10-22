/**
 * Request bodies of the authoring routes (L-A3; the DTOs are @ecms/shared learning/dto.ts). Strict objects: an unknown
 * field is a 422 `validation`. Content documents are taken as `unknown` here and checked by content-check.ts (their
 * issues carry JSON paths: learn_content_invalid / learn_latex_invalid).
 */
import { z } from 'zod';
import {
  LRN_ALL_LESSON_KINDS, LRN_COURSE_LIMITS, LRN_EMBED_ASPECTS, LRN_EMBED_LIMITS, LRN_SLUG_RE, LRN_VISIBILITIES, LRN_YOUTUBE_ID_RE, LRN_COURSE_STATUSES, LRN_PROTECTIONS,
} from '@ecms/shared';

const id = z.number().int().positive().max(2 ** 31 - 1);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'v.date');

/** A bilingual text: Arabic required (unless `optional`), English optional; both trimmed and capped. */
export const lText = (max: number, o: { required?: boolean } = {}) => z.strictObject({
  ar: o.required ? z.string().trim().min(1).max(max) : z.string().trim().max(max),
  en: z.string().trim().max(max).default(''),
});

export const ReleaseSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('now') }),
  z.strictObject({ type: z.literal('date'), at: ymd }),
  z.strictObject({ type: z.literal('drip'), days: z.number().int().min(1).max(365) }),
  z.strictObject({ type: z.literal('session'), lessonNo: z.number().int().min(1).max(999) }),
]);

export const CourseListQuerySchema = z.object({
  status: z.enum(LRN_COURSE_STATUSES).optional(),
  teacherId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(80).optional(),
});

export const CourseCreateSchema = z.strictObject({
  title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }),
  slug: z.string().max(LRN_COURSE_LIMITS.slugMax).regex(LRN_SLUG_RE).optional(),
  summary: lText(LRN_COURSE_LIMITS.summaryMax).optional(),
  teacherId: id.nullable().optional(),
  subjectId: id.nullable().optional(),
  gradeId: id.nullable().optional(),
  visibility: z.enum(LRN_VISIBILITIES).optional(),
});

export const CourseSettingsPatchSchema = z.strictObject({
  sequential: z.boolean().optional(),
  completionPct: z.number().int().min(50).max(100).nullable().optional(),
  priceText: lText(LRN_COURSE_LIMITS.priceTextMax).nullable().optional(),
});

export const CoursePatchSchema = z.strictObject({
  rowVersion: z.number().int().min(1),
  title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }).optional(),
  slug: z.string().max(LRN_COURSE_LIMITS.slugMax).regex(LRN_SLUG_RE).optional(),
  summary: lText(LRN_COURSE_LIMITS.summaryMax).optional(),
  teacherId: id.nullable().optional(),
  subjectId: id.nullable().optional(),
  gradeId: id.nullable().optional(),
  visibility: z.enum(LRN_VISIBILITIES).optional(),
  description: z.unknown().optional(),
  coverMediaId: id.nullable().optional(),
  settings: CourseSettingsPatchSchema.optional(),
  sort: z.number().int().min(-1_000_000).max(1_000_000).optional(),
});

export const OutlineSchema = z.strictObject({
  rowVersion: z.number().int().min(1),
  units: z.array(z.strictObject({
    id: id.optional(),
    title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }),
    lessons: z.array(id).max(LRN_COURSE_LIMITS.lessonsPerUnitMax),
  })).max(LRN_COURSE_LIMITS.unitsMax),
});

export const UnitWriteSchema = z.strictObject({
  title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }).optional(),
  release: ReleaseSchema.optional(),
});

/**
 * Phase 9b: a pasted share link or embed code (LrnEmbedInput) — parsed by embeds.ts (parseLrnEmbed), never stored as
 * typed. The input's length is the parser's (`too_long` → 422 learn_embed_invalid), capped here only far above it.
 */
export const EmbedInputSchema = z.strictObject({
  input: z.string().max(LRN_EMBED_LIMITS.inputMax * 4),
  title: z.string().max(LRN_EMBED_LIMITS.titleMax * 4).nullable().optional(),
  aspect: z.enum(LRN_EMBED_ASPECTS).nullable().optional(),
});

export const LessonCreateSchema = z.strictObject({
  /** Phase 9b: + `embed` (LRN_ALL_LESSON_KINDS) — a lesson from another platform */
  kind: z.enum(LRN_ALL_LESSON_KINDS),
  title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }),
  mediaId: id.nullable().optional(),
  youtubeId: z.string().regex(LRN_YOUTUBE_ID_RE).nullable().optional(),
  /** Phase 9b (`youtube` / `embed`): the paste; wins over youtubeId; the kind follows the platform */
  embed: EmbedInputSchema.nullable().optional(),
  quizId: id.nullable().optional(),
});

export const LessonPatchSchema = z.strictObject({
  rowVersion: z.number().int().min(1),
  title: lText(LRN_COURSE_LIMITS.titleMax, { required: true }).optional(),
  body: z.unknown().optional(),
  mediaId: id.nullable().optional(),
  youtubeId: z.string().regex(LRN_YOUTUBE_ID_RE).nullable().optional(),
  /** Phase 9b (`youtube` / `embed`): a new paste (null clears the frame: an embed lesson then cannot stay published) */
  embed: EmbedInputSchema.nullable().optional(),
  quizId: id.nullable().optional(),
  durationSec: z.number().int().min(0).max(24 * 3600).nullable().optional(),
  freePreview: z.boolean().optional(),
  protection: z.enum(LRN_PROTECTIONS).optional(),
  allowDownload: z.boolean().optional(),
  maxViews: z.number().int().min(1).max(50).nullable().optional(),
  release: ReleaseSchema.optional(),
  lessonNo: z.number().int().min(1).max(999).nullable().optional(),
});

export const ContentCheckSchema = z.strictObject({
  doc: z.unknown(),
  kind: z.enum(['lessonBody', 'description', 'stem', 'explanation', 'instructions', 'choice', 'preview']),
});

export type CourseCreateBody = z.infer<typeof CourseCreateSchema>;
export type CoursePatchBody = z.infer<typeof CoursePatchSchema>;
export type OutlineBody = z.infer<typeof OutlineSchema>;
export type UnitWriteBody = z.infer<typeof UnitWriteSchema>;
export type LessonCreateBody = z.infer<typeof LessonCreateSchema>;
export type LessonPatchBody = z.infer<typeof LessonPatchSchema>;
export type ContentCheckBody = z.infer<typeof ContentCheckSchema>;
export type EmbedInputBody = z.infer<typeof EmbedInputSchema>;
export type CourseListQuery = z.infer<typeof CourseListQuerySchema>;
