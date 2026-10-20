/**
 * The order poller of the payment pages (docs/CART-PAYMENTS-PLAN.md §C «Polling»): it asks «is it settled?» on a
 * schedule — every 5 s for 2 min, then every 10 s up to 10 min, then every 30 s up to 30 min, then it stops and the page
 * shows a manual «تحديث الحالة» — and the Pay-at-Fawry reference page every 30 s until the reference expires. It never
 * runs two polls at once (the next wait starts when the answer is in), and it pauses while the tab is hidden: back on the
 * tab it polls at once, then carries on with the schedule (the elapsed time counts from the start). A failed poll is
 * just a poll that did not settle. Pure (timers, clock and visibility are injected), unit-tested in order-poller.spec.ts.
 */

/** The delay before the next poll, from the time since start (and the clock), or null = stop (manual from here). */
export type PollSchedule = (elapsedMs: number, nowMs: number) => number | null;

const SEC = 1000;
const MIN = 60 * SEC;

/** Card (3DS), wallet, myFawry and the result page: 5 s → 2 min, 10 s → 10 min, 30 s → 30 min, then manual. */
export const PAYMENT_SCHEDULE: PollSchedule = (t) => (t < 2 * MIN ? 5 * SEC : t < 10 * MIN ? 10 * SEC : t < 30 * MIN ? 30 * SEC : null);

/** The reference page: every 30 s until the reference expires (without an expiry: for 2 h), then manual. */
export function referenceSchedule(expiresAtMs: number | null): PollSchedule {
  return (t, now) => ((expiresAtMs === null ? t < 120 * MIN : now < expiresAtMs) ? 30 * SEC : null);
}

/**
 *  - idle     not started
 *  - waiting  a timer runs until the next poll
 *  - polling  a poll is in flight
 *  - paused   the tab is hidden (no timer)
 *  - manual   the schedule is over: the page offers «تحديث الحالة» (pollNow restarts it)
 *  - done     a poll said the order is settled
 *  - stopped  the page stopped it (destroyed, left)
 */
export type PollerState = 'idle' | 'waiting' | 'polling' | 'paused' | 'manual' | 'done' | 'stopped';

export interface PollerDeps {
  /** one poll; true = settled (the poller stops). A throw counts as not settled. */
  poll: () => Promise<boolean>;
  schedule?: PollSchedule;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** `document.hidden` */
  isHidden?: () => boolean;
  /** subscribe to `visibilitychange`; answers the unsubscribe */
  onVisibility?: (cb: () => void) => () => void;
  onState?: (s: PollerState) => void;
}

export class OrderPoller {
  private readonly schedule: PollSchedule;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly isHidden: () => boolean;
  private timer: unknown = null;
  private startedAt = 0;
  private inflight = false;
  private current: PollerState = 'idle';
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: PollerDeps) {
    this.schedule = deps.schedule ?? PAYMENT_SCHEDULE;
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.isHidden = deps.isHidden ?? (() => false);
  }

  get state(): PollerState {
    return this.current;
  }

  /** A fresh schedule from now: the first poll at once (`immediate`) or after the first delay. */
  start(opts: { immediate?: boolean } = {}): void {
    this.clear();
    // a poller stopped or done earlier (a new attempt on the same page) starts over
    if (this.current === 'done' || this.current === 'stopped') this.current = 'idle';
    this.startedAt = this.now();
    this.unsubscribe ??= this.deps.onVisibility?.(() => this.visibilityChanged()) ?? null;
    if (opts.immediate) void this.tick();
    else this.next();
  }

  /** «تحديث الحالة»: poll now; when the schedule was over, it starts again from here. */
  async pollNow(): Promise<boolean> {
    if (this.current === 'done' || this.current === 'stopped') return this.current === 'done';
    if (this.current === 'manual' || this.current === 'idle') this.startedAt = this.now();
    this.clear();
    return this.tick();
  }

  /** Stop for good (the page is destroyed or leaves). */
  stop(): void {
    this.clear();
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.current !== 'done') this.set('stopped');
  }

  private async tick(): Promise<boolean> {
    if (this.current === 'done' || this.current === 'stopped') return this.current === 'done';
    if (this.inflight) return false;
    if (this.isHidden()) {
      this.set('paused');
      return false;
    }
    this.inflight = true;
    this.set('polling');
    let settled = false;
    try {
      settled = await this.deps.poll();
    } catch {
      settled = false;
    } finally {
      this.inflight = false;
    }
    if ((this.current as PollerState) === 'stopped') return settled;
    if (settled) {
      this.set('done');
      this.unsubscribe?.();
      this.unsubscribe = null;
      return true;
    }
    this.next();
    return false;
  }

  private next(): void {
    if (this.current === 'done' || this.current === 'stopped') return;
    const delay = this.schedule(this.now() - this.startedAt, this.now());
    if (delay === null) {
      this.set('manual');
      return;
    }
    if (this.isHidden()) {
      this.set('paused');
      return;
    }
    this.set('waiting');
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.tick();
    }, delay);
  }

  private visibilityChanged(): void {
    if (this.isHidden()) {
      if (this.current === 'waiting') {
        this.clear();
        this.set('paused');
      }
      return;
    }
    if (this.current === 'paused') void this.tick();
  }

  private clear(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private set(s: PollerState): void {
    if (s === this.current) return;
    this.current = s;
    this.deps.onState?.(s);
  }
}
