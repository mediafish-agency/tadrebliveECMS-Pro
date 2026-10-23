/**
 * The capture stage (docs/SHOWCASE.md): a signed-in browser context per role and view, the scene's running clock, the
 * network settle of scripts/dev/screens.mjs, the step highlights (a red ring and its number) and the PNG capture.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Browser, BrowserContext, Page, TestInfo } from '@playwright/test';
import { signInSlot } from '../../helpers/door.js';
import { present, presentDom, type Presenter } from './present.js';
import { CENTER, CENTER_URL, PLATFORM_URL, SCENE_TIME, STAFF_PASSWORD, TWINS, twinUrl, type SeedFacts } from './world.js';

export type View = 'ar-desk' | 'en-desk' | 'ar-phone' | 'en-phone';
export const VIEWS: readonly View[] = ['ar-desk', 'en-desk', 'ar-phone', 'en-phone'];
export const langOf = (v: View): 'ar' | 'en' => (v.startsWith('ar') ? 'ar' : 'en');
export const deviceOf = (v: View): 'desk' | 'phone' => (v.endsWith('desk') ? 'desk' : 'phone');

/**
 * who looks: a staff role of the center (or of a twin), nobody (`public`: the center's site, the results page, a portal
 * family of the feature shots), or `guardian` — a browser of its own for the portal's help steps, which meet the sign-in
 * page and the privacy notice before any portal session exists
 */
export type Role = 'owner' | 'secretary' | 'reception' | 'teacher' | 'kiosk' | 'trial-owner' | 'fawry-owner' | 'basic-owner' | 'public' | 'guardian' | 'learner';
export type Host = 'center' | 'trial' | 'fawry' | 'basic' | 'platform';

export function hostUrl(host: Host): string {
  if (host === 'platform') return PLATFORM_URL;
  if (host === 'trial') return twinUrl(TWINS.trial.slug);
  if (host === 'fawry') return twinUrl(TWINS.fawry.slug);
  if (host === 'basic') return twinUrl(TWINS.basic.slug);
  return CENTER_URL;
}

/** the staff entry of a host: the center has a website, so its app lives under /admin; the twins' at the root */
export const appBase = (host: Host): string => (host === 'center' ? '/admin' : '');

export function login(role: Role, facts: SeedFacts): { host: Host; login: string; password: string } | null {
  switch (role) {
    case 'owner': return { host: 'center', login: facts.users.owner.login, password: STAFF_PASSWORD };
    case 'secretary': return { host: 'center', login: facts.users.secretary.login, password: STAFF_PASSWORD };
    case 'reception': return { host: 'center', login: facts.users.reception.login, password: STAFF_PASSWORD };
    case 'teacher': return { host: 'center', login: facts.users.teacher.login, password: STAFF_PASSWORD };
    case 'kiosk': return { host: 'center', login: facts.users.kiosk.login, password: STAFF_PASSWORD };
    case 'trial-owner': return { host: 'trial', login: TWINS.trial.owner, password: STAFF_PASSWORD };
    case 'fawry-owner': return { host: 'fawry', login: TWINS.fawry.owner, password: STAFF_PASSWORD };
    case 'basic-owner': return { host: 'basic', login: TWINS.basic.owner, password: STAFF_PASSWORD };
    default: return null;
  }
}

/** The scene's instant: the anchor day at SCENE_TIME, Cairo. */
export const sceneInstant = (facts: SeedFacts): Date => new Date(`${facts.anchor}T${SCENE_TIME}:00+03:00`);

export interface Stage {
  ctx: BrowserContext;
  page: Page;
  presenter: Presenter;
  /** console errors and page errors seen since the last capture (reported per shot) */
  errors: string[];
  /** requests in flight (the notifications stream excluded) */
  inflight: Set<unknown>;
  last: { t: number };
}

/** Errors a showcase page may log without being wrong: none, except the browser's own line for an aborted request. */
const IGNORED = [/net::ERR_ABORTED/, /Failed to load resource: net::ERR_FAILED/];

export async function openStage(browser: Browser, info: TestInfo, facts: SeedFacts, role: Role): Promise<Stage> {
  const view = info.project.metadata['view'] as View;
  const lang = langOf(view);
  const use = info.project.use;
  const ctx = await browser.newContext({
    viewport: use.viewport ?? undefined, deviceScaleFactor: use.deviceScaleFactor, isMobile: use.isMobile, hasTouch: use.hasTouch,
    userAgent: use.userAgent, locale: lang === 'ar' ? 'ar-EG' : 'en-US', timezoneId: 'Africa/Cairo', reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const presenter = await present(ctx, facts, lang);
  // the scene's clock, RUNNING (a frozen Date.now would stall every debounce: RxJS reschedules until «now» moves);
  // each shot sets it back to the scene's instant (shots.spec.ts), so the minutes shown stay 10:30
  await ctx.clock.install({ time: sceneInstant(facts) });
  // no printing dialog, ever (the receipt and cards pages print on demand)
  await ctx.addInitScript(() => { window.print = () => undefined; });
  const page = await ctx.newPage();
  const stage: Stage = { ctx, page, presenter, errors: [], inflight: new Set(), last: { t: Date.now() } };
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (!IGNORED.some((re) => re.test(text))) stage.errors.push(`${page.url()}: ${text.slice(0, 300)}`);
  });
  page.on('pageerror', (e) => stage.errors.push(`${page.url()}: ${String(e).slice(0, 300)}`));
  const counted = (url: string) => !/\/api\/notifications\/stream/.test(url);
  page.on('request', (r) => { if (counted(r.url())) { stage.inflight.add(r); stage.last.t = Date.now(); } });
  const done = (r: unknown) => { if (stage.inflight.delete(r)) stage.last.t = Date.now(); };
  page.on('requestfinished', done);
  page.on('requestfailed', done);

  // a learner of «التعلّم» (Phase 10): the view's own student, signed in with the code and PIN the center gave them
  // (the portal's «الدخول بكود الطالب»), then the portal's and the learning's privacy notices accepted on first entry
  if (role === 'learner') {
    const me = facts.learning?.learners[`learn.${view}`];
    if (!me) throw new Error(`no learner for ${view}: seed.json has no learning.learners['learn.${view}']`);
    await signInSlot(CENTER_URL);
    await page.goto(`${CENTER_URL}/portal/login?code=${encodeURIComponent(me.code)}`);
    await page.getByTestId('learn-pin').fill(me.pin);
    await page.getByTestId('learn-code-submit').click();
    const portalNotice = page.getByTestId('portal-notice-accept');
    const learnNotice = page.getByTestId('learn-notice-accept');
    const home = page.getByTestId('learn-courses');
    await portalNotice.or(learnNotice).or(home).first().waitFor({ timeout: 30_000 });
    if (await portalNotice.isVisible()) await portalNotice.click();
    await learnNotice.or(home).first().waitFor({ timeout: 30_000 });
    if (await learnNotice.isVisible()) await learnNotice.click();
    await home.waitFor({ timeout: 30_000 });
    await settle(stage);
    return stage;
  }
  const who = login(role, facts);
  if (who) {
    const base = hostUrl(who.host);
    await signInSlot(base);
    await page.goto(`${base}${appBase(who.host)}/login`);
    await page.getByTestId('login-input').fill(who.login);
    await page.getByTestId('password-input').fill(who.password);
    await page.getByTestId('login-submit').click();
    await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 30_000 });
    await settle(stage);
  }
  return stage;
}

/**
 * Wait until the page is quiet: no request in flight for 500 ms (the notifications stream never ends, so «networkidle»
 * never comes — scripts/dev/screens.mjs), the fonts loaded, two frames painted.
 */
export async function settle(stage: Stage, quietMs = 500, maxMs = 15_000): Promise<void> {
  const end = Date.now() + maxMs;
  while (Date.now() < end && (stage.inflight.size > 0 || Date.now() - stage.last.t < quietMs)) await stage.page.waitForTimeout(100);
  await stage.page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }).catch(() => undefined);
}

export interface Highlight {
  /** a selector (Playwright's: css, text=, testid via [data-testid=…]) of the element to ring */
  target: string;
  /** the step number shown on the ring (none: a ring only) */
  step?: number;
  /** space between the element and the ring, CSS px (default 6) */
  pad?: number;
}

const RING = '#E0182D';

/** Ring each highlighted element in red with its step number (CSSOM only: no style element, any page's CSP holds). */
export async function drawHighlights(page: Page, items: readonly Highlight[], lang: 'ar' | 'en'): Promise<void> {
  for (const h of items) {
    const box = await page.locator(h.target).first().boundingBox();
    if (!box) throw new Error(`highlight target not visible: ${h.target}`);
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    await page.evaluate(({ box, scroll: sc, h, ring, rtl }) => {
      // the reception screen and the kiosk put tui-root in full screen (the top layer): the overlay goes inside it,
      // pinned to the viewport; anywhere else it goes on the page itself
      const host = document.fullscreenElement ?? document.body;
      const fixed = host !== document.body;
      const scroll = fixed ? { x: 0, y: 0 } : sc;
      const pad = h.pad ?? 6;
      const el = document.createElement('div');
      el.setAttribute('data-showcase', 'ring');
      Object.assign(el.style, {
        position: fixed ? 'fixed' : 'absolute', left: `${box.x + scroll.x - pad}px`, top: `${box.y + scroll.y - pad}px`, width: `${box.width + pad * 2}px`,
        height: `${box.height + pad * 2}px`, border: `3px solid ${ring}`, borderRadius: '12px', boxShadow: '0 0 0 4px rgba(224,24,45,.18)',
        pointerEvents: 'none', zIndex: '2147483646', boxSizing: 'border-box',
      });
      host.appendChild(el);
      if (h.step !== undefined) {
        const b = document.createElement('div');
        b.setAttribute('data-showcase', 'step');
        b.textContent = String(h.step);
        const size = 30;
        const x = rtl ? box.x + scroll.x + box.width + pad - size / 2 : box.x + scroll.x - pad - size / 2;
        Object.assign(b.style, {
          position: fixed ? 'fixed' : 'absolute', left: `${x}px`, top: `${box.y + scroll.y - pad - size / 2}px`, width: `${size}px`, height: `${size}px`,
          borderRadius: '50%', background: ring, color: '#fff', font: '700 16px/30px system-ui, sans-serif', textAlign: 'center',
          boxShadow: '0 2px 6px rgba(0,0,0,.25)', pointerEvents: 'none', zIndex: '2147483647', fontVariantNumeric: 'tabular-nums',
        });
        host.appendChild(b);
      }
    }, { box, scroll, h, ring: RING, rtl: lang === 'ar' });
  }
}

export async function clearHighlights(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelectorAll('[data-showcase]').forEach((e) => e.remove())).catch(() => undefined);
}

export type Crop = { kind: 'viewport' } | { kind: 'full' } | { kind: 'selector'; selector: string; pad?: number; maxHeight?: number };

/** Hidden in every capture: the toasts (Taiga's notification alerts) and the tooltips; the caret is hidden too (Playwright's `style`, outside the CSP). */
export const HIDE_ALWAYS = ['tui-notification-alert', 'tui-hint'];

export async function capture(stage: Stage, path: string, o: { crop?: Crop; hide?: readonly string[] }): Promise<void> {
  const { page } = stage;
  // the pointer off the page: no hover state, no tooltip
  await page.mouse.move(0, 0).catch(() => undefined);
  await page.waitForTimeout(150);
  await presentDom(page);
  mkdirSync(dirname(path), { recursive: true });
  const style = `${[...HIDE_ALWAYS, ...(o.hide ?? [])].join(',')} { visibility: hidden !important; }
    *, *::before, *::after { caret-color: transparent !important; }`;
  const crop = o.crop ?? { kind: 'viewport' };
  if (crop.kind === 'selector') {
    const box = await page.locator(crop.selector).first().boundingBox();
    if (!box) throw new Error(`crop target not visible: ${crop.selector}`);
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY, w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
    const pad = crop.pad ?? 16;
    const x = Math.max(0, Math.floor(box.x + scroll.x - pad));
    const y = Math.max(0, Math.floor(box.y + scroll.y - pad));
    const width = Math.min(scroll.w - x, Math.ceil(box.width + pad * 2));
    const height = Math.min(scroll.h - y, Math.ceil(box.height + pad * 2), crop.maxHeight ?? Infinity);
    await page.screenshot({ path, fullPage: true, clip: { x, y, width, height }, animations: 'disabled', caret: 'hide', style, scale: 'device' });
  } else {
    await page.screenshot({ path, fullPage: crop.kind === 'full', animations: 'disabled', caret: 'hide', style, scale: 'device' });
  }
}

export { CENTER };
