import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { groupKey, totpQr, totpQrCode } from './totp-qr';

const URI = 'otpauth://totp/ECMS%20Pro:owner%40ecms.tadreb.live?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=ECMS%20Pro&algorithm=SHA1&digits=6&period=30';

/** The QR drawn into RGBA pixels (with its quiet zone), read back with jsQR, as an authenticator app's camera would. */
function decode(uri: string): string | null {
  const qr = totpQrCode(uri);
  const scale = 6;
  const side = (qr.size + 8) * scale;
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

const svgOf = (src: string): string => Buffer.from(src.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');

describe('the enrolment QR (A4)', () => {
  it('holds exactly the otpauth URI', () => {
    expect(decode(URI)).toBe(URI);
  });

  it('is an SVG data URL, black on white with a 4-module quiet zone, no script or inline style', () => {
    const src = totpQr(URI);
    expect(src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = svgOf(src);
    const size = totpQrCode(URI).size;
    expect(svg).toContain(`viewBox="-4 -4 ${size + 8} ${size + 8}"`);
    expect(svg).toMatch(/white/);
    expect(svg).not.toMatch(/<script|style=|on[a-z]+=/i);
  });

  it('stays small enough for a phone at 200 px: a usual email ≤ 49 modules, a very long one ≤ 65 (3 px a module)', () => {
    expect(totpQrCode(URI).size).toBeLessThanOrEqual(49);
    const long = URI.replace('owner%40ecms.tadreb.live', encodeURIComponent(`${'a'.repeat(60)}@example-company.com.eg`));
    expect(decode(long)).toBe(long);
    expect(totpQrCode(long).size).toBeLessThanOrEqual(65);
  });

  it('the key is grouped by four for typing by hand', () => {
    expect(groupKey('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(groupKey('ABCDE')).toBe('ABCD E');
    expect(groupKey('')).toBe('');
  });
});
