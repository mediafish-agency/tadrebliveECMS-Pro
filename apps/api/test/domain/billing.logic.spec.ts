import { describe, expect, it } from 'vitest';
import {
  allocate, clampDueDay, discountFor, distributeCredit, generateInstallments, monthlyRunEnd, payStatus, prorateFirstMonth, sessionCharge,
  splitEven, validateManualAllocations, type GenerateOptions, type PlanSnapshot,
} from '../../src/modules/billing/billing.logic.js';
import { addMonths } from '../../src/modules/billing/dates.js';

const plan = (p: Partial<PlanSnapshot>): PlanSnapshot => ({
  type: 'monthly', amount: 300, installmentsCount: 1, intervalMonths: 1, dueDay: 1, registrationFee: 0, ...p,
});

/** The whole plan: generated as of a date after its last month (the run rules, not the current-month cut). */
const whole = (p: PlanSnapshot, o: Omit<GenerateOptions, 'asOf'>) => generateInstallments(p, { ...o, asOf: '2099-12-31' });

describe('splitEven / discounts', () => {
  it('1000 / 3 → 333, 333, 334', () => {
    expect(splitEven(1000, 3)).toEqual([333, 333, 334]);
  });
  it('keeps piasters on the last part', () => {
    expect(splitEven(1000.5, 3)).toEqual([333, 333, 334.5]);
    expect(splitEven(2, 3)).toEqual([0, 0, 2]);
  });
  it('percent and fixed discounts per charge', () => {
    expect(discountFor(300, { type: 'percent', value: 10 })).toBe(30);
    expect(discountFor(333, { type: 'percent', value: 15 })).toBe(49.95);
    expect(discountFor(300, { type: 'fixed', value: 50 })).toBe(50);
    expect(discountFor(300, { type: 'fixed', value: 500 })).toBe(300);
    expect(discountFor(300, { type: 'percent', value: 150 })).toBe(300);
    expect(discountFor(300, { type: 'none', value: 50 })).toBe(0);
    expect(discountFor(300, null)).toBe(0);
  });
  it('clamps the due day to 1..28', () => {
    expect(clampDueDay(31)).toBe(28);
    expect(clampDueDay(0)).toBe(1);
    expect(clampDueDay(15)).toBe(15);
  });
});

describe('generateInstallments — monthly', () => {
  it('one per month until the earliest end; period = first of month', () => {
    const r = whole(plan({ dueDay: 5 }), { startDate: '2026-10-03', groupEndDate: '2027-01-20', academicYearEnd: '2027-06-30' });
    expect(r.map((i) => i.periodMonth)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01']);
    expect(r.map((i) => i.dueDate)).toEqual(['2026-10-05', '2026-11-05', '2026-12-05', '2027-01-05']);
    expect(r.every((i) => i.kind === 'monthly' && i.amount === 300 && i.discountAmount === 0)).toBe(true);
    expect(r.map((i) => i.seqNo)).toEqual([1, 2, 3, 4]);
  });
  it('defaults to 10 months without any end date', () => {
    const r = whole(plan({}), { startDate: '2026-10-01' });
    expect(r).toHaveLength(10);
    expect(r.at(-1)!.periodMonth).toBe('2027-07-01');
  });
  it('ignores ends that are before the start (stale academic year)', () => {
    const r = whole(plan({}), { startDate: '2026-10-01', academicYearEnd: '2026-06-30', endDate: '2026-12-31' });
    expect(r).toHaveLength(3);
  });
  it('due day 31 is clamped to 28 (also in February)', () => {
    const r = whole(plan({ dueDay: 31 }), { startDate: '2027-01-01', endDate: '2027-03-31' });
    expect(r.map((i) => i.dueDate)).toEqual(['2027-01-28', '2027-02-28', '2027-03-28']);
  });
  it('first month is never due before the start date', () => {
    const r = whole(plan({ dueDay: 1 }), { startDate: '2026-10-15', endDate: '2026-11-30' });
    expect(r.map((i) => i.dueDate)).toEqual(['2026-10-15', '2026-11-01']);
  });
  it('applies the discount to each month, never to the registration fee', () => {
    const r = whole(plan({ registrationFee: 100 }), {
      startDate: '2026-10-01', endDate: '2026-11-30', discount: { type: 'percent', value: 10 },
    });
    expect(r.map((i) => [i.kind, i.amount, i.discountAmount])).toEqual([
      ['registration', 100, 0], ['monthly', 300, 30], ['monthly', 300, 30],
    ]);
  });
  it('prorates the first month by remaining scheduled sessions (whole pounds)', () => {
    // October 2026: Saturdays 3,10,17,24,31 + Tuesdays 6,13,20,27 = 9 sessions; from the 17th: 17,20,24,27,31 = 5
    expect(prorateFirstMonth(300, '2026-10-17', [6, 2])).toBe(Math.round((300 * 5) / 9));
    const r = whole(plan({ prorateFirstMonth: true }), { startDate: '2026-10-17', endDate: '2026-11-30', scheduleDays: [6, 2] });
    expect(r[0]!.amount).toBe(167);
    expect(r[1]!.amount).toBe(300);
  });
});

describe('generateInstallments — monthly, up to the current month', () => {
  it('bills the start month through the current month only', () => {
    const r = generateInstallments(plan({ dueDay: 5 }), { startDate: '2026-08-10', asOf: '2026-10-04' });
    expect(r.map((i) => [i.periodMonth, i.dueDate, i.seqNo])).toEqual([
      ['2026-08-01', '2026-08-10', 1], ['2026-09-01', '2026-09-05', 2], ['2026-10-01', '2026-10-05', 3],
    ]);
  });
  it('a new plan: registration fee + the current month, even before its due day', () => {
    const r = generateInstallments(plan({ dueDay: 20, registrationFee: 100 }), { startDate: '2026-10-04', asOf: '2026-10-04' });
    expect(r.map((i) => [i.kind, i.periodMonth, i.dueDate, i.amount])).toEqual([
      ['registration', null, '2026-10-04', 100], ['monthly', '2026-10-01', '2026-10-20', 300],
    ]);
  });
  it('a plan starting in a later month bills no month yet (the registration fee is still due on its start)', () => {
    const r = generateInstallments(plan({ registrationFee: 100 }), { startDate: '2026-11-15', asOf: '2026-10-04' });
    expect(r.map((i) => [i.kind, i.dueDate])).toEqual([['registration', '2026-11-15']]);
    expect(generateInstallments(plan({}), { startDate: '2026-11-01', asOf: '2026-10-31' })).toEqual([]);
  });
  it('the plan, enrollment, group and academic-year ends still stop it', () => {
    const asOf = '2027-03-01';
    const months = (o: Partial<GenerateOptions>) =>
      generateInstallments(plan({}), { startDate: '2026-10-01', asOf, ...o }).map((i) => i.periodMonth);
    expect(months({ endDate: '2026-11-30' })).toEqual(['2026-10-01', '2026-11-01']);
    expect(months({ enrollmentEndDate: '2026-11-10' })).toEqual(['2026-10-01', '2026-11-01']);
    expect(months({ groupEndDate: '2026-12-20', academicYearEnd: '2027-06-30' })).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(months({ academicYearEnd: '2026-10-31' })).toEqual(['2026-10-01']);
    // an end later in the current month: the current month is billed, nothing after it yet
    expect(generateInstallments(plan({}), { startDate: '2026-10-01', endDate: '2027-06-30', asOf: '2026-10-04' })).toHaveLength(1);
    // no end: the plan still runs DEFAULT_MONTHS (10) months, however late it is billed
    expect(months({})).toHaveLength(6);
    expect(generateInstallments(plan({}), { startDate: '2026-10-01', asOf: '2028-01-01' })).toHaveLength(10);
  });
  it('a month billed when it starts equals the same month of the whole plan (proration, discount, due day)', () => {
    const p = plan({ dueDay: 7, prorateFirstMonth: true, registrationFee: 50 });
    const o = { startDate: '2026-10-17', scheduleDays: [6, 2], discount: { type: 'percent' as const, value: 10 }, groupEndDate: '2027-02-15' };
    const all = whole(p, o);
    for (let k = 0; k < 5; k++) {
      const asOf = addMonths('2026-10-01', k);
      const now = generateInstallments(p, { ...o, asOf });
      expect(now).toEqual(all.filter((i) => i.periodMonth === null || i.periodMonth <= asOf));
    }
    expect(all.filter((i) => i.kind === 'monthly').map((i) => [i.amount, i.discountAmount])).toEqual([
      [167, 16.7], [300, 30], [300, 30], [300, 30], [300, 30],
    ]);
  });
  it('monthlyRunEnd: the last day the plan runs, and generation as of a later date stops there', () => {
    expect(monthlyRunEnd({ startDate: '2026-10-04' })).toBe('2027-07-31'); // 10 months
    expect(monthlyRunEnd({ startDate: '2026-10-04', groupEndDate: '2027-01-20', academicYearEnd: '2027-06-30' })).toBe('2027-01-20');
    expect(monthlyRunEnd({ startDate: '2026-10-04', academicYearEnd: '2026-06-30' })).toBe('2027-07-31'); // stale year ignored
    expect(monthlyRunEnd({ startDate: '2026-10-04', groupEndDate: '2030-01-01' })).toBe('2028-09-30'); // 24 months
    expect(monthlyRunEnd({ startDate: '2026-10-04', enrollmentEndDate: '2026-12-15' })).toBe('2026-12-15');
    const o = { startDate: '2026-10-04', groupEndDate: '2027-01-20' };
    expect(generateInstallments(plan({}), { ...o, endDate: monthlyRunEnd(o), asOf: '2028-01-01' })).toEqual(whole(plan({}), o));
  });
  it('course installments and the full course keep their whole schedule', () => {
    const inst = generateInstallments(plan({ type: 'installments', amount: 2700, installmentsCount: 3 }), { startDate: '2026-10-04', asOf: '2026-10-04' });
    expect(inst.map((i) => i.dueDate)).toEqual(['2026-10-04', '2026-11-04', '2026-12-04']);
    const later = generateInstallments(plan({ type: 'full_course', amount: 900 }), { startDate: '2026-12-01', asOf: '2026-10-04' });
    expect(later.map((i) => [i.kind, i.dueDate])).toEqual([['full', '2026-12-01']]);
  });
});

describe('generateInstallments — other plan types', () => {
  it('installments: floor split, remainder last, every intervalMonths', () => {
    const r = whole(plan({ type: 'installments', amount: 1000, installmentsCount: 3, intervalMonths: 2 }), { startDate: '2026-01-31' });
    expect(r.map((i) => i.amount)).toEqual([333, 333, 334]);
    expect(r.map((i) => i.dueDate)).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
    expect(r.map((i) => i.seqNo)).toEqual([1, 2, 3]);
    expect(r.every((i) => i.kind === 'installment' && i.periodMonth === null)).toBe(true);
  });
  it('installments: discount on the total, split the same way', () => {
    const r = whole(plan({ type: 'installments', amount: 2700, installmentsCount: 3 }), {
      startDate: '2026-10-01', discount: { type: 'fixed', value: 100 },
    });
    expect(r.map((i) => i.amount)).toEqual([900, 900, 900]);
    expect(r.map((i) => i.discountAmount)).toEqual([33, 33, 34]);
    expect(r.reduce((s, i) => s + i.amount - i.discountAmount, 0)).toBe(2600);
  });
  it('full course: one charge due on the start date', () => {
    const r = whole(plan({ type: 'full_course', amount: 2500 }), { startDate: '2026-10-03', discount: { type: 'fixed', value: 250 } });
    expect(r).toEqual([{ kind: 'full', seqNo: 1, periodMonth: null, dueDate: '2026-10-03', amount: 2500, discountAmount: 250 }]);
  });
  it('per session: nothing up front (only the registration fee)', () => {
    expect(whole(plan({ type: 'per_session', amount: 80 }), { startDate: '2026-10-03' })).toEqual([]);
    const r = whole(plan({ type: 'per_session', amount: 80, registrationFee: 50 }), { startDate: '2026-10-03' });
    expect(r.map((i) => i.kind)).toEqual(['registration']);
    expect(sessionCharge(80, { type: 'percent', value: 25 })).toEqual({ amount: 80, discountAmount: 20 });
  });
  it('addMonths clamps to month end (Jan 31 + 1 → Feb 28)', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
  });
});

describe('allocate (FIFO)', () => {
  const open = [
    { id: 3, dueDate: '2026-11-01', residual: 300 },
    { id: 1, dueDate: '2026-10-01', residual: 300 },
    { id: 2, dueDate: '2026-10-01', residual: 100 },
  ];
  it('partial: oldest due first, ties by id', () => {
    expect(allocate(350, open)).toEqual({ allocations: [{ installmentId: 1, amount: 300 }, { installmentId: 2, amount: 50 }], leftover: 0 });
  });
  it('exact', () => {
    expect(allocate(700, open)).toEqual({
      allocations: [{ installmentId: 1, amount: 300 }, { installmentId: 2, amount: 100 }, { installmentId: 3, amount: 300 }], leftover: 0,
    });
  });
  it('overpay → credit', () => {
    const r = allocate(750.25, open);
    expect(r.allocations).toHaveLength(3);
    expect(r.leftover).toBe(50.25);
  });
  it('nothing open → everything is credit', () => {
    expect(allocate(200, [])).toEqual({ allocations: [], leftover: 200 });
  });
  it('rounds money (0.1 + 0.2)', () => {
    const r = allocate(0.3, [{ id: 1, dueDate: '2026-10-01', residual: 0.1 }, { id: 2, dueDate: '2026-10-02', residual: 0.2 }]);
    expect(r).toEqual({ allocations: [{ installmentId: 1, amount: 0.1 }, { installmentId: 2, amount: 0.2 }], leftover: 0 });
  });
});

describe('validateManualAllocations', () => {
  const open = [{ id: 1, dueDate: '2026-10-01', residual: 300 }, { id: 2, dueDate: '2026-11-01', residual: 300 }];
  it('accepts a valid split; the rest is credit', () => {
    expect(validateManualAllocations(400, [{ installmentId: 2, amount: 300 }], open)).toEqual({
      ok: true, allocations: [{ installmentId: 2, amount: 300 }], leftover: 100,
    });
  });
  it('rejects bad allocations', () => {
    expect(validateManualAllocations(400, [{ installmentId: 9, amount: 10 }], open)).toMatchObject({ ok: false, code: 'allocation_unknown_installment' });
    expect(validateManualAllocations(400, [{ installmentId: 1, amount: 301 }], open)).toMatchObject({ ok: false, code: 'allocation_exceeds_residual' });
    expect(validateManualAllocations(400, [{ installmentId: 1, amount: 300 }, { installmentId: 2, amount: 200 }], open)).toMatchObject({ ok: false, code: 'allocation_exceeds_amount' });
    expect(validateManualAllocations(400, [{ installmentId: 1, amount: 10 }, { installmentId: 1, amount: 10 }], open)).toMatchObject({ ok: false, code: 'allocation_duplicate' });
    expect(validateManualAllocations(400, [{ installmentId: 1, amount: 0 }], open)).toMatchObject({ ok: false, code: 'allocation_invalid_amount' });
  });
});

describe('distributeCredit', () => {
  it('spends the oldest credit on the oldest dues', () => {
    const r = distributeCredit(
      [{ paymentId: 10, amount: 50 }, { paymentId: 11, amount: 400 }],
      [{ id: 2, dueDate: '2026-11-01', residual: 300 }, { id: 1, dueDate: '2026-10-01', residual: 100 }],
    );
    expect(r).toEqual([
      { paymentId: 10, installmentId: 1, amount: 50 },
      { paymentId: 11, installmentId: 1, amount: 50 },
      { paymentId: 11, installmentId: 2, amount: 300 },
    ]);
  });
  it('stops when dues are covered', () => {
    expect(distributeCredit([{ paymentId: 1, amount: 100 }], [{ id: 1, dueDate: '2026-10-01', residual: 40 }])).toEqual([
      { paymentId: 1, installmentId: 1, amount: 40 },
    ]);
  });
  it('pay ahead: the leftover of a payment is credit until the next month is billed, then pays it', () => {
    const paid = allocate(750, [{ id: 1, dueDate: '2026-10-01', residual: 300 }]);
    expect(paid).toEqual({ allocations: [{ installmentId: 1, amount: 300 }], leftover: 450 });
    expect(distributeCredit([{ paymentId: 7, amount: paid.leftover }], [])).toEqual([]);
    expect(distributeCredit([{ paymentId: 7, amount: paid.leftover }], [{ id: 2, dueDate: '2026-11-01', residual: 300 }])).toEqual([
      { paymentId: 7, installmentId: 2, amount: 300 },
    ]);
  });
});

describe('payStatus (mirrors the registry SQL)', () => {
  const base = { state: 'open', amount: 300, discountAmount: 0, paidAmount: 0, dueDate: '2026-10-01' };
  it('orders paid > overdue > partial > due > upcoming', () => {
    expect(payStatus({ ...base, paidAmount: 300 }, '2026-12-01', 3)).toBe('paid');
    expect(payStatus({ ...base, discountAmount: 300 }, '2026-12-01', 3)).toBe('paid');
    expect(payStatus({ ...base, paidAmount: 100 }, '2026-10-05', 3)).toBe('overdue');
    expect(payStatus({ ...base, paidAmount: 100 }, '2026-10-04', 3)).toBe('partial');
    expect(payStatus(base, '2026-10-02', 3)).toBe('due');
    expect(payStatus(base, '2026-09-30', 3)).toBe('upcoming');
    expect(payStatus({ ...base, state: 'cancelled' }, '2026-12-01', 3)).toBe('cancelled');
  });
});
