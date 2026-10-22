/**
 * L-D — chemical structures (docs/PHASE9-LMS-PLAN.md §7.7 «OpenChemLib», §11.2): a SMILES or a molfile → OpenChemLib
 * 9.25.1 in Node → the CANONICAL isomeric SMILES (what the document node stores) → the structure drawn again FROM that
 * SMILES (so nothing of a molfile — atom aliases, custom labels, comments — ever reaches the drawing) → `toSVG` →
 * `sanitizeMoleculeSvg`: OpenChemLib's markup is never stored as it is; it is parsed and WRITTEN AGAIN from a whitelist
 * (line, polygon, polyline, circle, ellipse, rect, path, text), each attribute by name with a value of its own strict
 * pattern (numbers, `rgb(…)` / `#hex` colours, point lists, path data of path letters and numbers), the texts escaped and
 * at most 12 characters. No `style`, no `class`, no `id`, no URL, no script or event attribute can survive: an unknown
 * element is dropped with its content, an unknown attribute or a value off its pattern is dropped.
 *
 * Phase 9b security review #1 (one «star» SMILES froze the API for minutes): OpenChemLib never runs on the API's event
 * loop. `precheckMolecule` reads the TEXT here (the alphabet and length, the SMILES's ring-closure labels, a molfile's
 * counts and bonds: molecule-ocl.ts MOLECULE_GRAPH_LIMITS) and refuses at once; what passes goes to the molecule worker
 * (molecule-runner.ts: one job at a time, 2.5 s each, then the worker is terminated), which checks the same limits on
 * the structure parsed WITHOUT coordinates before drawing it; the sanitizer runs here on its answer. The center's daily
 * count (LRN_MOLECULE_DAILY) is the service's.
 */
import { LRN_DOC_LIMITS, type LrnMoleculeReason } from '@ecms/shared';
import { escXml } from './diagram-svg.js';
import { fmt } from './diagram-geometry.js';
import { LRN_SMILES_RE, MOLECULE_GRAPH_LIMITS, graphProblem, molfileGraph, smilesRingClosures, type OclJob } from './molecule-ocl.js';
import { moleculeRunner, type MoleculeRunner } from './molecule-runner.js';

export { LRN_SMILES_RE };

export const LRN_MOLECULE_LIMITS = {
  /** a pasted / drawn molfile (V2000 / V3000) */
  molfileMax: 100_000,
  /** atoms of one structure (a coordinate inventor bound: textbook structures have far fewer) */
  atomsMax: MOLECULE_GRAPH_LIMITS.atomsMax,
  /** the drawing's box before the crop (OpenChemLib scales the structure into it) */
  svgWidth: 480,
  svgHeight: 360,
  /** the sanitized SVG */
  svgBytesMax: 256 * 1024,
} as const;

/** Why there is no drawing: a reason of the structure (422), or the worker's state (`busy` / `unavailable`: 503). */
export type MoleculeFailure = LrnMoleculeReason | 'busy' | 'unavailable';
export type MoleculeResult = { ok: true; smiles: string; svg: string; width: number; height: number } | { ok: false; reason: MoleculeFailure };

/** The text's checks (no OpenChemLib): the job for the worker, or why not — at once. */
export function precheckMolecule(input: { smiles?: string; molfile?: string }): { ok: true; job: OclJob } | { ok: false; reason: LrnMoleculeReason } {
  const base = { box: { width: LRN_MOLECULE_LIMITS.svgWidth, height: LRN_MOLECULE_LIMITS.svgHeight }, smilesMax: LRN_DOC_LIMITS.smilesMax };
  if (input.molfile !== undefined) {
    if (!input.molfile.trim() || input.molfile.length > LRN_MOLECULE_LIMITS.molfileMax) return { ok: false, reason: 'molfile_size' };
    const g = molfileGraph(input.molfile);
    if (!g) return { ok: false, reason: 'unreadable' };
    if (g.atoms < 1) return { ok: false, reason: 'empty' };
    const p = graphProblem(g);
    if (p) return { ok: false, reason: p };
    return { ok: true, job: { ...base, molfile: input.molfile } };
  }
  const s = (input.smiles ?? '').trim();
  if (!s || s.length > LRN_DOC_LIMITS.smilesMax || !LRN_SMILES_RE.test(s)) return { ok: false, reason: 'smiles_syntax' };
  if (smilesRingClosures(s) > MOLECULE_GRAPH_LIMITS.ringsMax) return { ok: false, reason: 'too_many_rings' };
  return { ok: true, job: { ...base, smiles: s } };
}

/** A checked job → OpenChemLib in the worker → the sanitized drawing (or why not). */
export async function runMolecule(job: OclJob, runner: MoleculeRunner = moleculeRunner): Promise<MoleculeResult> {
  const out = await runner.run(job);
  switch (out.kind) {
    case 'timeout': case 'crashed': return { ok: false, reason: 'too_complex' };
    case 'busy': return { ok: false, reason: 'busy' };
    case 'unavailable': return { ok: false, reason: 'unavailable' };
    case 'done': break;
  }
  const r = out.result;
  if (!r.ok) return { ok: false, reason: r.reason };
  const clean = sanitizeMoleculeSvg(r.svg);
  if (!clean) return { ok: false, reason: 'drawing' };
  return { ok: true, smiles: r.smiles, ...clean };
}

/** A SMILES or a molfile → the canonical SMILES and its sanitized SVG (or why not). */
export async function renderMolecule(input: { smiles?: string; molfile?: string }, runner: MoleculeRunner = moleculeRunner): Promise<MoleculeResult> {
  const pre = precheckMolecule(input);
  if (!pre.ok) return pre;
  return runMolecule(pre.job, runner);
}

/* ------------------------------------------------------------------ the sanitizer */

const NUM = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const COLOR = /^(?:none|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/;
const POINTS = /^(?:\s*-?(?:\d+(?:\.\d+)?|\.\d+)\s*,\s*-?(?:\d+(?:\.\d+)?|\.\d+)){1,200}\s*$/;
const PATH = /^[MLHVCSQTAZmlhvcsqtaz0-9.,\-\s]{1,8000}$/;
const isNum = (v: string): boolean => NUM.test(v) && Math.abs(Number(v)) < 100_000;

type Rule = (v: string) => string | null;
const num: Rule = (v) => (isNum(v.trim()) ? fmt(Number(v.trim())) : null);
const pos: Rule = (v) => (isNum(v.trim()) && Number(v) >= 0 ? fmt(Number(v.trim())) : null);
const color: Rule = (v) => (COLOR.test(v.trim()) ? v.trim().replace(/\s+/g, '') : null);
const opacity: Rule = (v) => (isNum(v.trim()) && Number(v) >= 0 && Number(v) <= 1 ? fmt(Number(v.trim())) : null);
const oneOf = (...ok: string[]): Rule => (v) => (ok.includes(v.trim()) ? v.trim() : null);

const GEOM: Record<string, Rule> = { fill: color, stroke: color, 'stroke-width': pos, opacity, 'fill-opacity': opacity, 'stroke-opacity': opacity };
/** The elements kept, each with its attributes' rules. */
const ELEMENTS: Record<string, Record<string, Rule>> = {
  line: { x1: num, y1: num, x2: num, y2: num, ...GEOM },
  rect: { x: num, y: num, width: pos, height: pos, rx: pos, ry: pos, ...GEOM },
  circle: { cx: num, cy: num, r: pos, ...GEOM },
  ellipse: { cx: num, cy: num, rx: pos, ry: pos, ...GEOM },
  polygon: { points: (v) => (POINTS.test(v) ? v.trim().replace(/\s+/g, ' ') : null), ...GEOM },
  polyline: { points: (v) => (POINTS.test(v) ? v.trim().replace(/\s+/g, ' ') : null), ...GEOM },
  path: { d: (v) => (PATH.test(v) ? v.trim().replace(/\s+/g, ' ') : null), ...GEOM },
  text: {
    x: num, y: num, dx: num, dy: num, 'font-size': pos, 'font-weight': oneOf('normal', 'bold', '400', '500', '600', '700'),
    'text-anchor': oneOf('start', 'middle', 'end'), ...GEOM,
  },
};
/** The attribute without which an element draws nothing (a refused value drops the element). */
const REQUIRED: Record<string, string> = { path: 'd', polygon: 'points', polyline: 'points' };
/** The extra presentation each kept element gets (OpenChemLib sets them in its <style>, which is dropped). */
const EXTRA: Record<string, string> = { line: ' stroke-linecap="round"', polygon: ' stroke-linejoin="round"' };

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** The text of a `<text>`: entities decoded (then escaped again on output), controls dropped, ≤ 12 characters. */
function textOf(raw: string): string {
  const t = raw
    .replace(/&(amp|lt|gt|quot|apos|#\d{1,6}|#x[0-9a-fA-F]{1,5});/g, (_m, e: string) =>
      e.startsWith('#') ? String.fromCodePoint(Number(e.startsWith('#x') ? `0x${e.slice(2)}` : e.slice(1)) || 0xfffd) : ENTITY[e]!)
    .replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '')
    .trim();
  return t.slice(0, 12);
}

const TAG = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:\s+[A-Za-z_:][A-Za-z0-9:_.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>/g;
const ATTR = /([A-Za-z_:][A-Za-z0-9:_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * OpenChemLib's SVG written again from the whitelist (see the header), or null when it is not one (no `<svg>` root with
 * a numeric viewBox, too large, or nothing kept).
 */
export function sanitizeMoleculeSvg(raw: string): { svg: string; width: number; height: number } | null {
  if (typeof raw !== 'string' || raw.length > 2 * LRN_MOLECULE_LIMITS.svgBytesMax) return null;
  let root: { w: number; h: number; vb: number[] } | null = null;
  const out: string[] = [];
  /** the element names open around the cursor; `skip` > 0 = inside a dropped element (its content is dropped too) */
  const stack: { name: string; kept: boolean }[] = [];
  let skip = 0;
  let textOpen = false;
  let textBuf = '';
  let last = 0;
  const flushText = (chunk: string): void => {
    if (textOpen && skip === 0) textBuf += chunk;
  };
  for (const m of raw.matchAll(TAG)) {
    flushText(raw.slice(last, m.index));
    last = m.index! + m[0].length;
    if (!m[2]) continue; // a comment, a processing instruction, CDATA, a doctype: dropped
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    const selfClosing = m[4] === '/';
    if (closing) {
      const top = stack.pop();
      if (!top || top.name !== name) return null; // not well formed: refused whole
      if (!top.kept) skip--;
      else if (name === 'text') {
        const t = textOf(textBuf);
        out.push(`${escXml(t)}</text>`);
        textOpen = false;
        textBuf = '';
      }
      continue;
    }
    const attrs = new Map<string, string>();
    for (const a of (m[3] ?? '').matchAll(ATTR)) attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? '');
    if (name === 'svg' && !root && stack.length === 0) {
      const vb = (attrs.get('viewbox') ?? '').trim().split(/[\s,]+/).map(Number);
      const w = parseFloat(attrs.get('width') ?? '');
      const h = parseFloat(attrs.get('height') ?? '');
      if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n) || Math.abs(n) > 100_000) || !(w > 0 && w < 10_000 && h > 0 && h < 10_000)) return null;
      root = { w, h, vb };
      if (!selfClosing) stack.push({ name, kept: true });
      continue;
    }
    if (!root) return null; // anything before the root
    const rules = skip === 0 && !textOpen ? ELEMENTS[name] : undefined;
    // OpenChemLib's invisible hit areas (class="event", opacity 0) are not drawing
    const kept = !!rules && attrs.get('class') !== 'event';
    if (kept) {
      let a = '';
      const seen = new Set<string>();
      for (const [k, v] of attrs) {
        const rule = rules![k];
        const value = rule ? rule(v) : null;
        if (value !== null) {
          a += ` ${k}="${escXml(value)}"`;
          seen.add(k);
        }
      }
      if (REQUIRED[name] && !seen.has(REQUIRED[name]!)) {
        // nothing to draw: dropped (with its content)
      } else if (name === 'text') {
        out.push(`<text${a}>`);
        if (selfClosing) out.push('</text>');
        else {
          textOpen = true;
          textBuf = '';
        }
      } else out.push(`<${name}${a}${EXTRA[name] ?? ''}/>`);
    }
    if (!selfClosing) {
      stack.push({ name, kept });
      if (!kept) skip++;
    }
  }
  if (!root || stack.length) return null;
  const body = out.join('');
  if (!/<(?:line|rect|circle|ellipse|polygon|polyline|path|text)\b/.test(body)) return null;
  const [x, y, vw, vh] = root.vb as [number, number, number, number];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(root.w)}" height="${fmt(root.h)}" viewBox="${fmt(x)} ${fmt(y)} ${fmt(vw)} ${fmt(vh)}" font-family="Arial, Helvetica, sans-serif">`
    + `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(vw)}" height="${fmt(vh)}" fill="#ffffff"/>${body}</svg>`;
  if (Buffer.byteLength(svg, 'utf8') > LRN_MOLECULE_LIMITS.svgBytesMax) return null;
  return { svg, width: Math.round(root.w), height: Math.round(root.h) };
}
