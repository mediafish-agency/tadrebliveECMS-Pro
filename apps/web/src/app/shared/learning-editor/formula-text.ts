/**
 * The equation popover's text rules (L-W1; §7.6), pure (formula-text.spec.ts): inserting a palette entry into the LaTeX
 * or chemistry field at the selection, and what each tab offers.
 *  - `insert` entries go in at the caret (replacing the selection); `wrap` entries put the selection in their first
 *    `#?`. The first `#?` left is then selected, so typing replaces it; with none, the caret goes after the insert.
 *  - The chemistry tab edits mhchem text WITHOUT `\ce{…}` (a `chem` node's `ce`): its entries are the inside of the
 *    chemistry group's `\ce{…}`.
 *  - MathLive renders neither `\ce` nor `\pu`: the visual tab leaves those entries (and the chemistry group) out.
 */
import { LRN_PALETTES, type LrnPaletteEntry, type LrnPaletteGroup } from '@ecms/shared';

export interface FieldEdit {
  text: string;
  start: number;
  end: number;
}

/** Insert (or wrap the selection with) `latex` in `text` at [start, end). */
export function insertEntry(text: string, start: number, end: number, latex: string, kind: LrnPaletteEntry['kind']): FieldEdit {
  const s = Math.max(0, Math.min(start, end, text.length));
  const e = Math.max(s, Math.min(Math.max(start, end), text.length));
  const selected = text.slice(s, e);
  const piece = kind === 'wrap' && selected ? latex.replace('#?', selected) : latex;
  // a space keeps a command from gluing to the next letter (`\alpha` + `x` ≠ `\alphax`)
  const after = text.slice(e);
  const glue = /\\[A-Za-z]+$/.test(piece) && /^[A-Za-z]/.test(after) ? ' ' : '';
  const out = text.slice(0, s) + piece + glue + after;
  const hole = piece.indexOf('#?');
  if (hole >= 0) return { text: out, start: s + hole, end: s + hole + 2 };
  const caret = s + piece.length + glue.length;
  return { text: out, start: caret, end: caret };
}

/** The mhchem text inside a chemistry entry's `\ce{…}` (the chemistry tab's insert). */
export const chemEntryText = (latex: string): string => {
  const m = /^\\ce\{([\s\S]*)\}$/.exec(latex);
  return m ? m[1]! : latex;
};

/** `#?` placeholders as boxes, for drawing an entry on its palette button. */
export const entryPreview = (latex: string): string => latex.replaceAll('#?', '\\square');

/** Which palette groups a tab offers, with the entries it can take. */
export function paletteGroupsFor(tab: 'visual' | 'latex' | 'chem'): LrnPaletteGroup[] {
  if (tab === 'chem') return LRN_PALETTES.filter((g) => g.key === 'chemistry');
  if (tab === 'latex') return [...LRN_PALETTES];
  return LRN_PALETTES.filter((g) => g.key !== 'chemistry')
    .map((g) => ({ ...g, entries: g.entries.filter((x) => !/\\(?:ce|pu)\{/.test(x.latex)) }))
    .filter((g) => g.entries.length > 0);
}

/** Is a formula source worth saving (not blank, within the limits)? */
export function sourceProblem(source: string, kind: 'math' | 'chem', limits: { latexMax: number; ceMax: number }): 'empty' | 'too_long' | null {
  if (!source.trim()) return 'empty';
  return source.length > (kind === 'chem' ? limits.ceMax : limits.latexMax) ? 'too_long' : null;
}
