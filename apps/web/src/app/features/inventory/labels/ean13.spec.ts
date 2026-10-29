import { describe, expect, it } from 'vitest';
import { internalEan } from '@ecms/shared';
import { EAN13_PARITY, EAN_G, EAN_L, EAN_R, EanError, eanBits, eanSvg, eanText, guardModules, labelBarcode, quietZones } from './ean13';

describe('EAN patterns', () => {
  it('R is the complement of L and G the mirror of R (GS1 sets A / B / C)', () => {
    for (let d = 0; d < 10; d++) {
      expect(EAN_R[d]).toBe([...EAN_L[d]!].map((b) => (b === '0' ? '1' : '0')).join(''));
      expect(EAN_G[d]).toBe([...EAN_R[d]!].reverse().join(''));
      // every left pattern starts with a space and ends with a bar; every right one the other way round
      expect(EAN_L[d]).toMatch(/^0.*1$/);
      expect(EAN_R[d]).toMatch(/^1.*0$/);
    }
  });

  it('the first digit sets the left parity; 0 is all odd (UPC-A compatible)', () => {
    expect(EAN13_PARITY).toHaveLength(10);
    expect(EAN13_PARITY[0]).toBe('LLLLLL');
    expect(EAN13_PARITY[9]).toBe('LGGLGL');
    for (const p of EAN13_PARITY) expect(p[0]).toBe('L');
    expect(new Set(EAN13_PARITY).size).toBe(10);
  });
});

describe('eanBits', () => {
  it('EAN-13 4006381333931: 95 modules, the known symbol', () => {
    const bits = eanBits('4006381333931');
    expect(bits).toHaveLength(95);
    expect(bits).toBe('10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101');
  });

  it('ISBN-13 9780306406157 and an internal code: 95 modules, guards in place', () => {
    for (const code of ['9780306406157', internalEan(1)]) {
      const bits = eanBits(code);
      expect(bits).toHaveLength(95);
      expect(bits.slice(0, 3)).toBe('101');
      expect(bits.slice(45, 50)).toBe('01010');
      expect(bits.slice(-3)).toBe('101');
    }
  });

  it('EAN-8 96385074: 67 modules, the known symbol', () => {
    const bits = eanBits('96385074');
    expect(bits).toHaveLength(67);
    expect(bits).toBe('1010001011010111101111010110111010101001110111001010001001011100101');
  });

  it('refuses a wrong check digit, other lengths and letters', () => {
    for (const bad of ['4006381333932', '9638507', '96385075', 'ABC', '', '29000000000180']) expect(() => eanBits(bad), bad).toThrow(EanError);
  });
});

describe('the SVG and the label', () => {
  it('guard modules: start, centre and end; quiet zones 11 + 7 (EAN-13), 7 + 7 (EAN-8)', () => {
    expect([...guardModules(13)].sort((a, b) => a - b)).toEqual([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
    expect([...guardModules(8)].sort((a, b) => a - b)).toEqual([0, 1, 2, 31, 32, 33, 34, 35, 64, 65, 66]);
    expect(quietZones(13)).toEqual({ left: 11, right: 7 });
    expect(eanSvg('4006381333931').modules).toBe(113);
    expect(eanSvg('96385074').modules).toBe(81);
    expect(eanSvg('96385074').src).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('labelBarcode: EAN for ISBN / EAN / internal, Code 128 for another code, null when nothing can be drawn', () => {
    expect(labelBarcode('9780306406157', 'isbn')?.symbology).toBe('ean');
    expect(labelBarcode('2900000000018', 'internal')?.symbology).toBe('ean');
    expect(labelBarcode('BK-ALG-2026', 'other')?.symbology).toBe('code128');
    expect(labelBarcode('كتاب', 'other')).toBeNull();
  });

  it('the digits under the bars', () => {
    expect(eanText('9780306406157')).toBe('9 780306 406157');
    expect(eanText('96385074')).toBe('9638 5074');
    expect(eanText('BK-1')).toBe('BK-1');
  });
});
