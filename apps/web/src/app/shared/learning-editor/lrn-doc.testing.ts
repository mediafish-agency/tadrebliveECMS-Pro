/**
 * Canonical LrnDoc fixtures (L-W1's specs: the mapper, the editor round trip in a real browser, the renderer). Every
 * node type and mark of P1 appears at least once, in Arabic and Latin, with formulas and chemistry. Test data only.
 */
import type { LrnDoc } from '@ecms/shared';

export const LRN_DOC_ALL_NODES: LrnDoc = {
  type: 'doc',
  schemaVersion: 1,
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'قانون نيوتن الثاني' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'القوة تساوي ' },
        { type: 'inlineMath', attrs: { latex: 'F = ma' } },
        { type: 'text', text: ' حيث ' },
        { type: 'text', text: 'm', marks: [{ type: 'italic' }] },
        { type: 'text', text: ' الكتلة.' },
        { type: 'hardBreak' },
        { type: 'text', text: 'مهم', marks: [{ type: 'bold' }, { type: 'underline' }] },
        { type: 'text', text: ' H' },
        { type: 'text', text: '2', marks: [{ type: 'subscript' }] },
        { type: 'text', text: 'O و x' },
        { type: 'text', text: '2', marks: [{ type: 'superscript' }] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'المرجع', marks: [{ type: 'link', attrs: { href: 'https://example.com/ref?x=1' } }] },
      ],
    },
    { type: 'paragraph', attrs: { dir: 'ltr', align: 'center' }, content: [{ type: 'text', text: 'Latin, centred' }] },
    { type: 'heading', attrs: { level: 3, align: 'end' }, content: [{ type: 'text', text: 'أمثلة' }] },
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'البند الأول' }] }] },
        {
          type: 'listItem',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'البند الثاني' }] },
            { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'فرعي' }] }] }] },
          ],
        },
      ],
    },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'أولًا' }] }] }] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'اقتباس' }] }] },
    { type: 'horizontalRule' },
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'الكمية' }] }] }, { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'الوحدة' }] }] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'السرعة' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\pu{m/s}' } }] }] }] },
      ],
    },
    { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,dx = \\frac{1}{3}' } },
    { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } },
    { type: 'paragraph', content: [{ type: 'text', text: 'الماء ' }, { type: 'chem', attrs: { ce: 'H2O' } }] },
    { type: 'image', attrs: { mediaId: 7, alt: 'رسم توضيحي للقوى', width: 50, caption: 'شكل 1' } },
    { type: 'paragraph' },
    { type: 'image', attrs: { mediaId: 8, alt: 'صورة', width: 'auto' } },
  ],
};

/** The variants the fixture's images resolve to (a DTO's docMedia). Image 8 is deliberately missing. */
export const LRN_DOC_MEDIA = {
  7: [{ w: 640, path: '/files/t1/lrn/ab/abcdef-640.webp' }, { w: 1280, path: '/files/t1/lrn/ab/abcdef-1280.webp' }],
};
