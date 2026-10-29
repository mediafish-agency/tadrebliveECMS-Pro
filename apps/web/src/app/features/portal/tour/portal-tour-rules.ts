/**
 * «الجولة الإرشادية» of the portal — the pure rules the wrapper (portal-tour.service.ts, portal-tour-engine.ts) applies,
 * kept free of Angular and of the definitions so the unit spec reads them alone. Only @ecms/shared here.
 */
import { autoTourDecision, tourAllowed, tourForUrl, type Lang, type TourDef, type TourState, type TourViewer } from '@ecms/shared';

/** localStorage key that lets an automated browser get automatic tours (the staff wrapper's: core/tour/tour.service.ts) */
export const PORTAL_TOUR_AUTOMATION_KEY = 'ecms.tours.automation';

/** the portal's phone width (the staff wrapper's) */
export const PORTAL_PHONE = '(max-width: 599.98px)';

/**
 * A browser driven by automation (navigator.webdriver) gets no AUTOMATIC tour unless it opts in
 * (localStorage['ecms.tours.automation'] = 'on'); «؟» still works.
 */
export function portalAutomated(nav: Pick<Navigator, 'webdriver'> | undefined, storage: Pick<Storage, 'getItem'> | undefined): boolean {
  if (!nav?.webdriver) return false;
  try {
    return storage?.getItem(PORTAL_TOUR_AUTOMATION_KEY) !== 'on';
  } catch {
    return true;
  }
}

/** The portal's pages where a tour may run: /portal/** but the sign-in page. */
export function portalTourPage(url: string): boolean {
  return /^\/portal(?:[/?#]|$)/.test(url) && !/^\/portal\/login(?:[/?#]|$)/.test(url);
}

const pathOf = (url: string): string => url.split(/[?#]/)[0]!;

/**
 * One page view of the portal: the path — and on a student's page also its tab (`?tab=`): each tab is its own page view,
 * so its tour starts the first time the tab opens (any other query change is the same view).
 */
export function portalViewKey(url: string): string {
  const path = pathOf(url);
  if (!/^\/portal\/s\/[^/]+$/.test(path)) return path;
  const tab = new URLSearchParams(url.split('?')[1]?.split('#')[0] ?? '').get('tab');
  return tab && tab !== 'overview' ? `${path}?tab=${tab}` : path;
}

/**
 * The address a definition is matched against: «نظرة عامة» has no `?tab=` (portal-student.page `select` removes it), a
 * `?tab=overview` typed by hand is the same page.
 */
export function portalMatchUrl(url: string): string {
  const key = portalViewKey(url);
  return key.split('#')[0]!;
}

/** The page's screen tour this viewer may see (the most specific match), or null. */
export function portalPageTour(defs: readonly TourDef[], url: string, viewer: TourViewer): TourDef | null {
  return tourForUrl(defs.filter((d) => tourAllowed(d, viewer)), 'portal', portalMatchUrl(url));
}

/** The first-sign-in tour belongs to the home page (/portal), where its anchors are; elsewhere none. */
export function portalWelcomeAt(url: string, welcome: TourDef): TourDef | null {
  return pathOf(url) === '/portal' ? welcome : null;
}

export type PortalAutoDecision = { show: 'invite' } | { show: 'welcome'; def: TourDef } | { show: 'page'; def: TourDef } | null;

/** What starts by itself on this page view (autoTourDecision: the invitation, the first-sign-in tour, the page's tour). */
export function portalAutoDecision(
  state: TourState, url: string, defs: readonly TourDef[], welcome: TourDef, viewer: TourViewer, busy = false,
): PortalAutoDecision {
  const page = portalPageTour(defs, url, viewer);
  const first = portalWelcomeAt(url, welcome);
  const d = autoTourDecision(state, first, page, busy);
  if (!d) return null;
  if (d.show === 'invite') return d;
  if (d.show === 'welcome') return { show: 'welcome', def: welcome };
  return { show: 'page', def: page! };
}

/**
 * «دليل هذه الصفحة»: the help article on the platform site (absolute), from the platform's host, in the interface
 * language: definitions name the Arabic path, the English article lives under `/en` (the staff side's help-url.ts).
 */
export function portalGuideUrl(platformHost: string, path: string, loc: Pick<Location, 'protocol' | 'port'>, lang: Lang = 'ar'): string {
  const port = loc.port ? `:${loc.port}` : '';
  const abs = `${path.startsWith('/') ? '' : '/'}${path}`;
  const localized = lang === 'en' && /^\/help(?:[/?#]|$)/.test(abs) ? `/en${abs}` : abs;
  return `${loc.protocol}//${platformHost}${port}${localized}`;
}
