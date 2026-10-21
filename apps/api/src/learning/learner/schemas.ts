/** zod schemas of the learner's writes (L-A4; the DTO types are @ecms/shared learning/dto.ts). Strict bodies. */
import { z } from 'zod';

const sec = z.number().int().min(0).max(86_400);

/** POST LEARN_PATHS.notice (LearnNoticeAcceptRequest) */
export const LearnNoticeSchema = z.strictObject({ version: z.number().int().positive() });

/** POST LEARN_PATHS.student(id).progress (LearnProgressRequest): seconds; [from, to) ranges watched since the last report. */
export const LearnProgressSchema = z.strictObject({
  position: sec,
  watched: z.array(z.tuple([sec, sec]).refine(([a, b]) => b >= a, 'range_order')).max(100).default([]),
  completed: z.boolean().optional(),
});
