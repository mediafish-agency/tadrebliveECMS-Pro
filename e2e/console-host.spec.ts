/**
 * Phase 7 (docs/PHASE7-PLAN.md §A, verification gate 4): the console on its own host at the front door —
 * admin.ecms.localhost (the API's CONSOLE_HOST, e2e/helpers/stack.sh) behind Caddy's platform_console, and the platform
 * host as the marketing host (platform_marketing):
 *  1. the owner signs in on the console's host; the CMS editor's sandboxed preview renders a page; the media library
 *     uploads an image and shows it from the console's own /files/*; the marketing host sees no session call;
 *  2. ecms.localhost/admin/login (and every moved console path) is a 308 to the console that clears the old refresh
 *     cookie — a stale cookie in the browser is gone after following it;
 *  3. every API route that is not the marketing site's (the route inventory: apps/api/test/auth/route-surfaces.snap.txt)
 *     answers Caddy's own 404 on the marketing host — never the API's;
 *  4. /signup: COOP same-origin (a window.open from a marketing page keeps no handle on it), and a whole instant signup
 *     writes no token to Web Storage — no OTP code, signup secret, handoff token or access token in any
 *     localStorage / sessionStorage write, on any origin of the flow;
 *  5. a service worker's registration is refused on the marketing host (Caddy's 403), on the site's pages and the SPA's.
 * Skipped without a console host (E2E_CONSOLE_HOST=off).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { API, MARKETING_API_PATHS, TID, matchesAnyPath, type SignupMode } from '@ecms/shared';
import {
  DOOR, centerAt, consolePath, freshPage, getPlatformSetting, otpCode, ownerApi, setSignupMode, signIn, uniqueMobile, uniqueSlug, type Watch,
} from './helpers/door.js';
import { fillIn } from './helpers/ui.js';
import { png } from './helpers/png.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'Owner-pw-2026';
const watches: Watch[] = [];
const C = { consoleUrl: DOOR.consoleUrl };

test.describe.configure({ mode: 'serial' });
test.skip(!DOOR.consoleHost, 'no console host at the door (E2E_CONSOLE_HOST=off)');

test.afterAll(() => {
  for (const w of watches) {
    expect(w.errors, 'console errors').toEqual([]);
    expect(w.googleOrMeta, 'Google / Meta requests').toEqual([]);
    expect(w.thirdParty, 'third-party requests').toEqual([]);
  }
});

test('the console\'s own host: sign-in, the CMS editor\'s preview, the media library (an upload shown from /files/*)', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await signIn(page, DOOR.consoleUrl, DOOR.ownerEmail, DOOR.ownerPassword);
  expect(new URL(page.url()).host).toBe(new URL(DOOR.consoleOrigin).host);
  await expect(page.getByTestId(TID.admin.dashboard)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(consolePath(C, '/dashboard'));

  // the editor: the page «من نحن» in the sandboxed preview frame (/__preview/<token> on the console's host)
  const owner = await ownerApi();
  const about = (await owner.get<{ id: number; slug: string }[]>(API.platform.cms.pages)).find((p) => p.slug === 'about')!;
  await page.goto(`${DOOR.consoleUrl}/content/pages`);
  await page.getByTestId(TID.cms.pageRow(about.id)).click();
  const frame = page.frameLocator(`[data-testid="${TID.cms.preview}"]`);
  await expect(frame.locator('[data-section-id]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId(TID.cms.preview)).toHaveAttribute('src', /^\/__preview\//);
  await expect(page.getByTestId(TID.cms.preview)).toHaveAttribute('sandbox', /allow-scripts/);

  // the media library: an upload prepared in the browser, stored, listed, its picture served by the console's host
  await page.goto(`${DOOR.consoleUrl}/content/media`);
  const pixels = png(64, 48, (x, y) => [(x * 4) % 256, (y * 5) % 256, 120, 255]);
  const uploaded = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.media && r.request().method() === 'POST');
  await page.getByTestId(TID.cms.mediaUpload).setInputFiles({ name: `p7a-${Date.now()}.png`, mimeType: 'image/png', buffer: pixels });
  // «صورة جديدة»: the alternative text first (required), then «رفع»
  await fillIn(page.getByTestId(`${TID.cms.mediaAlt}-ar`), 'صورة اختبار مضيف لوحة التحكم');
  await page.getByRole('dialog').getByRole('button', { name: /^(رفع|Upload)$/ }).click();
  const res = await uploaded;
  expect(res.status(), await res.text()).toBeLessThan(300);
  const id = ((await res.json()) as { id: number }).id;
  const item = page.getByTestId(TID.cms.mediaItem(id));
  await expect(item).toBeVisible();
  const img = item.locator('img');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  const src = await img.evaluate((el: HTMLImageElement) => el.currentSrc);
  expect(new URL(src).host, 'the picture comes from the console host (or the media CDN)').toBe(new URL(DOOR.consoleOrigin).host);
  expect(new URL(src).pathname).toMatch(/^\/files\/p\//);
  await owner.raw('DELETE', API.platform.cms.mediaItem(id));

  // the console's session never reaches the marketing host: no session call there, its own surface
  const marketing = w.requests.filter((r) => new URL(r.url).host === new URL(DOOR.url).host && new URL(r.url).pathname.startsWith('/api/auth/'));
  expect(marketing).toEqual([]);
  await ctx.close();
});

test('the marketing host: /admin/login and every moved console path are a 308 to the console that clears the old refresh cookie', async ({ browser, request }) => {
  for (const [from, to] of [['/admin/login', '/login'], ['/admin', '/'], ['/admin/m/tenant?x=1', '/m/tenant?x=1'], ['/login', '/login'], ['/m/tenant/5', '/m/tenant/5'],
    ['/settings/me', '/settings/me']] as const) {
    const res = await request.get(`${DOOR.url}${from}`, { maxRedirects: 0 });
    expect(res.status(), from).toBe(308);
    expect(res.headers()['location'], from).toBe(`${DOOR.consoleOrigin}${to}`);
    const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
    expect(cookies, from).toEqual([
      '__Host-ecms_rt=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
      'ecms_rt=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict',
    ]);
  }
  // in a browser: a refresh cookie left on the marketing host (before the move) is gone once the 308 is followed
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await ctx.addCookies([{ name: 'ecms_rt', value: 'stale-session-of-the-old-host', domain: new URL(DOOR.url).hostname, path: '/', httpOnly: true, sameSite: 'Strict' }]);
  expect((await ctx.cookies(DOOR.url)).map((c) => c.name)).toContain('ecms_rt');
  await page.goto(`${DOOR.url}/admin/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  expect(new URL(page.url()).origin).toBe(DOOR.consoleOrigin);
  expect(new URL(page.url()).pathname).toBe('/login');
  expect((await ctx.cookies(DOOR.url)).map((c) => c.name), 'the old refresh cookie').not.toContain('ecms_rt');
  // the console's page carries noindex and COOP
  const login = await request.get(`${DOOR.consoleUrl}/login`);
  expect(login.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(login.headers()['cross-origin-opener-policy']).toBe('same-origin');
  await ctx.close();
});

test('the marketing host: every API route that is not the marketing site\'s is Caddy\'s 404 (the route inventory, route by route)', async ({ request }) => {
  test.setTimeout(3 * 60_000);
  // GENERATED by apps/api/test/auth/route-surfaces.spec.ts: `METHOD path  <tenant> <console> <site> <both>  kind …`
  const snap = readFileSync(resolve(ROOT, 'apps/api/test/auth/route-surfaces.snap.txt'), 'utf8').split('\n').filter((l) => /^[A-Z]+ /.test(l));
  const rows = snap.map((l) => {
    const [method, path, , , site] = l.split(/\s+/);
    return { method: method!, path: path!, site: site === 'site' };
  });
  expect(rows.length).toBeGreaterThan(250);
  let caddy = 0;
  let api = 0;
  for (const r of rows.filter((x) => x.path.startsWith('/api/') && !x.site)) {
    const path = r.path.replace(/:[A-Za-z]+/g, 'x');
    const res = await request.fetch(`${DOOR.url}${path}`, { method: r.method, maxRedirects: 0, failOnStatusCode: false, headers: { 'X-ECMS': '1' } });
    expect(res.status(), `${r.method} ${r.path}`).toBe(404);
    if (matchesAnyPath(MARKETING_API_PATHS, path)) {
      // a center's public route (its receipts, results, logo, inquiries): through the allowlist, the API's own 404
      api++;
      continue;
    }
    expect(await res.text(), `${r.method} ${r.path}: Caddy's empty 404, never the API`).toBe('');
    expect(res.headers()['cache-control'], `${r.method} ${r.path}`).toBe('no-store');
    caddy++;
  }
  console.log(`marketing host: ${caddy} API routes refused by Caddy, ${api} center-only public routes refused by the API`);
  expect(caddy).toBeGreaterThan(200);
  // and the marketing site's own endpoints answer there
  expect((await request.get(`${DOOR.url}${API.boot}`)).status()).toBe(200);
  expect((await request.get(`${DOOR.url}${API.saas.plans}`)).status()).toBe(200);
});

/** Every Web Storage write of a context, with the origin and the store. */
interface StorageWrite { origin: string; store: string; key: string; value: string }

async function auditStorage(page: Page, into: StorageWrite[]): Promise<void> {
  await page.context().exposeBinding('__p7aStorageWrite', (_src, w: StorageWrite) => { into.push(w); });
  await page.context().addInitScript(() => {
    const report = (window as unknown as { __p7aStorageWrite: (w: unknown) => void }).__p7aStorageWrite;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      try { report({ origin: location.origin, store: this === window.localStorage ? 'local' : 'session', key, value: String(value) }); } catch { /* the binding may lag */ }
      return orig.call(this, key, value);
    };
  });
}

test('/signup: COOP same-origin (no window keeps a handle on it); a whole instant signup writes no token to Web Storage', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const owner = await ownerApi();
  const modeBefore = (await getPlatformSetting<{ mode: SignupMode }>(owner, 'signup')).mode;
  try {
    // COOP: from a marketing page (no COOP), window.open('/signup') — the wizard's window has no opener, the page's handle is dead
    {
      const { page, ctx, w } = await freshPage(browser);
      watches.push(w);
      await page.goto(`${DOOR.url}/pricing`);
      await page.evaluate(() => { (window as unknown as { p7a: Window | null }).p7a = window.open('/signup', '_blank'); });
      // COOP moves the wizard into a browsing context group of its own: Chromium swaps the popup's page for a new one
      let popup: Page | undefined;
      await expect.poll(() => (popup = ctx.pages().find((p) => p !== page && p.url().startsWith(`${DOOR.url}/signup`))) !== undefined, {
        message: 'the wizard\'s window',
      }).toBe(true);
      await expect(popup!.locator('ecms-root main').first()).toBeVisible(); // the wizard, whatever the signup mode
      expect(await popup!.evaluate(() => window.opener === null), 'the wizard\'s window.opener').toBe(true);
      await expect.poll(() => page.evaluate(() => (window as unknown as { p7a: Window | null }).p7a?.closed ?? true), { message: 'the opener\'s handle' }).toBe(true);
      const res = await page.request.get(`${DOOR.url}/signup`);
      expect(res.headers()['cross-origin-opener-policy']).toBe('same-origin');
      await ctx.close();
    }

    await setSignupMode(owner, 'instant');
    const phone = uniqueMobile();
    const slug = uniqueSlug('qp');
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    const writes: StorageWrite[] = [];
    await auditStorage(page, writes);
    // what the flow hands around: the signup's id / secrets from its API answers, the handoff URL, access tokens
    const secrets = new Set<string>();
    page.on('response', async (r) => {
      const u = new URL(r.url());
      if (!u.pathname.startsWith('/api/public/signup/') && !u.pathname.startsWith('/api/auth/')) return;
      const body = await r.text().catch(() => '');
      for (const m of body.matchAll(/"(?:id|token|signupToken|accessToken|handoffUrl|refreshToken|secret)":"([^"]{8,})"/g)) secrets.add(m[1]!);
    });
    page.on('framenavigated', (f) => {
      const h = new URL(f.url()).hash;
      if (h.includes('handoff=')) secrets.add(decodeURIComponent(h.split('handoff=')[1]!.split('&')[0]!));
    });

    await page.goto(`${DOOR.url}/signup`);
    await expect(page.getByTestId(TID.signup.ownerName)).toBeVisible();
    const sentAt = Date.now();
    await page.getByTestId(TID.signup.ownerName).fill('عمر نبيل');
    await fillIn(page.getByTestId(TID.signup.phone), phone.local);
    await page.getByTestId(TID.signup.terms).check();
    await page.getByTestId(TID.signup.privacy).check();
    const started = page.waitForResponse((r) => new URL(r.url()).pathname === API.saas.signup.start && r.request().method() === 'POST');
    await page.getByTestId(TID.signup.start).click();
    expect((await started).status()).toBeLessThan(300);
    const startedAt = Date.now();
    const code = await otpCode(phone.e164, sentAt, 'signup');
    secrets.add(code);
    await page.getByTestId(TID.signup.otp).fill(code);
    await expect(page.getByTestId(TID.signup.centerNameAr)).toBeVisible({ timeout: 15_000 });
    await page.getByTestId(TID.signup.centerNameAr).fill('مركز الفجر التعليمي');
    await page.getByTestId(TID.signup.slug).fill(slug);
    await expect(page.getByTestId(TID.signup.slugStatus)).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });
    for (const id of [TID.signup.governorate, TID.signup.studentsRange]) {
      await page.getByTestId(id).click();
      await page.getByRole('option').first().click();
      await expect(page.getByRole('option')).toHaveCount(0);
    }
    await page.getByTestId(TID.signup.password).fill(PASSWORD);
    const wait = startedAt + 3_500 - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    await page.getByTestId(TID.signup.complete).click();
    await expect(page.getByTestId(TID.signup.enter)).toBeVisible({ timeout: 90_000 });
    // the wizard's own document: what its storage holds right before it hands off
    const atWizard = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
    await page.getByTestId(TID.signup.enter).click();
    await page.waitForURL((u) => u.hostname === new URL(centerAt(slug)).hostname, { timeout: 20_000 });
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible({ timeout: 20_000 });

    expect(secrets.size, 'the audit knows what to look for (the OTP code, the signup id, the handoff token)').toBeGreaterThanOrEqual(3);
    const leaks = writes.filter((x) => [...secrets].some((s) => x.key.includes(s) || x.value.includes(s)) || /eyJ[A-Za-z0-9_-]{8,}\./.test(x.value) || /handoff|token|otp/i.test(x.key));
    expect(leaks, 'a token in Web Storage').toEqual([]);
    // the wizard's origin keeps only the app's preferences (language, Taiga's theme) and the landing's campaign keys
    const marketing = writes.filter((x) => x.origin === DOOR.url);
    expect([...new Set(marketing.map((x) => `${x.store}:${x.key}`))].every((k) => /^(local:(ecms\.prefs|tuiDark|ecms_ft)|session:ecms_utm)$/.test(k)), JSON.stringify(marketing)).toBe(true);
    for (const [store, entries] of Object.entries(atWizard)) {
      for (const [key, value] of Object.entries(entries)) {
        expect([...secrets].some((s) => String(value).includes(s)), `${store} ${key}`).toBe(false);
        expect(/^(ecms\.prefs|tuiDark|ecms_utm|ecms_ft)$/.test(key), `${store} ${key} on the wizard's origin`).toBe(true);
      }
    }
    // the wizard never asked for a session on the marketing host (no restore there: surface `site`)
    expect(w.requests.filter((r) => new URL(r.url).host === new URL(DOOR.url).host && new URL(r.url).pathname.startsWith('/api/auth/'))).toEqual([]);
    await ctx.close();
  } finally {
    await setSignupMode(owner, modeBefore);
  }
});

test('the marketing host refuses a service worker\'s script (403), on the site\'s pages and the SPA\'s', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser, {});
  // the refused registration is a console error by design
  w.errors.length = 0;
  for (const path of ['/pricing', '/signup']) {
    await page.goto(`${DOOR.url}${path}`);
    const outcome = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'no service worker API';
      try {
        await navigator.serviceWorker.register('/site.js', { scope: '/' });
        return 'registered';
      } catch (e) {
        return `refused: ${String(e)}`;
      }
    });
    expect(outcome, path).toMatch(/^refused: .*\b403\b/);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), path).toBe(0);
  }
  // the same script as a plain asset still loads (only a worker's fetch is refused)
  expect((await page.request.get(`${DOOR.url}/site.js`)).status()).toBe(200);
  await ctx.close();
});
