/**
 * Images of «التعلّم» documents, prepared in the browser (L-W1; §7.7; media.ts LrnImageUploadMeta / LRN_UPLOAD_LIMITS):
 * the cropped and rotated picture (ngx-image-cropper's output) is decoded, scaled and re-encoded as WebP at 640 and
 * 1280 px wide (only the widths it reaches; a narrower picture gets one variant at its own width), each ≤ 2 MB — the
 * quality steps down until it fits. Re-encoding drops every byte of metadata. The server checks the bytes again
 * (`checkMediaImage`) and stores them content-addressed; it never trusts this step. Geometry is pure
 * (lrn-image-prepare.spec.ts).
 */
import { LRN_UPLOAD_LIMITS, type LrnImageUploadMeta } from '@ecms/shared';
import { MediaPrepareError, fitWithin } from '../site-editor/image-prepare';

export interface LrnImageVariant {
  /** the multipart field (`v640`, `v1280`) */
  field: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface PreparedLrnImage {
  meta: LrnImageUploadMeta;
  variants: LrnImageVariant[];
}

/** The variant widths of a picture `width` px wide: 640 / 1280 where reached; one at its own width when narrower than 640. */
export function lrnVariantWidths(width: number): { field: string; width: number }[] {
  const [small, large] = LRN_UPLOAD_LIMITS.imageWidths;
  const out = [{ field: `v${small}`, width: Math.min(small, width) }];
  if (width > small) out.push({ field: `v${large}`, width: Math.min(large, width) });
  return out;
}

const QUALITIES = [0.9, 0.82, 0.72, 0.6, 0.5] as const;

async function encodeWebp(bitmap: ImageBitmap, doc: Document, width: number, height: number): Promise<Blob> {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) throw new MediaPrepareError('unreadable');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, width, height);
  for (const q of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', q));
    if (!blob || blob.type !== 'image/webp') throw new MediaPrepareError('unsupported');
    if (blob.size <= LRN_UPLOAD_LIMITS.imageMaxBytes) return blob;
  }
  throw new MediaPrepareError('too_detailed');
}

/** sha256 (hex) of a blob. */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Prepare `picture` (the cropper's output) as the upload of POST LEARNING_PATHS.images. `meta.sha256` is the hash of
 * that picture's bytes (the same crop of the same file twice is one row); `width` / `height` its size.
 */
export async function prepareLrnImage(picture: Blob, name: string, doc: Document = document): Promise<PreparedLrnImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    throw new MediaPrepareError('unreadable');
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const variants: LrnImageVariant[] = [];
    for (const v of lrnVariantWidths(size.width)) {
      const h = Math.max(1, Math.round((size.height * v.width) / size.width));
      variants.push({ field: v.field, blob: await encodeWebp(bitmap, doc, v.width, h), width: v.width, height: h });
    }
    return { meta: { sha256: await sha256Hex(picture), width: bitmap.width, height: bitmap.height, name: name.slice(0, 200) || 'image' }, variants };
  } finally {
    bitmap.close();
  }
}

/** The multipart body: `meta` (JSON) + one WebP file per variant. */
export function lrnImageFormData(p: PreparedLrnImage): FormData {
  const form = new FormData();
  form.append('meta', JSON.stringify(p.meta));
  for (const v of p.variants) form.append(v.field, v.blob, `${v.field}.webp`);
  return form;
}
