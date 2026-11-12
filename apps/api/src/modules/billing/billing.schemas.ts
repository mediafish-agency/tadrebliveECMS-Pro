import { z } from 'zod';
import { STAFF_PAYMENT_METHODS } from '@ecms/shared';

export const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'v.date');
const id = z.number().int().positive();
/** What staff may record or pay out (D4): the system's own methods (carrier_cod) are refused here. */
export const STAFF_METHODS: ReadonlySet<string> = new Set(STAFF_PAYMENT_METHODS.map((m) => m.value));
const METHODS = STAFF_METHODS;

const planFields = {
  enrollmentId: id.nullish(),
  planId: id,
  startDate: ymdSchema,
  endDate: ymdSchema.nullish(),
  discountType: z.enum(['none', 'percent', 'fixed']).optional(),
  discountValue: z.number().min(0).max(1_000_000).optional(),
  discountReason: z.string().max(40).nullish(),
  discountNote: z.string().max(500).nullish(),
};

const discountOk = (v: { discountType?: string; discountValue?: number }) => v.discountType !== 'percent' || (v.discountValue ?? 0) <= 100;
const endAfterStart = (v: { startDate: string; endDate?: string | null }) => !v.endDate || v.endDate >= v.startDate;

export const AssignPlanSchema = z.object(planFields)
  .refine(discountOk, { message: 'v.discount_percent', path: ['discountValue'] })
  .refine(endAfterStart, { message: 'v.end_before_start', path: ['endDate'] });

/** «تعديل الخطة» (plan-edit.ts): the monthly price and the discount; a fixed discount above the price is refused there. */
export const PlanEditSchema = z.object({
  amount: z.number().min(0).max(1_000_000),
  discountType: z.enum(['none', 'percent', 'fixed']),
  discountValue: z.number().min(0).max(1_000_000),
  discountReason: z.string().max(40).nullish(),
  discountNote: z.string().max(500).nullish(),
}).refine(discountOk, { message: 'v.discount_percent', path: ['discountValue'] });

export const PreviewPlanSchema = z.object({ ...planFields, studentId: id.optional() })
  .refine(discountOk, { message: 'v.discount_percent', path: ['discountValue'] })
  .refine(endAfterStart, { message: 'v.end_before_start', path: ['endDate'] });

export const CollectPaymentSchema = z.object({
  studentId: id,
  amount: z.number().positive('v.amount_positive').max(1_000_000),
  method: z.string().refine((m) => METHODS.has(m), 'v.payment_method'),
  reference: z.string().max(100).nullish(),
  paymentDate: ymdSchema.optional(),
  notes: z.string().max(500).nullish(),
  allocations: z.array(z.object({ installmentId: id, amount: z.number().positive() })).max(300).optional(),
  enrollmentId: id.nullish(),
});

export const VoidPaymentSchema = z.object({
  reason: z.string().trim().min(3, 'v.void_reason').max(300),
});

export const IdempotencyKeySchema = z.string().trim().min(8).max(100).nullable();

/* ------------------------------------------------------------------ refunds */
const chargeIds = z.array(id).max(300).optional();

export const RefundPreviewSchema = z.object({
  studentId: id,
  chargeIds,
  deactivate: z.boolean().optional(),
});

export const RefundSchema = z.object({
  studentId: id,
  chargeIds,
  deactivate: z.boolean().optional(),
  amount: z.number().positive('v.amount_positive').max(1_000_000),
  deduction: z.number().min(0).max(1_000_000).optional(),
  method: z.string().refine((m) => METHODS.has(m), 'v.payment_method'),
  reference: z.string().max(100).nullish(),
  refundDate: ymdSchema.optional(),
  reason: z.string().trim().min(3, 'v.refund_reason').max(300),
  notes: z.string().max(500).nullish(),
});

export const VoidRefundSchema = z.object({
  reason: z.string().trim().min(3, 'v.void_reason').max(300),
});

/** POST /api/refunds: the Idempotency-Key header is required (a refund pays money out: never twice). */
export const RequiredIdempotencyKeySchema = z.string().trim().min(8).max(100);
