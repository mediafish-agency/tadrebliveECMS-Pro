import { describe, expect, it } from 'vitest';
import { WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, WEEK_START, addDays, cairoToday, weekStart, weekdayOf } from '../src/eg/calendar.js';

describe('cairoToday', () => {
  it('uses Cairo summer time (UTC+3) — late UTC evening is already tomorrow', () => {
    expect(cairoToday(new Date('2026-10-03T20:59:00Z'))).toBe('2026-10-03');
    expect(cairoToday(new Date('2026-10-03T21:00:00Z'))).toBe('2026-10-04');
  });

  it('uses Cairo winter time (UTC+2)', () => {
    expect(cairoToday(new Date('2026-12-31T21:59:00Z'))).toBe('2026-12-31');
    expect(cairoToday(new Date('2026-12-31T22:00:00Z'))).toBe('2027-01-01');
  });

  it('returns YYYY-MM-DD with Latin digits', () => {
    expect(cairoToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('addDays / weekdayOf', () => {
  it('handles month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-10-03', 0)).toBe('2026-10-03');
    expect(addDays('2026-10-03', 28)).toBe('2026-10-31');
  });

  it('ignores DST changes (calendar arithmetic only)', () => {
    // Egypt leaves DST on the last Thursday of October 2026.
    expect(addDays('2026-10-29', 1)).toBe('2026-10-30');
    expect(addDays('2026-04-24', 7)).toBe('2026-05-01');
  });

  it('returns JS weekdays', () => {
    expect(weekdayOf('2026-10-03')).toBe(6); // Saturday
    expect(weekdayOf('2026-10-04')).toBe(0); // Sunday
    expect(weekdayOf('2026-10-06')).toBe(2); // Tuesday
  });
});

describe('weekStart — Egyptian weeks start on Saturday', () => {
  it.each([
    ['2026-10-03', '2026-10-03', 'Saturday is its own week start'],
    ['2026-10-04', '2026-10-03', 'Sunday'],
    ['2026-10-06', '2026-10-03', 'Tuesday'],
    ['2026-10-09', '2026-10-03', 'Friday is the last day of the week'],
    ['2026-10-02', '2026-09-26', 'previous Friday belongs to the previous week'],
    ['2027-01-01', '2026-12-26', 'crosses the year boundary'],
  ])('%s → %s (%s)', (date, expected) => {
    expect(weekStart(date)).toBe(expected);
    expect(weekdayOf(weekStart(date))).toBe(WEEK_START);
  });
});

describe('weekday constants', () => {
  it('order the week Saturday → Friday and label every day', () => {
    expect(WEEKDAYS_EG_ORDER[0]).toBe(6);
    expect([...WEEKDAYS_EG_ORDER].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(WEEKDAY_LABELS[6]?.ar).toBe('السبت');
    expect(WEEKDAY_LABELS[2]?.short.ar).toBe('ثلاثاء');
  });
});
