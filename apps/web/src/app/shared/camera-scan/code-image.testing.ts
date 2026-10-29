/**
 * Test pictures for the camera scanner (specs and e2e/helpers/fake-camera.ts; never imported by the app): an RGBA image
 * with the codes a POS camera sees — a student card's QR (lean-qr, as the card prints it) and 1D symbols from their
 * module strings (the book label's EAN — features/inventory/labels/ean13.ts — and the card's Code 128).
 */
import { generate } from 'lean-qr';

export interface RgbaImage {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** A plain image (`gray`: 0 black … 255 white). */
export function blankImage(width: number, height: number, gray = 255): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = gray;
    data[i + 3] = 255;
  }
  return { data, width, height };
}

/** A filled rectangle (clipped to the image). */
export function fillRect(img: RgbaImage, x: number, y: number, w: number, h: number, gray: number): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) {
      const p = (yy * img.width + xx) * 4;
      img.data[p] = img.data[p + 1] = img.data[p + 2] = gray;
    }
  }
}

/**
 * A 1D symbol from its modules ('1' bar, '0' space) on a white label with `quiet` modules of white each side; `vertical`
 * draws it turned a quarter (bars across the image). Returns the label's size.
 */
export function drawBars(
  img: RgbaImage, bits: string, at: { x: number; y: number; module: number; height: number; quiet?: number; vertical?: boolean },
): { w: number; h: number } {
  const quiet = at.quiet ?? 10;
  const length = (bits.length + 2 * quiet) * at.module;
  const [w, h] = at.vertical ? [at.height, length] : [length, at.height];
  fillRect(img, at.x, at.y, w, h, 255);
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== '1') continue;
    const off = (quiet + i) * at.module;
    if (at.vertical) fillRect(img, at.x, at.y + off, at.height, at.module, 0);
    else fillRect(img, at.x + off, at.y, at.module, at.height, 0);
  }
  return { w, h };
}

const QR_QUIET = 4;

/** The side in pixels of drawQr's picture of `text` (quiet zone included). */
export function qrSide(text: string, module: number): number {
  return (generate(text).size + 2 * QR_QUIET) * module;
}

/** A QR of `text` (lean-qr, as the student card prints it) with a 4-module white quiet zone. Returns its size. */
export function drawQr(img: RgbaImage, text: string, at: { x: number; y: number; module: number }): number {
  const qr = generate(text);
  const quiet = QR_QUIET;
  const side = (qr.size + 2 * quiet) * at.module;
  fillRect(img, at.x, at.y, side, side, 255);
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.get(x, y)) fillRect(img, at.x + (quiet + x) * at.module, at.y + (quiet + y) * at.module, at.module, at.module, 0);
    }
  }
  return side;
}

/** The luminance plane of an image (Y4M frames, decoders). */
export function grayPlane(img: RgbaImage): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = img.data[i * 4]!;
  return out;
}
