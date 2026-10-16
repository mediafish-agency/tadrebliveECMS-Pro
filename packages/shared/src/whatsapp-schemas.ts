/**
 * zod validators of the WhatsApp Business and inbox request bodies (whatsapp.ts / chat.ts hold the DTOs). The API
 * validates with them (ZodPipe); the SPA may reuse them in lazy chunks only. Every body is strict (an unknown key is 422
 * `validation`). Meta ids are digit strings; the token / App Secret are write-only and never echoed.
 */
import { z } from 'zod';
import type { ReminderKind } from './api.js';
import { CHAT_FILTERS, CHAT_LIMITS } from './chat.js';
import { normalizeEgMobile } from './eg/phone.js';
import { WA_LIMITS, WA_TEMPLATE_KINDS, type WaTemplateKind } from './whatsapp.js';

const REMINDER_KIND_LIST = ['absence', 'due', 'result', 'result_student', 'exam', 'exam_student'] as const satisfies readonly ReminderKind[];
const SESSION_KINDS: readonly ReminderKind[] = ['absence', 'result', 'result_student'];
const EXAM_KIND_LIST: readonly ReminderKind[] = ['exam', 'exam_student'];

const id = z.number().int().positive();
/** A Meta object id (phone number id, WABA id, app id): digits only. */
const metaId = z.string().trim().regex(/^\d{5,25}$/, 'meta_id');
/** A per-click idempotency key chosen by the client. */
export const clientKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, 'client_key');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const delay = z.number().int().min(0).max(WA_LIMITS.autoDelayMaxMin);

/** An Egyptian mobile in any format → E.164 (`invalid_phone` otherwise). */
export const waPhoneSchema = z.string().max(32).transform((v, c) => {
  const e164 = normalizeEgMobile(v);
  if (!e164) {
    c.addIssue({ code: 'custom', message: 'invalid_phone' });
    return z.NEVER;
  }
  return e164;
});

const credentials = {
  phoneNumberId: metaId.optional(),
  wabaId: metaId.optional(),
  appId: metaId.optional(),
  /** a System User token (EAA…); bounds only — debug_token decides */
  token: z.string().trim().regex(/^[A-Za-z0-9_\-.|]{20,1024}$/, 'token').optional(),
  /** a Meta App Secret: 32 hex characters */
  appSecret: z.string().trim().regex(/^[0-9a-fA-F]{32}$/, 'app_secret').optional(),
};

/** PUT WA_PATHS.settings (WaSettingsWrite). */
export const WaSettingsWriteSchema = z.object({
  ...credentials,
  enabled: z.boolean().optional(),
  otpEnabled: z.boolean().optional(),
  autoAbsence: z.boolean().optional(),
  autoAbsenceDelayMin: delay.optional(),
  autoResults: z.boolean().optional(),
  autoResultsDelayMin: delay.optional(),
  autoExams: z.boolean().optional(),
  autoToStudents: z.boolean().optional(),
  chatEnabled: z.boolean().optional(),
  readReceipts: z.boolean().optional(),
  dailyCap: z.number().int().min(0).max(WA_LIMITS.dailyCapMax).optional(),
}).strict();

/** POST WA_PATHS.test (WaTestRequest). */
export const WaTestSchema = z.object(credentials).strict();

/**
 * POST WA_PATHS.webhook (WaWebhookSetupRequest): `replace: true` only after the refusal `wa_app_webhook_in_use` was
 * shown and confirmed («استبدال العنوان»): the app's webhook goes to ECMS instead of the other system. An empty body
 * (or none) never replaces.
 */
export const WaWebhookSetupSchema = z.preprocess((v) => v ?? {}, z.object({ replace: z.boolean().optional() }).strict());

/** POST WA_PATHS.register (WaRegisterRequest): the 6-digit two-step PIN. */
export const WaRegisterSchema = z.object({ pin: z.string().regex(/^\d{6}$/, 'pin') }).strict();

/** POST WA_PATHS.acceptNotice (WaAcceptNoticeRequest). */
export const WaAcceptNoticeSchema = z.object({ version: z.number().int().positive() }).strict();

/** POST API.reminders.send (ReminderSendRequest): the ref rules of API.reminders.log. */
export const ReminderSendSchema = z.object({
  kind: z.enum(REMINDER_KIND_LIST),
  studentId: id,
  ref: z.object({
    sessionId: id.optional(),
    date: ymd.optional(),
    installmentIds: z.array(id).max(500).optional(),
    examId: id.optional(),
  }).strict().default({}),
  clientKey: clientKeySchema,
  force: z.boolean().optional(),
}).strict()
  .refine((v) => !SESSION_KINDS.includes(v.kind) || v.ref.sessionId !== undefined, { message: 'session_required', path: ['ref', 'sessionId'] })
  .refine((v) => !EXAM_KIND_LIST.includes(v.kind) || v.ref.examId !== undefined, { message: 'exam_required', path: ['ref', 'examId'] });

/** GET API.reminders.delivery?logIds=1,2,3 (≤ 100 ids). */
export const ReminderDeliveryQuerySchema = z.object({
  logIds: z.string().regex(/^\d{1,10}(,\d{1,10}){0,99}$/, 'log_ids').transform((v) => [...new Set(v.split(',').map(Number))]),
}).strict();

/* ------------------------------------------------------------------ the inbox (chat.ts) */

/** GET CHAT_PATHS.conversations?filter=&q=&cursor= */
export const ChatListQuerySchema = z.object({
  filter: z.enum(CHAT_FILTERS).default('all'),
  q: z.string().trim().min(CHAT_LIMITS.searchMin).max(80).optional(),
  /** opaque (the previous page's `next`) */
  cursor: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).optional(),
}).strict();

/** GET CHAT_PATHS.messages(id)?before=<messageId> */
export const ChatMessagesQuerySchema = z.object({ before: z.coerce.number().int().positive().optional() }).strict();

/** POST CHAT_PATHS.messages(id) (ChatSendRequest): text XOR template. */
export const ChatSendSchema = z.object({
  text: z.string().trim().min(1).max(WA_LIMITS.textMax).optional(),
  template: z.enum(WA_TEMPLATE_KINDS as unknown as [WaTemplateKind, ...WaTemplateKind[]]).refine((k) => k !== 'otp', 'template').optional(),
  studentId: id.optional(),
  replyTo: id.optional(),
  clientKey: clientKeySchema,
}).strict().refine((v) => (v.text === undefined) !== (v.template === undefined), { message: 'text_or_template' });

/** POST CHAT_PATHS.start (ChatStartRequest). */
export const ChatStartSchema = z.object({ studentId: id, phone: waPhoneSchema.optional(), clientKey: clientKeySchema }).strict();

/** PATCH CHAT_PATHS.conversation(id) (ChatPatchRequest): at least one field. */
export const ChatPatchSchema = z.object({
  assignTo: id.nullable().optional(),
  status: z.enum(['open', 'closed']).optional(),
  optedOut: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'empty' });

/** The multipart fields of POST CHAT_PATHS.upload(id) besides `file`. */
export const ChatUploadFieldsSchema = z.object({
  caption: z.string().trim().max(WA_LIMITS.captionMax).optional(),
  clientKey: clientKeySchema,
}).strict();
