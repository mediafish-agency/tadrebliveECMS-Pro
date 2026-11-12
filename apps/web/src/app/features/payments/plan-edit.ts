/**
 * Pure rules of «تعديل الخطة» (edit-plan.dialog.ts; unit-tested in plan-edit.spec.ts): a plan card's terms → the form's
 * first value, the form → the request, the preview tied to the request it was generated for (like plan-preview.ts), and
 * the preview's rows (each re-priced month, before → after).
 */
import { round2, type PlanEditCharge, type PlanEditRequest, type PlanEditResult, type PlanEditTerms } from '@ecms/shared';
import type { DiscountType } from './plan-preview';

const DISCOUNT_TYPES: readonly DiscountType[] = ['none', 'percent', 'fixed'];

/** raw value of the edit-plan form */
export interface PlanEditFormValue {
  /** the monthly price */
  amount: number | null;
  discountType: DiscountType;
  discountValue: number | null;
  discountReason: string | null;
  discountNote: string | null;
}

const money = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? round2(n) : 0;
};
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** The terms of a plan card (a StudentAccount.plans row: raw values). */
export function planTermsOf(p: Record<string, unknown>): PlanEditTerms {
  const raw = p['discountType'];
  const discountType = DISCOUNT_TYPES.includes(raw as DiscountType) ? (raw as DiscountType) : 'none';
  return {
    amount: money(p['amount']),
    discountType,
    discountValue: discountType === 'none' ? 0 : money(p['discountValue']),
    discountReason: discountType === 'none' ? null : text(p['discountReason']),
    discountNote: text(p['discountNote']),
  };
}

/** The form's first value: the plan's current terms. */
export function planEditFormOf(t: PlanEditTerms): PlanEditFormValue {
  const none = t.discountType === 'none';
  return {
    amount: t.amount,
    discountType: t.discountType,
    discountValue: none ? null : t.discountValue,
    discountReason: none ? null : t.discountReason,
    discountNote: none ? null : t.discountNote,
  };
}

export type PlanEditError = 'amount' | 'percent' | 'fixed' | null;

/** What keeps the form from a request: no price (or a negative one), a percent over 100, a fixed discount above the price. */
export function planEditError(v: PlanEditFormValue): PlanEditError {
  const amount = v.amount === null ? NaN : Number(v.amount);
  if (!Number.isFinite(amount) || amount < 0) return 'amount';
  const value = Number(v.discountValue ?? 0);
  if (v.discountType === 'percent' && value > 100) return 'percent';
  if (v.discountType === 'fixed' && round2(value) > round2(amount)) return 'fixed';
  return null;
}

/**
 * The request the dialog would send (null while planEditError finds a problem). A discount needs a value above zero:
 * without one the plan has none (value 0, no reason, no note), as in the assign dialog.
 */
export function buildPlanEditRequest(v: PlanEditFormValue): PlanEditRequest | null {
  if (planEditError(v) !== null) return null;
  const value = Number(v.discountValue ?? 0);
  const hasDiscount = v.discountType !== 'none' && Number.isFinite(value) && value > 0;
  return {
    amount: round2(Number(v.amount)),
    discountType: hasDiscount ? v.discountType : 'none',
    discountValue: hasDiscount ? round2(value) : 0,
    discountReason: hasDiscount ? (v.discountReason ?? null) : null,
    discountNote: hasDiscount ? (v.discountNote?.trim() || null) : null,
  };
}

/** Stable identity of a request: two requests with the same key re-price the same way. */
export function planEditKey(req: PlanEditRequest): string {
  return JSON.stringify([req.amount, req.discountType, req.discountValue, req.discountReason ?? null, req.discountNote ?? null]);
}

/** A server preview together with the request it was generated for. */
export interface PlanEditPreview {
  key: string;
  result: PlanEditResult;
}

export function planEditPreview(req: PlanEditRequest, result: PlanEditResult): PlanEditPreview {
  return { key: planEditKey(req), result };
}

/** The preview when it was generated for exactly `req`; null once the form changed since (or while there is no request). */
export function planEditPreviewFor(preview: PlanEditPreview | null, req: PlanEditRequest | null): PlanEditResult | null {
  if (!preview || !req) return null;
  return preview.key === planEditKey(req) ? preview.result : null;
}

const sameTerms = (a: PlanEditTerms, b: PlanEditTerms): boolean =>
  a.amount === b.amount && a.discountType === b.discountType && a.discountValue === b.discountValue
  && (a.discountReason ?? null) === (b.discountReason ?? null) && (a.discountNote ?? null) === (b.discountNote ?? null);

/**
 * Nothing to confirm: the terms stay as they are and no charge changes. Unchanged terms that still re-price a month (a
 * month kept at an older price by a mid-month «تعيين خطة») are a real edit.
 */
export function editChangesNothing(r: PlanEditResult): boolean {
  return r.charges.length === 0 && sameTerms(r.before, r.after);
}

/** a charge's pay status after the edit (the account's PAY_STATUS values; a re-priced month is this month or later) */
export type PayStatusAfter = 'paid' | 'partial' | 'due' | 'cancelled';

export function payStatusAfter(a: PlanEditCharge['after']): PayStatusAfter {
  if (a.state === 'cancelled' || a.state === 'waived') return 'cancelled';
  if (a.residual <= 0) return 'paid';
  return a.paidAmount > 0 ? 'partial' : 'due';
}

/** One row of the preview table. */
export interface PlanEditRow {
  installmentId: number;
  periodMonth: string;
  groupName: string | null;
  amount: { before: number; after: number };
  discount: { before: number; after: number };
  paid: { before: number; after: number };
  residual: number;
  status: PayStatusAfter;
}

export function planEditRows(r: PlanEditResult): PlanEditRow[] {
  return r.charges.map((c) => ({
    installmentId: c.installmentId,
    periodMonth: c.periodMonth,
    groupName: c.groupName,
    amount: { before: c.before.amount, after: c.after.amount },
    discount: { before: c.before.discountAmount, after: c.after.discountAmount },
    paid: { before: c.before.paidAmount, after: c.after.paidAmount },
    residual: c.after.residual,
    status: payStatusAfter(c.after),
  }));
}

/** The credit line shows when money went back to credit or the credit moved (spent on open dues). */
export function creditMoved(r: Pick<PlanEditResult, 'released' | 'creditBefore' | 'creditAfter'>): boolean {
  return r.released > 0 || round2(r.creditBefore) !== round2(r.creditAfter);
}
