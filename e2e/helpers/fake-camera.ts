/**
 * A fake camera for Chromium (e2e/pos-camera.spec.ts): a Y4M video of a still picture — a student card's QR or a book's
 * barcode — that Chromium plays as the only camera when launched with
 *   --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<file.y4m>
 * (the permission prompt answered yes, the file looped). The pictures come from the unit tests' drawing helpers
 * (apps/web/src/app/shared/camera-scan/code-image.testing.ts), the EAN's bars from the label printer's own encoder.
 */
import { writeFileSync } from 'node:fs';
import { chromium, type Browser } from '@playwright/test';
import { eanBits } from '../../apps/web/src/app/features/inventory/labels/ean13.js';
import { blankImage, drawBars, drawQr, fillRect, grayPlane, qrSide, type RgbaImage } from '../../apps/web/src/app/shared/camera-scan/code-image.testing.js';

export const CAMERA_W = 640;
export const CAMERA_H = 480;

/** Writes `img` as a YUV4MPEG2 4:2:0 file of `frames` identical frames (grey: U = V = 128). */
export function writeY4m(path: string, img: RgbaImage, frames = 6, fps = 15): void {
  if (img.width % 2 || img.height % 2) throw new Error('Y4M 4:2:0 needs an even width and height');
  const y = Buffer.from(grayPlane(img));
  const uv = Buffer.alloc((img.width / 2) * (img.height / 2), 128);
  const parts: Buffer[] = [Buffer.from(`YUV4MPEG2 W${img.width} H${img.height} F${fps}:1 Ip A1:1 C420jpeg\n`, 'ascii')];
  for (let i = 0; i < frames; i++) parts.push(Buffer.from('FRAME\n', 'ascii'), y, uv, uv);
  writeFileSync(path, Buffer.concat(parts));
}

/** A desk seen by the camera: a grey background and a white card in the middle carrying the student's QR. */
export function cardPicture(code: string): RgbaImage {
  const img = blankImage(CAMERA_W, CAMERA_H, 96);
  fillRect(img, 170, 120, 300, 240, 250);
  const side = qrSide(code, 5);
  drawQr(img, code, { x: Math.round((CAMERA_W - side) / 2), y: Math.round((CAMERA_H - side) / 2), module: 5 });
  return img;
}

/** A book's barcode label (EAN-13) in the middle of the picture. */
export function bookPicture(ean: string): RgbaImage {
  const img = blankImage(CAMERA_W, CAMERA_H, 96);
  const bits = eanBits(ean);
  const module = 3;
  const w = (bits.length + 20) * module;
  drawBars(img, bits, { x: Math.round((CAMERA_W - w) / 2), y: 190, module, height: 100, quiet: 10 });
  return img;
}

/** A Chromium whose camera plays `file` (none: Chromium's own moving test pattern, nothing to read). */
export function cameraBrowser(file?: string): Promise<Browser> {
  return chromium.launch({
    args: [
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio',
      ...(file ? [`--use-file-for-fake-video-capture=${file}`] : []),
    ],
  });
}

/** Init script: every stream the page gets from getUserMedia is kept in `window.__streams` (to check its tracks end). */
export function recordStreams(): void {
  const w = window as unknown as { __streams: MediaStream[] };
  w.__streams = [];
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return;
  const original = md.getUserMedia.bind(md);
  md.getUserMedia = async (c?: MediaStreamConstraints) => {
    const s = await original(c);
    w.__streams.push(s);
    return s;
  };
}

/** In the page: how many streams were opened, and how many tracks are still live. */
export const streamState = (): { opened: number; live: number } => {
  const s = (window as unknown as { __streams?: MediaStream[] }).__streams ?? [];
  return { opened: s.length, live: s.flatMap((x) => x.getTracks()).filter((t) => t.readyState === 'live').length };
};
