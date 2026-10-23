/**
 * Office Math (OMML) → LaTeX for the Word import (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8). Pure TS over xml.ts's tree;
 * the output is what KaTeX 0.19 parses with `throwOnError: true` (omml.spec.ts renders every corpus case).
 *
 * - Input: an `m:oMath` (one formula), an `m:oMathPara` (a display block: its formulas inside one
 *   `\begin{gathered}…\end{gathered}`, one per line — docx.ts instead reads a paragraph's `m:oMathPara` as ONE display
 *   formula per `m:oMath`, so each becomes its own block formula), or any single OMML element.
 * - Output style (stable, the corpus pins it): scripts and arguments always braced (`x^{2}`, `\frac{a}{b}`); a script's
 *   base is braced unless it is one character or one control word (`{x^{2}}^{3}` never double-scripts); math-mode
 *   spaces are dropped (LaTeX ignores them); Arabic letters and digits become `\text{…}` islands; a control word is
 *   followed by a space only when a letter comes next (`\alpha x`).
 * - Runs: Unicode symbols → LaTeX commands (Greek, operators, relations, arrows, sets, …), LaTeX specials escaped,
 *   Word's math-italic letters (U+1D400…) folded to ASCII; `m:nor` (normal text) → `\text{…}`; `m:sty` p / b / bi →
 *   `\mathrm` / `\mathbf` / `\boldsymbol` and `m:scr` → `\mathbb` / `\mathcal` / `\mathfrak` / … around Latin letters.
 * - Structures: m:f (bar / lin / skw / noBar), m:sSup, m:sSub, m:sSubSup, m:sPre, m:rad, m:nary, m:d, m:func, m:acc,
 *   m:bar, m:m, m:eqArr (`gathered`; `aligned` when a row carries Word's `&` alignment marks), m:box, m:borderBox,
 *   m:groupChr, m:limLow, m:limUpp, m:phant (`\phantom{…}` when `m:show` is off, else its content). Property elements
 *   (`*Pr`, `m:ctrlPr`, `w:rPr`), bookmarks and proofing marks are ignored; `w:ins` is kept, `w:del` dropped.
 * - ANY other element is reported in `unsupported` (its name, once) and contributes nothing: the caller shows
 *   OMML_UNSUPPORTED_TEXT instead of the formula.
 */
import { attr, child, children, textOf, type XmlElement } from './xml';

export interface OmmlLatex {
  latex: string;
  /** the names of the elements the walker could not convert (deduplicated, in document order) */
  unsupported: string[];
}

/** The visible marker the import puts where a formula could not be converted. */
export const OMML_UNSUPPORTED_TEXT = '[معادلة غير مدعومة]';

interface Ctx {
  unsupported: string[];
  /** a run's `&` is an alignment mark (directly inside an m:eqArr row) */
  align: boolean;
  /** set when a row used an alignment mark (→ `aligned` instead of `gathered`) */
  aligned: { saw: boolean } | null;
}

/* ------------------------------------------------------------------ the symbol tables */

const SYMBOLS: Readonly<Record<string, string>> = {
  // LaTeX specials (math mode)
  '#': '\\#', '$': '\\$', '%': '\\%', '&': '\\&', '_': '\\_', '{': '\\{', '}': '\\}', '\\': '\\backslash',
  '^': '\\text{\\textasciicircum}', '~': '\\sim',
  // Greek, lower case
  'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\varepsilon', 'ϵ': '\\epsilon', 'ζ': '\\zeta',
  'η': '\\eta', 'θ': '\\theta', 'ϑ': '\\vartheta', 'ι': '\\iota', 'κ': '\\kappa', 'ϰ': '\\varkappa', 'λ': '\\lambda',
  'μ': '\\mu', '\u00B5': '\\mu', 'ν': '\\nu', 'ξ': '\\xi', 'ο': 'o', 'π': '\\pi', 'ϖ': '\\varpi', 'ρ': '\\rho', 'ϱ': '\\varrho',
  'σ': '\\sigma', 'ς': '\\varsigma', 'τ': '\\tau', 'υ': '\\upsilon', 'φ': '\\varphi', 'ϕ': '\\phi', 'χ': '\\chi',
  'ψ': '\\psi', 'ω': '\\omega',
  // Greek, upper case
  'Α': 'A', 'Β': 'B', 'Γ': '\\Gamma', 'Δ': '\\Delta', '\u2206': '\\Delta', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Θ': '\\Theta',
  'Ι': 'I', 'Κ': 'K', 'Λ': '\\Lambda', 'Μ': 'M', 'Ν': 'N', 'Ξ': '\\Xi', 'Ο': 'O', 'Π': '\\Pi', 'Ρ': 'P', 'Σ': '\\Sigma',
  'Τ': 'T', 'Υ': '\\Upsilon', 'Φ': '\\Phi', 'Χ': 'X', 'Ψ': '\\Psi', 'Ω': '\\Omega', '\u2126': '\\Omega',
  // operators
  '×': '\\times', '÷': '\\div', '±': '\\pm', '∓': '\\mp', '·': '\\cdot', '⋅': '\\cdot', '∙': '\\cdot', '∗': '\\ast',
  '−': '-', '–': '-', '‐': '-', '‑': '-', '∕': '/', '⁄': '/', '∶': ':', '∘': '\\circ', '⊕': '\\oplus', '⊗': '\\otimes',
  '⊙': '\\odot', '∧': '\\wedge', '∨': '\\vee', '¬': '\\neg', '∖': '\\setminus', '√': '\\surd',
  // relations
  '≤': '\\le', '≥': '\\ge', '≦': '\\leqq', '≧': '\\geqq', '≠': '\\ne', '≈': '\\approx', '≡': '\\equiv', '≢': '\\not\\equiv',
  '∝': '\\propto', '≪': '\\ll', '≫': '\\gg', '∼': '\\sim', '≃': '\\simeq', '≅': '\\cong', '≐': '\\doteq',
  '≜': '\\triangleq', '≔': '\\coloneqq', '≺': '\\prec', '≻': '\\succ', '⊥': '\\perp', '∥': '\\parallel', '∣': '\\mid',
  '∤': '\\nmid', '≮': '\\nless', '≯': '\\ngtr', '≰': '\\nleq', '≱': '\\ngeq',
  // arrows
  '→': '\\rightarrow', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇐': '\\Leftarrow',
  '⇔': '\\Leftrightarrow', '⟶': '\\longrightarrow', '⟵': '\\longleftarrow', '⟹': '\\Longrightarrow',
  '⟸': '\\Longleftarrow', '⟺': '\\Longleftrightarrow', '↦': '\\mapsto', '↑': '\\uparrow', '↓': '\\downarrow',
  '⇑': '\\Uparrow', '⇓': '\\Downarrow', '⇌': '\\rightleftharpoons', '⇄': '\\rightleftarrows', '⇀': '\\rightharpoonup',
  // sets and logic
  '∈': '\\in', '∉': '\\notin', '∋': '\\ni', '⊂': '\\subset', '⊃': '\\supset', '⊆': '\\subseteq', '⊇': '\\supseteq',
  '⊄': '\\not\\subset', '⊊': '\\subsetneq', '∪': '\\cup', '∩': '\\cap', '∀': '\\forall', '∃': '\\exists',
  '∄': '\\nexists', '∅': '\\emptyset', '∴': '\\therefore', '∵': '\\because',
  'ℝ': '\\mathbb{R}', 'ℕ': '\\mathbb{N}', 'ℤ': '\\mathbb{Z}', 'ℚ': '\\mathbb{Q}', 'ℂ': '\\mathbb{C}', 'ℙ': '\\mathbb{P}',
  // calculus, misc
  '∂': '\\partial', '∇': '\\nabla', '∞': '\\infty', '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∮': '\\oint',
  '°': '{}^{\\circ}', '′': "'", '″': "''", '‴': "'''", '…': '\\ldots', '⋯': '\\cdots', '⋮': '\\vdots', '⋱': '\\ddots',
  '∠': '\\angle', '∡': '\\measuredangle', '△': '\\triangle', '□': '\\square', '∎': '\\blacksquare',
  'ℏ': '\\hbar', 'ℓ': '\\ell', '℘': '\\wp', 'ℑ': '\\Im', 'ℜ': '\\Re', 'ℵ': '\\aleph', 'ℎ': 'h',
  'ⅆ': '\\mathrm{d}', 'ⅇ': '\\mathrm{e}', 'ⅈ': '\\mathrm{i}', 'ⅅ': '\\mathrm{D}',
  '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil',
  '⌉': '\\rceil', '‖': '\\|',
};

/** `\left` / `\right` / `\middle` delimiters */
const DELIMS: Readonly<Record<string, string>> = {
  '(': '(', ')': ')', '[': '[', ']': ']', '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '⟨': '\\langle', '〈': '\\langle',
  '⟩': '\\rangle', '〉': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', '/': '/',
  '\\': '\\backslash', '↑': '\\uparrow', '↓': '\\downarrow', '↕': '\\updownarrow',
};

/** m:nary's m:chr */
const NARY: Readonly<Record<string, string>> = {
  '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint',
  '∯': '\\oiint', '∰': '\\oiiint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge',
  '⨁': '\\bigoplus', '⨂': '\\bigotimes', '⨀': '\\bigodot', '⨄': '\\biguplus', '⨆': '\\bigsqcup',
};
/** operators KaTeX sets with limits under / over in display mode (Word's subSup on them → `\nolimits`) */
const LIMITS_BY_DEFAULT = new Set(['\\sum', '\\prod', '\\coprod', '\\bigcup', '\\bigcap', '\\bigvee', '\\bigwedge', '\\bigoplus', '\\bigotimes', '\\bigodot', '\\biguplus', '\\bigsqcup']);

/** m:acc's m:chr (combining and spacing forms) */
const ACCENTS: Readonly<Record<string, string>> = {
  '̂': '\\hat', '^': '\\hat', 'ˆ': '\\hat',
  '̃': '\\tilde', '~': '\\tilde', '˜': '\\tilde',
  '̇': '\\dot', '˙': '\\dot',
  '̈': '\\ddot', '¨': '\\ddot',
  '⃛': '\\dddot',
  '⃗': '\\vec', '→': '\\vec',
  '⃖': '\\overleftarrow', '←': '\\overleftarrow',
  '⃡': '\\overleftrightarrow', '↔': '\\overleftrightarrow',
  '̄': '\\bar', '̅': '\\bar', '¯': '\\bar', '‾': '\\bar',
  '̌': '\\check', 'ˇ': '\\check',
  '̆': '\\breve', '˘': '\\breve',
  '́': '\\acute', '´': '\\acute',
  '̀': '\\grave', '`': '\\grave',
  '̊': '\\mathring', '˚': '\\mathring',
  '⃑': '\\overrightharpoon', '⃐': '\\overleftharpoon',
};
/** the stretching form of an accent over more than one symbol */
const WIDE_ACCENTS: Readonly<Record<string, string>> = {
  '\\hat': '\\widehat', '\\tilde': '\\widetilde', '\\bar': '\\overline', '\\vec': '\\overrightarrow', '\\check': '\\widecheck',
};

/** function names KaTeX knows as commands (m:func's m:fName) */
const FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'cosec', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'coth', 'log', 'ln',
  'lg', 'exp', 'lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'ker', 'deg', 'arg', 'gcd', 'hom', 'Pr',
]);
/** names that take their m:limLow limit as a subscript (`\lim_{x\rightarrow 0}`) */
const LIMIT_FUNCS = new Set(['lim', 'liminf', 'limsup', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'Pr']);

/** elements that carry no content (besides every `*Pr` property element) */
const IGNORED = new Set([
  'w:bookmarkStart', 'w:bookmarkEnd', 'w:proofErr', 'w:permStart', 'w:permEnd', 'w:commentRangeStart',
  'w:commentRangeEnd', 'w:commentReference', 'w:lastRenderedPageBreak', 'w:del', 'w:moveFrom',
  'w:moveFromRangeStart', 'w:moveFromRangeEnd', 'w:moveToRangeStart', 'w:moveToRangeEnd',
]);

/** text-mode escapes (inside `\text{…}`) */
const TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', '$': '\\$', '%': '\\%', '&': '\\&', '_': '\\_',
  '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
};

/* ------------------------------------------------------------------ small helpers */

/** Arabic letters, Arabic-Indic digits and Arabic punctuation (rendered as `\text{…}`). */
export const isArabicCodePoint = (cp: number): boolean =>
  (cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff)
  || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefc);

/** zero-width and bidi control characters, function application / invisible times (U+2061…U+2064) */
const isInvisible = (cp: number): boolean =>
  (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2064)
  || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff || cp === 0x00ad;

const isPropName = (name: string): boolean => name.endsWith('Pr');

/** An OMML on/off property: absent = off; present without a value = on; 0 / off / false = off. */
function onOff(el: XmlElement | undefined): boolean {
  if (!el) return false;
  const v = val(el);
  return v === undefined || !(v === '0' || v === 'off' || v === 'false');
}

const val = (el: XmlElement | undefined): string | undefined => attr(el, 'm:val') ?? attr(el, 'w:val');

/**
 * Concatenate LaTeX pieces: a space after a control word when a letter or digit follows (`\alpha x`), `{}` before a prime that
 * would otherwise follow a group (`x^{2}{}'`, never a double superscript).
 */
export function cat(...parts: string[]): string {
  let out = '';
  for (const p of parts) {
    if (!p) continue;
    if (out && /\\[A-Za-z]+$/.test(out) && /^[A-Za-z0-9]/.test(p)) out += ' ';
    else if (p.charCodeAt(0) === 39 /* ' */ && out.endsWith('}')) out += '{}';
    out += p;
  }
  return out;
}

/** one character, or one control word / symbol */
const isSymbol = (s: string): boolean => /^(?:[^\\{}\s^_&]|\\[A-Za-z]+|\\[^A-Za-z])$/u.test(s);
/** a symbol, or one command with one plain argument (`\mathrm{H}`, `\text{س}`, `\vec{v}`): a script base that needs no braces */
const isAtom = (s: string): boolean => isSymbol(s) || /^\\[A-Za-z]+\{[^{}\\]*\}$/.test(s);
const scriptBase = (s: string): string => (s === '' ? '{}' : isAtom(s) ? s : `{${s}}`);

/** Characters of a run in math mode → LaTeX (Arabic runs as `\text{…}`, spaces dropped). */
function mathText(text: string, ctx: Ctx | null): string {
  let out = '';
  let arabic = '';
  const flush = (): void => {
    const t = arabic.replace(/\s+/g, ' ').trim();
    if (t) out = cat(out, `\\text{${t}}`);
    arabic = '';
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isArabicCodePoint(cp)) {
      arabic += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (arabic) arabic += ' ';
      continue;
    }
    if (isInvisible(cp) || cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    flush();
    if (ch === '&' && ctx?.align) {
      out += '&';
      if (ctx.aligned) ctx.aligned.saw = true;
      continue;
    }
    out = cat(out, mathChar(ch, cp));
  }
  flush();
  return out;
}

function mathChar(ch: string, cp: number): string {
  const sym = SYMBOLS[ch];
  if (sym !== undefined) return sym;
  // Mathematical Alphanumeric Symbols: italic / bold / script … Latin letters and digits → ASCII
  if (cp >= 0x1d400 && cp <= 0x1d6a3) {
    const k = (cp - 0x1d400) % 52;
    return String.fromCharCode(k < 26 ? 65 + k : 97 + k - 26);
  }
  if (cp >= 0x1d7ce && cp <= 0x1d7ff) return String((cp - 0x1d7ce) % 10);
  return ch;
}

/** A text-mode island (`m:nor`, a Word run inside a formula). */
function textMode(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isInvisible(cp) || cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) {
      if (ch === '\t' || ch === '\n') out += ' ';
      continue;
    }
    out += TEXT_ESCAPES[ch] ?? ch;
  }
  out = out.replace(/\s+/g, ' ');
  return out.trim() ? `\\text{${out}}` : '';
}

const runText = (r: XmlElement): string => {
  let t = '';
  for (const c of children(r)) {
    if (c.name === 'm:t' || c.name === 'w:t') t += textOf(c);
    else if (c.name === 'w:tab') t += ' ';
  }
  return t;
};

const STYLE_WRAP: Readonly<Record<string, string>> = { p: '\\mathrm', b: '\\mathbf', bi: '\\boldsymbol' };
const SCRIPT_WRAP: Readonly<Record<string, string>> = {
  'double-struck': '\\mathbb', script: '\\mathcal', fraktur: '\\mathfrak', 'sans-serif': '\\mathsf', monospace: '\\mathtt',
};

/* ------------------------------------------------------------------ the walker */

export function ommlToLatex(el: XmlElement): OmmlLatex {
  const ctx: Ctx = { unsupported: [], align: false, aligned: null };
  let latex: string;
  if (el.name === 'm:oMathPara') {
    const maths = children(el, 'm:oMath').map((m) => walk(m, ctx).trim()).filter(Boolean);
    latex = maths.length > 1 ? `\\begin{gathered}${maths.join(' \\\\ ')}\\end{gathered}` : (maths[0] ?? '');
  } else {
    latex = walk(el, ctx);
  }
  return { latex: latex.trim(), unsupported: [...new Set(ctx.unsupported)] };
}

/** the element's children in sequence */
function seq(el: XmlElement | undefined, ctx: Ctx): string {
  if (!el) return '';
  return cat(...children(el).map((c) => walk(c, ctx)));
}

/** an argument (`m:e`, `m:num`, …): its content, alignment marks off */
const arg = (el: XmlElement | undefined, ctx: Ctx): string => seq(el, { ...ctx, align: false, aligned: null }).trim();

const prOf = (el: XmlElement, pr: string, prop: string): XmlElement | undefined => child(child(el, pr), prop);

function walk(el: XmlElement, ctx: Ctx): string {
  switch (el.name) {
    case 'm:oMath': case 'm:e': case 'm:num': case 'm:den': case 'm:sub': case 'm:sup': case 'm:deg': case 'm:lim':
    case 'm:fName': case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml':
      return seq(el, ctx);
    case 'm:r': return mathRun(el, ctx);
    case 'w:r': return textMode(runText(el));
    case 'm:f': return fraction(el, ctx);
    case 'm:sSup': return `${scriptBase(arg(child(el, 'm:e'), ctx))}^{${arg(child(el, 'm:sup'), ctx)}}`;
    case 'm:sSub': return `${scriptBase(arg(child(el, 'm:e'), ctx))}_{${arg(child(el, 'm:sub'), ctx)}}`;
    case 'm:sSubSup':
      return `${scriptBase(arg(child(el, 'm:e'), ctx))}_{${arg(child(el, 'm:sub'), ctx)}}^{${arg(child(el, 'm:sup'), ctx)}}`;
    case 'm:sPre':
      return cat(`{}_{${arg(child(el, 'm:sub'), ctx)}}^{${arg(child(el, 'm:sup'), ctx)}}`, arg(child(el, 'm:e'), ctx));
    case 'm:rad': return radical(el, ctx);
    case 'm:nary': return nary(el, ctx);
    case 'm:d': return delimited(el, ctx);
    case 'm:func': return func(el, ctx);
    case 'm:acc': return accent(el, ctx);
    case 'm:bar': {
      const e = arg(child(el, 'm:e'), ctx);
      return val(prOf(el, 'm:barPr', 'm:pos')) === 'top' ? `\\overline{${e}}` : `\\underline{${e}}`;
    }
    case 'm:m': {
      const rows = children(el, 'm:mr').map((r) => children(r, 'm:e').map((e) => arg(e, ctx)).join(' & '));
      return rows.length ? `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}` : '';
    }
    case 'm:eqArr': {
      const aligned = { saw: false };
      const rows = children(el, 'm:e').map((e) => seq(e, { ...ctx, align: true, aligned }).trim());
      if (!rows.length) return '';
      const env = aligned.saw ? 'aligned' : 'gathered';
      return `\\begin{${env}}${rows.join(' \\\\ ')}\\end{${env}}`;
    }
    case 'm:box': return arg(child(el, 'm:e'), ctx);
    case 'm:borderBox': return `\\boxed{${arg(child(el, 'm:e'), ctx)}}`;
    case 'm:groupChr': return groupChr(el, ctx);
    case 'm:limLow': return limLow(el, ctx);
    case 'm:limUpp': {
      const eEl = child(el, 'm:e');
      const e = arg(eEl, ctx);
      const lim = arg(child(el, 'm:lim'), ctx);
      if (onlyChild(eEl, 'm:groupChr') && e.startsWith('\\overbrace{')) return `${e}^{${lim}}`;
      return `\\overset{${lim}}{${e}}`;
    }
    case 'm:phant': {
      const e = arg(child(el, 'm:e'), ctx);
      const show = prOf(el, 'm:phantPr', 'm:show');
      return show && !onOff(show) ? `\\phantom{${e}}` : e;
    }
    default:
      if (isPropName(el.name) || IGNORED.has(el.name)) return '';
      ctx.unsupported.push(el.name);
      return '';
  }
}

function mathRun(r: XmlElement, ctx: Ctx): string {
  const rPr = child(r, 'm:rPr');
  const text = runText(r);
  if (onOff(child(rPr, 'm:nor'))) return textMode(text);
  const latex = mathText(text, ctx);
  if (!latex || !/[A-Za-z]/.test(text) || (ctx.align && text.includes('&'))) return latex;
  const wrap = SCRIPT_WRAP[val(child(rPr, 'm:scr')) ?? ''] ?? STYLE_WRAP[val(child(rPr, 'm:sty')) ?? ''];
  return wrap ? `${wrap}{${latex}}` : latex;
}

function fraction(el: XmlElement, ctx: Ctx): string {
  const type = val(prOf(el, 'm:fPr', 'm:type'));
  const num = arg(child(el, 'm:num'), ctx);
  const den = arg(child(el, 'm:den'), ctx);
  const side = (s: string): string => (s !== '' && isSymbol(s) ? s : `{${s}}`);
  if (type === 'lin') return `${side(num)}/${side(den)}`;
  if (type === 'skw') return `{}^{${num}}/_{${den}}`;
  if (type === 'noBar') return `\\genfrac{}{}{0pt}{}{${num}}{${den}}`;
  return `\\frac{${num}}{${den}}`;
}

function radical(el: XmlElement, ctx: Ctx): string {
  const e = arg(child(el, 'm:e'), ctx);
  const deg = onOff(prOf(el, 'm:radPr', 'm:degHide')) ? '' : arg(child(el, 'm:deg'), ctx);
  if (!deg) return `\\sqrt{${e}}`;
  return `\\sqrt[${deg.includes(']') ? `{${deg}}` : deg}]{${e}}`;
}

function nary(el: XmlElement, ctx: Ctx): string {
  const pr = child(el, 'm:naryPr');
  const chr = val(child(pr, 'm:chr')) || '∫';
  const op = NARY[chr] ?? `\\mathop{${mathText(chr, null) || '\\int'}}`;
  const sub = onOff(child(pr, 'm:subHide')) ? '' : arg(child(el, 'm:sub'), ctx);
  const sup = onOff(child(pr, 'm:supHide')) ? '' : arg(child(el, 'm:sup'), ctx);
  let head = op;
  if (sub || sup) {
    const limLoc = val(child(pr, 'm:limLoc'));
    if (limLoc === 'undOvr') head += '\\limits';
    else if (limLoc === 'subSup' && LIMITS_BY_DEFAULT.has(op)) head += '\\nolimits';
    if (sub) head += `_{${sub}}`;
    if (sup) head += `^{${sup}}`;
  }
  return cat(head, arg(child(el, 'm:e'), ctx));
}

/** a delimiter property: absent → the default; present with an empty (or no) value → none (`.`) */
function delimChar(el: XmlElement | undefined, dflt: string): string {
  if (!el) return dflt;
  return val(el) ?? '';
}

function delimited(el: XmlElement, ctx: Ctx): string {
  const pr = child(el, 'm:dPr');
  const beg = delimChar(child(pr, 'm:begChr'), '(');
  const end = delimChar(child(pr, 'm:endChr'), ')');
  const sep = delimChar(child(pr, 'm:sepChr'), '|');
  const d = (c: string): string => (c === '' ? '.' : DELIMS[c] ?? '.');
  const sepLatex = sep === '' ? '' : DELIMS[sep] !== undefined ? `\\middle${DELIMS[sep]}` : mathText(sep, null);
  const parts: string[] = [];
  children(el, 'm:e').forEach((e, k) => {
    if (k > 0 && sepLatex) parts.push(sepLatex);
    parts.push(arg(e, ctx));
  });
  return cat(`\\left${d(beg)}`, ...parts, `\\right${d(end)}`);
}

/** the plain text of an element made of runs only (null when it holds any structure) */
function runsOnlyText(el: XmlElement | undefined): string | null {
  if (!el) return null;
  const kids = children(el).filter((c) => !isPropName(c.name) && !IGNORED.has(c.name));
  if (!kids.length || !kids.every((k) => k.name === 'm:r' || k.name === 'w:r')) return null;
  return kids.map(runText).join('');
}

const onlyChild = (el: XmlElement | undefined, name: string): boolean => {
  const kids = children(el).filter((c) => !isPropName(c.name));
  return kids.length === 1 && kids[0]!.name === name;
};

const ARABIC_NAME_RE = /^[؀-ۿݐ-ݿ\s]+$/;

function func(el: XmlElement, ctx: Ctx): string {
  const fName = child(el, 'm:fName');
  const e = arg(child(el, 'm:e'), ctx);
  // `sin²x`, `log₂8`: a script on a known name → `\sin^{2}x`, `\log_{2}8`
  const kids = children(fName).filter((c) => !isPropName(c.name));
  const scripted = kids.length === 1 && ['m:sSub', 'm:sSup', 'm:sSubSup'].includes(kids[0]!.name) ? kids[0]! : null;
  const scriptedName = scripted ? runsOnlyText(child(scripted, 'm:e'))?.replace(/\s+/g, '') : undefined;
  if (scripted && scriptedName && FUNCS.has(scriptedName)) {
    let head = `\\${scriptedName}`;
    if (scripted.name !== 'm:sSup') head += `_{${arg(child(scripted, 'm:sub'), ctx)}}`;
    if (scripted.name !== 'm:sSub') head += `^{${arg(child(scripted, 'm:sup'), ctx)}}`;
    return cat(head, e);
  }
  const raw = runsOnlyText(fName);
  if (raw !== null) {
    const name = raw.replace(/\s+/g, '');
    if (FUNCS.has(name)) return cat(`\\${name}`, e);
    if (/^[A-Za-z]+$/.test(name)) return cat(`\\operatorname{${name}}`, e);
    const ar = raw.replace(/\s+/g, ' ').trim();
    if (ar && ARABIC_NAME_RE.test(ar)) return cat(`\\text{${ar}}`, e ? '\\,' : '', e);
  }
  return cat(arg(fName, ctx), e);
}

function accent(el: XmlElement, ctx: Ctx): string {
  const chr = val(prOf(el, 'm:accPr', 'm:chr')) || '̂';
  const base = arg(child(el, 'm:e'), ctx);
  let cmd = ACCENTS[chr] ?? '\\hat';
  if (!isSymbol(base)) cmd = WIDE_ACCENTS[cmd] ?? cmd;
  return `${cmd}{${base}}`;
}

function groupChr(el: XmlElement, ctx: Ctx): string {
  const pr = child(el, 'm:groupChrPr');
  const chrEl = child(pr, 'm:chr');
  const chr = chrEl ? (val(chrEl) ?? '') : '⏟';
  const e = arg(child(el, 'm:e'), ctx);
  switch (chr) {
    case '⏟': return `\\underbrace{${e}}`;
    case '⏞': return `\\overbrace{${e}}`;
    case '⏝': return `\\undergroup{${e}}`;
    case '⏜': return `\\overgroup{${e}}`;
    case '': return e;
    default: {
      const sym = mathText(chr, null);
      if (!sym) return e;
      return val(child(pr, 'm:pos')) === 'top' ? `\\overset{${sym}}{${e}}` : `\\underset{${sym}}{${e}}`;
    }
  }
}

function limLow(el: XmlElement, ctx: Ctx): string {
  const eEl = child(el, 'm:e');
  const lim = arg(child(el, 'm:lim'), ctx);
  const name = runsOnlyText(eEl)?.replace(/\s+/g, '');
  if (name && LIMIT_FUNCS.has(name)) return `\\${name}_{${lim}}`;
  const e = arg(eEl, ctx);
  if (onlyChild(eEl, 'm:groupChr') && e.startsWith('\\underbrace{')) return `${e}_{${lim}}`;
  return `\\underset{${lim}}{${e}}`;
}
