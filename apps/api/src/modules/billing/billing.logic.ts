/**
 * Pure billing rules (no I/O): installment generation, discounts, FIFO allocation, credit
 * distribution and pay-status. Every money step goes through round2().
 * Unit-tested in apps/api/test/domain/billing.logic.spec.ts.
 */
import { addDays, round2, weekdayOf } from '@ecms/shared';
import type { InstallmentPreview, InstallmentRow } from '@ecms/shared';
import { addMonths, daysInMonth, minDate, monthStart, parseYmd, ymd } from './dates.js';

export type PlanType = 'monthly' | 'per_session' | 'full_course' | 'installments';
export type DiscountType = 'none' | 'percent' | 'fixed';
export type InstallmentKind = 'registration' | 'monthly' | 'session' | 'installment' | 'full' | 'extra' | 'opening';
export type PayStatus = InstallmentRow['payStatus'];

/** The plan fields copied onto student_plans (template edits never change existing plans). */
export interface PlanSnapshot {
  type: PlanType;
  /** per month / per session / course total */
  amount: number;
  installmentsCount: number;
  intervalMonths: number;
  dueDay: number;
  registrationFee: number;
  prorateFirstMonth?: boolean;
}

export interface Discount {
  type: DiscountType;
  value: number;
}

export interface GenerateOptions {
  startDate: string;
  /** student plan end */
  endDate?: string | null;
  /** enrollment end */
  enrollmentEndDate?: string | null;
  discount?: Discount | null;
  academicYearEnd?: string | null;
  groupEndDate?: string | null;
  /** weekdays (JS getDay) the group meets — used to prorate the first month */
  scheduleDays?: readonly number[];
  /** months a monthly plan runs when no end date is known */
  defaultMonths?: number;
  /**
   * Today (Cairo). A monthly plan is billed up to this month only: each later month is added when it starts
   * (ensureMonthlyCharges), so money paid ahead stays credit until then.
   */
  asOf: string;
}

export interface PlannedInstallment extends InstallmentPreview {
  kind: InstallmentKind;
}

/** Hard cap so a bad end date can never produce hundreds of rows. */
export const MAX_MONTHS = 24;
export const DEFAULT_MONTHS = 10;

export const clampDueDay = (day: number): number => Math.min(28, Math.max(1, Math.trunc(Number(day) || 1)));

/** Discount on one charge: percent of the amount, or a fixed amount capped at the charge. */
export function discountFor(amount: number, discount?: Discount | null): number {
  if (!discount || discount.type === 'none' || !(discount.value > 0) || !(amount > 0)) return 0;
  if (discount.type === 'percent') return round2((amount * Math.min(100, discount.value)) / 100);
  return round2(Math.min(discount.value, amount));
}

/** Split `total` into `n` parts: floor(total/n) each, remainder on the last (1000/3 → 333, 333, 334). */
export function splitEven(total: number, n: number): number[] {
  const parts = Math.max(1, Math.trunc(n));
  const base = Math.floor(round2(total) / parts);
  const out = Array.from({ length: parts }, () => base);
  out[parts - 1] = round2(total - base * (parts - 1));
  return out;
}

/**
 * Share of a monthly fee still ahead in the start month, rounded to whole pounds:
 * by scheduled session days when the schedule is known, otherwise by calendar days.
 */
export function prorateFirstMonth(amount: number, startDate: string, scheduleDays?: readonly number[]): number {
  const { y, m, d } = parseYmd(startDate);
  const dim = daysInMonth(y, m);
  let total = 0;
  let remaining = 0;
  for (let day = 1; day <= dim; day++) {
    const counts = scheduleDays?.length ? scheduleDays.includes(weekdayOf(ymd(y, m, day))) : true;
    if (!counts) continue;
    total++;
    if (day >= d) remaining++;
  }
  if (total === 0) return round2(amount);
  return Math.round((amount * remaining) / total);
}

function effectiveEnd(opts: GenerateOptions): string | null {
  const ends = [opts.endDate, opts.enrollmentEndDate, opts.groupEndDate, opts.academicYearEnd].filter(
    (e): e is string => typeof e === 'string' && e >= opts.startDate,
  );
  return ends.length ? minDate(ends) : null;
}

/**
 * Last day a monthly plan runs: the earliest plan / enrollment / group / academic-year end that is not before the
 * start, else the end of its DEFAULT_MONTHS-th month; never past its MAX_MONTHS-th month. Stored as the plan's end
 * when it is assigned without one, so later changes (a new academic year, a group extended) never bill past months
 * the plan did not cover; an earlier end still stops it.
 */
export function monthlyRunEnd(opts: Omit<GenerateOptions, 'asOf'>): string {
  const first = monthStart(opts.startDate);
  const end = effectiveEnd(opts as GenerateOptions);
  const months = end ? MAX_MONTHS : Math.min(MAX_MONTHS, Math.max(1, opts.defaultMonths ?? DEFAULT_MONTHS));
  const { y, m } = parseYmd(addMonths(first, months - 1));
  const lastDay = ymd(y, m, daysInMonth(y, m));
  return end && end < lastDay ? end : lastDay;
}

function monthly(plan: PlanSnapshot, opts: GenerateOptions): PlannedInstallment[] {
  const first = monthStart(opts.startDate);
  const end = effectiveEnd(opts);
  const span = end
    ? Math.min(MAX_MONTHS, monthsBetween(first, monthStart(end)) + 1)
    : Math.min(MAX_MONTHS, Math.max(1, opts.defaultMonths ?? DEFAULT_MONTHS));
  // the months of the plan that have started by `asOf` (none yet when the plan starts in a later month)
  const months = Math.min(span, monthsBetween(first, monthStart(opts.asOf)) + 1);
  const dueDay = clampDueDay(plan.dueDay);
  const out: PlannedInstallment[] = [];
  for (let i = 0; i < months; i++) {
    const period = addMonths(first, i);
    const { y, m } = parseYmd(period);
    let dueDate = ymd(y, m, dueDay);
    let amount = round2(plan.amount);
    if (i === 0) {
      if (dueDate < opts.startDate) dueDate = opts.startDate;
      if (plan.prorateFirstMonth) amount = prorateFirstMonth(amount, opts.startDate, opts.scheduleDays);
    }
    out.push({ kind: 'monthly', seqNo: i + 1, periodMonth: period, dueDate, amount, discountAmount: discountFor(amount, opts.discount) });
  }
  return out;
}

function installmentPlan(plan: PlanSnapshot, opts: GenerateOptions): PlannedInstallment[] {
  const n = Math.max(1, Math.trunc(plan.installmentsCount || 1));
  const interval = Math.max(1, Math.trunc(plan.intervalMonths || 1));
  const total = round2(plan.amount);
  const gross = splitEven(total, n);
  const disc = splitEven(discountFor(total, opts.discount), n);
  return gross.map((amount, i) => ({
    kind: 'installment' as const,
    seqNo: i + 1,
    periodMonth: null,
    dueDate: addMonths(opts.startDate, i * interval),
    amount,
    discountAmount: disc[i]!,
  }));
}

/** Whole months from month-start `a` to month-start `b` (negative when b is before a). */
export function monthsBetween(a: string, b: string): number {
  const pa = parseYmd(a);
  const pb = parseYmd(b);
  return (pb.y - pa.y) * 12 + (pb.m - pa.m);
}

/**
 * Installments a plan produces now, sorted by due date.
 * - monthly: one per month from the start month up to the current month (`asOf`); the plan runs until
 *   min(plan end, enrollment end, group end, academic-year end) — else DEFAULT_MONTHS — and its later months are
 *   added when they start (ensureMonthlyCharges)
 * - installments: floor(total/n) with the remainder on the last, every intervalMonths
 * - full_course: one charge on the start date
 * - per_session: nothing up front (charged from attendance)
 * A registration fee (never discounted) is due on the start date.
 */
export function generateInstallments(plan: PlanSnapshot, opts: GenerateOptions): PlannedInstallment[] {
  const out: PlannedInstallment[] = [];
  if (plan.registrationFee > 0) {
    out.push({ kind: 'registration', seqNo: 0, periodMonth: null, dueDate: opts.startDate, amount: round2(plan.registrationFee), discountAmount: 0 });
  }
  switch (plan.type) {
    case 'monthly':
      out.push(...monthly(plan, opts));
      break;
    case 'installments':
      out.push(...installmentPlan(plan, opts));
      break;
    case 'full_course': {
      const amount = round2(plan.amount);
      out.push({ kind: 'full', seqNo: 1, periodMonth: null, dueDate: opts.startDate, amount, discountAmount: discountFor(amount, opts.discount) });
      break;
    }
    case 'per_session':
      break;
  }
  return out.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
}

/** One per-session charge for a per_session plan. */
export function sessionCharge(amount: number, discount?: Discount | null): { amount: number; discountAmount: number } {
  const a = round2(amount);
  return { amount: a, discountAmount: discountFor(a, discount) };
}

/* ------------------------------------------------------------------ allocation */

export interface OpenItem {
  id: number;
  dueDate: string;
  residual: number;
}

export interface Allocation {
  installmentId: number;
  amount: number;
}

export interface AllocationResult {
  allocations: Allocation[];
  /** leftover → payment.unallocated_amount (credit / رصيد) */
  leftover: number;
}

export const byDueThenId = (a: OpenItem, b: OpenItem): number =>
  a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.id - b.id;

/** FIFO: oldest due first (ties by id); whatever is left becomes credit. */
export function allocate(amount: number, open: readonly OpenItem[]): AllocationResult {
  let remaining = round2(amount);
  const allocations: Allocation[] = [];
  for (const item of [...open].filter((o) => o.residual > 0).sort(byDueThenId)) {
    if (remaining <= 0) break;
    const take = round2(Math.min(remaining, item.residual));
    if (take <= 0) continue;
    allocations.push({ installmentId: item.id, amount: take });
    remaining = round2(remaining - take);
  }
  return { allocations, leftover: Math.max(0, remaining) };
}

export type ManualAllocationError =
  | 'allocation_invalid_amount'
  | 'allocation_duplicate'
  | 'allocation_unknown_installment'
  | 'allocation_exceeds_residual'
  | 'allocation_exceeds_amount';

/** Validate a user-edited allocation against the open installments; leftover becomes credit. */
export function validateManualAllocations(
  amount: number,
  requested: readonly Allocation[],
  open: readonly OpenItem[],
): ({ ok: true } & AllocationResult) | { ok: false; code: ManualAllocationError; installmentId?: number } {
  const byId = new Map(open.map((o) => [o.id, o]));
  const seen = new Set<number>();
  let total = 0;
  const allocations: Allocation[] = [];
  for (const r of requested) {
    const a = round2(r.amount);
    if (!(a > 0)) return { ok: false, code: 'allocation_invalid_amount', installmentId: r.installmentId };
    if (seen.has(r.installmentId)) return { ok: false, code: 'allocation_duplicate', installmentId: r.installmentId };
    seen.add(r.installmentId);
    const item = byId.get(r.installmentId);
    if (!item) return { ok: false, code: 'allocation_unknown_installment', installmentId: r.installmentId };
    if (a > round2(item.residual)) return { ok: false, code: 'allocation_exceeds_residual', installmentId: r.installmentId };
    total = round2(total + a);
    allocations.push({ installmentId: r.installmentId, amount: a });
  }
  if (total > round2(amount)) return { ok: false, code: 'allocation_exceeds_amount' };
  return { ok: true, allocations, leftover: round2(amount - total) };
}

export interface CreditSource {
  paymentId: number;
  /** unallocated amount, in the order credit should be consumed (oldest payment first) */
  amount: number;
}

export interface CreditAllocation extends Allocation {
  paymentId: number;
}

/** Spend existing credit (oldest payment first) on open installments (oldest due first). */
export function distributeCredit(credits: readonly CreditSource[], open: readonly OpenItem[]): CreditAllocation[] {
  const out: CreditAllocation[] = [];
  const items = [...open].filter((o) => o.residual > 0).sort(byDueThenId).map((o) => ({ ...o, left: round2(o.residual) }));
  let i = 0;
  for (const c of credits) {
    let avail = round2(c.amount);
    while (avail > 0 && i < items.length) {
      const item = items[i]!;
      const take = round2(Math.min(avail, item.left));
      if (take > 0) out.push({ paymentId: c.paymentId, installmentId: item.id, amount: take });
      avail = round2(avail - take);
      item.left = round2(item.left - take);
      if (item.left <= 0) i++;
    }
    if (i >= items.length) break;
  }
  return out;
}

/* ------------------------------------------------------------------ status */

export interface StatusInput {
  state: string;
  amount: number;
  discountAmount: number;
  paidAmount: number;
  dueDate: string;
}

/** Mirrors the registry SQL of installment.payStatus (checked in this order). */
export function payStatus(i: StatusInput, today: string, graceDays: number): PayStatus {
  if (i.state === 'cancelled' || i.state === 'waived') return 'cancelled';
  const residual = round2(i.amount - i.discountAmount - i.paidAmount);
  if (residual <= 0) return 'paid';
  const graceEnd = addDays(i.dueDate, graceDays);
  if (graceEnd < today) return 'overdue';
  if (i.paidAmount > 0) return 'partial';
  if (i.dueDate <= today) return 'due';
  return 'upcoming';
}

