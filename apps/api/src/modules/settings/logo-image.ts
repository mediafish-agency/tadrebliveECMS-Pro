/**
 * What an uploaded center logo really is, from its bytes (never the file name or the client's Content-Type): PNG
 * (IHDR), JPEG (baseline / extended / progressive: the first SOF0/1/2 frame header) or WebP (RIFF…WEBP with a VP8, VP8L
 * or VP8X chunk), with its pixel size. Anything else (SVG, GIF, BMP, HTML, other JPEG coding processes…) is null.
 * Pure (unit-tested in test/settings/logo-image.spec.ts).
 */
import { LOGO_LIMITS, type LogoMime } from '@ecms/shared';

export interface SniffedImage {
  mime: LogoMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const ascii = (buf: Uint8Array, at: number, text: string): boolean =>
  buf.length >= at + text.length && [...text].every((ch, i) => buf[at + i] === ch.charCodeAt(0));
const u16be = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number): number => ((b[at]! << 24) >>> 0) + ((b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!);
const u16le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

const sized = (mime: LogoMime, width: number, height: number): SniffedImage | null =>
  width > 0 && height > 0 ? { mime, width, height } : null;

function png(b: Uint8Array): SniffedImage | null {
  if (b.length < 24 || !PNG_SIGNATURE.every((x, i) => b[i] === x)) return null;
  // the first chunk is always IHDR, 13 bytes: width, height (big endian), …
  if (u32be(b, 8) !== 13 || !ascii(b, 12, 'IHDR')) return null;
  return sized('image/png', u32be(b, 16), u32be(b, 20));
}

/** Markers without a length field: TEM, RST0–7, SOI. */
const STANDALONE = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]);
/** Baseline, extended sequential, progressive (Huffman): what every browser decodes. */
const SOF = new Set([0xc0, 0xc1, 0xc2]);

function jpeg(b: Uint8Array): SniffedImage | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return null;
    while (at < b.length && b[at] === 0xff) at++; // fill bytes
    if (at >= b.length) return null;
    const marker = b[at]!;
    at++;
    if (STANDALONE.has(marker)) continue;
    // end of image or start of scan before any frame header, or another SOF coding (lossless, arithmetic…)
    if (marker === 0xd9 || marker === 0xda || (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)) return null;
    if (at + 2 > b.length) return null;
    const len = u16be(b, at);
    if (len < 2) return null;
    if (SOF.has(marker)) {
      // length(2) precision(1) height(2) width(2)
      if (len < 7 || at + 7 > b.length) return null;
      return sized('image/jpeg', u16be(b, at + 5), u16be(b, at + 3));
    }
    at += len;
  }
  return null;
}

function webp(b: Uint8Array): SniffedImage | null {
  if (b.length < 30 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return null;
  if (ascii(b, 12, 'VP8 ')) {
    // frame tag (3) then the key frame start code 9d 01 2a, then 14-bit width / height
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return sized('image/webp', u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return sized('image/webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(b, 12, 'VP8X')) {
    return sized('image/webp', u24le(b, 24) + 1, u24le(b, 27) + 1);
  }
  return null;
}

/** The image's type and pixel size from its bytes, or null when it is not a PNG / JPEG / WebP we accept. */
export function sniffImage(buf: Uint8Array): SniffedImage | null {
  return png(buf) ?? jpeg(buf) ?? webp(buf);
}

export type LogoCheck =
  | { ok: true; image: SniffedImage }
  | { ok: false; code: 'logo_invalid_type' | 'logo_too_big_dimensions' };

/** sniffImage plus the logo limits: at most LOGO_LIMITS.maxSide px on each side. */
export function checkLogo(buf: Uint8Array): LogoCheck {
  const image = sniffImage(buf);
  if (!image) return { ok: false, code: 'logo_invalid_type' };
  if (image.width > LOGO_LIMITS.maxSide || image.height > LOGO_LIMITS.maxSide) return { ok: false, code: 'logo_too_big_dimensions' };
  return { ok: true, image };
}
