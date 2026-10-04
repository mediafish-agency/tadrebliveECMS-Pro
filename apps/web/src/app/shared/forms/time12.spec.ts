import { describe, expect, it } from 'vitest';
import type { AbstractControl } from '@angular/forms';
import type { FieldDef } from '@ecms/shared';
import { maskitoTransform } from '@maskito/core';
import {
  cairoHhmm, formatTime12, from12, fromMinutes, hourOf, minutesOf, parseTimeText, periodOf, settleTime12, stepTime, to12,
  type DayPeriod,
} from './time12';
import { deleteTime12, insertTime12, isTime12Draft, normalizeTime12, time12MaskOptions, typeKey } from './time12-mask';
import { time24Validator, validatorsFor } from './validators';

describe('from12 (what the input shows → the stored HH:mm)', () => {
  it('maps 12 ص to midnight and 12 م to noon', () => {
    expect(from12('12:00', 'am')).toBe('00:00');
    expect(from12('12:00', 'pm')).toBe('12:00');
    expect(from12('12:30', 'am')).toBe('00:30');
    expect(from12('12:30', 'pm')).toBe('12:30');
  });

  it('adds 12 hours in the afternoon only', () => {
    expect(from12('04:00', 'pm')).toBe('16:00');
    expect(from12('04:00', 'am')).toBe('04:00');
    expect(from12('11:59', 'pm')).toBe('23:59');
    expect(from12('1:05', 'am')).toBe('01:05');
  });

  it('reads Arabic-Indic digits', () => {
    expect(from12('٠٤:٣٠', 'pm')).toBe('16:30');
  });

  it('rejects anything that is not a 12h time', () => {
    for (const bad of ['00:30', '13:00', '04:60', '04:', '4', '', 'abc', '04:3']) expect(from12(bad, 'am')).toBeNull();
  });
});

describe('to12 (stored HH:mm → input)', () => {
  it('splits a 24h time into hh:mm and the period', () => {
    expect(to12('16:00')).toEqual({ text: '04:00', period: 'pm' });
    expect(to12('00:00')).toEqual({ text: '12:00', period: 'am' });
    expect(to12('00:30')).toEqual({ text: '12:30', period: 'am' });
    expect(to12('12:00')).toEqual({ text: '12:00', period: 'pm' });
    expect(to12('09:05')).toEqual({ text: '09:05', period: 'am' });
  });

  it('accepts the API seconds and Arabic-Indic digits', () => {
    expect(to12('18:30:00')).toEqual({ text: '06:30', period: 'pm' });
    expect(to12('١٦:٠٠')).toEqual({ text: '04:00', period: 'pm' });
  });

  it('round-trips every minute of the day', () => {
    for (let m = 0; m < 1440; m++) {
      const v = fromMinutes(m);
      const t = to12(v)!;
      expect(from12(t.text, t.period)).toBe(v);
    }
  });

  it('returns null for invalid values', () => {
    for (const bad of [null, undefined, '', '24:00', '7:00', '16:0', 'x']) expect(to12(bad)).toBeNull();
  });
});

describe('parseTimeText (typed / pasted text)', () => {
  it('turns a 24h time into 12h + م', () => {
    expect(parseTimeText('16:00')).toEqual({ text: '04:00', period: 'pm' });
    expect(parseTimeText('23:45')).toEqual({ text: '11:45', period: 'pm' });
    expect(parseTimeText('00:15')).toEqual({ text: '12:15', period: 'am' });
    expect(parseTimeText('1630')).toEqual({ text: '04:30', period: 'pm' });
  });

  it('leaves the period to the field when the text does not decide it', () => {
    expect(parseTimeText('9:15')).toEqual({ text: '09:15', period: null });
    expect(parseTimeText('12:00')).toEqual({ text: '12:00', period: null });
    expect(parseTimeText('4')).toEqual({ text: '04:00', period: null });
  });

  it('reads written periods in English and Arabic', () => {
    expect(parseTimeText('4:00 pm')).toEqual({ text: '04:00', period: 'pm' });
    expect(parseTimeText('4:00PM')).toEqual({ text: '04:00', period: 'pm' });
    expect(parseTimeText('10:30 a.m.')).toEqual({ text: '10:30', period: 'am' });
    expect(parseTimeText('4 م')).toEqual({ text: '04:00', period: 'pm' });
    expect(parseTimeText('8:30 ص')).toEqual({ text: '08:30', period: 'am' });
    expect(parseTimeText('7 مساءً')).toEqual({ text: '07:00', period: 'pm' });
    expect(parseTimeText('9 صباحًا')).toEqual({ text: '09:00', period: 'am' });
    expect(parseTimeText('16:00 م')).toEqual({ text: '04:00', period: 'pm' });
  });

  it('reads Arabic-Indic digits', () => {
    expect(parseTimeText('٤:٣٠ م')).toEqual({ text: '04:30', period: 'pm' });
    expect(parseTimeText('١٦:٠٠')).toEqual({ text: '04:00', period: 'pm' });
  });

  it('takes one minute digit as the tens', () => {
    expect(parseTimeText('4:3')).toEqual({ text: '04:30', period: null });
  });

  it('rejects text that is not a time', () => {
    for (const bad of ['', 'abc', '25:00', '4:60', '13:00 ص', '00:30 pm', '4:00 xm', '123456', ':30']) expect(parseTimeText(bad)).toBeNull();
  });
});

describe('periodOf', () => {
  it('knows the period words', () => {
    for (const w of ['a', 'A', 'am', 'AM', 'a.m.', 'ص', 'صباحا', 'صباحًا', 'الصبح']) expect(periodOf(w)).toBe('am');
    for (const w of ['p', 'P', 'pm', 'p.m.', 'م', 'مساء', 'مساءً', 'بالليل', 'الضهر', 'العصر']) expect(periodOf(w)).toBe('pm');
    for (const w of ['', 'x', '4', 'من']) expect(periodOf(w)).toBeNull();
  });
});

describe('hourOf', () => {
  it('reads 12h hours and converts 24h-only ones', () => {
    expect(hourOf('4')).toEqual({ text: '04', period: null });
    expect(hourOf('12')).toEqual({ text: '12', period: null });
    expect(hourOf('00')).toEqual({ text: '12', period: 'am' });
    expect(hourOf('13')).toEqual({ text: '01', period: 'pm' });
    expect(hourOf('23')).toEqual({ text: '11', period: 'pm' });
    for (const bad of ['', '0', '24', '99', 'x', '123']) expect(hourOf(bad)).toBeNull();
  });
});

describe('settleTime12 (leaving a half-typed field)', () => {
  it('fills the minutes and pads the hour', () => {
    expect(settleTime12('4')).toEqual({ text: '04:00', period: null });
    expect(settleTime12('04')).toEqual({ text: '04:00', period: null });
    expect(settleTime12('04:')).toEqual({ text: '04:00', period: null });
    expect(settleTime12('04:3')).toEqual({ text: '04:30', period: null });
    expect(settleTime12('10:5')).toEqual({ text: '10:50', period: null });
    expect(settleTime12('4:30')).toEqual({ text: '04:30', period: null });
  });

  it('reads an hour that only exists on the 24h clock as one', () => {
    expect(settleTime12('13')).toEqual({ text: '01:00', period: 'pm' });
    expect(settleTime12('20')).toEqual({ text: '08:00', period: 'pm' });
    expect(settleTime12('00')).toEqual({ text: '12:00', period: 'am' });
  });

  it('keeps complete or unreadable text', () => {
    expect(settleTime12('04:30')).toEqual({ text: '04:30', period: null });
    for (const t of ['', '0', '0:30', ':30', 'ab', '24']) expect(settleTime12(t)).toEqual({ text: t, period: null });
  });
});

/** Keys typed one by one at the end of the field (what Maskito hands insertTime12 on every keystroke). */
function typeSeq(keys: string, start = ''): { text: string; period: DayPeriod | null } {
  let text = start;
  let period: DayPeriod | null = null;
  for (const k of keys) {
    const r = insertTime12(text, [text.length, text.length], k);
    if (r.period) period = r.period;
    if (r.text !== null) text = r.text;
  }
  return { text, period };
}

/** What the component stores for typed keys + a blur, with the toggle on `toggle` until the input decides. */
function stored(keys: string, toggle: DayPeriod): string | null {
  const typed = typeSeq(keys);
  const done = settleTime12(typed.text);
  return from12(done.text, done.period ?? typed.period ?? toggle);
}

describe('typing key by key is a 12-hour clock', () => {
  it('stores the 12h time with either period (review cases)', () => {
    const cases: [string, string, string][] = [
      ['1:30', '01:30', '13:30'],
      ['2:00', '02:00', '14:00'],
      ['2:30', '02:30', '14:30'],
      ['1:45', '01:45', '13:45'],
      ['12:15', '00:15', '12:15'],
      ['9', '09:00', '21:00'],
      ['10:5', '10:50', '22:50'],
      ['٤:٣٠', '04:30', '16:30'],
      ['01:30', '01:30', '13:30'],
      ['11:05', '11:05', '23:05'],
    ];
    for (const [keys, am, pm] of cases) {
      expect(stored(keys, 'am'), `${keys} ص`).toBe(am);
      expect(stored(keys, 'pm'), `${keys} م`).toBe(pm);
    }
  });

  it('never turns a minute digit into an hour digit', () => {
    expect(typeSeq('1:30').text).toBe('01:30');
    expect(typeSeq('2:0').text).toBe('02:0');
    expect(typeSeq('1:4').text).toBe('01:4');
    expect(typeSeq('04:305').text).toBe('04:30'); // a full field takes no more digits
  });

  it('auto-inserts the colon after a typed colon or a 2-digit hour', () => {
    expect(typeSeq('1').text).toBe('1');
    expect(typeSeq('1:').text).toBe('01:');
    expect(typeSeq('2:').text).toBe('02:');
    expect(typeSeq('10').text).toBe('10:');
    expect(typeSeq('12').text).toBe('12:');
    expect(typeSeq('07').text).toBe('07:');
    expect(typeSeq('4').text).toBe('04:');
    expect(typeSeq('4:').text).toBe('04:'); // the colon is already there
    expect(typeSeq('4:7').text).toBe('04:07'); // no 70 minutes
  });

  it('reads three digits without a colon as h:mm (phone number pads have no colon)', () => {
    expect(typeSeq('130')).toEqual({ text: '01:30', period: null });
    expect(typeSeq('200')).toEqual({ text: '02:00', period: null });
    expect(typeSeq('230')).toEqual({ text: '02:30', period: null });
    expect(typeSeq('245')).toEqual({ text: '02:45', period: null });
    expect(typeSeq('945')).toEqual({ text: '09:45', period: null });
    expect(typeSeq('1215')).toEqual({ text: '12:15', period: null });
  });

  it('converts hours that only exist on the 24h clock and sets the period', () => {
    expect(typeSeq('16:00')).toEqual({ text: '04:00', period: 'pm' });
    expect(typeSeq('16')).toEqual({ text: '04:', period: 'pm' });
    expect(typeSeq('1930')).toEqual({ text: '07:30', period: 'pm' });
    expect(typeSeq('13:00')).toEqual({ text: '01:00', period: 'pm' });
    expect(typeSeq('20:00')).toEqual({ text: '08:00', period: 'pm' });
    expect(typeSeq('23:59')).toEqual({ text: '11:59', period: 'pm' });
    expect(typeSeq('00:15')).toEqual({ text: '12:15', period: 'am' });
    expect(stored('13:00', 'am')).toBe('13:00');
    expect(stored('20:00', 'am')).toBe('20:00');
    expect(stored('00:15', 'pm')).toBe('00:15');
  });

  it('lets the next key decide 13–15 and 20–23, and a blur reads them as 24h hours', () => {
    expect(typeSeq('13')).toEqual({ text: '13', period: null });
    expect(typeSeq('21')).toEqual({ text: '21', period: null });
    expect(stored('13', 'am')).toBe('13:00');
    expect(stored('21', 'am')).toBe('21:00');
  });

  it('refuses keys that make no time', () => {
    expect(typeSeq('26').text).toBe('2');
    expect(typeSeq(':').text).toBe('');
    expect(typeSeq('0:').text).toBe('0');
    expect(insertTime12('04:30', [5, 5], '1').text).toBeNull();
    expect(insertTime12('', [0, 0], ':').text).toBeNull();
  });

  it('typeKey: one key at the end of the text', () => {
    expect(typeKey('', '0')).toEqual({ text: '0', period: null });
    expect(typeKey('0', '0')).toEqual({ text: '12:', period: 'am' });
    expect(typeKey('1', '7')).toEqual({ text: '05:', period: 'pm' });
    expect(typeKey('2', '4')).toEqual({ text: '02:4', period: null });
    expect(typeKey('2', '7')).toBeNull();
    expect(typeKey('14', ':')).toEqual({ text: '02:', period: 'pm' });
    expect(typeKey('14', '5')).toEqual({ text: '01:45', period: null });
    expect(typeKey('04', '3')).toEqual({ text: '04:3', period: null }); // the colon was deleted
    expect(typeKey('04:3', '0')).toEqual({ text: '04:30', period: null });
    expect(typeKey('04:30', '0')).toBeNull();
  });
});

describe('the whole field in one go (fill, paste)', () => {
  const fill = (text: string, value = '') => insertTime12(value, [0, value.length], text);

  it('converts 13–23 and 00, and keeps the toggle for 01–12', () => {
    expect(fill('16:00')).toEqual({ text: '04:00', caret: 5, period: 'pm' });
    expect(fill('21:00')).toEqual({ text: '09:00', caret: 5, period: 'pm' });
    expect(fill('00:30')).toEqual({ text: '12:30', caret: 5, period: 'am' });
    expect(fill('09:00')).toEqual({ text: '09:00', caret: 5, period: null });
    expect(fill('12:00')).toEqual({ text: '12:00', caret: 5, period: null });
    expect(fill('16:00', '04:30')).toEqual({ text: '04:00', caret: 5, period: 'pm' });
  });

  it('lets a written period win', () => {
    expect(fill('9:00 am').period).toBe('am');
    expect(fill('4:30 pm')).toEqual({ text: '04:30', caret: 5, period: 'pm' });
    expect(fill('٤ م')).toEqual({ text: '04:00', caret: 5, period: 'pm' });
    expect(fill('8:30 ص')).toEqual({ text: '08:30', caret: 5, period: 'am' });
  });

  it('types half a time key by key', () => {
    expect(fill('4:')).toEqual({ text: '04:', caret: 3, period: null });
    expect(fill('9')).toEqual({ text: '09:', caret: 3, period: null });
  });

  it('sets only the period for a period word on its own', () => {
    expect(insertTime12('04:30', [5, 5], 'م')).toEqual({ text: null, caret: 5, period: 'pm' });
    expect(insertTime12('04:30', [5, 5], 'p')).toEqual({ text: null, caret: 5, period: 'pm' });
    expect(insertTime12('', [0, 0], 'صباحًا')).toEqual({ text: null, caret: 0, period: 'am' });
    expect(insertTime12('04:30', [5, 5], 'x')).toEqual({ text: null, caret: 5, period: null });
  });
});

describe('fixing a digit inside the text', () => {
  it('overwrites the next digit when inserting would break the time', () => {
    expect(insertTime12('04:30', [3, 3], '4')).toEqual({ text: '04:40', caret: 4, period: null });
    expect(insertTime12('04:30', [1, 1], '1')).toEqual({ text: '01:30', caret: 3, period: null });
    expect(insertTime12('04:30', [2, 2], '5')).toEqual({ text: '04:50', caret: 4, period: null }); // steps over the colon
  });

  it('inserts when the result is still a time, and pads a first hour digit of 2–9', () => {
    expect(insertTime12('0:30', [1, 1], '5')).toEqual({ text: '05:30', caret: 2, period: null });
    expect(insertTime12('04:30', [0, 2], '1')).toEqual({ text: '1:30', caret: 1, period: null });
    expect(insertTime12('10:30', [0, 0], '4')).toEqual({ text: '04:30', caret: 3, period: null });
  });

  it('refuses digits that make no time', () => {
    expect(insertTime12('04:30', [3, 3], '7').text).toBeNull();
    expect(insertTime12('04:30', [2, 2], ':').text).toBeNull();
  });
});

describe('deleteTime12', () => {
  it('deletes at the end; Backspace on the added colon takes the hour digit with it', () => {
    expect(deleteTime12('04:30', [4, 5], true)).toEqual([4, 5]);
    expect(deleteTime12('04:', [2, 3], true)).toEqual([1, 3]);
    expect(deleteTime12('04:', [3, 3], true)).toEqual([1, 3]);
    expect(deleteTime12('04:', [2, 3], false)).toEqual([2, 3]);
    expect(deleteTime12('04:30', [0, 5], true)).toEqual([0, 5]);
  });

  it('deletes inside the text only when a time draft is left', () => {
    expect(deleteTime12('04:30', [1, 2], true)).toEqual([1, 2]); // → 0:30
    expect(deleteTime12('04:30', [0, 2], true)).toEqual([0, 2]); // → :30
    expect(deleteTime12('04:30', [2, 3], true)).toEqual([2, 2]); // the colon: the caret steps over it
    expect(deleteTime12('04:30', [2, 3], false)).toEqual([3, 3]);
    expect(deleteTime12('12:30', [0, 1], true)).toEqual([0, 1]); // → 2:30
  });
});

describe('isTime12Draft / normalizeTime12', () => {
  it('knows what the field may hold', () => {
    for (const ok of ['', '0', '1', '04', '12', '04:', '04:3', '04:30', '4:30', '0:30', ':30']) expect(isTime12Draft(ok), ok).toBe(true);
    for (const bad of ['13', '00', '00:30', '16:00', '04:7', '04:300', '123', 'a']) expect(isTime12Draft(bad), bad).toBe(false);
  });

  it('turns text that bypassed the keys (autofill, IME) into a draft', () => {
    expect(normalizeTime12('04:30')).toEqual({ text: '04:30', period: null });
    expect(normalizeTime12('13')).toEqual({ text: '13', period: null });
    expect(normalizeTime12('16:00')).toEqual({ text: '04:00', period: 'pm' });
    expect(normalizeTime12('4م')).toEqual({ text: '04:00', period: 'pm' });
    expect(normalizeTime12('1630')).toEqual({ text: '04:30', period: 'pm' });
  });
});

describe('stepTime (↑/↓)', () => {
  it('steps by the step and snaps to it first', () => {
    expect(stepTime('16:00', 1)).toBe('16:05');
    expect(stepTime('16:00', -1)).toBe('15:55');
    expect(stepTime('16:07', 1)).toBe('16:10');
    expect(stepTime('16:07', -1)).toBe('16:05');
    expect(stepTime('16:00', 1, 15)).toBe('16:15');
    expect(stepTime('16:00', 3, 15)).toBe('16:45');
  });

  it('crosses 12 and wraps around midnight', () => {
    expect(stepTime('11:55', 1)).toBe('12:00');
    expect(stepTime('23:55', 1)).toBe('00:00');
    expect(stepTime('00:00', -1)).toBe('23:55');
  });
});

describe('formatTime12 (display)', () => {
  it('shows ص/م in Arabic and AM/PM in English without a leading zero', () => {
    expect(formatTime12('16:00', { lang: 'ar' })).toBe('4:00 م');
    expect(formatTime12('16:00', { lang: 'en' })).toBe('4:00 PM');
    expect(formatTime12('09:05:00', { lang: 'ar' })).toBe('9:05 ص');
    expect(formatTime12('00:30', { lang: 'en' })).toBe('12:30 AM');
    expect(formatTime12('12:00', { lang: 'ar' })).toBe('12:00 م');
  });

  it('uses Arabic-Indic digits when asked (Arabic only)', () => {
    expect(formatTime12('16:30', { lang: 'ar', arabicDigits: true })).toBe('٤:٣٠ م');
    expect(formatTime12('16:30', { lang: 'en', arabicDigits: true })).toBe('4:30 PM');
  });

  it('is empty for missing or invalid values', () => {
    expect(formatTime12(null, { lang: 'ar' })).toBe('');
    expect(formatTime12('25:00', { lang: 'ar' })).toBe('');
  });
});

describe('minutesOf / cairoHhmm', () => {
  it('counts minutes since midnight', () => {
    expect(minutesOf('16:30')).toBe(990);
    expect(minutesOf('bad')).toBeNull();
  });

  it('reads a timestamp in Cairo time', () => {
    expect(cairoHhmm(new Date('2026-01-15T14:05:00Z'))).toBe('16:05'); // EET, UTC+2
  });
});

describe('time12MaskOptions (Maskito)', () => {
  const run = (value: string): { value: string; period: DayPeriod | null } => {
    let period: DayPeriod | null = null;
    const out = maskitoTransform(value, time12MaskOptions((p) => (period = p)));
    return { value: out, period };
  };

  it('turns a 24h value into 12h and reports the period', () => {
    expect(run('16:00')).toEqual({ value: '04:00', period: 'pm' });
    expect(run('00:30')).toEqual({ value: '12:30', period: 'am' });
  });

  it('keeps a 12h value, a half-typed one and the period untouched', () => {
    expect(run('04:30')).toEqual({ value: '04:30', period: null });
    expect(run('12:00')).toEqual({ value: '12:00', period: null });
    expect(run('01:')).toEqual({ value: '01:', period: null });
    expect(run('13')).toEqual({ value: '13', period: null });
  });
});

describe('time24Validator', () => {
  const check = (value: unknown) => time24Validator({ value } as AbstractControl);

  it('accepts empty values and 24h times (with the API seconds)', () => {
    for (const ok of [null, undefined, '', '00:00', '16:00', '23:59', '16:00:00']) expect(check(ok)).toBeNull();
  });

  it('flags half-typed or impossible times with the «time» key', () => {
    for (const bad of ['04:', '4', '24:00', '16:60', '4:00 pm']) expect(check(bad)).toEqual({ time: true });
  });

  it('is part of the registry validators of a time field', () => {
    expect(validatorsFor({ type: 'time', label: { ar: 'من', en: 'From' } } as FieldDef)).toContain(time24Validator);
  });
});
