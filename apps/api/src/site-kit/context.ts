/**
 * The render context of one page, and the helpers every block shares: the band a section sits on, the section head
 * (the chevron title), buttons from CMS links (localized, allowlisted, signup CTAs following the signup mode), images
 * from uploaded media (srcset / sizes / intrinsic size / lazy). Media paths stay the stored relative `/files/…` until
 * they are written out: mediaSrc() / mediaUrl() resolve them through `ctx.mediaBase` (the media CDN while
 * MEDIA_STORAGE=spaces, Phase 5; null = the same `/files/…` paths, byte for byte, as before).
 */
import {
  absoluteMediaUrl, isAllowedImageSrc, isAllowedVideoSrc, mediaHref, mediaKindOf,
  type CmsMediaVariant, type L, type Lang, type SaasPlansResponse, type SiteFrame, type SiteLink, type SiteMediaRef, type VideoPlayback,
} from '@ecms/shared';
import type { CspNeeds } from './csp.js';
import type { PreloadImage } from './head.js';
import { attrs, html, type HtmlValue, type SafeHtml } from './html.js';
import { t, tl } from './i18n.js';
import { icon } from './icons.js';
import { deviceFrame } from './mocks/index.js';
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
  /** SEO-A: the page's first `priority` picture (its LCP): layout.ts preloads it (head.ts imagePreload) */
  lcp?: PreloadImage | null;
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
  /** Phase 7: a picture something else names (a loop's still under its labelled video): `alt=""` */
  decorative?: boolean;
}

/** An uploaded image (`cms_media`): srcset from its variants, intrinsic size, lazy by default; nothing when unknown. */
export function image(ctx: RenderCtx, ref: SiteMediaRef | null | undefined, o: ImageOpts = {}): SafeHtml {
  if (!ref) return html``;
  const m = ctx.media.get(ref.mediaId);
  if (!m || isVideo(m)) return html``;
  const variants = [...m.variants].filter((v) => isAllowedImageSrc(v.path)).sort((a, b) => a.w - b.w);
  if (!variants.length) return html``;
  const src = mediaSrc(ctx, (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path);
  const srcset = variants.map((v) => `${mediaSrc(ctx, v.path)} ${v.w}w`).join(', ');
  const alt = o.decorative ? '' : tl(ref.alt, ctx.lang) || tl(m.alt, ctx.lang);
  const sizes = o.sizes ?? '(max-width: 1200px) 100vw, 1200px';
  // the first above-the-fold picture is the page's LCP: the head preloads it (SEO-A)
  if (o.priority && !ctx.lcp) ctx.lcp = { src, srcset, sizes };
  return html`<img${attrs({
    class: o.cls ?? null, src, srcset, sizes, width: m.width, height: m.height, alt,
    loading: o.priority ? null : 'lazy', fetchpriority: o.priority ? 'high' : null, decoding: 'async',
  })}>`;
}

/* ------------------------------------------------------------------ Phase 7: videos, frames (docs/PHASE7-PLAN.md §C.3) */

/** The image variant of a media row that best fits `width` px: the narrowest at least that wide, else the widest. */
function imageVariant(m: SiteMediaView | undefined, width: number): CmsMediaVariant | null {
  if (!m) return null;
  const list = m.variants.filter((v) => isAllowedImageSrc(v.path)).sort((a, b) => a.w - b.w);
  return list.find((v) => v.w >= width) ?? list.at(-1) ?? null;
}

/** A library row that is a video (kind, else its mime: older callers pass no kind). */
const isVideo = (m: SiteMediaView | undefined): boolean => !!m && mediaKindOf(m) === 'video';

/** The MP4 file of a video row (its one variant), when it is a stored `/files/….mp4`. */
export function videoFile(m: SiteMediaView | undefined): CmsMediaVariant | null {
  return m && isVideo(m) ? (m.variants.find((v) => isAllowedVideoSrc(v.path)) ?? null) : null;
}

/** The poster of a video use: the use's own still (`poster`), else the video row's own poster. */
export function videoPoster(ctx: RenderCtx, m: SiteMediaView, poster: SiteMediaRef | null | undefined): CmsMediaVariant | null {
  const id = poster?.mediaId ?? m.posterMediaId ?? null;
  const p = id ? ctx.media.get(id) : undefined;
  return p && !isVideo(p) ? imageVariant(p, m.width) : null;
}

export interface VideoOpts {
  playback: VideoPlayback;
  /** the still: a block's poster, a row's image; else the video item's own poster */
  poster?: SiteMediaRef | null;
  /** a loop's still: the `sizes` of its responsive image */
  sizes?: string;
}

/**
 * An uploaded MP4 (`cms_media` kind video, a `{mediaId}` of a video block's `file` or an item's `clip`), nothing when
 * unknown. Without JS it is the native click-to-play player (`controls`, `preload="none"`: nothing is fetched before
 * play but the poster); site.js (`data-play="loop"`) drops the controls of a loop, plays it only while it is at least
 * half on screen, never under reduced motion or Save-Data, and shows its pause / play toggle (WCAG 2.2.2). A loop is
 * `muted` (a silent product clip: it has no audio track, publish-check.ts `video_loop_audio`, and only a muted video may
 * start by itself); a click-to-play video is not (Phase 11: the product tour's music plays when the visitor presses
 * play, and nothing — site.js included — mutes it). The page's CSP gains `media-src` (the media CDN's origin when it has
 * one).
 * Its still is a responsive, LAZY `<img class="vid-still">` under the video (its `srcset`, never fetched before it nears
 * the screen) rather than a `poster` attribute, which every browser fetches at once, whole: below the fold a clip then
 * costs the page's first paint nothing. SEO-A: a click-to-play video's too (it kept a `poster` before).
 */
export function videoEl(ctx: RenderCtx, ref: SiteMediaRef | null | undefined, o: VideoOpts): SafeHtml {
  if (!ref) return html``;
  const m = ctx.media.get(ref.mediaId);
  const file = videoFile(m);
  if (!m || !file) return html``;
  ctx.needs.videoFile = true;
  const loop = o.playback === 'loop';
  // SEO-A: a click-to-play video's still too is the lazy, responsive `<img class="vid-still">` under the player (the
  // narrowest variant the screen needs, fetched only near the viewport) — never a `poster` attribute, which every
  // browser fetches at once and whole (a 1280 px WebP on a phone)
  const stillRef = o.poster ?? (m.posterMediaId ? { mediaId: m.posterMediaId } : null);
  const stillMedia = stillRef ? ctx.media.get(stillRef.mediaId) : undefined;
  const still = stillRef && stillMedia && !isVideo(stillMedia) ? image(ctx, { mediaId: stillRef.mediaId }, { sizes: o.sizes, cls: 'vid-still', decorative: true }) : html``;
  const alt = tl(ref.alt, ctx.lang) || tl(m.alt, ctx.lang);
  const type = file.codec && /^avc[13]\.[0-9A-F]{6}$/.test(file.codec) ? `video/mp4; codecs="${file.codec}"` : 'video/mp4';
  const video = html`<video${attrs({
    muted: loop, playsinline: true, preload: 'none', width: m.width, height: m.height,
    controls: true, 'data-play': o.playback, disableremoteplayback: true, 'aria-label': alt || null,
  })}><source${attrs({ src: mediaSrc(ctx, file.path), type })}></video>`;
  const toggle = loop
    ? html`<button type="button" class="vid-toggle" hidden${attrs({ 'aria-label': t('clipPause', ctx.lang), 'data-play-label': t('clipPlay', ctx.lang), 'data-pause-label': t('clipPause', ctx.lang) })}>${icon('pause')}${icon('play')}</button>`
    : '';
  return html`<div class="vid${loop ? ' vid-loop' : ''}${still.html ? ' has-still' : ''}" data-video>${still}${video}${toggle}</div>`;
}

/** A picture that may stand in a device frame and loop a clip (an image block, a feature row, a tour tab, a bento tile). */
export interface ShotItem {
  media: SiteMediaRef | null;
  clip?: SiteMediaRef | null;
  frame?: SiteFrame;
  framePath?: string | null;
}

/** The frame a shot asks for (absent / 'none' = none). */
export const frameOf = (it: Pick<ShotItem, 'frame'>): Exclude<SiteFrame, 'none'> | null => (it.frame === 'browser' || it.frame === 'phone' ? it.frame : null);

/**
 * The picture of a shot: its loop clip over its still (`media` = the poster and what shows without the clip), else its
 * image; in its browser / phone frame when it has one. Empty when there is nothing to show.
 */
export function shotArt(ctx: RenderCtx, it: ShotItem, o: ImageOpts = {}): SafeHtml {
  const clip = it.clip ? videoEl(ctx, it.clip, { playback: 'loop', poster: it.media, sizes: o.sizes }) : html``;
  const picture = clip.html ? clip : image(ctx, it.media, o);
  if (!picture.html) return picture;
  const frame = frameOf(it);
  return frame ? deviceFrame(frame, picture, it.framePath ?? '') : picture;
}

/** The stored path of the OG image (the 1200×630 JPEG variant) of a media id (written out through mediaUrl()). */
export function ogImage(ctx: RenderCtx, mediaId: number | null | undefined): { path: string; width: number; height: number } | null {
  const m = mediaId ? ctx.media.get(mediaId) : undefined;
  const og = m?.ogVariant;
  if (!og || !isAllowedImageSrc(og.path)) return null;
  return { path: og.path, width: og.w, height: og.h ?? Math.round((og.w * 630) / 1200) };
}
