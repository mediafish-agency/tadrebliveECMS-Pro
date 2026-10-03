import { DestroyRef, inject, signal, type Signal } from '@angular/core';
import type { SessionCard } from '@ecms/shared';

export type SessionPhase = 'upcoming' | 'live' | 'done' | 'cancelled';

export interface CairoNow {
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm (24h) */
  time: string;
}

const CAIRO_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function cairoNow(at: Date = new Date()): CairoNow {
  const p = Object.fromEntries(CAIRO_FMT.formatToParts(at).map((x) => [x.type, x.value])) as Record<string, string>;
  return { date: `${p['year']}-${p['month']}-${p['day']}`, time: `${p['hour']}:${p['minute']}` };
}

/** جاية / شغالة دلوقتي / خلصت — from the session's date and times in Cairo time. */
export function sessionPhase(s: Pick<SessionCard, 'date' | 'startTime' | 'endTime' | 'state'>, now: CairoNow): SessionPhase {
  if (s.state === 'cancelled') return 'cancelled';
  if (s.date < now.date) return 'done';
  if (s.date > now.date) return 'upcoming';
  const start = s.startTime.slice(0, 5);
  const end = s.endTime.slice(0, 5);
  if (now.time < start) return 'upcoming';
  if (now.time < end) return 'live';
  return 'done';
}

/** A signal with Cairo "now", refreshed every 30 s while the calling component lives. */
export function injectCairoClock(): Signal<CairoNow> {
  const now = signal(cairoNow());
  const timer = setInterval(() => now.set(cairoNow()), 30_000);
  inject(DestroyRef).onDestroy(() => clearInterval(timer));
  return now.asReadonly();
}

export const PHASE_ICON: Record<SessionPhase, string> = { upcoming: 'schedule', live: 'radio_button_checked', done: 'task_alt', cancelled: 'event_busy' };
