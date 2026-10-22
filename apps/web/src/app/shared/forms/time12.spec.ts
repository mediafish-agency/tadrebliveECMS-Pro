import { describe, expect, it } from 'vitest';
import type { AbstractControl } from '@angular/forms';
import type { FieldDef } from '@ecms/shared';
import {
  cairoHhmm, commitTime12, formatTime12, from12, fromMinutes, minutesOf, parseTime12, periodOf, stepTime, to12, type DayPeriod,
} from '@ecms/client/format/time12';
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

/** parseTime12 with the toggle on ص and on م: [text, stored with ص, stored with م] (null = not a time). */
function both(text: string): [string | null, string | null] {
  return [parseTime12(text, 'am'), parseTime12(text, 'pm')];
}

describe('parseTime12 — the rules of docs/DESIGN.md «Time parsing»', () => {
  it('rule 1: Arabic-Indic and Persian digits read as 0–9; direction marks are dropped', () => {
    expect(parseTime12('٤:٣٠ م', 'am')).toBe('16:30');
    expect(parseTime12('١٦:٠٠', 'am')).toBe('16:00');
    expect(parseTime12('۴:۳۰', 'pm')).toBe('16:30');
    expect(parseTime12('٤٣٠', 'am')).toBe('04:30');
    expect(parseTime12('\u200f٤:٣٠ م', 'am')).toBe('16:30'); // copied from a shown «٤:٣٠ م»
  });

  it('rule 2: separators : . ٫ and space are optional; one at the start or end is ignored', () => {
    for (const t of ['4:30', '4.30', '4٫30', '٤٫٣٠', '4 30', '430', '04:30', '0430', '4 : 30']) expect(both(t), t).toEqual(['04:30', '16:30']);
    expect(both('4:')).toEqual(['04:00', '16:00']);
    expect(both('4.')).toEqual(['04:00', '16:00']);
    expect(both(' 4:30 ')).toEqual(['04:30', '16:30']);
  });

  it('rule 3: a marker before or after, any case, wins over the toggle', () => {
    for (const t of ['4 pm', '4pm', '4 PM', '4 p', '4P', '4 p.m.', '4:00 pm', '4 م', '4م', 'م 4', '4 مساء', '4 مساءً', 'pm 4', '٤ م']) {
      expect(both(t), t).toEqual(['16:00', '16:00']);
    }
    for (const t of ['9 am', '9AM', '9 a', '9 a.m.', '9:00 ص', 'ص 9', '9 صباحا', '9 صباحًا', 'am 9', '٩ ص']) {
      expect(both(t), t).toEqual(['09:00', '09:00']);
    }
    expect(both('4:30 م')).toEqual(['16:30', '16:30']);
    expect(both('12:15 am')).toEqual(['00:15', '00:15']);
    expect(both('12:15 pm')).toEqual(['12:15', '12:15']);
  });

  it('rule 3: two markers or any other letters → not a time', () => {
    for (const t of ['am 4 pm', 'ص 4 م', '4 xm', '4 مساءx', 'abc', 'four', '4a30', 'ص', 'pm', '4,30', '4-30']) expect(both(t), t).toEqual([null, null]);
  });

  it('rule 4: 1–2 digits are the hour', () => {
    expect(both('4')).toEqual(['04:00', '16:00']);
    expect(both('04')).toEqual(['04:00', '16:00']);
    expect(both('12')).toEqual(['00:00', '12:00']);
    expect(both('16')).toEqual(['16:00', '16:00']);
  });

  it('rule 4: 3 digits are h:mm', () => {
    expect(both('130')).toEqual(['01:30', '13:30']);
    expect(both('115')).toEqual(['01:15', '13:15']);
    expect(both('120')).toEqual(['01:20', '13:20']);
    expect(both('945')).toEqual(['09:45', '21:45']);
    expect(both('200')).toEqual(['02:00', '14:00']);
  });

  it('rule 4: 4 digits are hh:mm', () => {
    expect(both('1430')).toEqual(['14:30', '14:30']);
    expect(both('0930')).toEqual(['09:30', '21:30']); // hour 09 → rule 6: the toggle's period
    expect(both('1215')).toEqual(['00:15', '12:15']);
    expect(both('0000')).toEqual(['00:00', '00:00']);
  });

  it('rule 4: 5+ digits, a 1-digit minute or 3 hour digits → not a time; seconds are dropped', () => {
    for (const t of ['14300', '123456', '4:3', '10:5', '123:45', '1:2:3', '4:30:60']) expect(both(t), t).toEqual([null, null]);
    expect(both('16:00:00')).toEqual(['16:00', '16:00']);
    expect(both('04:30:00')).toEqual(['04:30', '16:30']);
  });

  it('rule 5: hour 13–23 or 0/00 is the 24-hour clock and sets the period', () => {
    expect(both('16:00')).toEqual(['16:00', '16:00']);
    expect(both('13:00')).toEqual(['13:00', '13:00']);
    expect(both('13')).toEqual(['13:00', '13:00']);
    expect(both('23:59')).toEqual(['23:59', '23:59']);
    expect(both('00:30')).toEqual(['00:30', '00:30']);
    expect(both('0030')).toEqual(['00:30', '00:30']);
    expect(both('0')).toEqual(['00:00', '00:00']);
    expect(both('16:00 م')).toEqual(['16:00', '16:00']); // a marker that agrees
    expect(both('00:30 am')).toEqual(['00:30', '00:30']);
  });

  it('rule 5: a marker that contradicts a 24-hour hour → not a time', () => {
    for (const t of ['16:00 ص', '13 am', '00:30 م', '0 pm']) expect(both(t), t).toEqual([null, null]);
  });

  it('rule 6: hour 1–12 without a marker takes the toggle period', () => {
    expect(both('12:15')).toEqual(['00:15', '12:15']);
    expect(both('12:00')).toEqual(['00:00', '12:00']);
    expect(both('09:00')).toEqual(['09:00', '21:00']);
    expect(both('1:05')).toEqual(['01:05', '13:05']);
    expect(both('11:59')).toEqual(['11:59', '23:59']);
  });

  it('rule 7: minutes 00–59, hours up to 23', () => {
    for (const t of ['24:00', '24', '2400', '12:60', '1260', '4:99', '99', '25:00', '160']) expect(both(t), t).toEqual([null, null]);
  });

  it('empty text is not a time (the field stores null for it)', () => {
    expect(both('')).toEqual([null, null]);
    expect(both('   ')).toEqual([null, null]);
  });

  it('every stored time survives what the field shows for it', () => {
    for (let m = 0; m < 1440; m++) {
      const v = fromMinutes(m);
      const t = to12(v)!;
      expect(parseTime12(t.text, t.period)).toBe(v); // what the field shows, in its period
      expect(parseTime12(v, t.period)).toBe(v); // the stored 'HH:mm' itself (fill('16:00'), fill('09:00') on ص)
      const h = Number(v.slice(0, 2));
      if (h === 0 || h > 12) expect(both(v)).toEqual([v, v]); // a 24-hour hour ignores the toggle
    }
  });
});

describe('commitTime12 (blur, Enter, the toggle)', () => {
  it('shows the canonical hh:mm and the period of a time', () => {
    expect(commitTime12('1430', 'am')).toEqual({ text: '02:30', period: 'pm', value: '14:30' });
    expect(commitTime12('16', 'am')).toEqual({ text: '04:00', period: 'pm', value: '16:00' });
    expect(commitTime12('٤:٣٠ م', 'am')).toEqual({ text: '04:30', period: 'pm', value: '16:30' });
    expect(commitTime12('4 pm', 'am')).toEqual({ text: '04:00', period: 'pm', value: '16:00' });
    expect(commitTime12('115', 'am')).toEqual({ text: '01:15', period: 'am', value: '01:15' });
    expect(commitTime12('12:15', 'pm')).toEqual({ text: '12:15', period: 'pm', value: '12:15' });
    expect(commitTime12('12:15', 'am')).toEqual({ text: '12:15', period: 'am', value: '00:15' });
    expect(commitTime12('00:30', 'pm')).toEqual({ text: '12:30', period: 'am', value: '00:30' });
  });

  it('keeps text that is not a time exactly as typed; its value is that text, never a guess', () => {
    expect(commitTime12('12:60', 'pm')).toEqual({ text: '12:60', period: 'pm', value: '12:60' });
    expect(commitTime12('24:00', 'am')).toEqual({ text: '24:00', period: 'am', value: '24:00' });
    expect(commitTime12('abc', 'pm')).toEqual({ text: 'abc', period: 'pm', value: 'abc' });
    expect(commitTime12('٤:٣', 'pm')).toEqual({ text: '٤:٣', period: 'pm', value: '4:3' });
    for (const bad of ['12:60', '24:00', 'abc', '4:3', '16:00 ص']) expect(time24Validator({ value: commitTime12(bad, 'pm').value } as AbstractControl)).toEqual({ time: true });
  });

  it('empties to null and keeps the period asked for', () => {
    expect(commitTime12('', 'am')).toEqual({ text: '', period: 'am', value: null });
    expect(commitTime12('  ', 'pm')).toEqual({ text: '', period: 'pm', value: null });
  });
});

describe('periodOf', () => {
  it('knows the markers, any case, with or without dots and harakat', () => {
    for (const w of ['a', 'A', 'am', 'AM', 'a.m.', 'A.M', 'ص', 'صباح', 'صباحا', 'صباحًا', 'صباحاً']) expect(periodOf(w), w).toBe('am');
    for (const w of ['p', 'P', 'pm', 'PM', 'p.m.', 'م', 'مسا', 'مساء', 'مساءً', 'مساءا']) expect(periodOf(w), w).toBe('pm');
    for (const w of ['', 'x', '4', 'من', 'm', 'الضهر']) expect(periodOf(w), w).toBeNull();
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
