/**
 * Phase 9b (depth) — the web side's pure rules:
 *  1. the SPA renderer resolves a diagram (docMedia `d<id>v<version>`: SVG first, then the background's WebP variants)
 *     and a molecule (its SVG under its mediaId) to `/files/t<id>/lrn/…` paths only; anything else → null (alt text);
 *  2. the mapper: callout / diagram / molecule round-trip (toLrnDoc(fromLrnDoc(d)) = d); a callout inside a callout
 *     (directly, in a list or a quote within it) is unwrapped; a diagram / molecule without its ids is dropped and
 *     reported; the result passes checkLrnDoc with the editor's nodes — and NOT P1's schema (the opt-in rule);
 *  3. the diagram editor's model: shapes started, dragged, moved and clamped to the canvas; restyle; the history; the
 *     canvas of a background picture; the save's check.
 */
import { describe, expect, it } from 'vitest';
import { LRN_DIAGRAM_LIMITS, checkLrnDoc, type LrnDoc } from '@ecms/shared';
import { diagramSources, lrnDiagramMediaKey, moleculeSource } from '../../learning-content/lrn-render';
import { canonicalDocJson, fromLrnDoc, lrnEditorNodesFor, toLrnDoc, type LrnDropReport } from '../lrn-doc-mapper';
import {
  DEFAULT_STYLE, DiagramHistory, canvasForPicture, clampPt, diagramToSave, dragShape, isDrawn, moveShape, newDiagramSpec, restyle, startShape,
} from './diagram-model';

const svg = (t: number, n: number) => `/files/t${t}/lrn/${n.toString(16).padStart(2, '0')}/${n.toString(16).padStart(2, '0').repeat(32)}.svg`;
const webp = (t: number, n: number, w: number) => `/files/t${t}/lrn/${n.toString(16).padStart(2, '0')}/${n.toString(16).padStart(2, '0').repeat(32)}-${w}.webp`;

describe('the SPA renderer\'s depth rules (lrn-render.ts)', () => {
  const media = {
    [lrnDiagramMediaKey(5, 2)]: [{ w: 800, path: svg(1, 41) }, { w: 640, path: webp(1, 42, 640) }, { w: 1280, path: webp(1, 42, 1280) }],
    [lrnDiagramMediaKey(6, 1)]: [{ w: 800, path: svg(1, 43) }],
    [lrnDiagramMediaKey(7, 1)]: [{ w: 800, path: webp(1, 44, 640) }],
    [lrnDiagramMediaKey(8, 1)]: [{ w: 800, path: 'https://evil.example/x.svg' }],
    31: [{ w: 180, path: svg(1, 31) }],
    32: [{ w: 640, path: webp(1, 32, 640) }],
  } as never;

  it('a diagram: its SVG and its background\'s sources; without a background, the SVG alone; anything else → null', () => {
    expect(lrnDiagramMediaKey(12, 3)).toBe('d12v3');
    expect(diagramSources(5, 2, 50, media)).toEqual({
      svg: svg(1, 41),
      background: { src: webp(1, 42, 640), srcset: `${webp(1, 42, 640)} 640w, ${webp(1, 42, 1280)} 1280w`, sizes: '(max-width: 760px) 50vw, 380px' },
    });
    expect(diagramSources(6, 1, 'auto', media)).toEqual({ svg: svg(1, 43), background: null });
    for (const [id, v] of [[7, 1], [8, 1], [5, 1], [99, 9]] as const) expect(diagramSources(id, v, 'auto', media), `d${id}v${v}`).toBeNull();
    expect(diagramSources(5, 2, 'auto', null)).toBeNull();
  });

  it('a molecule: its SVG; a picture or a missing id → null', () => {
    expect(moleculeSource(31, media)).toBe(svg(1, 31));
    expect(moleculeSource(32, media)).toBeNull();
    expect(moleculeSource(99, media)).toBeNull();
  });
});

const para = (text: string) => ({ type: 'paragraph' as const, content: [{ type: 'text' as const, text }] });
const DOC: LrnDoc = {
  type: 'doc', schemaVersion: 1, content: [
    { type: 'callout', attrs: { tone: 'warning' }, content: [para('انتبه لاتجاه التيار'), { type: 'blockMath', attrs: { latex: 'V = IR' } }, { type: 'bulletList', content: [{ type: 'listItem', content: [para('بند')] }] }] },
    { type: 'diagram', attrs: { diagramId: 5, version: 2, alt: 'دائرة كهربية', width: 75 } },
    { type: 'molecule', attrs: { smiles: 'CC(=O)O', mediaId: 31, alt: 'حمض الأسيتيك', width: 'auto' } },
    { type: 'callout', attrs: { tone: 'note' }, content: [{ type: 'diagram', attrs: { diagramId: 6, version: 1, alt: 'رسم', width: 100 } }] },
  ],
};

describe('the mapper (lrn-doc-mapper.ts): callout, diagram, molecule', () => {
  it('round-trips; the result is valid with the editor\'s nodes and refused by P1\'s schema', () => {
    expect(toLrnDoc(fromLrnDoc(DOC))).toEqual(DOC);
    expect(checkLrnDoc(DOC, 'lessonBody', { nodes: lrnEditorNodesFor('lessonBody') }).ok).toBe(true);
    expect(checkLrnDoc(DOC, 'lessonBody').ok).toBe(false);
    expect(lrnEditorNodesFor('choice')).toEqual(['blank', 'diagram', 'molecule']);
    expect(lrnEditorNodesFor('essay')).toEqual([]);
    // p9b-int: the editor's list equals the API's (quiz2's blank + depth's nodes), a blank valid in a stem only
    const cloze = { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x ' }, { type: 'blank', attrs: { id: 'b1' } }] }] };
    expect(checkLrnDoc(cloze, 'stem', { nodes: lrnEditorNodesFor('stem') }).ok).toBe(true);
    expect(checkLrnDoc(cloze, 'choice', { nodes: lrnEditorNodesFor('choice') }).ok).toBe(false);
  });

  it('canonical JSON: the document a save answers (jsonb\'s key order) equals the one the editor sent; a real change does not', () => {
    const sent = JSON.parse(JSON.stringify(DOC)) as LrnDoc;
    // what Postgres jsonb gives back: shorter keys first, then by bytes
    const reorder = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reorder);
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return Object.fromEntries(Object.keys(o).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, reorder(o[k])]));
      }
      return v;
    };
    const back = reorder(sent);
    expect(JSON.stringify(back)).not.toBe(JSON.stringify(sent));
    expect(canonicalDocJson(back)).toBe(canonicalDocJson(sent));
    expect(canonicalDocJson({ ...sent, content: sent.content.slice(1) })).not.toBe(canonicalDocJson(sent));
    expect(canonicalDocJson(null)).toBe('null');
  });

  it('a callout inside a callout (directly, in a list, in a quote) is unwrapped; its blocks stay', () => {
    const report: LrnDropReport = [];
    const out = toLrnDoc({
      type: 'doc', content: [{
        type: 'callout', attrs: { tone: 'tip' }, content: [
          { type: 'callout', attrs: { tone: 'warning' }, content: [para('داخلي')] },
          { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'callout', attrs: { tone: 'note' }, content: [para('في قائمة')] }] }] },
          { type: 'blockquote', content: [{ type: 'callout', content: [para('في اقتباس')] }] },
        ],
      }],
    }, report);
    expect(out.content).toEqual([{
      type: 'callout', attrs: { tone: 'tip' }, content: [
        para('داخلي'),
        { type: 'bulletList', content: [{ type: 'listItem', content: [para('في قائمة')] }] },
        { type: 'blockquote', content: [para('في اقتباس')] },
      ],
    }]);
    expect(report).toContain('node:callout');
    expect(checkLrnDoc(out, 'lessonBody', { nodes: ['callout'] }).ok).toBe(true);
  });

  it('an unknown tone reads as note; an empty callout keeps a paragraph; diagrams / molecules without their ids are dropped', () => {
    const report: LrnDropReport = [];
    const out = toLrnDoc({
      type: 'doc', content: [
        { type: 'callout', attrs: { tone: 'danger' }, content: [] },
        { type: 'diagram', attrs: { diagramId: null, version: 1, alt: 'x' } },
        { type: 'diagram', attrs: { diagramId: 3, version: 0, alt: 'x' } },
        { type: 'molecule', attrs: { smiles: '<script>', mediaId: 4, alt: 'x' } },
        { type: 'molecule', attrs: { smiles: 'CCO', mediaId: 'x', alt: 'x' } },
        { type: 'diagram', attrs: { diagramId: 3, version: 1, alt: '  رسم  ', width: 33 } },
      ],
    }, report);
    expect(out.content).toEqual([
      { type: 'callout', attrs: { tone: 'note' }, content: [{ type: 'paragraph' }] },
      { type: 'diagram', attrs: { diagramId: 3, version: 1, alt: 'رسم', width: 100 } },
    ]);
    expect(report).toEqual(expect.arrayContaining(['node:diagram', 'node:molecule']));
  });
});

describe('the diagram editor\'s model (diagram-model.ts)', () => {
  const W = 800;
  const H = 500;

  it('starts, drags and keeps a shape on the canvas; a click without a drag draws nothing', () => {
    expect(clampPt([-5, 900.456], W, H)).toEqual([0, 500]);
    const a = startShape('arrow', [10, 10], { ...DEFAULT_STYLE, color: 'red', dash: true })!;
    expect(a).toEqual({ kind: 'arrow', from: [10, 10], to: [10, 10], color: 'red', stroke: 3, dash: true });
    expect(isDrawn(a)).toBe(false);
    const b = dragShape(a, [10, 10], [200, 120]);
    expect(isDrawn(b)).toBe(true);
    const r = dragShape(startShape('rect', [100, 100], DEFAULT_STYLE)!, [100, 100], [40, 60]);
    expect(r).toMatchObject({ at: [40, 60], size: [60, 40] });
    expect(startShape('label', [1, 1], DEFAULT_STYLE)).toBeNull();
    expect(startShape('label', [1, 1], { ...DEFAULT_STYLE, labelText: '  القوة  ' })).toMatchObject({ kind: 'label', text: 'القوة', anchor: 'middle' });
    expect(startShape('circuit', [50, 50], { ...DEFAULT_STYLE, symbol: 'bulb', symbolLabel: 'م' })).toEqual({ kind: 'circuit', symbol: 'bulb', at: [50, 50], rotate: 0, color: 'ink', label: 'م' });
    let f = startShape('freehand', [0, 0], DEFAULT_STYLE)!;
    for (let i = 1; i < 3000; i++) f = dragShape(f, [0, 0], [i % 400, (i * 7) % 300]);
    expect(f.kind === 'freehand' && f.points.length).toBe(LRN_DIAGRAM_LIMITS.freehandPointsMax);
  });

  it('moves a shape, every point clamped (a box keeps its size inside the canvas); restyles only what a kind has', () => {
    expect(moveShape({ kind: 'line', from: [10, 10], to: [790, 20], color: 'ink', stroke: 2 }, 50, 0, W, H)).toMatchObject({ from: [60, 10], to: [800, 20] });
    expect(moveShape({ kind: 'rect', at: [700, 400], size: [80, 80], color: 'ink', stroke: 2, fill: null }, 100, 100, W, H)).toMatchObject({ at: [720, 420] });
    expect(restyle({ kind: 'label', at: [1, 1], text: 'a', color: 'ink', size: 'sm', anchor: 'middle' }, { color: 'blue', stroke: 8, labelSize: 'lg' }))
      .toEqual({ kind: 'label', at: [1, 1], text: 'a', color: 'blue', size: 'lg', anchor: 'middle' });
    expect(restyle({ kind: 'arrow', from: [0, 0], to: [5, 5], color: 'ink', stroke: 2, dash: true }, { dash: false })).toEqual({ kind: 'arrow', from: [0, 0], to: [5, 5], color: 'ink', stroke: 2 });
    expect(restyle({ kind: 'rect', at: [0, 0], size: [5, 5], color: 'ink', stroke: 2, fill: null }, { fill: true, color: 'green' })).toMatchObject({ fill: 'green', color: 'green' });
  });

  it('the history, a background\'s canvas, the save\'s check', () => {
    const h = new DiagramHistory();
    const s1 = [{ kind: 'line', from: [0, 0], to: [5, 5], color: 'ink', stroke: 2 }] as never[];
    h.push([]);
    expect(h.undo(s1)).toEqual([]);
    expect(h.redo([])).toEqual(s1);
    expect(h.canRedo).toBe(false);
    expect(canvasForPicture(1600, 900)).toEqual({ width: 1280, height: 720 });
    expect(canvasForPicture(300, 6000)).toEqual({ width: 300, height: 4096 });
    expect(newDiagramSpec()).toEqual({ v: 1, width: 800, height: 500, background: null, shapes: [] });
    expect(diagramToSave(newDiagramSpec()).ok).toBe(true);
    const bad = diagramToSave({ ...newDiagramSpec(), shapes: [{ kind: 'label', at: [1, 1], text: ' ', color: 'ink', size: 'sm', anchor: 'start' }] });
    expect(bad.ok).toBe(false);
  });
});
