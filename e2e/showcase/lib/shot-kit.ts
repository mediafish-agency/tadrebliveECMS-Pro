/**
 * The shot list's vocabulary (e2e/showcase/shots.ts): what a shot is, what its `prepare` receives, the views, and the
 * small helpers the lists share.
 */
import type { Locator, Page } from '@playwright/test';
import type { Api } from '../../helpers/door.js';
import type { Crop, Highlight, Host, Role, Stage, View } from './stage.js';
import type { SeedFacts } from './world.js';

export type { Crop, Highlight, Host, Role, View };

export interface ShotKit {
  page: Page;
  stage: Stage;
  facts: SeedFacts;
  view: View;
  lang: 'ar' | 'en';
  device: 'desk' | 'phone';
  /** the view's language of a label */
  t(ar: string, en: string): string;
  /** the full URL of a path on a host (default: the shot's) */
  url(path: string, host?: Host): string;
  /** navigate and settle */
  go(path: string, host?: Host): Promise<void>;
  settle(): Promise<void>;
  tid(id: string): Locator;
  /** the owner's API (lookups, and the changes a shot needs first) */
  owner(): Promise<Api>;
  /** a student the shot acts on: the view's own when the seed reserved one (`collect.ar-desk`), else the shared one */
  actor(role: string): number;
}

export interface Shot {
  /** the media key without the view (`feat.attendance.sheet` → `feat.attendance.sheet.desk.ar`); `og.*` keys stay as they are */
  key: string;
  role: Role;
  host?: Host;
  path: string | ((k: ShotKit) => string);
  views: readonly View[];
  prepare?: (k: ShotKit) => Promise<void>;
  /** undo what `prepare` changed (the next view starts from the same data) */
  after?: (k: ShotKit) => Promise<void>;
  /** a selector that must be visible once the page is open (before `prepare`) */
  wait?: string;
  crop?: Crop | ((k: ShotKit) => Crop);
  highlights?: Highlight[] | ((k: ShotKit) => Highlight[]);
  hide?: string[];
  /** a viewport of its own (CSS px), e.g. the 1200 × 630 Open Graph pictures */
  viewport?: { width: number; height: number };
  /** 'real': the page's clock is the real time (a screen whose content the server stamps with its own clock: the kiosk) */
  clock?: 'scene' | 'real';
  /** capture as soon as `prepare` ends (a screen that changes by itself soon after: the kiosk's 4-second greeting) */
  now?: boolean;
  alt: { ar: string; en: string };
}

export const DESK: readonly View[] = ['ar-desk', 'en-desk'];
export const ALL: readonly View[] = ['ar-desk', 'en-desk', 'ar-phone', 'en-phone'];
export const PHONE: readonly View[] = ['ar-phone', 'en-phone'];
/** an Open Graph picture: captured once, in Arabic on the desk */
export const OG_VIEW: readonly View[] = ['ar-desk'];
export const OG_SIZE = { width: 1200, height: 630 } as const;

/** `[data-testid="…"]` */
export const tid = (id: string): string => `[data-testid="${id}"]`;
/** a staff path on the center (its app lives under /admin: the center has a website) */
export const A = (p: string): string => `/admin${p === '/' ? '/' : p}`;
/** the innermost section around a heading (a settings page's block; `section:has()` would also match the outer card) */
export const block = (headingId: string): string => `xpath=//*[@id="${headingId}"]/ancestor::section[1]`;

/** Clicks a tab (role=tab) by its label in the view's language. */
export async function tab(k: ShotKit, ar: string, en: string): Promise<void> {
  await k.page.getByRole('tab', { name: k.t(ar, en), exact: true }).first().click();
  await k.settle();
}

/** Clicks a button by its label in the view's language. */
export async function button(k: ShotKit, ar: string, en: string, exact = false): Promise<void> {
  await k.page.getByRole('button', { name: k.t(ar, en), exact }).first().click();
  await k.settle();
}

/** Scrolls an element to the middle (or the top) of the viewport. */
export async function reveal(k: ShotKit, selector: string, block: 'center' | 'start' = 'center'): Promise<void> {
  await k.page.locator(selector).first().evaluate((el, b) => el.scrollIntoView({ block: b, inline: 'nearest' }), block);
  await k.settle();
}

/** Scrolls (every scroller, nested ones included) so that `selector`'s top sits `offset` px below the viewport's top. */
export async function scrollTo(k: ShotKit, selector: string, offset = 90): Promise<void> {
  await k.page.locator(selector).first().evaluate((el, o) => {
    (el as HTMLElement).style.scrollMarginTop = `${o}px`;
    el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  }, offset);
  await k.settle();
}

/**
 * Scrolls the app's own scroller (`main`, the staff shell's canvas or the portal's page) so that `selector`'s top sits
 * `offset` px below the scroller's top — and nothing else: `scrollIntoView` also moves `overflow: hidden` ancestors,
 * which shifts the whole shell (Phase 10's subscription page). Stops at the scroller's end.
 */
export async function scrollMain(k: ShotKit, selector: string, offset = 90): Promise<void> {
  await k.page.locator(selector).first().evaluate((el, o) => {
    const main = el.closest('main') ?? document.scrollingElement;
    if (!main) return;
    const top = el.getBoundingClientRect().top - (main === document.scrollingElement ? 0 : main.getBoundingClientRect().top) + main.scrollTop - o;
    main.scrollTop = Math.max(0, top);
  }, offset);
  await k.settle();
}

/** The student's code (N00017), for the scanner fields. */
export async function studentCode(k: ShotKit, id: number): Promise<string> {
  const api = await k.owner();
  return (await api.get<{ code: string }>(`/api/m/student/${id}`)).code;
}
