/**
 * The self check-in's session choice (pure). Of the student's own sessions today, those open for check-in now — not
 * cancelled, now within [start − selfCheckinBeforeMin, end) — the one whose start is nearest now; when the student has
 * not checked in to it yet (no mark, or `absent`) that is the pick. When they have, an unmarked open session starting
 * after it is taken instead (back-to-back sessions); otherwise `already`, with the nearest (the kiosk answers an excused
 * mark on it with the reason `excused`). So at 17:50 a student
 * leaving the 16:00 session gets the 18:00 one, and a second scan at 17:52 is `already` — never a late check-in to the
 * 16:00 session they skipped. Ties: the earlier start, then the lower id.
 */
import type { AttendanceStatus } from '@ecms/shared';

export interface KioskSessionOption {
  sessionId: number;
  startsAt: Date;
  endsAt: Date;
  state: string;
  /** the student's mark on it (null = none) */
  status: AttendanceStatus | null;
}

export type KioskPick<T extends KioskSessionOption> =
  | { kind: 'open'; session: T }
  | { kind: 'already'; session: T }
  | { kind: 'none' };

/** May the student still check in to it (no mark, or marked absent)? */
const unmarked = (s: KioskSessionOption): boolean => s.status === null || s.status === 'absent';

export function pickKioskSession<T extends KioskSessionOption>(list: readonly T[], now: Date, beforeMin: number): KioskPick<T> {
  const t = now.getTime();
  const open = list
    .filter((s) => s.state !== 'cancelled' && t >= s.startsAt.getTime() - beforeMin * 60_000 && t < s.endsAt.getTime())
    .sort((a, b) => Math.abs(a.startsAt.getTime() - t) - Math.abs(b.startsAt.getTime() - t)
      || a.startsAt.getTime() - b.startsAt.getTime() || a.sessionId - b.sessionId);
  const nearest = open[0];
  if (!nearest) return { kind: 'none' };
  if (unmarked(nearest)) return { kind: 'open', session: nearest };
  const next = open.find((s) => unmarked(s) && s.startsAt.getTime() > nearest.startsAt.getTime());
  return next ? { kind: 'open', session: next } : { kind: 'already', session: nearest };
}
