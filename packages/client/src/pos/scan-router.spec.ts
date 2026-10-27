import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_MIN_CHARS, ScanRouter, decodeBurst, isTextField, type ScanKeyEvent } from './scan-router';

/** US key codes of the characters a test types (KeyboardEvent.code). */
function codeOf(ch: string): string {
  if (/^[a-z]$/i.test(ch)) return `Key${ch.toUpperCase()}`;
  if (/^[0-9]$/.test(ch)) return `Digit${ch}`;
  return ({ '-': 'Minus', '.': 'Period', ' ': 'Space', '/': 'Slash' } as Record<string, string>)[ch] ?? '';
}

interface FakeKey extends ScanKeyEvent {
  prevented: boolean;
  stopped: boolean;
}

function key(k: string, opts: Partial<ScanKeyEvent> = {}): FakeKey {
  const e: FakeKey = {
    key: k, code: opts.code ?? (k.length === 1 ? codeOf(k) : k), shiftKey: opts.shiftKey ?? /^[A-Z]$/.test(k),
    ctrlKey: false, altKey: false, metaKey: false, target: opts.target ?? { tagName: 'BODY' }, isComposing: opts.isComposing,
    keyCode: opts.keyCode, prevented: false, stopped: false,
    preventDefault() { e.prevented = true; },
    stopPropagation() { e.stopped = true; },
    ...opts,
  } as FakeKey;
  return e;
}

function harness(gap = 60) {
  let t = 0;
  const scans: string[] = [];
  const typed: string[] = [];
  const router = new ScanRouter({
    onScan: (s) => scans.push(s),
    onType: (k) => typed.push(k),
    gapMs: () => gap,
    now: () => t,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  });
  /** press each key `every` ms apart (the clock and the timers advance together) */
  const press = (keys: (string | FakeKey)[], every: number) => {
    const events: FakeKey[] = [];
    for (const k of keys) {
      const e = typeof k === 'string' ? key(k) : k;
      router.handle(e);
      events.push(e);
      t += every;
      vi.advanceTimersByTime(every);
    }
    return events;
  };
  const wait = (ms: number) => {
    t += ms;
    vi.advanceTimersByTime(ms);
  };
  return { router, scans, typed, press, wait };
}

describe('ScanRouter: a scanner burst vs a person typing', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a fast burst ended by Enter is one scan; its Enter is swallowed (never presses the focused button)', () => {
    const { scans, typed, press } = harness();
    const events = press([...'ST00001', 'Enter'], 8);
    expect(scans).toEqual(['ST00001']);
    expect(typed).toEqual([]);
    const enter = events.at(-1)!;
    expect(enter.prevented).toBe(true);
    expect(enter.stopped).toBe(true);
    // the characters themselves are not blocked (nothing types outside a field anyway)
    expect(events[0]!.prevented).toBe(false);
  });

  it('Tab ends a scan too (and is swallowed: the focus does not move)', () => {
    const { scans, press } = harness();
    const events = press([...'ST00042', 'Tab'], 5);
    expect(scans).toEqual(['ST00042']);
    expect(events.at(-1)!.prevented).toBe(true);
  });

  it('a scanner with no suffix: the pause after at least 4 fast characters ends the scan', () => {
    const { scans, typed, press, wait } = harness();
    press([...'ST00007'], 10);
    wait(100);
    expect(scans).toEqual(['ST00007']);
    expect(typed).toEqual([]);
  });

  it('a person typing (slower than the gap) goes to the active target, one key at a time, and is never a scan', () => {
    const { scans, typed, press, wait } = harness();
    press([...'250'], 180);
    wait(200);
    expect(typed).toEqual(['2', '5', '0']);
    expect(scans).toEqual([]);
  });

  it('a person typing on the Arabic layout keeps the Arabic letters (only a scan is decoded by the key codes)', () => {
    const { typed, press, wait } = harness();
    press([key('م', { code: 'KeyL' }), key('ح', { code: 'KeyP' }), key('لا', { code: 'KeyB' })], 150);
    wait(100);
    expect(typed).toEqual(['م', 'ح', 'لا']);
  });

  it('a short fast run (rollover typing) is a person: Enter after it is left alone', () => {
    const { scans, typed, press } = harness();
    const events = press(['1', '2', 'Enter'], 20);
    expect(scans).toEqual([]);
    expect(typed).toEqual(['1', '2']);
    expect(events.at(-1)!.prevented).toBe(false);
    expect(SCAN_MIN_CHARS).toBe(4);
  });

  it('Enter on its own (a person on a button) goes through untouched', () => {
    const { scans, press } = harness();
    const [enter] = press(['Enter'], 10);
    expect(enter!.prevented).toBe(false);
    expect(scans).toEqual([]);
  });

  it('Backspace / Escape reach the target as keys; arrows and F-keys are ignored', () => {
    const { typed, press } = harness();
    press(['5', 'ArrowLeft', 'Backspace', 'F5', 'Escape'], 200);
    expect(typed).toEqual(['5', 'Backspace', 'Escape']);
  });

  it('the per-terminal gap: a slow scanner (40 ms) needs a wider gap', () => {
    const narrow = harness(30);
    narrow.press([...'ST00001', 'Enter'], 40);
    expect(narrow.scans).toEqual([]);
    const wide = harness(60);
    wide.press([...'ST00001', 'Enter'], 40);
    expect(wide.scans).toEqual(['ST00001']);
  });

  it('keys typed in a text field, a textarea or contenteditable are left to the field', () => {
    const { scans, typed, press } = harness();
    for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }, { tagName: 'INPUT' }]) {
      press([...'ST00001', 'Enter'].map((k) => key(k, { target })), 5);
    }
    expect(scans).toEqual([]);
    expect(typed).toEqual([]);
    // a checkbox or a button is not a text field: a scan with the focus there is still a scan
    press([...'ST00002', 'Enter'].map((k) => key(k, { target: { tagName: 'INPUT', type: 'checkbox' } })), 5);
    press([...'ST00003', 'Enter'].map((k) => key(k, { target: { tagName: 'BUTTON' } })), 5);
    expect(scans).toEqual(['ST00002', 'ST00003']);
  });

  it('IME composition and shortcuts (Ctrl / Alt / Meta) are ignored', () => {
    const { scans, typed, press, wait } = harness();
    press([...'ST00001'].map((k) => key(k, { isComposing: true })), 5);
    press([...'ab'].map((k) => key(k, { keyCode: 229 })), 5);
    press([key('c', { ctrlKey: true }), key('v', { metaKey: true })], 5);
    wait(100);
    expect(scans).toEqual([]);
    expect(typed).toEqual([]);
  });

  it('the Arabic layout: Shift+S / Shift+T type «ٍ» «لإ», decoded by the key code back to «ST»', () => {
    const { scans, press } = harness();
    const arabic = [
      key('ٍ', { code: 'KeyS', shiftKey: true }), key('لإ', { code: 'KeyT', shiftKey: true }),
      ...[...'00001'].map((d) => key(d)), key('Enter'),
    ];
    press(arabic, 6);
    expect(scans).toEqual(['ST00001']);
  });

  it('the Arabic layout without Shift (a scanner sending lower case): «سف» → «st» (codes match case-insensitively)', () => {
    const { scans, press } = harness();
    press([key('س', { code: 'KeyS' }), key('ف', { code: 'KeyT' }), ...[...'0042'].map((d) => key(d)), key('Enter')], 6);
    expect(scans).toEqual(['st0042']);
  });

  it('the scanner\'s own Shift between the characters does not break the burst', () => {
    const { scans, press } = harness();
    press([key('Shift', { code: 'ShiftLeft' }), key('S'), key('Shift', { code: 'ShiftLeft' }), key('T'), ...[...'123'], 'Enter'], 4);
    expect(scans).toEqual(['ST123']);
  });

  it('two scans back to back are two scans; a pause between bursts settles the first one', () => {
    const { scans, press, wait } = harness();
    press([...'ST00001'], 5);
    wait(200);
    press([...'ST00002', 'Enter'], 5);
    expect(scans).toEqual(['ST00001', 'ST00002']);
  });

  it('captureIn: the kiosk\'s hidden input is routed like the page and nothing is typed into it', () => {
    let t = 0;
    const scans: string[] = [];
    const input = { tagName: 'INPUT', type: 'text' };
    const router = new ScanRouter({ onScan: (s) => scans.push(s), captureIn: (x) => x === input, now: () => t });
    const events = [...'ST00009', 'Enter'].map((k) => key(k, { target: input }));
    for (const e of events) {
      router.handle(e);
      t += 5;
    }
    expect(scans).toEqual(['ST00009']);
    expect(events.every((e) => e.prevented)).toBe(true);
  });

  it('reset() drops a burst in progress', () => {
    const { router, scans, typed, press, wait } = harness();
    press([...'ST00'], 5);
    router.reset();
    wait(500);
    expect(scans).toEqual([]);
    expect(typed).toEqual([]);
  });
});

describe('ScanRouter: review findings (N5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a scanner that pauses before its CR: the scan is taken at the pause and the late Enter is swallowed (≤ 150 ms)', () => {
    const { scans, press, wait } = harness();
    press([...'ST00001'], 5);
    wait(80); // the scan gap passes first
    expect(scans).toEqual(['ST00001']);
    const [late] = press(['Enter'], 1);
    expect(late!.prevented).toBe(true);
    expect(late!.stopped).toBe(true);
    // a person's Enter later on is theirs again
    wait(400);
    const [own] = press(['Enter'], 1);
    expect(own!.prevented).toBe(false);
    expect(scans).toEqual(['ST00001']);
  });

  it('the amount is the target: four fast digits + Enter are an amount typed, not a lookup', () => {
    let t = 0;
    const scans: string[] = [];
    const typed: string[] = [];
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: (k) => typed.push(k), now: () => t, digitsAreTyping: () => true });
    for (const ch of '1500') {
      t += 50;
      router.handle(key(ch));
    }
    const enter = key('Enter');
    router.handle(enter);
    expect(scans).toEqual([]);
    expect(typed).toEqual(['1', '5', '0', '0']);
    expect(enter.prevented).toBe(false);
    // … and with a pause instead of Enter too
    for (const ch of '250') {
      t += 20;
      router.handle(key(ch));
    }
    t += 500;
    router.handle(key('7'));
    vi.advanceTimersByTime(100);
    expect(scans).toEqual([]);
    expect(typed.join('')).toBe('15002507');
  });

  it('the amount is the target: a code-like burst with a suffix is still a scan (letters, or 0-padded digits / a mobile)', () => {
    let t = 0;
    const scans: string[] = [];
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: () => undefined, now: () => t, digitsAreTyping: () => true });
    const burst = (text: string) => {
      for (const ch of [...text, 'Enter']) {
        t += 5;
        router.handle(key(ch));
      }
      t += 1000;
    };
    burst('ST00001');
    burst('00042');
    burst('01012345678');
    expect(scans).toEqual(['ST00001', '00042', '01012345678']);
  });

  it('the amount is the target: a book\'s barcode (a checksum-valid EAN-13 / EAN-8 / UPC-A) is a scan, with or without a suffix', () => {
    let t = 0;
    const scans: string[] = [];
    const typed: string[] = [];
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: (k) => typed.push(k), now: () => t, digitsAreTyping: () => true });
    const burst = (text: string, suffix: boolean) => {
      for (const ch of suffix ? [...text, 'Enter'] : [...text]) {
        t += 5;
        router.handle(key(ch));
      }
      t += 100;
      vi.advanceTimersByTime(100);
      t += 1000;
    };
    burst('9780306406157', true);
    burst('5901234123457', false);
    burst('96385074', false);
    burst('036000291452', true);
    expect(scans).toEqual(['9780306406157', '5901234123457', '96385074', '036000291452']);
    expect(typed).toEqual([]);
    // thirteen fast digits with a wrong check digit and no suffix: a person (an amount is never this long, but no scan either)
    burst('9780306406150', false);
    expect(scans).toHaveLength(4);
    expect(typed.join('')).toBe('9780306406150');
  });

  it('the amount is the target: an EAN typed slowly is a person typing, an amount like 1500 too', () => {
    let t = 0;
    const scans: string[] = [];
    const typed: string[] = [];
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: (k) => typed.push(k), now: () => t, digitsAreTyping: () => true });
    for (const ch of '9780306406157') {
      t += 200;
      router.handle(key(ch));
      vi.advanceTimersByTime(200);
    }
    router.handle(key('Enter'));
    for (const ch of '1500') {
      t += 20;
      router.handle(key(ch));
    }
    t += 100;
    vi.advanceTimersByTime(100);
    expect(scans).toEqual([]);
    expect(typed.join('')).toBe('97803064061571500');
  });

  it('a scan into a POS box (a score, a note, the reference): taken as a scan, the box gets its text back, Enter never reaches it', () => {
    let t = 0;
    const scans: string[] = [];
    const typed: string[] = [];
    const box = { tagName: 'INPUT', type: 'text', value: '8', dispatchEvent: vi.fn(() => true) };
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: (k) => typed.push(k), now: () => t, fieldScan: (x) => x === box });
    /** a key typed into the box: the browser's default action appends it unless prevented */
    const type = (k: string, every: number) => {
      const e = key(k, { target: box });
      router.handle(e);
      if (!e.prevented && k.length === 1) box.value += k;
      t += every;
      return e;
    };
    for (const ch of 'ST00001') type(ch, 5);
    expect(box.value).toBe('8ST00001');
    const enter = type('Enter', 5);
    expect(scans).toEqual(['ST00001']);
    expect(enter.prevented).toBe(true);
    expect(enter.stopped).toBe(true);
    expect(box.value).toBe('8');
    expect(box.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(typed).toEqual([]);
  });

  it('a person in a POS box: their keys stay in the box, a short burst + Enter is theirs (save), Backspace is not the amount\'s', () => {
    let t = 0;
    const scans: string[] = [];
    const typed: string[] = [];
    const box = { tagName: 'INPUT', type: 'text', value: '' };
    const router = new ScanRouter({ onScan: (s) => scans.push(s), onType: (k) => typed.push(k), now: () => t, fieldScan: (x) => x === box });
    const events = ['1', '2', 'Enter'].map((k) => {
      const e = key(k, { target: box });
      router.handle(e);
      t += 10;
      return e;
    });
    expect(events.every((e) => !e.prevented)).toBe(true);
    const bs = key('Backspace', { target: box });
    router.handle(bs);
    t += 300;
    for (const ch of 'ABCDEFG') {
      router.handle(key(ch, { target: box }));
      t += 200; // slow: a person typing a note
    }
    router.handle(key('Enter', { target: box }));
    expect(scans).toEqual([]);
    expect(typed).toEqual([]);
    expect(bs.prevented).toBe(false);
  });

  it('other text fields (the scan box, a dialog) are still left alone entirely', () => {
    let t = 0;
    const scans: string[] = [];
    const scanBox = { tagName: 'INPUT', type: 'search', value: '' };
    const router = new ScanRouter({ onScan: (s) => scans.push(s), now: () => t, fieldScan: () => false });
    for (const ch of [...'ST00001', 'Enter']) {
      const e = key(ch, { target: scanBox });
      router.handle(e);
      expect(e.prevented).toBe(false);
      t += 5;
    }
    expect(scans).toEqual([]);
  });
});

describe('decodeBurst / isTextField', () => {
  it('ASCII keys as typed (Caps Lock applied); any other layout through the codes', () => {
    expect(decodeBurst([...'Ab-1'].map((k) => ({ key: k, code: '', shift: false })))).toBe('Ab-1');
    expect(decodeBurst([{ key: 'ٍ', code: 'KeyS', shift: true }, { key: '1', code: 'Digit1', shift: false }])).toBe('S1');
    expect(decodeBurst([{ key: 'ج', code: 'BracketLeft', shift: false }, { key: '١', code: 'Digit1', shift: false }])).toBe('[1');
  });

  it('text fields', () => {
    expect(isTextField({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isTextField({ tagName: 'INPUT', type: 'radio' })).toBe(false);
    expect(isTextField({ tagName: 'SELECT' })).toBe(true);
    expect(isTextField({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextField(null)).toBe(false);
    expect(isTextField({})).toBe(false);
  });
});
