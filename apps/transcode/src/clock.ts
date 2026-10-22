/**
 * The time rules (docs/PHASE9-LMS-PLAN.md §5.6 «Time window»): full speed inside the off-peak window (default
 * 23:00–08:00 Africa/Cairo, DST included), by day a duty cycle — `dayDuty` of every DUTY_PERIOD_MS runs, the rest is a
 * SIGSTOP (0.5 = 60 s encode, 60 s stopped; 0 = off-peak only). Pure.
 */

export const DUTY_PERIOD_MS = 120_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Minutes since local midnight in `tz` (0–1439). */
export function localMinutes(nowMs: number, tz: string): number {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatters.set(tz, f);
  }
  const parts = f.formatToParts(new Date(nowMs));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}

const hhmm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Is `nowMs` inside [from, to) local time? A window whose `from` is after its `to` spans midnight; from = to is all day. */
export function inOffPeak(nowMs: number, w: { from: string; to: string; tz: string }): boolean {
  const m = localMinutes(nowMs, w.tz);
  const from = hhmm(w.from);
  const to = hhmm(w.to);
  if (from === to) return true;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/** The duty cycle's phase at `nowMs` (wall-clock aligned, so every tick agrees): 'run' or 'stop'. */
export function dutyPhase(nowMs: number, duty: number, periodMs = DUTY_PERIOD_MS): 'run' | 'stop' {
  if (duty >= 1) return 'run';
  if (duty <= 0) return 'stop';
  return nowMs % periodMs < duty * periodMs ? 'run' : 'stop';
}
