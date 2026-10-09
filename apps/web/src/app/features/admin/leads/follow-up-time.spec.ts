import { describe, expect, it } from 'vitest';
import { cairoLocalToIso, cairoOffsetMinutes, isoToCairoLocal } from './follow-up-time';

describe('follow-up appointments: Cairo wall time ↔ ISO', () => {
  it('Cairo is UTC+3 in summer time and UTC+2 in winter', () => {
    expect(cairoOffsetMinutes(new Date('2026-07-01T12:00:00Z'))).toBe(180);
    expect(cairoOffsetMinutes(new Date('2026-12-01T12:00:00Z'))).toBe(120);
  });

  it('a date and time typed in Cairo becomes the right instant, both sides of the change-over', () => {
    expect(cairoLocalToIso('2026-10-09', '10:00')).toBe('2026-10-09T07:00:00.000Z');
    expect(cairoLocalToIso('2026-12-01', '16:30')).toBe('2026-12-01T14:30:00.000Z');
  });

  it('missing or malformed parts give null', () => {
    expect(cairoLocalToIso(null, '10:00')).toBeNull();
    expect(cairoLocalToIso('2026-10-09', null)).toBeNull();
    expect(cairoLocalToIso('09/10/2026', '10:00')).toBeNull();
    expect(cairoLocalToIso('2026-10-09', '10')).toBeNull();
  });

  it('round trip', () => {
    for (const [d, t] of [['2026-10-09', '10:00'], ['2026-12-31', '23:45'], ['2026-04-01', '00:15']] as const) {
      expect(isoToCairoLocal(cairoLocalToIso(d, t))).toEqual({ date: d, time: t });
    }
    expect(isoToCairoLocal('2026-10-09T21:30:00Z')).toEqual({ date: '2026-10-10', time: '00:30' });
    expect(isoToCairoLocal(null)).toBeNull();
    expect(isoToCairoLocal('x')).toBeNull();
  });
});
