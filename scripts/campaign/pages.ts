/**
 * The site's live feature pages, read from the CMS seed (apps/api/src/cms/seed/pages/features.ts `FEATURE_PAGES`) so the
 * kit's landings and check.ts's allowed destinations cannot drift from the site (Phase 11, K): every `features/<slug>`
 * page except a «قريبًا» one (its hero's eyebrow says «قريبًا» / “Coming soon”: the desktop app, excluded from all
 * marketing, docs/PHASE11-PLAN.md «Rules for every package»). W1's new pages (`dashboard`, `groups-schedules`,
 * `students`) join the list by themselves once the seed has them.
 */
import { FEATURE_PAGES } from '../../apps/api/src/cms/seed/pages/features.js';
import { LANDING_PAGES } from '../../apps/api/src/cms/seed/pages/landing.js';

interface HeroData { eyebrow?: { ar?: string; en?: string } }

const isSoon = (p: (typeof FEATURE_PAGES)[number]): boolean => {
  const hero = p.doc.sections[0] as unknown as { type?: string; data?: HeroData } | undefined;
  return hero?.type === 'hero' && hero.data?.eyebrow?.ar === 'قريبًا';
};

/** The slugs after `features/` of every live feature page (no «قريبًا» page). */
export function featureSlugs(): string[] {
  return FEATURE_PAGES.filter((p) => p.kind === 'feature' && p.slug.startsWith('features/') && !isSoon(p)).map((p) => p.slug.slice('features/'.length));
}

/** The overview's path (`/features`): a concept whose own page is not in the seed yet lands there. */
export const FEATURES_OVERVIEW = '/features';

/**
 * A concept's landing on a feature page: `/features/<slug>` when the seed has that page, else the overview (W1's
 * `groups-schedules` before its merge). docs.ts regenerates the CSVs once the page exists.
 */
export function featureLanding(slug: string): string {
  return featureSlugs().includes(slug) ? `/features/${slug}` : FEATURES_OVERVIEW;
}

/**
 * 2026-10-29: the ad landings (`/p/<slug>`, noindex) the CMS seed has (apps/api/src/cms/seed/pages/landing.ts
 * `LANDING_PAGES`): an ad may land only on one of them, so a concept whose landing is not seeded yet fails check.ts.
 */
export function landingPaths(): string[] {
  return LANDING_PAGES.filter((p) => p.kind === 'landing' && p.slug.startsWith('p/')).map((p) => `/${p.slug}`);
}
