import { describe, expect, it } from 'vitest';
import { formatEGP, parseMoney, round2 } from '../src/eg/money.js';

describe('parseMoney', () => {
  it.each([
    ['350', 350],
    ['1,250', 1250],
    ['1,250 ج.م', 1250],
    ['1250ج.م.', 1250],
    ['300 جنيه', 300],
    ['300 جنيها', 300],
    ['٣٥٠ جنيه', 350],
    ['١٬٢٥٠٫٥٠ جنيه', 1250.5],
    ['EGP 300', 300],
    ['egp 300', 300],
    ['300 LE', 300],
    ['300 L.E.', 300],
    ['  450.75  ', 450.75],
    ['-50', -50],
    ['0', 0],
  ])('%s → %d', (raw, expected) => {
    expect(parseMoney(raw)).toBe(expected);
  });

  it('passes finite numbers through, rounded to piasters', () => {
    expect(parseMoney(350)).toBe(350);
    expect(parseMoney(99.999)).toBe(100);
    expect(parseMoney(1 / 3)).toBe(0.33);
  });

  /** Known gap: the suffix regex tries «جنيها» before «جنيهات» and leaves a stray «ت». Reported upstream; un-skip once fixed. */
  it('accepts the plural «جنيهات»', () => {
    expect(parseMoney('٣٥٠ جنيهات')).toBe(350);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['abc'],
    ['12a'],
    ['1.2.3'],
    ['ج.م'],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
  ])('%s → null', (raw) => {
    expect(parseMoney(raw)).toBeNull();
  });

  /** review fix 8: a comma outside a valid thousands grouping is ambiguous — invalid, never a silently wrong amount */
  it.each([
    ['1.000,50'], ['12,5'], ['1,25'], ['1,2500'], ['12,50'], [',500'], ['1,,000'], ['1,000,00'], ['١٢٬٥'], ['1,000.5.0'],
  ])('%s → null (ambiguous)', (raw) => {
    expect(parseMoney(raw)).toBeNull();
  });

  it.each([
    ['1,000', 1000], ['12,500.75', 12500.75], ['1,250,000', 1250000], ['-1,250', -1250], ['١٬٠٠٠', 1000], ['١٢٫٥', 12.5], ['12.5', 12.5],
    ['2,500 ج.م', 2500], ['1 250', 1250],
  ])('%s → %d (a valid grouping, the Arabic separators)', (raw, expected) => {
    expect(parseMoney(raw)).toBe(expected);
  });
});

describe('round2', () => {
  it('rounds half up at the piaster', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(333.333)).toBe(333.33);
    expect(round2(2)).toBe(2);
  });
});

describe('formatEGP', () => {
  it('formats whole pounds without decimals and keeps piasters when present', () => {
    expect(formatEGP(1250, 'en')).toMatch(/1,250/);
    expect(formatEGP(1250, 'en')).not.toMatch(/\.00/);
    expect(formatEGP(1250.5, 'en')).toMatch(/1,250\.50/);
  });

  it('uses Latin digits by default in Arabic and Arabic-Indic digits on request', () => {
    expect(formatEGP(350, 'ar')).toMatch(/350/);
    expect(formatEGP(350, 'ar', 'arab')).toMatch(/٣٥٠/);
  });

  it('treats null as zero', () => {
    expect(formatEGP(null, 'en')).toMatch(/0/);
  });
});
