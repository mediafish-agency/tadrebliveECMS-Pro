import { z } from 'zod';
import { INV_LIMITS, INV_ORDER_CHANNELS, INV_REPORTS } from '@ecms/shared';
import { STAFF_METHODS, ymdSchema } from '../modules/billing/billing.schemas.js';

const id = z.number().int().positive();
const qty = z.number().int().min(1).max(INV_LIMITS.qtyMax);
const method = z.string().refine((m) => STAFF_METHODS.has(m), 'v.payment_method');
const reason = z.string().trim().min(INV_LIMITS.reasonMin, 'v.reason').max(INV_LIMITS.reasonMax);
const money = (max: number) => z.number().min(0).max(max);

const line = z.object({ itemId: id, qty, free: z.boolean().default(false) });
const lines = z.array(line).min(1, 'v.lines').max(INV_LIMITS.linesMax);

export const CheckoutSchema = z.object({
  studentId: id.nullish(),
  walkIn: z.object({
    name: z.string().trim().max(INV_LIMITS.walkInNameMax).nullish(),
    phone: z.string().trim().max(20).nullish(),
  }).nullish(),
  lines,
  method: method.nullish(),
  reference: z.string().max(100).nullish(),
  expectedTotal: money(INV_LIMITS.priceMax * INV_LIMITS.qtyMax),
});

export const PreOrderSchema = z.object({
  studentId: id,
  lines,
  channel: z.enum(INV_ORDER_CHANNELS).optional(),
  note: z.string().max(INV_LIMITS.noteMax).nullish(),
});

export const DeliverSchema = z.object({
  method: method.nullish(),
  reference: z.string().max(100).nullish(),
  expectedTotal: money(INV_LIMITS.priceMax * INV_LIMITS.qtyMax),
});

export const CancelOrderSchema = z.object({ reason });

export const ReturnSchema = z.object({
  lines: z.array(z.object({ lineId: id, qty })).min(1, 'v.lines').max(INV_LIMITS.linesMax),
  restock: z.boolean(),
  reason,
  method: method.nullish(),
});

export const GoodsReceiptSchema = z.object({
  supplierId: id.nullish(),
  reference: z.string().max(100).nullish(),
  receiptDate: ymdSchema.optional(),
  note: z.string().max(INV_LIMITS.noteMax).nullish(),
  lines: z.array(z.object({ itemId: id, qty: z.number().int().min(1).max(100_000), unitCost: money(INV_LIMITS.costMax).nullish() }))
    .min(1, 'v.lines').max(INV_LIMITS.receiptLinesMax),
  paidFromId: id.nullish(),
});

export const AdjustSchema = z.object({
  itemId: id,
  qty: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'v.qty_nonzero'),
  kind: z.enum(['adjust', 'write_off']),
  reason,
});

export const CountCreateSchema = z.object({
  note: z.string().max(INV_LIMITS.noteMax).nullish(),
  itemIds: z.array(id).max(INV_LIMITS.countLinesMax).optional(),
});

export const CountLinesSchema = z.object({
  lines: z.array(z.object({ lineId: id, counted: z.number().int().min(0).max(1_000_000).nullable() })).max(INV_LIMITS.countLinesMax),
});

export const CatalogQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  barcode: z.string().trim().min(1).max(INV_LIMITS.barcodeMax + 8).optional(),
});

/** ?ids=1,2,3&copies=n */
export const LabelsQuerySchema = z.object({
  ids: z.string().regex(/^\d{1,10}(,\d{1,10}){0,499}$/, 'v.ids').transform((s) => [...new Set(s.split(',').map(Number))].filter((n) => n > 0 && n < 2 ** 31)),
});

export const ReportKindSchema = z.enum(INV_REPORTS);
export const ReportQuerySchema = z.object({ from: ymdSchema.optional(), to: ymdSchema.optional() });

export const SlipQuerySchema = z.object({ cashSaleId: z.coerce.number().int().positive().optional() });

/** POST checkout / deliver / return: the Idempotency-Key header is required (they take or give money: never twice). */
export const KeySchema = z.string().trim().min(8).max(100);
