/**
 * L-A3 gate «content validation fuzz» (docs/PHASE9-LMS-PLAN.md §7.3, §11.2): a corpus of hostile documents through the
 * server's check (learning/authoring/content-check.ts — the strict schema and limits of @ecms/shared checkLrnDoc, then
 * every formula through KaTeX 0.19.0 + mhchem with throwOnError and a refusing `trust`). Nothing hostile passes, nothing
 * is dropped silently (an unknown node / attribute / mark is an error), every issue names a path, the check never throws
 * and never hangs. The media resolution (`media_unknown`) needs the database: authoring.int.spec.ts.
 */
import { describe, expect, it } from 'vitest';
import { checkLrnDoc, LRN_DOC_LIMITS, lrnKatexOptions, type LrnDocKind } from '@ecms/shared';
import katex from 'katex';
import { formulaIssues, imageNodes, katexHasMhchem, katexProblem } from '../../src/learning/authoring/content-check.js';

const p = (...content: unknown[]) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content }] });
const blocks = (...content: unknown[]) => ({ type: 'doc', schemaVersion: 1, content });
const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const math = (latex: string) => ({ type: 'inlineMath', attrs: { latex } });

/** The full check minus the database: the schema + limits, then KaTeX. */
function check(input: unknown, kind: LrnDocKind = 'lessonBody') {
  const shape = checkLrnDoc(input, kind);
  if (!shape.ok) return shape.issues;
  return formulaIssues(shape.doc);
}

describe('the content check refuses hostile documents (fuzz corpus)', () => {
  const corpus: [string, unknown, string][] = [
    ['an unknown node (script)', blocks({ type: 'script', content: [text('alert(1)')] }), 'schema'],
    ['an unknown node (iframe) inside a list', blocks({ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'iframe', attrs: { src: 'https://x' } }] }] }), 'schema'],
    ['an unknown attribute (style)', blocks({ type: 'paragraph', attrs: { style: 'color:red' }, content: [text('x')] }), 'schema'],
    ['an unknown attribute on a heading (onclick)', blocks({ type: 'heading', attrs: { level: 2, onclick: 'x()' }, content: [text('x')] }), 'schema'],
    ['an unknown mark (strike)', p(text('x', [{ type: 'strike' }])), 'schema'],
    ['an html node', blocks({ type: 'html', html: '<img src=x onerror=alert(1)>' }), 'schema'],
    ['a javascript: link', p(text('click', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])), 'schema'],
    ['a data: link', p(text('click', [{ type: 'link', attrs: { href: 'data:text/html,<script>alert(1)</script>' } }])), 'schema'],
    ['an http: link', p(text('click', [{ type: 'link', attrs: { href: 'http://example.com' } }])), 'schema'],
    ['a link with credentials', p(text('click', [{ type: 'link', attrs: { href: 'https://user:pw@example.com/' } }])), 'schema'],
    ['a protocol-relative link', p(text('click', [{ type: 'link', attrs: { href: '//evil.example/' } }])), 'schema'],
    ['a link with a target attribute', p(text('click', [{ type: 'link', attrs: { href: 'https://example.com', target: '_self' } }])), 'schema'],
    ['a heading of level 1', blocks({ type: 'heading', attrs: { level: 1 }, content: [text('x')] }), 'schema'],
    ['an image without alt', blocks({ type: 'image', attrs: { mediaId: 1, width: 50 } }), 'schema'],
    ['an image with a blank alt', blocks({ type: 'image', attrs: { mediaId: 1, alt: '   ', width: 50 } }), 'schema'],
    ['an image by URL', blocks({ type: 'image', attrs: { src: 'https://evil.example/x.png', alt: 'x', width: 50 } }), 'schema'],
    ['an image with a free width', blocks({ type: 'image', attrs: { mediaId: 1, alt: 'x', width: '9999px' } }), 'schema'],
    ['an image with a string id', blocks({ type: 'image', attrs: { mediaId: '1; drop table', alt: 'x', width: 50 } }), 'schema'],
    ['schemaVersion 2', { type: 'doc', schemaVersion: 2, content: [] }, 'schema'],
    ['a __proto__ key', JSON.parse('{"type":"doc","schemaVersion":1,"content":[],"__proto__":{"polluted":true}}'), 'schema'],
    ['a constructor key on a node', JSON.parse('{"type":"doc","schemaVersion":1,"content":[{"type":"paragraph","constructor":{"prototype":{"x":1}}}]}'), 'schema'],
    ['a giant formula', p(math('x+'.repeat(1001))), 'schema'],
    ['a giant chemistry formula', p({ type: 'chem', attrs: { ce: 'H2O'.repeat(200) } }), 'schema'],
    ['a merged table cell', blocks({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2 }, content: [{ type: 'paragraph' }] }] }] }), 'schema'],
    ['P2 / P3 nodes are not P1 (callout)', blocks({ type: 'callout', attrs: { tone: 'note' }, content: [{ type: 'paragraph' }] }), 'schema'],
    ['P3 blank (cloze)', p({ type: 'blank', attrs: { id: 'b1' } }), 'schema'],
    ['a \\gdef loop', p(math('\\gdef\\a{\\a}\\a')), 'latex_invalid'],
    ['a \\def bomb', p(math('\\def\\a{\\a\\a}\\a')), 'latex_invalid'],
    ['\\href (untrusted)', p(math('\\href{javascript:alert(1)}{x}')), 'latex_invalid'],
    ['\\url (untrusted)', p(math('\\url{https://evil.example}')), 'latex_invalid'],
    ['\\includegraphics (untrusted)', p(math('\\includegraphics{https://evil.example/x.png}')), 'latex_invalid'],
    ['\\htmlClass (untrusted)', p(math('\\htmlClass{x}{y}')), 'latex_invalid'],
    ['\\htmlStyle (untrusted)', p(math('\\htmlStyle{background:url(x)}{y}')), 'latex_invalid'],
    ['an unknown command', p(math('\\unknowncmd')), 'latex_invalid'],
    ['an unclosed group', p(math('\\frac{1}{')), 'latex_invalid'],
    ['bad mhchem', p({ type: 'chem', attrs: { ce: 'H2O \\foo' } }), 'latex_invalid'],
    ['a chem value closing its \\ce{} early', p({ type: 'chem', attrs: { ce: 'A}}' } }), 'latex_invalid'],
    ['a chem value smuggling \\href out of \\ce{}', p({ type: 'chem', attrs: { ce: 'A}\\href{javascript:alert(1)}{x}\\ce{B' } }), 'latex_invalid'],
  ];
  for (const [name, input, code] of corpus) {
    it(`refuses ${name} (${code}) with a path`, () => {
      const issues = check(input);
      expect(issues.length, name).toBeGreaterThan(0);
      expect(issues.map((i) => i.code)).toContain(code);
      for (const i of issues) expect(typeof i.path).toBe('string');
    });
  }

  it('deep nesting → too_deep; too many nodes → too_many_nodes; too much text → too_much_text; > 20 images → too_many_images', () => {
    let deep: unknown = { type: 'paragraph', content: [text('x')] };
    for (let i = 0; i < 10; i++) deep = { type: 'blockquote', content: [deep] };
    expect(check(blocks(deep)).map((i) => i.code)).toContain('too_deep');
    const many = blocks(...Array.from({ length: 1001 }, () => ({ type: 'paragraph', content: [text('a')] })));
    expect(check(many).map((i) => i.code)).toContain('too_many_nodes');
    expect(check(p(text('ب'.repeat(LRN_DOC_LIMITS.maxTextChars + 1)))).map((i) => i.code)).toContain('too_much_text');
    const images = blocks(...Array.from({ length: 21 }, (_, i) => ({ type: 'image', attrs: { mediaId: i + 1, alt: 'x', width: 'auto' } })));
    expect(check(images).map((i) => i.code)).toContain('too_many_images');
  });

  it('a document over its kind\'s byte limit → too_large (a choice is 8 KB, a stem 32 KB)', () => {
    const big = p(text('x'.repeat(9000)));
    expect(check(big, 'choice').map((i) => i.code)).toEqual(['too_large']);
    expect(check(big, 'stem')).toEqual([]);
  });

  it('the latex issue names the formula\'s path and KaTeX\'s message (capped)', () => {
    const issues = check(blocks({ type: 'paragraph', content: [text('a'), math('x^2')] }, { type: 'blockMath', attrs: { latex: '\\frac{1}{' } }));
    expect(issues).toEqual([{ path: 'content.1.attrs.latex', code: 'latex_invalid', message: expect.stringContaining('KaTeX parse error') }]);
    expect(issues[0]!.message.length).toBeLessThanOrEqual(300);
  });

  it('valid content passes: math, mhchem, \\pu, the fixed macros, tables, lists, https links, RTL text with bidi controls kept as text', () => {
    const ok = blocks(
      { type: 'heading', attrs: { level: 2, dir: 'rtl', align: 'center' }, content: [text('قانون نيوتن الثاني')] },
      { type: 'paragraph', attrs: { dir: 'rtl' }, content: [text('القوة '), math('F = ma'), text(' حيث '), math('\\vb{a} \\in \\R^3'), { type: 'hardBreak' }, text('\u202Eعكس\u202C', [{ type: 'bold' }])] },
      { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,\\mathrm{d}x = \\frac{1}{3} \\quad \\dv{y}{x} \\quad \\abs{x} \\quad 30\\degree' } },
      { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } },
      { type: 'paragraph', content: [text('g = '), math('\\pu{9.8 m/s^2}'), text(' '), { type: 'chem', attrs: { ce: 'Fe^{3+}' } }] },
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('أ')] }] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [text('x')] }] }] }] },
      { type: 'paragraph', content: [text('المرجع', [{ type: 'link', attrs: { href: 'https://example.com/a?b=1#c' } }, { type: 'italic' }])] },
      { type: 'image', attrs: { mediaId: 7, alt: 'شكل', width: 75, caption: 'شكل 1' } },
    );
    expect(check(ok)).toEqual([]);
    expect(imageNodes(checkLrnDoc(ok, 'lessonBody').ok ? (ok as never) : (ok as never))).toEqual([{ path: 'content.8', mediaId: 7 }]);
  });

  it('KaTeX on the server has mhchem; a \\gdef in one formula never reaches the next (freshMacros per render)', () => {
    expect(katexHasMhchem()).toBe(true);
    expect(katexProblem('\\gdef\\R{BOOM} \\R', 'math', false)).toBeNull();
    const html = katex.renderToString('\\R', { ...lrnKatexOptions(false), throwOnError: true });
    expect(html).not.toContain('BOOM');
    expect(html).toContain('mathvariant="double-struck">R<');
  });

  it('pathological but bounded inputs end quickly without throwing (nesting, \\rule sizes, huge \\underbrace chains)', () => {
    const t0 = Date.now();
    for (const latex of ['{'.repeat(900) + 'x' + '}'.repeat(900), '\\rule{1000em}{1000em}', '\\underbrace{x}_{'.repeat(60) + 'y' + '}'.repeat(60), '\\sqrt{'.repeat(300) + 'x' + '}'.repeat(300)]) {
      const r = katexProblem(latex.slice(0, 2000), 'math', false);
      expect(r === null || typeof r === 'string').toBe(true);
    }
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});
