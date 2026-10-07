import { describe, expect, it } from 'vitest';
import { parseNumberText } from './number-text';

describe('parseNumberText', () => {
  it('accepts Arabic-Indic digits, the Arabic decimal point and separators', () => {
    expect(parseNumberText('٨٫٥')).toEqual({ text: '8.5', value: 8.5 });
    expect(parseNumberText('١٬٢٥٠')).toEqual({ text: '1250', value: 1250 });
    expect(parseNumberText('1,250.75')).toEqual({ text: '1250.75', value: 1250.75 });
    expect(parseNumberText('۱۸')).toEqual({ text: '18', value: 18 });
  });

  it('keeps one leading minus and one decimal point; drops anything else', () => {
    expect(parseNumberText('-1-2')).toEqual({ text: '-12', value: -12 });
    expect(parseNumberText('1.2.3')).toEqual({ text: '1.23', value: 1.23 });
    expect(parseNumberText('7 من 10')).toEqual({ text: '710', value: 710 });
    expect(parseNumberText('abc')).toEqual({ text: '', value: null });
  });

  it('an unfinished text has no value yet', () => {
    for (const t of ['', '-', '.', '-.']) expect(parseNumberText(t).value, t).toBeNull();
    expect(parseNumberText('8.')).toEqual({ text: '8.', value: 8 });
  });

  it('integer mode drops the decimal point', () => {
    expect(parseNumberText('12.5', true)).toEqual({ text: '125', value: 125 });
  });
});
