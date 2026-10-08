/** pickKioskSession (pure): the window edges, back-to-back sessions, re-scans, cancelled sessions, ties. */
import { describe, expect, it } from 'vitest';
import type { AttendanceStatus } from '@ecms/shared';
import { pickKioskSession, type KioskSessionOption } from '../../src/modules/pos/kiosk-session.js';

const day = '2026-10-08T';
/** Cairo is UTC+3 that day: «16:00» = 13:00Z */
const cairo = (hhmm: string) => new Date(`${day}${String(Number(hhmm.slice(0, 2)) - 3).padStart(2, '0')}:${hhmm.slice(3)}:00Z`);
const session = (sessionId: number, start: string, end: string, status: AttendanceStatus | null = null, state = 'scheduled'): KioskSessionOption =>
  ({ sessionId, startsAt: cairo(start), endsAt: cairo(end), state, status });
const pick = (list: KioskSessionOption[], now: string, before = 30) => {
  const p = pickKioskSession(list, cairo(now), before);
  return p.kind === 'none' ? 'none' : `${p.kind}:${p.session.sessionId}`;
};

describe('pickKioskSession', () => {
  const A = session(1, '16:00', '18:00');

  it('the window is [start − before, end)', () => {
    expect(pick([A], '15:29')).toBe('none');
    expect(pick([A], '15:30')).toBe('open:1');
    expect(pick([A], '17:59')).toBe('open:1');
    expect(pick([A], '18:00')).toBe('none');
    expect(pick([A], '15:59', 0)).toBe('none');
    expect(pick([A], '16:00', 0)).toBe('open:1');
    expect(pick([A], '14:00', 120)).toBe('open:1');
  });

  it('absent is still open; present / late / excused are `already`', () => {
    expect(pick([session(1, '16:00', '18:00', 'absent')], '16:30')).toBe('open:1');
    for (const s of ['present', 'late', 'excused'] as const) expect(pick([session(1, '16:00', '18:00', s)], '16:30'), s).toBe('already:1');
  });

  it('back-to-back: the nearest start wins; a re-scan never falls back to the earlier session', () => {
    const B = session(2, '18:00', '20:00');
    expect(pick([A, B], '16:10')).toBe('open:1');
    expect(pick([A, B], '17:50')).toBe('open:2');
    // checked in to B at 17:50, scanned again at 17:52: already (not a late check-in to A)
    expect(pick([A, session(2, '18:00', '20:00', 'present')], '17:52')).toBe('already:2');
    // checked in to A, leaving for B: B
    expect(pick([session(1, '16:00', '18:00', 'present'), B], '17:40')).toBe('open:2');
    // in A since 16:00, scanned again at 16:30 (B not open yet): already
    expect(pick([session(1, '16:00', '18:00', 'present'), B], '16:30')).toBe('already:1');
  });

  it('cancelled sessions are never offered; ties go to the earlier start, then the lower id', () => {
    expect(pick([session(1, '16:00', '18:00', null, 'cancelled')], '16:10')).toBe('none');
    expect(pick([session(1, '16:00', '18:00', null, 'cancelled'), session(2, '16:30', '18:00')], '16:10')).toBe('open:2');
    expect(pick([session(5, '16:00', '18:00'), session(3, '16:00', '18:00')], '16:10')).toBe('open:3');
    expect(pick([session(1, '17:00', '19:00'), session(2, '16:00', '18:00')], '16:30')).toBe('open:2');
  });

  it('no session today: none', () => {
    expect(pick([], '16:00')).toBe('none');
  });
});
