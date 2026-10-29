/**
 * Which decoder reads the camera (scan-decoder.ts): the browser's BarcodeDetector when it reads QR, Code 128 and EAN-13
 * (asked for every POS format it has), else the ZXing fallback; the part of the frame under the framing box.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  CROP_MARGIN, NATIVE_REQUIRED, SCAN_FORMATS, cropRect, decodeSize, nativeDecoder, pickDecoder,
  type BarcodeDetectorCtor, type DetectedCode, type FrameDecoder,
} from './scan-decoder';

const FALLBACK: FrameDecoder = { kind: 'zxing', decode: async () => 'zxing' };

/** A fake BarcodeDetector class: its supported formats, what detect() answers, the formats it was built with. */
function fakeDetector(supported: readonly string[] | (() => Promise<readonly string[]>), found: DetectedCode[] = []) {
  const built: string[][] = [];
  const Ctor = class {
    constructor(opts?: { formats?: string[] }) {
      built.push(opts?.formats ?? []);
    }
    static getSupportedFormats() {
      return typeof supported === 'function' ? supported() : Promise.resolve(supported);
    }
    async detect() {
      return found;
    }
  };
  return { Ctor: Ctor as unknown as BarcodeDetectorCtor, built };
}

const frame = { source: 'canvas', pixels: () => ({ data: new Uint8ClampedArray(0), width: 0, height: 0 }) };

describe('pickDecoder', () => {
  it('the native detector when it reads every POS format (asked for all of them)', async () => {
    const { Ctor, built } = fakeDetector([...SCAN_FORMATS, 'aztec', 'pdf417']);
    const loadFallback = vi.fn(async () => FALLBACK);
    const d = await pickDecoder({ BarcodeDetector: Ctor, loadFallback });
    expect(d.kind).toBe('native');
    expect(built).toEqual([[...SCAN_FORMATS]]);
    expect(loadFallback).not.toHaveBeenCalled();
  });

  it('macOS (no upc_a): still native — QR, Code 128 and EAN-13 are enough; asked only for what it has', async () => {
    const { Ctor, built } = fakeDetector(['aztec', 'code_128', 'code_39', 'ean_13', 'ean_8', 'qr_code', 'upc_e']);
    const d = await pickDecoder({ BarcodeDetector: Ctor, loadFallback: async () => FALLBACK });
    expect(d.kind).toBe('native');
    expect(built).toEqual([['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_e']]);
  });

  it('the fallback when a required format is missing, the list is empty, it throws, or there is no API at all', async () => {
    expect(NATIVE_REQUIRED).toEqual(['qr_code', 'code_128', 'ean_13']);
    for (const missing of NATIVE_REQUIRED) {
      const { Ctor, built } = fakeDetector(SCAN_FORMATS.filter((f) => f !== missing));
      expect((await pickDecoder({ BarcodeDetector: Ctor, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
      expect(built).toEqual([]);
    }
    // Android without Google Play services lists nothing
    expect((await pickDecoder({ BarcodeDetector: fakeDetector([]).Ctor, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
    const broken = fakeDetector(() => Promise.reject(new Error('NotSupportedError')));
    expect((await pickDecoder({ BarcodeDetector: broken.Ctor, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
    // iOS Safari, Windows / Linux Chrome, Firefox
    expect((await pickDecoder({ BarcodeDetector: undefined, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
    expect((await pickDecoder({ BarcodeDetector: null, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
    // a detector without getSupportedFormats (cannot tell what it reads)
    const bare = class { async detect() { return []; } } as unknown as BarcodeDetectorCtor;
    expect((await pickDecoder({ BarcodeDetector: bare, loadFallback: async () => FALLBACK })).kind).toBe('zxing');
  });

  it('the native wrapper: the first code with text, trimmed; none → null; detect() errors reach the caller', async () => {
    const one = nativeDecoder({ detect: async () => [{ rawValue: '' }, { rawValue: ' 9789770001236 ', format: 'ean_13' }, { rawValue: 'ST00001' }] });
    expect(await one.decode(frame)).toBe('9789770001236');
    expect(await nativeDecoder({ detect: async () => [] }).decode(frame)).toBeNull();
    const seen: unknown[] = [];
    await nativeDecoder({ detect: async (s) => (seen.push(s), []) }).decode(frame);
    expect(seen).toEqual(['canvas']);
    await expect(nativeDecoder({ detect: () => Promise.reject(new Error('boom')) }).decode(frame)).rejects.toThrow('boom');
  });
});

describe('cropRect', () => {
  it('a landscape camera on a portrait phone (cover): the box maps to the visible middle of the frame, plus the margin', () => {
    // 1280×720 shown in 390×844: scale = 844 / 720 ≈ 1.172; a 328×205 box → 280×175 frame px, ×1.5 with the margin
    expect(CROP_MARGIN).toBe(0.25);
    expect(cropRect({ w: 1280, h: 720 }, { w: 390, h: 844 }, { w: 328, h: 205 })).toEqual({ x: 430, y: 229, w: 420, h: 262 });
    // the same phone with the stream in portrait (Android): 720×1280
    expect(cropRect({ w: 720, h: 1280 }, { w: 390, h: 844 }, { w: 328, h: 205 }, 0.15)).toEqual({ x: 37, y: 438, w: 647, h: 404 });
  });

  it('a laptop webcam in a wide window; clamped to the frame; the whole frame when a size is unknown', () => {
    const r = cropRect({ w: 640, h: 480 }, { w: 1440, h: 900 }, { w: 560, h: 350 }, 0);
    // scale = max(1440/640, 900/480) = 2.25 → 249×156, centred
    expect(r).toEqual({ x: 196, y: 162, w: 249, h: 156 });
    expect(cropRect({ w: 640, h: 480 }, { w: 100, h: 100 }, { w: 5000, h: 5000 })).toEqual({ x: 0, y: 0, w: 640, h: 480 });
    expect(cropRect({ w: 640, h: 480 }, { w: 0, h: 0 }, { w: 10, h: 10 })).toEqual({ x: 0, y: 0, w: 640, h: 480 });
    expect(cropRect({ w: 0, h: 0 }, { w: 300, h: 300 }, { w: 10, h: 10 })).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });

  it('decodeSize: at most 960 px on the long side, never enlarged', () => {
    expect(decodeSize({ w: 1920, h: 1080 })).toEqual({ w: 960, h: 540 });
    expect(decodeSize({ w: 400, h: 250 })).toEqual({ w: 400, h: 250 });
    expect(decodeSize({ w: 0, h: 0 })).toEqual({ w: 1, h: 1 });
  });
});
