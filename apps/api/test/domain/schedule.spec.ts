import { describe, expect, it } from 'vitest';
import { normalizeTime, sessionOccurrences, validateSchedule } from '../../src/modules/groups/schedule.js';
import { describeLine } from '../../src/modules/billing/receipt-text.js';

describe('validateSchedule', () => {
  it('normalizes and sorts Saturday first', () => {
    const r = validateSchedule([{ day: 2, start: '16:00', end: '18:00' }, { day: 6, start: '4:00', end: '06:00:00' }]);
    expect(r).toEqual({ ok: true, slots: [{ day: 6, start: '04:00', end: '06:00' }, { day: 2, start: '16:00', end: '18:00' }] });
  });
  it('rejects bad slots', () => {
    expect(validateSchedule([{ day: 7, start: '16:00', end: '18:00' }])).toMatchObject({ ok: false, code: 'slot_day' });
    expect(validateSchedule([{ day: 1, start: '25:00', end: '26:00' }])).toMatchObject({ ok: false, code: 'slot_time' });
    expect(validateSchedule([{ day: 1, start: '18:00', end: '16:00' }])).toMatchObject({ ok: false, code: 'slot_order' });
    expect(validateSchedule([{ day: 1, start: '16:00', end: '18:00' }, { day: 1, start: '17:00', end: '19:00' }])).toMatchObject({ ok: false, code: 'slot_overlap' });
    expect(validateSchedule('x')).toMatchObject({ ok: false, code: 'schedule_invalid' });
  });
  it('null/undefined is an empty schedule', () => {
    expect(validateSchedule(undefined)).toEqual({ ok: true, slots: [] });
    expect(normalizeTime('7:5')).toBeNull();
  });
});

describe('sessionOccurrences', () => {
  const slots = [{ day: 6, start: '16:00', end: '18:00' }, { day: 2, start: '16:00', end: '18:00' }];
  it('expands Sat/Tue between dates and skips holidays', () => {
    // 2026-10-03 is a Saturday
    const r = sessionOccurrences(slots, '2026-10-03', '2026-10-17', ['2026-10-06']);
    expect(r.map((o) => o.date)).toEqual(['2026-10-03', '2026-10-10', '2026-10-13', '2026-10-17']);
    expect(r[0]).toEqual({ date: '2026-10-03', start: '16:00', end: '18:00', roomId: null });
  });
  it('empty when the range is inverted', () => {
    expect(sessionOccurrences(slots, '2026-10-10', '2026-10-01')).toEqual([]);
  });
});

describe('receipt line text', () => {
  it('monthly line in Arabic and English', () => {
    const src = { kind: 'monthly', seqNo: 1, periodMonth: '2026-10-01', dueDate: '2026-10-01', groupName: 'رياضيات الثالث الثانوي' };
    expect(describeLine(src, 'ar')).toBe('رسوم شهر أكتوبر 2026 — رياضيات الثالث الثانوي');
    expect(describeLine({ ...src, groupName: 'Math' }, 'en')).toBe('Monthly fee October 2026 — Math');
  });
  it('other kinds', () => {
    expect(describeLine({ kind: 'session', seqNo: 1, periodMonth: null, dueDate: '2026-10-03', groupName: null }, 'ar')).toBe('حصة 03/10/2026');
    expect(describeLine({ kind: 'installment', seqNo: 2, periodMonth: null, dueDate: '2026-10-03', groupName: null }, 'ar')).toBe('القسط رقم 2');
    expect(describeLine({ kind: 'opening', seqNo: 1, periodMonth: null, dueDate: '2026-10-03', groupName: null }, 'ar')).toBe('رصيد سابق');
  });
});
