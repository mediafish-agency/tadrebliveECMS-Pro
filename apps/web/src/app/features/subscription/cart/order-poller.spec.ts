import { describe, expect, it } from 'vitest';
import { OrderPoller, PAYMENT_SCHEDULE, referenceSchedule, type PollerDeps, type PollerState } from './order-poller';

const SEC = 1000;
const MIN = 60 * SEC;

/** A hand-driven clock: timers fire only when the test advances time. */
function harness(o: { settleAt?: number; fail?: boolean; schedule?: PollerDeps['schedule'] } = {}) {
  let now = 0;
  let hidden = false;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const visibility: (() => void)[] = [];
  const polls: number[] = [];
  const states: PollerState[] = [];
  let resolvePoll: ((v: boolean) => void) | null = null;
  let manualAnswer = false;
  const poller = new OrderPoller({
    poll: () => {
      polls.push(now);
      if (manualAnswer) return new Promise<boolean>((r) => (resolvePoll = r));
      if (o.fail) return Promise.reject(new Error('network'));
      return Promise.resolve(o.settleAt !== undefined && polls.length >= o.settleAt);
    },
    schedule: o.schedule,
    now: () => now,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    isHidden: () => hidden,
    onVisibility: (cb) => {
      visibility.push(cb);
      return () => visibility.splice(visibility.indexOf(cb), 1);
    },
    onState: (s) => states.push(s),
  });
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  /** advance the clock to `to`, firing every due timer in order */
  const advance = async (to: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > to) break;
      timers.shift();
      now = t.at;
      t.fn();
      await flush();
    }
    now = to;
  };
  const setHidden = async (h: boolean) => {
    hidden = h;
    for (const cb of [...visibility]) cb();
    await flush();
  };
  return {
    poller, polls, states, advance, flush, setHidden, timers, visibility,
    holdPolls: () => (manualAnswer = true),
    answer: async (v: boolean) => {
      resolvePoll?.(v);
      resolvePoll = null;
      await flush();
    },
  };
}

describe('PAYMENT_SCHEDULE / referenceSchedule (docs/CART-PAYMENTS-PLAN.md §C «Polling»)', () => {
  it('5 s for 2 min, 10 s up to 10 min, 30 s up to 30 min, then manual', () => {
    expect(PAYMENT_SCHEDULE(0, 0)).toBe(5 * SEC);
    expect(PAYMENT_SCHEDULE(2 * MIN - 1, 0)).toBe(5 * SEC);
    expect(PAYMENT_SCHEDULE(2 * MIN, 0)).toBe(10 * SEC);
    expect(PAYMENT_SCHEDULE(10 * MIN - 1, 0)).toBe(10 * SEC);
    expect(PAYMENT_SCHEDULE(10 * MIN, 0)).toBe(30 * SEC);
    expect(PAYMENT_SCHEDULE(30 * MIN - 1, 0)).toBe(30 * SEC);
    expect(PAYMENT_SCHEDULE(30 * MIN, 0)).toBeNull();
  });

  it('the reference: every 30 s until it expires (no expiry: 2 h)', () => {
    const s = referenceSchedule(10 * MIN);
    expect(s(0, 0)).toBe(30 * SEC);
    expect(s(5 * MIN, 9 * MIN)).toBe(30 * SEC);
    expect(s(5 * MIN, 10 * MIN)).toBeNull();
    const none = referenceSchedule(null);
    expect(none(119 * MIN, 0)).toBe(30 * SEC);
    expect(none(120 * MIN, 0)).toBeNull();
  });
});

describe('OrderPoller', () => {
  it('follows the schedule from the start: 24 polls in the first 2 min, then every 10 s, every 30 s, then manual', async () => {
    const h = harness();
    h.poller.start();
    await h.advance(2 * MIN);
    expect(h.polls.length).toBe(24); // 5, 10, …, 120 s
    await h.advance(10 * MIN);
    expect(h.polls.length).toBe(24 + 48); // every 10 s from 2 to 10 min
    await h.advance(30 * MIN);
    expect(h.polls.length).toBe(24 + 48 + 40); // every 30 s from 10 to 30 min
    await h.advance(60 * MIN);
    expect(h.polls.length).toBe(112);
    expect(h.poller.state).toBe('manual');
    expect(h.timers).toHaveLength(0);
  });

  it('immediate: the first poll at once (the result page); settled → done, no timer left, visibility unsubscribed', async () => {
    const h = harness({ settleAt: 3 });
    h.poller.start({ immediate: true });
    await h.flush();
    expect(h.polls).toEqual([0]);
    await h.advance(20 * SEC);
    expect(h.polls).toEqual([0, 5 * SEC, 10 * SEC]);
    expect(h.poller.state).toBe('done');
    expect(h.timers).toHaveLength(0);
    expect(h.visibility).toHaveLength(0);
  });

  it('never two polls at once: the next wait starts when the answer is in', async () => {
    const h = harness();
    h.holdPolls();
    h.poller.start({ immediate: true });
    await h.flush();
    expect(h.poller.state).toBe('polling');
    await h.advance(60 * SEC); // the answer takes a minute: nothing else is sent
    expect(h.polls).toEqual([0]);
    expect(await h.poller.pollNow()).toBe(false); // a press meanwhile is ignored too
    expect(h.polls).toEqual([0]);
    await h.answer(false);
    expect(h.poller.state).toBe('waiting');
    expect(h.timers[0]!.at).toBe(65 * SEC);
  });

  it('a failed poll is a poll that did not settle', async () => {
    const h = harness({ fail: true });
    h.poller.start();
    await h.advance(16 * SEC);
    expect(h.polls).toHaveLength(3);
    expect(h.poller.state).toBe('waiting');
  });

  it('pauses while the tab is hidden (no timer), polls at once when it is back, then carries on', async () => {
    const h = harness();
    h.poller.start();
    await h.advance(5 * SEC);
    expect(h.polls).toHaveLength(1);
    await h.setHidden(true);
    expect(h.poller.state).toBe('paused');
    expect(h.timers).toHaveLength(0);
    await h.advance(5 * MIN);
    expect(h.polls).toHaveLength(1);
    await h.setHidden(false);
    expect(h.polls).toEqual([5 * SEC, 5 * MIN]);
    // 5 min since the start: the 10 s step of the schedule
    expect(h.timers[0]!.at).toBe(5 * MIN + 10 * SEC);
  });

  it('hidden before the first poll, then back: one poll at once (not a burst of the missed ones)', async () => {
    const h = harness();
    h.poller.start();
    await h.setHidden(true);
    await h.advance(3 * MIN);
    await h.setHidden(false);
    expect(h.polls).toEqual([3 * MIN]);
  });

  it('manual: «تحديث الحالة» polls and starts the schedule again', async () => {
    const h = harness();
    h.poller.start();
    await h.advance(31 * MIN);
    expect(h.poller.state).toBe('manual');
    const n = h.polls.length;
    await h.poller.pollNow();
    expect(h.polls.length).toBe(n + 1);
    expect(h.poller.state).toBe('waiting');
    expect(h.timers[0]!.at).toBe(31 * MIN + 5 * SEC);
  });

  it('stop: no more polls, an answer in flight changes nothing; start again after a new attempt', async () => {
    const h = harness();
    h.holdPolls();
    h.poller.start({ immediate: true });
    await h.flush();
    h.poller.stop();
    expect(h.poller.state).toBe('stopped');
    await h.answer(false);
    expect(h.poller.state).toBe('stopped');
    expect(h.timers).toHaveLength(0);
    expect(h.visibility).toHaveLength(0);
    h.poller.start();
    expect(h.poller.state).toBe('waiting');
  });

  it('the reference schedule stops at the expiry', async () => {
    const h = harness({ schedule: referenceSchedule(2 * MIN) });
    h.poller.start();
    await h.advance(10 * MIN);
    expect(h.polls).toEqual([30 * SEC, 60 * SEC, 90 * SEC, 120 * SEC]);
    expect(h.poller.state).toBe('manual');
  });
});
