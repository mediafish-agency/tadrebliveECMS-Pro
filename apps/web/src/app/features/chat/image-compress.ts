/**
 * OWNER: W2. A photo for WhatsApp, prepared in the browser before the upload (the logo-prepare / image-prepare way):
 * decoded by createImageBitmap (EXIF orientation applied), scaled to at most CHAT_IMAGE.maxEdge px on its longer side
 * and re-encoded as JPEG (Meta takes JPEG / PNG images, not WebP; re-encoding also drops the metadata the original
 * carried — the place it was taken). A small JPEG / PNG is sent as it is. The API sniffs the bytes again and keeps its
 * own ≤ 10 MB rule; nothing here is trusted by it.
 */
import { COMPRESSIBLE } from '@ecms/client/chat/chat.model';

export const CHAT_IMAGE = {
  /** the longer side after scaling (WhatsApp shows photos at about this size) */
  maxEdge: 1600,
  /** a JPEG / PNG at most this large and this wide is sent untouched */
  keepBytes: 700 * 1024,
  qualities: [0.82, 0.72, 0.6],
} as const;

/** w × h scaled so that the longer side is at most `max` (never enlarged). */
export function fitEdge(w: number, h: number, max: number = CHAT_IMAGE.maxEdge): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Is the picture sent as it is (a small JPEG / PNG that fits)? */
export function keepAsIs(type: string, bytes: number, w: number, h: number): boolean {
  return (type === 'image/jpeg' || type === 'image/png') && bytes <= CHAT_IMAGE.keepBytes && Math.max(w, h) <= CHAT_IMAGE.maxEdge;
}

/** `photo.webp` → `photo.jpg` (the name the recipient sees for a document; a photo's name is not shown). */
export const jpegName = (name: string): string => `${name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`;

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The file to upload: the original when it is not an image we compress or already small, else a JPEG within
 * `maxBytes` (the first quality that fits; the last one otherwise — the size check after this says no).
 */
export async function compressImage(file: File, maxBytes: number, doc: Document = document): Promise<File> {
  if (!(COMPRESSIBLE as readonly string[]).includes(file.type)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file; // the API decides (415 for what it cannot take)
  }
  try {
    if (keepAsIs(file.type, file.size, bitmap.width, bitmap.height)) return file;
    const { width, height } = fitEdge(bitmap.width, bitmap.height);
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) return file;
    g.fillStyle = '#fff'; // JPEG has no transparency
    g.fillRect(0, 0, width, height);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, width, height);
    let last: Blob | null = null;
    for (const q of CHAT_IMAGE.qualities) {
      const blob = await toBlob(canvas, 'image/jpeg', q);
      if (!blob || blob.type !== 'image/jpeg') break;
      last = blob;
      if (blob.size <= maxBytes) break;
    }
    if (!last) return file;
    return new File([last], jpegName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}
