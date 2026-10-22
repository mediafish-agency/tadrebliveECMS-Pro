/**
 * L-D — the diagram editor's pure rules (no Angular, no DOM; diagram-model.spec.ts): the tools, a new diagram, a shape
 * started / dragged / moved / clamped to the canvas, the undo history, a background's canvas size, the spec a save sends
 * (checked by checkLrnDiagram before it leaves). Coordinates are the diagram's own units (diagram.ts: 0 … width / height).
 */
import {
  LRN_DIAGRAM_LIMITS, checkLrnDiagram, type LrnCircuitSymbol, type LrnDiagramColor, type LrnDiagramShape, type LrnDiagramSpec,
} from '@ecms/shared';

export const DIAGRAM_TOOLS = ['select', 'line', 'arrow', 'double_arrow', 'rect', 'ellipse', 'label', 'freehand', 'circuit'] as const;
export type DiagramTool = (typeof DIAGRAM_TOOLS)[number];

export type Pt = [number, number];

/** The style a new shape takes (the editor's current choices). */
export interface DiagramStyle {
  color: LrnDiagramColor;
  stroke: 1 | 2 | 3 | 5 | 8;
  dash: boolean;
  fill: boolean;
  labelSize: 'sm' | 'md' | 'lg';
  labelText: string;
  symbol: LrnCircuitSymbol;
  rotate: 0 | 90 | 180 | 270;
  symbolLabel: string;
}

export const DEFAULT_STYLE: DiagramStyle = {
  color: 'ink', stroke: 3, dash: false, fill: false, labelSize: 'md', labelText: '', symbol: 'resistor', rotate: 0, symbolLabel: '',
};

/** A new, empty diagram: an 800 × 500 white canvas. */
export function newDiagramSpec(): LrnDiagramSpec {
  return { v: 1, width: 800, height: 500, background: null, shapes: [] };
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
/** A point clamped to the canvas, two decimals. */
export const clampPt = (p: readonly [number, number], w: number, h: number): Pt => [r2(Math.min(w, Math.max(0, p[0]))), r2(Math.min(h, Math.max(0, p[1])))];

/** The canvas of a background picture: its aspect, its width up to 1280 (64 … 4096 each side). */
export function canvasForPicture(width: number, height: number): { width: number; height: number } {
  const L = LRN_DIAGRAM_LIMITS;
  const w = Math.max(L.sizeMin, Math.min(1280, Math.round(width) || L.sizeMin));
  const h = Math.max(L.sizeMin, Math.min(L.coordMax, Math.round((w * height) / Math.max(1, width)) || L.sizeMin));
  return { width: w, height: h };
}

/**
 * The shape a press of `tool` at `at` starts (null for select; a label needs its text; a circuit symbol is placed at
 * once). Its second point follows the drag (dragShape).
 */
export function startShape(tool: DiagramTool, at: Pt, s: DiagramStyle): LrnDiagramShape | null {
  switch (tool) {
    case 'select': return null;
    case 'line': case 'arrow': case 'double_arrow':
      return { kind: tool, from: at, to: at, color: s.color, stroke: s.stroke, ...(s.dash ? { dash: true } : {}) };
    case 'rect': case 'ellipse':
      return { kind: tool, at, size: [0, 0], color: s.color, stroke: s.stroke, fill: s.fill ? s.color : null };
    case 'label': {
      const text = s.labelText.trim().slice(0, LRN_DIAGRAM_LIMITS.textMax);
      return text ? { kind: 'label', at, text, color: s.color, size: s.labelSize, anchor: 'middle' } : null;
    }
    case 'freehand': return { kind: 'freehand', points: [at, at], color: s.color, stroke: s.stroke };
    case 'circuit': {
      const label = s.symbolLabel.trim().slice(0, 40);
      return { kind: 'circuit', symbol: s.symbol, at, rotate: s.rotate, color: s.color, ...(label ? { label } : {}) };
    }
  }
}

/** The shape being drawn as the pointer moves to `to` (`origin` = where the press began). */
export function dragShape(shape: LrnDiagramShape, origin: Pt, to: Pt): LrnDiagramShape {
  switch (shape.kind) {
    case 'line': case 'arrow': case 'double_arrow': return { ...shape, to };
    case 'rect': case 'ellipse': {
      const at: Pt = [Math.min(origin[0], to[0]), Math.min(origin[1], to[1])];
      return { ...shape, at, size: [r2(Math.abs(to[0] - origin[0])), r2(Math.abs(to[1] - origin[1]))] };
    }
    case 'freehand': {
      const last = shape.points[shape.points.length - 1]!;
      if (shape.points.length >= LRN_DIAGRAM_LIMITS.freehandPointsMax || Math.hypot(to[0] - last[0], to[1] - last[1]) < 2) return shape;
      return { ...shape, points: [...shape.points, to] };
    }
    default: return shape;
  }
}

/** Does a drawn shape hold anything (a click without a drag draws no line or box)? */
export function isDrawn(shape: LrnDiagramShape): boolean {
  switch (shape.kind) {
    case 'line': case 'arrow': case 'double_arrow': return Math.hypot(shape.to[0] - shape.from[0], shape.to[1] - shape.from[1]) >= 3;
    case 'rect': case 'ellipse': return shape.size[0] >= 3 && shape.size[1] >= 3;
    case 'freehand': return shape.points.length >= 3;
    default: return true;
  }
}

/** A shape moved by (dx, dy), every point kept on the canvas. */
export function moveShape(shape: LrnDiagramShape, dx: number, dy: number, w: number, h: number): LrnDiagramShape {
  const mv = (p: readonly [number, number]): Pt => clampPt([p[0] + dx, p[1] + dy], w, h);
  switch (shape.kind) {
    case 'line': case 'arrow': case 'double_arrow': return { ...shape, from: mv(shape.from), to: mv(shape.to) };
    case 'rect': case 'ellipse': {
      const at = clampPt([Math.min(shape.at[0] + dx, w - shape.size[0]), Math.min(shape.at[1] + dy, h - shape.size[1])], w, h);
      return { ...shape, at };
    }
    case 'freehand': return { ...shape, points: shape.points.map(mv) };
    case 'label': case 'circuit': return { ...shape, at: mv(shape.at) };
  }
}

/** The style choices applied to a selected shape (only what that kind has). */
export function restyle(shape: LrnDiagramShape, s: Partial<DiagramStyle>): LrnDiagramShape {
  const out = { ...shape } as LrnDiagramShape & Record<string, unknown>;
  if (s.color) out.color = s.color;
  if (s.stroke && 'stroke' in shape) out['stroke'] = s.stroke;
  if (s.dash !== undefined && (shape.kind === 'line' || shape.kind === 'arrow' || shape.kind === 'double_arrow')) {
    if (s.dash) out['dash'] = true;
    else delete out['dash'];
  }
  if (s.fill !== undefined && (shape.kind === 'rect' || shape.kind === 'ellipse')) out['fill'] = s.fill ? (s.color ?? shape.color) : null;
  if (shape.kind === 'rect' || shape.kind === 'ellipse') if (s.color && shape.fill) out['fill'] = s.color;
  if (s.labelSize && shape.kind === 'label') out['size'] = s.labelSize;
  if (s.labelText !== undefined && shape.kind === 'label' && s.labelText.trim()) out['text'] = s.labelText.trim().slice(0, LRN_DIAGRAM_LIMITS.textMax);
  if (s.rotate !== undefined && shape.kind === 'circuit') out['rotate'] = s.rotate;
  if (s.symbolLabel !== undefined && shape.kind === 'circuit') {
    const label = s.symbolLabel.trim().slice(0, 40);
    if (label) out['label'] = label;
    else delete out['label'];
  }
  return out;
}

/** An undo history of shape lists (≤ 60 steps). */
export class DiagramHistory {
  private past: LrnDiagramShape[][] = [];
  private future: LrnDiagramShape[][] = [];
  push(before: LrnDiagramShape[]): void {
    this.past.push(before);
    if (this.past.length > 60) this.past.shift();
    this.future = [];
  }
  undo(current: LrnDiagramShape[]): LrnDiagramShape[] | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: LrnDiagramShape[]): LrnDiagramShape[] | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
}

/** The spec a save sends, or the first problem (checkLrnDiagram, the server's own check). */
export function diagramToSave(spec: LrnDiagramSpec): { ok: true; spec: LrnDiagramSpec } | { ok: false; message: string } {
  const c = checkLrnDiagram(spec);
  return c.ok ? { ok: true, spec: c.spec } : { ok: false, message: c.issues[0] ? `${c.issues[0].path}: ${c.issues[0].message}` : 'invalid' };
}
