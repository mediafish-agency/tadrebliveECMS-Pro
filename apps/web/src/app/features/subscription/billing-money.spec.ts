import '@angular/compiler'; // JIT for the partially compiled Angular packages (the pipe's decorator)
import { describe, expect, it } from 'vitest';
import { SAAS_VAT_PCT, formatSaasMoney, saasVatOf } from './billing-money';

/** The bidi isolates and marks ltrNumber() adds (DESIGN.md §3): the visible text without them. */
const plain = (s: string) => s.replace(/[⁦-⁩‎‏]/g, '');

describe('formatSaasMoney: «1,140 ج.م» / «EGP 1,140» (VAT-included prices)', () => {
  it('Arabic: thousands separators, whole pounds, «ج.م» after the amount, one left-to-right isolate', () => {
    const s = formatSaasMoney(1140, 'ar');
    expect(plain(s)).toBe('1,140 ج.م');
    expect(s.startsWith('⁦')).toBe(true); // LRI: the amount never flips inside an Arabic sentence
    expect(s.endsWith('⁩')).toBe(true);
    expect(plain(formatSaasMoney(11400, 'ar'))).toBe('11,400 ج.م');
    expect(plain(formatSaasMoney(950, 'ar'))).toBe('950 ج.م');
  });

  it('piasters show with two decimals; whole amounts never get «.00»', () => {
    expect(plain(formatSaasMoney(1140.5, 'ar'))).toBe('1,140.50 ج.م');
    expect(plain(formatSaasMoney(876.32, 'ar'))).toBe('876.32 ج.م');
    expect(plain(formatSaasMoney(1000, 'ar'))).toBe('1,000 ج.م');
    expect(formatSaasMoney(0.1 + 0.2, 'en')).toBe('EGP 0.30');
  });

  it('English: «EGP 1,140», no isolate needed', () => {
    expect(formatSaasMoney(1140, 'en')).toBe('EGP 1,140');
    expect(formatSaasMoney(1140.5, 'en')).toBe('EGP 1,140.50');
  });

  it('Arabic-Indic digits only when the user chose them', () => {
    expect(plain(formatSaasMoney(1140, 'ar', 'arab'))).toBe('١٬١٤٠ ج.م');
    expect(formatSaasMoney(1140, 'en', 'arab')).toBe('EGP 1,140');
  });

  it('strings from the API, zero, and nothing to show', () => {
    expect(plain(formatSaasMoney('1140.00', 'ar'))).toBe('1,140 ج.م');
    expect(plain(formatSaasMoney(0, 'ar'))).toBe('0 ج.م');
    for (const v of [null, undefined, '', 'abc', Number.NaN]) expect(formatSaasMoney(v as never, 'ar')).toBe('');
  });

  it('the VAT inside a VAT-included amount (14%)', () => {
    expect(SAAS_VAT_PCT).toBe(14);
    expect(saasVatOf(1140)).toBe(140);
    expect(saasVatOf(11400)).toBe(1400);
    expect(saasVatOf(999)).toBe(122.68); // 999 − 876.32
  });
});
