/**
 * OWNER: W7 (Phase 4). The QR of a portal login link (to scan from the screen, or printed): the ABSOLUTE link, error
 * correction M at least (lean-qr raises the level when the same size has room), the standard 4-module quiet zone, as an
 * SVG data URL for an <img> (CSP `img-src data:`), drawn in the browser like the receipts' QR — the link never leaves for
 * a QR service. Pure; imported by the lazy portal panel only.
 */
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';

export interface PortalQr {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules per side, without the quiet zone */
  modules: number;
}

export function portalQr(url: string): PortalQr {
  const code = generate(url, { minCorrectionLevel: correction.M });
  return { src: toSvgDataURL(code, { on: 'black', off: 'white', pad: 4 }), modules: code.size };
}
