/**
 * «الصورة الشخصية», prepared in the browser (@ecms/shared people.ts AVATAR_LIMITS; it follows lrn-image-prepare.ts): the
 * cropped and rotated picture (ngx-image-cropper's square output) is decoded, cut to its centre square when the crop
 * came out a pixel off, and re-encoded as WebP at EXACTLY 256 × 256 and 64 × 64 (multipart `v256` / `v64`), each ≤ 100 KB —
 * the quality steps down until it fits. Re-encoding drops every byte of metadata (EXIF location, camera…). The server
 * checks the bytes again (`checkMediaImage`: WebP, the exact sizes) and never trusts this step. Geometry is pure
 * (avatar-prepare.spec.ts).
 */
import { AVATAR_LIMITS, avatarField, type AvatarSize } from '@ecms/shared';
import { MediaPrepareError } from '../site-editor/image-prepare';

export type PreparedAvatar = Record<AvatarSize, Blob>;

/** The centre square of a w × h picture: where to cut it (source pixels). */
export function squareCrop(w: number, h: number): { sx: number; sy: number; side: number } {
  const side = Math.max(1, Math.min(w, h));
  return { sx: Math.floor((w - side) / 2), sy: Math.floor((h - side) / 2), side };
}

const QUALITIES = [0.9, 0.82, 0.72, 0.6, 0.5, 0.4] as const;

async function encodeSquare(bitmap: ImageBitmap, doc: Document, px: AvatarSize): Promise<Blob> {
  const canvas = doc.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const g = canvas.getContext('2d');
  if (!g) throw new MediaPrepareError('unreadable');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const c = squareCrop(bitmap.width, bitmap.height);
  g.drawImage(bitmap, c.sx, c.sy, c.side, c.side, 0, 0, px, px);
  for (const q of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', q));
    if (!blob || blob.type !== 'image/webp') throw new MediaPrepareError('unsupported');
    if (blob.size <= AVATAR_LIMITS.maxBytes) return blob;
  }
  throw new MediaPrepareError('too_detailed');
}

/** Both sizes of `picture` (the cropper's output). */
export async function prepareAvatar(picture: Blob, doc: Document = document): Promise<PreparedAvatar> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    throw new MediaPrepareError('unreadable');
  }
  try {
    const out = {} as PreparedAvatar;
    for (const px of AVATAR_LIMITS.px) out[px] = await encodeSquare(bitmap, doc, px);
    return out;
  } finally {
    bitmap.close();
  }
}

/** The multipart body of PUT API.me.avatar / API.users.avatar(id): `v256` and `v64`, nothing else. */
export function avatarFormData(p: PreparedAvatar): FormData {
  const form = new FormData();
  for (const px of AVATAR_LIMITS.px) form.append(avatarField(px), p[px], `${avatarField(px)}.webp`);
  return form;
}
