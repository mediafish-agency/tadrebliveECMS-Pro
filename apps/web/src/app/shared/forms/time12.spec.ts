import { describe, expect, it } from 'vitest';
import type { AbstractControl } from '@angular/forms';
import type { FieldDef } from '@ecms/shared';
import { maskitoTransform } from '@maskito/core';
import {
  cairoHhmm, completeTime12, formatTime12, from12, fromMinutes, hours24To12, minutesOf, parseTimeText, periodOf, stepTime, to12,
  type DayPeriod,
} from './time12';
import { time12MaskOptions } from './time12-mask';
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

describe('hours24To12 (while typing)', () => {
  it('converts a complete 24h-only hour and keeps the rest', () => {
    expect(hours24To12('16')).toEqual({ text: '04', period: 'pm' });
    expect(hours24To12('16:3')).toEqual({ text: '04:3', period: 'pm' });
    expect(hours24To12('00:15')).toEqual({ text: '12:15', period: 'am' });
  });

  it('leaves 12h hours and half-typed hours alone', () => {
    for (const ok of ['', '1', '0', '01', '12', '12:30', '09:00']) expect(hours24To12(ok)).toBeNull();
  });
});

describe('completeTime12 (leaving a half-typed field)', () => {
  it('fills the minutes', () => {
    expect(completeTime12('4')).toBe('04:00');
    expect(completeTime12('04')).toBe('04:00');
    expect(completeTime12('04:')).toBe('04:00');
    expect(completeTime12('04:3')).toBe('04:30');
  });

  it('keeps complete or unreadable text', () => {
    expect(completeTime12('04:30')).toBe('04:30');
    expect(completeTime12('')).toBe('');
    expect(completeTime12('0')).toBe('0');
    expect(completeTime12('ab')).toBe('ab');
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

  it('keeps a 12h value and the period untouched', () => {
    expect(run('04:30')).toEqual({ value: '04:30', period: null });
    expect(run('12:00')).toEqual({ value: '12:00', period: null });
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
