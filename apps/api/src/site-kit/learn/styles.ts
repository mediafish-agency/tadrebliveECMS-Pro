/**
 * L-S1 — the learning pages' own styles, inlined in their `<head>` (the live CSP's `style-src 'self' 'unsafe-inline'`,
 * like the theme's `:root` rule): the outline, the previews, the documents' images, tables and formulas. center.css
 * (S2's) stays as it is; everything else is its classes (cards, facts, the detail grid, chips, the video facade), and
 * every colour, radius and size is a theme token (`--s-*`), so the four themes apply. Formulas are LTR islands
 * (`unicode-bidi: isolate`), a long one scrolls inside itself; KaTeX's own stylesheet and fonts are self-hosted
 * (LRN_MATH_ASSETS) and linked only on a page that shows a formula. Written by site-kit itself: never data.
 */
export const LEARN_CSS = [
  ':root{--lrn-math-error:var(--s-bad)}',
  '.lrn-math{unicode-bidi:isolate}',
  '.lrn-math-block{unicode-bidi:isolate;max-inline-size:100%;overflow-x:auto;overflow-y:hidden;padding-block:2px}',
  '.lrn-math-block .katex-display{margin:var(--s-2) 0}',
  '.katex .text{font-family:var(--s-font-body)}',
  '.lrn-math-src{direction:ltr;unicode-bidi:isolate}',
  '.lrn-doc .lrn-al-center{text-align:center}',
  '.lrn-doc .lrn-al-end{text-align:end}',
  '.lrn-img{margin:0;display:grid;gap:var(--s-2);justify-items:center}',
  '.lrn-img img{max-inline-size:100%;block-size:auto}',
  '.lrn-w-25 img{inline-size:25%}.lrn-w-50 img{inline-size:50%}.lrn-w-75 img{inline-size:75%}.lrn-w-100 img{inline-size:100%}',
  '.lrn-img figcaption{font-size:var(--s-fs-small);color:var(--s-muted);text-align:center}',
  '.lrn-img-alt{display:flex;gap:var(--s-2);align-items:center;margin:0;padding:var(--s-3) var(--s-4);border:1px dashed var(--s-line-strong);border-radius:var(--s-ctl-radius);color:var(--s-muted)}',
  '.lrn-table{max-inline-size:100%;overflow-x:auto}',
  '.lrn-table:focus-visible{outline:2px solid var(--s-focus);outline-offset:2px}',
  '.lrn-doc :is(th,td){vertical-align:top}',
  '.lrn-doc :is(th,td) p{margin:0}',
  '.lrn-outline{list-style:none;margin:0;padding:0;display:grid;gap:var(--s-4)}',
  '.lrn-unit{border:1px solid var(--s-line);border-radius:var(--s-card-radius);overflow:hidden;background:var(--s-surface)}',
  '.lrn-unit h3{margin:0;padding:var(--s-3) var(--s-4);font-size:var(--s-fs-title);background:var(--s-surface-2)}',
  '.lrn-lessons{list-style:none;margin:0;padding:0}',
  '.lrn-lesson{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s-1) var(--s-3);padding:var(--s-3) var(--s-4);border-block-start:1px solid var(--s-line)}',
  '.lrn-lesson:first-child{border-block-start:0}',
  '.lrn-lesson svg.i{inline-size:18px;block-size:18px;flex:none;color:var(--s-muted)}',
  '.lrn-lesson-title{flex:1 1 12em;min-inline-size:0;font-weight:500}',
  '.lrn-lesson-meta{font-size:var(--s-fs-small);color:var(--s-muted)}',
  '.lrn-free{position:relative;text-decoration:none}',
  '.lrn-free::after{content:"";position:absolute;inset:-10px -4px}',
  '.lrn-unit-more{margin:0;padding:var(--s-3) var(--s-4);border-block-start:1px solid var(--s-line);font-size:var(--s-fs-small);color:var(--s-muted)}',
  '.lrn-previews{display:grid;gap:var(--s-6)}',
  '.lrn-preview{display:grid;gap:var(--s-3);scroll-margin-block-start:96px}',
  '.lrn-preview h3{margin:0;font-size:var(--s-fs-title)}',
  '.lrn-note{margin:0;font-size:var(--s-fs-small);color:var(--s-muted)}',
  '.lrn-start{flex-direction:column;align-items:center;gap:var(--s-3);text-align:center}',
  '.detail-aside .lrn-note{text-align:center}',
  // Phase 9b: a preview from another platform — the facade (a link) and, after the click, its frame (site.js) are the
  // only child of `.lrn-embed` and take the embed's shape (16:9 is the facade's own)
  '.lrn-embed>.lrn-a-4x3{aspect-ratio:4/3}',
  '.lrn-embed>.lrn-a-21x9{aspect-ratio:21/9}',
  '.lrn-embed>.lrn-a-1x1{aspect-ratio:1/1;max-inline-size:540px;margin-inline:auto}',
  '.lrn-embed>.lrn-a-9x16{aspect-ratio:9/16;max-inline-size:360px;margin-inline:auto}',
  '.lrn-embed>.lrn-a-audio{aspect-ratio:auto;block-size:166px}',
  '.lrn-embed>.lrn-h-152{block-size:152px}',
  '.lrn-embed>a{color:#fff;text-decoration:none}',
  '.lrn-embed-from{position:absolute;inset-inline:var(--s-4);inset-block-end:var(--s-3);display:grid;gap:2px;font-size:var(--s-fs-small);line-height:1.5;color:#fff;text-shadow:0 1px 3px rgb(0 0 0 / 70%)}',
  '.lrn-embed-from strong{font-size:1.1em}',
  '.lrn-embed>.lrn-a-audio>[aria-hidden]{inset-block:0;inset-inline-start:var(--s-4);inset-inline-end:auto;margin-block:auto;margin-inline:0;inline-size:56px;block-size:56px}',
  '.lrn-a-audio>.lrn-embed-from{inset-block:0;inset-inline-start:calc(var(--s-4) + 72px);align-content:center}',
].join('');
