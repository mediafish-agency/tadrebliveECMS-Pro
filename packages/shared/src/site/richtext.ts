/**
 * Rich text of the public sites (docs/SAAS-DESIGN.md §5.3 "Security"): blog / help bodies, the `rich-text` block and FAQ
 * answers are Markdown rendered by markdown-it with `html: false` (no raw HTML ever reaches a page), links limited to
 * an allowlist of schemes and images to uploaded files. The same rules guard every link field of the block catalog
 * (blocks.ts) and the nav / footer globals, on save (API, zod) and when rendering (site-kit).
 */

/** markdown-it options used by the renderer and the editor's live preview (identical output). */
export const MARKDOWN_OPTIONS = { html: false, linkify: true, breaks: false, typographer: false } as const;

/** The Markdown editor's toolbar (W2), in order. A callout is a blockquote whose first line is `[!info]` / `[!tip]` / `[!warning]`. */
export const MARKDOWN_TOOLBAR = ['bold', 'h2', 'h3', 'bulletList', 'orderedList', 'quote', 'link', 'image', 'callout'] as const;
export type MarkdownToolbarAction = (typeof MARKDOWN_TOOLBAR)[number];

export const CALLOUT_KINDS = ['info', 'tip', 'warning'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];
export const CALLOUT_RE = /^\[!(info|tip|warning)\]\s*$/;

/** Absolute URL hosts that are always fine to link to (WhatsApp click-to-chat). */
const WA_HOSTS = new Set(['wa.me', 'api.whatsapp.com']);

/** `https://` + a DNS host (optional port) + an optional path / query / fragment; no credentials, no IP literals in brackets. */
const HTTPS_URL_RE = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

/** The host of an https URL (lowercase), or null. */
function httpsHost(href: string): string | null {
  const m = HTTPS_URL_RE.exec(href);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * A link target the sites may render: a same-site path ('/pricing', not protocol-relative '//x'), an in-page anchor
 * ('#faq'), `https:` URLs (wa.me included), `mailto:` and `tel:`. Everything else (javascript:, data:, http:, vbscript:,
 * relative 'foo', control characters) is refused.
 */
export function isSafeHref(href: string | null | undefined): boolean {
  if (typeof href !== 'string') return false;
  const h = href.trim();
  if (!h || h.length > 2000 || h !== href || /[\u0000-\u001f\u007f\s\\]/.test(h)) return false;
  if (h.startsWith('#')) return /^#[A-Za-z][\w-]{0,60}$/.test(h);
  if (h.startsWith('/')) return !h.startsWith('//');
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(h)) return true;
  if (/^tel:\+?[\d-]{3,20}$/i.test(h)) return true;
  return httpsHost(h) !== null;
}

/** true for a WhatsApp click-to-chat link (rendered with rel="noopener" and the WhatsApp icon). */
export function isWhatsAppHref(href: string): boolean {
  const host = httpsHost(href);
  return host !== null && WA_HOSTS.has(host);
}

/**
 * Images in Markdown (and every image the renderers write) may only be uploaded IMAGE files: `/files/…` ending in
 * `.png` / `.jpg` / `.webp` (Phase 7: since the library also holds `.mp4` videos, an image path must be an image), no
 * traversal, no query.
 */
export function isAllowedImageSrc(src: string | null | undefined): boolean {
  return typeof src === 'string' && /^\/files\/[A-Za-z0-9/_.-]{1,300}\.(?:png|jpe?g|webp)$/.test(src) && !src.includes('..');
}

/** An uploaded video file (`/files/….mp4`): what a `<video><source>` may point at (Phase 7). */
export function isAllowedVideoSrc(src: string | null | undefined): boolean {
  return typeof src === 'string' && /^\/files\/[A-Za-z0-9/_.-]{1,300}\.mp4$/.test(src) && !src.includes('..');
}

/**
 * Phase 7 Markdown figures (docs/PHASE7-PLAN.md §C.3): an image alone in its paragraph is a `<figure>` whose caption is
 * the image's title — `![alt](/files/… "caption")`; a title of `"browser: caption"` / `"phone: caption"` also puts the
 * picture in that device frame (an empty caption after the colon: the frame alone).
 */
export const MD_FIGURE_FRAMES = ['browser', 'phone'] as const;
export type MdFigureFrame = (typeof MD_FIGURE_FRAMES)[number];

/** A Markdown image title → its frame and its caption (`"phone: The portal"` → phone, «The portal»). */
export function parseFigureTitle(title: string | null | undefined): { frame: MdFigureFrame | null; caption: string } {
  const t = (title ?? '').trim();
  const m = /^(browser|phone):\s*(.*)$/s.exec(t);
  return m ? { frame: m[1] as MdFigureFrame, caption: m[2]!.trim() } : { frame: null, caption: t };
}
