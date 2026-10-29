import { describe, expect, it } from 'vitest';
import type { ShiftCash } from '@ecms/shared';
import { amountOf, cashRows, closeProblem, countTarget, needsApproval, shiftVariance, signedLine } from './cash-math';

/** The fixture of docs/ACCOUNTING.md §11 example 10. */
const cash: ShiftCash = {
  openingFloat: 500, receipts: 1200, refunds: 0, walkIns: 0, walkInReturns: 0, otherIncome: 50, expenses: 150, cashIn: 0, cashOut: 400, other: 0,
  expected: 1200, pendingExpenses: 800,
};

describe('the shift close', () => {
  it('counts against the expected cash less the pending expenses', () => {
    expect(countTarget(cash)).toBe(400);
    expect(shiftVariance(cash, 390)).toBe(-10);
    expect(shiftVariance(cash, 400)).toBe(0);
    expect(shiftVariance(cash, 400.5)).toBe(0.5);
    expect(shiftVariance({ expected: 0.3, pendingExpenses: 0.1 }, 0.2)).toBe(0);
  });

  it('needs a counted amount, a reason for a difference, and a handover no more than the counted cash', () => {
    expect(closeProblem(cash, '', '', '')).toBe('counted');
    expect(closeProblem(cash, 'abc', '', '')).toBe('counted');
    expect(closeProblem(cash, '390', '', '')).toBe('reason');
    expect(closeProblem(cash, '390', '  ', '')).toBe('reason');
    expect(closeProblem(cash, '390', 'عملة ناقصة', '')).toBeNull();
    expect(closeProblem(cash, '٤٠٠', '', '')).toBeNull();
    expect(closeProblem(cash, '400', '', '500')).toBe('handover');
    expect(closeProblem(cash, '400', '', '400')).toBeNull();
  });

  it('lists the float and the figures that are not zero, with their sides', () => {
    expect(cashRows(cash).map((r) => [r.key, r.sign * r.amount])).toEqual([
      ['openingFloat', 500], ['receipts', 1200], ['otherIncome', 50], ['expenses', -150], ['cashOut', -400],
    ]);
  });
});

describe('the cash panel', () => {
  it('reads Arabic digits and refuses negatives', () => {
    expect(amountOf('١٢٣٫٥')).toBe(123.5);
    expect(amountOf('123.456')).toBe(123.46);
    expect(amountOf('-5')).toBeNull();
    expect(amountOf('')).toBeNull();
  });

  it('an expense over the limit waits for approval unless the user may approve', () => {
    expect(needsApproval(501, 500, false)).toBe(true);
    expect(needsApproval(500, 500, false)).toBe(false);
    expect(needsApproval(5000, 500, true)).toBe(false);
    expect(needsApproval(null, 500, false)).toBe(false);
  });

  it('money out of the drawer reads negative', () => {
    expect(signedLine({ kind: 'expense', amount: 150 })).toBe(-150);
    expect(signedLine({ kind: 'cash_out', amount: 400 })).toBe(-400);
    expect(signedLine({ kind: 'income', amount: 50 })).toBe(50);
    expect(signedLine({ kind: 'payment', amount: 1200 })).toBe(1200);
  });
});
