/**
 * The annotated diagram of «التعلّم» P3 (L-D; Phase 9b step 0, p9b-0; docs/PHASE9-LMS-PLAN.md §7.7). A diagram is DATA,
 * never markup: this zod spec (shapes with numeric coordinates, palette colors, texts ≤ 200), stored per immutable
 * version in `lrn_diagram_versions.spec` (tenant 0019). The SERVER renders the SVG through an escaping template (no
 * user markup, no `style` string, no URL but our own media), stores it content-addressed as an `lrn_media` image (mime
 * image/svg+xml) and the renderers show it as `<img>` only (served from `/files/t<id>/lrn/…/*.svg` with
 * `Content-Security-Policy: default-src 'none'; sandbox` + nosniff: files.caddy). The browser rasterizes a PNG copy for
 * print and WhatsApp, uploaded through the image pipeline (checkMediaImage). A document shows a diagram through the
 * opt-in node `diagram {diagramId, version, alt, width}` (content.ts).
 *
 * Coordinates are in the diagram's own units (0 … width / height, ≤ 4096); the background is an `lrn_media` image of
 * the center. Freehand strokes keep their input points (perfect-freehand 1.2.3 turns them into an outline on render,
 * in Node and in the editor alike). Texts are drawn with `dir="auto"` (Arabic labels read right to left).
 */
import { z } from 'zod';
import type { L } from '../i18n.js';

export const LRN_DIAGRAM_VERSION = 1 as const;

export const LRN_DIAGRAM_LIMITS = {
  shapesMax: 300,
  textMax: 200,
  coordMax: 4096,
  sizeMin: 64,
  freehandPointsMax: 2000,
  /** the stored spec's JSON as the database counts it (lrn_diagram_versions_spec_chk: octet_length(spec::text), jsonbTextBytes) */
  specBytes: 64 * 1024,
  titleMax: 200,
} as const;

/** Colors by NAME (the renderer maps each to a fixed hex; never a CSS string from the client). */
export const LRN_DIAGRAM_COLORS = ['ink', 'red', 'blue', 'green', 'orange', 'purple', 'gray', 'white'] as const;
export type LrnDiagramColor = (typeof LRN_DIAGRAM_COLORS)[number];
export const LRN_DIAGRAM_COLOR_HEX: Readonly<Record<LrnDiagramColor, string>> = {
  ink: '#1f2328', red: '#d1242f', blue: '#0969da', green: '#1a7f37', orange: '#bc4c00', purple: '#8250df', gray: '#6e7781', white: '#ffffff',
};
export const LRN_DIAGRAM_STROKES = [1, 2, 3, 5, 8] as const;

/** Simple circuit symbols (physics), drawn by the renderer from its own fixed paths. */
export const LRN_CIRCUIT_SYMBOLS = [
  'resistor', 'variable_resistor', 'cell', 'battery', 'bulb', 'switch_open', 'switch_closed', 'ammeter', 'voltmeter', 'galvanometer',
  'capacitor', 'inductor', 'diode', 'ground', 'junction',
] as const;
export type LrnCircuitSymbol = (typeof LRN_CIRCUIT_SYMBOLS)[number];
export const LRN_CIRCUIT_SYMBOL_LABELS: Readonly<Record<LrnCircuitSymbol, L>> = {
  resistor: { ar: 'مقاومة', en: 'Resistor' },
  variable_resistor: { ar: 'مقاومة متغيرة', en: 'Variable resistor' },
  cell: { ar: 'عمود كهربي', en: 'Cell' },
  battery: { ar: 'بطارية', en: 'Battery' },
  bulb: { ar: 'مصباح', en: 'Bulb' },
  switch_open: { ar: 'مفتاح مفتوح', en: 'Open switch' },
  switch_closed: { ar: 'مفتاح مغلق', en: 'Closed switch' },
  ammeter: { ar: 'أميتر', en: 'Ammeter' },
  voltmeter: { ar: 'فولتميتر', en: 'Voltmeter' },
  galvanometer: { ar: 'جلفانومتر', en: 'Galvanometer' },
  capacitor: { ar: 'مكثف', en: 'Capacitor' },
  inductor: { ar: 'ملف حثي', en: 'Inductor' },
  diode: { ar: 'دايود', en: 'Diode' },
  ground: { ar: 'أرضي', en: 'Ground' },
  junction: { ar: 'نقطة توصيل', en: 'Junction' },
};

const coord = z.number().finite().min(0).max(LRN_DIAGRAM_LIMITS.coordMax);
const pt = z.tuple([coord, coord]);
const color = z.enum(LRN_DIAGRAM_COLORS);
const stroke = z.union(LRN_DIAGRAM_STROKES.map((n) => z.literal(n)) as unknown as [z.ZodLiteral<1>, z.ZodLiteral<2>, ...z.ZodLiteral<number>[]]);

export const LrnDiagramShapeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['line', 'arrow', 'double_arrow']), from: pt, to: pt, color, stroke, dash: z.boolean().optional() }),
  z.strictObject({ kind: z.enum(['rect', 'ellipse']), at: pt, size: pt, color, stroke, fill: color.nullable().optional() }),
  z.strictObject({
    kind: z.literal('label'), at: pt, text: z.string().trim().min(1).max(LRN_DIAGRAM_LIMITS.textMax), color,
    size: z.enum(['sm', 'md', 'lg']), anchor: z.enum(['start', 'middle', 'end']),
  }),
  z.strictObject({ kind: z.literal('freehand'), points: z.array(pt).min(2).max(LRN_DIAGRAM_LIMITS.freehandPointsMax), color, stroke }),
  z.strictObject({
    kind: z.literal('circuit'), symbol: z.enum(LRN_CIRCUIT_SYMBOLS), at: pt, rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    color, label: z.string().trim().max(40).optional(),
  }),
]);
export type LrnDiagramShape = z.infer<typeof LrnDiagramShapeSchema>;

/** One diagram version's data (strict: an unknown shape, key or color is an error). */
export const LrnDiagramSpecSchema = z.strictObject({
  v: z.literal(LRN_DIAGRAM_VERSION),
  width: z.number().int().min(LRN_DIAGRAM_LIMITS.sizeMin).max(LRN_DIAGRAM_LIMITS.coordMax),
  height: z.number().int().min(LRN_DIAGRAM_LIMITS.sizeMin).max(LRN_DIAGRAM_LIMITS.coordMax),
  /** an lrn_media image of this center (the server resolves it), or a plain canvas */
  background: z.strictObject({ mediaId: z.number().int().positive() }).nullable(),
  shapes: z.array(LrnDiagramShapeSchema).max(LRN_DIAGRAM_LIMITS.shapesMax),
});
export type LrnDiagramSpec = z.infer<typeof LrnDiagramSpecSchema>;

/** UTF-8 bytes of a string (no Buffer: the browser runs this too); a lone surrogate counts as U+FFFD's 3. */
function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/** A JSON number's text as PostgreSQL's numeric writes it back: `1e-7` → `0.0000001`, `1.5e+21` → 22 digits. */
function numericText(n: number): string {
  const t = JSON.stringify(n);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(t);
  if (!m) return t;
  const [, sign, int, frac = '', e] = m;
  const digits = int! + frac;
  const point = int!.length + Number(e);
  const plain = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return sign + plain.replace(/^0+(?=\d)/, '');
}

/**
 * The bytes PostgreSQL counts for a JSON value stored as jsonb — `octet_length(value::jsonb::text)`, what
 * lrn_diagram_versions_spec_chk measures (security review #14d: the check counted UTF-16 units of JSON.stringify,
 * the database counts UTF-8 bytes of jsonb's text, which writes `", "` / `": "` between items and numbers in plain
 * decimals — an Arabic label is 2 bytes a letter, `1e-7` is `0.0000001`).
 */
export function jsonbTextBytes(v: unknown): number {
  if (v === null || v === undefined) return 4;
  if (typeof v === 'boolean') return v ? 4 : 5;
  if (typeof v === 'number') return Number.isFinite(v) ? numericText(v).length : 4;
  if (typeof v === 'string') return utf8Bytes(JSON.stringify(v));
  if (Array.isArray(v)) return v.length ? 2 + v.reduce((n: number, x) => n + jsonbTextBytes(x === undefined ? null : x), 0) + 2 * (v.length - 1) : 2;
  if (typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return e.length ? 2 + e.reduce((n, [k, x]) => n + utf8Bytes(JSON.stringify(k)) + 2 + jsonbTextBytes(x), 0) + 2 * (e.length - 1) : 2;
  }
  return 4;
}

/** A string with a lone surrogate (PostgreSQL refuses it in jsonb): never stored. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Validate a spec and its size (the API's write; the editor's live check). */
export function checkLrnDiagram(input: unknown): { ok: true; spec: LrnDiagramSpec } | { ok: false; issues: { path: string; message: string }[] } {
  const over = { ok: false as const, issues: [{ path: '', message: `spec over ${LRN_DIAGRAM_LIMITS.specBytes} bytes` }] };
  // a cheap bound before the schema runs (jsonb's text is never shorter than JSON.stringify's: 4 times over is out)
  if (JSON.stringify(input ?? null).length > 4 * LRN_DIAGRAM_LIMITS.specBytes) return over;
  const r = LrnDiagramSpecSchema.safeParse(input);
  if (!r.success) return { ok: false, issues: r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })) };
  // the stored spec's size as the database counts it (lrn_diagram_versions_spec_chk: jsonb text, UTF-8)
  if (jsonbTextBytes(r.data) > LRN_DIAGRAM_LIMITS.specBytes) return over;
  const bad = r.data.shapes.findIndex((sh) => ('text' in sh && LONE_SURROGATE.test(sh.text)) || ('label' in sh && !!sh.label && LONE_SURROGATE.test(sh.label)));
  if (bad >= 0) return { ok: false, issues: [{ path: `shapes.${bad}`, message: 'text with a lone surrogate' }] };
  return { ok: true, spec: r.data };
}
