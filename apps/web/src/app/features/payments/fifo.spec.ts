import { describe, expect, it } from 'vitest';
import type { InstallmentRow } from '@ecms/shared';
import { previewFifo } from './fifo';

const row = (id: number, dueDate: string, residual: number, extra: Partial<InstallmentRow> = {}): InstallmentRow => ({
  id, kind: 'monthly', seqNo: id, periodMonth: `${dueDate.slice(0, 7)}-01`, dueDate, amount: residual, discountAmount: 0, paidAmount: 0,
  residual, state: 'open', studentPlanId: 1, groupId: 1, groupName: 'G', payStatus: 'due', ...extra,
});

describe('previewFifo', () => {
  const today = '2026-10-04';

  it('pays the oldest first; more than what is open becomes credit', () => {
    const p = previewFifo([row(2, '2026-10-01', 300), row(1, '2026-09-01', 100)], 500, today);
    expect(p.lines.map((l) => [l.installment.id, l.applied, l.remaining])).toEqual([[1, 100, 0], [2, 300, 0]]);
    expect(p).toMatchObject({ unallocated: 100, openBefore: 400, openAfter: 0, dueBefore: 400, dueAfter: 0, laterAfter: 0 });
  });

  it('counts this month before its due day (and later course installments) apart from what is due today', () => {
    const p = previewFifo([
      row(1, '2026-10-01', 300),
      row(2, '2026-10-10', 300),
      row(3, '2026-11-04', 900, { kind: 'installment', periodMonth: null, payStatus: 'upcoming' }),
    ], 400, today);
    expect(p.lines.map((l) => [l.installment.id, l.applied])).toEqual([[1, 300], [2, 100]]);
    expect(p).toMatchObject({ unallocated: 0, dueBefore: 300, dueAfter: 0, openAfter: 1100, laterAfter: 1100 });
  });

  it('skips paid and cancelled rows; nothing open → all credit', () => {
    const p = previewFifo([row(1, '2026-10-01', 0, { payStatus: 'paid' }), row(2, '2026-09-01', 300, { state: 'cancelled', payStatus: 'cancelled' })], 250, today);
    expect(p).toMatchObject({ lines: [], unallocated: 250, openBefore: 0, dueAfter: 0 });
  });
});
