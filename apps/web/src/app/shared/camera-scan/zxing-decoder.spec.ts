/**
 * The JS fallback decoder (zxing-decoder.ts) on pictures of what a POS camera sees: a student card's QR and Code 128,
 * a book's EAN-13 / EAN-8 / UPC-A (also held upright), a blank frame. The codes are drawn the way the app prints them
 * (lean-qr for the card's QR, ean13.ts and code128.ts for the bars), with a grey background around the label.
 */
import { describe, expect, it } from 'vitest';
import { classifyScan, eanCheckDigit } from '@ecms/shared';
import { eanBits } from '../../features/inventory/labels/ean13';
import { code128Bits } from '../../features/pos/cards/code128';
import { blankImage, drawBars, drawQr, type RgbaImage } from './code-image.testing';
import type { ScanFrame } from './scan-decoder';
import { createZxingDecoder, rotateQuarter, toLuminance } from './zxing-decoder';

const frame = (img: RgbaImage): ScanFrame => ({ source: null, pixels: () => img });
const ean13 = (body12: string) => `${body12}${eanCheckDigit(body12)}`;

describe('the ZXing fallback decoder', () => {
  const decoder = createZxingDecoder();

  it('is the JS decoder', () => {
    expect(decoder.kind).toBe('zxing');
  });

  it('reads a student card\'s QR (the bare student code)', async () => {
    const img = blankImage(640, 400, 120);
    drawQr(img, 'ST00042', { x: 220, y: 90, module: 8 });
    expect(await decoder.decode(frame(img))).toBe('ST00042');
  });

  it('reads the card\'s Code 128 and a book label that is not an EAN', async () => {
    for (const code of ['ST00042', 'LBL-K3Z9Q']) {
      const img = blankImage(720, 300, 140);
      drawBars(img, code128Bits(code), { x: 40, y: 80, module: 3, height: 120 });
      expect(await decoder.decode(frame(img))).toBe(code);
    }
  });

  it('reads a book\'s EAN-13 (an ISBN) and EAN-8; they are item scans for the POS', async () => {
    const isbn = ean13('978977000123');
    const img = blankImage(640, 300, 130);
    drawBars(img, eanBits(isbn), { x: 60, y: 70, module: 4, height: 150 });
    const text = await decoder.decode(frame(img));
    expect(text).toBe(isbn);
    expect(classifyScan(text!)).toEqual({ kind: 'item', code: isbn });

    const ean8 = `7351353${eanCheckDigit('7351353')}`;
    const small = blankImage(480, 240, 130);
    drawBars(small, eanBits(ean8), { x: 60, y: 50, module: 4, height: 130 });
    expect(await decoder.decode(frame(small))).toBe(ean8);
  });

  it('a UPC-A (an EAN-13 starting with 0) comes back as its 12 digits, which the POS reads as that EAN-13', async () => {
    const code = ean13('003600029145');
    const img = blankImage(640, 300, 130);
    drawBars(img, eanBits(code), { x: 60, y: 70, module: 4, height: 150 });
    const text = await decoder.decode(frame(img));
    expect(text).toBe(code.slice(1));
    expect(classifyScan(text!)).toEqual({ kind: 'item', code });
  });

  it('reads a label held upright (the frame turned a quarter)', async () => {
    const isbn = ean13('978977000999');
    const img = blankImage(300, 640, 130);
    drawBars(img, eanBits(isbn), { x: 70, y: 60, module: 4, height: 150, vertical: true });
    expect(await decoder.decode(frame(img))).toBe(isbn);
  });

  it('nothing in the frame: null (never throws)', async () => {
    expect(await decoder.decode(frame(blankImage(320, 240, 200)))).toBeNull();
    expect(await decoder.decode(frame(blankImage(0, 0)))).toBeNull();
  });

  it('luminance and the quarter turn', () => {
    const img = blankImage(2, 1, 0);
    img.data.set([255, 255, 255, 255], 4);
    expect([...toLuminance(img.data, 2, 1)]).toEqual([0, 255]);
    // 3×2 → 2×3, turned clockwise
    const lum = Uint8ClampedArray.from([1, 2, 3, 4, 5, 6]);
    expect([...rotateQuarter(lum, 3, 2)]).toEqual([4, 1, 5, 2, 6, 3]);
  });
});
