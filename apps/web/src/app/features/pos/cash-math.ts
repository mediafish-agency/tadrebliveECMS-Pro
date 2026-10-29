import { round2, type ShiftCash, type ShiftLine } from '@ecms/shared';
import { parseNumberText } from '../../shared/forms/number-text';

/**
 * The shift's and the cash panel's arithmetic (pure: docs/ACCOUNTING.md §5–§6), shared by the dialogs and their specs.
 * The server computes the same figures; the screen shows them while the cashier types.
 */

/**
 * What the drawer should hold at the close: the expected cash. Pending expenses are already out of it (their cash left the
 * drawer when they were recorded: the recorder's advance «عُهد وسلف» until approved).
 */
export function countTarget(cash: Pick<ShiftCash, 'expected'>): number {
  return round2(cash.expected);
}

/** counted − expected: > 0 «زيادة», < 0 «عجز». */
export function shiftVariance(cash: Pick<ShiftCash, 'expected'>, counted: number): number {
  return round2(counted - countTarget(cash));
}

/**
 * «فتح وردية»: the counted float against what the drawer should hold (its last close's counted − handover, plus what was
 * posted to it since: CurrentShift.drawers[].balance). > 0 «زيادة», < 0 «عجز»; a gap needs a reason and posts as over /
 * short — adding cash from the main treasury is «إيداع نقدية» after opening.
 */
export function floatGap(expected: number | null, float: number): number {
  return round2(float - (expected ?? 0));
}

export type OpenProblem = 'float' | 'reason' | null;

/** Why «فتح الوردية» cannot be sent yet, or null. */
export function openProblem(expected: number | null, floatText: string, reason: string): OpenProblem {
  const f = amountOf(floatText);
  if (f === null) return 'float';
  if (floatGap(expected, f) !== 0 && !reason.trim()) return 'reason';
  return null;
}

/** A money box's text → its amount (Arabic digits accepted), null when empty or not a number ≥ 0. */
export function amountOf(text: string): number | null {
  const v = parseNumberText(text).value;
  return v === null || v < 0 || !Number.isFinite(v) ? null : round2(v);
}

export type CloseProblem = 'counted' | 'reason' | 'handover' | null;

/** Why «إغلاق الوردية» cannot be sent yet (the first problem), or null. */
export function closeProblem(cash: Pick<ShiftCash, 'expected'>, countedText: string, reason: string, handoverText: string): CloseProblem {
  const counted = amountOf(countedText);
  if (counted === null) return 'counted';
  if (shiftVariance(cash, counted) !== 0 && !reason.trim()) return 'reason';
  if (handoverText.trim() !== '') {
    const h = amountOf(handoverText);
    if (h === null || h > counted) return 'handover';
  }
  return null;
}

/** An expense over the center's limit recorded by a user who may not approve: it waits for «اعتماد». */
export function needsApproval(amount: number | null, limit: number, canApprove: boolean): boolean {
  return !canApprove && amount !== null && amount > limit;
}

/** Money out of the drawer reads negative in the shift's lines. */
export const SHIFT_OUT_KINDS: ReadonlySet<ShiftLine['kind']> = new Set(['refund', 'walk_in_return', 'expense', 'cash_out', 'vendor_payment']);
export function signedLine(l: Pick<ShiftLine, 'kind' | 'amount'>): number {
  return SHIFT_OUT_KINDS.has(l.kind) ? -l.amount : l.amount;
}

/** The rows of a shift's cash, in the order the close dialog, the report and the slip show them (sign: + in, − out); they add up to `expected`. */
export function cashRows(c: ShiftCash): { key: keyof ShiftCash; amount: number; sign: 1 | -1 }[] {
  const all: { key: keyof ShiftCash; sign: 1 | -1 }[] = [
    { key: 'openingFloat', sign: 1 }, { key: 'receipts', sign: 1 }, { key: 'refunds', sign: -1 }, { key: 'walkIns', sign: 1 },
    { key: 'walkInReturns', sign: -1 }, { key: 'otherIncome', sign: 1 }, { key: 'expenses', sign: -1 }, { key: 'pendingExpenses', sign: -1 },
    { key: 'rejectedExpenses', sign: -1 }, { key: 'cashIn', sign: 1 }, { key: 'cashOut', sign: -1 }, { key: 'vendorPayments', sign: -1 }, { key: 'other', sign: 1 },
  ];
  // the float always shows; the rest only when not zero (a figure an older snapshot lacks counts as 0)
  return all.filter((r) => r.key === 'openingFloat' || (c[r.key] ?? 0) !== 0).map((r) => ({ ...r, amount: c[r.key] ?? 0 }));
}
