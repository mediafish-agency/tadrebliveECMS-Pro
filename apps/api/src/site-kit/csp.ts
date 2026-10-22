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
 *  - Phase 7 (P7-B): a TAG page (`needs.tags`: the browser tags of tracking.ts, after consent) adds the origins of its
 *    ENABLED vendors only (TAG_ORIGINS) to script / connect / img / frame-src, and `report-uri /api/public/csp-report`
 *    (counted in /admin/health). Every other page's policy is byte for byte the one before Phase 7 (csp-pin spec).
 *  - Phase 9b («The CSP decision», docs/CONTRACTS.md): a `/learn/<slug>` page that shows a free preview from a platform
 *    other than YouTube (`needs.embed`: its facade frames that platform's player on click; the owner allows any https
 *    platform, and a player may redirect its frame to another of its hosts) gets `frame-src https:` — alone, since the
 *    scheme covers a YouTube or a map facade (or a tag's frame) on the same page. Every other page keeps its bytes.
 */
import type { TrackingVendor } from '@ecms/shared';

export type SiteCspMode = 'site' | 'preview';

/** The vendors whose browser tag a page may load (the enabled ones only). */
export type TagNeeds = Partial<Record<TrackingVendor, boolean>>;

export interface CspNeeds {
  /** the page has a YouTube facade (youtube-nocookie.com) — Phase 7: renamed from `video` */
  youtube?: boolean;
  /** Phase 7: the page plays a self-hosted MP4 (`media-src 'self'` + the media CDN's origin) */
  videoFile?: boolean;
  /** the page has a map facade (google.com/maps embed; center sites, Phase 3) */
  map?: boolean;
  /**
   * Phase 9b: the page has a facade of a lesson from another platform (a `/learn/<slug>` free preview of kind `embed`):
   * `frame-src https:` (the scheme covers the other facades' origins)
   */
  embed?: boolean;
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
  /** Phase 7: the page carries the browser tags of these vendors (absent / none = no tag origins, no report-uri) */
  tags?: TagNeeds;
}

type TagDirective = 'script' | 'connect' | 'img' | 'frame';

/**
 * The origins each vendor's tag needs (docs/PHASE7-PLAN.md §B.4), added on tag pages for the enabled vendors only.
 * TikTok's set is confirmed with a report-only run in staging (the reports are counted in /admin/health).
 */
export const TAG_ORIGINS: Readonly<Record<TrackingVendor, Partial<Record<TagDirective, readonly string[]>>>> = {
  ga4: {
    script: ['https://*.googletagmanager.com'],
    connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com'],
    img: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com'],
  },
  gads: {
    script: ['https://www.googleadservices.com', 'https://googleads.g.doubleclick.net', 'https://www.google.com'],
    connect: ['https://*.g.doubleclick.net', 'https://www.google.com', 'https://www.google.com.eg', 'https://www.googleadservices.com', 'https://pagead2.googlesyndication.com'],
    img: ['https://googleads.g.doubleclick.net', 'https://*.g.doubleclick.net', 'https://www.google.com', 'https://www.google.com.eg'],
    frame: ['https://td.doubleclick.net', 'https://www.googletagmanager.com'],
  },
  meta: {
    script: ['https://connect.facebook.net'],
    connect: ['https://www.facebook.com', 'https://connect.facebook.net'],
    img: ['https://www.facebook.com'],
  },
  tiktok: {
    script: ['https://analytics.tiktok.com'],
    connect: ['https://analytics.tiktok.com'],
    img: ['https://analytics.tiktok.com'],
  },
};

/** Where a tag page's browser reports a violation (counted only: commerce/analytics/intake.controller.ts). */
export const CSP_REPORT_URI = '/api/public/csp-report';

const VENDOR_ORDER: readonly TrackingVendor[] = ['ga4', 'gads', 'meta', 'tiktok'];

/** The enabled vendors of a page, in a fixed order (none = not a tag page). */
export const tagVendors = (tags: TagNeeds | undefined): TrackingVendor[] => VENDOR_ORDER.filter((v) => tags?.[v]);

const SITE_DIRECTIVES = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self'", "form-action 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", 'upgrade-insecure-requests',
] as const;

export const PREVIEW_CSP = "sandbox allow-scripts allow-popups; frame-ancestors 'self'";

/** The frame origins a facade may open. */
export const FRAME_ORIGINS = { video: 'https://www.youtube-nocookie.com', map: 'https://www.google.com' } as const;
/** Phase 9b: the frame source of a page with a facade of another platform's player (any https origin, after the click). */
export const EMBED_FRAME_SOURCE = 'https:';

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
  const vendors = tagVendors(needs.tags);
  const extra = (d: TagDirective): string[] => [...new Set(vendors.flatMap((v) => TAG_ORIGINS[v][d] ?? []))];
  const frames: string[] = [];
  if (needs.embed) frames.push(EMBED_FRAME_SOURCE);
  else {
    if (needs.youtube) frames.push(FRAME_ORIGINS.video);
    if (needs.map) frames.push(FRAME_ORIGINS.map);
    for (const f of extra('frame')) if (!frames.includes(f)) frames.push(f);
  }
  const directives: string[] = [...SITE_DIRECTIVES];
  const widen = (from: string, add: readonly string[]) => {
    if (add.length) directives[directives.indexOf(from)] = `${from} ${add.join(' ')}`;
  };
  if (needs.formRedirect) directives[directives.indexOf("form-action 'self'")] = `form-action 'self' ${needs.formRedirect}`;
  const media = mediaOriginOf(needs.mediaOrigin);
  const img = [...(media ? [media] : []), ...extra('img')];
  widen("img-src 'self' data:", img);
  widen("script-src 'self'", extra('script'));
  widen("connect-src 'self'", extra('connect'));
  if (needs.videoFile) directives.splice(directives.indexOf("font-src 'self'"), 0, media ? `media-src 'self' ${media}` : "media-src 'self'");
  if (frames.length) directives.splice(directives.indexOf("frame-ancestors 'none'"), 0, `frame-src ${frames.join(' ')}`);
  if (needs.plainHttp) directives.splice(directives.indexOf('upgrade-insecure-requests'), 1);
  if (vendors.length) directives.push(`report-uri ${CSP_REPORT_URI}`);
  return directives.join('; ');
}

/**
 * A tag page's extra headers (§A.6): the features no vendor may use, and Trusted Types in report-only mode (counted
 * like the CSP's violations). Empty for every other page.
 */
export function tagPageHeaders(needs: CspNeeds): Record<string, string> {
  if (!tagVendors(needs.tags).length) return {};
  return {
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy-Report-Only': `require-trusted-types-for 'script'; report-uri ${CSP_REPORT_URI}`,
  };
}
