/**
 * Request bodies of the question bank, the quizzes and the attempts (L-Q1; DTOs in @ecms/shared learning/dto.ts and
 * quiz.ts). Strict objects (an unknown field is 422 `validation`); documents are `unknown` here and checked by
 * learning/authoring/content-check.ts with their own paths.
 */
import { z } from 'zod';
import { ALL_QUESTION_TYPES, CHOICE_ID_RE, PROMPT_ID_RE, QUESTION_STATUSES, QUIZ_LIMITS, QUIZ_STATUSES, SCORING_MODES } from '@ecms/shared';
import { lText } from '../authoring/schemas.js';

const id = z.number().int().positive().max(2 ** 31 - 1);
/** At most two decimals (numeric(6,2)). */
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const points = z.number().gt(0).max(QUIZ_LIMITS.pointsMax).refine(twoDecimals, { message: 'v.decimals' });
const label = z.string().trim().max(QUIZ_LIMITS.labelMax);
const tags = z.array(z.string().trim().min(1).max(QUIZ_LIMITS.tagMax)).max(QUIZ_LIMITS.tagsMax).transform((t) => [...new Set(t)]);

export const BankWriteSchema = z.strictObject({
  title: lText(200, { required: true }).optional(),
  teacherId: id.nullable().optional(),
  subjectId: id.nullable().optional(),
  gradeId: id.nullable().optional(),
  shared: z.boolean().optional(),
  archived: z.boolean().optional(),
});

/**
 * The key: an object here; its shape is checked BY THE QUESTION'S TYPE in questions.service.ts checkQuestion
 * (@ecms/shared questionAnswerSchemaFor — never a union of every type's shape, L-T).
 */
export const QuestionAnswerSchema = z.record(z.string(), z.unknown());

export const QuestionWriteSchema = z.strictObject({
  bankId: id,
  type: z.enum(ALL_QUESTION_TYPES),
  gradeId: id.nullable().optional(),
  subjectId: id.nullable().optional(),
  unitLabel: label.nullable().optional(),
  lessonLabel: label.nullable().optional(),
  tags: tags.optional(),
  difficulty: z.number().int().min(QUIZ_LIMITS.difficultyMin).max(QUIZ_LIMITS.difficultyMax).nullable().optional(),
  stem: z.unknown(),
  choices: z.array(z.strictObject({ id: z.string().regex(CHOICE_ID_RE), doc: z.unknown(), pinned: z.boolean().default(false) })).max(QUIZ_LIMITS.choicesMax),
  /** L-T matching only: the left column (p1 … p10, stable across versions like choices) */
  prompts: z.array(z.strictObject({ id: z.string().regex(PROMPT_ID_RE), doc: z.unknown() })).max(QUIZ_LIMITS.promptsMax).nullable().optional(),
  answer: QuestionAnswerSchema,
  explanation: z.unknown().optional(),
  points,
  scoring: z.strictObject({ mode: z.enum(SCORING_MODES) }).optional(),
});

export const QuestionListQuerySchema = z.object({
  bankId: z.coerce.number().int().positive().optional(),
  type: z.enum(ALL_QUESTION_TYPES).optional(),
  /** comma-separated: questions carrying ANY of them */
  tags: z.string().max(400).optional().transform((v) => (v ? v.split(/[,،]/).map((s) => s.trim()).filter(Boolean).slice(0, 20) : undefined)),
  /** one level or several, comma-separated */
  difficulty: z.string().max(20).optional().transform((v) => (v ? v.split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5) : undefined)),
  gradeId: z.coerce.number().int().positive().optional(),
  subjectId: z.coerce.number().int().positive().optional(),
  unit: z.string().trim().max(QUIZ_LIMITS.labelMax).optional(),
  status: z.enum(QUESTION_STATUSES).optional(),
  q: z.string().trim().max(120).optional(),
  before: z.coerce.number().int().positive().optional(),
});

export const PoolSchema = z.strictObject({
  bankIds: z.array(id).min(1).max(20),
  tags: z.array(z.string().trim().min(1).max(QUIZ_LIMITS.tagMax)).max(QUIZ_LIMITS.tagsMax).optional(),
  difficulty: z.array(z.number().int().min(1).max(5)).max(5).optional(),
  gradeId: id.nullable().optional(),
  subjectId: id.nullable().optional(),
  unitLabel: label.nullable().optional(),
  count: z.number().int().min(1).max(QUIZ_LIMITS.poolCountMax),
});

export const QuizItemInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('question'), questionId: id, points: points.nullable().optional() }),
  z.strictObject({ kind: z.literal('pool'), pool: PoolSchema, points: points.nullable().optional() }),
]);

export const QuizWriteSchema = z.strictObject({
  rowVersion: z.number().int().min(1).optional(),
  courseId: id.nullable().optional(),
  teacherId: id.nullable().optional(),
  title: lText(200, { required: true }).optional(),
  instructions: z.unknown().optional(),
  /** checked against QuizSettingsSchema once merged with the stored settings */
  settings: z.record(z.string(), z.unknown()).optional(),
  items: z.array(QuizItemInputSchema).max(QUIZ_LIMITS.itemsMax).optional(),
});

export const QuizListQuerySchema = z.object({
  status: z.enum(QUIZ_STATUSES).optional(),
  courseId: z.coerce.number().int().positive().optional(),
});

export const QuizExamsSchema = z.strictObject({
  groupIds: z.array(id).max(30).transform((ids) => [...new Set(ids)]),
  scaleTo: z.number().gt(0).max(1000).refine(twoDecimals, { message: 'v.decimals' }).nullable(),
});

export const PrintQuerySchema = z.object({
  form: z.enum(['A', 'B']).default('A'),
  key: z.enum(['0', '1']).optional().transform((v) => v === '1'),
  /** Q2: the bubble sheet's rows (LrnBubbleSheetDto) */
  sheet: z.enum(['0', '1']).optional().transform((v) => v === '1'),
});

export const AttemptListQuerySchema = z.object({
  status: z.enum(['in_progress', 'submitted', 'auto_submitted', 'graded', 'void']).optional(),
  flagged: z.enum(['0', '1']).optional().transform((v) => v === '1'),
  /** Q2 (the Excel export and the list): only attempts waiting for a grader */
  needsGrading: z.enum(['0', '1']).optional().transform((v) => v === '1'),
});

export const AttemptGradeSchema = z.strictObject({
  items: z.array(z.strictObject({ itemNo: z.number().int().min(1).max(QUIZ_LIMITS.itemsMax * QUIZ_LIMITS.poolCountMax), manualScore: z.number().min(0).max(QUIZ_LIMITS.pointsMax).refine(twoDecimals).nullable(), feedback: z.string().trim().max(1000).nullable().optional() })).max(500),
});
/** POST LEARNING_PATHS.quizRegrade(id) (LrnRegradeRequest). */
export const RegradeSchema = z.strictObject({
  questionId: id,
  toVersionNo: z.number().int().min(1).max(100_000).optional(),
  attemptIds: z.array(id).max(5000).optional(),
  apply: z.boolean(),
});
/** GET LEARNING_PATHS.gradingQueue ?quizId */
export const GradingQueueQuerySchema = z.object({ quizId: z.coerce.number().int().positive().optional() });
/** POST LEARNING_PATHS.questionsBulk (LrnQuestionBulkRequest): every question is a full write (checked one by one). */
export const QuestionBulkSchema = z.strictObject({
  bankId: id,
  questions: z.array(z.unknown()).min(1).max(500),
  commit: z.boolean(),
});
/** GET LEARNING_PATHS.questionsExport ?bankId&lang */
export const QuestionExportQuerySchema = z.object({ bankId: z.coerce.number().int().positive(), lang: z.enum(['ar', 'en']).default('ar') });

export const AttemptVoidSchema = z.strictObject({ reason: z.string().trim().min(3).max(300) });

/* ---- the learner */

const events = z.strictObject({
  hidden: z.number().int().min(0).max(100_000).optional(),
  hiddenMs: z.number().int().min(0).max(86_400_000).optional(),
  blur: z.number().int().min(0).max(100_000).optional(),
  fullscreenExit: z.number().int().min(0).max(100_000).optional(),
  copy: z.number().int().min(0).max(100_000).optional(),
  paste: z.number().int().min(0).max(100_000).optional(),
  contextMenu: z.number().int().min(0).max(100_000).optional(),
  otherTab: z.number().int().min(0).max(100_000).optional(),
});
/**
 * A response: an object here; its shape is checked BY THE ITEM'S TYPE in attempts.service.ts (questionResponseSchemaFor,
 * L-T — the API knows each item's type) and its size there (≤ 4 KB; an essay's document ≤ 12 KB).
 */
const response = z.record(z.string(), z.unknown()).nullable();
export const AttemptAnswersSchema = z.strictObject({
  answers: z.array(z.strictObject({ item: z.number().int().min(1).max(20_000), response })).max(QUIZ_LIMITS.itemsMax),
  events: events.optional(),
});
export const AttemptNextSchema = z.strictObject({
  item: z.number().int().min(1).max(20_000),
  response,
});

export type BankWriteBody = z.infer<typeof BankWriteSchema>;
export type QuestionWriteBody = z.infer<typeof QuestionWriteSchema>;
export type QuestionListQuery = z.infer<typeof QuestionListQuerySchema>;
export type QuizWriteBody = z.infer<typeof QuizWriteSchema>;
export type QuizListQuery = z.infer<typeof QuizListQuerySchema>;
export type QuizExamsBody = z.infer<typeof QuizExamsSchema>;
export type PrintQuery = z.infer<typeof PrintQuerySchema>;
export type AttemptListQuery = z.infer<typeof AttemptListQuerySchema>;
export type AttemptGradeBody = z.infer<typeof AttemptGradeSchema>;
export type AttemptVoidBody = z.infer<typeof AttemptVoidSchema>;
export type AttemptAnswersBody = z.infer<typeof AttemptAnswersSchema>;
export type AttemptNextBody = z.infer<typeof AttemptNextSchema>;
export type RegradeBody = z.infer<typeof RegradeSchema>;
export type GradingQueueQuery = z.infer<typeof GradingQueueQuerySchema>;
export type QuestionBulkBody = z.infer<typeof QuestionBulkSchema>;
export type QuestionExportQuery = z.infer<typeof QuestionExportQuerySchema>;
