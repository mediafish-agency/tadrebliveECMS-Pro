import { describe, expect, it } from 'vitest';
import { QUIZ_LIMITS, checkLrnDoc, docText, type LrnDoc } from '@ecms/shared';
import {
  WatchRanges, blankOf, blankRight, clockText, clozeBlanks, currentOrder, essayBytes, essayProblem, essayText, firstOpenLesson, isAnswered, isP3Type, learnStarted,
  isPicked, isYoutubeId, minutesOf, moveItem, numericKeyText, numericOf, pairOf, remainingMs, responseToSend, setBlank, setNumeric, setPair, tapChoice,
  textToEssayDoc, tolerancePct, unanswered, warningDue, youtubeInfo,
} from './learn-model';
import { AttemptCounters, attemptChannelName, tabMessage } from './learn-anticheat';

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

  /* ------------------------------------------------------------------ L-T: the P3 types */

  it('P3: what counts as an answer (the API\'s hasAnswer) and what a save sends (null when empty)', () => {
    expect(isP3Type('numeric')).toBe(true);
    expect(isP3Type('essay')).toBe(true);
    expect(isP3Type('mcq_single')).toBe(false);
    const para = (text: string): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    expect(isAnswered({ number: ' ' })).toBe(false);
    expect(isAnswered({ number: '', unit: 'م' })).toBe(false);
    expect(isAnswered({ number: '٩٫٨' })).toBe(true);
    expect(isAnswered({ text: '  ' })).toBe(false);
    expect(isAnswered({ text: 'القاهرة' })).toBe(true);
    expect(isAnswered({ blanks: { b1: '', b2: ' ' } })).toBe(false);
    expect(isAnswered({ blanks: { b1: '', b2: '0' } })).toBe(true);
    expect(isAnswered({ pairs: {} })).toBe(false);
    expect(isAnswered({ pairs: { p1: 'c2' } })).toBe(true);
    expect(isAnswered({ order: [] })).toBe(false);
    expect(isAnswered({ order: ['c2', 'c1'] })).toBe(true);
    expect(isAnswered({ doc: { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph' }] } })).toBe(false);
    expect(isAnswered({ doc: para('نص') })).toBe(true);
    // the unanswered list sees the P3 shapes too
    expect(unanswered([{ itemNo: 1 }, { itemNo: 2 }, { itemNo: 3 }], new Map<number, never>([[1, { text: ' ' } as never], [2, { order: ['c1', 'c2'] } as never]]))).toEqual([1, 3]);

    expect(responseToSend(null)).toBeNull();
    expect(responseToSend({ text: '' })).toBeNull();
    expect(responseToSend({ number: '', unit: 'm/s²' })).toBeNull();
    expect(responseToSend({ blanks: { b1: ' ' } })).toBeNull();
    expect(responseToSend({ pairs: { p1: '' } })).toBeNull();
    expect(responseToSend({ doc: { type: 'doc', schemaVersion: 1, content: [] } })).toBeNull();
    // sent as typed, without the empty parts
    expect(responseToSend({ number: '٩٫٨٥', unit: ' ' })).toEqual({ number: '٩٫٨٥' });
    expect(responseToSend({ number: '2,5', unit: 'م/ث²' })).toEqual({ number: '2,5', unit: 'م/ث²' });
    expect(responseToSend({ blanks: { b1: '١٠٠', b2: '' } })).toEqual({ blanks: { b1: '١٠٠' } });
    expect(responseToSend({ pairs: { p1: 'c3', p2: '' } })).toEqual({ pairs: { p1: 'c3' } });
    expect(responseToSend({ text: 'x'.repeat(300) })).toEqual({ text: 'x'.repeat(QUIZ_LIMITS.textMax) });
    expect(responseToSend({ choice: 'c2' })).toEqual({ choice: 'c2' });
    expect(isPicked({ number: '1' }, 'c1')).toBe(false);
  });

  it('P3: numeric, cloze and matching edits keep the rest of the response', () => {
    let n = setNumeric(null, { unit: 'م' });
    expect(n).toEqual({ number: '', unit: 'م' });
    n = setNumeric(n, { number: '9.8' });
    expect(numericOf(n)).toEqual({ number: '9.8', unit: 'م' });
    expect(setNumeric({ number: '1', unit: 'م' }, { unit: '' })).toEqual({ number: '1' });
    expect(numericOf({ text: 'x' })).toEqual({ number: '', unit: '' });

    const stem: LrnDoc = { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'الماء يغلي عند ' }, { type: 'blank', attrs: { id: 'b2' } }, { type: 'text', text: ' ويتجمد عند ' }, { type: 'blank', attrs: { id: 'b1' } },
    ] }] };
    expect(clozeBlanks(stem)).toEqual([{ id: 'b2', n: 1 }, { id: 'b1', n: 2 }]);
    let c = setBlank(null, 'b2', '100');
    c = setBlank(c, 'b1', '0');
    expect(c).toEqual({ blanks: { b2: '100', b1: '0' } });
    expect(blankOf(c, 'b1')).toBe('0');
    expect(blankOf(c, 'b9')).toBe('');

    let m = setPair(null, 'p1', 'c3');
    m = setPair(m, 'p2', 'c1');
    expect(pairOf(m, 'p1')).toBe('c3');
    m = setPair(m, 'p1', '');
    expect(m).toEqual({ pairs: { p2: 'c1' } });
    expect(pairOf(m, 'p1')).toBe('');
  });

  it('P3: ordering shows the saved order (when whole) and moves one item a place', () => {
    const places = ['c1', 'c2', 'c3', 'c4'];
    expect(currentOrder(places, null)).toEqual(places);
    expect(currentOrder(places, { order: ['c3', 'c1', 'c4', 'c2'] })).toEqual(['c3', 'c1', 'c4', 'c2']);
    // a partial or foreign order is not the learner's: the shown order
    expect(currentOrder(places, { order: ['c3', 'c1'] })).toEqual(places);
    expect(currentOrder(places, { order: ['c3', 'c1', 'c4', 'c9'] })).toEqual(places);
    expect(moveItem(places, 2, -1)).toEqual(['c1', 'c3', 'c2', 'c4']);
    expect(moveItem(places, 0, 1)).toEqual(['c2', 'c1', 'c3', 'c4']);
    expect(moveItem(places, 0, -1)).toEqual(places);
    expect(moveItem(places, 3, 1)).toEqual(places);
    expect(moveItem(places, 7, 1)).toEqual(places);
    expect(moveItem(places, 1, 0)).toEqual(places);
  });

  it('P3: an essay\'s text → its document (paragraphs, line breaks, $math$, $$blocks$$, \\$) and back', () => {
    expect(textToEssayDoc('')).toBeNull();
    expect(textToEssayDoc('  \n \n ')).toBeNull();
    const d = textToEssayDoc('  قانون أوم: $V = IR$ حيث\nR المقاومة\n\n\n$$ R = \\frac{V}{I} $$\nالثمن \\$5 و$\\ce{H2O}$  ')!;
    expect(d).toEqual({
      type: 'doc', schemaVersion: 1, content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'قانون أوم: ' }, { type: 'inlineMath', attrs: { latex: 'V = IR' } }, { type: 'text', text: ' حيث' }, { type: 'hardBreak' }, { type: 'text', text: 'R المقاومة' }] },
        { type: 'blockMath', attrs: { latex: 'R = \\frac{V}{I}' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'الثمن $5 و' }, { type: 'chem', attrs: { ce: 'H2O' } }] },
      ],
    });
    expect(checkLrnDoc(d, 'essay').ok).toBe(true);
    // the inverse fills the box on a resume: the same document again
    const text = essayText(d);
    expect(text).toBe('قانون أوم: $V = IR$ حيث\nR المقاومة\n\n$$R = \\frac{V}{I}$$\n\nالثمن \\$5 و$\\ce{H2O}$');
    expect(textToEssayDoc(text)).toEqual(d);
    // an unclosed or empty formula stays text; a $ formula never crosses a line; $$ may
    expect(textToEssayDoc('سعره $5 فقط')).toEqual({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'سعره $5 فقط' }] }] });
    expect(textToEssayDoc('أ $x\ny$ ب')!.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'أ $x' }, { type: 'hardBreak' }, { type: 'text', text: 'y$ ب' }] });
    expect(textToEssayDoc('$$\na+b\n$$')).toEqual({ type: 'doc', schemaVersion: 1, content: [{ type: 'blockMath', attrs: { latex: 'a+b' } }] });
    expect(textToEssayDoc('x $ $ y')!.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'x $ $ y' }] });
    // an escaped dollar inside a formula stays the formula's
    expect(textToEssayDoc('$a \\$ b$')!.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'a \\$ b' } }] });
    // \ce{} with more after it is math, not chemistry
    expect(textToEssayDoc('$\\ce{A} + \\ce{B}$')!.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\ce{A} + \\ce{B}' } }] });
    expect(docText(textToEssayDoc('سطر\nسطر'))).toBe('سطر\nسطر');
    expect(essayText(null)).toBe('');
  });

  it('P3: an essay\'s size against the limit, and what cannot be sent', () => {
    const small = textToEssayDoc('نص قصير')!;
    expect(essayBytes(null)).toBe(0);
    expect(essayBytes(small)).toBe(new TextEncoder().encode(JSON.stringify({ doc: small })).length);
    expect(essayProblem(small)).toBeNull();
    expect(essayProblem(null)).toBeNull();
    const big = textToEssayDoc('ب'.repeat(7000))!;
    expect(essayBytes(big)).toBeGreaterThan(QUIZ_LIMITS.essayMaxBytes);
    expect(essayProblem(big)).toBe('too_large');
    // a formula longer than a document holds (latex ≤ 2000)
    expect(essayProblem(textToEssayDoc(`$${'x'.repeat(2100)}$`))).toBe('invalid');
  });

  it('P3 review: a blank by the API\'s rule; a numeric key as text', () => {
    const key = { texts: ['100', 'مئة'], match: 'normalized' as const };
    expect(blankRight('١٠٠', key)).toBe(true);
    expect(blankRight(' مائة ', { texts: ['مائه'], match: 'normalized' })).toBe(true);
    expect(blankRight('ثلاثة', key)).toBe(false);
    expect(blankRight('', key)).toBe(false);
    expect(blankRight('100', undefined)).toBe(false);
    expect(numericKeyText({ value: 9.8, tolerance: 0.1, mode: 'abs' })).toBe('9.8 ± 0.1');
    expect(numericKeyText({ value: 9.8, tolerance: 0.05, mode: 'rel' })).toBe('9.8 ± 5%');
    expect(numericKeyText({ value: 3, tolerance: 0, mode: 'abs' })).toBe('3');
    expect(numericKeyText({ value: 1.5, tolerance: 0.1, mode: 'abs' }, (n) => `<${n}>`)).toBe('<1.5> ± <0.1>');
    expect(tolerancePct(0.07)).toBe(7);
  });

  /* ------------------------------------------------------------------ L-T Q2: the anti-cheat counters */

  it('the counters: deltas since the last save, the hidden time, given back when a save fails', () => {
    const c = new AttemptCounters();
    expect(c.any).toBe(false);
    expect(c.take(1000)).toBeNull();
    c.add('blur');
    c.add('copy', 2);
    c.add('paste', 0);
    c.hide(10_000);
    c.hide(11_000); // still hidden: counted once
    expect(c.any).toBe(true);
    // a save while hidden: the time so far goes with it, and the count goes on from there
    const first = c.take(12_000);
    expect(first).toEqual({ blur: 1, copy: 2, hidden: 1, hiddenMs: 2000 });
    expect(c.any).toBe(false);
    c.show(15_500);
    const second = c.take(16_000);
    expect(second).toEqual({ hiddenMs: 3500 });
    // the save failed: the next one carries them with what came since
    c.giveBack(second);
    c.add('otherTab');
    expect(c.take(17_000)).toEqual({ hiddenMs: 3500, otherTab: 1 });
    c.show(18_000); // not hidden: nothing
    expect(c.take(18_000)).toBeNull();
    // the API's ceiling per delta: the rest waits for the next save
    c.add('contextMenu', 100_005);
    expect(c.take(19_000)).toEqual({ contextMenu: 100_000 });
    expect(c.take(19_000)).toEqual({ contextMenu: 5 });
  });

  it('another tab of the same attempt: counted once per tab, a hello is answered, its own messages ignored', () => {
    expect(attemptChannelName(42)).toBe('ecms-attempt-42');
    const seen = new Set<string>();
    expect(tabMessage({ kind: 'hello', tab: 'b' }, 'a', seen)).toEqual({ count: true, reply: true });
    expect(tabMessage({ kind: 'hello', tab: 'b' }, 'a', seen)).toEqual({ count: false, reply: true });
    expect(tabMessage({ kind: 'here', tab: 'c' }, 'a', seen)).toEqual({ count: true, reply: false });
    expect(tabMessage({ kind: 'hello', tab: 'a' }, 'a', seen)).toEqual({ count: false, reply: false });
    expect(tabMessage({ kind: 'other', tab: 'd' }, 'a', seen)).toEqual({ count: false, reply: false });
    expect(tabMessage('hello', 'a', seen)).toEqual({ count: false, reply: false });
    expect(tabMessage(null, 'a', seen)).toEqual({ count: false, reply: false });
  });
});
