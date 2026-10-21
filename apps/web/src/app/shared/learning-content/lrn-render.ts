/**
 * The pure rules of the SPA's «التعلّم» renderer (L-W1; docs/PHASE9-LMS-PLAN.md §7.3–§7.5, §11.2): which links are
 * links, how an image resolves to its public variants, the order marks nest in, a block's direction and alignment.
 * No Angular and no DOM here (lrn-render.spec.ts); the components of this folder only draw what these return.
 */
import {
  LRN_DOC_LIMITS, LRN_LINK_RE, type LrnAlign, type LrnDir, type LrnDocMedia, type LrnImageWidth, type LrnInline, type LrnMark,
} from '@ecms/shared';

/** rel of every content link (§7.3): user content, opened in a new tab, no referrer, no opener, no ranking credit. */
export const LRN_LINK_REL = 'noopener noreferrer nofollow ugc';

/** The href to draw, or null when the mark is not a safe link (https only, no credentials, ≤ 500 characters). */
export function safeHref(href: unknown): string | null {
  if (typeof href !== 'string' || href.length > LRN_DOC_LIMITS.linkMax || !LRN_LINK_RE.test(href)) return null;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && !u.username && !u.password ? href : null;
  } catch {
    return null;
  }
}

/** Marks in the order they nest, outermost first: a link wraps the styling, sub / sup innermost. */
const MARK_ORDER: Record<LrnMark['type'], number> = { link: 0, bold: 1, italic: 2, underline: 3, subscript: 4, superscript: 5 };

/**
 * A text node's marks, deduplicated and in nesting order; an unsafe link is dropped (its text stays). `subscript` and
 * `superscript` together keep the first one only (they exclude each other in the editor too).
 */
export function orderedMarks(marks: readonly LrnMark[] | undefined): LrnMark[] {
  const seen = new Set<string>();
  const out: LrnMark[] = [];
  for (const m of marks ?? []) {
    if (!m || !(m.type in MARK_ORDER) || seen.has(m.type)) continue;
    if (m.type === 'link' && !safeHref(m.attrs?.href)) continue;
    if ((m.type === 'subscript' && seen.has('superscript')) || (m.type === 'superscript' && seen.has('subscript'))) continue;
    seen.add(m.type);
    out.push(m);
  }
  return out.sort((a, b) => MARK_ORDER[a.type] - MARK_ORDER[b.type]);
}

/** The `dir` attribute of a paragraph / heading: the stored one, else `auto` (each block finds its own direction). */
export const blockDir = (dir: LrnDir | undefined): LrnDir => (dir === 'rtl' || dir === 'ltr' ? dir : 'auto');

/** The CSS text-align of a block (logical values, so RTL and LTR blocks both read right). */
export const blockAlign = (align: LrnAlign | undefined): 'start' | 'center' | 'end' | null =>
  align === 'start' || align === 'center' || align === 'end' ? align : null;

/** An image's public sources: `src` (the narrowest variant ≥ 640, else the widest), `srcset` and `sizes`. */
export interface LrnImageSources {
  src: string;
  srcset: string;
  sizes: string;
}

/** The widest a content column gets (the reading width of a lesson page); `sizes` scales it by the image's width. */
const COLUMN_PX = 760;

/**
 * Where the image `mediaId` is served from (LrnDocMedia: the DTO's `docMedia`), or null when the DTO did not resolve it
 * (a deleted image, another center's id): the renderer then shows the alt text. Only `/files/…` paths are drawn.
 */
export function imageSources(mediaId: number, width: LrnImageWidth, media: LrnDocMedia | null | undefined): LrnImageSources | null {
  const variants = (media?.[mediaId] ?? []).filter((v) => v && Number.isFinite(v.w) && v.w > 0 && typeof v.path === 'string' && v.path.startsWith('/files/'));
  if (!variants.length) return null;
  const sorted = [...variants].sort((a, b) => a.w - b.w);
  const src = (sorted.find((v) => v.w >= 640) ?? sorted[sorted.length - 1]!).path;
  const pct = width === 'auto' ? 100 : width;
  const sizes = `(max-width: ${COLUMN_PX}px) ${pct}vw, ${Math.round((COLUMN_PX * pct) / 100)}px`;
  return { src, srcset: sorted.map((v) => `${encodeURI(v.path)} ${v.w}w`).join(', '), sizes };
}

/** The inline-size of an image figure (`auto` = its natural width, capped by the column). */
export const imageWidthCss = (width: LrnImageWidth): string | null => (width === 'auto' ? null : `${width}%`);

/** Does a run of inline content hold anything to draw (text, a formula, a break)? An empty paragraph keeps its line. */
export const hasInline = (content: readonly LrnInline[] | undefined): boolean => !!content?.length;
