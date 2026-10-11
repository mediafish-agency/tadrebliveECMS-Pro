/**
 * Fingerprints of the CENTER renders the portal-link byte-identity spec checks (center-portal-link.spec.ts, Phase 4
 * W7): every demo page and view, Arabic and English, live and preview, in the four themes, at a fixed clock. The
 * expected values were recorded on the base of W7 (int 191d484 = p4-0) — a site whose portal is not open (or whose
 * header does not ask for the link) must not change by one byte.
 */
import { createHash } from 'node:crypto';
import { SITE_THEME_KEYS, centerPagePath, type CenterSitePayload } from '@ecms/shared';
import { renderCenterPage, renderCenterPreviewDocument, renderCenterView, type CenterView } from '../../src/site-kit/center-api.js';
import { ORIGIN, demoPayload } from './center-fixtures.js';

const ASSETS = { css: '/center.css?v=c0ffee00', js: '/site.js?v=abcdef01', fonts: { ar: '/media/rubik-arabic-wght-normal-X.woff2', en: '/media/rubik-latin-wght-normal-Y.woff2' } };
const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
const fp = (r: { status: number; headers: Record<string, string>; html: string }): string => sha(`${r.status}\n${JSON.stringify(r.headers)}\n${r.html}`);

const VIEWS: readonly [string, CenterView][] = [
  ['course', { kind: 'course', slug: 'math-sec3' }],
  ['teacher', { kind: 'teacher', slug: 'ahmed-abdelrahman' }],
  ['not-found', { kind: 'not-found' }],
  ['unavailable', { kind: 'unavailable' }],
];

/** name → fingerprint of every page / view of the demo site after `adjust` (the caller fixes the clock first). */
export function centerFingerprints(adjust: (site: CenterSitePayload) => void = () => undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const theme of SITE_THEME_KEYS) {
    const site = demoPayload({ theme });
    adjust(site);
    for (const lang of ['ar', 'en'] as const) {
      for (const page of site.pages) {
        const path = centerPagePath(page, lang)!;
        out[`${theme}-page-${page.kind}-${page.slug}-${lang}`] = fp(renderCenterPage({ lang, path, origin: ORIGIN, site, page, preview: false, csp: 'site', assets: ASSETS }));
      }
      const home = site.pages.find((p) => p.kind === 'home')!;
      out[`${theme}-preview-home-${lang}`] = fp(renderCenterPreviewDocument({ lang, path: centerPagePath(home, lang)!, origin: ORIGIN, site, page: home, preview: true, csp: 'preview', assets: ASSETS }));
      for (const [name, v] of VIEWS) {
        out[`${theme}-view-${name}-${lang}`] = fp(renderCenterView({ lang, path: lang === 'ar' ? '/x' : '/en/x', origin: ORIGIN, site, view: v, preview: false, csp: 'site', assets: ASSETS }));
      }
    }
  }
  return out;
}
