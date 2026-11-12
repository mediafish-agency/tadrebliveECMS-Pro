/**
 * Pure rules of the refund dialog (no Angular; unit-tested in refund-form.spec.ts): how the amount follows the
 * refundable maximum, the split of the maximum into refund / deduction / what stays credit, the ticked charges sent to
 * the server, and the request body.
 */
import { cairoToday, isRefundCandidate, parseMoney, round2, type ApiError, type InstallmentRow, type RefundCandidate, type RefundPreview, type RefundRequest, type RefundRow } from '@ecms/shared';

/**
 * The amount after the maximum (or the deduction) changes: until the user edits it, it follows what is left of the
 * maximum after the deduction («الحد الأقصى» − «مبلغ مستقطع»); an edited amount is never left above the maximum (it is
 * lowered to it).
 */
export function followMax(amount: number | null, max: number, edited: boolean, deduction = 0): number {
  const room = Math.max(0, round2(max));
  if (!edited || amount === null) return round2(Math.max(0, room - Math.max(0, deduction)));
  return round2(Math.min(amount, room));
}

export type RefundSplitError = 'amount' | 'deduction' | null;

/** The deduction field: empty = 0; a number ≥ 0; anything else is invalid (never silently 0). */
export function readDeduction(text: string | null | undefined): { value: number; valid: boolean } {
  if (!text || !text.trim()) return { value: 0, valid: true };
  const v = parseMoney(text);
  return v === null || v < 0 ? { value: 0, valid: false } : { value: v, valid: true };
}

export interface RefundSplit {
  amount: number;
  deduction: number;
  /** what stays as the student's credit («يبقى رصيدًا للطالب») */
  kept: number;
  error: RefundSplitError;
}

/**
 * amount > 0 and amount ≤ max; deduction ≥ 0 and amount + deduction ≤ max (the server's rule: 422
 * refund_exceeds_credit otherwise). `kept` = max − amount − deduction (never negative).
 */
export function refundSplit(max: number, amount: number | null, deduction: number | null, deductionValid = true): RefundSplit {
  const a = round2(amount ?? 0);
  const d = round2(deduction ?? 0);
  const m = round2(max);
  let error: RefundSplitError = null;
  if (!(a > 0) || a > m) error = 'amount';
  else if (!deductionValid || d < 0 || round2(a + d) > m) error = 'deduction';
  return { amount: a, deduction: d, kept: Math.max(0, round2(m - a - d)), error };
}

/** A candidate's tick: the withdrawal ends it anyway (ticked and disabled), or the user's choice. */
export function isTicked(c: Pick<RefundCandidate, 'id' | 'autoCancelled'>, chosen: ReadonlySet<number>): boolean {
  return c.autoCancelled || chosen.has(c.id);
}

/**
 * The user ticked a monthly charge: a refunded month is never billed again for that enrollment (a plan change skips it),
 * so a price or discount change belongs in «تعديل الخطة», not in a refund. The withdrawal's own ticks do not count.
 */
export function ticksMonthly(candidates: readonly Pick<RefundCandidate, 'id' | 'kind' | 'autoCancelled'>[], chosen: ReadonlySet<number>): boolean {
  return candidates.some((c) => c.kind === 'monthly' && !c.autoCancelled && chosen.has(c.id));
}

/** The user's ticks that are still candidates (a stale tick, e.g. after another refund, is dropped), sorted. */
export function chosenIds(chosen: ReadonlySet<number>, preview: Pick<RefundPreview, 'candidates'> | null): number[] {
  const ids = new Set((preview?.candidates ?? []).map((c) => c.id));
  return [...chosen].filter((id) => !preview || ids.has(id)).sort((a, b) => a - b);
}

export interface RefundFormValue {
  studentId: number;
  chargeIds: number[];
  deactivate: boolean;
  amount: number;
  deduction: number;
  method: string;
  reference: string;
  refundDate: string | null;
  reason: string;
  notes: string;
}

/** POST /api/refunds body: the reference only for a non-cash method, empty text as null, no zero deduction. */
export function refundRequest(v: RefundFormValue): RefundRequest {
  const req: RefundRequest = {
    studentId: v.studentId,
    chargeIds: v.chargeIds,
    deactivate: v.deactivate,
    amount: round2(v.amount),
    method: v.method,
    reference: v.method !== 'cash' ? v.reference.trim() || null : null,
    reason: v.reason.trim(),
    notes: v.notes.trim() || null,
  };
  if (v.deduction > 0) req.deduction = round2(v.deduction);
  if (v.refundDate) req.refundDate = v.refundDate;
  return req;
}

/** Sum of breakdown lines. */
export const total = (lines: readonly { amount: number }[]): number => round2(lines.reduce((s, l) => s + l.amount, 0));

/**
 * Whether the account's «استرداد» button has something to offer: credit, or a paid charge of this month or later (a
 * refund candidate; a posted refund's deduction charge is not one). The dialog asks the server for the exact maximum.
 */
export function hasRefundable(
  account: { balance: { credit: number }; installments: InstallmentRow[]; refunds?: Pick<RefundRow, 'state' | 'deductionInstallmentId'>[] } | null,
  today: string = cairoToday(),
): boolean {
  if (!account) return false;
  if (account.balance.credit > 0) return true;
  const kept = new Set((account.refunds ?? []).filter((r) => r.state === 'posted').map((r) => r.deductionInstallmentId));
  return account.installments.some((i) => !kept.has(i.id) && isRefundCandidate(i, today));
}

/** The ids a 422 refund_charge_not_eligible names (ticks that are no longer candidates), else []. */
export function notEligibleIds(e: unknown): number[] {
  const body = (e as { error?: ApiError })?.error;
  const ids = body?.code === 'refund_charge_not_eligible' ? (body.details as { installmentIds?: unknown } | undefined)?.installmentIds : null;
  return Array.isArray(ids) ? ids.filter((x): x is number => typeof x === 'number') : [];
}
