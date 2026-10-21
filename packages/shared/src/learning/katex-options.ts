/**
 * KaTeX options for every math render of «التعلّم» (Phase 9 step 0; docs/PHASE9-LMS-PLAN.md §7.4–§7.5, D21). Math v1
 * is left to right in Latin and Greek letters (KaTeX 0.19.0 + mhchem, `import 'katex/contrib/mhchem'` = the package's
 * own dist/contrib/mhchem.mjs, one KaTeX instance); Arabic right-to-left notation is a P3 spike.
 * - The server (site-kit/learning-render.ts, S1) calls `katex.renderToString(latex, lrnKatexOptions(display))`; its
 *   output is trusted because `trust: false` escapes its input. The SPA (shared/learning-content, W1) calls
 *   `katex.render(latex, el, lrnKatexOptions(display))`: KaTeX builds DOM nodes, nobody sets innerHTML.
 * - The content check (A3) parses with `{ ...lrnKatexOptions(display), throwOnError: true }` and answers
 *   `learn_latex_invalid` with KaTeX's message (escaped) and the formula's path.
 * - `freshMacros()` returns a NEW object per call: a `\gdef` inside one formula never leaks into the next render.
 *   Teachers cannot define macros; the list below is fixed.
 * - Assets are self-hosted (the S2 spike, CONTRACTS «Phase 9 — step 0 / S»): `/media/katex/katex.min.css` and the woff2
 *   fonts under `/media/katex/fonts/`; MathLive 0.111.0 ships byte-identical fonts, so its `fontsDirectory` points at the
 *   same folder (one copy, one cache).
 * Plain TS (no katex import): any chunk may read it.
 */

/** The fixed macro set (§7.5). Values are KaTeX macro bodies (`#1`, `#2` = arguments). */
export const LRN_MATH_MACROS: Readonly<Record<string, string>> = {
  '\\R': '\\mathbb{R}',
  '\\N': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}',
  '\\Q': '\\mathbb{Q}',
  '\\C': '\\mathbb{C}',
  '\\abs': '\\left|#1\\right|',
  '\\norm': '\\left\\|#1\\right\\|',
  /** a bold vector */
  '\\vb': '\\boldsymbol{#1}',
  '\\dv': '\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}',
  '\\pdv': '\\frac{\\partial #1}{\\partial #2}',
  '\\degree': '^{\\circ}',
  '\\unit': '\\,\\mathrm{#1}',
  '\\ohm': '\\Omega',
};

/** A fresh, mutable copy of LRN_MATH_MACROS for ONE render (KaTeX writes `\gdef`s into the object it is given). */
export function freshMacros(): Record<string, string> {
  return { ...LRN_MATH_MACROS };
}

/** The KaTeX options shape we use (a subset of katex's KatexOptions; kept here so the shared package needs no katex types). */
export interface LrnKatexOptions {
  displayMode: boolean;
  output: 'htmlAndMathml';
  throwOnError: boolean;
  errorColor: string;
  trust: false;
  strict: 'ignore';
  maxSize: number;
  maxExpand: number;
  macros: Record<string, string>;
}

/** The options of one render (§7.4 OPTS); `display` = a block formula (`blockMath`, `chemBlock`). */
export function lrnKatexOptions(display = false): LrnKatexOptions {
  return {
    displayMode: display, output: 'htmlAndMathml', throwOnError: false, errorColor: 'var(--lrn-math-error)', trust: false,
    strict: 'ignore', maxSize: 10, maxExpand: 1000, macros: freshMacros(),
  };
}

/** The LaTeX KaTeX renders for a chemistry node (mhchem): `\ce{<ce>}`. */
export const chemLatex = (ce: string): string => `\\ce{${ce}}`;

/**
 * Self-hosted assets (W1's scripts/sync-learning-assets.mjs copies them from node_modules into apps/web/public/media/,
 * woff2 only; ecms-site serves the same files for `/learn` pages with math).
 */
export const LRN_MATH_ASSETS = {
  katexCss: '/media/katex/katex.min.css',
  katexFonts: '/media/katex/fonts',
  /** MathLive's `MathfieldElement.fontsDirectory` (its fonts = KaTeX's, byte for byte); `soundsDirectory = null` */
  mathliveFonts: '/media/katex/fonts',
} as const;
