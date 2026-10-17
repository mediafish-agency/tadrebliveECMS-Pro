/**
 * The render context of one page, and the helpers every block shares: the band a section sits on, the section head
 * (the chevron title), buttons from CMS links (localized, allowlisted, signup CTAs following the signup mode), images
 * from uploaded media (srcset / sizes / intrinsic size / lazy). Media paths stay the stored relative `/files/…` until
 * they are written out: mediaSrc() / mediaUrl() resolve them through `ctx.mediaBase` (the media CDN while
 * MEDIA_STORAGE=spaces, Phase 5; null = the same `/files/…` paths, byte for byte, as before).
 */
import { absoluteMediaUrl, isAllowedImageSrc, mediaHref, type L, type Lang, type SaasPlansResponse, type SiteLink, type SiteMediaRef } from '@ecms/shared';
import type { CspNeeds } from './csp.js';
import { attrs, html, type HtmlValue, type SafeHtml } from './html.js';
import { tl } from './i18n.js';
import { numText } from './num.js';
import type { SiteGlobalsView, SiteMediaView, SitePageView, SitePostsView, SiteSettingsView } from './types.js';
import { langPath, linkRel, localizeHref } from './url.js';

/** The bands of §9.3: white and paper alternate, at most two ink bands per page. */
export type Band = 'white' | 'paper' | 'ink';

export interface RenderCtx {
  lang: Lang;
  preview: boolean;
  origin: string;
  /** the public path rendered (no query) */
  path: string;
  query: Readonly<Record<string, string>>;
  /** the landing URL's campaign keys (utm_*, gclid, fbclid) for the no-JS lead form's hidden fields; empty when cached */
  tracking: Readonly<Record<string, string>>;
  page: SitePageView | null;
  globals: SiteGlobalsView;
  plans: SaasPlansResponse;
  settings: SiteSettingsView;
  media: ReadonlyMap<number, SiteMediaView>;
  posts: SitePostsView;
  /** the brand's product name in this language («ECMS Pro») */
  product: string;
  /** what the CSP must allow (set by the blocks while rendering) */
  needs: CspNeeds;
  /** the page's h1 is out (the first hero); later titles are h2 */
  h1: boolean;
  /** JSON-LD objects the blocks contribute (FAQPage …) */
  jsonLd: Record<string, unknown>[];
  /** the page has a lead form (site.js wires it) */
  forms: boolean;
  /**
   * the media CDN origin stored `/files/…` paths are linked through (Phase 5: MEDIA_CDN_BASE while MEDIA_STORAGE=spaces;
   * the CSP's img-src gains its origin); null = same-origin `/files/…` as before
   */
  mediaBase: string | null;
}

/** What resolving a media path needs (the platform's RenderCtx and the centers' CenterCtx both have it). */
export interface MediaCtx {
  origin: string;
  mediaBase: string | null;
}

/** A stored media path as the page links it: `/files/…` (no base) or `<base>/files/…` (@ecms/shared mediaHref). */
export const mediaSrc = (ctx: Pick<MediaCtx, 'mediaBase'>, path: string): string => mediaHref(path, ctx.mediaBase);

/** A stored media path as an absolute URL (og:image, twitter:image, JSON-LD): the CDN's, else the page's origin + path. */
export const mediaUrl = (ctx: MediaCtx, path: string): string => absoluteMediaUrl(path, ctx.mediaBase, ctx.origin) ?? ctx.origin + path;

export const EMPTY_POSTS: SitePostsView = { blog: [], help: [], categories: [] };

export const dirOf = (lang: Lang): 'rtl' | 'ltr' => (lang === 'ar' ? 'rtl' : 'ltr');

/* ------------------------------------------------------------------ sections */

export interface SectionOpts {
  /** extra classes (the block's own: 'hero', 'trust', 'cta-band' …) */
  cls?: string | null;
  band?: Band | null;
  /** the id of the heading that labels the section; else `label` */
  labelledBy?: string | null;
  label?: string | null;
  spacing?: 's' | 'm' | 'l';
}

/** The opening `<section>` of a block: anchor id, `data-section-id` (preview click-to-select), band and label. */
export function sectionOpen(id: string, anchor: string | null | undefined, o: SectionOpts): SafeHtml {
  const classes = [o.band ? `band band-${o.band}` : null, o.cls, o.spacing === 's' ? 'band-tight' : o.spacing === 'l' ? 'band-loose' : null].filter(Boolean).join(' ');
  return html`<section${attrs({ id: anchor ?? null, class: classes || null, 'data-section-id': id, 'aria-labelledby': o.labelledBy ?? null, 'aria-label': o.labelledBy ? null : o.label || null })}>`;
}

/** The id of a section's heading. */
export const titleId = (sectionId: string): string => `t-${sectionId}`;

/** The chevron title + lead of a section (nothing when both are empty). */
export function sectionHead(sectionId: string, title: string, lead: HtmlValue, o: { center?: boolean; level?: 'h1' | 'h2' } = {}): SafeHtml {
  if (!title && !lead) return html``;
  const id = titleId(sectionId);
  const h = title
    ? (o.level === 'h1'
      ? html`<h1 id="${id}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h1>`
      : html`<h2 id="${id}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h2>`)
    : '';
  return html`<div class="section-head${o.center ? ' center' : ''}">${h}${lead ? html`<p>${lead}</p>` : ''}</div>`;
}

/**
 * An item's heading (a tile, a row, a step, a tour panel): h3 under the section's h2, or h2 when the section has no
 * title, so the outline never skips a level after the page's h1.
 */
export function itemHeading(sectionTitled: boolean, content: HtmlValue): SafeHtml {
  return sectionTitled ? html`<h3>${content}</h3>` : html`<h2>${content}</h2>`;
}

/**
 * An item's small pill (Phase 6 `badge`: «جديد» / «New» on a grid item, a bento tile, a row, a tour tab); nothing when
 * the badge is absent or empty in this language.
 */
export function badgePill(badge: L | null | undefined, lang: Lang): SafeHtml {
  const text = badge ? tl(badge, lang) : '';
  return text ? html`<span class="tag tag-new">${numText(text)}</span>` : html``;
}

/* ------------------------------------------------------------------ links and buttons */

/**
 * The href of a CMS link on this page: allowlisted, localized; a signup CTA follows the signup mode (`off` → the demo
 * request, docs/SAAS-DESIGN.md §5.4). null when the link must not render.
 */
export function hrefOf(ctx: RenderCtx, href: string | null | undefined): string | null {
  if (!href) return null;
  const signup = href === '/signup' || href.startsWith('/signup?') || href.startsWith('/signup/');
  if (signup && ctx.settings.signupMode === 'off') return langPath('/demo', ctx.lang);
  return localizeHref(href, ctx.lang);
}

/** A `.btn` from a CMS link (label in `ctx.lang`); nothing when the label is empty or the target is refused. */
export function button(ctx: RenderCtx, link: SiteLink | { label: L; href: string } | null | undefined, kind: 'primary' | 'secondary' | 'quiet', size: '' | 'l' | 's' = 'l'): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  // the label is ONE inline run (a <bdi> must never be a flex item, §9.10)
  return html`<a${attrs({ class: `btn btn-${kind}${size ? ` btn-${size}` : ''}`, href, rel, target })}><span>${numText(label)}</span></a>`;
}

/** A primary + secondary pair; the secondary is dropped when the signup mode sends both to the same page. */
export function buttonPair(ctx: RenderCtx, primary: SiteLink | null | undefined, secondary: SiteLink | null | undefined, size: '' | 'l' | 's' = 'l'): SafeHtml[] {
  const p = button(ctx, primary, 'primary', size);
  const same = primary && secondary && hrefOf(ctx, primary.href) === hrefOf(ctx, secondary.href);
  return [p, same ? html`` : button(ctx, secondary, 'secondary', size)];
}

/** An inline `.link` (ink, underlined); `text` before it stays plain when the label holds a question («لم تجد إجابتك؟ تواصل معنا»). */
export function inlineLink(ctx: RenderCtx, link: SiteLink | null | undefined): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  const q = /^(.*[؟?])\s+(\S.*)$/.exec(label);
  const a = (text: string) => html`<a${attrs({ class: 'link', href, rel, target })}>${numText(text)}</a>`;
  return q ? html`${numText(q[1]!)} ${a(q[2]!)}` : a(label);
}

/* ------------------------------------------------------------------ media */

export interface ImageOpts {
  /** `sizes` attribute (CSS widths the image is shown at) */
  sizes?: string;
  /** above the fold: eager + fetchpriority=high (the hero) */
  priority?: boolean;
  cls?: string;
}

/** An uploaded image (`cms_media`): srcset from its variants, intrinsic size, lazy by default; nothing when unknown. */
export function image(ctx: RenderCtx, ref: SiteMediaRef | null | undefined, o: ImageOpts = {}): SafeHtml {
  if (!ref) return html``;
  const m = ctx.media.get(ref.mediaId);
  if (!m) return html``;
  const variants = [...m.variants].filter((v) => isAllowedImageSrc(v.path)).sort((a, b) => a.w - b.w);
  if (!variants.length) return html``;
  const src = mediaSrc(ctx, (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path);
  const srcset = variants.map((v) => `${mediaSrc(ctx, v.path)} ${v.w}w`).join(', ');
  const alt = tl(ref.alt, ctx.lang) || tl(m.alt, ctx.lang);
  return html`<img${attrs({
    class: o.cls ?? null, src, srcset, sizes: o.sizes ?? '(max-width: 1200px) 100vw, 1200px', width: m.width, height: m.height, alt,
    loading: o.priority ? null : 'lazy', fetchpriority: o.priority ? 'high' : null, decoding: 'async',
  })}>`;
}

/** The stored path of the OG image (the 1200×630 JPEG variant) of a media id (written out through mediaUrl()). */
export function ogImage(ctx: RenderCtx, mediaId: number | null | undefined): { path: string; width: number; height: number } | null {
  const m = mediaId ? ctx.media.get(mediaId) : undefined;
  const og = m?.ogVariant;
  if (!og || !isAllowedImageSrc(og.path)) return null;
  return { path: og.path, width: og.w, height: og.h ?? Math.round((og.w * 630) / 1200) };
}
