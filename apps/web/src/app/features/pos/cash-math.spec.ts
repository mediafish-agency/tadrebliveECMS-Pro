import { describe, expect, it } from 'vitest';
import type { ShiftCash } from '@ecms/shared';
import { amountOf, cashRows, closeProblem, countTarget, floatGap, needsApproval, openProblem, shiftVariance, signedLine } from './cash-math';

/** The fixture of docs/ACCOUNTING.md §11 example 10: the pending 800 left the drawer when it was recorded (already in `expected`). */
const cash: ShiftCash = {
  openingFloat: 500, receipts: 1200, refunds: 0, walkIns: 0, walkInReturns: 0, otherIncome: 50, expenses: 150, cashIn: 0, cashOut: 400, other: 0,
  expected: 400, pendingExpenses: 800, rejectedExpenses: 0,
};

describe('the shift close', () => {
  it('counts against the expected cash (the pending expenses already out of it)', () => {
    expect(countTarget(cash)).toBe(400);
    expect(shiftVariance(cash, 390)).toBe(-10);
    expect(shiftVariance(cash, 400)).toBe(0);
    expect(shiftVariance(cash, 400.5)).toBe(0.5);
    expect(shiftVariance({ expected: 0.2 }, 0.3)).toBe(0.1);
  });

  it('the rows add up to the expected cash', () => {
    expect(cashRows(cash).reduce((s, r) => s + r.sign * r.amount, 0)).toBe(cash.expected);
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
      ['openingFloat', 500], ['receipts', 1200], ['otherIncome', 50], ['expenses', -150], ['pendingExpenses', -800], ['cashOut', -400],
    ]);
  });

  it('a rejected expense whose cash did not come back is its own row (never called pending); a closed shift\'s older snapshot without it still adds up', () => {
    const rej: ShiftCash = { ...cash, pendingExpenses: 0, rejectedExpenses: 800 };
    expect(cashRows(rej).map((r) => [r.key, r.sign * r.amount])).toContainEqual(['rejectedExpenses', -800]);
    expect(cashRows(rej).map((r) => r.key)).not.toContain('pendingExpenses');
    expect(cashRows(rej).reduce((s, r) => s + r.sign * r.amount, 0)).toBe(rej.expected);
    const old = { ...cash } as Partial<ShiftCash>;
    delete old.rejectedExpenses;
    expect(cashRows(old as ShiftCash).map((r) => r.key)).not.toContain('rejectedExpenses');
  });
});

describe('the shift open', () => {
  it('a float different from what the drawer should hold is a gap that needs a reason', () => {
    expect(floatGap(390, 390)).toBe(0);
    expect(floatGap(390, 400)).toBe(10);
    expect(floatGap(390, 380)).toBe(-10);
    expect(floatGap(null, 0)).toBe(0);
    expect(openProblem(390, '', '')).toBe('float');
    expect(openProblem(390, '-1', '')).toBe('float');
    expect(openProblem(390, '390', '')).toBeNull();
    expect(openProblem(390, '٣٩٠', '')).toBeNull();
    expect(openProblem(390, '400', '')).toBe('reason');
    expect(openProblem(390, '400', '  ')).toBe('reason');
    expect(openProblem(390, '400', 'فكة من المالك')).toBeNull();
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
