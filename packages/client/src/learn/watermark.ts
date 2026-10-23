/**
 * OWNER: player-embeds (Phase 9b, W4). The moving watermark of protected video (docs/PHASE9-LMS-PLAN.md §6.5;
 * LEARNING_PLAYBACK.watermark): the account's lines (the API's: the first name and the student code — never the phone),
 * the session code (`wm_code`, searchable by staff) and the time (HH:MM, Cairo), 2–3 short lines, white with a dark
 * outline at the center's opacity (0.12–0.35). It jumps to a new random place every 8–15 s — a seeded PRNG (the
 * session's seed), never the same corner twice — and every 2–4 minutes flashes in the CENTER at 0.5 opacity for 1.5 s
 * (hard to crop out). Pure: the player applies the states this schedule hands it.
 */
import { LEARNING_PLAYBACK, mulberry32 } from '@ecms/shared';

const W = LEARNING_PLAYBACK.watermark;

/** One placement: the overlay's top-left as fractions (0–1) of the room the picture leaves it, and how it shows. */
export interface WatermarkState {
  /** 0–1 of (picture width − overlay width) */
  x: number;
  /** 0–1 of (picture height − overlay height) */
  y: number;
  /** the corner region (0 top-start, 1 top-end, 2 bottom-start, 3 bottom-end; 4 the centred flash) */
  region: 0 | 1 | 2 | 3 | 4;
  opacity: number;
  flash: boolean;
  /** ms from the schedule's start when this state ends */
  until: number;
}

/** The center's opacity, kept inside the allowed band. */
export const clampOpacity = (o: number | null | undefined): number =>
  Math.min(W.opacityMax, Math.max(W.opacityMin, typeof o === 'number' && Number.isFinite(o) ? o : W.opacityDefault));

/**
 * The schedule of one session: `at(ms)` gives the state at that time since the start (deterministic for a seed, so a
 * spec — and staff reviewing a leak — can replay it). States are generated lazily and kept.
 */
export class WatermarkMotion {
  private readonly rnd: () => number;
  private readonly states: WatermarkState[] = [];
  private nextFlashAt: number;
  private readonly opacity: number;

  constructor(seed: number, opacity?: number | null) {
    this.rnd = mulberry32(seed >>> 0 || 1);
    this.opacity = clampOpacity(opacity);
    this.nextFlashAt = this.between(W.flashEveryMinSec, W.flashEveryMaxSec) * 1000;
  }

  private between(min: number, max: number): number {
    return min + this.rnd() * (max - min);
  }

  private grow(): void {
    const last = this.states.at(-1);
    const start = last?.until ?? 0;
    // the flash is due: 1.5 s in the centre at 0.5
    if (start >= this.nextFlashAt && last?.region !== 4) {
      this.states.push({ x: 0.5, y: 0.5, region: 4, opacity: W.flashOpacity, flash: true, until: start + W.flashSec * 1000 });
      this.nextFlashAt = start + this.between(W.flashEveryMinSec, W.flashEveryMaxSec) * 1000;
      return;
    }
    // a corner region other than the last placement's (the flash does not count)
    const prev = [...this.states].reverse().find((s) => s.region !== 4)?.region;
    let region = Math.floor(this.rnd() * 4) as 0 | 1 | 2 | 3;
    if (region === prev) region = ((region + 1 + Math.floor(this.rnd() * 3)) % 4) as 0 | 1 | 2 | 3;
    const col = region % 2;
    const row = region >= 2 ? 1 : 0;
    // inside its half, never on the exact edge (the picture's edges are where a crop would cut)
    const x = 0.04 + col * 0.5 + this.rnd() * 0.42;
    const y = 0.04 + row * 0.5 + this.rnd() * 0.42;
    const stay = this.between(W.moveMinSec, W.moveMaxSec) * 1000;
    this.states.push({ x, y, region, opacity: this.opacity, flash: false, until: start + stay });
  }

  /** The state at `ms` since the start. */
  at(ms: number): WatermarkState {
    const t = Math.max(0, ms);
    if (!this.states.length) this.grow();
    while (this.states.at(-1)!.until <= t) this.grow();
    // states are sorted by `until`: a binary search
    let lo = 0;
    let hi = this.states.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.states[mid]!.until <= t) lo = mid + 1;
      else hi = mid;
    }
    return this.states[lo]!;
  }
}

/** HH:MM in Cairo (Western digits), the watermark's clock. */
export function watermarkClock(now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  } catch {
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
}

/**
 * The overlay's text: the API's lines (video-core: `['<first name> · <student code>', '<session code> · {time}']`; a
 * staff preview `['<member name>', '<code> · {time}']`), each literal `{time}` replaced by the Cairo HH:MM (Western
 * digits), live. At most 3 lines of ≤ 48 characters (never more than the screen needs). Lines without `{time}` get
 * «<session code> · HH:MM» added (the code and the time are what identify a leak).
 */
export function watermarkLines(w: { lines: readonly string[]; code: string }, now: Date): string[] {
  const time = watermarkClock(now);
  const raw = w.lines.map((l) => String(l)).slice(0, 3);
  const timed = raw.some((l) => l.includes('{time}'));
  const own = raw.map((l) => l.replaceAll('{time}', time).replace(/\s+/g, ' ').trim().slice(0, 48)).filter(Boolean);
  if (timed) return own;
  const code = String(w.code).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  return [...own.slice(0, 2), `${code} · ${time}`];
}
