import { describe, expect, it } from 'vitest';
import { ltrNumber } from './ltr-number';

const LRM = '‎';
const LRI = '⁦';
const RLI = '⁧';
const PDI = '⁩';

describe('ltrNumber: numbers read left to right in the Arabic UI', () => {
  it('fences the spaces of a phone in Arabic-Indic digits (they reversed the groups even inside dir="ltr")', () => {
    expect(ltrNumber('٠١٢ ٧٩٦١ ٩٥٠٦')).toBe(`${LRI}٠١٢${LRM} ${LRM}٧٩٦١${LRM} ${LRM}٩٥٠٦${PDI}`);
    expect(ltrNumber('012 7961 9506')).toBe(`${LRI}012${LRM} ${LRM}7961${LRM} ${LRM}9506${PDI}`);
  });

  it('keeps the currency a right-to-left isolate after the amount, and drops Intl marks', () => {
    expect(ltrNumber('‏١٬٢٥٠ ج.م.‏')).toBe(`${LRI}١٬٢٥٠${LRM} ${RLI}ج.م.${PDI}${LRM}${PDI}`);
  });

  it('keeps a minus sign, a percent and ص/م on their left-to-right side', () => {
    expect(ltrNumber('-1,250.5')).toBe(`${LRI}${LRM}-${LRM}1,250.5${PDI}`);
    expect(ltrNumber('٦٧%')).toBe(`${LRI}٦٧${LRM}%${LRM}${PDI}`);
    expect(ltrNumber('٤:٣٠ م')).toBe(`${LRI}٤:٣٠${LRM} ${RLI}م${PDI}${LRM}${PDI}`);
  });

  it('keeps a date one number run', () => {
    expect(ltrNumber('٠٤/١٠/٢٠٢٦')).toBe(`${LRI}٠٤/١٠/٢٠٢٦${PDI}`);
  });

  it('leaves empty text empty', () => {
    expect(ltrNumber('')).toBe('');
  });
});
