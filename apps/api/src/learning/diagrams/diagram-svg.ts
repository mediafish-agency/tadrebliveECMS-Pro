/**
 * L-D — the SERVER's SVG of one diagram version (docs/PHASE9-LMS-PLAN.md §7.7, §11.2; @ecms/shared learning/diagram.ts).
 * An escaping template, never user markup:
 *  - the spec is validated again here (LrnDiagramSpecSchema, strict) — the caller checked it, this file never relies on it;
 *  - every number goes through `fmt` (diagram-geometry.ts), every colour is LRN_DIAGRAM_COLOR_HEX's fixed hex for the
 *    validated NAME, every path and symbol is built from numbers and fixed letters (CIRCUIT_GLYPHS);
 *  - the only user text — labels and circuit labels — is escaped (`& < > " '`), its control and bidi-override
 *    characters dropped, and drawn in a `<text>` with the direction of its first strong character;
 *  - no `style` attribute or element, no `href`, no URL of any kind, no script, no foreignObject: the background image
 *    is NOT in the SVG (an SVG shown as `<img>` loads nothing), the renderers lay this SVG over the background's own
 *    `<img>` (both fill the same box: the spec's width × height).
 * The result is stored as an `image/svg+xml` lrn_media row (diagrams.service.ts) and served from `/files/t<id>/lrn/…svg`
 * with `Content-Security-Policy: default-src 'none'; sandbox` and nosniff (deploy/caddy/files.caddy).
 */
import { LRN_DIAGRAM_COLOR_HEX, LrnDiagramSpecSchema, type LrnDiagramColor, type LrnDiagramShape, type LrnDiagramSpec } from '@ecms/shared';
import {
  CIRCUIT_GLYPHS, boxGeometry, circuitLabelAt, circuitTransform, cleanLabel, dashArray, diagramUnit, fillOpacity, fmt, freehandPath,
  labelFontSize, lineGeometry, strokeWidth, textDirection,
} from './diagram-geometry.js';

/** The font of labels: the app's Rubik when installed, else the system's Arabic-capable sans (an `<img>` loads no font). */
export const LRN_DIAGRAM_FONT = "Rubik, 'Noto Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif";

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text and attribute values: every markup character escaped. */
export const escXml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]!);

const hex = (c: LrnDiagramColor): string => LRN_DIAGRAM_COLOR_HEX[c] ?? LRN_DIAGRAM_COLOR_HEX.ink;

/** `name="value"` pairs (values are numbers or fixed strings; escaped anyway), nulls left out. */
function attrs(a: Record<string, string | number | null | undefined>): string {
  let out = '';
  for (const [k, v] of Object.entries(a)) if (v !== null && v !== undefined) out += ` ${k}="${escXml(typeof v === 'number' ? fmt(v) : v)}"`;
  return out;
}

function text(x: number, y: number, size: number, color: string, anchor: 'start' | 'middle' | 'end', label: string): string {
  const t = cleanLabel(label);
  if (!t) return '';
  return `<text${attrs({ x, y, 'font-size': size, fill: color, 'text-anchor': anchor, direction: textDirection(t), 'unicode-bidi': 'embed' })}>${escXml(t)}</text>`;
}

function shape(s: LrnDiagramShape, unit: number, width: number, height: number): string {
  switch (s.kind) {
    case 'line': case 'arrow': case 'double_arrow': {
      const g = lineGeometry(s, unit);
      const c = hex(s.color);
      const line = `<line${attrs({
        x1: g.from[0], y1: g.from[1], x2: g.to[0], y2: g.to[1], stroke: c, 'stroke-width': strokeWidth(s.stroke, unit),
        'stroke-dasharray': dashArray(s.stroke, unit, s.dash), 'stroke-linecap': s.dash ? 'butt' : 'round',
      })}/>`;
      return line + g.heads.map((p) => `<polygon${attrs({ points: p, fill: c, stroke: c, 'stroke-width': unit, 'stroke-linejoin': 'round' })}/>`).join('');
    }
    case 'rect': case 'ellipse': {
      const b = boxGeometry(s);
      const fill = s.fill ? hex(s.fill) : 'none';
      const common = { fill, 'fill-opacity': fillOpacity(s.fill), stroke: hex(s.color), 'stroke-width': strokeWidth(s.stroke, unit) };
      return s.kind === 'rect'
        ? `<rect${attrs({ x: b.x, y: b.y, width: b.w, height: b.h, ...common, 'stroke-linejoin': 'round' })}/>`
        : `<ellipse${attrs({ cx: b.cx, cy: b.cy, rx: b.rx, ry: b.ry, ...common })}/>`;
    }
    case 'label': return text(s.at[0], s.at[1], labelFontSize(s.size, width, height), hex(s.color), s.anchor, s.text);
    case 'freehand': {
      const d = freehandPath(s.points, s.stroke, unit);
      return d ? `<path${attrs({ d, fill: hex(s.color), stroke: 'none' })}/>` : '';
    }
    case 'circuit': {
      const g = CIRCUIT_GLYPHS[s.symbol];
      const c = hex(s.color);
      let inner = '';
      for (const d of g.d) inner += `<path${attrs({ d })}/>`;
      for (const d of g.filled ?? []) inner += `<path${attrs({ d, fill: c, stroke: 'none' })}/>`;
      for (const k of g.circles ?? []) inner += `<circle${attrs({ cx: k.cx, cy: k.cy, r: k.r, fill: k.fill === 'solid' ? c : LRN_DIAGRAM_COLOR_HEX.white })}/>`;
      let out = `<g${attrs({ transform: circuitTransform(s.at, s.rotate, unit), fill: 'none', stroke: c, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })}>${inner}</g>`;
      if (g.letter) out += `<text${attrs({ x: s.at[0], y: s.at[1], dy: '0.35em', 'font-size': 15 * unit, 'font-weight': 600, fill: c, 'text-anchor': 'middle' })}>${g.letter}</text>`;
      if (s.label) {
        const at = circuitLabelAt(s.at, s.rotate, unit);
        out += text(at.x, at.y, at.size, c, s.rotate === 90 || s.rotate === 270 ? 'start' : 'middle', s.label);
      }
      return out;
    }
  }
}

/**
 * The SVG document of a diagram spec (UTF-8 text, `<svg>` root). Throws on an invalid spec (the caller answers 422
 * learn_diagram_invalid before ever calling this).
 */
export function renderLrnDiagramSvg(input: LrnDiagramSpec): string {
  const spec = LrnDiagramSpecSchema.parse(input);
  const { width: w, height: h } = spec;
  const unit = diagramUnit(w, h);
  let body = spec.background ? '' : `<rect${attrs({ width: w, height: h, fill: LRN_DIAGRAM_COLOR_HEX.white })}/>`;
  for (const s of spec.shapes) body += shape(s, unit, w, h);
  return `<svg${attrs({ xmlns: 'http://www.w3.org/2000/svg', width: w, height: h, viewBox: `0 0 ${fmt(w)} ${fmt(h)}`, 'font-family': LRN_DIAGRAM_FONT })}>${body}</svg>`;
}
