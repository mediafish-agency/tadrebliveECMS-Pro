/**
 * Code 128 «الرمز الشريطي» of a student card (pure, no Angular; unit-tested in code128.spec.ts). Many cheap USB scanners
 * read 1D codes only, so the card carries this next to the QR. Subset B (printable ASCII), switching to subset C
 * (two digits per symbol) for runs of 4 or more digits, as ISO/IEC 15417 Annex E minimal encoding. The output is an SVG
 * data URL (the CSP allows `img-src data:`; no script, no inline style): one black path on white, crisp edges, a
 * 10-module quiet zone on each side.
 */

/** Bar / space widths (in modules) of each symbol value 0–105: bar, space, bar, space, bar, space; 11 modules each. */
export const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232',
];
/** The stop symbol: 7 elements, 13 modules (bar, space, bar, space, bar, space, bar). */
export const CODE128_STOP = '2331112';

export const START_B = 104;
export const START_C = 105;
/** In subset B: switch to C (value 99); in subset C: switch to B (value 100). */
export const CODE_C = 99;
export const CODE_B = 100;
/** Modules of white on each side (ISO minimum: 10). */
export const QUIET_ZONE = 10;

export class Code128Error extends Error {
  override readonly name = 'Code128Error';
}

const isDigit = (c: string) => c >= '0' && c <= '9';

/** Length of the run of digits starting at `i`. */
function digitRun(text: string, i: number): number {
  let n = 0;
  while (i + n < text.length && isDigit(text[i + n]!)) n++;
  return n;
}

/**
 * The symbol values of `text`, start symbol first and checksum last (the stop symbol is not included).
 * Subset B for printable ASCII (32–126); C for digit pairs: from the start when the text begins with 4+ digits (or is
 * exactly 2 digits), and in the middle before any run of 4+ digits (after its first digit when the run is odd, so C
 * always holds whole pairs).
 */
export function code128Values(text: string): number[] {
  if (!text) throw new Code128Error('empty');
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (ch.length !== 1 || c < 32 || c > 126) throw new Code128Error(`not encodable: ${JSON.stringify(ch)}`);
  }
  const values: number[] = [];
  let i = 0;
  const lead = digitRun(text, 0);
  let subset: 'B' | 'C';
  if (lead >= 4 || (lead === 2 && text.length === 2)) {
    subset = 'C';
    values.push(START_C);
  } else {
    subset = 'B';
    values.push(START_B);
  }
  while (i < text.length) {
    if (subset === 'C') {
      const run = digitRun(text, i);
      if (run >= 2) {
        values.push(Number(text.slice(i, i + 2)));
        i += 2;
        continue;
      }
      // an odd digit left, or a letter: back to B
      values.push(CODE_B);
      subset = 'B';
      continue;
    }
    const run = digitRun(text, i);
    if (run >= 4) {
      // an odd run keeps its first digit in B, then whole pairs in C
      if (run % 2 === 1) {
        values.push(text.charCodeAt(i) - 32);
        i++;
      }
      values.push(CODE_C);
      subset = 'C';
      continue;
    }
    values.push(text.charCodeAt(i) - 32);
    i++;
  }
  values.push(code128Checksum(values));
  return values;
}

/** (start value + Σ position × value) mod 103, over the start symbol and the data symbols. */
export function code128Checksum(values: readonly number[]): number {
  let sum = values[0] ?? 0;
  for (let k = 1; k < values.length; k++) sum += k * values[k]!;
  return sum % 103;
}

/** Element widths of the whole symbol (start … checksum, stop), bars and spaces alternating, starting with a bar. */
export function code128Widths(text: string): number[] {
  const out: number[] = [];
  for (const v of code128Values(text)) for (const w of CODE128_PATTERNS[v]!) out.push(Number(w));
  for (const w of CODE128_STOP) out.push(Number(w));
  return out;
}

/** The symbol as a module string ('1' = bar, '0' = space), quiet zones not included. */
export function code128Bits(text: string): string {
  return code128Widths(text).map((w, k) => (k % 2 === 0 ? '1' : '0').repeat(w)).join('');
}

export interface Code128Svg {
  /** `data:image/svg+xml;base64,…` */
  src: string;
  /** modules across, quiet zones included */
  modules: number;
}

/** Height of the SVG's viewBox in modules (the image is stretched to the printed size: preserveAspectRatio none). */
const VIEW_HEIGHT = 40;

/** The SVG markup: a white rect, then one black path of every bar (x in modules, quiet zones included). */
export function code128Svg(text: string): { svg: string; modules: number } {
  const widths = code128Widths(text);
  const modules = widths.reduce((s, w) => s + w, 0) + 2 * QUIET_ZONE;
  let x = QUIET_ZONE;
  const bars: string[] = [];
  widths.forEach((w, k) => {
    if (k % 2 === 0) bars.push(`M${x} 0h${w}v${VIEW_HEIGHT}h-${w}z`);
    x += w;
  });
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules} ${VIEW_HEIGHT}" preserveAspectRatio="none" shape-rendering="crispEdges">` +
    `<rect width="${modules}" height="${VIEW_HEIGHT}" fill="#fff"/><path fill="#000" d="${bars.join('')}"/></svg>`;
  return { svg, modules };
}

/** The barcode as an <img> source (base64 SVG). Throws Code128Error for an empty or non-ASCII text. */
export function code128(text: string): Code128Svg {
  const { svg, modules } = code128Svg(text);
  return { src: `data:image/svg+xml;base64,${btoa(svg)}`, modules };
}

/** Smallest module width a common scanner reads from a laser / card print (mm). */
export const MIN_MODULE_MM = 0.25;

/** Printed width (mm) of a barcode: `target`, widened when its modules would be thinner than MIN_MODULE_MM. */
export function barcodeWidthMm(modules: number, target = 55): number {
  return Math.max(target, Math.ceil(modules * MIN_MODULE_MM * 10) / 10);
}
