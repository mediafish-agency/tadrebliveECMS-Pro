import { inject, signal, type Provider } from '@angular/core';
import { TUI_ICON_RESOLVER } from '@taiga-ui/core/tokens';

/**
 * Icons of the public link pages (/r/<token>, /s/<token>) without a Referer (docs/QA.md Q1-B2).
 *
 * Taiga draws an icon as a CSS mask whose `url(…)` it sets inline on the element, and Chromium (153, checked on
 * http and https) fetches such inline-style URLs with the page's FULL URL as `Referer` whatever the page's referrer
 * policy says — `strict-origin` (index.html) and even `no-referrer` (header or meta) alike. On a public link page that
 * URL is the token, and Caddy's access log records request headers. So on those pages every icon is fetched with
 * `fetch()`, which honours `referrerPolicy: 'no-referrer'`, and handed to the mask as a `data:` URL (the form Taiga's
 * own tuiIconsProvider() registers): the mask itself never makes a request. Until its SVG arrives an icon is an empty
 * mask (it draws nothing); one that cannot be fetched stays empty rather than fall back to a request with the token.
 */

/** A quoted `data:` URL of an SVG, as Taiga's TUI_ICON_REGISTRY holds icons (used inside `url(…)`). */
export const svgDataUrl = (svg: string): string => `"data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}"`;

/** What an icon masks with until its SVG is loaded: nothing. */
export const NO_ICON = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"/>');

export type IconFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'text'>>;

/**
 * An icon resolver over `resolve` (the app's own: icon name → the SVG's URL) that answers `data:` URLs only. The cache
 * is a signal: Taiga resolves inside `computed()`s, so an icon re-renders by itself once its SVG has arrived.
 */
export function noReferrerIconResolver(
  resolve: (icon: string) => string,
  fetchFn: IconFetch = (url, init) => fetch(url, init),
): (icon: string) => string {
  const loaded = signal<ReadonlyMap<string, string>>(new Map());
  const pending = new Set<string>();
  const load = (url: string): void => {
    pending.add(url);
    void fetchFn(url, { referrerPolicy: 'no-referrer', credentials: 'omit' })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(url)))))
      .then((svg) => loaded.update((m) => new Map(m).set(url, svgDataUrl(svg))))
      .catch(() => undefined); // stays an empty mask: never a request that carries the page's URL
  };
  return (icon) => {
    const url = resolve(icon);
    // a data: URL (an icon registered with its SVG) is no request at all
    if (/^["']?data:/i.test(url)) return url;
    const data = loaded().get(url);
    if (data) return data;
    if (!pending.has(url)) load(url);
    return NO_ICON;
  };
}

/**
 * The public link pages' `providers`: every icon inside them (their own, the receipt / results views', the empty
 * states', the buttons') resolves through noReferrerIconResolver() over the app's resolver.
 */
export function providePublicLinkIcons(): Provider {
  return {
    provide: TUI_ICON_RESOLVER,
    useFactory: () => noReferrerIconResolver(inject(TUI_ICON_RESOLVER, { skipSelf: true })),
  };
}
