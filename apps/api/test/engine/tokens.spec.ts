import { describe, expect, it } from 'vitest';
import { RANGE_NAMES } from '@ecms/shared';
import { resolveRange, resolveToken } from '../../src/registry/query/tokens.js';
import { JAN_ENV, OCT_ENV } from './helpers.js';

describe('domain tokens (Africa/Cairo, weeks start Saturday)', () => {
  it('resolves date tokens in Cairo local time, not UTC', () => {
    // 22:30 UTC on Oct 3 is already Sunday Oct 4 in Cairo (UTC+3).
    expect(resolveToken('$today', OCT_ENV)).toBe('2026-10-04');
    expect(resolveToken('$yesterday', OCT_ENV)).toBe('2026-10-03');
    expect(resolveToken('$week_start', OCT_ENV)).toBe('2026-10-03');
    expect(resolveToken('$month_start', OCT_ENV)).toBe('2026-10-01');
    expect(resolveToken('$last_month_start', OCT_ENV)).toBe('2026-09-01');
    expect(resolveToken('$year_start', OCT_ENV)).toBe('2026-01-01');
  });

  it('handles year boundaries and winter time', () => {
    expect(resolveToken('$today', JAN_ENV)).toBe('2026-01-02');
    expect(resolveToken('$week_start', JAN_ENV)).toBe('2025-12-27');
    expect(resolveToken('$last_month_start', JAN_ENV)).toBe('2025-12-01');
  });

  it('resolves identity tokens from the user', () => {
    expect(resolveToken('$uid', OCT_ENV)).toBe(7);
    expect(resolveToken('$teacher_id', OCT_ENV)).toBeNull();
    expect(resolveToken('$teacher_id', JAN_ENV)).toBe(3);
  });

  it('expands every range name to a half-open [start, end) interval', () => {
    const expected: Record<string, [string, string]> = {
      today: ['2026-10-04', '2026-10-05'],
      yesterday: ['2026-10-03', '2026-10-04'],
      this_week: ['2026-10-03', '2026-10-10'],
      last_week: ['2026-09-26', '2026-10-03'],
      this_month: ['2026-10-01', '2026-11-01'],
      last_month: ['2026-09-01', '2026-10-01'],
      this_year: ['2026-01-01', '2027-01-01'],
      last_year: ['2025-01-01', '2026-01-01'],
    };
    for (const name of RANGE_NAMES) expect(resolveRange(name, OCT_ENV), name).toEqual(expected[name]);
    expect(resolveRange('last_month', JAN_ENV)).toEqual(['2025-12-01', '2026-01-01']);
    expect(resolveRange('this_week', JAN_ENV)).toEqual(['2025-12-27', '2026-01-03']);
  });
});
