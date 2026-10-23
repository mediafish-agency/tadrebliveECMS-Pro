import type { AttemptEvents } from '@ecms/shared';

/**
 * OWNER: L-T (Phase 9b quiz2, Q2). The quiz taker's anti-cheat COUNTERS (docs/PHASE9-LMS-PLAN.md §8.6): flags for the
 * teacher, never a fail — nothing here blocks, ends or warns about the attempt beyond one polite notice that copy and
 * paste are off. What is counted while an attempt is in progress:
 *   - the page hidden (`visibilitychange`; + the hidden time in ms), the window blurred;
 *   - leaving fullscreen (`fullscreenchange` when the document WAS in fullscreen; the taker never asks for it);
 *   - copy / cut / paste / the context menu inside the quiz area (prevented there; cut counts as a copy);
 *   - another tab of the same attempt (`BroadcastChannel('ecms-attempt-<id>')`: a hello on open; a hello from another
 *     tab counts `otherTab` in both — the one that hears it answers, and the answer counts in the newcomer).
 * The counters travel as DELTAS since the last successful save in AttemptAnswersRequest.events (the autosave sends
 * when only they are pending; the keepalive save on pagehide carries them too): `take()` hands them over, `giveBack()`
 * restores them when the save fails. AttemptCounters and tabMessage are pure (learn-model.spec.ts); AttemptWatch wires
 * them to the page's DOM.
 */
export const ATTEMPT_EVENT_KEYS = ['hidden', 'hiddenMs', 'blur', 'fullscreenExit', 'copy', 'paste', 'contextMenu', 'otherTab'] as const satisfies readonly (keyof AttemptEvents)[];
export type AttemptEventKey = (typeof ATTEMPT_EVENT_KEYS)[number];

/** The API's ceilings per delta (schemas.ts `events`): a larger count waits for the next save. */
const EVENT_MAX: Readonly<Record<AttemptEventKey, number>> = {
  hidden: 100_000, hiddenMs: 86_400_000, blur: 100_000, fullscreenExit: 100_000, copy: 100_000, paste: 100_000, contextMenu: 100_000, otherTab: 100_000,
};

export class AttemptCounters {
  private readonly pending = new Map<AttemptEventKey, number>();
  private hiddenSince: number | null = null;

  /** `n` more of `key` (whole numbers; nothing for 0 or less). */
  add(key: AttemptEventKey, n = 1): void {
    const v = Math.round(n);
    if (!(v > 0)) return;
    this.pending.set(key, (this.pending.get(key) ?? 0) + v);
  }

  /** The page was hidden at `now` (counted once until it shows again). */
  hide(now: number): void {
    if (this.hiddenSince !== null) return;
    this.hiddenSince = now;
    this.add('hidden');
  }

  /** The page shows again at `now`: the time it was hidden is added. */
  show(now: number): void {
    if (this.hiddenSince === null) return;
    this.add('hiddenMs', Math.max(0, now - this.hiddenSince));
    this.hiddenSince = null;
  }

  /** Anything waiting to be sent? */
  get any(): boolean {
    return this.pending.size > 0;
  }

  /**
   * The deltas to send now (null = nothing): they leave the counters (a failed save gives them back). A page still
   * hidden hands over its hidden time so far and keeps counting from `now`.
   */
  take(now: number): AttemptEvents | null {
    if (this.hiddenSince !== null && now > this.hiddenSince) {
      this.add('hiddenMs', now - this.hiddenSince);
      this.hiddenSince = now;
    }
    if (!this.pending.size) return null;
    const out: AttemptEvents = {};
    for (const [k, n] of [...this.pending]) {
      const v = Math.min(EVENT_MAX[k], n);
      out[k] = v;
      if (n > v) this.pending.set(k, n - v);
      else this.pending.delete(k);
    }
    return out;
  }

  /** A save failed: its deltas count again with the next one. */
  giveBack(events: AttemptEvents | null | undefined): void {
    if (!events) return;
    for (const k of ATTEMPT_EVENT_KEYS) this.add(k, events[k] ?? 0);
  }
}

/** A message between the tabs of one attempt. */
export interface AttemptTabMessage {
  kind: 'hello' | 'here';
  tab: string;
}

/**
 * What a tab does with a message on the attempt's channel: `count` = another tab of this attempt (once per tab),
 * `reply` = answer a newcomer's hello (so it counts this tab too). Its own messages and anything else are ignored.
 */
export function tabMessage(data: unknown, self: string, seen: Set<string>): { count: boolean; reply: boolean } {
  const none = { count: false, reply: false };
  if (!data || typeof data !== 'object') return none;
  const m = data as Partial<AttemptTabMessage>;
  if ((m.kind !== 'hello' && m.kind !== 'here') || typeof m.tab !== 'string' || !m.tab || m.tab === self) return none;
  const fresh = !seen.has(m.tab);
  seen.add(m.tab);
  return { count: fresh, reply: m.kind === 'hello' };
}

/** The channel's name for an attempt. */
export const attemptChannelName = (attemptId: number): string => `ecms-attempt-${attemptId}`;

/**
 * The DOM side for one taker page: window blur, fullscreen left, the clipboard and the context menu inside `area`,
 * the other tabs. `active()` = an attempt is in progress (nothing is counted or prevented otherwise). The page tells
 * it about visibility itself (`visibility()`, before it saves) so the save that follows carries the count.
 */
export class AttemptWatch {
  private count = new AttemptCounters();
  /** the attempt the counters belong to (another attempt on the same page starts from zero) */
  private countsFor: number | null = null;
  private readonly tab = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  private readonly seen = new Set<string>();
  private channel: BroadcastChannel | null = null;
  private channelFor: number | null = null;
  private wasFullscreen = typeof document !== 'undefined' && !!document.fullscreenElement;
  private readonly off: (() => void)[] = [];
  private clipboardSeen = false;

  constructor(private readonly o: {
    area: HTMLElement;
    active: () => boolean;
    /** a copy / paste / context menu was prevented (`first` = the first time on this page) */
    onClipboard: (first: boolean) => void;
  }) {}

  /** The counters of the attempt in progress. */
  get counters(): AttemptCounters {
    return this.count;
  }

  start(): void {
    const on = (target: EventTarget, type: string, fn: (e: Event) => void) => {
      target.addEventListener(type, fn);
      this.off.push(() => target.removeEventListener(type, fn));
    };
    on(window, 'blur', () => this.note('blur'));
    on(document, 'fullscreenchange', () => {
      const now = !!document.fullscreenElement;
      if (this.wasFullscreen && !now) this.note('fullscreenExit');
      this.wasFullscreen = now;
    });
    const clip = (key: AttemptEventKey) => (e: Event) => {
      if (!this.o.active()) return;
      e.preventDefault();
      this.count.add(key);
      const first = !this.clipboardSeen;
      this.clipboardSeen = true;
      this.o.onClipboard(first);
    };
    on(this.o.area, 'copy', clip('copy'));
    on(this.o.area, 'cut', clip('copy'));
    on(this.o.area, 'paste', clip('paste'));
    on(this.o.area, 'contextmenu', clip('contextMenu'));
  }

  /** The page hid (true) or showed again (false). */
  visibility(hidden: boolean, now = Date.now()): void {
    if (!this.o.active()) return;
    if (hidden) this.count.hide(now);
    else this.count.show(now);
  }

  /** Join the channel of an attempt in progress (a hello to the tabs already there); another attempt leaves the last. */
  join(attemptId: number): void {
    if (this.countsFor !== attemptId) {
      if (this.countsFor !== null) this.count = new AttemptCounters();
      this.countsFor = attemptId;
    }
    if (this.channelFor === attemptId) return;
    this.leave();
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(attemptChannelName(attemptId));
    ch.onmessage = (e: MessageEvent) => {
      const r = tabMessage(e.data, this.tab, this.seen);
      if (r.count && this.o.active()) this.count.add('otherTab');
      if (r.reply) this.post(ch, 'here');
    };
    this.channel = ch;
    this.channelFor = attemptId;
    this.post(ch, 'hello');
  }

  /** Leave the attempt's channel (the attempt ended, the page goes). */
  leave(): void {
    this.channel?.close();
    this.channel = null;
    this.channelFor = null;
    this.seen.clear();
  }

  stop(): void {
    this.leave();
    for (const f of this.off.splice(0)) f();
  }

  private note(key: AttemptEventKey): void {
    if (this.o.active()) this.count.add(key);
  }

  private post(ch: BroadcastChannel, kind: AttemptTabMessage['kind']): void {
    try {
      ch.postMessage({ kind, tab: this.tab } satisfies AttemptTabMessage);
    } catch {
      /* a closed channel */
    }
  }
}
