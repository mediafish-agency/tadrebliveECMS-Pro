/**
 * KaTeX for the SPA's «التعلّم» renderers (L-W1; docs/PHASE9-LMS-PLAN.md §7.4, §12.5). KaTeX (+ mhchem) is ~75 KB gz,
 * so it is NOT part of the content chunk: the first formula on a page imports it (its own lazy chunk, cached for the
 * session) and adds the self-hosted stylesheet `/media/katex/katex.min.css` once (fonts from `/media/katex/fonts`,
 * `font-src 'self'`). A document without math never loads either. One KaTeX instance: mhchem registers `\ce` / `\pu`
 * on the default export it imports itself (`katex/contrib/mhchem` = the package's dist/contrib/mhchem.mjs).
 */
import { LRN_MATH_ASSETS } from '@ecms/shared';

/** The part of KaTeX's API the renderers use (render into an element: DOM nodes, never innerHTML). */
export interface KatexApi {
  render(latex: string, el: HTMLElement, options: object): void;
  renderToString(latex: string, options: object): string;
}

let katexPromise: Promise<KatexApi> | null = null;

/** KaTeX with mhchem, imported once. A failed import is retried on the next call (a flaky network). */
export function loadKatex(doc: Document | null = typeof document === 'undefined' ? null : document): Promise<KatexApi> {
  if (doc) ensureKatexStylesheet(doc);
  katexPromise ??= (async () => {
    const katex = (await import('katex')).default as unknown as KatexApi;
    await import('katex/contrib/mhchem');
    return katex;
  })().catch((e: unknown) => {
    katexPromise = null;
    throw e;
  });
  return katexPromise;
}

/** The marker of our stylesheet link (one per document). */
export const KATEX_LINK_ATTR = 'data-lrn-katex';

/** Add `<link rel="stylesheet" href="/media/katex/katex.min.css">` to the document's head once. */
export function ensureKatexStylesheet(doc: Document): void {
  if (doc.head.querySelector(`link[${KATEX_LINK_ATTR}]`)) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = LRN_MATH_ASSETS.katexCss;
  link.setAttribute(KATEX_LINK_ATTR, '');
  doc.head.appendChild(link);
}
