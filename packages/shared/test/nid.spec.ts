import { describe, expect, it } from 'vitest';
import { isValidNationalId, parseNationalId } from '../src/eg/nid.js';

/** Fixed "today" so the future-date rule is deterministic. */
const TODAY = new Date('2026-10-03T12:00:00Z');

/**
 * Build a 14-digit national ID: century(1) + YYMMDD(6) + governorate(2) + sequence(3) + gender(1) + check(1).
 */
function nid(century: '2' | '3', yymmdd: string, gov: string, genderDigit: number, seq = '234', check = '6'): string {
  return `${century}${yymmdd}${gov}${seq}${genderDigit}${check}`;
}

describe('parseNationalId — valid IDs', () => {
  it('parses a 2000s (century 3) male born in Cairo', () => {
    const id = nid('3', '080517', '01', 5);
    expect(id).toHaveLength(14);
    expect(parseNationalId(id, TODAY)).toEqual({ nid: id, birthdate: '2008-05-17', gender: 'male', governorate: 'cairo' });
  });

  it('parses a 1900s (century 2) female born in Giza', () => {
    const id = nid('2', '900101', '21', 4);
    expect(parseNationalId(id, TODAY)).toEqual({ nid: id, birthdate: '1990-01-01', gender: 'female', governorate: 'giza' });
  });

  it.each([
    [1, 'male'],
    [3, 'male'],
    [9, 'male'],
    [0, 'female'],
    [2, 'female'],
    [8, 'female'],
  ] as const)('gender digit %i → %s', (digit, gender) => {
    expect(parseNationalId(nid('3', '100212', '02', digit), TODAY)?.gender).toBe(gender);
  });

  it('maps governorate codes to registry keys', () => {
    expect(parseNationalId(nid('3', '100212', '02', 1), TODAY)?.governorate).toBe('alexandria');
    expect(parseNationalId(nid('3', '100212', '12', 1), TODAY)?.governorate).toBe('dakahlia');
    expect(parseNationalId(nid('3', '100212', '35', 1), TODAY)?.governorate).toBe('south_sinai');
  });

  it('accepts code 88 (born abroad) with a null governorate', () => {
    const info = parseNationalId(nid('3', '080517', '88', 1), TODAY);
    expect(info).not.toBeNull();
    expect(info?.governorate).toBeNull();
  });

  it('accepts 29 February in a leap year', () => {
    expect(parseNationalId(nid('3', '080229', '01', 1), TODAY)?.birthdate).toBe('2008-02-29');
  });

  it('accepts a birth date of today', () => {
    expect(parseNationalId(nid('3', '261003', '01', 1), new Date('2026-10-03T23:00:00Z'))?.birthdate).toBe('2026-10-03');
  });

  it('accepts Arabic-Indic digits, spaces and dashes', () => {
    expect(parseNationalId('٣٠٨٠٥١٧٠١٢٣٤٥٦', TODAY)?.nid).toBe('30805170123456');
    expect(parseNationalId('3 080517 01 2345 6', TODAY)?.nid).toBe('30805170123456');
    expect(parseNationalId('3-080517-01-2345-6', TODAY)?.nid).toBe('30805170123456');
  });

  it('accepts Excel numeric cells and their ".0" string form', () => {
    expect(parseNationalId(30805170123456, TODAY)?.nid).toBe('30805170123456');
    expect(parseNationalId('30805170123456.0', TODAY)?.nid).toBe('30805170123456');
    expect(parseNationalId('29001012112345.00', TODAY)?.birthdate).toBe('1990-01-01');
  });

  it('isValidNationalId agrees with parseNationalId (real clock)', () => {
    expect(isValidNationalId(nid('2', '900101', '21', 4))).toBe(true);
    expect(isValidNationalId('123')).toBe(false);
  });
});

describe('parseNationalId — rejected IDs', () => {
  it.each([
    [nid('3', '080230', '01', 1), 'invalid date 30 Feb'],
    [nid('3', '090229', '01', 1), '29 Feb in a non-leap year'],
    [nid('3', '081301', '01', 1), 'month 13'],
    [nid('3', '080500', '01', 1), 'day 00'],
    [nid('3', '261231', '01', 1), 'future birth date'],
    [nid('3', '080517', '99', 1), 'unknown governorate code 99'],
    [nid('3', '080517', '05', 1), 'unused governorate code 05'],
    ['10805170123456', 'century digit 1'],
    ['40805170123456', 'century digit 4'],
    ['3080517012345', 'too short (13 digits)'],
    ['308051701234567', 'too long (15 digits)'],
    ['3080517012345x', 'contains a letter'],
    ['3.08051701e+13', 'Excel scientific notation lost the digits'],
    ['2.9E13', 'Excel scientific notation (short form)'],
    ['', 'empty'],
  ])('%s is rejected (%s)', (raw) => {
    expect(parseNationalId(raw, TODAY)).toBeNull();
  });

  it.each([null, undefined])('%s is rejected', (raw) => {
    expect(parseNationalId(raw, TODAY)).toBeNull();
  });
});
