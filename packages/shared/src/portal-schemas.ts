/**
 * zod validators of the portal's request bodies (portal.ts holds the DTOs). The API validates with them (ZodPipe);
 * the SPA may reuse them in lazy chunks only. Phones arrive in any Egyptian format and leave as E.164
 * (normalizeEgMobile); a landline or a foreign number is refused (`invalid_phone`).
 */
import { z } from 'zod';
import { normalizeEgMobile } from './eg/phone.js';
import { PORTAL_LIMITS, PORTAL_LINK_TOKEN_RE, PORTAL_SECTIONS, PORTAL_STUDENT_STATUSES } from './portal.js';

/** An Egyptian mobile in any format → E.164. */
export const portalPhoneSchema = z.string().max(32).transform((v, c) => {
  const e164 = normalizeEgMobile(v);
  if (!e164) {
    c.addIssue({ code: 'custom', message: 'invalid_phone' });
    return z.NEVER;
  }
  return e164;
});

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const studentId = z.number().int().positive();
const shortText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

export const PortalOtpRequestSchema = z.object({
  phone: portalPhoneSchema,
  lang: z.enum(['ar', 'en']).optional(),
  resendOf: uuid.nullable().optional(),
});

export const PortalOtpVerifySchema = z.object({
  challengeId: uuid,
  phone: portalPhoneSchema,
  code: z.string().regex(/^\d{6}$/),
});

export const PortalLinkSchema = z.object({ token: z.string().regex(PORTAL_LINK_TOKEN_RE) });

export const PortalNoticeAcceptSchema = z.object({ version: z.number().int().positive() });

export const PortalSettingsWriteSchema = z.object({
  enabled: z.boolean().optional(),
  allowGuardians: z.boolean().optional(),
  allowStudents: z.boolean().optional(),
  allowedStatuses: z.array(z.enum(PORTAL_STUDENT_STATUSES)).min(1).max(PORTAL_STUDENT_STATUSES.length)
    .refine((a) => new Set(a).size === a.length, { message: 'duplicate' }).optional(),
  // every section; `books` («كتبي», inventory.ts) may be missing — a body written before it existed: missing = on
  sections: z.object(Object.fromEntries(PORTAL_SECTIONS.map((s) => [s, s === 'books' ? z.boolean().optional() : z.boolean()])) as Record<(typeof PORTAL_SECTIONS)[number], z.ZodBoolean>).optional(),
  showMoney: z.boolean().optional(),
  smsFallback: z.boolean().optional(),
  dailyOtpCap: z.number().int().min(0).max(PORTAL_LIMITS.dailyOtpCapMax).optional(),
}).strict();

export const PortalAcceptNoticeSchema = z.object({ version: z.number().int().positive() });

export const PortalContactCreateSchema = z.object({
  studentId,
  phone: portalPhoneSchema,
  relation: shortText(PORTAL_LIMITS.relationMax),
});

export const PortalBlockCreateSchema = z.object({
  studentId,
  phone: portalPhoneSchema,
  reason: shortText(PORTAL_LIMITS.reasonMax),
});

/** `send` (Phase 5): also send it through the center's WhatsApp Business while the `portal_link` kind is `api` (M2). */
export const PortalLoginLinkCreateSchema = z.object({ studentId, phone: portalPhoneSchema, send: z.boolean().optional() });

/** POST PORTAL_ERASE_PATH (PortalEraseRequest): strict — a mistyped option of an erasure must not pass unnoticed. */
export const PortalEraseSchema = z.object({
  phone: portalPhoneSchema,
  reason: z.string().trim().min(PORTAL_LIMITS.eraseReasonMin).max(PORTAL_LIMITS.reasonMax),
  block: z.boolean().optional(),
  contacts: z.boolean().optional(),
}).strict();
