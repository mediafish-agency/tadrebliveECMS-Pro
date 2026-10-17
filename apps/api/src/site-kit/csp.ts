/**
 * Content-Security-Policy of the public sites (docs/SAAS-DESIGN.md §1.6, §1.4 item 7). Nonce-free: pages have no inline
 * script (configuration and JSON-LD are data blocks), so one rendering serves every visitor and caches.
 *  - `site`: the §1.6 policy, exactly; `frame-src` is added only on a page that holds a YouTube or a map facade (the
 *    frame loads on click), `form-action` gains the center hosts only on `/signin` (its answer redirects there), and
 *    `img-src` is `'self' data:` (posters and map placeholders are self-hosted) plus, while the media live on Spaces
 *    (Phase 5, MEDIA_STORAGE=spaces), the media CDN's origin (`mediaOrigin`: the origin of the renderer's mediaBase,
 *    MEDIA_CDN_BASE) — without it the policy is byte for byte the one before Phase 5; Phase 7: `media-src 'self'` plus
 *    the media CDN's origin only on a page that plays a self-hosted video file (`videoFile`), every other page's policy
 *    unchanged;
 *  - `preview`: an opaque-origin sandbox the editor (same origin) may frame.
 */
export type SiteCspMode = 'site' | 'preview';

export interface CspNeeds {
  /** the page has a YouTube facade (youtube-nocookie.com) — Phase 7: renamed from `video` */
  youtube?: boolean;
  /** Phase 7: the page plays a self-hosted MP4 (`media-src 'self'` + the media CDN's origin) */
  videoFile?: boolean;
  /** the page has a map facade (google.com/maps embed; center sites, Phase 3) */
  map?: boolean;
  /**
   * a host-source the page's form may be redirected to (`/signin`: its GET answers 302 to the center's own
   * `https://<slug>.<base>/admin/login`, and browsers enforce `form-action` on a form's redirects too)
   */
  formRedirect?: string;
  /**
   * the media CDN's origin (`https://<bucket>.<region>.cdn.digitaloceanspaces.com`) while uploaded images are linked
   * through it (mediaOriginOf(ctx.mediaBase)); absent = images are same-origin `/files/…` (`img-src 'self' data:`)
   */
  mediaOrigin?: string | null;
  /**
   * the page is served over plain `http:` (development only: a production origin is always https): no
   * `upgrade-insecure-requests`, which would send WebKit's subresource requests of an `http://*.localhost` page to https
   */
  plainHttp?: boolean;
}

const SITE_DIRECTIVES = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", 'upgrade-insecure-requests',
] as const;

export const PREVIEW_CSP = "sandbox allow-scripts allow-popups; frame-ancestors 'self'";

/** The frame origins a facade may open. */
export const FRAME_ORIGINS = { video: 'https://www.youtube-nocookie.com', map: 'https://www.google.com' } as const;

/**
 * The CSP host-source of a media base (`https://cdn.example/` → `https://cdn.example`); null for nothing, or for
 * anything but an http(s) URL without credentials (never a wildcard, a path or a quote into the policy).
 */
export function mediaOriginOf(base: string | null | undefined): string | null {
  if (!base) return null;
  try {
    const u = new URL(base.trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(u.host)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function buildCsp(mode: SiteCspMode, needs: CspNeeds = {}): string {
  if (mode === 'preview') return PREVIEW_CSP;
  const frames: string[] = [];
  if (needs.youtube) frames.push(FRAME_ORIGINS.video);
  if (needs.map) frames.push(FRAME_ORIGINS.map);
  const directives: string[] = [...SITE_DIRECTIVES];
  if (needs.formRedirect) directives[directives.indexOf("form-action 'self'")] = `form-action 'self' ${needs.formRedirect}`;
  const media = mediaOriginOf(needs.mediaOrigin);
  if (media) directives[directives.indexOf("img-src 'self' data:")] = `img-src 'self' data: ${media}`;
  if (needs.videoFile) directives.splice(directives.indexOf("font-src 'self'"), 0, media ? `media-src 'self' ${media}` : "media-src 'self'");
  if (frames.length) directives.splice(directives.indexOf("frame-ancestors 'none'"), 0, `frame-src ${frames.join(' ')}`);
  if (needs.plainHttp) directives.splice(directives.indexOf('upgrade-insecure-requests'), 1);
  return directives.join('; ');
}
