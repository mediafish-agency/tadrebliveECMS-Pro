/**
 * L-S1 — the SERVER renderer of «التعلّم» documents (docs/PHASE9-LMS-PLAN.md §7.4 «one renderer per surface», §11.2):
 * ecms-site's `/learn/<slug>` shows a course's description and its free text previews through it. A document is JSON
 * (@ecms/shared learning/content.ts LrnDoc), never HTML, and it is re-validated here (checkLrnDoc: the strict schema and
 * the limits — a snapshot is never trusted blindly; a document that does not pass renders nothing). Every node is
 * written through site-kit's `html` tagged template, so every text, alt, caption and link is escaped; the only markup
 * not built here is KaTeX's:
 *  - math (`inlineMath`, `blockMath`) and chemistry (`chem`, `chemBlock` = mhchem `\ce{…}`) through
 *    `katex.renderToString(source, lrnKatexOptions(display))` — `trust: false` (no \href, \url, \includegraphics,
 *    \htmlClass …: KaTeX prints them as error text), `throwOnError: false` (a bad formula renders as KaTeX's escaped
 *    error, never a failed page), fresh macros per render (a `\gdef` never leaks), `maxExpand` against loops; KaTeX
 *    escapes its input, so its output is wrapped as trusted (the plan's §7.4 rule). Each formula is an LTR island
 *    (`dir="ltr"`, center.css-free: the page's learn styles isolate it). An LRU keeps 2000 renders;
 *  - images resolve ONLY through `media` (PublicLearnCatalog.docMedia: the live `lrn_media` variants of this center,
 *    `/files/t<tenantId>/lrn/<aa>/<sha>-<w>.webp`, the path re-checked here); an id missing there renders its alt text;
 *  - links are `https:` only (LRN_LINK_RE again), `rel="noopener noreferrer nofollow ugc" target="_blank"`;
 *  - no `style` from the model (alignment and widths are enums → classes); headings shift below the page's own;
 *  - the bidi embedding / override / isolate controls (U+202A–U+202E, U+2066–U+2069) are dropped from every text: the
 *    renderer sets the direction (`dir`), and an override inside a line could reorder what a visitor reads.
 * Phase 9b (depth): the opt-in nodes LRN_SITE_DOC_NODES (content.ts) — `callout` (a «ملاحظة» / «نصيحة» / «تنبيه» box
 * around ordinary blocks, `role="note"`, its tone a class and a label in the page's language), `diagram` (the version's
 * server-rendered SVG laid over its background picture: both `<img>` from `media[lrnDiagramMediaKey(id, version)]`,
 * this center's `/files/t<id>/lrn/…` paths only — an SVG is never inlined) and `molecule` (its SVG `media[mediaId]`, an
 * `<img>`). A missing one renders its alt text, like an image. An older release draws these nodes as nothing (the
 * schemaVersion rule).
 * Pure (no I/O): site-kit's rule.
 */
import katex from 'katex';
import 'katex/contrib/mhchem';
import { LRUCache } from 'lru-cache';
import {
  LRN_LINK_RE, checkLrnDoc, chemLatex, lrnKatexOptions,
  type Lang, type LrnAlign, type LrnBlock, type LrnDir, type LrnDoc, type LrnDocKind, type LrnDocMedia, type LrnDocOptionalNode, type LrnImageWidth,
  type LrnInline, type LrnMark, type LrnParagraph,
} from '@ecms/shared';
import { mediaSrc } from './context.js';
import { EMPTY, attrs, esc, html, join, trusted, type SafeHtml } from './html.js';
import { icon } from './icons.js';
import { numText } from './num.js';

export interface LrnRenderOpts {
  lang: Lang;
  /** the center whose images these are: a variant path of another tenant never renders */
  tenantId: number;
  /** the public variants of the images (PublicLearnCatalog.docMedia) */
  media: LrnDocMedia;
  /** the media CDN the stored `/files/…` paths are linked through (CenterCtx.mediaBase); null = same-origin */
  mediaBase: string | null;
  /** the document's limits (default 'lessonBody', the largest) */
  kind?: LrnDocKind;
  /** the level the document's level-2 heading takes on the page (default 3: under the page's h2) */
  topHeading?: 3 | 4;
  /** the images' `sizes` */
  imageSizes?: string;
}

/** The public path of a learning image variant (media.service.ts): `/files/t<id>/lrn/<aa>/<sha256>-<w>.webp`. */
export const LRN_IMAGE_PATH_RE = /^\/files\/t([1-9][0-9]*)\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}-[1-9][0-9]{0,4}\.webp$/;

/**
 * Phase 9b (depth): the public path of a server-rendered SVG — a diagram version's, a molecule's
 * (learning/diagrams/svg-media.ts): `/files/t<id>/lrn/<aa>/<sha256>.svg`.
 */
export const LRN_DIAGRAM_SVG_PATH_RE = /^\/files\/t([1-9][0-9]*)\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}\.svg$/;

/**
 * The docMedia key of a diagram version's files (learning/diagrams/doc-diagrams.ts): `[{w, path: <svg>}, …the
 * background's WebP variants]`, beside the images' numeric ids.
 */
export const lrnDiagramMediaKey = (diagramId: number, version: number): string => `d${diagramId}v${version}`;

/** The opt-in nodes this renderer draws (content.ts LRN_DOC_OPTIONAL_NODES; the server's content check accepts them). */
export const LRN_SITE_DOC_NODES: readonly LrnDocOptionalNode[] = ['callout', 'diagram', 'molecule'];

/** The rel of a document's links (§7.3). */
export const LRN_LINK_REL = 'noopener noreferrer nofollow ugc';

/* ------------------------------------------------------------------ math */

const MATH = new LRUCache<string, string>({ max: 2000 });

/**
 * One formula as KaTeX's HTML + MathML (cached). The source is LaTeX (`chem` passes `chemLatex(ce)`). A throw that
 * `throwOnError: false` does not cover renders the source as escaped code.
 */
export function katexHtml(source: string, display: boolean): string {
  const key = `${display ? 'd' : 'i'}:${source}`;
  let out = MATH.get(key);
  if (out === undefined) {
    try {
      out = katex.renderToString(source, lrnKatexOptions(display));
    } catch {
      out = `<code class="lrn-math-src">${esc(source)}</code>`;
    }
    MATH.set(key, out);
  }
  return out;
}

const inlineFormula = (source: string): SafeHtml => html`<span class="lrn-math" dir="ltr">${trusted(katexHtml(source, false))}</span>`;
const blockFormula = (source: string): SafeHtml => html`<div class="lrn-math-block" dir="ltr">${trusted(katexHtml(source, true))}</div>`;

/** Does a (valid) document hold a formula? (the page then links KaTeX's stylesheet) */
export function lrnDocHasMath(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const n = doc as { type?: unknown; content?: unknown };
  if (n.type === 'inlineMath' || n.type === 'blockMath' || n.type === 'chem' || n.type === 'chemBlock') return true;
  return Array.isArray(n.content) && n.content.some(lrnDocHasMath);
}

/* ------------------------------------------------------------------ inline */

/** A text without the bidi controls that would let it reorder the line around it. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
const clean = (s: string): string => s.replace(BIDI_CONTROLS, '');

function marked(inner: SafeHtml, marks: readonly LrnMark[] | undefined): SafeHtml {
  let out = inner;
  // the first mark is the outermost (TipTap's order); a link that is not https is left out, its text stays
  for (const m of [...(marks ?? [])].reverse()) {
    switch (m.type) {
      case 'bold': out = html`<strong>${out}</strong>`; break;
      case 'italic': out = html`<em>${out}</em>`; break;
      case 'underline': out = html`<u>${out}</u>`; break;
      case 'subscript': out = html`<sub>${out}</sub>`; break;
      case 'superscript': out = html`<sup>${out}</sup>`; break;
      case 'link':
        if (typeof m.attrs?.href === 'string' && m.attrs.href.length <= 500 && LRN_LINK_RE.test(m.attrs.href)) {
          out = html`<a href="${m.attrs.href}" rel="${LRN_LINK_REL}" target="_blank">${out}</a>`;
        }
        break;
    }
  }
  return out;
}

function inlines(content: readonly LrnInline[] | undefined): SafeHtml {
  return join((content ?? []).map((n) => {
    switch (n.type) {
      case 'text': return marked(numText(clean(n.text)), n.marks);
      case 'hardBreak': return html`<br>`;
      case 'inlineMath': return inlineFormula(n.attrs.latex);
      case 'chem': return inlineFormula(chemLatex(n.attrs.ce));
      // a cloze's blank (P3, L-T; a question's stem only — never in the site's lesson previews: checkLrnDoc refuses it there)
      case 'blank': return html`<span class="lrn-blank" aria-hidden="true">____</span>`;
      default: return EMPTY;
    }
  }));
}

/* ------------------------------------------------------------------ blocks */

const dirAttr = (d: LrnDir | undefined): string => (d === 'rtl' || d === 'ltr' ? d : 'auto');
const alignClass = (a: LrnAlign | undefined): string | null => (a === 'center' ? 'lrn-al-center' : a === 'end' ? 'lrn-al-end' : null);

const TEXTS = {
  table: { ar: 'جدول', en: 'Table' },
  note: { ar: 'ملاحظة', en: 'Note' },
  tip: { ar: 'نصيحة', en: 'Tip' },
  warning: { ar: 'تنبيه', en: 'Warning' },
} as const;

/** A callout's icon by tone (site-kit's sprite). */
const CALLOUT_ICON = { note: 'info', tip: 'sparkles', warning: 'triangle-alert' } as const;

function paragraph(p: LrnParagraph): SafeHtml {
  if (!p.content?.length) return EMPTY;
  return html`<p${attrs({ dir: dirAttr(p.attrs?.dir), class: alignClass(p.attrs?.align) })}>${inlines(p.content)}</p>`;
}

function image(b: Extract<LrnBlock, { type: 'image' }>, o: LrnRenderOpts): SafeHtml {
  const { mediaId, width, caption } = b.attrs;
  const alt = clean(b.attrs.alt);
  const cap = caption && clean(caption).trim() ? html`<figcaption dir="auto">${numText(clean(caption).trim())}</figcaption>` : EMPTY;
  const cls = `lrn-img lrn-w-${width === 'auto' ? 'auto' : width}`;
  const own = (path: unknown): path is string => typeof path === 'string' && LRN_IMAGE_PATH_RE.exec(path)?.[1] === String(o.tenantId);
  const variants = (Array.isArray(o.media[mediaId]) ? o.media[mediaId]! : [])
    .filter((v) => !!v && Number.isInteger(v.w) && v.w > 0 && own(v.path))
    .sort((a, b) => a.w - b.w);
  if (!variants.length) {
    // not a live image of this center (deleted since, or never one): its alt text in its place
    return html`<figure class="${cls} lrn-img-missing"><p class="lrn-img-alt" dir="auto">${icon('image')}<span>${numText(alt)}</span></p>${cap}</figure>`;
  }
  const src = mediaSrc(o, (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path);
  const srcset = variants.map((v) => `${mediaSrc(o, v.path)} ${v.w}w`).join(', ');
  return html`<figure class="${cls}"><img${attrs({ src, srcset, sizes: o.imageSizes ?? '(max-width: 760px) 100vw, 720px', alt, loading: 'lazy', decoding: 'async' })}>${cap}</figure>`;
}

/** A missing drawing (diagram / molecule): its alt text in its place, as a missing image. */
const missing = (cls: string, alt: string): SafeHtml => html`<figure class="${cls} lrn-img-missing"><p class="lrn-img-alt" dir="auto">${icon('image')}<span>${numText(alt)}</span></p></figure>`;

const widthClass = (width: LrnImageWidth): string => `lrn-w-${width === 'auto' ? 'auto' : width}`;

/** This center's SVG path (a diagram's, a molecule's) or null. */
function ownSvg(o: LrnRenderOpts, path: unknown): string | null {
  return typeof path === 'string' && LRN_DIAGRAM_SVG_PATH_RE.exec(path)?.[1] === String(o.tenantId) ? path : null;
}

/**
 * A diagram: the version's SVG over its background picture, one box (`.lrn-diagram-box`: the SVG gives it its aspect,
 * the picture fills it behind). The SVG carries the alt text; the picture is decoration (alt="").
 */
function diagram(b: Extract<LrnBlock, { type: 'diagram' }>, o: LrnRenderOpts): SafeHtml {
  const alt = clean(b.attrs.alt);
  const cls = `lrn-img lrn-diagram ${widthClass(b.attrs.width)}`;
  const entry = (o.media as unknown as Record<string, { w: number; path: string }[] | undefined>)[lrnDiagramMediaKey(b.attrs.diagramId, b.attrs.version)];
  const list = Array.isArray(entry) ? entry : [];
  const svg = ownSvg(o, list[0]?.path);
  if (!svg) return missing(cls, alt);
  const own = (path: unknown): path is string => typeof path === 'string' && LRN_IMAGE_PATH_RE.exec(path)?.[1] === String(o.tenantId);
  const bg = list.slice(1).filter((v) => !!v && Number.isInteger(v.w) && v.w > 0 && own(v.path)).sort((a, z) => a.w - z.w);
  const back = bg.length
    ? html`<img${attrs({
      class: 'lrn-diagram-bg', src: mediaSrc(o, (bg.find((v) => v.w >= 1280) ?? bg[bg.length - 1]!).path), srcset: bg.map((v) => `${mediaSrc(o, v.path)} ${v.w}w`).join(', '),
      sizes: o.imageSizes ?? '(max-width: 760px) 100vw, 720px', alt: '', loading: 'lazy', decoding: 'async',
    })}>`
    : EMPTY;
  return html`<figure class="${cls}"><span class="lrn-diagram-box">${back}<img${attrs({ class: 'lrn-diagram-svg', src: mediaSrc(o, svg), alt, loading: 'lazy', decoding: 'async' })}></span></figure>`;
}

/** A molecule: its server-rendered SVG as an `<img>`. */
function molecule(b: Extract<LrnBlock, { type: 'molecule' }>, o: LrnRenderOpts): SafeHtml {
  const alt = clean(b.attrs.alt);
  const cls = `lrn-img lrn-molecule ${widthClass(b.attrs.width)}`;
  const svg = ownSvg(o, (Array.isArray(o.media[b.attrs.mediaId]) ? o.media[b.attrs.mediaId]! : [])[0]?.path);
  if (!svg) return missing(cls, alt);
  return html`<figure class="${cls}"><img${attrs({ src: mediaSrc(o, svg), alt, loading: 'lazy', decoding: 'async' })}></figure>`;
}

/** A callout: «ملاحظة» / «نصيحة» / «تنبيه» (its label in the page's language) around its blocks. */
function callout(b: Extract<LrnBlock, { type: 'callout' }>, o: LrnRenderOpts): SafeHtml {
  const tone = b.attrs.tone === 'tip' || b.attrs.tone === 'warning' ? b.attrs.tone : 'note';
  return html`<div class="lrn-callout lrn-callout-${tone}" role="note"><p class="lrn-callout-title">${icon(CALLOUT_ICON[tone])}<span>${TEXTS[tone][o.lang]}</span></p>${blocks(b.content, o)}</div>`;
}

function block(b: LrnBlock, o: LrnRenderOpts): SafeHtml {
  switch (b.type) {
    case 'paragraph': return paragraph(b);
    case 'heading': {
      if (!b.content?.length) return EMPTY;
      const level = Math.min(6, b.attrs.level - 2 + (o.topHeading ?? 3));
      const tag = trusted(`h${level}`);
      return html`<${tag}${attrs({ dir: dirAttr(b.attrs.dir), class: alignClass(b.attrs.align) })}>${inlines(b.content)}</${tag}>`;
    }
    case 'bulletList': return html`<ul>${b.content.map((li) => html`<li>${blocks(li.content, o)}</li>`)}</ul>`;
    case 'orderedList': {
      const start = b.attrs?.start && b.attrs.start > 1 ? b.attrs.start : null;
      return html`<ol${attrs({ start })}>${b.content.map((li) => html`<li>${blocks(li.content, o)}</li>`)}</ol>`;
    }
    case 'blockquote': return html`<blockquote>${blocks(b.content, o)}</blockquote>`;
    case 'horizontalRule': return html`<hr>`;
    case 'table': {
      // a wide table scrolls inside its own region (reachable by keyboard), never the page
      const rows = b.content.map((r) => html`<tr>${r.content.map((cell) => {
        const inner = join(cell.content.map(paragraph));
        return cell.type === 'tableHeader' ? html`<th>${inner}</th>` : html`<td>${inner}</td>`;
      })}</tr>`);
      return html`<div class="lrn-table" role="region" tabindex="0" aria-label="${TEXTS.table[o.lang]}"><table><tbody>${rows}</tbody></table></div>`;
    }
    case 'blockMath': return blockFormula(b.attrs.latex);
    case 'chemBlock': return blockFormula(chemLatex(b.attrs.ce));
    case 'image': return image(b, o);
    case 'callout': return callout(b, o);
    case 'diagram': return diagram(b, o);
    case 'molecule': return molecule(b, o);
    default: return EMPTY;
  }
}

const blocks = (list: readonly LrnBlock[], o: LrnRenderOpts): SafeHtml => join(list.map((b) => block(b, o)));

/**
 * A document as HTML (`<div class="lrn-doc">…`), or EMPTY when it is not a valid LrnDoc of its kind (or has nothing to
 * show). Validated again here: the snapshot builder checked it, the renderer never relies on that alone.
 */
export function renderLrnDoc(doc: unknown, o: LrnRenderOpts): SafeHtml {
  if (!doc) return EMPTY;
  const r = checkLrnDoc(doc, o.kind ?? 'lessonBody', { nodes: LRN_SITE_DOC_NODES });
  if (!r.ok) return EMPTY;
  const body = blocks((r.doc as LrnDoc).content, o);
  return body.html ? html`<div class="prose lrn-doc">${body}</div>` : EMPTY;
}

/**
 * Phase 9b (depth): the styles of the callout, diagram and molecule nodes, appended to the learning pages' `<style>`
 * (site-kit/learn/styles.ts LEARN_CSS). Theme tokens only (`--s-*`), logical properties (RTL first).
 */
export const LRN_DOC_DEPTH_CSS = [
  '.lrn-callout{margin-block:var(--s-3);padding:var(--s-3) var(--s-4);border:1px solid var(--s-line);border-inline-start-width:4px;border-radius:var(--s-ctl-radius);background:var(--s-surface-2)}',
  '.lrn-callout>:last-child{margin-block-end:0}',
  '.lrn-callout-title{display:flex;align-items:center;gap:var(--s-2);margin:0 0 var(--s-2);font-weight:600}',
  '.lrn-callout-title svg.i{inline-size:18px;block-size:18px;flex:none}',
  '.lrn-callout-note{border-inline-start-color:var(--s-primary)}',
  '.lrn-callout-tip{border-inline-start-color:var(--s-ok);background:var(--s-ok-bg)}',
  '.lrn-callout-warning{border-inline-start-color:var(--s-warn);background:var(--s-warn-bg)}',
  '.lrn-diagram-box{position:relative;display:block;inline-size:100%;max-inline-size:100%;line-height:0;border-radius:var(--s-ctl-radius);overflow:hidden;box-shadow:0 0 0 1px var(--s-line)}',
  '.lrn-diagram-box img{display:block;inline-size:100%;block-size:auto}',
  '.lrn-diagram-box .lrn-diagram-bg{position:absolute;inset:0;block-size:100%;object-fit:fill}',
  '.lrn-diagram-box .lrn-diagram-svg{position:relative}',
  '.lrn-diagram.lrn-w-25 .lrn-diagram-box{inline-size:25%}.lrn-diagram.lrn-w-50 .lrn-diagram-box{inline-size:50%}.lrn-diagram.lrn-w-75 .lrn-diagram-box{inline-size:75%}',
  '.lrn-molecule img{max-inline-size:100%;block-size:auto;background:#fff;border-radius:var(--s-ctl-radius)}',
].join('');
