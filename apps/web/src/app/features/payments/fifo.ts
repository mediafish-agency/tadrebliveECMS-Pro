import { cairoToday, round2, type InstallmentRow } from '@ecms/shared';

export interface AllocationLine {
  installment: InstallmentRow;
  /** amount of this payment applied to the installment */
  applied: number;
  /** what stays open on the installment after the payment */
  remaining: number;
}

export interface AllocationPreview {
  lines: AllocationLine[];
  /** part of the payment that is not applied to any installment (becomes credit) */
  unallocated: number;
  openBefore: number;
  openAfter: number;
  /** due up to today (due date on or before it), before / after the payment */
  dueBefore: number;
  dueAfter: number;
  /** open but not due yet after the payment (this month before its due day, later course installments) */
  laterAfter: number;
}

/** Installments that can still receive money, oldest due first (same order the server uses). */
export function openInstallments(rows: readonly InstallmentRow[]): InstallmentRow[] {
  return rows
    .filter((r) => r.residual > 0 && r.payStatus !== 'cancelled' && r.state !== 'cancelled' && r.state !== 'waived')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
}

/**
 * Client-side FIFO preview of a payment (the server re-computes under a row lock; this is only a preview).
 * Monthly charges exist up to the current month only, so whatever is left after the open installments is credit
 * (رصيد) — it pays each next month when that month is added.
 */
export function previewFifo(rows: readonly InstallmentRow[], amount: number, today: string = cairoToday()): AllocationPreview {
  const open = openInstallments(rows);
  const openBefore = round2(open.reduce((s, r) => s + r.residual, 0));
  const dueBefore = round2(open.filter((r) => r.dueDate <= today).reduce((s, r) => s + r.residual, 0));
  let left = Math.max(0, round2(amount || 0));
  const lines: AllocationLine[] = [];
  for (const inst of open) {
    if (left <= 0) break;
    const applied = round2(Math.min(left, inst.residual));
    left = round2(left - applied);
    lines.push({ installment: inst, applied, remaining: round2(inst.residual - applied) });
  }
  const used = round2(lines.reduce((s, l) => s + l.applied, 0));
  const usedDue = round2(lines.filter((l) => l.installment.dueDate <= today).reduce((s, l) => s + l.applied, 0));
  const openAfter = round2(openBefore - used);
  const dueAfter = round2(dueBefore - usedDue);
  return { lines, unallocated: left, openBefore, openAfter, dueBefore, dueAfter, laterAfter: round2(openAfter - dueAfter) };
}
