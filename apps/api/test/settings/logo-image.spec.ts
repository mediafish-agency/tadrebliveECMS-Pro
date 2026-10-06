/** sniffImage / checkLogo: the logo's type and size come from its bytes; only PNG, JPEG (SOF0/1/2) and WebP pass. */
import { describe, expect, it } from 'vitest';
import { LOGO_LIMITS } from '@ecms/shared';
import { checkLogo, sniffImage } from '../../src/modules/settings/logo-image.js';
import { jpeg, png, webpVp8, webpVp8l, webpVp8x } from '../helpers/images.js';

describe('sniffImage', () => {
  it('reads a PNG from its IHDR', () => {
    expect(sniffImage(png(64, 48))).toEqual({ mime: 'image/png', width: 64, height: 48 });
  });

  it('reads a JPEG from its first frame header, past APP segments and fill bytes (baseline, extended, progressive)', () => {
    expect(sniffImage(jpeg(640, 480))).toEqual({ mime: 'image/jpeg', width: 640, height: 480 });
    expect(sniffImage(jpeg(300, 200, 0xc1))).toEqual({ mime: 'image/jpeg', width: 300, height: 200 });
    expect(sniffImage(jpeg(512, 512, 0xc2))).toEqual({ mime: 'image/jpeg', width: 512, height: 512 });
  });

  it('refuses the JPEG coding processes browsers do not decode (lossless, arithmetic)', () => {
    for (const sof of [0xc3, 0xc5, 0xc9, 0xcb, 0xcf]) expect(sniffImage(jpeg(100, 100, sof)), sof.toString(16)).toBeNull();
  });

  it('reads the three WebP flavours', () => {
    expect(sniffImage(webpVp8(320, 240))).toEqual({ mime: 'image/webp', width: 320, height: 240 });
    expect(sniffImage(webpVp8l(1000, 1))).toEqual({ mime: 'image/webp', width: 1000, height: 1 });
    expect(sniffImage(webpVp8x(512, 300))).toEqual({ mime: 'image/webp', width: 512, height: 300 });
  });

  it('refuses SVG, GIF, BMP, HTML, text and empty or truncated files', () => {
    const text = (s: string) => Buffer.from(s, 'utf8');
    const samples: [string, Buffer][] = [
      ['svg', text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')],
      ['xml svg', text('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')],
      ['gif', Buffer.concat([text('GIF89a'), Buffer.from([10, 0, 10, 0, 0, 0, 0]), Buffer.alloc(30)])],
      ['bmp', Buffer.concat([text('BM'), Buffer.alloc(60)])],
      ['html', text('<!doctype html><html><body>hi</body></html>')],
      ['png-named text', text('\x89PNG but not really an image at all, just text')],
      ['empty', Buffer.alloc(0)],
      ['truncated png', png(10, 10).subarray(0, 20)],
      ['truncated jpeg', jpeg(10, 10).subarray(0, 25)],
      ['riff without webp', Buffer.concat([text('RIFF'), Buffer.alloc(4), text('AVI LIST'), Buffer.alloc(40)])],
      ['webp, unknown chunk', Buffer.concat([text('RIFF'), Buffer.alloc(4), text('WEBPALPH'), Buffer.alloc(40)])],
    ];
    for (const [name, buf] of samples) expect(sniffImage(buf), name).toBeNull();
  });

  it('stops on a malformed JPEG segment (length past the end, under 2, a garbage marker) without throwing', () => {
    const soi = [0xff, 0xd8];
    const samples: [string, number[]][] = [
      ['length past the end', [...soi, 0xff, 0xe0, 0xff, 0xf0, 0x4a, 0x46]],
      ['length 0', [...soi, 0xff, 0xe0, 0x00, 0x00, ...Array<number>(40).fill(0)]],
      ['length 1', [...soi, 0xff, 0xe0, 0x00, 0x01, ...Array<number>(40).fill(0)]],
      ['garbage instead of a marker', [...soi, 0x12, 0x34, 0x56, ...Array<number>(40).fill(0x78)]],
      ['only fill bytes', [...soi, ...Array<number>(64).fill(0xff)]],
      ['frame header cut short', [...soi, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00]],
    ];
    for (const [name, bytes] of samples) expect(() => sniffImage(Buffer.from(bytes)), name).not.toThrow();
    for (const [name, bytes] of samples) expect(sniffImage(Buffer.from(bytes)), name).toBeNull();
  });

  it('refuses a zero-sized image', () => {
    expect(sniffImage(jpeg(0, 10))).toBeNull();
    expect(sniffImage(png(1, 1).fill(0, 16, 24))).toBeNull();
  });
});

describe('checkLogo', () => {
  it(`accepts up to ${LOGO_LIMITS.maxSide} px a side`, () => {
    expect(checkLogo(webpVp8x(LOGO_LIMITS.maxSide, LOGO_LIMITS.maxSide))).toMatchObject({ ok: true, image: { width: 1024, height: 1024 } });
  });

  it('refuses a longer side (logo_too_big_dimensions) and anything that is not an image (logo_invalid_type)', () => {
    expect(checkLogo(jpeg(LOGO_LIMITS.maxSide + 1, 10))).toEqual({ ok: false, code: 'logo_too_big_dimensions' });
    expect(checkLogo(webpVp8l(10, 2000))).toEqual({ ok: false, code: 'logo_too_big_dimensions' });
    expect(checkLogo(Buffer.from('<svg/>'))).toEqual({ ok: false, code: 'logo_invalid_type' });
  });
});
