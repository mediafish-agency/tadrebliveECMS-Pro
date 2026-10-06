import { describe, expect, it } from 'vitest';
import { receiptQr } from './receipt-qr';

const TYPICAL = 'https://ibrahiemel-tatawy.ecms.tadreb.live/r/AbCdEfGhIjKlMnOpQrSt_-';

const svgOf = (src: string): string => Buffer.from(src.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');

describe('receiptQr', () => {
  it('is an SVG data URL (no script, no inline style) with a 4-module quiet zone', () => {
    const qr = receiptQr(TYPICAL);
    expect(qr.src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = svgOf(qr.src);
    expect(svg).toContain('<svg');
    expect(svg).not.toMatch(/<script|style=|on[a-z]+=/i);
    // viewBox "-4 -4 n+8 n+8": the quiet zone
    expect(svg).toContain(`viewBox="-4 -4 ${qr.modules + 8} ${qr.modules + 8}"`);
  });

  it('is deterministic', () => {
    expect(receiptQr(TYPICAL)).toEqual(receiptQr(TYPICAL));
    expect(receiptQr(TYPICAL).src).not.toBe(receiptQr(TYPICAL.replace('_-', '-_')).src);
  });

  it('fits a typical link in version 5 or less (≤ 37 modules): small enough for 22 mm on a 58 mm roll', () => {
    const qr = receiptQr(TYPICAL);
    expect(qr.version).toBeLessThanOrEqual(5);
    expect(qr.modules).toBeLessThanOrEqual(37);
    expect(qr.modules).toBe(17 + 4 * qr.version);
    // a long center slug (30 characters) still fits version 6
    expect(receiptQr(`https://${'a'.repeat(30)}.ecms.tadreb.live/r/AbCdEfGhIjKlMnOpQrSt_-`).version).toBeLessThanOrEqual(6);
  });
});
