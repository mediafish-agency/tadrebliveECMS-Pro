import { describe, expect, it } from 'vitest';
import {
  e164ToLocal,
  formatEgPhone,
  isEgMobile,
  normalizeEgMobile,
  normalizeEgPhone,
  toLocalEgPhone,
  whatsappNumber,
} from '../src/eg/phone.js';

describe('normalizeEgMobile — accepted variants', () => {
  it.each([
    ['01012345678', '+201012345678', 'Vodafone 010'],
    ['01112345678', '+201112345678', 'e& 011'],
    ['01212345678', '+201212345678', 'Orange 012'],
    ['01512345678', '+201512345678', 'WE 015'],
    ['+201012345678', '+201012345678', '+20 country code'],
    ['00201012345678', '+201012345678', '0020 international prefix'],
    ['201012345678', '+201012345678', 'bare 20 prefix'],
    ['1012345678', '+201012345678', 'Excel dropped the leading zero'],
    ['٠١٠١٢٣٤٥٦٧٨', '+201012345678', 'Arabic-Indic digits'],
    ['۰۱۱۱۲۳۴۵۶۷۸', '+201112345678', 'Persian digits'],
    ['+٢٠١٢١٢٣٤٥٦٧٨', '+201212345678', 'Arabic-Indic with +20'],
    ['010 1234 5678', '+201012345678', 'spaces'],
    ['010-1234-5678', '+201012345678', 'dashes'],
    ['(010) 1234.5678', '+201012345678', 'brackets and dots'],
    ['  01512345678  ', '+201512345678', 'surrounding whitespace'],
    ['+20 10 1234 5678', '+201012345678', 'spaced international form'],
  ])('%s → %s (%s)', (raw, expected) => {
    expect(normalizeEgMobile(raw)).toBe(expected);
    expect(isEgMobile(raw)).toBe(true);
  });

  it('accepts a numeric Excel cell without the leading zero', () => {
    expect(normalizeEgMobile(1223456781)).toBe('+201223456781');
  });
});

describe('normalizeEgMobile — rejected values', () => {
  it.each([
    ['0131234567', 'unknown operator 013, short'],
    ['01312345678', 'unknown operator 013'],
    ['01412345678', 'unknown operator 014'],
    ['01612345678', 'unknown operator 016'],
    ['0101234567', 'too short (10 digits)'],
    ['010123456789', 'too long (12 digits)'],
    ['+2010123456789', 'too long with +20'],
    ['0223456789', 'landline is not a mobile'],
    ['abc', 'letters'],
    ['', 'empty string'],
    ['   ', 'blank'],
  ])('%s is rejected (%s)', (raw) => {
    expect(normalizeEgMobile(raw)).toBeNull();
    expect(isEgMobile(raw)).toBe(false);
  });

  it.each([null, undefined])('%s is rejected', (raw) => {
    expect(normalizeEgMobile(raw)).toBeNull();
  });
});

describe('normalizeEgPhone — mobiles and landlines', () => {
  it.each([
    ['0223456789', '+20223456789', 'Cairo 02 + 8 digits'],
    ['02 2345 6789', '+20223456789', 'Cairo with spaces'],
    ['034567890', '+2034567890', 'Alexandria 03 + 7 digits'],
    ['0403334444', '+20403334444', 'Tanta 040 + 7 digits'],
    ['+20403334444', '+20403334444', 'Tanta with +20'],
    ['٠٢٢٣٤٥٦٧٨٩', '+20223456789', 'Cairo landline in Arabic-Indic digits'],
    ['01012345678', '+201012345678', 'mobiles are phones too'],
    ['0131234567', '+20131234567', 'Qalyubia 013 landline (invalid as a mobile!)'],
  ])('%s → %s (%s)', (raw, expected) => {
    expect(normalizeEgPhone(raw)).toBe(expected);
  });

  it.each([
    ['022345678', 'Cairo landline too short'],
    ['03456789', 'Alexandria landline too short'],
    ['0413334444', 'unknown area code 041'],
    ['01312345678', '013 with 11 digits is neither a mobile nor a landline'],
  ])('%s is rejected (%s)', (raw) => {
    expect(normalizeEgPhone(raw)).toBeNull();
  });
});

describe('toLocalEgPhone', () => {
  it('strips the country code and formatting but does not validate', () => {
    expect(toLocalEgPhone('+20 10 1234 5678')).toBe('01012345678');
    expect(toLocalEgPhone('0131234567')).toBe('0131234567');
    expect(toLocalEgPhone('')).toBeNull();
    expect(toLocalEgPhone(null)).toBeNull();
  });
});

describe('formatEgPhone', () => {
  it.each([
    ['+201012345678', '010 1234 5678'],
    ['01512345678', '015 1234 5678'],
    ['+20223456789', '02 2345 6789'],
    ['+2034567890', '03 456 7890'],
    ['+20403334444', '040 333 4444'],
  ])('%s → %s', (value, expected) => {
    expect(formatEgPhone(value)).toBe(expected);
  });

  it('returns an empty string for missing values', () => {
    expect(formatEgPhone(null)).toBe('');
    expect(formatEgPhone(undefined)).toBe('');
    expect(formatEgPhone('')).toBe('');
  });

  it('returns unknown shapes unchanged (digits only)', () => {
    expect(formatEgPhone('12345')).toBe('12345');
  });

  it('round-trips with normalizeEgMobile', () => {
    const e164 = normalizeEgMobile('٠١١-٢٣٤٥-٦٧٨٩')!;
    expect(formatEgPhone(e164)).toBe('011 2345 6789');
    expect(normalizeEgMobile(formatEgPhone(e164))).toBe(e164);
  });
});

describe('e164ToLocal / whatsappNumber', () => {
  it('converts E.164 to the local form', () => {
    expect(e164ToLocal('+201012345678')).toBe('01012345678');
    expect(e164ToLocal('01012345678')).toBe('01012345678');
    expect(e164ToLocal(null)).toBe('');
  });

  it('builds the wa.me number without the plus sign', () => {
    expect(whatsappNumber('+201012345678')).toBe('201012345678');
    expect(whatsappNumber(null)).toBe('');
  });
});
