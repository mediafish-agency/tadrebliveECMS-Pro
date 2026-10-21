import { describe, expect, it } from 'vitest';
import katex from 'katex';
import 'katex/contrib/mhchem';
import { LRN_PALETTES, LRN_PALETTE_GROUP_KEYS, chemLatex, lrnKatexOptions } from '@ecms/shared';
import { blockAlign, blockDir, imageSources, imageWidthCss, orderedMarks, safeHref } from './lrn-render';

describe('the renderer\'s rules (lrn-render.ts)', () => {
  it('links: https only, no credentials, ≤ 500 characters', () => {
    expect(safeHref('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'https://u:p@example.com', '//example.com', 'https:/x', ` https://example.com`, `https://example.com/${'a'.repeat(500)}`, 42, null]) {
      expect(safeHref(bad), String(bad)).toBeNull();
    }
  });

  it('marks nest link → bold → italic → underline → sub / sup, once each; an unsafe link and a sub+sup pair are cut', () => {
    expect(orderedMarks([{ type: 'superscript' }, { type: 'bold' }, { type: 'link', attrs: { href: 'https://a.example' } }, { type: 'italic' }]).map((m) => m.type))
      .toEqual(['link', 'bold', 'italic', 'superscript']);
    expect(orderedMarks([{ type: 'link', attrs: { href: 'javascript:x' } }, { type: 'bold' }, { type: 'bold' }]).map((m) => m.type)).toEqual(['bold']);
    expect(orderedMarks([{ type: 'subscript' }, { type: 'superscript' }]).map((m) => m.type)).toEqual(['subscript']);
    expect(orderedMarks(undefined)).toEqual([]);
  });

  it('direction and alignment: the stored value or auto / none', () => {
    expect(blockDir(undefined)).toBe('auto');
    expect(blockDir('rtl')).toBe('rtl');
    expect(blockDir('auto')).toBe('auto');
    expect(blockAlign('center')).toBe('center');
    expect(blockAlign(undefined)).toBeNull();
  });

  it('images resolve through docMedia only, to /files/ paths; a missing id → null (the alt text is shown)', () => {
    const media = { 7: [{ w: 1280, path: '/files/t1/lrn/ab/x-1280.webp' }, { w: 640, path: '/files/t1/lrn/ab/x-640.webp' }] };
    expect(imageSources(7, 50, media)).toEqual({
      src: '/files/t1/lrn/ab/x-640.webp',
      srcset: '/files/t1/lrn/ab/x-640.webp 640w, /files/t1/lrn/ab/x-1280.webp 1280w',
      sizes: '(max-width: 760px) 50vw, 380px',
    });
    expect(imageSources(8, 'auto', media)).toBeNull();
    expect(imageSources(7, 'auto', null)).toBeNull();
    expect(imageSources(9, 'auto', { 9: [{ w: 640, path: 'https://evil.example/x.webp' }, { w: 640, path: 'javascript:x' }] })).toBeNull();
    expect(imageSources(9, 'auto', { 9: [{ w: 320, path: '/files/t1/lrn/aa/y-320.webp' }] })?.src).toBe('/files/t1/lrn/aa/y-320.webp');
    expect(imageWidthCss('auto')).toBeNull();
    expect(imageWidthCss(75)).toBe('75%');
  });
});

describe('KaTeX with the shared options (§7.4–§7.5)', () => {
  const render = (latex: string, display = false): string => katex.renderToString(latex, lrnKatexOptions(display));

  it('renders HTML + MathML (screen readers), the fixed macros and mhchem', () => {
    const out = render('\\abs{x} + \\dv{y}{x} + \\R');
    expect(out).toContain('<math');
    expect(out).toContain('class="katex-html" aria-hidden="true"');
    expect(render(chemLatex('2H2 + O2 -> 2H2O'), true)).toContain('katex-display');
    expect(render('\\pu{9.8 m/s^2}')).not.toContain('katex-error');
  });

  it('never throws; an error is rendered in --lrn-math-error', () => {
    const out = render('\\frac{1}{');
    expect(out).toContain('katex-error');
    expect(out).toContain('var(--lrn-math-error)');
  });

  it('trust is false: \\href / \\url / \\includegraphics / \\htmlClass draw no link, image or attribute', () => {
    for (const s of ['\\href{javascript:alert(1)}{x}', '\\url{https://evil.example}', '\\includegraphics{https://evil.example/x.png}', '\\htmlClass{x}{y}', '\\htmlStyle{color:red}{y}', '\\htmlData{a=b}{y}']) {
      const out = render(s);
      expect(out, s).not.toMatch(/<a |<img |href=|src=|data-a=/);
    }
  });

  it('a \\gdef in one formula never leaks into the next (freshMacros)', () => {
    const before = render('\\leak');
    render('\\gdef\\leak{LEAKED} x');
    expect(render('\\leak')).toBe(before);
    // (the control: one shared macros object WOULD leak)
    const shared = lrnKatexOptions(false);
    katex.renderToString('\\gdef\\leak{L} x', shared);
    expect(katex.renderToString('\\leak', shared)).not.toBe(before);
  });

  it('maxExpand stops a macro bomb instead of hanging', () => {
    const out = render('\\def\\a{\\a\\a}\\a');
    expect(out).toContain('katex-error');
  });
});

describe('the formula palettes (W1\'s entries of packages/shared/src/learning/palettes.ts)', () => {
  it('8 groups in the contract\'s order, each with entries, bilingual labels, no duplicate in a group', () => {
    expect(LRN_PALETTES.map((g) => g.key)).toEqual([...LRN_PALETTE_GROUP_KEYS]);
    for (const g of LRN_PALETTES) {
      expect(g.entries.length, g.key).toBeGreaterThanOrEqual(8);
      expect(new Set(g.entries.map((e) => e.latex)).size, g.key).toBe(g.entries.length);
      for (const e of g.entries) {
        expect(e.label.ar.trim(), e.latex).not.toBe('');
        expect(e.label.en.trim(), e.latex).not.toBe('');
        expect(e.label.ar, e.latex).toMatch(/[\u0600-\u06FF]/);
        if (e.kind === 'wrap') expect(e.latex, e.latex).toContain('#?');
      }
    }
  });

  it('every entry renders with KaTeX + mhchem + the fixed macros (placeholders as □), strictly', () => {
    for (const g of LRN_PALETTES) {
      for (const e of g.entries) {
        const tex = e.latex.replaceAll('#?', '\\square');
        expect(() => katex.renderToString(tex, { ...lrnKatexOptions(false), throwOnError: true }), `${g.key}: ${e.latex}`).not.toThrow();
      }
    }
  });

  it('the chemistry group is mhchem: each entry is one \\ce{…} (the chemistry tab inserts its inside)', () => {
    const chem = LRN_PALETTES.find((g) => g.key === 'chemistry')!;
    for (const e of chem.entries) expect(e.latex, e.latex).toMatch(/^\\ce\{.*\}$/);
  });
});
