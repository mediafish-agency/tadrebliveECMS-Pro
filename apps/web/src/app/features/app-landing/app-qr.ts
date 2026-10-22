/**
 * OWNER: P8-W (Phase 8). The «ECMS Pro» QR codes the web draws: the kiosk pairing code (`https://<primary host>/app/pair#c=
 * <code>`, KioskPairingCreateResponse.url) and the center's poster (`https://<primary host>/app`). Drawn in the browser
 * with lean-qr like the receipts' and the portal's (nothing goes to a QR service), error correction M at least, the
 * 4-module quiet zone, black on white even in dark mode (a camera needs the contrast), as an SVG data URL for an <img>
 * (CSP `img-src data:`). Pure; imported by lazy chunks only.
 */
import { correction, generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';

export interface AppQr {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules per side, without the quiet zone */
  modules: number;
}

export function appQr(url: string): AppQr {
  const code = generate(url, { minCorrectionLevel: correction.M });
  return { src: toSvgDataURL(code, { on: 'black', off: 'white', pad: 4 }), modules: code.size };
}

/** The center's poster QR: the app's landing on the center's PRIMARY host (the App Links host; never a custom domain). */
export const posterUrl = (primaryHost: string): string => `https://${primaryHost}/app`;
