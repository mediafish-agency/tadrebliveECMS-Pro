import { describe, expect, it } from 'vitest';
import {
  CODE128_PATTERNS, CODE128_STOP, CODE_B, CODE_C, Code128Error, MIN_MODULE_MM, QUIET_ZONE, START_B, START_C, barcodeWidthMm,
  code128, code128Bits, code128Checksum, code128Svg, code128Values, code128Widths,
} from './code128';

/** Module string of one symbol value (bars '1', spaces '0'). */
const bits = (pattern: string) => [...pattern].map((w, k) => (k % 2 === 0 ? '1' : '0').repeat(Number(w))).join('');

const svgOf = (src: string): string => Buffer.from(src.replace(/^data:image\/svg\+xml;base64,/, ''), 'base64').toString('utf8');

/**
 * An independent reader: the SVG's bars back to modules, then 11-module symbols looked up by their bit strings, the
 * checksum verified, subsets B / C followed to the text. Fails on anything a scanner would refuse.
 */
function decodeSvg(svg: string): string {
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  if (!view) throw new Error('no viewBox');
  const modules = Number(view[1]);
  const row = Array<string>(modules).fill('0');
  const d = /<path[^>]* d="([^"]+)"/.exec(svg)![1]!;
  for (const m of d.matchAll(/M(\d+) 0h(\d+)v\d+h-\d+z/g)) {
    const x = Number(m[1]);
    for (let k = 0; k < Number(m[2]); k++) row[x + k] = '1';
  }
  const line = row.join('');
  // quiet zones: at least 10 white modules on each side
  const first = line.indexOf('1');
  const last = line.lastIndexOf('1');
  if (first < QUIET_ZONE || modules - 1 - last < QUIET_ZONE) throw new Error('quiet zone');
  const symbol = line.slice(first, last + 1);
  const byBits = new Map(CODE128_PATTERNS.map((p, v) => [bits(p), v]));
  if (!symbol.endsWith(bits(CODE128_STOP))) throw new Error('no stop');
  const body = symbol.slice(0, -13);
  if (body.length % 11 !== 0) throw new Error('length');
  const values: number[] = [];
  for (let k = 0; k < body.length; k += 11) {
    const v = byBits.get(body.slice(k, k + 11));
    if (v === undefined) throw new Error(`unknown symbol at ${k}`);
    values.push(v);
  }
  const check = values.pop()!;
  if (code128Checksum(values) !== check) throw new Error('checksum');
  let subset = values[0] === START_C ? 'C' : values[0] === START_B ? 'B' : null;
  if (!subset) throw new Error('start');
  let out = '';
  for (const v of values.slice(1)) {
    if (subset === 'B' && v === CODE_C) subset = 'C';
    else if (subset === 'C' && v === CODE_B) subset = 'B';
    else if (subset === 'C') out += String(v).padStart(2, '0');
    else out += String.fromCharCode(v + 32);
  }
  return out;
}

describe('Code 128 table', () => {
  it('has 106 symbols of 11 modules (3 bars, 3 spaces), all different, and a 13-module stop', () => {
    expect(CODE128_PATTERNS).toHaveLength(106);
    for (const p of CODE128_PATTERNS) {
      expect(p).toMatch(/^[1-4]{6}$/);
      expect([...p].reduce((s, w) => s + Number(w), 0)).toBe(11);
      // an even number of bar modules (the standard's parity rule)
      expect(Number(p[0]) + Number(p[2]) + Number(p[4])).toSatisfy((n: number) => n % 2 === 0);
    }
    expect(new Set(CODE128_PATTERNS).size).toBe(106);
    expect([...CODE128_STOP].reduce((s, w) => s + Number(w), 0)).toBe(13);
  });

  it('matches the published bit strings of the start, switch and stop symbols', () => {
    expect(bits(CODE128_PATTERNS[103]!)).toBe('11010000100'); // Start A
    expect(bits(CODE128_PATTERNS[START_B]!)).toBe('11010010000');
    expect(bits(CODE128_PATTERNS[START_C]!)).toBe('11010011100');
    expect(bits(CODE128_PATTERNS[CODE_C]!)).toBe('10111011110');
    expect(bits(CODE128_PATTERNS[CODE_B]!)).toBe('10111101110');
    expect(bits(CODE128_PATTERNS[0]!)).toBe('11011001100'); // B: space / C: 00
    expect(bits(CODE128_STOP)).toBe('1100011101011');
  });
});

describe('code128Values (subset B, C for digit runs of 4+)', () => {
  it('encodes a typical student code: B for the prefix and the odd digit, then C pairs', () => {
    // ST00001: S T 0 in B, Code C, 00 01, checksum
    const v = code128Values('ST00001');
    expect(v.slice(0, -1)).toEqual([START_B, 51, 52, 16, CODE_C, 0, 1]);
    expect(v.at(-1)).toBe(code128Checksum(v.slice(0, -1)));
    // (104 + 51 + 2·52 + 3·16 + 4·99 + 5·0 + 6·1) mod 103 = 709 mod 103 = 91
    expect(v.at(-1)).toBe(91);
  });

  it('even digit runs switch to C at the run, short runs stay in B', () => {
    expect(code128Values('ST0001').slice(0, -1)).toEqual([START_B, 51, 52, CODE_C, 0, 1]);
    expect(code128Values('A123B').slice(0, -1)).toEqual([START_B, 33, 17, 18, 19, 34]);
    expect(code128Values('AB12').slice(0, -1)).toEqual([START_B, 33, 34, 17, 18]);
  });

  it('starts in C when the text begins with 4+ digits (or is two digits), and goes back to B for an odd digit or a letter', () => {
    expect(code128Values('12').slice(0, -1)).toEqual([START_C, 12]);
    expect(code128Values('1234').slice(0, -1)).toEqual([START_C, 12, 34]);
    expect(code128Values('12345').slice(0, -1)).toEqual([START_C, 12, 34, CODE_B, 21]);
    expect(code128Values('123456AB').slice(0, -1)).toEqual([START_C, 12, 34, 56, CODE_B, 33, 34]);
    expect(code128Values('123').slice(0, -1)).toEqual([START_B, 17, 18, 19]);
    expect(code128Values('1').slice(0, -1)).toEqual([START_B, 17]);
  });

  it('computes the checksum as start + Σ position × value, mod 103 (the «Wikipedia» example: 88)', () => {
    expect(code128Values('Wikipedia').at(-1)).toBe(88);
    expect(code128Checksum([START_C, 12])).toBe(14);
  });

  it('refuses empty and non-ASCII text', () => {
    expect(() => code128Values('')).toThrow(Code128Error);
    expect(() => code128Values('ST٠٠١')).toThrow(Code128Error);
    expect(() => code128Values('a\tb')).toThrow(Code128Error);
  });
});

describe('code128 module string and SVG', () => {
  it('"12": Start C, 12, checksum 14, stop', () => {
    expect(code128Bits('12')).toBe(
      ['11010011100', bits(CODE128_PATTERNS[12]!), bits(CODE128_PATTERNS[14]!), '1100011101011'].join(''),
    );
    expect(bits(CODE128_PATTERNS[12]!)).toBe('10110011100');
    expect(bits(CODE128_PATTERNS[14]!)).toBe('10011001110');
  });

  it('alternates bars and spaces, starting and ending with a bar', () => {
    const w = code128Widths('ST00001');
    expect(w.length % 2).toBe(1);
    expect(w.every((x) => x >= 1 && x <= 4)).toBe(true);
    expect(w.reduce((s, x) => s + x, 0)).toBe(8 * 11 + 13);
  });

  it('is an SVG data URL (no script, no inline style), crisp edges, with 10-module quiet zones', () => {
    const r = code128('ST00001');
    expect(r.src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = svgOf(r.src);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('preserveAspectRatio="none"');
    expect(svg).not.toMatch(/<script|style=|on[a-z]+=/i);
    expect(r.modules).toBe(8 * 11 + 13 + 2 * QUIET_ZONE);
    expect(svg).toContain(`viewBox="0 0 ${r.modules} `);
  });

  it('round-trips: the SVG decodes back to the text (B, C and switches; checksum verified)', () => {
    for (const text of ['ST00001', 'ST0001', 'ST000123456', '12', '1234', '12345', 'A1B2C3', 'G0042', 'ab-12/34 x', 'Wikipedia', '0', 'ST99999']) {
      expect(decodeSvg(code128Svg(text).svg), text).toBe(text);
    }
  });

  it('C pairs make digit-heavy codes shorter than plain B', () => {
    const b = 11 * (2 + 'ST000123456'.length) + 13;
    expect(code128Svg('ST000123456').modules - 2 * QUIET_ZONE).toBeLessThan(b);
  });

  it('is deterministic', () => {
    expect(code128('ST00001')).toEqual(code128('ST00001'));
    expect(code128('ST00001').src).not.toBe(code128('ST00002').src);
  });
});

describe('barcodeWidthMm', () => {
  it('keeps the 55 mm target while modules stay at least 0.25 mm, widens beyond', () => {
    const typical = code128('ST00001').modules;
    expect(55 / typical).toBeGreaterThanOrEqual(MIN_MODULE_MM);
    expect(barcodeWidthMm(typical)).toBe(55);
    expect(barcodeWidthMm(300)).toBe(75);
    expect(barcodeWidthMm(300) / 300).toBeGreaterThanOrEqual(MIN_MODULE_MM);
  });
});
