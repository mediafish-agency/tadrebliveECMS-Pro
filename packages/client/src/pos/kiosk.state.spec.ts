import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import type { KioskCheckInResult } from '@ecms/shared';
import { KIOSK_REPEAT_MS, KIOSK_RESULT_MS, KioskState, toView } from './kiosk.state';

const OK: KioskCheckInResult = {
  ok: true, result: 'checked_in', firstName: 'يوسف', groupName: 'رياضيات (أ)', subject: 'الرياضيات', startTime: '16:00', status: 'present',
};

function harness() {
  let t = 1_000_000;
  const sent: { code: string; res: Subject<KioskCheckInResult> }[] = [];
  const beeps: string[] = [];
  const state = new KioskState({
    checkIn: (code) => {
      const res = new Subject<KioskCheckInResult>();
      sent.push({ code, res });
      return res;
    },
    beep: (k) => beeps.push(k),
    now: () => t,
  });
  const reply = (i: number, r: KioskCheckInResult) => {
    sent[i]!.res.next(r);
    sent[i]!.res.complete();
  };
  const advance = (ms: number) => {
    t += ms;
    vi.advanceTimersByTime(ms);
  };
  return { state, sent, beeps, reply, advance };
}

describe('self check-in device «جهاز الحضور الذاتي»', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a scan → the greeting for 4 s, then «امسح بطاقتك» again', () => {
    const { state, sent, reply, advance, beeps } = harness();
    state.scan('ST00001');
    expect(sent.map((s) => s.code)).toEqual(['ST00001']);
    expect(state.busy()).toBe(true);
    reply(0, OK);
    expect(state.busy()).toBe(false);
    expect(state.view()).toEqual({ kind: 'ok', firstName: 'يوسف', groupName: 'رياضيات (أ)', subject: 'الرياضيات', startTime: '16:00', status: 'present' });
    expect(beeps).toEqual(['success']);
    advance(KIOSK_RESULT_MS - 1);
    expect(state.view()).not.toBeNull();
    advance(1);
    expect(state.view()).toBeNull();
  });

  it('the Arabic layout is undone before sending: «ٍلإ00001» → ST00001', () => {
    const { state, sent } = harness();
    state.scan('ٍلإ٠٠٠٠١');
    expect(sent[0]!.code).toBe('ST00001');
  });

  it('late, already, and every reason to see the desk', () => {
    const { state, sent, reply, advance, beeps } = harness();
    state.scan('A0001');
    reply(0, { ...OK, status: 'late' });
    expect(state.view()).toMatchObject({ kind: 'ok', status: 'late' });
    advance(KIOSK_REPEAT_MS);
    state.scan('A0002');
    reply(1, { ...OK, result: 'already' });
    expect(state.view()).toMatchObject({ kind: 'already' });
    for (const [i, reason] of (['not_found', 'inactive', 'no_session_now'] as const).entries()) {
      advance(KIOSK_REPEAT_MS);
      state.scan(`B000${i}`);
      reply(2 + i, { ok: false, reason });
      expect(state.view()).toEqual({ kind: reason });
    }
    expect(beeps).toEqual(['warn', 'warn', 'error', 'error', 'error']);
    expect(sent).toHaveLength(5);
  });

  it('scans that arrive while one is sent wait in a queue and go one by one, in order', () => {
    const { state, sent, reply } = harness();
    state.scan('ST00001');
    state.scan('ST00002');
    state.scan('ST00003');
    expect(sent.map((s) => s.code)).toEqual(['ST00001']);
    reply(0, OK);
    expect(sent.map((s) => s.code)).toEqual(['ST00001', 'ST00002']);
    reply(1, { ...OK, firstName: 'مريم' });
    expect(state.view()).toMatchObject({ firstName: 'مريم' });
    reply(2, { ...OK, firstName: 'عمر' });
    expect(state.view()).toMatchObject({ firstName: 'عمر' });
    expect(state.busy()).toBe(false);
  });

  it('the same card read twice in a row is sent once (case aside); after 3 s it counts again', () => {
    const { state, sent, reply, advance } = harness();
    state.scan('ST00001');
    reply(0, OK);
    state.scan('st00001');
    expect(sent).toHaveLength(1);
    advance(KIOSK_REPEAT_MS);
    state.scan('ST00001');
    expect(sent).toHaveLength(2);
  });

  it('no connection: «offline» and an error result; never retried on its own; the next answer clears it', () => {
    const { state, sent, reply, advance } = harness();
    state.scan('ST00001');
    sent[0]!.res.error({ status: 0 });
    expect(state.offline()).toBe(true);
    expect(state.view()).toEqual({ kind: 'error' });
    advance(60_000);
    expect(sent).toHaveLength(1);
    state.scan('ST00001');
    reply(1, OK);
    expect(state.offline()).toBe(false);
    // a server refusal (429…) is an error but not «offline»
    advance(KIOSK_REPEAT_MS);
    state.scan('ST00002');
    sent[2]!.res.error({ status: 429 });
    expect(state.offline()).toBe(false);
    expect(state.view()).toEqual({ kind: 'error' });
  });

  it('an excused student, and a reason this device does not know yet (a newer server), still go to the desk', () => {
    const { state, reply, beeps } = harness();
    state.scan('ST00001');
    reply(0, { ok: false, reason: 'excused' });
    expect(state.view()).toEqual({ kind: 'excused' });
    state.dispose();
    const next = harness();
    next.state.scan('ST00002');
    next.reply(0, { ok: false, reason: 'card_blocked' } as unknown as KioskCheckInResult);
    expect(next.state.view()).toEqual({ kind: 'card_blocked' });
    expect(beeps).toEqual(['error']);
  });

  it('only the whitelisted fields reach the screen', () => {
    const leaky = { ...OK, code: 'ST00001', studentId: 7, balance: 300 } as unknown as KioskCheckInResult;
    expect(Object.keys(toView(leaky)).sort()).toEqual(['firstName', 'groupName', 'kind', 'startTime', 'status', 'subject']);
  });

  it('dispose: queued scans are dropped and nothing shows after the page is gone', () => {
    const { state, sent, reply } = harness();
    state.scan('ST00001');
    state.scan('ST00002');
    state.dispose();
    reply(0, OK);
    expect(sent).toHaveLength(1);
    expect(state.view()).toBeNull();
  });
});
