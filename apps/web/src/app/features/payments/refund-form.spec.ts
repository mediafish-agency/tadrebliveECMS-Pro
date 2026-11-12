import { describe, expect, it } from 'vitest';
import type { InstallmentRow, RefundCandidate } from '@ecms/shared';
import { chosenIds, followMax, hasRefundable, isTicked, notEligibleIds, readDeduction, refundRequest, refundSplit, ticksMonthly, total } from './refund-form';
import { voucherSign, voucherTotal } from './receipt-format';

const cand = (id: number, autoCancelled = false): Pick<RefundCandidate, 'id' | 'autoCancelled'> => ({ id, autoCancelled });

describe('followMax: the amount follows the maximum until edited, never above it', () => {
  it('follows while not edited (and when empty)', () => {
    expect(followMax(150, 300, false)).toBe(300);
    expect(followMax(null, 120.5, true)).toBe(120.5);
    expect(followMax(50, -10, false)).toBe(0);
  });
  it('keeps an edited amount, lowering it to a smaller maximum', () => {
    expect(followMax(100, 300, true)).toBe(100);
    expect(followMax(400, 300, true)).toBe(300);
    expect(followMax(250, 300, true, 100)).toBe(250);
  });
  it('a deduction leaves less to follow (never below zero)', () => {
    expect(followMax(600, 600, false, 50)).toBe(550);
    expect(followMax(10, 40, false, 50)).toBe(0);
  });
});

describe('refundSplit: amount, deduction and what stays credit', () => {
  it('the rest stays credit', () => {
    expect(refundSplit(300, 200, 50)).toEqual({ amount: 200, deduction: 50, kept: 50, error: null });
    expect(refundSplit(300, 300, null)).toEqual({ amount: 300, deduction: 0, kept: 0, error: null });
  });
  it('the amount is above zero and within the maximum; with the deduction too', () => {
    expect(refundSplit(300, 0, null).error).toBe('amount');
    expect(refundSplit(300, null, null).error).toBe('amount');
    expect(refundSplit(300, 300.01, null).error).toBe('amount');
    expect(refundSplit(0, 10, null).error).toBe('amount');
    expect(refundSplit(300, 250, 60)).toMatchObject({ error: 'deduction', kept: 0 });
    expect(refundSplit(300, 250, -5).error).toBe('deduction');
    expect(refundSplit(100.1, 100.05, 0.05).error).toBeNull(); // money is rounded to piasters
  });
});

describe('readDeduction: never silently 0', () => {
  it('empty is 0; a number is read; anything else is invalid', () => {
    expect(readDeduction('')).toEqual({ value: 0, valid: true });
    expect(readDeduction('  ')).toEqual({ value: 0, valid: true });
    expect(readDeduction('50')).toEqual({ value: 50, valid: true });
    expect(readDeduction('٥٠ ج.م')).toEqual({ value: 50, valid: true });
    expect(readDeduction('abc')).toEqual({ value: 0, valid: false });
    expect(readDeduction('-5')).toEqual({ value: 0, valid: false });
    expect(refundSplit(300, 100, 0, false).error).toBe('deduction');
  });
});

describe('ticks', () => {
  it('a charge the withdrawal ends is ticked whatever the user chose', () => {
    expect(isTicked(cand(1, true), new Set())).toBe(true);
    expect(isTicked(cand(2), new Set([2]))).toBe(true);
    expect(isTicked(cand(3), new Set([2]))).toBe(false);
  });
  it('sends the ticks that are still candidates, sorted', () => {
    expect(chosenIds(new Set([9, 3]), null)).toEqual([3, 9]);
    expect(chosenIds(new Set([9, 3, 4]), { candidates: [{ id: 3 }, { id: 9 }] as RefundCandidate[] })).toEqual([3, 9]);
  });
  it('warns when the user ticks a monthly charge (a refunded month is never billed again); the withdrawal’s ticks do not count', () => {
    const list = [{ id: 1, kind: 'monthly', autoCancelled: false }, { id: 2, kind: 'full', autoCancelled: false }, { id: 3, kind: 'monthly', autoCancelled: true }];
    expect(ticksMonthly(list, new Set([1]))).toBe(true);
    expect(ticksMonthly(list, new Set([2]))).toBe(false);
    expect(ticksMonthly(list, new Set([3]))).toBe(false);
    expect(ticksMonthly(list, new Set())).toBe(false);
    expect(ticksMonthly([], new Set([1]))).toBe(false);
  });
});

describe('notEligibleIds: ticks the server refused', () => {
  it('reads the ids of a 422 refund_charge_not_eligible only', () => {
    expect(notEligibleIds({ error: { statusCode: 422, code: 'refund_charge_not_eligible', details: { installmentIds: [4, 'x', 9] } } })).toEqual([4, 9]);
    expect(notEligibleIds({ error: { statusCode: 422, code: 'refund_exceeds_credit', details: { refundable: 10 } } })).toEqual([]);
    expect(notEligibleIds(new Error('network'))).toEqual([]);
    expect(notEligibleIds(null)).toEqual([]);
  });
});

describe('refundRequest', () => {
  const base = {
    studentId: 7, chargeIds: [3], deactivate: true, amount: 120.004, deduction: 0, method: 'cash', reference: ' TX ', refundDate: '2026-10-06',
    reason: '  نقل إلى مدينة أخرى ', notes: '  ',
  };
  it('trims text, drops a zero deduction and the reference of a cash refund', () => {
    expect(refundRequest(base)).toEqual({
      studentId: 7, chargeIds: [3], deactivate: true, amount: 120, method: 'cash', reference: null, reason: 'نقل إلى مدينة أخرى', notes: null,
      refundDate: '2026-10-06',
    });
  });
  it('keeps the reference of a non-cash refund and a deduction', () => {
    expect(refundRequest({ ...base, method: 'instapay', deduction: 20, refundDate: null })).toMatchObject({ reference: 'TX', deduction: 20 });
    expect(refundRequest({ ...base, refundDate: null })).not.toHaveProperty('refundDate');
  });
});

describe('hasRefundable: the «استرداد» button', () => {
  const inst = (o: Partial<InstallmentRow>): InstallmentRow => ({
    id: 1, kind: 'monthly', seqNo: 1, periodMonth: '2026-10-01', dueDate: '2026-10-01', amount: 300, discountAmount: 0, paidAmount: 300, residual: 0,
    state: 'paid', payStatus: 'paid', studentPlanId: 1, groupId: 1, groupName: 'G', ...o,
  });
  const today = '2026-10-06';
  it('credit, or a paid charge of this month or later', () => {
    expect(hasRefundable(null, today)).toBe(false);
    expect(hasRefundable({ balance: { credit: 50 }, installments: [] }, today)).toBe(true);
    expect(hasRefundable({ balance: { credit: 0 }, installments: [inst({})] }, today)).toBe(true);
    expect(hasRefundable({ balance: { credit: 0 }, installments: [inst({ periodMonth: '2026-09-01', dueDate: '2026-09-01' })] }, today)).toBe(false);
    expect(hasRefundable({ balance: { credit: 0 }, installments: [inst({ kind: 'registration', periodMonth: null })] }, today)).toBe(false);
  });
  it('not the deduction charge of a posted refund', () => {
    const d = inst({ id: 44, kind: 'extra', periodMonth: null, dueDate: today, amount: 30, paidAmount: 30 });
    expect(hasRefundable({ balance: { credit: 0 }, installments: [d], refunds: [{ state: 'posted', deductionInstallmentId: 44 }] }, today)).toBe(false);
    expect(hasRefundable({ balance: { credit: 0 }, installments: [d], refunds: [{ state: 'void', deductionInstallmentId: 44 }] }, today)).toBe(true);
  });
});

describe('voucher lines', () => {
  it('the signed lines add up to the refunded amount; minus is the real minus sign', () => {
    const lines = [{ amount: 150, sign: 1 as const }, { amount: 300, sign: 1 as const }, { amount: 300, sign: -1 as const }, { amount: 20, sign: -1 as const }, { amount: 30, sign: -1 as const }];
    expect(voucherTotal(lines)).toBe(100);
    expect(voucherSign({ sign: -1 })).toBe('−');
    expect(voucherSign({ sign: 1 })).toBe('+');
    expect(total([{ amount: 0.1 }, { amount: 0.2 }])).toBe(0.3);
  });
});
