import { z } from 'zod';
import { ACC_CATEGORIES, ACC_LIMITS, ACC_REPORT_KINDS, TREASURY_KINDS } from '@ecms/shared';
import { ymdSchema } from '../modules/billing/billing.schemas.js';

const id = z.number().int().positive();
const amount = z.number().positive('v.amount').max(ACC_LIMITS.amountMax);
const note = z.string().trim().max(ACC_LIMITS.noteMax).nullish();
const reason = z.string().trim().min(ACC_LIMITS.reasonMin, 'v.reason').max(ACC_LIMITS.reasonMax);

export const KeySchema = z.string().trim().min(8).max(100);

export const SettingsSchema = z.object({
  requireShift: z.boolean().optional(),
  expenseLimit: z.number().min(0).max(ACC_LIMITS.amountMax).optional(),
  methodAccounts: z.record(z.string().max(40), id).optional(),
});

export const AccountSchema = z.object({
  code: z.string().trim().regex(/^[0-9]{1,12}$/, 'v.code'),
  nameAr: z.string().trim().min(1).max(ACC_LIMITS.nameMax),
  nameEn: z.string().trim().max(ACC_LIMITS.nameMax).nullish(),
  parentId: id,
  isGroup: z.boolean().optional(),
  treasuryKind: z.enum(TREASURY_KINDS).nullish(),
  category: z.enum(ACC_CATEGORIES).nullish(),
  posVisible: z.boolean().optional(),
});
export const AccountPatchSchema = AccountSchema.partial();
export const ArchiveSchema = z.object({ active: z.boolean() });

export const ShiftOpenSchema = z.object({
  drawerId: id.nullish(), openingFloat: z.number().min(0).max(ACC_LIMITS.amountMax), floatReason: z.string().trim().max(ACC_LIMITS.reasonMax).nullish(), note,
});
export const ShiftCloseSchema = z.object({
  counted: z.number().min(0).max(ACC_LIMITS.amountMax),
  varianceReason: z.string().trim().max(ACC_LIMITS.reasonMax).nullish(),
  handover: z.number().min(0).max(ACC_LIMITS.amountMax).nullish(),
});

export const ExpenseSchema = z.object({
  categoryId: id, amount, date: ymdSchema.nullish(), treasuryId: id.nullish(),
  payee: z.string().trim().max(ACC_LIMITS.payeeMax).nullish(), note, attachmentId: id.nullish(),
});
export const IncomeSchema = z.object({
  categoryId: id, amount, date: ymdSchema.nullish(), treasuryId: id.nullish(), payer: z.string().trim().max(ACC_LIMITS.payeeMax).nullish(), note,
});
export const TransferSchema = z.object({
  kind: z.enum(['in', 'out', 'transfer']), amount, fromId: id.nullish(), toId: id.nullish(), date: ymdSchema.nullish(), note,
});
export const VoidSchema = z.object({ reason, cashReturned: z.boolean().optional() });
export const ReasonSchema = z.object({ reason });

export const JournalSchema = z.object({
  date: ymdSchema,
  memo: z.string().trim().min(3, 'v.reason').max(ACC_LIMITS.noteMax),
  lines: z.array(z.object({
    accountId: id,
    debit: z.number().min(0).max(ACC_LIMITS.amountMax).optional(),
    credit: z.number().min(0).max(ACC_LIMITS.amountMax).optional(),
    memo: z.string().trim().max(ACC_LIMITS.noteMax).nullish(),
    partyType: z.enum(['student', 'vendor', 'teacher', 'user']).nullish(),
    partyId: id.nullish(),
  })).min(2).max(ACC_LIMITS.journalLinesMax),
});

export const ReportKindSchema = z.enum(ACC_REPORT_KINDS);
export const ReportQuerySchema = z.object({
  from: ymdSchema.optional(),
  to: ymdSchema.optional(),
  date: ymdSchema.optional(),
  accountId: z.coerce.number().int().positive().optional(),
  by: z.enum(['group', 'teacher', 'subject']).optional(),
  format: z.enum(['json', 'xlsx']).optional(),
  // ACC-2
  compare: ymdSchema.optional(),
  vendorId: z.coerce.number().int().positive().optional(),
  groupId: z.coerce.number().int().positive().optional(),
  teacherId: z.coerce.number().int().positive().optional(),
  gradeId: z.coerce.number().int().positive().optional(),
});

export const GoLiveSchema = z.object({
  balances: z.array(z.object({ accountId: id, amount: z.number().min(-ACC_LIMITS.amountMax).max(ACC_LIMITS.amountMax) })).max(200),
  cashStopped: z.boolean(),
  acknowledgeMismatch: z.boolean().optional(),
  note: z.string().trim().max(ACC_LIMITS.noteMax).nullish(),
});

/* ------------------------------------------------------------------ ACC-2 */

const ref = z.string().trim().max(ACC_LIMITS.referenceMax).nullish();

export const VendorBillSchema = z.object({
  vendorId: id,
  kind: z.enum(['receipt', 'expense']),
  receiptIds: z.array(id).max(ACC_LIMITS.billReceiptsMax).nullish(),
  amount: amount.nullish(),
  lines: z.array(z.object({ accountId: id, amount, memo: z.string().trim().max(ACC_LIMITS.noteMax).nullish() })).max(ACC_LIMITS.billLinesMax).nullish(),
  date: ymdSchema.nullish(),
  dueDate: ymdSchema.nullish(),
  reference: ref,
  note,
  attachmentId: id.nullish(),
  applyAdvances: z.boolean().optional(),
});

export const VendorPaymentSchema = z.object({
  vendorId: id,
  amount,
  treasuryId: id.nullish(),
  date: ymdSchema.nullish(),
  reference: ref,
  note,
  allocations: z.array(z.object({ billId: id, amount: z.number().min(0).max(ACC_LIMITS.amountMax) })).max(ACC_LIMITS.allocationsMax).nullish(),
});

export const PeriodLockSchema = z.object({ lockDate: ymdSchema.nullable(), reason: z.string().trim().max(ACC_LIMITS.reasonMax).nullish() });
export const PeriodLockQuerySchema = z.object({ date: ymdSchema.optional() });

export const OpeningSchema = z.object({
  date: ymdSchema,
  memo: z.string().trim().max(ACC_LIMITS.noteMax).nullish(),
  vendors: z.array(z.object({ vendorId: id, amount, dueDate: ymdSchema.nullish(), reference: ref })).max(ACC_LIMITS.openingVendorsMax).nullish(),
  lines: z.array(z.object({
    accountId: id,
    debit: z.number().min(0).max(ACC_LIMITS.amountMax).optional(),
    credit: z.number().min(0).max(ACC_LIMITS.amountMax).optional(),
    memo: z.string().trim().max(ACC_LIMITS.noteMax).nullish(),
  })).max(ACC_LIMITS.openingLinesMax).nullish(),
});
