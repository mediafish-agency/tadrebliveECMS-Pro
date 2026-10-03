import { z } from 'zod';
import { PAYMENT_METHODS } from '@ecms/shared';

export const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'v.date');
const id = z.number().int().positive();
const METHODS = new Set(PAYMENT_METHODS.map((m) => m.value));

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
