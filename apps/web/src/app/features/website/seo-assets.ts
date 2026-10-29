/**
 * SEO-B — the images the website's head needs, made in the browser (the avatars' and the media library's pipeline: the
 * browser resizes, the API checks every byte and stores; the API has no image decoder):
 *  - the logo's square PNG icons 128 / 180 / 256 (favicon, apple-touch-icon, the header's logo): the logo centred
 *    inside the square (never cropped), transparent around it — the 180 px apple-touch-icon on white, as iOS shows a
 *    transparent one on black;
 *  - the 320 px WebP thumbnail of a media item uploaded before MEDIA_LIMITS.variantWidths had it (teacher cards,
 *    testimonials and gallery thumbnails are shown at ≤ 160 px: they no longer download the 640 px file).
 * The geometry (containSquare, thumbHeight) is pure and unit-tested; the canvas work runs only in a browser.
 */
import { CENTER_LOGO_ICON_SIZES, CENTER_THUMB_WIDTH, CMS_MEDIA_UPLOAD_FIELDS, centerLogoIconField, type CenterLogoIconSize } from '@ecms/shared';

/** Where a w × h picture sits inside a `size` square: scaled to fit (never up past the square), centred. */
export function containSquare(w: number, h: number, size: number): { dx: number; dy: number; dw: number; dh: number } {
  const scale = Math.min(size / w, size / h);
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));
  return { dx: Math.floor((size - dw) / 2), dy: Math.floor((size - dh) / 2), dw, dh };
}

/** The height of the 320 px thumbnail of a w × h picture (the API allows ±2 px). */
export const thumbHeight = (w: number, h: number): number => Math.max(1, Math.round((CENTER_THUMB_WIDTH * h) / w));

/** Whether a media item still lacks a thumbnail and is wide enough to get one. */
export const needsThumb = (m: { width: number; variants: readonly { w: number }[]; kind?: string }): boolean =>
  (m.kind ?? 'image') === 'image' && m.width > CENTER_THUMB_WIDTH && !m.variants.some((v) => v.w <= CENTER_THUMB_WIDTH);

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), type, quality));
}

function canvasOf(doc: Document, w: number, h: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const canvas = doc.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('canvas');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  return { canvas, g };
}

/** The three icons of a logo (PNG), as the multipart body of PUT API.website.logoIcons. */
export async function logoIconsForm(logo: Blob, logoSha: string, doc: Document = document): Promise<FormData> {
  const bitmap = await createImageBitmap(logo);
  try {
    const form = new FormData();
    for (const size of CENTER_LOGO_ICON_SIZES) {
      const { canvas, g } = canvasOf(doc, size, size);
      if (size === 180) {
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, size, size);
      }
      const pad = size === 180 ? Math.round(size * 0.08) : 0;
      const box = containSquare(bitmap.width, bitmap.height, size - 2 * pad);
      g.drawImage(bitmap, pad + box.dx, pad + box.dy, box.dw, box.dh);
      form.append(centerLogoIconField(size as CenterLogoIconSize), await canvasBlob(canvas, 'image/png'), `icon-${size}.png`);
    }
    form.append('logoSha', logoSha);
    return form;
  } finally {
    bitmap.close();
  }
}

/** The 320 px WebP of a picture (its narrowest stored variant), as the multipart body of POST API.website.mediaThumb. */
export async function thumbForm(source: Blob, doc: Document = document): Promise<FormData> {
  const bitmap = await createImageBitmap(source);
  try {
    const { canvas, g } = canvasOf(doc, CENTER_THUMB_WIDTH, thumbHeight(bitmap.width, bitmap.height));
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob = await canvasBlob(canvas, 'image/webp', 0.82);
    if (blob.type !== 'image/webp') throw new Error('webp');
    if (blob.size > 400 * 1024) blob = await canvasBlob(canvas, 'image/webp', 0.6);
    const form = new FormData();
    form.append(CMS_MEDIA_UPLOAD_FIELDS.variant(CENTER_THUMB_WIDTH), blob, `w${CENTER_THUMB_WIDTH}.webp`);
    return form;
  } finally {
    bitmap.close();
  }
}
