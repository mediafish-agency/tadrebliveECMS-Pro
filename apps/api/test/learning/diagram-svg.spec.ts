/**
 * L-D — the server's SVG of a diagram (learning/diagrams/diagram-svg.ts; docs/PHASE9-LMS-PLAN.md §7.7, §11.2):
 *  1. every shape kind renders to the reviewed SVG (diagram-svg.snap.svg — review a change of it line by line);
 *  2. a hostile spec (markup, quotes, entities, bidi overrides and controls in every text; the maximum sizes) yields an
 *     SVG with no element or attribute an attacker chose: only the renderer's own elements, colours from the fixed
 *     palette, no `href`, `style`, `on…`, script, foreignObject or URL;
 *  3. the spec is validated again (an unknown shape, key or colour, a CSS colour string → a throw, never an SVG);
 *  4. the editor's copy of the geometry (apps/web/…/learning-editor/diagram/diagram-geometry.ts) is THIS file's code
 *     below the marker, byte for byte — what a teacher draws is what the server renders;
 *  5. labels follow their first strong character (Arabic → direction="rtl").
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LRN_CIRCUIT_SYMBOLS, LRN_DIAGRAM_COLORS, LRN_DIAGRAM_COLOR_HEX, LRN_DIAGRAM_LIMITS, checkLrnDiagram, type LrnDiagramSpec } from '@ecms/shared';
import { renderLrnDiagramSvg } from '../../src/learning/diagrams/diagram-svg.js';
import { CIRCUIT_GLYPHS, cleanLabel, diagramUnit, fmt, lineGeometry, shapeBounds, textDirection } from '../../src/learning/diagrams/diagram-geometry.js';

const ALL: LrnDiagramSpec = {
  v: 1, width: 800, height: 500, background: null,
  shapes: [
    { kind: 'line', from: [10, 10], to: [200, 10], color: 'ink', stroke: 2 },
    { kind: 'line', from: [10, 30], to: [200, 30], color: 'gray', stroke: 1, dash: true },
    { kind: 'arrow', from: [10, 60], to: [200, 120], color: 'red', stroke: 3 },
    { kind: 'double_arrow', from: [220, 60], to: [420, 60], color: 'blue', stroke: 2 },
    { kind: 'rect', at: [40, 150], size: [120, 80], color: 'green', stroke: 2, fill: 'green' },
    { kind: 'ellipse', at: [200, 150], size: [120, 80], color: 'purple', stroke: 5, fill: null },
    { kind: 'rect', at: [340, 150], size: [60, 40], color: 'ink', stroke: 1, fill: 'white' },
    { kind: 'label', at: [400, 300], text: 'القوة F = ma', color: 'ink', size: 'md', anchor: 'middle' },
    { kind: 'label', at: [20, 300], text: 'Force', color: 'orange', size: 'lg', anchor: 'start' },
    { kind: 'freehand', points: [[500, 300], [510, 305], [530, 320], [560, 330], [600, 335]], color: 'red', stroke: 3 },
    ...LRN_CIRCUIT_SYMBOLS.map((symbol, i) => ({
      kind: 'circuit' as const, symbol, at: [60 + (i % 8) * 90, 400 + Math.floor(i / 8) * 60] as [number, number], rotate: ([0, 90, 180, 270] as const)[i % 4]!,
      color: 'ink' as const, ...(i % 3 === 0 ? { label: i % 2 ? 'R1' : 'م ١' } : {}),
    })),
  ],
};

const HOSTILE: LrnDiagramSpec = {
  v: 1, width: 400, height: 300, background: { mediaId: 7 },
  shapes: [
    { kind: 'label', at: [10, 20], text: '</text><script>alert(1)</script><text>', color: 'red', size: 'sm', anchor: 'start' },
    { kind: 'label', at: [10, 40], text: '"><svg onload=alert(2)> & \'x\' &amp; &#60;', color: 'ink', size: 'md', anchor: 'end' },
    { kind: 'label', at: [10, 60], text: '‮عكس‬⁦x⁩\u0000\u0007 <foreignObject>', color: 'ink', size: 'lg', anchor: 'middle' },
    { kind: 'circuit', symbol: 'resistor', at: [100, 100], rotate: 90, color: 'blue', label: '<a href="javascript:x">R</a>' },
    { kind: 'label', at: [10, 80], text: 'أ'.repeat(LRN_DIAGRAM_LIMITS.textMax), color: 'white', size: 'sm', anchor: 'start' },
  ],
};

describe('renderLrnDiagramSvg', () => {
  it('every shape kind and every circuit symbol: the reviewed SVG', async () => {
    expect(checkLrnDiagram(ALL).ok).toBe(true);
    const svg = renderLrnDiagramSvg(ALL);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500" font-family=')).toBe(true);
    // a plain canvas is white; a background diagram is transparent (the renderers lay it over the picture)
    expect(svg).toContain('<rect width="800" height="500" fill="#ffffff"/>');
    expect(renderLrnDiagramSvg({ ...ALL, background: { mediaId: 3 } })).not.toContain('<rect width="800" height="500"');
    await expect(svg.replace(/></g, '>\n<')).toMatchFileSnapshot('./diagram-svg.snap.svg');
  });

  it('a hostile spec: only the renderer\'s own elements and attributes, every text escaped, no control or bidi override', () => {
    expect(checkLrnDiagram(HOSTILE).ok).toBe(true);
    const svg = renderLrnDiagramSvg(HOSTILE);
    const tags = [...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]);
    expect([...new Set(tags)].sort()).toEqual(['g', 'path', 'svg', 'text']);
    for (const tag of svg.match(/<[a-zA-Z][^>]*>/g) ?? []) {
      const names = [...tag.replace(/"[^"]*"/g, '""').matchAll(/\s([a-zA-Z:-]+)=/g)].map((m) => m[1]!);
      for (const n of names) {
        expect(['xmlns', 'width', 'height', 'viewBox', 'font-family', 'x', 'y', 'dy', 'font-size', 'font-weight', 'fill', 'text-anchor', 'direction', 'unicode-bidi', 'transform', 'stroke',
          'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd'], `${n} in ${tag}`).toContain(n);
      }
    }
    expect(svg).not.toMatch(/<script|<foreignObject|<a[\s>]|<svg onload/i);
    // the markup alone (texts cut out): no link, style or script scheme anywhere in a tag
    const markup = svg.replace(/>[^<]*</g, '><');
    expect(markup).not.toMatch(/href|style|javascript:|url\(/i);
    expect(svg).toContain('&lt;/text&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;text&gt;');
    expect(svg).toContain('&quot;&gt;&lt;svg onload=alert(2)&gt; &amp; &#39;x&#39; &amp;amp; &amp;#60;');
    expect(svg).toContain('&lt;a href=&quot;javascript:x&quot;&gt;R&lt;/a&gt;');
    expect(svg).not.toMatch(/[\u0000-\u0008‪-‮⁦-⁩]/);
    expect(svg).toContain('>عكسx &lt;foreignObject&gt;</text>');
    // colours: the palette's fixed hex values only
    const colours = new Set([...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]!));
    for (const c of colours) expect(['none', ...LRN_DIAGRAM_COLORS.map((n) => LRN_DIAGRAM_COLOR_HEX[n])]).toContain(c);
  });

  it('the spec is validated again: an invalid one throws, never renders', () => {
    const bad: unknown[] = [
      { ...ALL, shapes: [{ kind: 'image', at: [0, 0], href: 'https://evil.example/x.png' }] },
      { ...ALL, shapes: [{ kind: 'line', from: [0, 0], to: [1, 1], color: 'url(#x)', stroke: 2 }] },
      { ...ALL, shapes: [{ kind: 'line', from: [0, 0], to: [1, 1], color: '#ff0000', stroke: 2 }] },
      { ...ALL, shapes: [{ kind: 'line', from: [0, 0], to: [1, 1], color: 'red', stroke: 2, style: 'x' }] },
      { ...ALL, shapes: [{ kind: 'line', from: [0, Number.NaN], to: [1, 1], color: 'red', stroke: 2 }] },
      { ...ALL, shapes: [{ kind: 'line', from: [0, 1e9], to: [1, 1], color: 'red', stroke: 2 }] },
      { ...ALL, width: 10 },
      { ...ALL, v: 2 },
      { ...ALL, extra: 1 },
      { ...ALL, background: { mediaId: 1, url: 'https://evil.example' } },
      { ...ALL, shapes: [{ kind: 'label', at: [0, 0], text: 'x'.repeat(201), color: 'red', size: 'sm', anchor: 'start' }] },
      { ...ALL, shapes: Array.from({ length: 301 }, () => ({ kind: 'line', from: [0, 0], to: [1, 1], color: 'red', stroke: 2 })) },
    ];
    for (const b of bad) expect(() => renderLrnDiagramSvg(b as LrnDiagramSpec), JSON.stringify(b).slice(0, 120)).toThrow();
  });

  it('the editor\'s geometry is this file\'s code below the marker, byte for byte', () => {
    const marker = '// ---- the shared code (identical in the web copy below this line) ----';
    const api = readFileSync(fileURLToPath(new URL('../../src/learning/diagrams/diagram-geometry.ts', import.meta.url)), 'utf8');
    const web = readFileSync(fileURLToPath(new URL('../../../web/src/app/shared/learning-editor/diagram/diagram-geometry.ts', import.meta.url)), 'utf8');
    expect(api).toContain(marker);
    expect(web.slice(web.indexOf(marker))).toBe(api.slice(api.indexOf(marker)));
  });
});

describe('the geometry', () => {
  it('numbers: two decimals, never an exponent or -0', () => {
    expect([fmt(1.005), fmt(-0.001), fmt(1e-9), fmt(4096), fmt(12.3456), fmt(Number.NaN), fmt(Infinity)]).toEqual(['1', '0', '0', '4096', '12.35', '0', '0']);
  });

  it('the unit grows with the canvas; arrows end in their heads; a zero-length arrow has none', () => {
    expect(diagramUnit(800, 500)).toBe(1.25);
    expect(diagramUnit(200, 100)).toBe(1);
    const a = lineGeometry({ kind: 'arrow', from: [0, 0], to: [100, 0], stroke: 2 }, 1);
    expect(a.heads).toHaveLength(1);
    expect(a.to[0]).toBeLessThan(100);
    expect(lineGeometry({ kind: 'double_arrow', from: [0, 0], to: [100, 0], stroke: 2 }, 1).heads).toHaveLength(2);
    expect(lineGeometry({ kind: 'arrow', from: [5, 5], to: [5, 5], stroke: 2 }, 1).heads).toEqual([]);
  });

  it('labels: the first strong character decides; controls and overrides are dropped', () => {
    expect(textDirection('القوة F')).toBe('rtl');
    expect(textDirection('F القوة')).toBe('ltr');
    expect(textDirection('12 ٣')).toBe('ltr');
    expect(cleanLabel('‮abc‬\u0000 ')).toBe('abc');
    expect(shapeBounds({ kind: 'label', at: [100, 50], text: 'abc', color: 'ink', size: 'md', anchor: 'start' }, 800, 500).x).toBe(100);
    expect(shapeBounds({ kind: 'label', at: [100, 50], text: 'أبج', color: 'ink', size: 'md', anchor: 'start' }, 800, 500).x).toBeLessThan(100);
  });

  it('circuit glyphs: one per symbol, fixed path letters and numbers only', () => {
    expect(Object.keys(CIRCUIT_GLYPHS).sort()).toEqual([...LRN_CIRCUIT_SYMBOLS].sort());
    for (const g of Object.values(CIRCUIT_GLYPHS)) for (const d of [...g.d, ...(g.filled ?? [])]) expect(d).toMatch(/^[MLHVAZ0-9.\- ]+$/);
  });
});
