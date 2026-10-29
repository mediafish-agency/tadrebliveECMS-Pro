/**
 * Which decoder reads the camera frames (pure, no Angular; unit-tested in scan-decoder.spec.ts):
 *  - the browser's own `BarcodeDetector` (Shape Detection API: Android Chrome, macOS Chrome / Edge, ChromeOS) when it
 *    reads at least QR (the student card), Code 128 (the card's barcode, a book's own label) and EAN-13 (books) — asked
 *    for every format of SCAN_FORMATS it has (macOS lists no `upc_a`: it reads a UPC-A as the EAN-13 with a leading 0);
 *  - else the pure-JS ZXing port (zxing-decoder.ts, its own lazy chunk: no WASM, no eval — the SPA's CSP has neither
 *    `wasm-unsafe-eval` nor `unsafe-eval`): iOS Safari, Windows / Linux Chrome and Firefox, an Android without Google Play
 *    services (an empty format list).
 * A native detector that throws while decoding is swapped for the fallback once (camera-scanner.ts).
 * Also: the part of the frame to decode — the framing box the user aims with (plus CROP_MARGIN), mapped through the
 * video's `object-fit: cover` (cropRect): a second code elsewhere in the picture is never read.
 */

/** The formats a POS scan can be: the student card (QR, Code 128), a book (EAN-13 / EAN-8 / UPC-A / UPC-E, Code 128 label). */
export const SCAN_FORMATS = ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e'] as const;
export type ScanFormat = (typeof SCAN_FORMATS)[number];
/** Without these three the native detector is not used (a student card and a book must both read). */
export const NATIVE_REQUIRED: readonly ScanFormat[] = ['qr_code', 'code_128', 'ean_13'];

/** One frame to decode: the canvas holding the framed part of the video, and its pixels on demand. */
export interface ScanFrame {
  /** what `BarcodeDetector.detect` takes (a canvas) */
  readonly source: unknown;
  /** RGBA pixels (ImageData-like) for the JS decoder */
  pixels(): { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number };
}

export interface FrameDecoder {
  readonly kind: 'native' | 'zxing';
  /** The text of the first code found in the frame, null when none. Throws only when the decoder itself is broken. */
  decode(frame: ScanFrame): Promise<string | null>;
}

/** The parts of the Shape Detection API used here (not in lib.dom). */
export interface DetectedCode {
  rawValue?: string;
  format?: string;
}
export interface BarcodeDetectorLike {
  detect(source: unknown): Promise<readonly DetectedCode[]>;
}
export interface BarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?(): Promise<readonly string[]>;
}

export interface DecoderEnv {
  /** `window.BarcodeDetector` when the browser has it */
  BarcodeDetector?: BarcodeDetectorCtor | null;
  /** the JS decoder (a lazy import) */
  loadFallback: () => Promise<FrameDecoder>;
}

/** The native detector, asked for the needed formats it has. */
export function nativeDecoder(detector: BarcodeDetectorLike): FrameDecoder {
  return {
    kind: 'native',
    async decode(frame) {
      const found = await detector.detect(frame.source);
      for (const code of found) {
        const text = typeof code.rawValue === 'string' ? code.rawValue.trim() : '';
        if (text) return text;
      }
      return null;
    },
  };
}

/** The native detector when it reads the needed formats, else the JS fallback. Never throws for the native side. */
export async function pickDecoder(env: DecoderEnv): Promise<FrameDecoder> {
  const BD = env.BarcodeDetector;
  if (BD && typeof BD === 'function' && typeof BD.getSupportedFormats === 'function') {
    try {
      const supported = new Set(await BD.getSupportedFormats());
      if (NATIVE_REQUIRED.every((f) => supported.has(f))) {
        return nativeDecoder(new BD({ formats: SCAN_FORMATS.filter((f) => supported.has(f)) }));
      }
    } catch {
      // a detector that cannot even list its formats: the fallback
    }
  }
  return env.loadFallback();
}

export interface Size {
  readonly w: number;
  readonly h: number;
}
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The longest side of the decoded image (a 1080p frame is scaled down: faster, and plenty for a card or a book). */
export const DECODE_MAX_SIDE = 960;

/** What is decoded around the framing box, as a share of its size on each side (a code held a little too close still reads). */
export const CROP_MARGIN = 0.25;

/**
 * The part of the video frame (in its own pixels) under the framing box, with `margin` of the box's size added on each
 * side, when the video is shown `object-fit: cover` in `view` and the box is centred in it. Clamped to the frame;
 * the whole frame when a size is unknown.
 */
export function cropRect(video: Size, view: Size, box: Size, margin = CROP_MARGIN): Rect {
  if (!(video.w > 0 && video.h > 0)) return { x: 0, y: 0, w: Math.max(0, video.w), h: Math.max(0, video.h) };
  if (!(view.w > 0 && view.h > 0 && box.w > 0 && box.h > 0)) return { x: 0, y: 0, w: video.w, h: video.h };
  // cover: the frame is scaled so it fills the view; what shows is its centre
  const scale = Math.max(view.w / video.w, view.h / video.h);
  const w = Math.min(video.w, Math.round((box.w * (1 + 2 * margin)) / scale));
  const h = Math.min(video.h, Math.round((box.h * (1 + 2 * margin)) / scale));
  return { x: Math.round((video.w - w) / 2), y: Math.round((video.h - h) / 2), w, h };
}

/** The size the crop is drawn at for decoding: at most DECODE_MAX_SIDE on its longest side, never enlarged. */
export function decodeSize(crop: Size, maxSide = DECODE_MAX_SIDE): Size {
  const s = Math.min(1, maxSide / Math.max(crop.w, crop.h, 1));
  return { w: Math.max(1, Math.round(crop.w * s)), h: Math.max(1, Math.round(crop.h * s)) };
}
