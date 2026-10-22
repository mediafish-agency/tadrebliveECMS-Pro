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
  /** the stored spec's JSON (lrn_diagram_versions_spec_chk) */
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

/** Validate a spec and its size (the API's write; the editor's live check). */
export function checkLrnDiagram(input: unknown): { ok: true; spec: LrnDiagramSpec } | { ok: false; issues: { path: string; message: string }[] } {
  const raw = JSON.stringify(input ?? null);
  if (raw.length > LRN_DIAGRAM_LIMITS.specBytes) return { ok: false, issues: [{ path: '', message: `spec over ${LRN_DIAGRAM_LIMITS.specBytes} bytes` }] };
  const r = LrnDiagramSpecSchema.safeParse(input);
  if (!r.success) return { ok: false, issues: r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })) };
  return { ok: true, spec: r.data };
}
