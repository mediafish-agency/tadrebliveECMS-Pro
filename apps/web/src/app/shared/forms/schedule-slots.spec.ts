import { describe, expect, it } from 'vitest';
import type { ScheduleSlot } from '@ecms/shared';
import { nextRowId, normalizeSchedule, reconcileRows, sameSchedule, type ScheduleRow } from './schedule-slots';

const slot = (day: number, start: string, end: string, extra: Record<string, unknown> = {}): ScheduleSlot => ({ day, start, end, ...extra }) as ScheduleSlot;

describe('normalizeSchedule', () => {
  it('keeps integer-day slots, cuts times to HH:mm and keeps extra keys', () => {
    const raw = [{ day: 6, start: '16:00:00', end: '18:00:00', roomId: 3 }, { day: 'x', start: '10:00', end: '11:00' }, null, 7, { day: 1.5 }];
    expect(normalizeSchedule(raw)).toEqual([{ day: 6, start: '16:00', end: '18:00', roomId: 3 }]);
  });

  it('turns anything that is not an array into an empty schedule', () => {
    expect(normalizeSchedule(null)).toEqual([]);
    expect(normalizeSchedule('[]')).toEqual([]);
    expect(normalizeSchedule({ day: 1 })).toEqual([]);
  });

  it('fills missing times with empty strings', () => {
    expect(normalizeSchedule([{ day: 0 }])).toEqual([{ day: 0, start: '', end: '' }]);
  });
});

describe('sameSchedule', () => {
  it('compares day/start/end in order and ignores extra keys', () => {
    expect(sameSchedule([slot(6, '16:00', '18:00')], [slot(6, '16:00', '18:00', { roomId: 2 })])).toBe(true);
    expect(sameSchedule([slot(6, '16:00', '18:00')], [slot(6, '16:00', '18:30')])).toBe(false);
    expect(sameSchedule([slot(6, '16:00', '18:00'), slot(1, '10:00', '11:00')], [slot(1, '10:00', '11:00'), slot(6, '16:00', '18:00')])).toBe(false);
    expect(sameSchedule([], [slot(6, '16:00', '18:00')])).toBe(false);
    expect(sameSchedule([], [])).toBe(true);
  });
});

describe('nextRowId', () => {
  it('never hands out the same id twice', () => {
    const ids = Array.from({ length: 50 }, () => nextRowId());
    expect(new Set(ids).size).toBe(50);
  });
});

describe('reconcileRows (writeValue of the schedule editors, NG0956)', () => {
  interface Row extends ScheduleRow { form: { tag: string } }
  let made = 0;
  const make = (s: ScheduleSlot): Row => ({ id: nextRowId(), base: s, form: { tag: `form-${++made}` } });
  const shownOf = (rows: Row[]) => rows.map((r) => r.base);

  it('keeps the rows (ids and forms) when the same slots are written back after a save', () => {
    const rows = [make(slot(6, '16:00', '18:00')), make(slot(1, '10:00', '11:30'))];
    // the API answers with seconds and an extra key: still the same schedule
    const saved = normalizeSchedule([{ day: 6, start: '16:00:00', end: '18:00:00', roomId: 4 }, { day: 1, start: '10:00:00', end: '11:30:00' }]);
    const next = reconcileRows(rows, shownOf(rows), saved, make);
    expect(next.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(next.map((r) => r.form)).toEqual(rows.map((r) => r.form));
    expect(next[0]!.form).toBe(rows[0]!.form);
    // the base slot is refreshed, so extra keys from the server survive the next edit
    expect(next[0]!.base).toEqual({ day: 6, start: '16:00', end: '18:00', roomId: 4 });
  });

  it('builds fresh rows when the written value differs', () => {
    const rows = [make(slot(6, '16:00', '18:00'))];
    const next = reconcileRows(rows, shownOf(rows), [slot(6, '17:00', '18:00'), slot(2, '09:00', '10:00')], make);
    expect(next).toHaveLength(2);
    expect(next.some((r) => rows.some((o) => o.id === r.id))).toBe(false);
    expect(next.map((r) => r.base.start)).toEqual(['17:00', '09:00']);
  });

  it('builds nothing for an empty value written into an empty editor, and clears a filled one', () => {
    expect(reconcileRows([], [], [], make)).toEqual([]);
    const rows = [make(slot(6, '16:00', '18:00'))];
    expect(reconcileRows(rows, shownOf(rows), [], make)).toEqual([]);
  });

  it('compares against what the rows show (edited values), not their original slots', () => {
    const rows = [make(slot(6, '16:00', '18:00'))];
    const shown = [slot(6, '16:30', '18:00')]; // the user changed the start time; the parent resets to the saved value
    const next = reconcileRows(rows, shown, [slot(6, '16:00', '18:00')], make);
    expect(next[0]!.id).not.toBe(rows[0]!.id);
  });
});
