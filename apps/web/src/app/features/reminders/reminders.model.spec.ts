import { describe, expect, it } from 'vitest';
import type { AbsenceReminderRow, DueReminderRow } from '@ecms/shared';
import { absenceItems, dueItems, pruneSelection, queueOf, selectionState, visibleItems, withSent } from './reminders.model';

const absence = (studentId: number, v: Partial<AbsenceReminderRow> = {}): AbsenceReminderRow => ({
  studentId, studentName: `طالب ${studentId}`, code: `ST${studentId}`, guardianName: null, phone: `+2010000000${String(studentId).padStart(2, '0')}`,
  phoneSource: 'guardian', groupId: 1, groupName: 'كيمياء', sessionId: 9, date: '2026-10-03', startTime: '16:00', lastSentAt: null, ...v,
});

const due = (studentId: number, v: Partial<DueReminderRow> = {}): DueReminderRow => ({
  studentId, studentName: `طالب ${studentId}`, code: `ST${studentId}`, guardianName: 'ولي', phone: '+201000000099', phoneSource: 'student',
  dueNow: 300, overdue: 300, nextDue: null, oldestDueDate: '2026-09-01', installmentIds: [4, 5], lastSentAt: null, ...v,
});

const center = { template: null, name: 'سنتر النور' };

describe('absenceItems / dueItems', () => {
  it('render the default template and build the wa.me link', () => {
    const [item] = absenceItems([absence(1)], center);
    expect(item).toMatchObject({ key: 'a-9-1', kind: 'absence', ref: { sessionId: 9, date: '2026-10-03' } });
    expect(item!.message).toContain('بغياب طالب 1 عن حصة كيمياء يوم السبت 03/10/2026 الساعة 4:00 م.');
    expect(item!.link).toBe(`https://wa.me/201000000001?text=${encodeURIComponent(item!.message)}`);
  });

  it('use the center template when there is one and leave rows without a number unsendable', () => {
    const [item] = absenceItems([absence(2, { phone: null, phoneSource: null })], { template: '{student} غاب – {center}', name: 'X' });
    expect(item!.message).toBe('طالب 2 غاب – X');
    expect(item!.link).toBeNull();
  });

  it('dues carry the amounts and the installments they are about', () => {
    const [item] = dueItems([due(3, { dueNow: 1250 })], { template: 'عليه {amount} من {due_date}', name: '' });
    expect(item).toMatchObject({ key: 'd-3', message: 'عليه 1,250 جنيه من 01/09/2026', ref: { installmentIds: [4, 5] }, due: { dueNow: 1250 } });
  });
});

describe('queue mode', () => {
  const items = absenceItems([
    absence(1), absence(2, { lastSentAt: '2026-10-03T13:10:00Z' }), absence(3, { phone: null, phoneSource: null }), absence(4), absence(5),
  ], center);

  it('walks the unsent rows with a number, in list order', () => {
    expect(queueOf(items, new Set()).map((i) => i.studentId)).toEqual([1, 4, 5]);
  });

  it('only walks the selected rows when some are selected', () => {
    expect(queueOf(items, new Set(['a-9-5', 'a-9-2', 'a-9-1'])).map((i) => i.studentId)).toEqual([1, 5]);
  });

  it('advances once a row is marked sent locally', () => {
    const after = withSent(items, new Map([['a-9-1', '2026-10-03T14:00:00Z']]));
    expect(queueOf(after, new Set()).map((i) => i.studentId)).toEqual([4, 5]);
    expect(after.find((i) => i.studentId === 1)!.lastSentAt).toBe('2026-10-03T14:00:00Z');
    expect(withSent(items, new Map())).toBe(items);
  });

  it('filters «لسه ما اتبعتش»', () => {
    expect(visibleItems(items, true).map((i) => i.studentId)).toEqual([1, 3, 4, 5]);
    expect(visibleItems(items, false)).toHaveLength(5);
  });

  it('reports the select-all state over the rows that have a number', () => {
    expect(selectionState(items, new Set())).toBe('none');
    expect(selectionState(items, new Set(['a-9-1']))).toBe('some');
    expect(selectionState(items, new Set(['a-9-1', 'a-9-2', 'a-9-4', 'a-9-5']))).toBe('all');
  });

  it('drops selections of rows that are gone or cannot be sent', () => {
    expect([...pruneSelection(items, new Set(['a-9-1', 'a-9-3', 'a-7-7']))]).toEqual(['a-9-1']);
  });
});
