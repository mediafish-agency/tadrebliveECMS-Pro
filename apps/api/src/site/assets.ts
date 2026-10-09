/**
 * The web build ecms-site links and falls back to (docs/SAAS-DESIGN.md §1.1, §1.2):
 *  - `site.css` / `site.js` (Angular global entries, emitted unhashed) are hashed at boot and linked as
 *    `/site.css?v=<sha8>`; Caddy serves them (immutable with `?v=`);
 *  - the Rubik woff2 subset each language's page preloads, read from site.css's `./media/…` URLs;
 *  - the SPA's `index.html`, read once: the Phase 3 fallback answers its identical bytes (no-cache, no CSP header) for
 *    an unpublished center or a render exception on a center path.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SiteAssetUrls } from '../site-kit/api.js';

/** The web build: WEB_DIST_DIR, else the release layout (`<release>/web`), else the repo's `apps/web/dist/web/browser`. */
export function resolveWebDist(configured: string | undefined, here = dirname(fileURLToPath(import.meta.url))): string | null {
  const candidates = configured
    ? [resolve(configured)]
    : [resolve(here, '../../../web'), resolve(here, '../../../web/dist/web/browser'), resolve(here, '../../../../apps/web/dist/web/browser')];
  return candidates.find((c) => existsSync(resolve(c, 'index.html')) || existsSync(resolve(c, 'site.css'))) ?? null;
}

const sha8 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex').slice(0, 8);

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

export interface WebAssets {
  urls: SiteAssetUrls;
  /** the SPA's index.html bytes (null when the build is missing: the fallback then answers 503) */
  spaIndex: Buffer | null;
  dir: string | null;
}

export function loadWebAssets(dir: string | null): WebAssets {
  const css = read(dir, 'site.css');
  const js = read(dir, 'site.js');
  const cssText = css?.toString('utf8') ?? '';
  const fonts: SiteAssetUrls['fonts'] = {};
  const ar = fontUrl(cssText, 'arabic');
  const en = fontUrl(cssText, 'latin');
  if (ar) fonts.ar = ar;
  if (en) fonts.en = en;
  return {
    urls: { css: css ? `/site.css?v=${sha8(css)}` : '/site.css', js: js ? `/site.js?v=${sha8(js)}` : '/site.js', fonts },
    spaIndex: read(dir, 'index.html'),
    dir,
  };
}

/** The SPA-index fallback (Phase 3): the identical index.html bytes, no-cache, no CSP header (Caddy's default applies). */
export function spaIndexResponse(assets: WebAssets): { status: number; headers: Record<string, string>; body: Buffer } {
  if (!assets.spaIndex) return { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '30' }, body: Buffer.from('ECMS Pro') };
  return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, body: assets.spaIndex };
}
