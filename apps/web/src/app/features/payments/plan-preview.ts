import type { AssignPlanRequest, InstallmentPreview } from '@ecms/shared';
import { toIsoDate } from './dates';

export type DiscountType = NonNullable<AssignPlanRequest['discountType']>;

/** raw value of the assign-plan form (the plan itself is picked outside the FormGroup) */
export interface PlanFormValue {
  enrollmentId: number | null;
  startDate: Date | null;
  discountType: DiscountType;
  discountValue: number | null;
  discountReason: string | null;
}

/** The request the dialog would send for this plan + form value (null until a plan is picked). */
export function buildPlanRequest(planId: number | null | undefined, v: PlanFormValue, today: Date): AssignPlanRequest | null {
  if (!planId) return null;
  const hasDiscount = v.discountType !== 'none' && Number(v.discountValue ?? 0) > 0;
  return {
    planId,
    enrollmentId: v.enrollmentId ?? null,
    startDate: toIsoDate(v.startDate) ?? toIsoDate(today)!,
    discountType: hasDiscount ? v.discountType : 'none',
    discountValue: hasDiscount ? Number(v.discountValue) : 0,
    discountReason: hasDiscount ? (v.discountReason ?? null) : null,
  };
}

/** Stable identity of a request: two requests with the same key generate the same installments. */
export function planRequestKey(req: AssignPlanRequest): string {
  return JSON.stringify([
    req.planId,
    req.enrollmentId ?? null,
    req.startDate,
    req.endDate ?? null,
    req.discountType ?? 'none',
    req.discountValue ?? 0,
    req.discountReason ?? null,
  ]);
}

/** A server preview together with the request it was generated for. */
export interface PlanPreview {
  key: string;
  rows: InstallmentPreview[];
}

export function planPreview(req: AssignPlanRequest, rows: InstallmentPreview[]): PlanPreview {
  return { key: planRequestKey(req), rows };
}

/**
 * The preview rows when they were generated for exactly `req`; null once the plan, start date, discount or group
 * changed since (the shown schedule would not be what Confirm assigns), or while there is no request.
 */
export function previewFor(preview: PlanPreview | null, req: AssignPlanRequest | null): InstallmentPreview[] | null {
  if (!preview || !req) return null;
  return preview.key === planRequestKey(req) ? preview.rows : null;
}
