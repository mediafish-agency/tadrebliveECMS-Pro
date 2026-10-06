/**
 * The QR printed on a receipt: its public link, error correction M at least (lean-qr raises the level when the same
 * size has room), the standard 4-module quiet zone, as an SVG data URL for an <img> (the CSP allows `img-src data:`;
 * no inline script or style). Imported only by the lazy receipt pages. Pure, unit-tested in receipt-qr.spec.ts.
 */
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';

export interface ReceiptQr {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules per side, without the quiet zone (version v = 17 + 4v) */
  modules: number;
  version: number;
}

export function receiptQr(url: string): ReceiptQr {
  const code = generate(url, { minCorrectionLevel: correction.M });
  return { src: toSvgDataURL(code, { on: 'black', off: 'white', pad: 4 }), modules: code.size, version: (code.size - 17) / 4 };
}
