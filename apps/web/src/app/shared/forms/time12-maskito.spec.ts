import { describe, expect, it } from 'vitest';
import { Maskito } from '@maskito/core';
import { from12, settleTime12, type DayPeriod } from './time12';
import { time12MaskOptions } from './time12-mask';

/**
 * The real Maskito engine over a minimal <input> stand-in: keystrokes go through `beforeinput` → (native insertion unless
 * cancelled) → `input`, exactly the event pair Maskito listens to in the browser. The Playwright spec
 * (e2e/time-input.spec.ts) runs the same keys in Chromium on the real component.
 */
class FakeInput extends EventTarget {
  readonly nodeName = 'INPUT';
  readonly isContentEditable = false;
  readonly maxLength = -1;
  value = '';
  selectionStart = 0;
  selectionEnd = 0;
  matches(selector: string): boolean {
    return selector === ':focus';
  }
  setSelectionRange(from: number, to: number): void {
    this.selectionStart = from;
    this.selectionEnd = to;
  }
  select(): void {
    this.setSelectionRange(0, this.value.length);
  }
}

class FakeInputEvent extends Event {
  readonly inputType: string;
  readonly data: string | null;
  constructor(type: string, init: { inputType?: string; data?: string | null; cancelable?: boolean; bubbles?: boolean } = {}) {
    super(type, init);
    this.inputType = init.inputType ?? '';
    this.data = init.data ?? null;
  }
}
(globalThis as { InputEvent?: unknown }).InputEvent ??= FakeInputEvent;

/** A time field driven by Maskito; `period` is what the mask reported (the component's toggle). */
function field(toggle: DayPeriod) {
  const el = new FakeInput();
  let period: DayPeriod = toggle;
  new Maskito(el as unknown as HTMLInputElement, time12MaskOptions((p) => (period = p)));
  const fire = (inputType: string, data: string | null, native: () => void) => {
    const before = new FakeInputEvent('beforeinput', { inputType, data, cancelable: true });
    el.dispatchEvent(before);
    if (before.defaultPrevented) return;
    native();
    el.dispatchEvent(new FakeInputEvent('input', { inputType, data }));
  };
  const insert = (data: string, inputType = 'insertText') =>
    fire(inputType, data, () => {
      const { selectionStart: a, selectionEnd: b, value } = el;
      el.value = `${value.slice(0, a)}${data}${value.slice(b)}`;
      el.setSelectionRange(a + data.length, a + data.length);
    });
  return {
    el,
    /** keys one by one (pressSequentially) */
    type: (keys: string) => {
      for (const k of keys) insert(k);
    },
    /** the whole text in one insertion over everything (Playwright fill, paste) */
    fill: (text: string) => {
      el.select();
      insert(text, 'insertFromPaste');
    },
    backspace: () =>
      fire('deleteContentBackward', null, () => {
        const { selectionStart: a, selectionEnd: b, value } = el;
        const from = a === b ? Math.max(0, a - 1) : a;
        el.value = `${value.slice(0, from)}${value.slice(b)}`;
        el.setSelectionRange(from, from);
      }),
    caret: (at: number, to = at) => el.setSelectionRange(at, to),
    /** what <ecms-time-input> stores after a blur */
    stored: (): string | null => {
      const done = settleTime12(el.value);
      if (done.period) period = done.period;
      return from12(done.text, period);
    },
  };
}

describe('12h time field under Maskito (keystrokes)', () => {
  it('stores what was typed on the 12-hour clock, for both periods', () => {
    const cases: [keys: string, shown: string, am: string, pm: string][] = [
      ['1:30', '01:30', '01:30', '13:30'],
      ['2:00', '02:00', '02:00', '14:00'],
      ['2:30', '02:30', '02:30', '14:30'],
      ['1:45', '01:45', '01:45', '13:45'],
      ['12:15', '12:15', '00:15', '12:15'],
      ['9', '09:', '09:00', '21:00'],
      ['10:5', '10:5', '10:50', '22:50'],
      ['٤:٣٠', '04:30', '04:30', '16:30'],
      ['130', '01:30', '01:30', '13:30'],
      ['200', '02:00', '02:00', '14:00'],
    ];
    for (const [keys, shown, am, pm] of cases) {
      for (const [toggle, want] of [['am', am], ['pm', pm]] as const) {
        const f = field(toggle);
        f.type(keys);
        expect(f.el.value, `«${keys}» shows`).toBe(shown);
        expect(f.stored(), `«${keys}» ${toggle}`).toBe(want);
      }
    }
  });

  it('converts 24h hours typed key by key whatever the toggle says', () => {
    for (const toggle of ['am', 'pm'] as const) {
      for (const [keys, want] of [['16:00', '16:00'], ['13:00', '13:00'], ['20:30', '20:30'], ['00:15', '00:15'], ['1930', '19:30'], ['21', '21:00']]) {
        const f = field(toggle);
        f.type(keys!);
        expect(f.stored(), `«${keys}» ${toggle}`).toBe(want);
      }
    }
  });

  it('fill / paste: 13–23 and 00 convert, 01–12 keep the toggle, a written period wins', () => {
    const cases: [text: string, toggle: DayPeriod, want: string][] = [
      ['16:00', 'am', '16:00'],
      ['00:30', 'pm', '00:30'],
      ['09:00', 'pm', '21:00'],
      ['09:00', 'am', '09:00'],
      ['12:00', 'pm', '12:00'],
      ['12:00', 'am', '00:00'],
      ['9:00 am', 'pm', '09:00'],
      ['4:30 pm', 'am', '16:30'],
      ['٤ م', 'am', '16:00'],
    ];
    for (const [text, toggle, want] of cases) {
      const f = field(toggle);
      f.fill(text);
      expect(f.stored(), `fill «${text}» ${toggle}`).toBe(want);
    }
  });

  it('Backspace walks back over the added colon; a digit inside the text is overwritten', () => {
    const f = field('pm');
    f.type('4');
    expect(f.el.value).toBe('04:');
    f.backspace();
    expect(f.el.value).toBe('0');
    f.type('5:15');
    expect(f.el.value).toBe('05:15');
    f.caret(3);
    f.type('4');
    expect(f.el.value).toBe('05:45');
    expect(f.stored()).toBe('17:45');
    f.caret(0);
    f.type('05'); // typing over the same digits moves on
    expect(f.el.value).toBe('05:45');
    expect(f.el.selectionStart).toBe(3);
    f.caret(2);
    f.backspace(); // the 5 of the hour
    expect(f.el.value).toBe('0:45');
    f.type('6');
    expect(f.el.value).toBe('06:45');
  });
});
