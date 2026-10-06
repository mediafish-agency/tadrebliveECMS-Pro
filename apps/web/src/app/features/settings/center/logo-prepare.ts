/**
 * The center logo, ready to upload: decoded by the browser (createImageBitmap: PNG, JPEG, WebP; EXIF orientation
 * applied), scaled down to LOGO_LIMITS.targetSide px on its longer side, then encoded as PNG, else WebP, else JPEG
 * (quality 0.85, on white: JPEG has no transparency), whichever comes first within LOGO_LIMITS.maxBytes. Re-encoding
 * also drops whatever metadata the original carried.
 */
import { LOGO_LIMITS } from '@ecms/shared';

export type LogoPrepareCode = 'unreadable' | 'too_large';

export class LogoPrepareError extends Error {
  override readonly name = 'LogoPrepareError';
  constructor(readonly code: LogoPrepareCode) {
    super(code);
  }
}

/** w × h scaled so that the longer side is at most `max` (never enlarged). */
export function fitWithin(w: number, h: number, max: number = LOGO_LIMITS.targetSide): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const ENCODINGS: readonly { type: string; quality?: number; opaque?: boolean }[] = [
  { type: 'image/png' },
  { type: 'image/webp', quality: 0.9 },
  { type: 'image/jpeg', quality: 0.85, opaque: true },
];

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareLogo(file: Blob, doc: Document = document): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new LogoPrepareError('unreadable');
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new LogoPrepareError('unreadable');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    for (const enc of ENCODINGS) {
      g.clearRect(0, 0, width, height);
      if (enc.opaque) {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, width, height);
      }
      g.drawImage(bitmap, 0, 0, width, height);
      const blob = await toBlob(canvas, enc.type, enc.quality);
      // a browser that cannot encode a type hands back a PNG instead: only take what was asked for
      if (blob && blob.type === enc.type && blob.size <= LOGO_LIMITS.maxBytes) return blob;
    }
    throw new LogoPrepareError('too_large');
  } finally {
    bitmap.close();
  }
}

/** File name for the upload (the server goes by the bytes, never by the name). */
export const logoFileName = (blob: Blob): string => `logo.${blob.type === 'image/jpeg' ? 'jpg' : blob.type.replace('image/', '')}`;
