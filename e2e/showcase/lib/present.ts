/**
 * Presentation of a showcase page (docs/SHOWCASE.md «present»): what the browser SHOWS is made production-like and
 * stable, never what the server stores.
 *
 *  - Hosts: the door's `http://alnour.ecms.localhost:4490` (and the twins' hosts) read `https://alnour.ecms.tadreb.live`,
 *    the platform's `https://ecms.tadreb.live` — in the API's JSON answers (the links it builds) and, just before a
 *    capture, in the page's text and attributes (what the SPA derives from `location`).
 *  - One-time tokens in links (`/r/<token>` receipts, `/s/<token>` results, `/portal/login#t=<token>`) become fixed
 *    look-alike tokens, numbered by first appearance: the receipt QR and the link texts render the same on every run.
 *  - The seed's clock: everything the seed did «today» happened during its run (a minute or two of real time, any hour).
 *    Those instants are laid out over the anchor day's morning by the seed's STEP (step i from 08:40 + 6 i minutes:
 *    the attendance ~09:22, the payments ~09:28, WhatsApp ~09:40 …), anything newer (made during the capture) reads as
 *    the scene's time (10:30). Timestamps outside the run (dates, period ends, expiries) are kept.
 *  - The staff user's saved language is the view's (the auth answers are rewritten; nothing is saved: PATCH
 *    /api/settings/me is answered locally), as scripts/dev/screens.mjs does.
 */
import { createHash } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { PORTS, PUBLIC_CENTER_HOST, PUBLIC_PLATFORM_HOST, SCENE_TIME, SLUG, TWINS, type SeedFacts } from './world.js';

const DOOR = `ecms.localhost:${PORTS.door}`;
const CENTER_SLUGS = [SLUG, ...Object.values(TWINS).map((t) => t.slug)];

/** door host → production host, with the scheme (longest first: a center host before the platform's) */
const esc = (x: string) => x.replace(/\./g, '\\.');
const BASE = 'ecms.localhost';
const HOSTS: [RegExp, string][] = [
  ...CENTER_SLUGS.map((s): [RegExp, string] => [new RegExp(`https?://${s}\\.${esc(DOOR)}`, 'g'), `https://${PUBLIC_CENTER_HOST}`]),
  ...CENTER_SLUGS.map((s): [RegExp, string] => [new RegExp(`${s}\\.${esc(DOOR)}`, 'g'), PUBLIC_CENTER_HOST]),
  // the center's own host as the API names it (a domain: no port)
  ...CENTER_SLUGS.map((s): [RegExp, string] => [new RegExp(`${s}\\.${esc(BASE)}`, 'g'), PUBLIC_CENTER_HOST]),
  [new RegExp(`https?://${esc(DOOR)}`, 'g'), `https://${PUBLIC_PLATFORM_HOST}`],
  [new RegExp(esc(DOOR), 'g'), PUBLIC_PLATFORM_HOST],
  [new RegExp(`(?<![a-z0-9-])${esc(BASE)}`, 'g'), PUBLIC_PLATFORM_HOST],
];

export function presentHosts(s: string): string {
  let out = s;
  for (const [re, to] of HOSTS) out = out.replace(re, to);
  return out;
}

/** A fixed look-alike of a one-time token (the same length, base64url). */
function lookAlike(kind: string, n: number, length: number): string {
  return createHash('sha256').update(`showcase-${kind}-${n}`).digest('base64url').slice(0, length);
}

const DAY = 86_400_000;
const ISO_TS = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)$/;
const TOKEN_LINK = /(\/(?:r|s)\/|\/portal\/login#t=|\/api\/public\/wa\/hook\/)([A-Za-z0-9_-]{16,64})/g;
/** secrets the settings pages show (WhatsApp's webhook verify token): fixed look-alikes too */
const SECRET_KEYS = new Set(['verifyToken']);
/**
 * Phase 10: instants a page computes with, never shown as they are — a quiz attempt's `serverNow` (its countdown is the
 * deadline minus the server's now): moved to the scene's 10:30, the countdown would read twelve hours
 */
const CLOCK_KEYS = new Set(['serverNow']);

export interface Presenter {
  /** rewrite a JSON value (hosts, tokens, the seed's clock) */
  value(v: unknown, opts?: { times?: boolean }): unknown;
}

export function presenter(facts: SeedFacts, lang: 'ar' | 'en'): Presenter {
  const tokens = new Map<string, string>();
  const start = Date.parse(facts.clock.start) - 60_000;
  const end = Date.parse(facts.clock.end) + 1_000;
  const steps = (facts.clock.steps ?? []).map((x) => Date.parse(x));
  const morning = Date.parse(`${facts.anchor}T08:40:00+03:00`);
  const STEP_MIN = 6;
  const scene = Date.parse(`${facts.anchor}T${SCENE_TIME}:00+03:00`);
  void lang;
  /**
   * An instant of the seed's run → the anchor's morning: step i owns the minutes from 08:40 + 6 i on; inside a step the
   * whole minutes since the step began are added (at most 5), so a rerun shows the same times unless a step's length
   * crosses a minute.
   */
  const at = (t: number): number => {
    let i = 0;
    while (i + 1 < steps.length && steps[i + 1]! <= t) i++;
    const from = steps[i] ?? start;
    const within = Math.min(STEP_MIN - 1, Math.max(0, Math.floor((t - from) / 60_000)));
    return morning + (i * STEP_MIN + within) * 60_000;
  };
  const time = (s: string): string => {
    const m = ISO_TS.exec(s);
    if (!m) return s;
    const t = Date.parse(s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
    if (!Number.isFinite(t) || t < start) return s;
    // a day after an instant of the run (the WhatsApp reply window): a day after its morning time
    if (t >= start + DAY && t <= end + DAY) return new Date(at(t - DAY) + DAY).toISOString();
    const now = Date.now();
    if (t > now + 60_000) return s; // a real future instant (a period end, an expiry): kept
    return new Date(t <= end ? at(t) : scene).toISOString();
  };
  const str = (s: string, times: boolean): string => {
    let out = presentHosts(s).replace(TOKEN_LINK, (_, path: string, tok: string) => {
      let fake = tokens.get(tok);
      if (!fake) tokens.set(tok, (fake = lookAlike(path.includes('portal') ? 'p' : path.includes('hook') ? 'h' : path[1]!, tokens.size + 1, tok.length)));
      return `${path}${fake}`;
    });
    if (times) out = time(out);
    return out;
  };
  const walk = (v: unknown, times: boolean): unknown => {
    if (typeof v === 'string') return str(v, times);
    if (Array.isArray(v)) return v.map((x) => walk(x, times));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEYS.has(k) && typeof x === 'string' && x.length >= 16 ? lookAlike(k, 1, x.length) : walk(x, times && !CLOCK_KEYS.has(k))]));
    }
    return v;
  };
  return { value: (v, opts) => walk(v, opts?.times ?? true) };
}

/**
 * Route every API answer of the context through the presenter (JSON only; the notifications stream and the files
 * pass untouched), the user's settings set to the view's language and theme, and their saving answered locally.
 */
export async function present(ctx: BrowserContext, facts: SeedFacts, lang: 'ar' | 'en'): Promise<Presenter> {
  const p = presenter(facts, lang);
  // the protected player's session (its playlists, keys and beats; the staff preview's too) passes untouched: its URLs are
  // the API's own and its watermark is the session's
  const PLAY = /^\/api\/((portal\/learn|learning)\/play\/|portal\/student\/\d+\/learn\/lessons\/\d+\/play$|learning\/media\/\d+\/play$)/;
  await ctx.route((url) => url.pathname.startsWith('/api/') && !url.pathname.endsWith('/notifications/stream') && !PLAY.test(url.pathname), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    // an upload passes as it is (its multipart body is the browser's own): only JSON answers are presented
    if (/multipart\/form-data/i.test(req.headers()['content-type'] ?? '')) {
      await route.continue();
      return;
    }
    if (path === '/api/settings/me' && req.method() === 'PATCH') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    let res;
    try {
      res = await route.fetch();
    } catch {
      await route.abort().catch(() => undefined);
      return;
    }
    const type = res.headers()['content-type'] ?? '';
    if (!type.includes('application/json')) {
      await route.fulfill({ response: res });
      return;
    }
    let body = await res.text();
    try {
      let json = JSON.parse(body) as unknown;
      if (/^\/api\/auth\/(login|refresh|me)$/.test(path)) {
        const j = json as { user?: { settings?: Record<string, unknown> }; settings?: Record<string, unknown> };
        const settings = j.user?.settings ?? j.settings;
        if (settings) Object.assign(settings, { lang, theme: 'light', numerals: 'latn', density: 'comfortable', sidebarCollapsed: false });
        json = p.value(json, { times: false });
      } else {
        json = p.value(json);
      }
      body = JSON.stringify(json);
    } catch { /* not JSON after all: as it came */ }
    await route.fulfill({ response: res, body });
  });
  await ctx.addInitScript(([l]) => {
    try { localStorage.setItem('ecms.prefs', JSON.stringify({ lang: l, theme: 'light' })); } catch { /* storage off */ }
  }, [lang]);
  return p;
}

/** Just before a capture: the door's hosts in the page's text and attributes read as production's. */
export async function presentDom(page: Page): Promise<void> {
  const pairs = HOSTS.map(([re, to]) => [re.source, to] as const);
  await page.evaluate((list) => {
    const res = list.map(([src, to]) => [new RegExp(src, 'g'), to] as const);
    const fix = (s: string) => res.reduce((acc, [re, to]) => acc.replace(re, to), s);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.nodeValue ?? '';
      if (t.includes('ecms.localhost')) n.nodeValue = fix(t);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[href*="ecms.localhost"],[title*="ecms.localhost"],[value*="ecms.localhost"],[placeholder*="ecms.localhost"]'))) {
      for (const a of ['href', 'title', 'value', 'placeholder']) {
        const v = el.getAttribute(a);
        if (v?.includes('ecms.localhost')) el.setAttribute(a, fix(v));
      }
      if (el instanceof HTMLInputElement && el.value.includes('ecms.localhost')) el.value = fix(el.value);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLInputElement>('input,textarea'))) {
      if (el.value.includes('ecms.localhost')) el.value = fix(el.value);
    }
  }, pairs);
}
