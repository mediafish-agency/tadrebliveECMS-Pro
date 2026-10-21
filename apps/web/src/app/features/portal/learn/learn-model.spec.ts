import { describe, expect, it } from 'vitest';
import {
  WatchRanges, clockText, firstOpenLesson, isAnswered, learnStarted, isPicked, isYoutubeId, minutesOf, remainingMs, tapChoice, unanswered, warningDue, youtubeInfo,
} from './learn-model';

describe('the learner pages\' helpers', () => {
  it('durations in whole minutes, at least one', () => {
    expect(minutesOf(null)).toBeNull();
    expect(minutesOf(0)).toBeNull();
    expect(minutesOf(20)).toBe(1);
    expect(minutesOf(600)).toBe(10);
    expect(minutesOf(629)).toBe(10);
  });

  it('the resume card: «ابدأ التعلّم» until a course has any progress, then «تابع من حيث توقفت»', () => {
    const c = (progressPct: number) => ({ progressPct }) as never;
    expect(learnStarted(null)).toBe(false);
    expect(learnStarted({ mine: [] })).toBe(false);
    expect(learnStarted({ mine: [c(0), c(0)] })).toBe(false);
    expect(learnStarted({ mine: [c(0), c(20)] })).toBe(true);
  });

  it('the first open lesson of a course', () => {
    const l = (id: number, state: 'locked' | 'open' | 'done') => ({ id, state }) as never;
    expect(firstOpenLesson([{ lessons: [l(1, 'done'), l(2, 'locked')] }, { lessons: [l(3, 'open')] }])).toBe(3);
    expect(firstOpenLesson([{ lessons: [l(1, 'done')] }])).toBeNull();
  });

  it('YouTube: continuous play is one range; a seek or a pause closes it; take() continues the open range', () => {
    const w = new WatchRanges();
    for (let t = 10; t <= 20; t += 0.25) w.tick(t, true);
    w.tick(60, true); // a seek forward
    w.tick(61, true);
    w.tick(61, false); // a pause
    expect(w.take()).toEqual([[10, 20], [60, 61]]);
    expect(w.take()).toEqual([]);
    w.tick(61.5, true);
    w.tick(62.5, true);
    expect(w.take()).toEqual([[61, 63]]);
    w.tick(63.5, true);
    expect(w.take()).toEqual([[62, 64]]);
    expect(w.position).toBe(63.5);
    // a seek back starts a new range too
    w.tick(30, true);
    w.tick(31, true);
    expect(w.take()).toEqual([[30, 31]]);
  });

  it('YouTube: the widget protocol\'s messages', () => {
    expect(youtubeInfo('{"event":"infoDelivery","info":{"currentTime":12.5,"playerState":1}}')).toEqual({ time: 12.5, state: 1 });
    expect(youtubeInfo('{"event":"onStateChange","info":0}')).toEqual({ state: 0 });
    expect(youtubeInfo('{"event":"initialDelivery","info":{"duration":300}}')).toEqual({ duration: 300 });
    expect(youtubeInfo('not json')).toBeNull();
    expect(youtubeInfo({ event: 'other' })).toBeNull();
    expect(isYoutubeId('dQw4w9WgXcQ')).toBe(true);
    expect(isYoutubeId('dQw4w9WgXcQ"><script>')).toBe(false);
    expect(isYoutubeId(null)).toBe(false);
  });

  it('the timer counts from the server\'s clock, never the device\'s alone', () => {
    const serverNow = '2026-10-21T10:00:00.000Z';
    const deadline = '2026-10-21T10:10:00.000Z';
    // the device's clock is an hour off: only the time since the view arrived counts
    const receivedAt = Date.parse('2026-10-21T11:00:00.000Z');
    expect(remainingMs(deadline, serverNow, receivedAt, receivedAt)).toBe(600_000);
    expect(remainingMs(deadline, serverNow, receivedAt, receivedAt + 61_000)).toBe(539_000);
    expect(remainingMs(deadline, serverNow, receivedAt, receivedAt + 700_000)).toBe(0);
    expect(remainingMs(null, serverNow, receivedAt, receivedAt)).toBeNull();
    expect(clockText(539_000)).toBe('8:59');
    expect(clockText(3_909_000)).toBe('1:05:09');
    expect(clockText(400)).toBe('0:01');
  });

  it('the polite warnings at 5 and 1 minutes, once each', () => {
    const said = new Set<number>();
    expect(warningDue(6 * 60_000, said)).toBeNull();
    expect(warningDue(5 * 60_000, said)).toBe(5);
    said.add(5);
    expect(warningDue(4 * 60_000, said)).toBeNull();
    expect(warningDue(59_000, said)).toBe(1);
    // a reload at 30 s left: only the most urgent mark is due
    expect(warningDue(30_000, new Set())).toBe(1);
    expect(warningDue(30_000, new Set([1, 5]))).toBeNull();
  });

  it('answers: a tap per type, picked, answered, the unanswered list', () => {
    expect(tapChoice('mcq_single', null, 'c2')).toEqual({ choice: 'c2' });
    expect(tapChoice('mcq_single', { choice: 'c2' }, 'c3')).toEqual({ choice: 'c3' });
    expect(tapChoice('true_false', null, false)).toEqual({ value: false });
    let multi = tapChoice('mcq_multi', null, 'c1');
    multi = tapChoice('mcq_multi', multi, 'c3');
    expect(multi).toEqual({ choices: ['c1', 'c3'] });
    expect(isPicked(multi, 'c3')).toBe(true);
    expect(isPicked(multi, 'c2')).toBe(false);
    multi = tapChoice('mcq_multi', tapChoice('mcq_multi', multi, 'c1'), 'c3');
    expect(multi).toBeNull();
    expect(isPicked({ value: false }, false)).toBe(true);
    expect(isPicked({ value: false }, true)).toBe(false);
    expect(isAnswered({ choices: [] })).toBe(false);
    expect(isAnswered({ value: false })).toBe(true);
    const items = [{ itemNo: 1 }, { itemNo: 2 }, { itemNo: 3 }];
    expect(unanswered(items, new Map([[1, { choice: 'c1' }], [2, null]]))).toEqual([2, 3]);
  });
});
