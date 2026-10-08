import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import {
  A4_SHEET, CARD_MM, CARDS_PER_SHEET, CROP, NAME_PT, cardsPageCss, cardsUrl, cropMarks, isCardsLayout, nameFontPt, paginate, parseIds,
} from './card-layout';
import { CARD_QR_PAD, cardQr, cardQrCode } from './card-qr';

describe('the CR80 card and the A4 sheet', () => {
  it('fits 2 × 5 cards on A4 with margins wide enough for the crop marks', () => {
    expect(CARD_MM).toEqual({ w: 85.6, h: 54 });
    expect(CARDS_PER_SHEET).toBe(10);
    expect(A4_SHEET.marginX * 2 + A4_SHEET.cols * CARD_MM.w).toBeCloseTo(210, 6);
    expect(A4_SHEET.marginY * 2 + A4_SHEET.rows * CARD_MM.h).toBeCloseTo(297, 6);
    // a mark (gap + length) stays clear of the 4 mm most printers cannot reach
    expect(A4_SHEET.marginY - CROP.gap - CROP.len).toBeGreaterThanOrEqual(4);
    expect(A4_SHEET.marginX - CROP.gap - CROP.len).toBeGreaterThanOrEqual(4);
  });

  it('has the @page rule of each layout (no margin, the card size for a card printer)', () => {
    expect(cardsPageCss('a4')).toBe('@page { size: A4 portrait; margin: 0; }');
    expect(cardsPageCss('cr80')).toBe('@page { size: 85.6mm 54mm; margin: 0; }');
    expect(isCardsLayout('a4')).toBe(true);
    expect(isCardsLayout('cr80')).toBe(true);
    expect(isCardsLayout('letter')).toBe(false);
  });

  it('paginates: 10 per A4 sheet, one per page for a card printer', () => {
    const ids = Array.from({ length: 23 }, (_, i) => i + 1);
    expect(paginate(ids, 'a4').map((p) => p.length)).toEqual([10, 10, 3]);
    expect(paginate(ids, 'cr80')).toHaveLength(23);
    expect(paginate([], 'a4')).toEqual([]);
    expect(paginate(ids, 'a4')[2]).toEqual([21, 22, 23]);
  });
});

describe('cropMarks', () => {
  const inMargin = (m: { x: number; y: number; w: number; h: number }) => {
    const gridLeft = A4_SHEET.marginX;
    const gridTop = A4_SHEET.marginY;
    const outsideX = m.x + m.w <= gridLeft + 0.01 || m.x >= A4_SHEET.w - gridLeft - 0.01;
    const outsideY = m.y + m.h <= gridTop + 0.01 || m.y >= A4_SHEET.h - gridTop - 0.01;
    return outsideX || outsideY;
  };

  it('marks every cut of a full sheet: 3 vertical cuts × 2, 6 horizontal cuts × 2, all in the margins', () => {
    const marks = cropMarks(10);
    expect(marks).toHaveLength(3 * 2 + 6 * 2);
    expect(marks.every(inMargin)).toBe(true);
    expect(marks.every((m) => m.x >= 0 && m.y >= 0 && m.x + m.w <= 210 && m.y + m.h <= 297)).toBe(true);
    // the middle vertical cut is on the sheet's centre line
    expect(marks.filter((m) => m.h === CROP.len).map((m) => m.x + m.w / 2)).toContainEqual(expect.closeTo(105, 2));
  });

  it('mirrors the marks of a sheet filled from the right (Arabic); a full sheet is symmetric', () => {
    const ltr = cropMarks(1);
    const rtl = cropMarks(1, true);
    // a lone card sits in the right column: its vertical cuts are at 210 − margin and 210 − margin − 85.6
    const cuts = (ms: typeof ltr) => ms.filter((m) => m.h === CROP.len).map((m) => Math.round((m.x + m.w / 2) * 10) / 10);
    expect(new Set(cuts(rtl))).toEqual(new Set([Math.round((210 - A4_SHEET.marginX) * 10) / 10, Math.round((210 - A4_SHEET.marginX - CARD_MM.w) * 10) / 10]));
    expect(new Set(cuts(ltr))).toEqual(new Set([Math.round(A4_SHEET.marginX * 10) / 10, Math.round((A4_SHEET.marginX + CARD_MM.w) * 10) / 10]));
    const key = (m: { x: number; y: number }) => `${m.x.toFixed(1)}:${m.y.toFixed(1)}`;
    expect(new Set(cropMarks(10, true).map(key))).toEqual(new Set(cropMarks(10).map(key)));
  });

  it('marks only the rows and columns in use', () => {
    expect(cropMarks(1)).toHaveLength(2 * 2 + 2 * 2);
    expect(cropMarks(3)).toHaveLength(3 * 2 + 3 * 2);
    expect(cropMarks(0)).toEqual([]);
    // a partial sheet: the bottom marks sit under its last row, not under row 5
    const bottom = Math.max(...cropMarks(3).filter((m) => m.h === CROP.len).map((m) => m.y));
    expect(bottom).toBeCloseTo(A4_SHEET.marginY + 2 * CARD_MM.h + CROP.gap, 1);
  });
});

describe('nameFontPt (the name fits two lines)', () => {
  it('keeps short names at the largest size and shrinks long four-part names, never below the minimum', () => {
    expect(nameFontPt('يوسف أحمد')).toBe(NAME_PT.max);
    const long = nameFontPt('عبد الرحمن محمد عبد العزيز أبو بكر عبد الله السيد');
    expect(long).toBeLessThan(NAME_PT.max);
    expect(long).toBeGreaterThanOrEqual(NAME_PT.min);
    expect(nameFontPt('ا'.repeat(400))).toBe(NAME_PT.min);
    expect(nameFontPt('')).toBe(NAME_PT.max);
  });

  it('is monotonic in half points', () => {
    let prev = Infinity;
    for (let n = 1; n <= 120; n++) {
      const pt = nameFontPt('م'.repeat(n));
      expect(pt).toBeLessThanOrEqual(prev);
      expect((pt * 2) % 1).toBe(0);
      prev = pt;
    }
  });
});

describe('parseIds / cardsUrl', () => {
  it('keeps positive integer ids in order, drops junk and duplicates, caps the count', () => {
    expect(parseIds('3,1,2', 500)).toEqual([3, 1, 2]);
    expect(parseIds(' 7, x, 0, -2, 7, 1.5, 9 ', 500)).toEqual([7, 9]);
    expect(parseIds('', 500)).toEqual([]);
    expect(parseIds(null, 500)).toEqual([]);
    expect(parseIds('1,2,3,4', 2)).toEqual([1, 2]);
  });

  it('links one student or a whole group', () => {
    expect(cardsUrl({ ids: [42] })).toBe('/print/cards?ids=42');
    expect(cardsUrl({ groupId: 7 })).toBe('/print/cards?groupId=7');
  });
});

describe('cardQr (the bare code)', () => {
  /** The QR drawn into RGBA pixels (with its quiet zone), read back with jsQR. */
  function decode(code: string): string | null {
    const qr = cardQrCode(code);
    const scale = 8;
    const side = (qr.size + 2 * 4) * scale;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.get(x, y)) continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const i = (((y + 4) * scale + dy) * side + (x + 4) * scale + dx) * 4;
            data[i] = data[i + 1] = data[i + 2] = 0;
          }
        }
      }
    }
    return jsQR(data, side, side)?.data ?? null;
  }

  it('holds exactly the student code (no link), in a small version', () => {
    expect(decode('ST00001')).toBe('ST00001');
    expect(decode('ST000123456')).toBe('ST000123456');
    expect(cardQr('ST00001').modules).toBeLessThanOrEqual(25); // version 2 or less: big modules on an 18 mm square
  });

  it('is an SVG data URL with the 2-module pad, deterministic', () => {
    const q = cardQr('ST00001');
    expect(q.src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = Buffer.from(q.src.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');
    expect(svg).toContain(`viewBox="-${CARD_QR_PAD} -${CARD_QR_PAD} ${q.modules + 2 * CARD_QR_PAD} ${q.modules + 2 * CARD_QR_PAD}"`);
    expect(svg).not.toMatch(/<script|style=|on[a-z]+=/i);
    expect(cardQr('ST00001')).toEqual(q);
  });
});
