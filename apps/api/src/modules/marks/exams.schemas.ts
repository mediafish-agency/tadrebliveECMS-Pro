/** Request bodies of the exams API (exams.controller.ts; DTOs in @ecms/shared marks.ts). */
import { z } from 'zod';
import { MARKS_LIMITS } from '@ecms/shared';
import { ymdSchema } from '../billing/billing.schemas.js';

const id = z.number().int().positive();

/** A score or a maximum has at most 2 decimals (numeric(6,2)): 8.25 yes, 8.125 no. */
export const hasTwoDecimals = (n: number): boolean => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** GET API.exams.groups?groupId= */
export const ExamGroupsQuerySchema = z.object({ groupId: z.coerce.number().int().positive() });

/** POST API.exams.create (CreateExamsRequest): duplicate group ids count once. */
export const CreateExamsSchema = z.object({
  groupIds: z.array(id).min(1).max(MARKS_LIMITS.examGroupsMax).transform((ids) => [...new Set(ids)]),
  title: z.string().trim().min(1).max(MARKS_LIMITS.examTitleMax),
  examDate: ymdSchema,
  maxScore: z.number().gt(0).max(MARKS_LIMITS.maxScoreMax).refine(hasTwoDecimals, { message: 'v.decimals' }),
  notes: z.string().trim().max(MARKS_LIMITS.examNotesMax).nullish().transform((v) => v || null),
}).strict();

/**
 * PUT API.exams.results (SaveExamResultsRequest). Any finite score passes here: one out of range (negative, over the
 * maximum, more than 2 decimals) comes back in `rejected` (out_of_range) and the other rows are saved.
 */
export const SaveExamResultsSchema = z.object({
  results: z.array(z.object({
    studentId: id,
    score: z.number().min(-1_000_000).max(1_000_000).nullable(),
    absent: z.boolean(),
    note: z.string().max(MARKS_LIMITS.examNoteMax).nullish(),
  }).strict()).max(MARKS_LIMITS.examResultsMax),
}).strict();

export type ExamGroupsQuery = z.infer<typeof ExamGroupsQuerySchema>;
export type CreateExamsInput = z.infer<typeof CreateExamsSchema>;
export type SaveExamResultsInput = z.infer<typeof SaveExamResultsSchema>;
