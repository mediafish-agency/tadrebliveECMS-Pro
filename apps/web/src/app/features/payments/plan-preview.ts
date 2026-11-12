import type { AssignPlanRequest, InstallmentPreview } from '@ecms/shared';
import { toIsoDate } from './dates';

/** 'YYYY-MM-DD' of a date field value (ISO string or Date), null when empty or invalid. */
function isoDateOf(v: string | Date | null | undefined): string | null {
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
  return toIsoDate(v);
}

export type DiscountType = NonNullable<AssignPlanRequest['discountType']>;

/** raw value of the assign-plan form (the plan itself is picked outside the FormGroup) */
export interface PlanFormValue {
  enrollmentId: number | null;
  /** 'YYYY-MM-DD' from the date field (a Date is accepted too) */
  startDate: string | Date | null;
  discountType: DiscountType;
  discountValue: number | null;
  discountReason: string | null;
}

/** The request the dialog would send for this plan + form value (null until a plan is picked). */
export function buildPlanRequest(planId: number | null | undefined, v: PlanFormValue, today: string | Date): AssignPlanRequest | null {
  if (!planId) return null;
  const hasDiscount = v.discountType !== 'none' && Number(v.discountValue ?? 0) > 0;
  return {
    planId,
    enrollmentId: v.enrollmentId ?? null,
    startDate: isoDateOf(v.startDate) ?? isoDateOf(today)!,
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

/* ------------------------------------------------------------------ the dialog's group choice and its warnings */

/** An enrollment the plan may be tied to (the dialog's list: active or on the waitlist). */
export interface EnrollmentChoice {
  id: number;
  display: string;
  state: string;
}

/** The enrollment to preselect: the student's only active enrollment (waitlisted ones aside), else null. */
export function soleActiveEnrollment(list: readonly Pick<EnrollmentChoice, 'id' | 'state'>[]): number | null {
  const active = list.filter((e) => e.state === 'active');
  return active.length === 1 ? active[0]!.id : null;
}

/** «بدون — خطة عامة» while the student has a group to choose: the plan bills on top of the group's plan. */
export function generalPlanWarning(enrollmentId: number | null | undefined, enrollments: readonly unknown[]): boolean {
  return enrollmentId == null && enrollments.length > 0;
}

/**
 * The due date of each enrollment's live monthly charge for the current month (enrollment id → 'YYYY-MM-DD'), from the
 * student's account (its plans carry their enrollment, its charges their plan). What «تعيين خطة» keeps.
 */
export function currentMonthDues(
  plans: readonly Record<string, unknown>[],
  installments: readonly { studentPlanId: number | null; kind: string; periodMonth?: string | null; dueDate: string; state: string }[],
  today: string,
): Record<number, string> {
  const month = today.slice(0, 7);
  const enrollmentOf = new Map<number, number>();
  for (const p of plans) {
    const id = Number(p['id']);
    const e = p['enrollmentId'];
    if (Number.isFinite(id) && typeof e === 'number') enrollmentOf.set(id, e);
  }
  const dues: Record<number, string> = {};
  for (const i of installments) {
    if (i.kind !== 'monthly' || (i.state !== 'open' && i.state !== 'paid') || i.studentPlanId == null) continue;
    if (!i.periodMonth || i.periodMonth.slice(0, 7) !== month) continue;
    const e = enrollmentOf.get(i.studentPlanId);
    if (e !== undefined && (!dues[e] || i.dueDate < dues[e]!)) dues[e] = i.dueDate.slice(0, 10);
  }
  return dues;
}

/**
 * A monthly plan for a group whose current month stays at its billed price: a plan change cancels only the charges due
 * on or after its start date, and the new plan never bills a month twice — so a current-month charge due before the
 * start date keeps the old price (hint: change it with «تعديل الخطة»). Without the account's dues (`dues` undefined),
 * any start after the 1st of the current month.
 */
export function keepsCurrentMonth(
  req: Pick<AssignPlanRequest, 'enrollmentId' | 'startDate'> | null,
  monthly: boolean,
  today: string,
  dues?: Readonly<Record<number, string>> | null,
): boolean {
  if (!req || !monthly || !req.enrollmentId) return false;
  if (dues) {
    const due = dues[req.enrollmentId];
    return !!due && due < req.startDate;
  }
  return req.startDate > `${today.slice(0, 7)}-01`;
}
