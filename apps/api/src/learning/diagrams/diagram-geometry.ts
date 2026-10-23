/**
 * L-D — the geometry of an annotated diagram (@ecms/shared learning/diagram.ts LrnDiagramSpec), shared by the SERVER's
 * SVG renderer (learning/diagrams/diagram-svg.ts) and the staff editor's live canvas
 * (apps/web/src/app/shared/learning-editor/diagram/diagram-geometry.ts): the two files are the same code below the
 * marker line (test/learning/diagram-svg.spec.ts compares them), so what a teacher draws is what learners see.
 * Pure: numbers in, numbers and path strings out. Every number written into SVG goes through `fmt` (a finite number,
 * two decimals, never an exponent); every path is built here from numbers and fixed letters — never from user text.
 */
// ---- the shared code (identical in the web copy below this line) ----
import { getStroke } from 'perfect-freehand';
import type { LrnCircuitSymbol, LrnDiagramShape } from '@ecms/shared';

export type Pt = readonly [number, number];

/** A finite number as SVG text: two decimals at most, no exponent, no `-0`. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) || r === 0 ? '0' : String(r);
}

/** The diagram's length unit: strokes, arrowheads and symbols grow with a large canvas (a photo of 1280 px). */
export function diagramUnit(width: number, height: number): number {
  return Math.max(1, Math.round((Math.min(width, height) / 400) * 100) / 100);
}

/** A label's font size in diagram units (md = 1/20 of the shorter side: legible when a phone shows the diagram at 1/3). */
export function labelFontSize(size: 'sm' | 'md' | 'lg', width: number, height: number): number {
  const base = Math.max(16, Math.min(width, height) / 20);
  return Math.round(base * { sm: 0.8, md: 1, lg: 1.4 }[size]);
}

/** The stroke width of a shape (its stroke × the unit). */
export const strokeWidth = (stroke: number, unit: number): number => stroke * unit;

/** The dash pattern of a dashed line, or null. */
export const dashArray = (stroke: number, unit: number, dash: boolean | undefined): string | null =>
  dash ? `${fmt(stroke * unit * 3 + 2 * unit)} ${fmt(stroke * unit * 2 + 2 * unit)}` : null;

/** The first strong character's direction (as HTML's dir="auto"): Arabic / Hebrew → rtl, a Latin letter → ltr. */
export function textDirection(text: string): 'rtl' | 'ltr' {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    // Arabic-Indic digits and separators are weak (numbers), not strong
    if ((c >= 0x0660 && c <= 0x066c) || (c >= 0x06f0 && c <= 0x06f9)) continue;
    if ((c >= 0x0590 && c <= 0x08ff) || (c >= 0xfb1d && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfeff)) return 'rtl';
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f) || (c >= 0x370 && c <= 0x3ff)) return 'ltr';
  }
  return 'ltr';
}

/** The bidi embedding / override / isolate controls and the C0 / C1 controls: never drawn (they could reorder a label). */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;
export const cleanLabel = (text: string): string => text.replace(CONTROLS, '').trim();

/**
 * A line or arrow as drawn: the shaft (shortened under each head) and the heads' triangles. `double_arrow` has a head at
 * both ends; a zero-length line has none.
 */
export function lineGeometry(s: { kind: 'line' | 'arrow' | 'double_arrow'; from: Pt; to: Pt; stroke: number }, unit: number): { from: Pt; to: Pt; heads: string[] } {
  const [x1, y1] = s.from;
  const [x2, y2] = s.to;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (s.kind === 'line' || len < 0.5) return { from: s.from, to: s.to, heads: [] };
  const sw = strokeWidth(s.stroke, unit);
  const headLen = Math.min(len / (s.kind === 'double_arrow' ? 2.2 : 1.2), 7 * unit + sw * 3);
  const headW = 4.5 * unit + sw * 2;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const head = (tx: number, ty: number, dx: number, dy: number): string => {
    const bx = tx - dx * headLen;
    const by = ty - dy * headLen;
    const nx = -dy * (headW / 2);
    const ny = dx * (headW / 2);
    return `${fmt(tx)},${fmt(ty)} ${fmt(bx + nx)},${fmt(by + ny)} ${fmt(bx - nx)},${fmt(by - ny)}`;
  };
  const heads = [head(x2, y2, ux, uy)];
  let from: Pt = s.from;
  const to: Pt = [x2 - ux * headLen * 0.9, y2 - uy * headLen * 0.9];
  if (s.kind === 'double_arrow') {
    heads.push(head(x1, y1, -ux, -uy));
    from = [x1 + ux * headLen * 0.9, y1 + uy * headLen * 0.9];
  }
  return { from, to, heads };
}

/** A rectangle / ellipse's box (`at` = its top-left corner, `size` = width and height). */
export function boxGeometry(s: { at: Pt; size: Pt }): { x: number; y: number; w: number; h: number; cx: number; cy: number; rx: number; ry: number } {
  const [x, y] = s.at;
  const [w, h] = s.size;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 };
}

/** The fill opacity of a filled rectangle / ellipse: a tint over the picture, white masks it. */
export const fillOpacity = (fill: string | null | undefined): number | null => (!fill ? null : fill === 'white' ? 1 : 0.25);

/** A freehand stroke's outline (perfect-freehand 1.2.3) as a closed path. */
export function freehandPath(points: readonly Pt[], stroke: number, unit: number): string {
  const outline = getStroke(points.map((p) => [p[0], p[1]]), {
    size: (stroke * 2 + 2) * unit, thinning: 0.5, smoothing: 0.5, streamline: 0.5, simulatePressure: true, last: true,
  });
  if (!outline.length) return '';
  const d: string[] = ['M', fmt(outline[0]![0]!), fmt(outline[0]![1]!), 'Q'];
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i]!;
    const [x1, y1] = outline[(i + 1) % outline.length]!;
    d.push(fmt(x0!), fmt(y0!), fmt((x0! + x1!) / 2), fmt((y0! + y1!) / 2));
  }
  d.push('Z');
  return d.join(' ');
}

/**
 * A circuit symbol, drawn around (0, 0) with its leads at x = ±30 (lines connect there): stroke paths, filled paths,
 * circles and a meter's letter. Fixed data: the renderer only places, rotates and colours it.
 */
export interface CircuitGlyph {
  /** stroked paths */
  d: readonly string[];
  /** filled paths (the colour of the symbol) */
  filled?: readonly string[];
  /** circles: `hollow` = the page colour inside (contacts, meters) */
  circles?: readonly { cx: number; cy: number; r: number; fill: 'hollow' | 'solid' }[];
  /** a meter's letter, upright whatever the rotation */
  letter?: 'A' | 'V' | 'G';
}

const ZIGZAG = 'M-30 0 H-18 L-15 -6 L-9 6 L-3 -6 L3 6 L9 -6 L15 6 L18 0 H30';
const METER = (letter: 'A' | 'V' | 'G'): CircuitGlyph => ({ d: ['M-30 0 H-13', 'M13 0 H30'], circles: [{ cx: 0, cy: 0, r: 13, fill: 'hollow' }], letter });

export const CIRCUIT_GLYPHS: Readonly<Record<LrnCircuitSymbol, CircuitGlyph>> = {
  resistor: { d: [ZIGZAG] },
  variable_resistor: { d: [ZIGZAG, 'M-14 11 L11 -8'], filled: ['M15 -11 L6 -9.5 L10.5 -4 Z'] },
  cell: { d: ['M-30 0 H-3', 'M-3 -13 V13', 'M3 -6 V6', 'M3 0 H30'] },
  battery: { d: ['M-30 0 H-9', 'M-9 -13 V13', 'M-3 -6 V6', 'M3 -13 V13', 'M9 -6 V6', 'M9 0 H30'] },
  bulb: { d: ['M-30 0 H-11', 'M11 0 H30', 'M-7.78 -7.78 L7.78 7.78', 'M-7.78 7.78 L7.78 -7.78'], circles: [{ cx: 0, cy: 0, r: 11, fill: 'hollow' }] },
  switch_open: { d: ['M-30 0 H-12', 'M-12 0 L10 -13', 'M12 0 H30'], circles: [{ cx: -12, cy: 0, r: 2.5, fill: 'solid' }, { cx: 12, cy: 0, r: 2.5, fill: 'solid' }] },
  switch_closed: { d: ['M-30 0 H30'], circles: [{ cx: -12, cy: 0, r: 2.5, fill: 'solid' }, { cx: 12, cy: 0, r: 2.5, fill: 'solid' }] },
  ammeter: METER('A'),
  voltmeter: METER('V'),
  galvanometer: METER('G'),
  capacitor: { d: ['M-30 0 H-4', 'M-4 -13 V13', 'M4 -13 V13', 'M4 0 H30'] },
  inductor: { d: ['M-30 0 H-18 A4.5 4.5 0 0 1 -9 0 A4.5 4.5 0 0 1 0 0 A4.5 4.5 0 0 1 9 0 A4.5 4.5 0 0 1 18 0 H30'] },
  diode: { d: ['M-30 0 H-8', 'M8 0 H30', 'M8 -10 V10'], filled: ['M-8 -10 L-8 10 L8 0 Z'] },
  ground: { d: ['M0 -22 V0', 'M-13 0 H13', 'M-8.5 5.5 H8.5', 'M-4 11 H4'] },
  junction: { d: [], circles: [{ cx: 0, cy: 0, r: 3.5, fill: 'solid' }] },
};

/** A symbol's placement: `translate(at) rotate(r) scale(k)` (k = the diagram unit). */
export const circuitTransform = (at: Pt, rotate: number, unit: number): string =>
  `translate(${fmt(at[0])} ${fmt(at[1])}) rotate(${fmt(rotate)}) scale(${fmt(unit)})`;

/** Where a circuit symbol's optional label goes (under the symbol, upright) and its font size. */
export function circuitLabelAt(at: Pt, rotate: number, unit: number): { x: number; y: number; size: number } {
  const off = (rotate === 90 || rotate === 270 ? 36 : 30) * unit;
  return rotate === 90 || rotate === 270 ? { x: at[0] + off, y: at[1], size: 13 * unit } : { x: at[0], y: at[1] + off, size: 13 * unit };
}

/** The shapes the editor can select: the box of a shape in diagram units (selection outline, hit tests). */
export function shapeBounds(s: LrnDiagramShape, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const unit = diagramUnit(width, height);
  switch (s.kind) {
    case 'line': case 'arrow': case 'double_arrow': {
      const x = Math.min(s.from[0], s.to[0]);
      const y = Math.min(s.from[1], s.to[1]);
      return { x, y, w: Math.abs(s.from[0] - s.to[0]), h: Math.abs(s.from[1] - s.to[1]) };
    }
    case 'rect': case 'ellipse': return { x: s.at[0], y: s.at[1], w: s.size[0], h: s.size[1] };
    case 'freehand': {
      const xs = s.points.map((p) => p[0]);
      const ys = s.points.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    case 'label': {
      const size = labelFontSize(s.size, width, height);
      const w = Math.max(size, s.text.length * size * 0.55);
      const dir = textDirection(s.text);
      // text-anchor start / end follow the label's own direction (SVG: start is the right edge of an RTL text)
      const startsLeft = (s.anchor === 'start') === (dir === 'ltr');
      const x = s.anchor === 'middle' ? s.at[0] - w / 2 : startsLeft ? s.at[0] : s.at[0] - w;
      return { x, y: s.at[1] - size * 0.85, w, h: size * 1.15 };
    }
    case 'circuit': {
      const r = 32 * unit;
      return { x: s.at[0] - r, y: s.at[1] - r, w: r * 2, h: r * 2 };
    }
  }
}
