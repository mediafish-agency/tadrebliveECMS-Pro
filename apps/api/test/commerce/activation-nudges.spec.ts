/**
 * The getting-started messages' rules (commerce/lifecycle/activation-nudges.ts, pure): no student a day after the
 * center's creation → activation_students; students but no attendance after two days → activation_attendance; each once,
 * 48 h apart; nothing once attendance was taken, on stale activity, in the trial's last day or at night.
 */
import { describe, expect, it } from 'vitest';
import { dueNudge, inSendingHours, type NudgeFacts } from '../../src/commerce/lifecycle/activation-nudges.js';

const NOW = new Date('2026-11-03T10:00:00Z'); // 12:00 Cairo
const hoursAgo = (h: number): Date => new Date(NOW.getTime() - h * 3_600_000);
const facts = (o: Partial<NudgeFacts> = {}): NudgeFacts => ({
  createdAt: hoursAgo(30), trialEndsAt: '2026-11-14', firstStudentAt: null, firstAttendanceAt: null, computedAt: hoursAgo(1), sent: [], ...o,
});

describe('dueNudge', () => {
  it('no student: nothing in the first day, then activation_students once', () => {
    expect(dueNudge(facts({ createdAt: hoursAgo(23) }), NOW)).toBeNull();
    expect(dueNudge(facts({ createdAt: hoursAgo(24) }), NOW)).toBe('activation_students');
    expect(dueNudge(facts({ createdAt: hoursAgo(200), sent: [{ template: 'activation_students', at: hoursAgo(170) }] }), NOW)).toBeNull();
  });

  it('students, no attendance: after two days and a day after the first student', () => {
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(25), createdAt: hoursAgo(47) }), NOW)).toBeNull();
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(23), createdAt: hoursAgo(72) }), NOW)).toBeNull();
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(25), createdAt: hoursAgo(48) }), NOW)).toBe('activation_attendance');
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(90), createdAt: hoursAgo(100), sent: [{ template: 'activation_attendance', at: hoursAgo(60) }] }), NOW)).toBeNull();
  });

  it('the second message waits 48 h after the first', () => {
    const first = (h: number) => [{ template: 'activation_students' as const, at: hoursAgo(h) }];
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(30), createdAt: hoursAgo(72), sent: first(47) }), NOW)).toBeNull();
    expect(dueNudge(facts({ firstStudentAt: hoursAgo(30), createdAt: hoursAgo(72), sent: first(48) }), NOW)).toBe('activation_attendance');
  });

  it('nothing once attendance was taken, on stale activity, or in the trial\'s last day', () => {
    expect(dueNudge(facts({ firstAttendanceAt: hoursAgo(2) }), NOW)).toBeNull();
    expect(dueNudge(facts({ computedAt: hoursAgo(4) }), NOW)).toBeNull();
    expect(dueNudge(facts({ trialEndsAt: '2026-11-04' }), NOW)).toBeNull();
    expect(dueNudge(facts({ trialEndsAt: '2026-11-05' }), NOW)).toBe('activation_students');
  });
});

describe('inSendingHours', () => {
  it('10:00 to 20:00 in Cairo (UTC+2 in November)', () => {
    expect(inSendingHours(new Date('2026-11-03T07:59:00Z'))).toBe(false);
    expect(inSendingHours(new Date('2026-11-03T08:00:00Z'))).toBe(true);
    expect(inSendingHours(new Date('2026-11-03T17:59:00Z'))).toBe(true);
    expect(inSendingHours(new Date('2026-11-03T18:00:00Z'))).toBe(false);
  });
});
