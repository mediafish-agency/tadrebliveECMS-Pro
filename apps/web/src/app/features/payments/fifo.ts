import { round2, type InstallmentRow } from '@ecms/shared';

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
}

/** Installments that can still receive money, oldest due first (same order the server uses). */
export function openInstallments(rows: readonly InstallmentRow[]): InstallmentRow[] {
  return rows
    .filter((r) => r.residual > 0 && r.payStatus !== 'cancelled' && r.state !== 'cancelled' && r.state !== 'waived')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
}

/** Client-side FIFO preview of a payment (the server re-computes under a row lock; this is only a preview). */
export function previewFifo(rows: readonly InstallmentRow[], amount: number): AllocationPreview {
  const open = openInstallments(rows);
  const openBefore = round2(open.reduce((s, r) => s + r.residual, 0));
  let left = Math.max(0, round2(amount || 0));
  const lines: AllocationLine[] = [];
  for (const inst of open) {
    if (left <= 0) break;
    const applied = round2(Math.min(left, inst.residual));
    left = round2(left - applied);
    lines.push({ installment: inst, applied, remaining: round2(inst.residual - applied) });
  }
  const used = round2(lines.reduce((s, l) => s + l.applied, 0));
  return { lines, unallocated: left, openBefore, openAfter: round2(openBefore - used) };
}
