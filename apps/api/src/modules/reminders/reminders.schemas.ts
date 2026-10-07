import { z } from 'zod';
import { EXAM_KINDS, REMINDER_KINDS, REMINDER_MESSAGE_MAX, normalizeEgMobile, type ReminderKind } from '@ecms/shared';
import { ymdSchema } from '../billing/billing.schemas.js';

const id = z.number().int().positive();

/** GET /api/reminders/absences?date=YYYY-MM-DD (default: today in Cairo). */
export const AbsencesQuerySchema = z.object({ date: ymdSchema.optional() });

/** GET /api/reminders/dues?scope=due|overdue (default due: everything due today or earlier). */
export const DuesQuerySchema = z.object({ scope: z.enum(['overdue', 'due']).default('due') });

/** GET /api/reminders/history?studentId=&limit= */
export const HistoryQuerySchema = z.object({
  studentId: z.coerce.number().int().positive(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Kinds about a session (ref.sessionId required) and about an exam (ref.examId required). */
const SESSION_KINDS: readonly ReminderKind[] = ['absence', 'result', 'result_student'];
const isExamKind = (k: ReminderKind): boolean => (EXAM_KINDS as readonly ReminderKind[]).includes(k);

/** POST /api/reminders/log */
export const LogReminderSchema = z.object({
  kind: z.enum(REMINDER_KINDS as [ReminderKind, ...ReminderKind[]]),
  studentId: id,
  phone: z.string().trim().max(32).transform((v, c) => {
    const n = normalizeEgMobile(v);
    if (!n) c.addIssue({ code: 'custom', message: 'invalid_mobile' });
    return n ?? '';
  }),
  // longer than REMINDER_MESSAGE_MAX → 422 message_too_long from the service (a clear error; nothing is cut); this cap
  // only bounds the body
  message: z.string().trim().min(1).max(REMINDER_MESSAGE_MAX * 4),
  ref: z.object({
    sessionId: id.optional(),
    date: ymdSchema.optional(),
    installmentIds: z.array(id).max(500).optional(),
    examId: id.optional(),
  }).strict().default({}),
}).strict()
  .refine((v) => !SESSION_KINDS.includes(v.kind) || v.ref.sessionId !== undefined, { message: 'session_required', path: ['ref', 'sessionId'] })
  .refine((v) => !isExamKind(v.kind) || v.ref.examId !== undefined, { message: 'exam_required', path: ['ref', 'examId'] });

export type AbsencesQuery = z.infer<typeof AbsencesQuerySchema>;
export type DuesQuery = z.infer<typeof DuesQuerySchema>;
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;
export type LogReminderInput = z.infer<typeof LogReminderSchema>;
