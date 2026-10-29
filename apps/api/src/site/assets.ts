/**
 * The web build ecms-site links and falls back to (docs/SAAS-DESIGN.md §1.1, §1.2):
 *  - `site.css` / `site.js` (Angular global entries, emitted unhashed) are hashed at boot and linked as
 *    `/site.css?v=<sha8>`; Caddy serves them (immutable with `?v=`);
 *  - the Rubik woff2 subset each language's page preloads, read from site.css's `./media/…` URLs;
 *  - the SPA's `index.html`, read once: the Phase 3 fallback answers its identical bytes (no-cache, no CSP header) for
 *    an unpublished center or a render exception on a center path;
 *  - Phase 7 (P7-B, additive): the SRI of site.js (sha384 of the bytes, `integrity` on its <script>) and the browser tags'
 *    bootstrap `site-tags.js` (an Angular global entry like site.js), linked as `/site-tags.js?v=<sha8>` with its SRI —
 *    site.js injects it only after consent on a tag page;
 *  - Phase 7 (P7-Q): when the build also holds them under their content's address (`site-<sha8>.js`,
 *    `site-tags-<sha8>.js`: scripts/site-bundles.mjs, run by the web build and release.sh), those are linked instead of
 *    `?v=` — an address always answers the bytes its SRI names, even while scripts/deploy.sh has switched the web
 *    directory and this process (of the release before) still renders; without them (a bare `ng build`) `?v=` as before;
 *  - SEO-A (additive): the brand icons hashed the same way (`/favicon.ico?v=<sha8>`, `/brand/mark.svg?v=…`, the
 *    apple-touch icon, the 192 / 512 marks — immutable at Caddy like every `?v=` asset), the other Rubik subset a
 *    language also needs early (`fontsAlso`), and the mock screens' stylesheet `site-mocks.css` when the build has it;
 *  - Phase 3 (S2, additive): the center sites' own stylesheet `center.css` (hashed the same way, `/center.css?v=<sha8>`)
 *    and the woff2 file each center font pair's body text preloads per language, read from center.css's `./media/…`
 *    URLs (site-kit/themes/center.ts CENTER_FONT_FILES). The platform's `urls` are unchanged.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_FONT_PAIRS, type Lang, type SiteFontPair } from '@ecms/shared';
import type { SiteAssetUrls } from '../site-kit/api.js';
import type { SiteBrandUrls } from '../site-kit/types.js';
import { centerFontUrls } from '../site-kit/themes/center.js';

/** The web build: WEB_DIST_DIR, else the release layout (`<release>/web`), else the repo's `apps/web/dist/web/browser`. */
export function resolveWebDist(configured: string | undefined, here = dirname(fileURLToPath(import.meta.url))): string | null {
  const candidates = configured
    ? [resolve(configured)]
    : [resolve(here, '../../../web'), resolve(here, '../../../web/dist/web/browser'), resolve(here, '../../../../apps/web/dist/web/browser')];
  return candidates.find((c) => existsSync(resolve(c, 'index.html')) || existsSync(resolve(c, 'site.css'))) ?? null;
}

const sha8 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex').slice(0, 8);

/**
 * A site bundle's URL: its content-addressed copy (`/site-<sha8>.js`, scripts/site-bundles.mjs) when the build holds it
 * with the same bytes, else `/site.js?v=<sha8>`.
 */
function bundleUrl(dir: string | null, file: string, buf: Buffer): string {
  const h = sha8(buf);
  const addressed = file.replace(/\.js$/, `-${h}.js`);
  const copy = read(dir, addressed);
  return copy && copy.equals(buf) ? `/${addressed}` : `/${file}?v=${h}`;
}
/** Subresource Integrity of a file's bytes (`sha384-<base64>`). */
export const sri = (buf: Buffer): string => `sha384-${createHash('sha384').update(buf).digest('base64')}`;

function read(dir: string | null, file: string): Buffer | null {
  if (!dir) return null;
  try {
    return readFileSync(resolve(dir, file));
  } catch {
    return null;
  }
}

/** The font file a subset uses in site.css (`./media/rubik-arabic-wght-normal-<HASH>.woff2` → `/media/…`). */
export function fontUrl(css: string, subset: 'arabic' | 'latin'): string | null {
  const m = new RegExp(`url\\(["']?\\.?/?(media/rubik-${subset}-wght-normal(?:-[A-Za-z0-9_-]+)?\\.woff2)["']?\\)`).exec(css);
  return m ? `/${m[1]}` : null;
}

/** The center sites' assets (Phase 3): their stylesheet, the shared site.js, the preload of each font pair. */
export interface CenterAssetUrls {
  css: string;
  js: string;
  /** the woff2 files each pair's pages preload per language (body weight first) */
  fonts: Partial<Record<SiteFontPair, Partial<Record<Lang, string[]>>>>;
}

export interface WebAssets {
  urls: SiteAssetUrls;
  /** the SPA's index.html bytes (null when the build is missing: the fallback then answers 503) */
  spaIndex: Buffer | null;
  dir: string | null;
  /** Phase 3: center.css and the center fonts (absent = `/center.css` unversioned, no preload) */
  center?: CenterAssetUrls;
}

/** The center sites' asset URLs from the web build (`center.css?v=<sha8>`, the font pairs' woff2 per language). */
export function centerAssets(dir: string | null, js: string): CenterAssetUrls {
  const css = read(dir, 'center.css');
  const text = css?.toString('utf8') ?? '';
  const fonts: CenterAssetUrls['fonts'] = {};
  for (const pair of SITE_FONT_PAIRS) {
    fonts[pair] = { ar: centerFontUrls(text, pair, 'ar'), en: centerFontUrls(text, pair, 'en') };
  }
  return { css: css ? `/center.css?v=${sha8(css)}` : '/center.css', js, fonts };
}

/** SEO-A: a file of the build as `<path>?v=<sha8>`, else the plain path (a build without it). */
const versioned = (dir: string | null, path: string): string => {
  const buf = read(dir, path.slice(1));
  return buf ? `${path}?v=${sha8(buf)}` : path;
};

/** SEO-A: the brand icons the pages link, versioned. */
export function brandUrls(dir: string | null): SiteBrandUrls {
  return {
    favicon: versioned(dir, '/favicon.ico'), markSvg: versioned(dir, '/brand/mark.svg'), appleTouch: versioned(dir, '/brand/apple-touch-icon.png'),
    mark192: versioned(dir, '/brand/mark-192.png'), mark512: versioned(dir, '/brand/mark-512.png'),
  };
}

export function loadWebAssets(dir: string | null): WebAssets {
  const css = read(dir, 'site.css');
  const js = read(dir, 'site.js');
  const tags = read(dir, 'site-tags.js');
  const mocks = read(dir, 'site-mocks.css');
  const cssText = css?.toString('utf8') ?? '';
  const fonts: SiteAssetUrls['fonts'] = {};
  const fontsAlso: NonNullable<SiteAssetUrls['fontsAlso']> = {};
  const ar = fontUrl(cssText, 'arabic');
  const en = fontUrl(cssText, 'latin');
  if (ar) fonts.ar = ar;
  if (en) fonts.en = en;
  // an Arabic page's spaces, digits and Latin words come from the Latin file (unicode-range): it is needed at once too
  if (en) fontsAlso.ar = en;
  const urls: SiteAssetUrls = {
    css: css ? `/site.css?v=${sha8(css)}` : '/site.css', js: js ? bundleUrl(dir, 'site.js', js) : '/site.js', fonts, fontsAlso,
    ...(js ? { jsIntegrity: sri(js) } : {}),
    ...(tags ? { tagsJs: bundleUrl(dir, 'site-tags.js', tags), tagsJsIntegrity: sri(tags) } : {}),
    ...(dir ? { brand: brandUrls(dir) } : {}),
    ...(mocks ? { mocksCss: `/site-mocks.css?v=${sha8(mocks)}` } : {}),
  };
  return { urls, spaIndex: read(dir, 'index.html'), dir, center: centerAssets(dir, urls.js) };
}

/**
 * The SPA-index fallback (Phase 3): the identical index.html bytes, no-cache, no CSP header (Caddy's default applies).
 * SEO-A: never indexed (`X-Robots-Tag: noindex, nofollow`), exactly as Caddy's own SPA answers (spa.caddy `spa_noindex`).
 */
export function spaIndexResponse(assets: WebAssets): { status: number; headers: Record<string, string>; body: Buffer } {
  if (!assets.spaIndex) return { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '30' }, body: Buffer.from('ECMS Pro') };
  return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Robots-Tag': SPA_ROBOTS }, body: assets.spaIndex };
}

/** The robots header of every SPA answer (Caddy's spa.caddy `spa_noindex` sends the same). */
export const SPA_ROBOTS = 'noindex, nofollow';
