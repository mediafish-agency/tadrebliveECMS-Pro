/**
 * SEO-A: the speed hints of a page's `<head>`, shared by the platform's layout (layout.ts) and the centers' (SEO-B calls
 * the same helpers — docs/SITE.md §12):
 *  - `mediaPreconnect()`: `preconnect` + `dns-prefetch` to the media CDN (Phase 5's `mediaBase`) when the page links
 *    uploaded files through it — the connection is open before the first image is found;
 *  - `imagePreload()`: the LCP picture (the first `priority` image: a hero's, a post's cover) as
 *    `<link rel="preload" as="image" imagesrcset imagesizes fetchpriority="high">`, so it starts with the stylesheet;
 *  - `usesMockScreens()`: whether a page's body holds a mock screen or a device frame (the only users of
 *    site-mocks.css, which the other pages never load).
 */
import { attrs, html, join, type SafeHtml } from './html.js';

/** The origin (`https://cdn.example`) of a media CDN base (`https://cdn.example/ecms/media`), or null. */
export function mediaOriginOf(mediaBase: string | null | undefined): string | null {
  if (!mediaBase) return null;
  try {
    const u = new URL(mediaBase);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** `preconnect` and `dns-prefetch` to the media CDN (nothing without one: the files are the page's own origin). */
export function mediaPreconnect(mediaBase: string | null | undefined): SafeHtml {
  const origin = mediaOriginOf(mediaBase);
  if (!origin) return html``;
  // images are fetched without CORS: a plain preconnect (no `crossorigin`), the dns-prefetch for older browsers
  return html`<link rel="preconnect" href="${origin}"><link rel="dns-prefetch" href="${origin}">`;
}

/** The picture a page shows first and largest (its `<img>`'s src, srcset and sizes). */
export interface PreloadImage {
  src: string;
  srcset?: string | null;
  sizes?: string | null;
}

/** The preload of the LCP picture (nothing when the page has none). */
export function imagePreload(img: PreloadImage | null | undefined): SafeHtml {
  if (!img?.src) return html``;
  return html`<link${attrs({ rel: 'preload', as: 'image', href: img.src, imagesrcset: img.srcset || null, imagesizes: img.srcset ? img.sizes || null : null, fetchpriority: 'high' })}>`;
}

/**
 * Whether rendered body HTML holds a mock screen (`class="ui …"`, a printed card or receipt, the code boxes, the hero's
 * stage) or a bento `.frame` — what site-mocks.css styles (apps/web/src/site/site-mocks.scss: every rule there sits
 * under one of these roots). A real screenshot's device frame (`device-browser is-shot`) needs none of it.
 */
export function usesMockScreens(body: string): boolean {
  return /class="(?:[^"]* )?(?:ui|frame|mock-fig|paper-receipt|card-print|otp|stage|tour-card|p6-aside|phone-set)(?: [^"]*)?"/.test(body);
}

/** Several hints in order (empty ones dropped). */
export const headHints = (parts: readonly SafeHtml[]): SafeHtml => join(parts.filter((p) => p.html));
