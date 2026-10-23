/**
 * L-D molecules — the OpenChemLib side (Phase 9b security review #1): EVERYTHING OpenChemLib does for the API runs in
 * this file, inside a `worker_threads` Worker (molecule-runner.ts), never on the API's event loop. A coordinate
 * inventor that grinds (a «star» SMILES whose one atom closes dozens of rings took minutes) then stops the worker
 * only: the runner terminates it at its time limit and answers `too_complex`.
 *
 * The graph limits (MOLECULE_GRAPH_LIMITS) are checked TWICE before any coordinate, canonical SMILES or SVG work:
 *   1. on the text, on the API's thread (molecule-svg.ts): the SMILES's ring-closure labels (smilesRingClosures), a
 *      molfile's counts and bond block (molfileGraph);
 *   2. here, on the structure OpenChemLib parsed WITHOUT coordinates (`noCoordinates`, `noStereo`: milliseconds) — or,
 *      for a molfile, on what fromMolfile read.
 * Atoms ≤ 250, bonds ≤ 300, no atom with more than 8 neighbours, at most 32 rings (bonds − atoms + fragments: the
 * number of ring closures any SMILES of it writes; buckminsterfullerene C60 has 31, the largest cage of a textbook).
 * Only then the drawing as before: the structure parsed again with its coordinates → the canonical isomeric SMILES →
 * drawn again FROM that SMILES (a molfile's own texts never reach the picture) → `toSVG`; the main thread sanitizes it.
 *
 * SELF-CONTAINED on purpose: no relative import (the API runs this file as dist/…/molecule-ocl.js; the specs and the
 * sources run molecule-ocl.ts itself with Node's type stripping, which does not map `./x.js` to `./x.ts`). The main
 * thread imports the pure functions; the worker part below runs only in a Worker started with WORKER_ROLE.
 */
import { isMainThread, parentPort, workerData } from 'node:worker_threads';

export const MOLECULE_GRAPH_LIMITS = {
  atomsMax: 250,
  bondsMax: 300,
  /** neighbours of one atom (an octahedral complex has 6; a «star» SMILES dozens) */
  neighboursMax: 8,
  /** ring closures = bonds − atoms + fragments (C60: 31) */
  ringsMax: 32,
} as const;

/** The SMILES alphabet of the document node (content.ts's molecule schema). */
export const LRN_SMILES_RE = /^[A-Za-z0-9@+\-[\]()\\/%=#$:.*~]+$/;

/** The reasons a structure is refused (@ecms/shared LRN_MOLECULE_REASONS has their sentences). */
export type MoleculeGraphReason = 'too_large' | 'too_many_bonds' | 'too_many_neighbours' | 'too_many_rings';

/**
 * The ring-closure labels a SMILES writes (outside bracket atoms: `[13CH3+]`'s digits are not ring bonds), as ring
 * closures: each closure is written twice (`C1CCCCC1`), `%nn` and `%(nnn)` are one label.
 */
export function smilesRingClosures(smiles: string): number {
  const bare = smiles.replace(/\[[^\]]*\]/g, '');
  const labels = bare.match(/%\(\d+\)|%\d\d|\d/g)?.length ?? 0;
  return Math.ceil(labels / 2);
}

/** A structure's graph: its atom count and its bonds as atom index pairs (0-based or 1-based: only equality matters). */
export interface MoleculeGraph {
  atoms: number;
  bonds: readonly (readonly [number, number])[];
  /** the bonds counted when they were not all listed (over the limit: nothing more is read) */
  bondCount?: number;
}

/** Why a graph is refused (the limits above), or null. Linear in the bonds. */
export function graphProblem(g: MoleculeGraph): MoleculeGraphReason | null {
  if (g.atoms > MOLECULE_GRAPH_LIMITS.atomsMax) return 'too_large';
  if ((g.bondCount ?? g.bonds.length) > MOLECULE_GRAPH_LIMITS.bondsMax) return 'too_many_bonds';
  const degree = new Map<number, number>();
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (c !== r) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  let merges = 0;
  for (const [a, b] of g.bonds) {
    for (const x of [a, b]) {
      const d = (degree.get(x) ?? 0) + 1;
      if (d > MOLECULE_GRAPH_LIMITS.neighboursMax) return 'too_many_neighbours';
      degree.set(x, d);
      if (!parent.has(x)) parent.set(x, x);
    }
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent.set(ra, rb);
      merges++;
    }
  }
  // the bonds that close a ring: every bond that joined two atoms already connected
  if (g.bonds.length - merges > MOLECULE_GRAPH_LIMITS.ringsMax) return 'too_many_rings';
  return null;
}

/**
 * A molfile's graph read from its text (V2000: the counts line and the bond block; V3000: `COUNTS` and the BOND
 * block, continuation lines joined), or null when it is not one. What OpenChemLib's parser reads, before it reads it
 * (fromMolfile invents coordinates for a molfile without them: that is OpenChemLib work, so it waits for this check).
 */
export function molfileGraph(text: string): MoleculeGraph | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const counts = lines[3];
  if (counts === undefined) return null;
  if (/V3000/i.test(counts)) {
    const v30: string[] = [];
    for (let i = 4; i < lines.length; i++) {
      let l = lines[i]!;
      if (!l.startsWith('M  V30 ')) continue;
      l = l.slice(7);
      while (l.endsWith('-') && i + 1 < lines.length && lines[i + 1]!.startsWith('M  V30 ')) l = l.slice(0, -1) + lines[++i]!.slice(7);
      v30.push(l.trim());
    }
    const c = v30.find((l) => /^COUNTS\s/i.test(l))?.split(/\s+/);
    const atoms = Number(c?.[1]);
    const nb = Number(c?.[2]);
    if (!Number.isInteger(atoms) || !Number.isInteger(nb) || atoms < 0 || nb < 0) return null;
    if (atoms > MOLECULE_GRAPH_LIMITS.atomsMax || nb > MOLECULE_GRAPH_LIMITS.bondsMax) return { atoms, bonds: [], bondCount: nb };
    const start = v30.findIndex((l) => /^BEGIN\s+BOND\b/i.test(l));
    const bonds: [number, number][] = [];
    if (start >= 0) {
      for (let i = start + 1; i < v30.length && !/^END\s+BOND\b/i.test(v30[i]!); i++) {
        const f = v30[i]!.split(/\s+/);
        const a = Number(f[2]);
        const b = Number(f[3]);
        if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
        bonds.push([a, b]);
        if (bonds.length > MOLECULE_GRAPH_LIMITS.bondsMax) break;
      }
    }
    return { atoms, bonds, bondCount: Math.max(nb, bonds.length) };
  }
  const atoms = Number(counts.slice(0, 3));
  const nb = Number(counts.slice(3, 6));
  if (!/^[ 0-9]{6}/.test(counts) || !Number.isInteger(atoms) || !Number.isInteger(nb)) return null;
  if (atoms > MOLECULE_GRAPH_LIMITS.atomsMax || nb > MOLECULE_GRAPH_LIMITS.bondsMax) return { atoms, bonds: [], bondCount: nb };
  const bonds: [number, number][] = [];
  for (let i = 0; i < nb; i++) {
    const l = lines[4 + atoms + i];
    if (l === undefined || !/^[ 0-9]{6}/.test(l)) return null;
    bonds.push([Number(l.slice(0, 3)), Number(l.slice(3, 6))]);
  }
  return { atoms, bonds };
}

/* ------------------------------------------------------------------ OpenChemLib (in the worker only) */

interface OclMolecule {
  getAllAtoms(): number;
  getAllBonds(): number;
  getBondAtom(no: 0 | 1, bond: number): number;
  toIsomericSmiles(): string;
  toSVG(width: number, height: number, id?: string, options?: Record<string, unknown>): string;
}
interface OclApi {
  Molecule: { fromSmiles(s: string, o?: { noCoordinates?: boolean; noStereo?: boolean }): OclMolecule; fromMolfile(m: string): OclMolecule };
}

/** What the worker is asked: a SMILES (its text checked already) or a molfile, and the drawing's box. */
export interface OclJob {
  smiles?: string;
  molfile?: string;
  box: { width: number; height: number };
  smilesMax: number;
}
/** What it answers: the canonical SMILES and OpenChemLib's own SVG (sanitized by the caller), or why not. */
export type OclResult = { ok: true; smiles: string; svg: string } | { ok: false; reason: MoleculeGraphReason | 'unreadable' | 'empty' | 'smiles_canonical' };

const graphOf = (m: OclMolecule): MoleculeGraph => {
  const bonds: [number, number][] = [];
  const n = m.getAllBonds();
  for (let i = 0; i < n && i <= MOLECULE_GRAPH_LIMITS.bondsMax; i++) bonds.push([m.getBondAtom(0, i), m.getBondAtom(1, i)]);
  return { atoms: m.getAllAtoms(), bonds, bondCount: n };
};

/** The OpenChemLib pipeline of one job (the worker's; pure apart from OpenChemLib). */
export function oclRender(ocl: OclApi, job: OclJob): OclResult {
  const { Molecule } = ocl;
  let mol: OclMolecule;
  try {
    if (job.molfile !== undefined) {
      mol = Molecule.fromMolfile(job.molfile);
    } else {
      const s = job.smiles ?? '';
      // the structure without coordinates first (milliseconds): the limits before any coordinate work
      const bare = Molecule.fromSmiles(s, { noCoordinates: true, noStereo: true });
      if (bare.getAllAtoms() < 1) return { ok: false, reason: 'empty' };
      const p = graphProblem(graphOf(bare));
      if (p) return { ok: false, reason: p };
      mol = Molecule.fromSmiles(s);
    }
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (mol.getAllAtoms() < 1) return { ok: false, reason: 'empty' };
  const p = graphProblem(graphOf(mol));
  if (p) return { ok: false, reason: p };
  try {
    const smiles = mol.toIsomericSmiles();
    if (!smiles || smiles.length > job.smilesMax || !LRN_SMILES_RE.test(smiles)) return { ok: false, reason: 'smiles_canonical' };
    // drawn again from the canonical SMILES: the molfile's own texts never reach the picture
    const svg = Molecule.fromSmiles(smiles).toSVG(job.box.width, job.box.height, 'm', { autoCrop: true, autoCropMargin: 12 });
    return { ok: true, smiles, svg };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

/** workerData.role of the runner's worker (anything else importing this file runs nothing). */
export const WORKER_ROLE = 'ecms-molecule-ocl';

/** The worker's messages: `{ready}` once OpenChemLib is loaded, then `{id, result}` per job. */
export type OclWorkerMessage = { ready: true } | { ready: false; error: string } | { id: number; result: OclResult };

if (!isMainThread && parentPort && (workerData as { role?: string } | null)?.role === WORKER_ROLE) {
  const port = parentPort;
  import('openchemlib')
    .then((m) => {
      const ocl = ((m as { default?: OclApi }).default ?? (m as unknown as OclApi));
      // warmed up before `ready` (OpenChemLib's first drawing initializes it: never on a job's clock)
      oclRender(ocl, { smiles: 'c1ccccc1C(=O)O', box: { width: 480, height: 360 }, smilesMax: 1000 });
      port.on('message', (msg: { id: number; job: OclJob }) => {
        let result: OclResult;
        try {
          result = oclRender(ocl, msg.job);
        } catch {
          result = { ok: false, reason: 'unreadable' };
        }
        port.postMessage({ id: msg.id, result } satisfies OclWorkerMessage);
      });
      port.postMessage({ ready: true } satisfies OclWorkerMessage);
    })
    .catch((e: unknown) => port.postMessage({ ready: false, error: e instanceof Error ? e.message : String(e) } satisfies OclWorkerMessage));
}
