/** A real PNG (RGBA, zlib) generated in the test, e.g. a center logo to upload. */
import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

export type Pixel = readonly [number, number, number, number];

export function png(w: number, h: number, pixel: (x: number, y: number) => Pixel): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), row + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A logo-like square: a red ring with a dark bar on a transparent background (`size` px a side). */
export function logoPng(size: number): Buffer {
  const c = size / 2;
  return png(size, size, (x, y) => {
    const r = Math.hypot(x - c, y - c);
    if (r > size * 0.32 && r < size * 0.46) return [220, 0, 34, 255];
    if (Math.abs(x - c) < size * 0.08 && Math.abs(y - c) < size * 0.25) return [43, 43, 43, 255];
    return [0, 0, 0, 0];
  });
}
