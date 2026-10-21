/**
 * L-W1's editor specs in a REAL browser (ProseMirror's paste parser needs a DOM; the repo has no jsdom): esbuild bundles
 * the editor's exact schema (lrn-extensions.ts) + the mapper + @ecms/shared, Chromium (the repo's Playwright) runs it
 * on a blank page, no Angular. Covers §7.3 «Paste»: what any pasted HTML can and cannot bring in, the formulas pasted
 * from web pages, image files handed to the upload flow, and the editor's round trip of every node type.
 */
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from '@playwright/test';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { docText, type LrnDoc } from '@ecms/shared';
import { LRN_DOC_ALL_NODES } from './lrn-doc.testing';

const HERE = dirname(fileURLToPath(import.meta.url));

const ENTRY = `
import { Editor } from '@tiptap/core';
import { checkLrnDoc } from '@ecms/shared';
import { lrnExtensions } from './lrn-extensions';
import { fromLrnDoc, toLrnDoc } from './lrn-doc-mapper';

const files = [];
const host = document.createElement('div');
document.body.appendChild(host);
const editor = new Editor({
  element: host,
  textDirection: 'auto',
  extensions: lrnExtensions({ onImageFiles: (f, pos) => files.push({ names: f.map((x) => x.name), pos }) }),
});
const result = () => {
  const report = [];
  const doc = toLrnDoc(editor.getJSON(), report);
  const check = checkLrnDoc(doc, 'lessonBody');
  return { doc, report, ok: check.ok, issues: check.ok ? [] : check.issues, html: host.innerHTML, files: files.splice(0) };
};
window.lrn = {
  paste(html) {
    editor.commands.setContent('');
    editor.view.pasteHTML(html);
    return result();
  },
  pasteFiles(names, html) {
    editor.commands.setContent('<p>x</p>');
    const dt = new DataTransfer();
    for (const n of names) dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], n, { type: n.endsWith('.svg') ? 'image/svg+xml' : 'image/png' }));
    if (html) dt.setData('text/html', html);
    editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    return result();
  },
  load(doc) {
    editor.commands.setContent(fromLrnDoc(doc));
    return result();
  },
};
`;

interface Result {
  doc: LrnDoc;
  report: string[];
  ok: boolean;
  issues: unknown[];
  html: string;
  files: { names: string[]; pos: number | null }[];
}

let browser: Browser;
let page: Page;
const pageErrors: string[] = [];

beforeAll(async () => {
  const out = await build({
    stdin: { contents: ENTRY, resolveDir: HERE, loader: 'ts', sourcefile: 'harness.ts' },
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent',
  });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.setContent('<!doctype html><html lang="ar" dir="rtl"><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0]!.text });
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const paste = (html: string): Promise<Result> => page.evaluate((h) => (window as unknown as { lrn: { paste(h: string): Result } }).lrn.paste(h), html);
const json = (r: Result): string => JSON.stringify(r.doc);

/** Nothing of these may survive a paste, anywhere in the document's JSON. */
const BANNED = [/script/i, /onerror|onclick|onload|onmouseover/i, /javascript:/i, /iframe/i, /style/i, /data:/i, /http:\/\//i, /evil/i, /<|>/];

describe('paste sanitization (§7.3): pasted HTML can only bring in LrnDoc content', () => {
  const corpus: [string, string][] = [
    ['script', '<p>نص <script>alert(1)</script>عربي</p>'],
    ['event handlers + styles + classes', '<p style="color:red;font-size:40px" onclick="steal()" class="x" id="y" data-x="1">فقرة</p>'],
    ['iframe / object / embed / form', '<iframe src="https://evil.example"></iframe><object data="https://evil.example/x"></object><embed src="https://evil.example/e"><form action="https://evil.example"><input value="v"><button>زر</button></form><p>بعد</p>'],
    ['svg with a script', '<svg onload="x()"><script>alert(1)</script><text>نص</text></svg><p>ب</p>'],
    ['javascript: / http / credentials links', '<p><a href="javascript:alert(1)">أ</a> <a href="http://evil.example">ب</a> <a href="https://u:p@evil.example">ج</a> <a href="data:text/html,x">د</a></p>'],
    ['foreign images', '<p>قبل</p><img src="https://evil.example/x.png" onerror="alert(1)"><img src="data:image/png;base64,iVBORw0KGgo="><p>بعد</p>'],
    ['style / link / meta / base tags', '<style>p{color:red}</style><link rel="stylesheet" href="https://evil.example/x.css"><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/"><p>نص</p>'],
    ['Word HTML', `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>.MsoNormal{mso-style-name:x}</style></head><body><p class=MsoNormal style='margin:0;mso-line-height-rule:exactly'><span style='font-family:"Arial",sans-serif;color:#C00000'>درس <b>مهم</b><o:p></o:p></span></p><p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span>1.</span><![endif]>بند</p></body></html>`],
    ['code, strike, mark, font, colours', '<pre><code>let x = 1;</code></pre><p><s>مشطوب</s> <mark>مظلل</mark> <font color="red" face="Comic Sans">خط</font> <span style="background:yellow">لون</span> <code>c</code></p>'],
    ['headings h1–h6', '<h1>واحد</h1><h2>اثنان</h2><h3>ثلاثة</h3><h4>أربعة</h4><h5>خمسة</h5><h6>ستة</h6>'],
    ['tables with spans, lists and images inside', '<table style="width:900px" border="1"><tr><th colspan="2" style="background:red">رأس</th></tr><tr><td rowspan="2"><ul><li>بند</li></ul></td><td><img src="https://evil.example/i.png">خلية</td></tr><tr><td>ج</td></tr></table>'],
    ['nested blockquotes and lists', '<blockquote><blockquote><ol start="3"><li><p>أ</p><ul><li>ب</li></ul></li></ol></blockquote></blockquote>'],
    ['attributes on our own markup', '<span data-lrn="math" data-latex="x^2" onmouseover="x()" style="color:red">x^2</span><figure data-lrn="image" data-media-id="9" data-width="999" onclick="y()"><img alt="بديل" src="https://evil.example/z.png"></figure>'],
  ];

  for (const [name, html] of corpus) {
    it(`${name}: a valid LrnDoc with nothing of the markup left`, async () => {
      const r = await paste(html);
      expect(r.ok, JSON.stringify(r.issues)).toBe(true);
      for (const re of BANNED) expect(json(r), String(re)).not.toMatch(re);
    });
  }

  it('keeps what is legitimate: text, marks, https links, our formulas, lists and tables', async () => {
    // (a paste's FIRST block merges into the paragraph at the cursor and takes its attributes: ProseMirror's rule)
    const r = await paste('<p>مقدمة</p><p dir="rtl" style="text-align:center"><b>عريض</b> <i>مائل</i> <u>تحته خط</u> H<sub>2</sub>O x<sup>2</sup> <a href="https://example.com/a?b=1" target="_self" rel="opener">رابط</a></p><ul><li>بند</li></ul><table><tr><td>خلية</td></tr></table>');
    expect(r.ok).toBe(true);
    expect(r.doc.content[1]).toEqual({
      type: 'paragraph',
      attrs: { dir: 'rtl', align: 'center' },
      content: [
        { type: 'text', text: 'عريض', marks: [{ type: 'bold' }] }, { type: 'text', text: ' ' },
        { type: 'text', text: 'مائل', marks: [{ type: 'italic' }] }, { type: 'text', text: ' ' },
        { type: 'text', text: 'تحته خط', marks: [{ type: 'underline' }] }, { type: 'text', text: ' H' },
        { type: 'text', text: '2', marks: [{ type: 'subscript' }] }, { type: 'text', text: 'O x' },
        { type: 'text', text: '2', marks: [{ type: 'superscript' }] }, { type: 'text', text: ' ' },
        { type: 'text', text: 'رابط', marks: [{ type: 'link', attrs: { href: 'https://example.com/a?b=1' } }] },
      ],
    });
    expect(r.doc.content.map((b) => b.type)).toEqual(['paragraph', 'paragraph', 'bulletList', 'table']);
    // the editor's own link markup is ours, whatever the paste said
    expect(r.html).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(r.html).not.toContain('opener"');
  });

  it('unsafe links lose the link, never the text', async () => {
    const r = await paste('<p><a href="javascript:alert(1)">أ</a><a href="http://x.example">ب</a></p>');
    expect(docText(r.doc)).toBe('أب');
    expect(json(r)).not.toContain('"link"');
  });

  it('formulas pasted from a KaTeX page or MathML (Wikipedia) become formula nodes from their TeX annotation', async () => {
    const katexInline = '<span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base">x2</span></span></span>';
    const katexBlock = '<span class="katex-display"><span class="katex"><span class="katex-mathml"><math display="block"><semantics><mrow></mrow><annotation encoding="application/x-tex">\\frac{a}{b}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">ab</span></span></span>';
    const mathml = '<math alttext="{\\displaystyle E=mc^{2}}" display="inline"><semantics><mrow></mrow><annotation encoding="application/x-tex">E=mc^{2}</annotation></semantics></math>';
    const r = await paste(`<p>قبل ${katexInline} بعد</p>${katexBlock}<p>${mathml}</p>`);
    expect(r.ok).toBe(true);
    expect(r.doc.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'قبل ' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }, { type: 'text', text: ' بعد' }] },
      { type: 'blockMath', attrs: { latex: '\\frac{a}{b}' } },
      { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'E=mc^{2}' } }] },
    ]);
  });

  it('a copy inside the editor keeps our nodes (formulas, chemistry, images with their media id)', async () => {
    const r = await paste('<p>أ <span data-lrn="math" data-latex="\\sqrt{2}">√2</span> <span data-lrn="chem" data-ce="H2O">H2O</span></p><div data-lrn="chem" data-ce="2H2 + O2 -> 2H2O"></div><figure data-lrn="image" data-media-id="12" data-width="50"><img alt="وصف" data-lrn-media="12"><figcaption>تعليق</figcaption></figure>');
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    expect(r.doc.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'أ ' }, { type: 'inlineMath', attrs: { latex: '\\sqrt{2}' } }, { type: 'text', text: ' ' }, { type: 'chem', attrs: { ce: 'H2O' } }] },
      { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } },
      { type: 'image', attrs: { mediaId: 12, alt: 'وصف', width: 50, caption: 'تعليق' } },
    ]);
  });

  it('pasted image FILES go to the upload flow (crop, alt, upload) and insert nothing by themselves; SVG is never taken', async () => {
    const r = await page.evaluate(() => (window as unknown as { lrn: { pasteFiles(n: string[]): Result } }).lrn.pasteFiles(['a.png', 'b.png']));
    expect(r.files).toEqual([{ names: ['a.png', 'b.png'], pos: null }]);
    expect(r.doc.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }]);
    const svg = await page.evaluate(() => (window as unknown as { lrn: { pasteFiles(n: string[]): Result } }).lrn.pasteFiles(['evil.svg']));
    expect(svg.files).toEqual([]);
  });

  it('a long paste stays a valid document or is refused by the limits, never crashes', async () => {
    const r = await paste(Array.from({ length: 2500 }, (_, i) => `<p>فقرة ${i}</p>`).join(''));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.issues)).toMatch(/too_many_nodes|too_large|too_much_text/);
  });
});

describe('the editor schema holds every LrnDoc node (round trip through ProseMirror)', () => {
  it('fromLrnDoc → the real editor → toLrnDoc gives back the same document', async () => {
    const r = await page.evaluate((d) => (window as unknown as { lrn: { load(d: unknown): Result } }).lrn.load(d), LRN_DOC_ALL_NODES);
    expect(r.ok, JSON.stringify(r.issues)).toBe(true);
    expect(r.doc).toEqual(LRN_DOC_ALL_NODES);
    expect(pageErrors).toEqual([]);
  });

  it('formulas render as LTR islands with their source (renderHTML, no node view)', async () => {
    const r = await page.evaluate((d) => (window as unknown as { lrn: { load(d: unknown): Result } }).lrn.load(d), LRN_DOC_ALL_NODES);
    expect(r.html).toMatch(/<span[^>]*data-lrn="math"[^>]*dir="ltr"[^>]*>F = ma<\/span>|<span[^>]*dir="ltr"[^>]*data-lrn="math"[^>]*>F = ma<\/span>/);
  });
});
