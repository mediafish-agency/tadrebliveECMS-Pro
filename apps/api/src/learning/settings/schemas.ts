/**
 * zod schemas of L-A1's staff writes (the DTO types are @ecms/shared learning/dto.ts; these mirror the DB checks of
 * tenant 0017 so a bad body is 422 `validation`, never a 23514). Bodies are STRICT: an unknown key is 422.
 */
import {
  LRN_ACCESS_KINDS, LRN_ACCESS_SCOPES, LRN_STUDENT_SIGN_IN, LRN_STUDENT_STATUSES, LRN_WATERMARK_FIELDS, type LrnLearnerSource,
} from '@ecms/shared';
import { z } from 'zod';

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date').refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, 'invalid_date');
const id = z.number().int().positive().max(2_147_483_647);
const uniq = <T>(a: T[]): T[] => [...new Set(a)];

/** PUT LEARNING_PATHS.settings — any subset (LrnSettingsWrite). */
export const LrnSettingsWriteSchema = z.strictObject({
  enabled: z.boolean(),
  studentSignIn: z.enum(LRN_STUDENT_SIGN_IN),
  guardiansCanStudy: z.boolean(),
  allowedStatuses: z.array(z.enum(LRN_STUDENT_STATUSES)).min(1).max(LRN_STUDENT_STATUSES.length).transform(uniq),
  deviceLimit: z.number().int().min(1).max(5),
  concurrentStreams: z.number().int().min(1).max(2),
  watermark: z.strictObject({
    fields: z.array(z.enum(LRN_WATERMARK_FIELDS)).min(1).max(LRN_WATERMARK_FIELDS.length).transform(uniq),
    opacity: z.number().min(0.12).max(0.35),
  }),
  keepSourceDays: z.number().int().min(0).max(365),
  nativeHls: z.boolean(),
  resultsToExams: z.boolean(),
  completionPct: z.number().int().min(50).max(100),
  /** Phase 9b (V1's hunk): «جودة 1080p» — only while protected video is on for the center (else 409 learn_video_off) */
  video1080p: z.boolean(),
}).partial();
export type LrnSettingsWriteInput = z.infer<typeof LrnSettingsWriteSchema>;

/** POST LEARNING_PATHS.acceptNotice */
export const LrnAcceptNoticeSchema = z.strictObject({ version: z.number().int().positive() });

/** One access rule of PUT LEARNING_PATHS.courseAccess (the per-kind columns are checked by the service). */
export const LrnAccessRuleInputSchema = z.strictObject({
  id: id.optional(),
  unitId: id.nullable().default(null),
  kind: z.enum(LRN_ACCESS_KINDS),
  scope: z.enum(LRN_ACCESS_SCOPES).nullable().default(null),
  groupId: id.nullable().default(null),
  teacherId: id.nullable().default(null),
  subjectId: id.nullable().default(null),
  gradeId: id.nullable().default(null),
  periodMonth: ymd.nullable().default(null),
  startsOn: ymd.nullable().default(null),
  endsOn: ymd.nullable().default(null),
  active: z.boolean().default(true),
  /** echoed back from the GET: ignored (a masked rule is kept as it is) */
  masked: z.boolean().optional(),
});
export type LrnAccessRuleInputParsed = z.infer<typeof LrnAccessRuleInputSchema>;
export const LrnAccessRulesWriteSchema = z.strictObject({ rules: z.array(LrnAccessRuleInputSchema).max(200) });

/** GET LEARNING_PATHS.courseLearners ?source&q&page */
export const LRN_LEARNER_SOURCES = [...LRN_ACCESS_KINDS, 'grant', 'allowed'] as const satisfies readonly LrnLearnerSource[];
export const LrnLearnersQuerySchema = z.object({
  source: z.enum(LRN_LEARNER_SOURCES).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

/** POST LEARNING_PATHS.grants (LrnGrantCreate) */
export const LrnGrantCreateSchema = z.strictObject({
  studentId: id,
  courseId: id,
  unitId: id.nullable().optional(),
  startsOn: ymd.optional(),
  endsOn: ymd.nullable().optional(),
  reason: z.string().trim().max(200).nullable().optional(),
});
/** GET LEARNING_PATHS.grants ?studentId&courseId */
export const LrnGrantsQuerySchema = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  courseId: z.coerce.number().int().positive().optional(),
});
