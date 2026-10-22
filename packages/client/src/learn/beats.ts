/**
 * OWNER: player-embeds (Phase 9b, W4). The player's side of the playback session (docs/PHASE9-LMS-PLAN.md §4.5, §6.2–
 * §6.4; @ecms/shared learning/playback.ts PlayBeat / PlayBeatAnswer): what a beat carries, when one is due, and how
 * the API's answers and refusals map to the player's stop. Pure.
 *  - a beat every `heartbeatSec` (30 s) and at once on seeking (the key route's window follows the last beat's
 *    position: §6.3 rule 4), seeked, pause, play and the page hidden / shown — the event beats coalesced while one is
 *    in flight (the latest position wins);
 *  - the session lives ≤ 6 h (`expiresAt`): a minute before, the player starts a new one transparently (a new
 *    watermark code); an `expired` answer (no beat for 75 s: a sleeping laptop) does the same once;
 *  - `taken_over` / `revoked` / `limit` / `tamper` stop the player with their message.
 */
import { LEARNING_ERRORS, type PlayBeat, type PlayBeatAnswer, type PlayStopReason, type LrnRendition } from '@ecms/shared';

export type BeatEvent = keyof PlayBeat['events'];

/** What happened since the last beat (bytes for the egress estimate, the tamper / devtools counters). */
export class BeatLedger {
  private bytes = 0;
  private events: PlayBeat['events'] = {};

  addBytes(n: number): void {
    if (Number.isFinite(n) && n > 0) this.bytes += Math.round(n);
  }

  event(kind: BeatEvent): void {
    this.events[kind] = (this.events[kind] ?? 0) + 1;
  }

  /** The counters of one beat (and a fresh start); `restore` puts them back when the beat failed to leave. */
  take(): { bytes: number; events: PlayBeat['events']; restore: () => void } {
    const out = { bytes: this.bytes, events: this.events };
    this.bytes = 0;
    this.events = {};
    return {
      ...out,
      restore: () => {
        this.bytes += out.bytes;
        for (const [k, v] of Object.entries(out.events) as [BeatEvent, number][]) this.events[k] = (this.events[k] ?? 0) + v;
      },
    };
  }

  get pending(): boolean {
    return this.bytes > 0 || Object.keys(this.events).length > 0;
  }
}

export interface BeatReading {
  pos: number;
  playing: boolean;
  level: LrnRendition | null;
  buffered: number;
  visible: boolean;
  fullscreen: boolean;
}

/** One beat's body. */
export function beatBody(r: BeatReading, taken: { bytes: number; events: PlayBeat['events'] }): PlayBeat {
  return {
    pos: Math.max(0, Math.round(r.pos * 10) / 10),
    playing: r.playing,
    level: r.level,
    bytes: taken.bytes,
    buffered: Math.max(0, Math.round(r.buffered * 10) / 10),
    visible: r.visible,
    fullscreen: r.fullscreen,
    events: taken.events,
  };
}

/** Why the player stops — the API's reasons plus the player's own. */
export type LrnStopReason = PlayStopReason | 'network' | 'unsupported';

/** A beat's answer → the stop it asks for (null: keep playing). */
export function stopOfAnswer(a: PlayBeatAnswer | null | undefined): PlayStopReason | null {
  if (!a || typeof a !== 'object' || !('stop' in a)) return null;
  const s = (a as { stop?: unknown }).stop;
  return s === 'taken_over' || s === 'revoked' || s === 'expired' || s === 'limit' || s === 'tamper' ? s : null;
}

/** A refusal of a beat or a key (`learn_*` code) → the stop it means (null: not a session's end). */
export function stopOfCode(code: string | null | undefined): PlayStopReason | null {
  switch (code) {
    case 'learn_play_taken_over':
      return 'taken_over';
    case 'learn_play_revoked':
    case 'learn_session_ended':
      return 'revoked';
    case 'learn_play_expired':
      return 'expired';
    case 'learn_views_used':
      return 'limit';
    default:
      return null;
  }
}

/** The `code` of an API error body (hls.js hands the key's answer as text). */
export function codeOfBody(text: unknown): string | null {
  if (typeof text !== 'string' || !text.startsWith('{')) return null;
  try {
    const c = (JSON.parse(text) as { code?: unknown }).code;
    return typeof c === 'string' && c in LEARNING_ERRORS ? c : null;
  } catch {
    return null;
  }
}

/** Is it time to start the next session (a minute before the 6-hour end)? */
export function renewDue(expiresAt: string, now: number, marginMs = 60_000): boolean {
  const end = Date.parse(expiresAt);
  return Number.isFinite(end) && now >= end - marginMs;
}

/** An `expired` answer restarts the session at most this often (else the player says the session ended). */
export const RESTART_WINDOW_MS = 10 * 60_000;
export const RESTARTS_PER_WINDOW = 3;

/** Whether one more transparent restart is allowed (the times of the earlier ones). */
export function restartAllowed(earlier: readonly number[], now: number): boolean {
  return earlier.filter((t) => now - t < RESTART_WINDOW_MS).length < RESTARTS_PER_WINDOW;
}
