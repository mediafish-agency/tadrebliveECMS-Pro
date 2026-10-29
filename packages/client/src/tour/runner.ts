/**
 * «الجولة الإرشادية»: the tour runner — a framework-free state machine (start, next, prev, skip, finish, pause,
 * resume) over already-translated steps. Everything that touches the page goes through a TourHost (dom-host.ts in the
 * browser, a fake in runner.spec.ts):
 *  - a step's target is the first visible element of its `anchors`, waited for up to `anchorWaitMs` (a task tour waits
 *    longer: its next page may still be loading); a step whose target never shows is skipped; no anchors = a centered
 *    card;
 *  - `before` actions run first (open the phone drawer, a menu group, a tab…);
 *  - a task step («أرني كيف») advances on the user's own action (`advanceOn`): a click in the target, an address, or
 *    a test id becoming visible. Leaving the path (an address where neither the advance nor the step's target is)
 *    pauses the tour (the «استكمال الجولة» chip); a screen tour simply closes when the address changes.
 */
import { tourPathMatches, type TourAdvance, type TourBeforeAction, type TourPlacement } from '@ecms/shared';

export interface RunStep {
  id: string;
  anchors: readonly string[];
  /** translated */
  title: string;
  text: string;
  placement?: TourPlacement;
  /** no anchor shows: a centered card instead of skipping the step */
  orCenter?: boolean;
  before?: readonly TourBeforeAction[];
  advanceOn?: TourAdvance;
  /** a task step's page: «استكمال الجولة» goes back there first */
  at?: string;
  /** a one-step card with its own buttons (an invitation, a notice): `primary` finishes, `secondary` skips */
  cta?: { primary: string; secondary?: string };
  /** the card's data-testid instead of `tour-card` */
  testid?: string;
}

/**
 * How a run ended: `done` («إنهاء» on the last step, or a task's last action), `skipped` («تخطي الجولة», Esc), `never`
 * («عدم إظهار الجولات تلقائيًا»), `closed` (the address changed under a screen tour, a paused task closed, a new tour
 * replaced it), `empty` (no step could be shown at all: nothing to record).
 */
export type TourEndReason = 'done' | 'skipped' | 'never' | 'closed' | 'empty';

export interface StepView<T> {
  step: RunStep;
  index: number;
  total: number;
  target: T | null;
  /** a task step: the page stays usable (no click blocker), no «التالي» */
  task: boolean;
  first: boolean;
  last: boolean;
}

/** The page side of a run. */
export interface TourHost<T> {
  /** the first visible element of `ids`, waiting up to `timeoutMs`; null = none came (or `signal` aborted) */
  waitFor(ids: readonly string[], timeoutMs: number, signal: AbortSignal): Promise<T | null>;
  before(action: TourBeforeAction, signal: AbortSignal): Promise<void>;
  render(view: StepView<T>): void;
  renderPaused(): void;
  clear(): void;
  /** calls `cb` once on a click inside `target`; returns the unsubscribe */
  onClick(target: T, cb: () => void): () => void;
  /** calls `cb` once when the test id is visible; returns the unsubscribe */
  onVisible(id: string, cb: () => void): () => void;
  /** the current address (path + query) */
  url(): string;
  /** goes to an address (resume of a paused task) */
  navigate?(url: string): Promise<void> | void;
}

export interface TourRunOptions {
  anchorWaitMs: number;
  /** a task tour's wait (its next page may still be loading) */
  taskWaitMs?: number;
  onEnd(reason: TourEndReason, index: number): void;
  onStep?(index: number): void;
  onPause?(): void;
}

export type TourRunState = 'idle' | 'running' | 'paused' | 'ended';

export class TourRunner<T> {
  state: TourRunState = 'idle';
  /** the step on screen (-1 before the first) */
  index = -1;
  private gen = 0;
  private shown = false;
  /** a step is on its way (before actions, waiting for its target): an address change is that step's business */
  private showing = false;
  private watchers: (() => void)[] = [];
  private ac: AbortController | null = null;
  private readonly task: boolean;

  constructor(private readonly host: TourHost<T>, readonly steps: readonly RunStep[], private readonly opts: TourRunOptions) {
    this.task = steps.some((s) => !!s.advanceOn);
  }

  get step(): RunStep | null {
    return this.steps[this.index] ?? null;
  }

  /** a task tour («أرني كيف») */
  get isTask(): boolean {
    return this.task;
  }

  start(at = 0): Promise<void> {
    return this.show(at, 1);
  }

  next(): Promise<void> {
    // «التالي» pressed again while the next step waits for its target (up to anchorWaitMs) or runs its `before`
    // actions: that step is already on its way — starting it over would restart the wait at every press
    if (this.state !== 'running' || this.showing) return Promise.resolve();
    if (this.index >= this.steps.length - 1) {
      this.end('done');
      return Promise.resolve();
    }
    return this.show(this.index + 1, 1);
  }

  prev(): Promise<void> {
    if (this.state !== 'running' || this.index <= 0) return Promise.resolve();
    return this.show(this.index - 1, -1);
  }

  /** «إنهاء» on the last step */
  finish(): void {
    this.end('done');
  }

  skip(): void {
    this.end('skipped');
  }

  never(): void {
    this.end('never');
  }

  close(): void {
    this.end('closed');
  }

  pause(): void {
    if (this.state !== 'running') return;
    this.cancel();
    this.state = 'paused';
    this.host.clear();
    this.host.renderPaused();
    this.opts.onPause?.();
  }

  async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    const at = this.step?.at;
    if (at && this.host.navigate && !tourPathMatches(at, this.host.url())) await this.host.navigate(at);
    this.state = 'running';
    await this.show(Math.max(0, this.index), 1);
  }

  /**
   * The address changed. A screen tour closes; a task tour advances (`route:`), or keeps the step when its target is
   * on the new page, or pauses («استكمال الجولة»).
   */
  async routeChanged(url: string): Promise<void> {
    if (this.state !== 'running') return;
    if (!this.task) return this.close();
    if (this.showing) return;
    const step = this.step;
    if (!step) return;
    if (step.advanceOn?.startsWith('route:') && tourPathMatches(step.advanceOn.slice(6), url)) return this.next();
    if (!step.anchors.length) return;
    const gen = ++this.gen;
    this.cancel();
    this.ac = new AbortController();
    const target = await this.host.waitFor(step.anchors, this.taskWait(), this.ac.signal);
    if (gen !== this.gen || this.state !== 'running') return;
    if (target) this.present(this.index, target);
    else this.pause();
  }

  /** ends without a callback (the host is going away) */
  destroy(): void {
    this.cancel();
    if (this.state !== 'ended') this.host.clear();
    this.state = 'ended';
  }

  private taskWait(): number {
    return this.task ? (this.opts.taskWaitMs ?? this.opts.anchorWaitMs) : this.opts.anchorWaitMs;
  }

  private async show(i: number, dir: 1 | -1): Promise<void> {
    if (this.state === 'ended') return;
    const gen = ++this.gen;
    this.cancel();
    const ac = new AbortController();
    this.ac = ac;
    this.state = 'running';
    const from = this.index;
    this.showing = true;
    for (let j = i; j >= 0 && j < this.steps.length; j += dir) {
      const s = this.steps[j]!;
      // a step of another page (`at`) is not this page's: skipped at once (a task tour that took another path)
      if (s.at && !tourPathMatches(s.at, this.host.url())) continue;
      for (const b of s.before ?? []) {
        await this.host.before(b, ac.signal);
        if (gen !== this.gen) return;
      }
      let target: T | null = null;
      if (s.anchors.length) {
        target = await this.host.waitFor(s.anchors, this.taskWait(), ac.signal);
        if (gen !== this.gen) return;
        if (!target && !s.orCenter) continue; // its target never showed: skipped
      }
      this.present(j, target);
      return;
    }
    if (gen !== this.gen) return;
    this.showing = false;
    if (dir > 0) this.end(this.shown ? 'done' : 'empty');
    else if (from >= 0) await this.show(from, 1); // nothing before it any more: stay
  }

  private present(j: number, target: T | null): void {
    const s = this.steps[j]!;
    this.index = j;
    this.shown = true;
    this.showing = false;
    this.unwatch();
    this.host.render({ step: s, index: j, total: this.steps.length, target, task: !!s.advanceOn, first: j === 0, last: j === this.steps.length - 1 });
    this.opts.onStep?.(j);
    const adv = s.advanceOn;
    if (!adv) return;
    const go = () => {
      if (this.state === 'running' && this.index === j) void this.next();
    };
    if (adv === 'click') {
      if (target) this.watchers.push(this.host.onClick(target, go));
    } else if (adv.startsWith('visible:')) {
      this.watchers.push(this.host.onVisible(adv.slice(8), go));
    } else if (adv.startsWith('route:') && tourPathMatches(adv.slice(6), this.host.url())) {
      // already there (e.g. the step that asks to open a page that is open)
      queueMicrotask(go);
    }
  }

  private unwatch(): void {
    for (const w of this.watchers.splice(0)) w();
  }

  private cancel(): void {
    this.unwatch();
    this.ac?.abort();
    this.ac = null;
    this.showing = false;
  }

  private end(reason: TourEndReason): void {
    if (this.state === 'ended') return;
    this.cancel();
    this.gen++;
    this.state = 'ended';
    this.host.clear();
    this.opts.onEnd(reason, this.index);
  }
}
