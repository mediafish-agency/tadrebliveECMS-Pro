/**
 * The helpers every center block shares (S2): the section band and head (the theme's title mark), links and buttons
 * from the center's content (allowlisted with isSafeHref, same-site pages localized for the English site), uploaded
 * images (srcset / sizes / intrinsic size / lazy; only the center's own files), the initials avatar.
 */
import { CENTER_BLOCKS, SITE_PATHS, matchesAnyPath, type BlockDef, type CenterBlockType, type L, type Lang, type SiteLink, type SiteMediaRef } from '@ecms/shared';
import { mediaSrc } from '../../context.js';
import { attrs, html, type HtmlValue, type SafeHtml } from '../../html.js';
import { tl } from '../../i18n.js';
import { numText } from '../../num.js';
import { linkRel, safeHref } from '../../url.js';
import type { CenterBand, CenterCtx } from './types.js';

/** Center paths that are pages of the site (they gain `/en` on the English site). */
const LOCALIZABLE = SITE_PATHS.filter((p) => p !== '/robots.txt' && p !== '/sitemap.xml' && p !== '/en' && p !== '/en/*');

/** '/courses' → '/en/courses' on the English site; '/' → '/en'. */
export function centerLangPath(path: string, lang: Lang): string {
  if (lang === 'ar') return path;
  const i = path.search(/[?#]/);
  const [p, rest] = i < 0 ? [path, ''] : [path.slice(0, i), path.slice(i)];
  return (p === '/' ? '/en' : `/en${p}`) + rest;
}

/** The href of a center link on this page: allowlisted, same-site pages localized; null when it must not render. */
export function centerHref(ctx: Pick<CenterCtx, 'lang'>, href: string | null | undefined): string | null {
  const safe = safeHref(href);
  if (!safe) return null;
  if (!safe.startsWith('/')) return safe;
  const p = safe.split(/[?#]/)[0] || '/';
  return matchesAnyPath(LOCALIZABLE, p) ? centerLangPath(safe, ctx.lang) : safe;
}

/** A `.btn` from a center link (label in `ctx.lang`); nothing when the label is empty or the target refused. */
export function button(ctx: CenterCtx, link: SiteLink | { label: L; href: string } | null | undefined, kind: 'primary' | 'secondary' | 'quiet' | 'inverse', size: '' | 'l' | 's' = 'l'): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = centerHref(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  // the label is ONE inline run (a <bdi> must never be a flex item)
  return html`<a${attrs({ class: `btn btn-${kind}${size ? ` btn-${size}` : ''}`, href, rel, target })}><span>${numText(label)}</span></a>`;
}

/** An inline `.link` (ink, underlined). */
export function inlineLink(ctx: CenterCtx, link: SiteLink | null | undefined, cls = 'link'): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = centerHref(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  return html`<a${attrs({ class: cls, href, rel, target })}><span>${numText(label)}</span></a>`;
}

/* ------------------------------------------------------------------ sections */

export interface SectionOpts {
  cls: string;
  band: CenterBand | null;
  labelledBy?: string | null;
  label?: string | null;
  spacing?: 's' | 'm' | 'l';
}

/** The opening `<section>`: anchor id, `data-section-id` (preview click-to-select), band and label. */
export function sectionOpen(id: string, anchor: string | null | undefined, o: SectionOpts): SafeHtml {
  const classes = [o.band ? `band band-${o.band}` : null, o.cls, o.spacing === 's' ? 'band-tight' : o.spacing === 'l' ? 'band-loose' : null].filter(Boolean).join(' ');
  return html`<section${attrs({ id: anchor ?? null, class: classes, 'data-section-id': id, 'aria-labelledby': o.labelledBy ?? null, 'aria-label': o.labelledBy ? null : o.label || null })}>`;
}

export const titleId = (sectionId: string): string => `t-${sectionId}`;

/** The block's catalog label («أرقام وإحصاءات»): the accessible name of a section without a title. */
export const blockLabel = (type: CenterBlockType, lang: Lang): string => (CENTER_BLOCKS[type] as unknown as BlockDef).label[lang];

/** The theme's title mark (a chevron, a bar, a dot …: center.css draws it per theme). */
export const MARK = html`<span class="mark" aria-hidden="true"></span>`;

/**
 * The section head: the title (h2, or h1 when the page has none yet and `canH1`) with the theme's mark, and the lead.
 * Nothing when both are empty.
 */
export function sectionHead(ctx: CenterCtx, sectionId: string, title: string, lead: HtmlValue, o: { center?: boolean; canH1?: boolean } = {}): SafeHtml {
  if (!title && !lead) return html``;
  const id = titleId(sectionId);
  let h: SafeHtml = html``;
  if (title) {
    if (o.canH1 && !ctx.h1) {
      ctx.h1 = true;
      h = html`<h1 id="${id}" class="s-title">${MARK}<span>${numText(title)}</span></h1>`;
    } else h = html`<h2 id="${id}" class="s-title">${MARK}<span>${numText(title)}</span></h2>`;
  }
  return html`<div class="section-head${o.center ? ' center' : ''}">${h}${lead ? html`<p class="lead">${lead}</p>` : ''}</div>`;
}

/** An item's heading under a section: h3 below a titled section, h2 otherwise (the outline never skips a level). */
export function itemHeading(sectionTitled: boolean, content: HtmlValue, cls = ''): SafeHtml {
  return sectionTitled ? html`<h3${attrs({ class: cls || null })}>${content}</h3>` : html`<h2${attrs({ class: cls || null })}>${content}</h2>`;
}

/* ------------------------------------------------------------------ media */

export interface ImageOpts {
  sizes?: string;
  priority?: boolean;
  cls?: string;
  /** alt text when neither the reference nor the library has one */
  alt?: string;
}

/** An uploaded image of the center: srcset from its variants, intrinsic size, lazy by default; nothing when unknown. */
export function image(ctx: CenterCtx, ref: SiteMediaRef | { mediaId: number; alt?: L } | null | undefined, o: ImageOpts = {}): SafeHtml {
  if (!ref) return html``;
  const m = ctx.m.media.get(ref.mediaId);
  if (!m) return html``;
  const variants = [...m.variants].sort((a, b) => a.w - b.w);
  if (!variants.length) return html``;
  const src = mediaSrc(ctx, (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path);
  const srcset = variants.map((v) => `${mediaSrc(ctx, v.path)} ${v.w}w`).join(', ');
  const alt = tl(ref.alt, ctx.lang) || tl(m.alt, ctx.lang) || o.alt || '';
  const focal = m.focal ? `object-position:${Math.round(m.focal.x * 100)}% ${Math.round(m.focal.y * 100)}%` : null;
  // SEO-B: the page's LCP image is preloaded from the head (layout.ts)
  if (o.priority && !ctx.lcp) ctx.lcp = { src, srcset, sizes: o.sizes ?? '(max-width: 1200px) 100vw, 1200px' };
  return html`<img${attrs({
    class: o.cls ?? null, src, srcset, sizes: o.sizes ?? '(max-width: 1200px) 100vw, 1200px', width: m.width, height: m.height, alt,
    loading: o.priority ? null : 'lazy', fetchpriority: o.priority ? 'high' : null, decoding: 'async', style: focal,
  })}>`;
}

/** The stored path of the largest variant of a media item (the lightbox's full image: written out through mediaSrc), or null. */
export function largestSrc(ctx: CenterCtx, mediaId: number): string | null {
  const m = ctx.m.media.get(mediaId);
  if (!m?.variants.length) return null;
  return [...m.variants].sort((a, b) => b.w - a.w)[0]!.path;
}

/** The stored path of the OG image (the 1200×630 JPEG variant) of a media id (written out through mediaUrl). */
export function ogImage(ctx: CenterCtx, mediaId: number | null | undefined): { path: string; width: number; height: number } | null {
  const og = mediaId ? ctx.m.media.get(mediaId)?.ogVariant : null;
  if (!og) return null;
  return { path: og.path, width: og.w, height: og.h ?? Math.round((og.w * 630) / 1200) };
}

/** Words a monogram skips («مركز النور التعليمي» → «ن», «Al Nour Learning Center» → «AN»). */
const GENERIC = new Set(['مركز', 'المركز', 'أكاديمية', 'اكاديمية', 'مدرسة', 'center', 'centre', 'academy', 'learning', 'the', 'school']);

/**
 * The monogram of a name for an avatar or a logo stand-in (decorative): Arabic names give ONE letter (the first of the
 * first meaningful word, without its «ال»), Latin names two («Ahmed Ali» → «AA»); titles «أ.» «د.» «Mr» are skipped.
 */
export function initials(name: string): string {
  const words = name.replace(/^(أ\.|د\.|م\.|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+/u, '').trim().split(/\s+/).filter(Boolean);
  const meaningful = words.filter((w) => !GENERIC.has(w.toLowerCase()));
  const pick = meaningful.length ? meaningful : words;
  const first = (w: string | undefined) => (w ? [...w.replace(/^ال(?=\p{L}{2})/u, '')][0] ?? '' : '');
  if (/\p{Script=Arabic}/u.test(pick[0] ?? '')) return first(pick[0]);
  return (first(pick[0]) + (pick.length > 1 ? first(pick[1]) : '')).toUpperCase();
}

export const avatar = (name: string, cls = 'avatar'): SafeHtml => html`<span class="${cls}" aria-hidden="true">${initials(name)}</span>`;

/** A title's spaced dash stays with the word before it («الرياضيات – الثالث الثانوي» never starts a line with «–»). */
export const keepDash = (text: string): string => text.replace(/ ([–—-]) /g, '\u00A0$1 ');

/** A language-text helper: the text in the page's language (trimmed; '' when empty). */
export const lt = (ctx: CenterCtx, v: L | null | undefined): string => tl(v, ctx.lang);
