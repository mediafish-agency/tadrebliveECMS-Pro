/**
 * L-D — molecules (learning/diagrams/molecule-svg.ts; docs/PHASE9-LMS-PLAN.md §7.7, §11.2): OpenChemLib 9.25.1 in Node.
 *  1. a SMILES / a molfile → the canonical isomeric SMILES (the node's alphabet) and an SVG written again from the
 *     whitelist (no style, class, id, event attribute, URL, script; OpenChemLib's hit areas dropped);
 *  2. a molfile's own texts (atom aliases, custom labels, the header lines) never reach the drawing: it is drawn again
 *     from the canonical SMILES;
 *  3. what cannot be read: unreadable, empty, too many atoms, off the alphabet → a reason, never an SVG;
 *  4. the sanitizer against hostile SVG (script, foreignObject, style with url(), event handlers, href / xlink:href,
 *     entities, CDATA, comments, nested svg, unquoted attributes, a malformed tree) — nothing of it survives.
 */
import { describe, expect, it } from 'vitest';
import { LRN_DOC_LIMITS } from '@ecms/shared';
import { LRN_SMILES_RE, renderMolecule, sanitizeMoleculeSvg } from '../../src/learning/diagrams/molecule-svg.js';

const ELEMENTS = ['svg', 'rect', 'line', 'polygon', 'polyline', 'circle', 'ellipse', 'path', 'text'];

function expectClean(svg: string): void {
  const tags = [...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]!);
  for (const t of tags) expect(ELEMENTS, t).toContain(t);
  const markup = svg.replace(/>[^<]*</g, '><');
  expect(markup).not.toMatch(/\s(?:on[a-z]+|style|class|id|href|xlink:href|src)\s*=/i);
  expect(markup).not.toMatch(/javascript:|url\(|<script|<foreignObject|<!\[CDATA|<!--/i);
}

describe('renderMolecule (OpenChemLib in Node)', () => {
  it('a SMILES → the canonical SMILES and a clean, cropped SVG', async () => {
    const r = await renderMolecule({ smiles: 'OC(=O)c1ccccc1' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.smiles).toMatch(LRN_SMILES_RE);
    expect(r.smiles.length).toBeLessThanOrEqual(LRN_DOC_LIMITS.smilesMax);
    expect(r.width).toBeGreaterThan(20);
    expect(r.height).toBeGreaterThan(20);
    expect(r.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+(\.\d+)?" height="\d+(\.\d+)?" viewBox="[-\d. ]+" font-family="Arial, Helvetica, sans-serif">/);
    expect(r.svg).toContain('<line ');
    expect(r.svg).toContain('>O</text>');
    expectClean(r.svg);
    // the same structure written differently → the same canonical SMILES (one row for both)
    const again = await renderMolecule({ smiles: 'c1ccccc1C(O)=O' });
    expect(again.ok && again.smiles).toBe(r.smiles);
    expect(again.ok && again.svg).toBe(r.svg);
  });

  it('a molfile → the same as its SMILES; its aliases and header lines never reach the drawing', async () => {
    const molfile = [
      '<script>alert(1)</script>', '  OCL <svg onload=alert(2)>', '"><img src=x onerror=alert(3)>',
      '  3  2  0  0  0  0  0  0  0  0999 V2000',
      '    1.7321   -0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '    0.8660    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '    0.0000   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0',
      '  1  2  1  0  0  0  0', '  2  3  1  0  0  0  0',
      'A    1', '<script>alert(4)</script>',
      'M  END',
    ].join('\n');
    const r = await renderMolecule({ molfile });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ethanol = await renderMolecule({ smiles: 'CCO' });
    expect(ethanol.ok && ethanol.smiles).toBe(r.smiles);
    expect(r.svg).not.toMatch(/script|alert|onload|onerror|img/i);
    expectClean(r.svg);
  });

  it('what cannot be read answers a reason, never an SVG', async () => {
    const cases: [Parameters<typeof renderMolecule>[0], string][] = [
      [{ smiles: '' }, 'smiles_syntax'],
      [{ smiles: '<script>' }, 'smiles_syntax'],
      [{ smiles: 'C'.repeat(LRN_DOC_LIMITS.smilesMax + 1) }, 'smiles_syntax'],
      [{ smiles: 'C1CC' }, 'unreadable'],
      [{ smiles: '[Xx]' }, 'unreadable'],
      [{ smiles: 'C'.repeat(300) }, 'too_large'],
      [{ molfile: '' }, 'molfile_size'],
      [{ molfile: 'not a molfile at all' }, 'empty'],
    ];
    for (const [input, reason] of cases) {
      const r = await renderMolecule(input);
      expect(r, JSON.stringify(input).slice(0, 60)).toEqual({ ok: false, reason });
    }
  });
});

describe('sanitizeMoleculeSvg', () => {
  const root = (inner: string) => `<svg id="m" xmlns="http://www.w3.org/2000/svg" version="1.1" width="100px" height="80px" viewBox="0 0 100 80">${inner}</svg>`;

  it('keeps the drawing: lines, polygons, texts (escaped), circles; drops OpenChemLib\'s style and hit areas', () => {
    const out = sanitizeMoleculeSvg(root(
      '<style> #m text {font-family: sans-serif;} </style>'
      + '<text x="10" y="20" stroke="none" font-size="14" fill="rgb(255,13,13)">O</text>'
      + '<line x1="1" y1="2" x2="3.5" y2="-4" stroke="rgb(0,0,0)" stroke-width="1.44" />'
      + '<polygon points="1,2 3,4 5,6" fill="rgb(0,0,0)" />'
      + '<circle cx="5" cy="5" r="2" fill="#000"/>'
      + '<line id="m:Bond:0" class="event" x1="1" y1="2" x2="3" y2="4" stroke-width="8" opacity="0" />',
    ));
    expect(out).not.toBeNull();
    expect(out!.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80" font-family="Arial, Helvetica, sans-serif">'
      + '<rect x="0" y="0" width="100" height="80" fill="#ffffff"/>'
      + '<text x="10" y="20" stroke="none" font-size="14" fill="rgb(255,13,13)">O</text>'
      + '<line x1="1" y1="2" x2="3.5" y2="-4" stroke="rgb(0,0,0)" stroke-width="1.44" stroke-linecap="round"/>'
      + '<polygon points="1,2 3,4 5,6" fill="rgb(0,0,0)" stroke-linejoin="round"/>'
      + '<circle cx="5" cy="5" r="2" fill="#000"/></svg>');
    expect(out!.width).toBe(100);
  });

  it('a hostile SVG: nothing of the attack survives', () => {
    const hostile = [
      '<script>alert(1)</script>',
      '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(2)></div></foreignObject>',
      '<style>@import url(https://evil.example/x.css); line { fill: url(javascript:alert(3)) }</style>',
      '<line x1="1" y1="1" x2="2" y2="2" onload="alert(4)" style="stroke:url(#x)" class="x" id="y" stroke="javascript:alert(5)" />',
      '<a href="javascript:alert(6)"><text x="1" y="1">click</text></a>',
      '<image xlink:href="https://evil.example/x.png" href="https://evil.example/y.png" />',
      '<use href="#m" />',
      '<text x="1" y="1">&lt;script&gt;alert(7)&lt;/script&gt;<tspan onclick="alert(8)">in</tspan></text>',
      '<text x="1e999" y="NaN" font-size="-3" fill="red; background:url(x)">C</text>',
      '<path d="M0 0 L1 1 url(x)" />',
      '<!-- <script>alert(9)</script> --><![CDATA[<script>alert(10)</script>]]>',
      '<svg><script>alert(11)</script></svg>',
      '<animate attributeName="href" to="javascript:alert(12)" />',
      '<set attributeName="onclick" to="alert(13)" />',
    ].join('');
    const out = sanitizeMoleculeSvg(root(hostile));
    expect(out).not.toBeNull();
    expectClean(out!.svg);
    expect(out!.svg).not.toMatch(/alert\(\d+\)<\/script|evil\.example|onerror|onclick|onload/);
    // the script-looking text is escaped text of a <text> (≤ 12 characters), never markup
    expect(out!.svg).toContain('<text x="1" y="1">&lt;script&gt;aler</text>');
    // a value off its pattern is dropped, not repaired
    expect(out!.svg).toContain('<text>C</text>');
    expect(out!.svg).not.toContain('<path');
  });

  it('refuses what is not one drawing: no root, a malformed tree, a huge or empty one', () => {
    expect(sanitizeMoleculeSvg('<line x1="1" y1="1" x2="2" y2="2"/>')).toBeNull();
    expect(sanitizeMoleculeSvg(root('<text x="1" y="1">C</line>'))).toBeNull();
    expect(sanitizeMoleculeSvg(root('<line x1="1" y1="1" x2="2" y2="2"/><g>'))).toBeNull();
    expect(sanitizeMoleculeSvg('<svg width="10" height="10" viewBox="0 0 10">' + '</svg>')).toBeNull();
    expect(sanitizeMoleculeSvg(root('<script>x</script>'))).toBeNull();
    expect(sanitizeMoleculeSvg(root('<line x1="1" y1="1" x2="2" y2="2"/>'.repeat(20_000)))).toBeNull();
  });
});
