/**
 * L-S1 — site-kit/learning-render.ts, the server renderer of «التعلّم» documents (docs/PHASE9-LMS-PLAN.md §7.4, §11.2):
 *  1. THE ESCAPING SNAPSHOT: a hostile document (markup in every text, alt and caption; `\href`, `\url`,
 *     `\includegraphics`, `\htmlClass` and `<script>` inside formulas; a `\gdef`; RTL overrides) renders to the exact
 *     HTML in learn-render.snap.html — review a change of it line by line;
 *  2. nothing in it can run: no element or attribute an attacker chose, no `javascript:`, every link https with the
 *     §7.3 rel, KaTeX's `trust: false` prints the untrusted commands as error text;
 *  3. a document that is not a strict LrnDoc (an unknown node, attribute or mark, a `style`, too deep) renders NOTHING;
 *  4. images only from docMedia, only this center's `/files/t<id>/lrn/…` variants; a missing one shows its alt text;
 *  5. formulas are LTR islands, headings start below the page's, a `\gdef` never leaks into the next formula, a bad
 *     formula renders KaTeX's error (escaped), never a failed page; the 2000-entry LRU.
 */
import { describe, expect, it } from 'vitest';
import { LrnDocSchema, type LrnDoc } from '@ecms/shared';
import { LRN_LINK_REL, katexHtml, lrnDocHasMath, renderLrnDoc, type LrnRenderOpts } from '../../src/site-kit/learning-render.js';
import { lrnImage } from './learn-fixtures.js';

const T = 7;
const opts = (o: Partial<LrnRenderOpts> = {}): LrnRenderOpts => ({
  lang: 'ar', tenantId: T, mediaBase: null,
  media: { 21: [{ w: 640, path: lrnImage(T, 21, 640) }, { w: 1280, path: lrnImage(T, 21, 1280) }], 22: [{ w: 640, path: lrnImage(T + 1, 22, 640) }] },
  ...o,
});
const doc = (...content: unknown[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content } as LrnDoc);
const text = (s: string, marks?: unknown[]) => ({ type: 'text', text: s, ...(marks ? { marks } : {}) });
const para = (...content: unknown[]) => ({ type: 'paragraph', content });

/** The hostile document of the snapshot: every place a value reaches the HTML. */
const HOSTILE = doc(
  { type: 'heading', attrs: { level: 2, dir: 'rtl', align: 'center' }, content: [text('<script>alert(1)</script> عنوان "مقتبس" & \'فاصلة\'')] },
  para(
    text('<img src=x onerror=alert(1)>', [{ type: 'bold' }, { type: 'italic' }]),
    text(' رابط ', [{ type: 'link', attrs: { href: 'https://example.com/a?b=1&c="2"' } }, { type: 'underline' }]),
    { type: 'hardBreak' },
    text('\u202Eعكس الاتجاه\u202C H'),
    text('2', [{ type: 'subscript' }]),
    text('O'),
    text('n', [{ type: 'superscript' }]),
  ),
  para({ type: 'inlineMath', attrs: { latex: '\\href{javascript:alert(1)}{x} + \\url{javascript:alert(2)}' } }),
  { type: 'blockMath', attrs: { latex: '\\includegraphics{https://evil.example/x.png} \\htmlClass{x}{y} \\text{<script>alert(3)</script>}' } },
  para({ type: 'chem', attrs: { ce: '2H2 + O2 -> 2H2O' } }, text(' و '), { type: 'inlineMath', attrs: { latex: '\\frac{1}{2' } }),
  { type: 'chemBlock', attrs: { ce: '</div><script>alert(4)</script>' } },
  { type: 'blockMath', attrs: { latex: '\\gdef\\evil{\\text{leaked}} \\evil' } },
  { type: 'blockMath', attrs: { latex: '\\evil + \\R + \\abs{x} + \\dv{y}{x} + \\pdv{f}{t} + 5\\degree + \\unit{kg} + \\ohm' } },
  { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [para(text('<b>بند</b>'))] }] },
  { type: 'blockquote', content: [para(text('"اقتباس"'))] },
  { type: 'horizontalRule' },
  { type: 'image', attrs: { mediaId: 21, alt: '"><svg onload=alert(5)>', width: 50, caption: '<i>تعليق</i>' } },
  { type: 'image', attrs: { mediaId: 22, alt: 'صورة مركز آخر', width: 'auto' } },
  { type: 'image', attrs: { mediaId: 99, alt: 'صورة محذوفة <x>', width: 100 } },
  { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [para(text('<th>'))] }, { type: 'tableCell', content: [para({ type: 'inlineMath', attrs: { latex: 'a<b' } })] }] }] },
);

describe('the escaping snapshot', () => {
  it('the hostile document is a valid LrnDoc (the snapshot builder would publish it) and renders to the reviewed HTML', async () => {
    expect(LrnDocSchema.safeParse(HOSTILE).success).toBe(true);
    const out = renderLrnDoc(HOSTILE, opts()).html;
    await expect(out.replace(/></g, '>\n<')).toMatchFileSnapshot('./learn-render.snap.html');
  });

  it('nothing in it can run: no attacker element, attribute or scheme; links are https with the §7.3 rel', () => {
    const out = renderLrnDoc(HOSTILE, opts()).html;
    expect(out).not.toMatch(/<script|<img src=x|<svg onload|<iframe|<object|<embed|<b>|<i>|<x>/i);
    // the texts' markup is text: `<th>` once as our own header cell, once escaped from the cell's text
    expect(out.match(/<th>/g)).toHaveLength(1);
    for (const t of ['&lt;script&gt;alert(', '&lt;/script&gt; عنوان &quot;مقتبس&quot; &amp; &#39;فاصلة&#39;', '&lt;img src=x onerror=alert(', '&lt;b&gt;بند&lt;/b&gt;', '&lt;i&gt;تعليق&lt;/i&gt;', '&lt;th&gt;', 'alt="&quot;&gt;&lt;svg onload=alert(5)&gt;"']) expect(out).toContain(t);
    // no event handler attribute on any element (the attribute values are quoted and escaped: their text is not one)
    for (const tag of out.match(/<[a-zA-Z][^>]*>/g) ?? []) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\son[a-z]+\s*=|\sstyle\s*=\s*""\s*on/i);
    expect(out).not.toMatch(/(href|src)="javascript:/i);
    // \includegraphics's address is KaTeX's error text at most, never a resource
    expect(out).not.toMatch(/(src|href|srcset)="[^"]*evil\.example/);
    const hrefs = [...out.matchAll(/<a\s[^>]*>/g)].map((m) => m[0]);
    expect(hrefs).toEqual([`<a href="https://example.com/a?b=1&amp;c=&quot;2&quot;" rel="${LRN_LINK_REL}" target="_blank">`]);
    // every src is one of THIS center's learning variants
    for (const m of out.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) for (const part of m[1]!.split(', ')) expect(part.split(' ')[0]).toMatch(new RegExp(`^/files/t${T}/lrn/`));
    // the untrusted commands are KaTeX's error text, never a link or an image
    expect(out).toContain('\\href');
    expect(out).not.toMatch(/<a [^>]*href="javascript/i);
    expect(out).not.toMatch(/<img [^>]*evil/i);
  });

  it('a \\gdef never leaks into the next formula; the fixed macros expand; a bad formula is KaTeX\'s escaped error', () => {
    const first = katexHtml('\\gdef\\leak{\\text{LEAKED}} \\leak', true);
    expect(first).toContain('LEAKED');
    const next = katexHtml('\\leak', false);
    expect(next).not.toContain('LEAKED');
    // an unknown command is printed as itself in the error colour (strict: 'ignore')
    expect(next).toContain('<span class="mord" style="color:var(--lrn-math-error);">\\leak</span>');
    expect(katexHtml('\\R', false)).toContain('mathbb');
    const bad = katexHtml('\\frac{<b>}{', false);
    expect(bad).toContain('katex-error');
    expect(bad).not.toContain('<b>');
  });
});

describe('documents the renderer refuses: nothing at all', () => {
  const cases: [string, unknown][] = [
    ['an unknown node', doc({ type: 'iframe', attrs: { src: 'https://evil.example' } })],
    ['an unknown attribute', doc({ type: 'paragraph', attrs: { style: 'color:red' }, content: [text('x')] })],
    ['an unknown mark', doc(para(text('x', [{ type: 'code' }])))],
    ['a javascript: link', doc(para(text('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])))],
    ['an http link', doc(para(text('x', [{ type: 'link', attrs: { href: 'http://example.com' } }])))],
    ['an image without alt', doc({ type: 'image', attrs: { mediaId: 21, alt: '', width: 50 } })],
    ['raw HTML in place of a document', '<p>hello</p>'],
    ['a document of another schema version', { type: 'doc', schemaVersion: 2, content: [] }],
    ['a document too deep', doc(((): unknown => { let n: unknown = para(text('x')); for (let i = 0; i < 10; i++) n = { type: 'blockquote', content: [n] }; return n; })())],
    ['null', null],
  ];
  it.each(cases)('%s', (_name, d) => {
    expect(renderLrnDoc(d, opts()).html).toBe('');
  });

  it('a document over its kind\'s bytes renders nothing (a preview ≤ 8 KB)', () => {
    const big = doc(para(text('أ'.repeat(5000))));
    expect(renderLrnDoc(big, opts({ kind: 'preview' })).html).toBe('');
    expect(renderLrnDoc(big, opts({ kind: 'description' })).html).not.toBe('');
  });
});

describe('the output', () => {
  it('formulas are LTR islands; a block formula is a display formula; math is detected', () => {
    const d = doc(para(text('المعادلة '), { type: 'inlineMath', attrs: { latex: 'E=mc^2' } }), { type: 'chemBlock', attrs: { ce: 'H2O' } });
    const out = renderLrnDoc(d, opts()).html;
    expect(out).toMatch(/^<div class="prose lrn-doc"><p dir="auto">المعادلة <span class="lrn-math" dir="ltr"><span class="katex">/);
    expect(out).toContain('<div class="lrn-math-block" dir="ltr"><span class="katex-display">');
    expect(out).toContain('<math xmlns="http://www.w3.org/1998/Math/MathML"');
    expect(lrnDocHasMath(d)).toBe(true);
    expect(lrnDocHasMath(doc(para(text('بلا معادلات'))))).toBe(false);
  });

  it('headings start below the page\'s own (h2 → h3, or h4 under a preview title); alignment and direction are classes and dir', () => {
    const d = doc({ type: 'heading', attrs: { level: 2 }, content: [text('أ')] }, { type: 'heading', attrs: { level: 4, dir: 'ltr', align: 'end' }, content: [text('b')] });
    expect(renderLrnDoc(d, opts()).html).toBe('<div class="prose lrn-doc"><h3 dir="auto">أ</h3><h5 dir="ltr" class="lrn-al-end">b</h5></div>');
    expect(renderLrnDoc(d, opts({ topHeading: 4 })).html).toContain('<h4 dir="auto">أ</h4><h6 dir="ltr"');
  });

  it('images: srcset from docMedia through the media CDN; another center\'s or a missing one → its alt text', () => {
    const d = doc({ type: 'image', attrs: { mediaId: 21, alt: 'رسم', width: 25 } }, { type: 'image', attrs: { mediaId: 22, alt: 'مركز آخر', width: 'auto' } });
    const out = renderLrnDoc(d, opts({ mediaBase: 'https://cdn.example' })).html;
    expect(out).toContain(`<figure class="lrn-img lrn-w-25"><img src="https://cdn.example${lrnImage(T, 21, 1280)}" srcset="https://cdn.example${lrnImage(T, 21, 640)} 640w, https://cdn.example${lrnImage(T, 21, 1280)} 1280w"`);
    expect(out).toContain('alt="رسم" loading="lazy" decoding="async">');
    expect(out).toContain('<figure class="lrn-img lrn-w-auto lrn-img-missing"><p class="lrn-img-alt" dir="auto"><svg class="i" aria-hidden="true" focusable="false"><use href="#i-image"/></svg><span>مركز آخر</span></p></figure>');
    expect(out).not.toContain(`/t${T + 1}/`);
  });

  it('empty paragraphs and headings are left out; an empty document renders nothing', () => {
    expect(renderLrnDoc(doc({ type: 'paragraph' }, { type: 'heading', attrs: { level: 3 } }), opts()).html).toBe('');
    expect(renderLrnDoc(doc(), opts()).html).toBe('');
  });

  it('the bidi embedding / override / isolate controls never reach the page (texts, alts, captions)', () => {
    const d = doc(para(text('\u202Eabc\u202C \u2067x\u2069')), { type: 'image', attrs: { mediaId: 21, alt: 'a\u202Eb', width: 50, caption: '\u202Dc' } });
    const out = renderLrnDoc(d, opts()).html;
    expect(out).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    expect(out).toContain('<p dir="auto">abc x</p>');
    expect(out).toContain('alt="ab"');
    expect(out).toContain('<figcaption dir="auto">c</figcaption>');
  });

  it('numbers in text are left-to-right isolates (the site\'s rule)', () => {
    expect(renderLrnDoc(doc(para(text('الحصة 12 من 20'))), opts()).html).toBe('<div class="prose lrn-doc"><p dir="auto">الحصة <bdi dir="ltr">12</bdi> من <bdi dir="ltr">20</bdi></p></div>');
  });

  it('the LRU: the same formula renders once (the cached string comes back)', () => {
    const a = katexHtml('\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}', true);
    expect(katexHtml('\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}', true)).toBe(a);
    expect(katexHtml('\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}', false)).not.toBe(a);
  });
});
