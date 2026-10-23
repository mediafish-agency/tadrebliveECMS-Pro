/**
 * L-D — molecules (learning/diagrams/molecule-svg.ts; docs/PHASE9-LMS-PLAN.md §7.7, §11.2): OpenChemLib 9.25.1 in Node.
 *  1. a SMILES / a molfile → the canonical isomeric SMILES (the node's alphabet) and an SVG written again from the
 *     whitelist (no style, class, id, event attribute, URL, script; OpenChemLib's hit areas dropped);
 *  2. a molfile's own texts (atom aliases, custom labels, the header lines) never reach the drawing: it is drawn again
 *     from the canonical SMILES;
 *  3. what cannot be read: unreadable, empty, too many atoms, off the alphabet → a reason, never an SVG;
 *  4. the sanitizer against hostile SVG (script, foreignObject, style with url(), event handlers, href / xlink:href,
 *     entities, CDATA, comments, nested svg, unquoted attributes, a malformed tree) — nothing of it survives;
 *  5. Phase 9b security review #1 — OpenChemLib off the event loop: the review's «star» SMILES (one atom closing n
 *     rings: 20 → 1.8 s, 36 → 20 s, 99 → minutes of coordinate work on the API's thread) and a star molfile answer a
 *     refusal at once; a structure inside every limit that still grinds is stopped at the worker's time limit (the
 *     worker terminated, the event loop never blocked: its delay measured), and the next structure draws on a fresh
 *     worker; a full queue answers `busy`; the graph limits on the text (ring-closure labels, V2000 / V3000 molfiles);
 *     and a corpus of real structures renders EXACTLY as before the change (the SVGs' hashes recorded on
 *     b3ccb72b, when OpenChemLib ran on the main thread).
 */
import { createHash } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { afterAll, describe, expect, it } from 'vitest';
import { LRN_DOC_LIMITS } from '@ecms/shared';
import { LRN_SMILES_RE, precheckMolecule, renderMolecule, sanitizeMoleculeSvg } from '../../src/learning/diagrams/molecule-svg.js';
import { MOLECULE_GRAPH_LIMITS, graphProblem, molfileGraph, smilesRingClosures } from '../../src/learning/diagrams/molecule-ocl.js';
import { MoleculeRunner, moleculeRunner } from '../../src/learning/diagrams/molecule-runner.js';

afterAll(() => moleculeRunner.stop());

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
      [{ molfile: 'not a molfile at all' }, 'unreadable'],
      [{ molfile: ['', '', '', '  0  0  0  0  0  0  0  0  0  0999 V2000', 'M  END'].join('\n') }, 'empty'],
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

/* ------------------------------------------------------------------ security review #1 */

const tag = (i: number): string => (i < 10 ? String(i) : `%${i}`);
/** The review's «star» SMILES: C1C2…Cn then one C closing every ring (its last atom has n + 1 neighbours). */
const star = (n: number): string => {
  let s = '';
  for (let i = 1; i <= n; i++) s += `C${tag(i)}`;
  s += 'C';
  for (let i = 1; i <= n; i++) s += tag(i);
  return s;
};
/** 20 atoms, 25 rings, no atom with more than 8 neighbours: inside every limit, yet seconds of coordinate work. */
const DENSE = 'C(C1234)C56(C78C9C5C5C%10%11)(C%12%13(C%14%15)C%10(C%10%16)C%17%18%19)C17%1217C29%172C35%11%10C4%13%16C8%14%183C6%15%191C723';
/** A V2000 molfile of a star: atom 1 bonded to every other atom (no coordinates: OpenChemLib would invent them). */
const starMolfile = (n: number): string => [
  '', '  star', '', `${String(n + 1).padStart(3)}${String(n).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`,
  ...Array.from({ length: n + 1 }, () => '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0'),
  ...Array.from({ length: n }, (_, i) => `${'1'.padStart(3)}${String(i + 2).padStart(3)}  1  0  0  0  0`),
  'M  END',
].join('\n');

/** The SVGs of b3ccb72b (OpenChemLib on the main thread), as `<smiles> <w>x<h> <sha256 of the svg, 16>`. */
const BEFORE: Record<string, [{ smiles?: string; molfile?: string }, string]> = {
  ethanol: [{ smiles: 'CCO' }, 'CCO 87x48 a31cdf06b18258ae'],
  benzoic: [{ smiles: 'OC(=O)c1ccccc1' }, 'OC(c1ccccc1)=O 93x120 44c8a8adb21e7351'],
  aspirin: [{ smiles: 'CC(=O)Oc1ccccc1C(=O)O' }, 'CC(Oc1ccccc1C(O)=O)=O 118x151 08fce4e4481b4a73'],
  caffeine: [{ smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C' }, 'C[n]1c(C(N(C)C(N2C)=O)=O)c2nc1 148x125 8a43be08b62a1c17'],
  glucose: [{ smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O' }, 'OC[C@H]([C@H]([C@@H]([C@H]1O)O)O)OC1O 166x139 cce372a81757944d'],
  taxol: [{ smiles: 'CC1=C2[C@@]([C@]([C@H]([C@@H]3[C@]4([C@H](OC4)C[C@@H]([C@]3(C(=O)[C@@H]2OC(=O)C)C)O)OC(=O)C)OC(=O)c5ccccc5)(C[C@@H]1OC(=O)[C@H](O)[C@@H](NC(=O)c6ccccc6)c7ccccc7)O)(C)C' },
    'CC(C)([C@@](C1)([C@H]([C@H]([C@]2([C@@H](C[C@@H]3O)OC2)OC(C)=O)[C@]3(C)C([C@@H]2OC(C)=O)=O)OC(c3ccccc3)=O)O)C2=C(C)[C@H]1OC([C@@H]([C@H](c1ccccc1)NC(c1ccccc1)=O)O)=O 289x323 fe242257885b283c'],
  c60: [{ smiles: 'C12=C3C4=C5C6=C1C7=C8C9=C1C%10=C%11C(=C29)C3=C2C3=C4C4=C5C5=C9C6=C7C6=C7C8=C1C1=C8C%10=C%10C%11=C2C2=C3C3=C4C4=C5C5=C%11C%12=C(C6=C95)C7=C1C1=C%12C5=C%11C4=C3C3=C5C(=C81)C%10=C23' },
    'c(c1c(c2c34)c5c6c7c1c1c(c8c9%10)c%11c77)(c3c3%12)c1c9c3C1=C%10C3=C9C8=C%11C8=C%10C7=C6C6=C7C5=C2C2=C5C4=C%12C4=C1c1c3c3c9c8c8c%10c6c6c7c2c2c5c4c1c1c3c8c6c21 167x186 bab498756c589a61'],
  cubane: [{ smiles: 'C12C3C4C1C5C2C3C45' }, 'C12C3C4C5C3C1C5C24 68x70 19d7c3083633d55d'],
  cholesterol: [{ smiles: 'C[C@H](CCCC(C)C)[C@H]1CC[C@@H]2[C@@]1(CC[C@H]3[C@H]2CC=C4[C@@]3(CC[C@@H](C4)O)C)C' },
    'CC(C)CCC[C@@H](C)[C@@H](CC1)[C@@](C)(CC2)[C@@H]1[C@H]1[C@H]2[C@@](C)(CC[C@@H](C2)O)C2=CC1 218x233 2ca593e73cbe47fb'],
  salt: [{ smiles: '[Na+].[Cl-]' }, '[Na+].[Cl-] 90x43 aae2613caf0af7e0'],
  ferrocyanide: [{ smiles: '[Fe-4](C#N)(C#N)(C#N)(C#N)(C#N)C#N' }, 'N#C[Fe-4](C#N)(C#N)(C#N)(C#N)C#N 124x139 e593cd769bdd85c8'],
  sulfate: [{ smiles: 'OS(=O)(=O)O' }, 'OS(O)(=O)=O 93x91 4e9d6339340f746c'],
  chain250: [{ smiles: 'C'.repeat(250) }, `${'C'.repeat(250)} 504x26 f81d6c64ea922e6d`],
  ethylene: [{ smiles: 'C=C' }, 'C=C 50x41 65264bc6b5e95420'],
  acetylene: [{ smiles: 'C#C' }, 'C#C 50x41 d8ee7d2cddfcd659'],
  ammonium: [{ smiles: '[NH4+]' }, '[NH4+] 62x45 b2ce9b316da92b14'],
  molEthanol: [{ molfile: ['', '  OCL', '', '  3  2  0  0  0  0  0  0  0  0999 V2000', '    1.7321   -0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
    '    0.8660    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0', '    0.0000   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0',
    '  1  2  1  0  0  0  0', '  2  3  1  0  0  0  0', 'M  END'].join('\n') }, 'CCO 87x48 a31cdf06b18258ae'],
};
const sig = (r: Awaited<ReturnType<typeof renderMolecule>>): string =>
  (r.ok ? `${r.smiles} ${r.width}x${r.height} ${createHash('sha256').update(r.svg).digest('hex').slice(0, 16)}` : `ERR ${r.reason}`);

describe('security review #1: the graph limits on the text', () => {
  it('ring-closure labels: bracket atoms are not rings; %nn and %(nnn) are one label; each closure is written twice', () => {
    expect(smilesRingClosures('CCO')).toBe(0);
    expect(smilesRingClosures('c1ccccc1')).toBe(1);
    expect(smilesRingClosures('[13CH3][NH4+].[Fe+3]')).toBe(0);
    expect(smilesRingClosures('C%10CCCC%10C%(123)CC%(123)')).toBe(2);
    expect(smilesRingClosures(star(36))).toBe(36);
    expect(smilesRingClosures(BEFORE['c60']![0].smiles!)).toBe(31);
  });

  it('graphProblem: atoms, bonds, neighbours, rings (bonds − atoms + fragments)', () => {
    const chain = (n: number) => Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as const);
    expect(graphProblem({ atoms: 250, bonds: chain(250) })).toBeNull();
    expect(graphProblem({ atoms: 251, bonds: chain(251) })).toBe('too_large');
    expect(graphProblem({ atoms: 10, bonds: [], bondCount: 301 })).toBe('too_many_bonds');
    expect(graphProblem({ atoms: 10, bonds: Array.from({ length: 9 }, (_, i) => [0, i + 1] as const) })).toBe('too_many_neighbours');
    expect(graphProblem({ atoms: 9, bonds: Array.from({ length: 8 }, (_, i) => [0, i + 1] as const) })).toBeNull();
    // a ring per extra bond; two separate fragments with one ring each = 2
    const ring = (from: number, n: number) => [...Array.from({ length: n - 1 }, (_, i) => [from + i, from + i + 1] as const), [from + n - 1, from] as const];
    expect(graphProblem({ atoms: 12, bonds: [...ring(0, 6), ...ring(6, 6)] })).toBeNull();
    const ladder = Array.from({ length: 40 }, (_, i) => [[2 * i, 2 * i + 1], [2 * i, 2 * i + 2], [2 * i + 1, 2 * i + 3]] as const).flat();
    expect(graphProblem({ atoms: 82, bonds: ladder.slice(0, 3 * MOLECULE_GRAPH_LIMITS.ringsMax) })).toBeNull();
    expect(graphProblem({ atoms: 82, bonds: [...ladder, [80, 81]] })).toBe('too_many_rings');
  });

  it('molfiles: V2000 and V3000 read like OpenChemLib reads them; the star molfile is refused before OpenChemLib', () => {
    expect(molfileGraph(BEFORE['molEthanol']![0].molfile!)).toEqual({ atoms: 3, bonds: [[1, 2], [2, 3]] });
    const v3000 = ['', '  OCL', '', '  0  0  0     0  0            999 V3000', 'M  V30 BEGIN CTAB', 'M  V30 COUNTS 3 2 0 0 0', 'M  V30 BEGIN ATOM',
      'M  V30 1 C 1.7321 -0.5 0 0', 'M  V30 2 C 0.866 0 0 0', 'M  V30 3 O 0 -0.5 0 0', 'M  V30 END ATOM', 'M  V30 BEGIN BOND', 'M  V30 1 1 1 -', 'M  V30 2',
      'M  V30 2 1 2 3', 'M  V30 END BOND', 'M  V30 END CTAB', 'M  END'].join('\n');
    expect(molfileGraph(v3000)).toEqual({ atoms: 3, bonds: [[1, 2], [2, 3]], bondCount: 2 });
    expect(molfileGraph('not a molfile')).toBeNull();
    expect(molfileGraph(['', '', '', 'x  2  0', 'M  END'].join('\n'))).toBeNull();
    expect(precheckMolecule({ molfile: starMolfile(24) })).toEqual({ ok: false, reason: 'too_many_neighbours' });
    expect(precheckMolecule({ molfile: starMolfile(300) })).toEqual({ ok: false, reason: 'too_large' });
    expect(precheckMolecule({ molfile: ['', '', '', 'M  V30 COUNTS', 'M  V30 COUNTS 3 999999999 0 0 0'].join('\n').replace('M  V30 COUNTS\n', '  0  0  0     0  0            999 V3000\n') })).toEqual({ ok: false, reason: 'too_many_bonds' });
    // a SMILES with more ring closures than allowed: refused on its text
    expect(precheckMolecule({ smiles: star(36) })).toEqual({ ok: false, reason: 'too_many_rings' });
    expect(precheckMolecule({ smiles: star(99).slice(0, LRN_DOC_LIMITS.smilesMax) }).ok).toBe(false);
  });
});

describe('security review #1: OpenChemLib in the molecule worker', () => {
  it('the review\'s star SMILES and a star molfile answer a refusal at once (never seconds of coordinate work)', async () => {
    await renderMolecule({ smiles: 'CCO' }); // the worker started and OpenChemLib loaded: what follows is the job only
    for (const [input, reason] of [
      [{ smiles: star(20) }, 'too_many_neighbours'], [{ smiles: star(24) }, 'too_many_neighbours'], [{ smiles: star(36) }, 'too_many_rings'],
      [{ smiles: star(99).slice(0, LRN_DOC_LIMITS.smilesMax) }, 'too_many_rings'], [{ molfile: starMolfile(24) }, 'too_many_neighbours'],
      [{ smiles: `${'C1'.repeat(1)}${'C'.repeat(240)}1.${'C'.repeat(20)}` }, 'too_large'],
    ] as const) {
      const t = performance.now();
      const r = await renderMolecule(input);
      const ms = performance.now() - t;
      expect(r, JSON.stringify(input).slice(0, 40)).toEqual({ ok: false, reason });
      expect(ms, `${JSON.stringify(input).slice(0, 40)} took ${Math.round(ms)} ms`).toBeLessThan(500);
    }
  });

  it('a structure that grinds is stopped at the time limit: the worker terminated, the event loop free, the next one draws', async () => {
    const runner = new MoleculeRunner({ timeoutMs: 400 });
    try {
      expect(sig(await renderMolecule({ smiles: 'CCO' }, runner))).toBe(BEFORE['ethanol']![1]);
      expect(runner.alive).toBe(true);
      const delay = monitorEventLoopDelay({ resolution: 10 });
      delay.enable();
      // a timer that must keep firing while OpenChemLib works (the API answering other requests)
      let ticks = 0;
      const tick = setInterval(() => ticks++, 20);
      const t = performance.now();
      const r = await renderMolecule({ smiles: DENSE }, runner);
      const ms = performance.now() - t;
      clearInterval(tick);
      delay.disable();
      expect(r).toEqual({ ok: false, reason: 'too_complex' });
      expect(ms).toBeGreaterThanOrEqual(390);
      expect(ms).toBeLessThan(1500);
      expect(runner.stats.timeouts).toBe(1);
      expect(runner.alive).toBe(false);
      // the event loop was never held: its worst delay stays far below the job's time (OpenChemLib blocked it for seconds before)
      expect(delay.max / 1e6, `event loop delay max ${Math.round(delay.max / 1e6)} ms`).toBeLessThan(100);
      expect(ticks).toBeGreaterThanOrEqual(Math.floor(ms / 20) - 5);
      // the next structure: a fresh worker, the same drawing as before
      expect(sig(await renderMolecule({ smiles: 'OC(=O)c1ccccc1' }, runner))).toBe(BEFORE['benzoic']![1]);
      expect(runner.stats.started).toBe(2);
    } finally {
      await runner.stop();
    }
  });

  it('one job at a time: a full queue answers busy; the queued ones all draw', async () => {
    const runner = new MoleculeRunner({ timeoutMs: 400, queueMax: 2 });
    try {
      const all = [runner.run(precheck(DENSE)), runner.run(precheck('CCO')), runner.run(precheck('C=C')), runner.run(precheck('C#C'))];
      const out = await Promise.all(all);
      expect(out.map((o) => o.kind)).toEqual(['timeout', 'done', 'done', 'busy']);
    } finally {
      await runner.stop();
    }
  });

  it('every structure of the corpus renders exactly as before the change (OpenChemLib on the main thread, b3ccb72b)', async () => {
    for (const [name, [input, before]] of Object.entries(BEFORE)) {
      const r = await renderMolecule(input);
      // taxol: OpenChemLib's coordinate inventor lays its fused rings out differently from one call to the next (the
      // same on the main thread before the change: 3–4 layouts in 6 calls) — its canonical SMILES is what stays
      if (name === 'taxol') expect(r.ok && r.smiles, name).toBe(before.split(' ')[0]);
      else expect(sig(r), name).toBe(before);
    }
  });
});

function precheck(smiles: string) {
  const p = precheckMolecule({ smiles });
  if (!p.ok) throw new Error(p.reason);
  return p.job;
}
