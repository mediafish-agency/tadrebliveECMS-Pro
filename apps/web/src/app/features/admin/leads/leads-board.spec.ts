import { describe, expect, it } from 'vitest';
import { boardColumns, filterCards, followUpState, moveCard, type LeadCard } from './leads-board';

const card = (id: number, over: Partial<LeadCard> = {}): LeadCard => ({
  id, number: `L-${String(id).padStart(6, '0')}`, name: `Lead ${id}`, phoneE164: null, centerName: null, kind: 'demo', status: 'new', assignedTo: null,
  nextFollowUpAt: null, createdAt: null, ...over,
});

describe('the leads pipeline board', () => {
  it('one column per status in pipeline order; won / lost / spam are the closed ones; an unknown status lands in «جديد»', () => {
    const cols = boardColumns([card(1, { status: 'won' }), card(2, { status: 'bogus' as LeadCard['status'] })]);
    expect(cols.map((c) => c.status)).toEqual(['new', 'contacted', 'demo_scheduled', 'qualified', 'won', 'lost', 'spam']);
    expect(cols.filter((c) => c.closed).map((c) => c.status)).toEqual(['won', 'lost', 'spam']);
    expect(cols[0]!.cards.map((c) => c.id)).toEqual([2]);
    expect(cols[4]!.cards.map((c) => c.id)).toEqual([1]);
  });

  it('inside a column: the earliest follow-up first, leads without one after them, newest first', () => {
    const cols = boardColumns([
      card(1), card(2, { nextFollowUpAt: '2026-10-12T08:00:00Z' }), card(3), card(4, { nextFollowUpAt: '2026-10-10T08:00:00Z' }),
    ]);
    expect(cols[0]!.cards.map((c) => c.id)).toEqual([4, 2, 3, 1]);
  });

  it('moving a card changes only its status; moving to its own column or an unknown card changes nothing', () => {
    const before = boardColumns([card(1), card(2, { status: 'contacted' })]);
    const after = moveCard(before, 1, 'qualified');
    expect(after.find((c) => c.status === 'qualified')!.cards).toEqual([{ ...card(1), status: 'qualified' }]);
    expect(after.find((c) => c.status === 'new')!.cards).toEqual([]);
    expect(before.find((c) => c.status === 'new')!.cards).toHaveLength(1); // the old board is kept for the undo
    expect(moveCard(before, 1, 'new')).toEqual(before);
    expect(moveCard(before, 99, 'won')).toEqual(before);
  });

  it('follow-up urgency on the Cairo calendar: overdue, today, later', () => {
    const now = new Date('2026-10-09T09:00:00Z'); // 12:00 in Cairo
    expect(followUpState('2026-10-09T08:00:00Z', now, '2026-10-09')).toBe('overdue');
    expect(followUpState('2026-10-09T18:00:00Z', now, '2026-10-09')).toBe('today');
    expect(followUpState('2026-10-09T22:30:00Z', now, '2026-10-09')).toBe('later'); // 01:30 on the 10th in Cairo
    expect(followUpState(null, now, '2026-10-09')).toBeNull();
    expect(followUpState('soon', now, '2026-10-09')).toBeNull();
  });

  it('the board search: name, center, number, or 3+ digits of the mobile', () => {
    const leads = [card(1, { name: 'أحمد علي', phoneE164: '+201001234567' }), card(2, { centerName: 'Bright Minds' }), card(3)];
    expect(filterCards(leads, 'أحمد').map((c) => c.id)).toEqual([1]);
    expect(filterCards(leads, 'bright').map((c) => c.id)).toEqual([2]);
    expect(filterCards(leads, 'L-000003').map((c) => c.id)).toEqual([3]);
    expect(filterCards(leads, '1234').map((c) => c.id)).toEqual([1]);
    expect(filterCards(leads, '12').map((c) => c.id)).toEqual([]);
    expect(filterCards(leads, '  ')).toHaveLength(3);
  });
});
