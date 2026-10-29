import { parseMoney, round2 } from '@ecms/shared';

/** A manual journal's line as typed (amounts are the boxes' text). */
export interface DraftLine {
  key: number;
  accountId: number | null;
  debit: string;
  credit: string;
  memo: string;
}

/** Σ debit, Σ credit, their difference and whether they balance (both > 0 and equal). */
export function journalTotals(lines: readonly DraftLine[]): { debit: number; credit: number; diff: number; balanced: boolean } {
  const debit = round2(lines.reduce((s, l) => s + (parseMoney(l.debit) ?? 0), 0));
  const credit = round2(lines.reduce((s, l) => s + (parseMoney(l.credit) ?? 0), 0));
  const diff = round2(Math.abs(debit - credit));
  return { debit, credit, diff, balanced: debit > 0 && diff === 0 };
}
