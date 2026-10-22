import { describe, expect, it } from 'vitest';
import { checkLrnDoc, type LrnDoc } from '@ecms/shared';
import { fromLrnDoc, toLrnDoc, type TipTapJson } from './lrn-doc-mapper';
import { LRN_DOC_ALL_NODES } from './lrn-doc.testing';

const doc = (...content: LrnDoc['content']): LrnDoc => ({ type: 'doc', schemaVersion: 1, content });

describe('toLrnDoc / fromLrnDoc (the editor ⇄ the strict LrnDoc)', () => {
  it('round-trips every node type and mark unchanged, and the result passes checkLrnDoc', () => {
    expect(toLrnDoc(fromLrnDoc(LRN_DOC_ALL_NODES))).toEqual(LRN_DOC_ALL_NODES);
    expect(checkLrnDoc(LRN_DOC_ALL_NODES, 'lessonBody').ok).toBe(true);
  });

  it("drops TipTap's defaults: dir auto everywhere, textAlign null, the table cells' spans and widths", () => {
    const tiptap: TipTapJson = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { dir: 'auto', textAlign: null }, content: [{ type: 'text', text: 'نص' }] },
        { type: 'heading', attrs: { level: 2, dir: 'rtl', textAlign: 'center' }, content: [{ type: 'text', text: 'عنوان' }] },
        { type: 'blockMath', attrs: { latex: 'x', dir: 'auto' } },
        {
          type: 'table', attrs: { dir: 'auto' },
          content: [{ type: 'tableRow', attrs: { dir: 'auto' }, content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, dir: 'auto' }, content: [{ type: 'paragraph', attrs: { dir: 'auto', textAlign: null } }] }] }],
        },
      ],
    };
    expect(toLrnDoc(tiptap)).toEqual(doc(
      { type: 'paragraph', content: [{ type: 'text', text: 'نص' }] },
      { type: 'heading', attrs: { level: 2, dir: 'rtl', align: 'center' }, content: [{ type: 'text', text: 'عنوان' }] },
      { type: 'blockMath', attrs: { latex: 'x' } },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }] }] },
    ));
  });

  it('keeps https links only (no credentials), drops unknown marks, merges equal runs', () => {
    const report: string[] = [];
    const out = toLrnDoc({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
          { type: 'text', text: 'b', marks: [{ type: 'link', attrs: { href: 'http://example.com' } }] },
          { type: 'text', text: 'c', marks: [{ type: 'link', attrs: { href: 'https://u:p@example.com' } }] },
          { type: 'text', text: 'd', marks: [{ type: 'strike' }, { type: 'textStyle', attrs: { color: 'red' } }] },
          { type: 'text', text: 'e', marks: [{ type: 'link', attrs: { href: 'https://example.com', target: '_blank', rel: 'x' } }] },
          { type: 'text', text: 'f', marks: [{ type: 'bold' }, { type: 'bold' }] },
          { type: 'text', text: 'g', marks: [{ type: 'subscript' }, { type: 'superscript' }] },
        ],
      }],
    }, report);
    expect(out.content[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'abcd' },
        { type: 'text', text: 'e', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
        { type: 'text', text: 'f', marks: [{ type: 'bold' }] },
        { type: 'text', text: 'g', marks: [{ type: 'subscript' }] },
      ],
    });
    expect(report).toEqual(expect.arrayContaining(['link', 'mark:strike', 'mark:textStyle']));
    expect(checkLrnDoc(out, 'lessonBody').ok).toBe(true);
  });

  it('unwraps unknown nodes (their text stays), wraps loose inline content, fills empty containers', () => {
    const report: string[] = [];
    const out = toLrnDoc({
      type: 'doc',
      content: [
        { type: 'codeBlock', content: [{ type: 'text', text: 'let x = 1' }] },
        { type: 'text', text: 'loose' },
        { type: 'details', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'inside' }] }] },
        { type: 'blockquote', content: [] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [] }] },
        { type: 'bulletList', content: [] },
        { type: 'iframe', attrs: { src: 'https://evil.example' } },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'h1' }] },
        { type: 'heading', attrs: { level: 6 }, content: [{ type: 'text', text: 'h6' }] },
        { type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
      ],
    }, report);
    expect(out.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'let x = 1' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'loose' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'inside' }] },
      { type: 'blockquote', content: [{ type: 'paragraph' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'h1' }] },
      { type: 'heading', attrs: { level: 4 }, content: [{ type: 'text', text: 'h6' }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
    ]);
    expect(report).toEqual(expect.arrayContaining(['node:codeBlock', 'node:details', 'node:iframe']));
    expect(checkLrnDoc(out, 'lessonBody').ok).toBe(true);
  });

  it('tables: a colspan becomes that many cells, a cell keeps paragraphs only, the limits hold', () => {
    const out = toLrnDoc({
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'رأس' }] }] }] },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'h' }] }] },
              { type: 'tableCell', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'li' }] }] }] }] },
            ],
          },
          ...Array.from({ length: 60 }, () => ({ type: 'tableRow', content: Array.from({ length: 15 }, () => ({ type: 'tableCell', content: [{ type: 'paragraph' }] })) })),
        ],
      }],
    });
    const table = out.content[0] as Extract<LrnDoc['content'][number], { type: 'table' }>;
    expect(table.content[0]!.content.map((c) => c.type)).toEqual(['tableHeader', 'tableHeader']);
    expect(table.content[1]!.content).toEqual([
      { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'h' }] }] },
      { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'li' }] }] },
    ]);
    expect(table.content).toHaveLength(50);
    expect(Math.max(...table.content.map((r) => r.content.length))).toBe(12);
    expect(checkLrnDoc(out, 'lessonBody').ok).toBe(true);
  });

  it('images: no media id → dropped; alt trimmed; an unknown width → auto; an empty caption omitted', () => {
    const report: string[] = [];
    const out = toLrnDoc({
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'https://evil.example/x.png', alt: 'x' } },
        { type: 'image', attrs: { mediaId: 0, alt: 'x' } },
        { type: 'image', attrs: { mediaId: 3, alt: '  وصف  ', width: 33, caption: '  ' } },
        { type: 'image', attrs: { mediaId: 4, alt: 'w', width: 75, caption: 'تعليق' } },
      ],
    }, report);
    expect(out.content).toEqual([
      { type: 'image', attrs: { mediaId: 3, alt: 'وصف', width: 'auto' } },
      { type: 'image', attrs: { mediaId: 4, alt: 'w', width: 75, caption: 'تعليق' } },
    ]);
    expect(report).toContain('image');
  });

  it('an image without alt text stays (the content check asks for it), never silently passes', () => {
    const out = toLrnDoc({ type: 'doc', content: [{ type: 'image', attrs: { mediaId: 5, alt: '' } }] });
    expect(out.content).toEqual([{ type: 'image', attrs: { mediaId: 5, alt: '', width: 'auto' } }]);
    expect(checkLrnDoc(out, 'lessonBody').ok).toBe(false);
  });

  it('empty formulas are dropped; long or odd ones are kept as typed (the content check names them)', () => {
    const long = 'x'.repeat(2500);
    const out = toLrnDoc({
      type: 'doc',
      content: [
        { type: 'blockMath', attrs: { latex: '   ' } },
        { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '' } }, { type: 'chem', attrs: { ce: 'NaCl' } }, { type: 'inlineMath', attrs: { latex: long } }] },
      ],
    });
    expect(out.content).toEqual([{ type: 'paragraph', content: [{ type: 'chem', attrs: { ce: 'NaCl' } }, { type: 'inlineMath', attrs: { latex: long } }] }]);
    expect(checkLrnDoc(out, 'lessonBody').ok).toBe(false);
  });

  it("empty paragraphs at the end are not content (TipTap's trailing node after a final block)", () => {
    const img = { type: 'image', attrs: { mediaId: 1, alt: 'a', width: 'auto' } } as const;
    expect(toLrnDoc({ type: 'doc', content: [{ ...img }, { type: 'paragraph' }, { type: 'paragraph', attrs: { dir: 'auto' } }] })).toEqual(doc({ ...img }));
    expect(toLrnDoc({ type: 'doc', content: [{ type: 'paragraph' }, { ...img }] })).toEqual(doc({ type: 'paragraph' }, { ...img }));
  });

  it('nothing / a broken value gives one empty paragraph both ways', () => {
    expect(toLrnDoc(null)).toEqual(doc({ type: 'paragraph' }));
    expect(toLrnDoc({ type: 'doc', content: [] })).toEqual(doc({ type: 'paragraph' }));
    expect(fromLrnDoc(null)).toEqual({ type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: null } }] });
    expect(toLrnDoc(fromLrnDoc({ type: 'doc', schemaVersion: 1, content: [] }))).toEqual(doc({ type: 'paragraph' }));
  });

  it('fromLrnDoc speaks TipTap: align → textAlign, the image node attributes, list starts', () => {
    const t = fromLrnDoc(doc(
      { type: 'paragraph', attrs: { align: 'end', dir: 'rtl' } },
      { type: 'image', attrs: { mediaId: 2, alt: 'a', width: 25 } },
      { type: 'orderedList', attrs: { start: 4 }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
    ));
    expect(t.content).toEqual([
      { type: 'paragraph', attrs: { dir: 'rtl', textAlign: 'end' } },
      { type: 'image', attrs: { mediaId: 2, alt: 'a', width: 25, caption: null } },
      { type: 'orderedList', attrs: { start: 4 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', attrs: { textAlign: null } }] }] },
    ]);
  });

  it('a cloze\'s blank (L-T): kept by its id both ways, a bad id dropped; a stem with blanks passes the cloze check, a lesson body never', () => {
    const cloze = doc({ type: 'paragraph', content: [{ type: 'text', text: 'يغلي الماء عند ' }, { type: 'blank', attrs: { id: 'b2' } }, { type: 'text', text: ' درجة' }] });
    expect(toLrnDoc(fromLrnDoc(cloze))).toEqual(cloze);
    expect(fromLrnDoc(cloze).content![0]!.content![1]).toEqual({ type: 'blank', attrs: { id: 'b2' } });
    const bad: TipTapJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }, { type: 'blank', attrs: { id: 'b99' } }] }] };
    expect(toLrnDoc(bad)).toEqual(doc({ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }));
    expect(checkLrnDoc(cloze, 'stem', { nodes: ['blank'] }).ok).toBe(true);
    expect(checkLrnDoc(cloze, 'lessonBody', { nodes: ['blank'] }).ok).toBe(false);
  });
});
