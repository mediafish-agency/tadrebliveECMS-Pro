/**
 * Bodies and queries of /api/lms/* (types in @ecms/shared lms.ts). The secret is write-only: its schema validates the
 * length only, and validation issues carry a path and a code, never the value.
 */
import { z } from 'zod';
import { LMS_ACCOUNT_NUMBER_RE, LMS_ENVIRONMENTS, LMS_LIMITS, LMS_SYNC_STATUS_KEYS, isFirstOfMonth, toLatinDigits } from '@ecms/shared';

const id = z.number().int().positive();
const month = z.string().refine(isFirstOfMonth, 'v.month');
const environment = z.enum(LMS_ENVIRONMENTS);
const publicKey = z.string().trim().min(1, 'v.required').max(LMS_LIMITS.publicKeyMax, 'v.too_long');
const secret = z.string().trim().min(LMS_LIMITS.secretMin, 'v.too_short').max(LMS_LIMITS.secretMax, 'v.too_long');

/** PUT API.lms.settings (LmsSettingsUpdate) */
export const LmsSettingsUpdateSchema = z.object({
  publicKey: publicKey.optional(),
  secret: secret.optional(),
  environment: environment.optional(),
  instanceId: id.nullable().optional(),
  enabled: z.boolean().optional(),
  syncFromMonth: month.nullable().optional(),
  confirmProduction: z.boolean().optional(),
  confirmPendingRevocations: z.boolean().optional(),
}).strict();
export type LmsSettingsUpdateBody = z.infer<typeof LmsSettingsUpdateSchema>;

/** POST API.lms.settingsTest (LmsTestRequest) */
export const LmsTestRequestSchema = z.object({
  publicKey: publicKey.optional(),
  secret: secret.optional(),
  environment: environment.optional(),
}).strict();
export type LmsTestRequestBody = z.infer<typeof LmsTestRequestSchema>;

/** GET API.lms.catalog?refresh=1 */
export const LmsCatalogQuerySchema = z.object({
  refresh: z.enum(['1', 'true', '0', 'false']).optional().transform((v) => v === '1' || v === 'true'),
});

const mappingKey = { gradeId: id, subjectId: id.nullable(), periodMonth: month };

/** PUT API.lms.mappings (LmsMappingsUpdate) */
export const LmsMappingsUpdateSchema = z.object({
  set: z.array(z.object({ ...mappingKey, courseId: id.nullable(), groupId: id.nullable().optional() }).strict()).default([]),
  clear: z.array(z.object(mappingKey).strict()).default([]),
}).strict().refine((v) => v.set.length + v.clear.length <= LMS_LIMITS.mappingsPerRequest, { message: 'v.too_many', path: ['set'] })
  .refine((v) => v.set.every((s) => s.courseId !== null || s.groupId == null), { message: 'v.group_without_course', path: ['set'] });
export type LmsMappingsUpdateBody = z.infer<typeof LmsMappingsUpdateSchema>;

/** POST API.lms.subscriptionRetry(id) */
export const LmsRetrySchema = z.object({ confirmInDoubt: z.boolean().optional() }).strict().default({});

/** POST API.lms.subscriptionHold */
export const LmsHoldSchema = z.object({ reason: z.string().max(LMS_LIMITS.holdReasonMax).nullish() }).strict().default({});

/** POST API.lms.subscriptionsRetry */
export const LmsBulkRetrySchema = z.object({
  ids: z.array(id).max(LMS_LIMITS.bulkRetryMax).optional(),
  status: z.enum([...LMS_SYNC_STATUS_KEYS, 'attention']).optional(),
}).strict().refine((v) => !!v.ids !== !!v.status, { message: 'v.ids_or_status', path: ['ids'] });
export type LmsBulkRetryBody = z.infer<typeof LmsBulkRetrySchema>;

/** PUT API.lms.studentAccount(id): spaces removed, then LMS_ACCOUNT_NUMBER_RE; null clears */
export const LmsAccountUpdateSchema = z.object({
  accountNumber: z.string().max(40).transform((v) => toLatinDigits(v).replace(/[\s\u00a0-]+/g, '')).refine((v) => LMS_ACCOUNT_NUMBER_RE.test(v), 'v.account_number').nullable(),
  force: z.boolean().optional(),
}).strict();

/** POST API.lms.studentLookup(id) */
export const LmsLookupSchema = z.object({
  identifier: z.string().trim().min(3, 'v.too_short').max(LMS_LIMITS.lookupIdentifierMax, 'v.too_long').optional(),
}).strict().default({});
