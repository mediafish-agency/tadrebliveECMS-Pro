/**
 * The enrolment QR: the `otpauth://` URI drawn in the browser (lean-qr, as the receipts do; the secret never goes to a
 * third party), error correction M at least, the standard 4-module quiet zone, black on white even in dark mode (an
 * authenticator app's camera needs the contrast), as an SVG data URL for an <img> (the CSP allows `img-src data:`).
 * Pure, unit-tested in totp-qr.spec.ts.
 */
import { correction, generate, type Bitmap2D } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';

/** The QR modules of the URI (error correction M at least). */
export const totpQrCode = (otpauthUrl: string): Bitmap2D => generate(otpauthUrl, { minCorrectionLevel: correction.M });

/** `data:image/svg+xml;base64,…` with the 4-module quiet zone. */
export function totpQr(otpauthUrl: string): string {
  return toSvgDataURL(totpQrCode(otpauthUrl), { on: 'black', off: 'white', pad: 4 });
}

/** The base32 key in groups of four, easier to type by hand («ABCD EFGH …»). */
export const groupKey = (secret: string): string => secret.replace(/(.{4})(?=.)/g, '$1 ');

