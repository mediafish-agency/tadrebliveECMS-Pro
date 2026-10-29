/**
 * EAN-13 / EAN-8 «الباركود» of an item label (pure, no Angular; unit-tested in ean13.spec.ts). The publisher's ISBN /
 * EAN, or the center's internal `29…` code (inventory.ts internalEan), printed as the GS1 symbol: start guard 101, the
 * left half in L / G patterns (EAN-13: the parity of the six left digits encodes the first digit), the centre guard 01010,
 * the right half in R patterns, the end guard 101 — 95 modules (EAN-13) or 67 (EAN-8). The output is an SVG data URL like
 * the student card's Code 128 (the CSP allows `img-src data:`): white background, black bars, the guards drawn longer,
 * the GS1 quiet zones (11 + 7 modules for EAN-13, 7 + 7 for EAN-8). The digits are printed under it by the label itself.
 * Any other code (barcode type `other`) prints as Code 128 (features/pos/cards/code128.ts).
 */
import { eanValid, type InvBarcodeType } from '@ecms/shared';
import { Code128Error, code128 } from '../../pos/cards/code128';

/** Left-hand odd parity (set A), left-hand even parity (set B) and right-hand (set C) patterns of the digits 0–9. */
export const EAN_L: readonly string[] = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
export const EAN_G: readonly string[] = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
export const EAN_R: readonly string[] = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
/** EAN-13: the first digit → the parity of the six left-hand digits (L = odd, G = even). */
export const EAN13_PARITY: readonly string[] = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

const GUARD = '101';
const CENTRE = '01010';

export class EanError extends Error {
  override readonly name = 'EanError';
}

const digit = (c: string) => c.charCodeAt(0) - 48;

/**
 * The symbol as a module string ('1' = bar, '0' = space), quiet zones not included: 95 modules for an EAN-13 (ISBN-13
 * included), 67 for an EAN-8. Throws EanError for anything that is not a checksum-valid EAN-8 / EAN-13.
 */
export function eanBits(code: string): string {
  if (!eanValid(code)) throw new EanError(`not a valid EAN: ${JSON.stringify(code)}`);
  if (code.length === 8) {
    const left = [...code.slice(0, 4)].map((c) => EAN_L[digit(c)]).join('');
    const right = [...code.slice(4)].map((c) => EAN_R[digit(c)]).join('');
    return GUARD + left + CENTRE + right + GUARD;
  }
  const parity = EAN13_PARITY[digit(code[0]!)]!;
  const left = [...code.slice(1, 7)].map((c, i) => (parity[i] === 'L' ? EAN_L : EAN_G)[digit(c)]).join('');
  const right = [...code.slice(7)].map((c) => EAN_R[digit(c)]).join('');
  return GUARD + left + CENTRE + right + GUARD;
}

/** Which modules belong to a guard (start, centre, end): drawn longer, like the printed symbol. */
export function guardModules(length: 8 | 13): Set<number> {
  const total = length === 13 ? 95 : 67;
  const half = length === 13 ? 42 : 28;
  const out = new Set<number>();
  for (let i = 0; i < 3; i++) out.add(i).add(total - 1 - i);
  for (let i = 0; i < 5; i++) out.add(3 + half + i);
  return out;
}

/** The quiet zones (modules) on the left and the right of the symbol. */
export const quietZones = (length: 8 | 13): { left: number; right: number } => (length === 13 ? { left: 11, right: 7 } : { left: 7, right: 7 });

/** Bar height of the viewBox (modules); the guards are this much longer. */
const BAR_HEIGHT = 50;
const GUARD_EXTRA = 5;

export interface EanSvg {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules across, quiet zones included */
  modules: number;
}

/** The SVG markup: a white rect, then one black path of every run of bars (x in modules, quiet zones included). */
export function eanSvgMarkup(code: string): { svg: string; modules: number } {
  const bits = eanBits(code);
  const length = code.length as 8 | 13;
  const quiet = quietZones(length);
  const guards = guardModules(length);
  const modules = quiet.left + bits.length + quiet.right;
  const height = BAR_HEIGHT + GUARD_EXTRA;
  const bars: string[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== '1') continue;
    const h = guards.has(i) ? height : BAR_HEIGHT;
    bars.push(`M${quiet.left + i} 0h1v${h}h-1z`);
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges">` +
    `<rect width="${modules}" height="${height}" fill="#fff"/><path fill="#000" d="${bars.join('')}"/></svg>`;
  return { svg, modules };
}

/** The EAN symbol as an <img> source (base64 SVG). Throws EanError for an invalid code. */
export function eanSvg(code: string): EanSvg {
  const { svg, modules } = eanSvgMarkup(code);
  return { src: `data:image/svg+xml;base64,${btoa(svg)}`, modules };
}

/**
 * The label's barcode image by its stored type: EAN-13 / EAN-8 for ISBN, EAN and internal codes, Code 128 for any other
 * printed code; null when the code cannot be drawn (the label then shows the digits only).
 */
export function labelBarcode(code: string, type: InvBarcodeType): (EanSvg & { symbology: 'ean' | 'code128' }) | null {
  try {
    if (type !== 'other' && eanValid(code)) return { ...eanSvg(code), symbology: 'ean' };
    return { ...code128(code), symbology: 'code128' };
  } catch (e) {
    if (e instanceof EanError || e instanceof Code128Error) return null;
    throw e;
  }
}

/** The human-readable line of an EAN-13 as printed under the bars: «9 780306 406157»; an EAN-8 «9638 5074»; others as they are. */
export function eanText(code: string): string {
  if (/^\d{13}$/.test(code)) return `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}`;
  if (/^\d{8}$/.test(code)) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}
