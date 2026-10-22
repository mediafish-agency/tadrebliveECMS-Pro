/**
 * THE OMML CORPUS (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8): Office Math snippets as Word writes them → the exact LaTeX the
 * walker emits. Every non-empty output is also rendered by KaTeX 0.19 with `throwOnError: true` (the API's content
 * check parses it the same way), so a case that passes here imports cleanly.
 */
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { lrnKatexOptions } from '@ecms/shared';
import { ommlToLatex } from './omml';
import { parseXml } from './xml';

const NS = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ------------------------------------------------------------------ OMML builders (as Word writes them) */

/** a math run; `pr` = the inside of m:rPr */
const r = (t: string, pr = ''): string => `<m:r>${pr ? `<m:rPr>${pr}</m:rPr>` : ''}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t>${esc(t)}</m:t></m:r>`;
const plain = (t: string): string => r(t, '<m:sty m:val="p"/>');
const ctrl = '<m:ctrlPr><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/></w:rPr></m:ctrlPr>';
const e = (x: string, tag = 'm:e'): string => `<${tag}>${x}</${tag}>`;
const frac = (num: string, den: string, type?: string): string =>
  `<m:f><m:fPr>${type ? `<m:type m:val="${type}"/>` : ''}${ctrl}</m:fPr>${e(num, 'm:num')}${e(den, 'm:den')}</m:f>`;
const sup = (base: string, s: string): string => `<m:sSup><m:sSupPr>${ctrl}</m:sSupPr>${e(base)}${e(s, 'm:sup')}</m:sSup>`;
const sub = (base: string, s: string): string => `<m:sSub><m:sSubPr>${ctrl}</m:sSubPr>${e(base)}${e(s, 'm:sub')}</m:sSub>`;
const subSup = (base: string, b: string, t: string): string => `<m:sSubSup><m:sSubSupPr>${ctrl}</m:sSubSupPr>${e(base)}${e(b, 'm:sub')}${e(t, 'm:sup')}</m:sSubSup>`;
const rad = (x: string, deg = '', hide = false): string =>
  `<m:rad><m:radPr>${hide ? '<m:degHide m:val="1"/>' : ''}${ctrl}</m:radPr>${e(deg, 'm:deg')}${e(x)}</m:rad>`;
const nary = (o: { chr?: string; limLoc?: string; subHide?: boolean; supHide?: boolean; lo?: string; hi?: string; body: string }): string =>
  `<m:nary><m:naryPr>${o.chr ? `<m:chr m:val="${o.chr}"/>` : ''}${o.limLoc ? `<m:limLoc m:val="${o.limLoc}"/>` : ''}`
  + `${o.subHide ? '<m:subHide m:val="1"/>' : ''}${o.supHide ? '<m:supHide m:val="1"/>' : ''}${ctrl}</m:naryPr>`
  + `${e(o.lo ?? '', 'm:sub')}${e(o.hi ?? '', 'm:sup')}${e(o.body)}</m:nary>`;
const delim = (items: string[], o: { beg?: string; end?: string; sep?: string } = {}): string =>
  `<m:d><m:dPr>${o.beg !== undefined ? `<m:begChr m:val="${esc(o.beg)}"/>` : ''}${o.sep !== undefined ? `<m:sepChr m:val="${esc(o.sep)}"/>` : ''}`
  + `${o.end !== undefined ? `<m:endChr m:val="${esc(o.end)}"/>` : ''}${ctrl}</m:dPr>${items.map((x) => e(x)).join('')}</m:d>`;
const func = (name: string, x: string): string => `<m:func><m:funcPr>${ctrl}</m:funcPr>${e(name, 'm:fName')}${e(x)}</m:func>`;
const acc = (x: string, chr?: string): string => `<m:acc><m:accPr>${chr ? `<m:chr m:val="${chr}"/>` : ''}${ctrl}</m:accPr>${e(x)}</m:acc>`;
const bar = (x: string, pos?: string): string => `<m:bar><m:barPr>${pos ? `<m:pos m:val="${pos}"/>` : ''}${ctrl}</m:barPr>${e(x)}</m:bar>`;
const limLow = (x: string, lim: string): string => `<m:limLow><m:limLowPr>${ctrl}</m:limLowPr>${e(x)}${e(lim, 'm:lim')}</m:limLow>`;
const limUpp = (x: string, lim: string): string => `<m:limUpp><m:limUppPr>${ctrl}</m:limUppPr>${e(x)}${e(lim, 'm:lim')}</m:limUpp>`;
const groupChr = (x: string, chr?: string, pos?: string): string =>
  `<m:groupChr><m:groupChrPr>${chr ? `<m:chr m:val="${chr}"/>` : ''}${pos ? `<m:pos m:val="${pos}"/>` : ''}${ctrl}</m:groupChrPr>${e(x)}</m:groupChr>`;
const matrix = (rows: string[][]): string =>
  `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${rows[0]!.length}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs>${ctrl}</m:mPr>`
  + rows.map((row) => `<m:mr>${row.map((c) => e(c)).join('')}</m:mr>`).join('') + '</m:m>';
const eqArr = (rows: string[]): string => `<m:eqArr><m:eqArrPr>${ctrl}</m:eqArrPr>${rows.map((x) => e(x)).join('')}</m:eqArr>`;

/** [name, the inside of an m:oMath, the expected LaTeX] */
const CORPUS: [string, string, string][] = [
  // runs and symbols
  ['a plain run', r('x+1'), 'x+1'],
  ['math-mode spaces are dropped', r('a = b + c'), 'a=b+c'],
  ['Greek letters', r('α+β=γ'), '\\alpha+\\beta=\\gamma'],
  ['a control word before a letter gets a space', r('αx+2πr'), '\\alpha x+2\\pi r'],
  ['upper-case Greek and the variant forms', r('ΔΩφϕεϵθϑ'), '\\Delta\\Omega\\varphi\\phi\\varepsilon\\epsilon\\theta\\vartheta'],
  ['Greek capitals that are Latin letters', r('ΑΒΜ'), 'ABM'],
  ['operators', r('a×b÷c±d∓e·f−g'), 'a\\times b\\div c\\pm d\\mp e\\cdot f-g'],
  ['relations', r('a≤b≥c≠d≈e≡f∝g'), 'a\\le b\\ge c\\ne d\\approx e\\equiv f\\propto g'],
  ['arrows', r('p→q⇒r⇔s←t↔u'), 'p\\rightarrow q\\Rightarrow r\\Leftrightarrow s\\leftarrow t\\leftrightarrow u'],
  ['sets', r('x∈A∉B⊂C⊆D∪E∩F'), 'x\\in A\\notin B\\subset C\\subseteq D\\cup E\\cap F'],
  ['quantifiers and calculus symbols', r('∀ε∃δ∂f∇g∞'), '\\forall\\varepsilon\\exists\\delta\\partial f\\nabla g\\infty'],
  ['a control word before a digit gets a space', r('×2'), '\\times 2'],
  ['degrees and primes', r('30°+f′+g″'), "30{}^{\\circ}+f'+g''"],
  ['ellipsis', r('1,2,…,n'), '1,2,\\ldots,n'],
  ['LaTeX specials are escaped', r('#$%&_{}'), '\\#\\$\\%\\&\\_\\{\\}'],
  ['backslash, caret and tilde', r('a\\b^c~d'), 'a\\backslash b\\text{\\textasciicircum}c\\sim d'],
  ['Arabic letters and digits become \\text islands', r('س+ص=٥'), '\\text{س}+\\text{ص}=\\text{٥}'],
  ['Arabic words keep their inner space', r('المساحة = ط نق'), '\\text{المساحة}=\\text{ط نق}'],
  ['Word math-italic letters fold to ASCII', r('𝑥+𝑦=𝟐'), 'x+y=2'],
  ['invisible operators are dropped', r('f⁡(x)⁢y'), 'f(x)y'],
  ['normal text (m:nor)', r('if x > 0 & y', '<m:nor/>'), '\\text{if x > 0 \\& y}'],
  ['upright style (m:sty p)', plain('kg'), '\\mathrm{kg}'],
  ['bold style (m:sty b)', r('v', '<m:sty m:val="b"/>'), '\\mathbf{v}'],
  ['double-struck script (m:scr)', r('R', '<m:scr m:val="double-struck"/><m:sty m:val="p"/>'), '\\mathbb{R}'],
  ['a set symbol', r('x∈ℝ'), 'x\\in\\mathbb{R}'],
  // fractions
  ['a fraction', frac(r('a'), r('b')), '\\frac{a}{b}'],
  ['a linear fraction', frac(r('x+1'), r('2'), 'lin'), '{x+1}/2'],
  ['a fraction without a bar', frac(r('n'), r('k'), 'noBar'), '\\genfrac{}{}{0pt}{}{n}{k}'],
  ['a skewed fraction', frac(r('1'), r('2'), 'skw'), '{}^{1}/_{2}'],
  // scripts
  ['a superscript', sup(r('x'), r('2')), 'x^{2}'],
  ['a subscript', sub(r('a'), r('n')), 'a_{n}'],
  ['sub and sup', subSup(r('x'), r('i'), r('2')), 'x_{i}^{2}'],
  ['a pre-script (isotope)', `<m:sPre><m:sPrePr>${ctrl}</m:sPrePr>${e(r('6'), 'm:sub')}${e(r('12'), 'm:sup')}${e(r('C'))}</m:sPre>`, '{}_{6}^{12}C'],
  ['a scripted base is braced (no double superscript)', sup(sup(r('x'), r('2')), r('3')), '{x^{2}}^{3}'],
  ['a multi-symbol base is braced', sup(delim([r('x+1')]), r('2')), '{\\left(x+1\\right)}^{2}'],
  ['an upright base needs no braces', sub(plain('H'), r('2')) + plain('O'), '\\mathrm{H}_{2}\\mathrm{O}'],
  ['chemistry: sulfuric acid', sub(r('H'), r('2')) + r('S') + sub(r('O'), r('4')), 'H_{2}SO_{4}'],
  ['chemistry: an ion with a charge', subSup(r('SO'), r('4'), r('2−')), '{SO}_{4}^{2-}'],
  // radicals
  ['a square root', rad(r('x')), '\\sqrt{x}'],
  ['a cube root', rad(r('x'), r('3')), '\\sqrt[3]{x}'],
  ['a hidden degree', rad(r('x'), '', true), '\\sqrt{x}'],
  ['nesting: a fraction inside a radical inside a superscript', sup(r('e'), rad(frac(r('1'), r('2')))), 'e^{\\sqrt{\\frac{1}{2}}}'],
  ['nesting: a radical of a fraction, squared', sup(rad(frac(r('a'), r('b'))), r('2')), '{\\sqrt{\\frac{a}{b}}}^{2}'],
  ['a physics formula', r('F=') + frac(r('G') + sub(r('m'), r('1')) + sub(r('m'), r('2')), sup(r('r'), r('2'))), 'F=\\frac{Gm_{1}m_{2}}{r^{2}}'],
  ['the quadratic formula', r('x=') + frac(r('−b±') + rad(sup(r('b'), r('2')) + r('−4ac')), r('2a')), 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}'],
  // n-ary
  ['a sum with limits under and over', nary({ chr: '∑', limLoc: 'undOvr', lo: r('i=1'), hi: r('n'), body: sub(r('x'), r('i')) }), '\\sum\\limits_{i=1}^{n}x_{i}'],
  ['a sum with side limits', nary({ chr: '∑', limLoc: 'subSup', lo: r('k'), supHide: true, body: sub(r('a'), r('k')) }), '\\sum\\nolimits_{k}a_{k}'],
  ['an integral (the default operator)', nary({ limLoc: 'subSup', lo: r('0'), hi: r('1'), body: r('xⅆx') }), '\\int_{0}^{1}x\\mathrm{d}x'],
  ['a contour integral without limits', nary({ chr: '∮', subHide: true, supHide: true, body: r('E·ⅆA') }), '\\oint E\\cdot\\mathrm{d}A'],
  ['a double integral', nary({ chr: '∬', limLoc: 'subSup', lo: r('D'), supHide: true, body: r('f') }), '\\iint_{D}f'],
  ['a product and a union', nary({ chr: '∏', limLoc: 'undOvr', lo: r('k=1'), hi: r('n'), body: r('k') }) + r('=') + nary({ chr: '⋃', subHide: true, supHide: true, body: sub(r('A'), r('i')) }), '\\prod\\limits_{k=1}^{n}k=\\bigcup A_{i}'],
  // delimiters
  ['parentheses (the default)', delim([r('x+1')]), '\\left(x+1\\right)'],
  ['brackets with a comma inside', delim([r('a,b')], { beg: '[', end: ']' }), '\\left[a,b\\right]'],
  ['a set with the default separator', delim([r('x'), r('x>0')], { beg: '{', end: '}' }), '\\left\\{x\\middle|x>0\\right\\}'],
  ['a non-delimiter separator', delim([r('a'), r('b')], { sep: ',' }), '\\left(a,b\\right)'],
  ['absolute value', delim([r('x')], { beg: '|', end: '|' }), '\\left|x\\right|'],
  ['angle brackets', delim([r('v')], { beg: '⟨', end: '⟩' }), '\\left\\langle v\\right\\rangle'],
  ['a piecewise function (empty end delimiter, an equation array)', r('f(x)=') + delim([eqArr([r('x,x≥0'), r('−x,x<0')])], { beg: '{', end: '' }),
    'f(x)=\\left\\{\\begin{gathered}x,x\\ge 0 \\\\ -x,x<0\\end{gathered}\\right.'],
  // functions
  ['sin', func(plain('sin'), r('x')), '\\sin x'],
  ['log with a base', func(sub(plain('log'), r('2')), r('8')), '\\log_{2}8'],
  ['sin squared', func(sup(plain('sin'), r('2')), r('x')) + r('+') + func(sup(plain('cos'), r('2')), r('x')) + r('=1'), '\\sin^{2}x+\\cos^{2}x=1'],
  ['a limit', func(limLow(plain('lim'), r('x→0')), frac(func(plain('sin'), r('x')), r('x'))), '\\lim_{x\\rightarrow 0}\\frac{\\sin x}{x}'],
  ['an unknown function name', func(plain('sgn'), r('x')), '\\operatorname{sgn}x'],
  ['an Arabic function name', func(r('جا'), r('س')), '\\text{جا}\\,\\text{س}'],
  ['an Arabic trigonometric identity', func(r('جا'), r('θ')) + r('÷') + func(r('جتا'), r('θ')) + r('=') + func(r('ظا'), r('θ')), '\\text{جا}\\,\\theta\\div\\text{جتا}\\,\\theta=\\text{ظا}\\,\\theta'],
  // accents and bars
  ['the default accent (hat)', acc(r('x')), '\\hat{x}'],
  ['a vector', acc(r('v'), '⃗'), '\\vec{v}'],
  ['a vector over two letters stretches', acc(r('AB'), '⃗'), '\\overrightarrow{AB}'],
  ['tilde, dot, double dot', acc(r('a'), '̃') + acc(r('x'), '̇') + acc(r('x'), '̈'), '\\tilde{a}\\dot{x}\\ddot{x}'],
  ['bar, check, breve', acc(r('x'), '̅') + acc(r('c'), '̌') + acc(r('u'), '̆'), '\\bar{x}\\check{c}\\breve{u}'],
  ['a wide hat', acc(r('xy'), '̂'), '\\widehat{xy}'],
  ['an overbar', bar(r('AB'), 'top'), '\\overline{AB}'],
  ['an underbar (the default position)', bar(r('x')), '\\underline{x}'],
  // matrices and arrays
  ['a matrix in parentheses', delim([matrix([[r('a'), r('b')], [r('c'), r('d')]])]), '\\left(\\begin{matrix}a & b \\\\ c & d\\end{matrix}\\right)'],
  ['a determinant', delim([matrix([[r('1'), r('2')], [r('3'), r('4')]])], { beg: '|', end: '|' }), '\\left|\\begin{matrix}1 & 2 \\\\ 3 & 4\\end{matrix}\\right|'],
  ['an equation array', eqArr([r('x+y=5'), r('x−y=1')]), '\\begin{gathered}x+y=5 \\\\ x-y=1\\end{gathered}'],
  ['an aligned equation array (Word\'s & marks)', eqArr([r('x&=1'), r('y&=2')]), '\\begin{aligned}x&=1 \\\\ y&=2\\end{aligned}'],
  // boxes, groups, limits
  ['a box keeps its content', `<m:box><m:boxPr>${ctrl}</m:boxPr>${e(r('dx'))}</m:box>`, 'dx'],
  ['a border box', `<m:borderBox><m:borderBoxPr>${ctrl}</m:borderBoxPr>${e(r('E=m') + sup(r('c'), r('2')))}</m:borderBox>`, '\\boxed{E=mc^{2}}'],
  ['an underbrace (the default group character)', groupChr(r('a+b')), '\\underbrace{a+b}'],
  ['an underbrace with a label', limLow(groupChr(r('a+⋯+a'), '⏟'), r('n')), '\\underbrace{a+\\cdots+a}_{n}'],
  ['an overbrace with a label', limUpp(groupChr(r('1+1'), '⏞', 'top'), r('2')), '\\overbrace{1+1}^{2}'],
  ['an arrow under a group (a reaction condition)', groupChr(r('Δ'), '→'), '\\underset{\\rightarrow}{\\Delta}'],
  ['an arrow over a group', groupChr(r('AB'), '→', 'top'), '\\overset{\\rightarrow}{AB}'],
  ['a lower limit', limLow(r('A'), r('n')), '\\underset{n}{A}'],
  ['max with a lower limit', limLow(plain('max'), r('x∈S')), '\\max_{x\\in S}'],
  ['an upper limit', limUpp(r('='), plain('def')), '\\overset{\\mathrm{def}}{=}'],
  ['a phantom shows its content', `<m:phant><m:phantPr>${ctrl}</m:phantPr>${e(r('x'))}</m:phant>`, 'x'],
  ['a hidden phantom', `<m:phant><m:phantPr><m:show m:val="0"/>${ctrl}</m:phantPr>${e(r('x'))}</m:phant>`, '\\phantom{x}'],
  // revisions and noise
  ['an inserted run is kept, a deleted one dropped', `<w:ins w:id="1" w:author="a">${r('a')}</w:ins><w:del w:id="2" w:author="a">${r('b')}</w:del>${r('+c')}`, 'a+c'],
  ['bookmarks and proofing marks are ignored', `<w:bookmarkStart w:id="0" w:name="x"/>${r('x')}<w:proofErr w:type="spellStart"/><w:bookmarkEnd w:id="0"/>`, 'x'],
];

const render = (latex: string, display = false): void => {
  katex.renderToString(latex, { ...lrnKatexOptions(display), throwOnError: true });
};

describe('OMML → LaTeX: the corpus', () => {
  it('has at least 45 cases', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(45);
  });

  it.each(CORPUS)('%s', (_name, inner, expected) => {
    const out = ommlToLatex(parseXml(`<m:oMath ${NS}>${inner}</m:oMath>`));
    expect(out.unsupported).toEqual([]);
    expect(out.latex).toBe(expected);
    if (out.latex) {
      expect(() => render(out.latex)).not.toThrow();
      expect(() => render(out.latex, true)).not.toThrow();
    }
  });
});

describe('OMML → LaTeX: paragraphs and unsupported elements', () => {
  it('an m:oMathPara with two formulas becomes one gathered block', () => {
    const out = ommlToLatex(parseXml(`<m:oMathPara ${NS}><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr><m:oMath>${r('a=1')}</m:oMath><m:oMath>${r('b=2')}</m:oMath></m:oMathPara>`));
    expect(out).toEqual({ latex: '\\begin{gathered}a=1 \\\\ b=2\\end{gathered}', unsupported: [] });
    expect(() => render(out.latex, true)).not.toThrow();
  });

  it('an m:oMathPara with one formula is that formula', () => {
    expect(ommlToLatex(parseXml(`<m:oMathPara ${NS}><m:oMath>${sup(r('x'), r('2'))}</m:oMath></m:oMathPara>`)).latex).toBe('x^{2}');
  });

  it('an unknown element is reported once and emits nothing', () => {
    const out = ommlToLatex(parseXml(`<m:oMath ${NS}>${r('x=')}<m:foo><m:e>${r('y')}</m:e></m:foo>${r('+')}<m:foo/>${frac(r('1'), '<m:bogus/>')}</m:oMath>`));
    expect(out.unsupported).toEqual(['m:foo', 'm:bogus']);
    expect(out.latex).toBe('x=+\\frac{1}{}');
    expect(() => render(out.latex)).not.toThrow();
  });

  it('a single structure can be converted on its own', () => {
    expect(ommlToLatex(parseXml(`<m:f ${NS}>${e(r('1'), 'm:num')}${e(r('x'), 'm:den')}</m:f>`)).latex).toBe('\\frac{1}{x}');
  });

  it('an empty formula is empty', () => {
    expect(ommlToLatex(parseXml(`<m:oMath ${NS}><m:r><m:t> </m:t></m:r></m:oMath>`))).toEqual({ latex: '', unsupported: [] });
  });

  it('a prime after a group never makes a double superscript', () => {
    const out = ommlToLatex(parseXml(`<m:oMath ${NS}>${sup(r('x'), r('2'))}${r('′')}</m:oMath>`));
    expect(out.latex).toBe("x^{2}{}'");
    expect(() => render(out.latex)).not.toThrow();
  });
});
