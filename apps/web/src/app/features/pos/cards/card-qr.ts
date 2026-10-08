/**
 * The QR on a student card: the bare student code (never a link: the reception screen and the self check-in device look
 * the code up), error correction Q at least (a card in a pocket gets scratched; lean-qr raises the level when the same
 * size has room), a 2-module quiet zone inside the image (the white card around it adds the rest), as an SVG data URL.
 * Pure, unit-tested in card-layout.spec.ts.
 */
import { correction, generate, type Bitmap2D } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';

export const CARD_QR_PAD = 2;

export interface CardQr {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules per side, without the quiet zone */
  modules: number;
}

export function cardQrCode(code: string): Bitmap2D {
  return generate(code, { minCorrectionLevel: correction.Q });
}

export function cardQr(code: string): CardQr {
  const qr = cardQrCode(code);
  return { src: toSvgDataURL(qr, { on: 'black', off: 'white', pad: CARD_QR_PAD }), modules: qr.size };
}
