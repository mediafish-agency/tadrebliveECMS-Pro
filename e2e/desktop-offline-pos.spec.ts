/**
 * Step O0 of docs/DESKTOP-OFFLINE-PLAN.md: the real reception screen (features/pos) as a page bundled in the desktop app, on a canned
 * local API, under the shell's CSP and frozen prototype, with nothing reachable but its own files. It needs no stack, only the build:
 *   npm run build:offline -w @ecms/web
 *   npx playwright test --project=chromium e2e/desktop-offline-pos.spec.ts
 * It runs on Edge, the engine of WebView2 (E2E_OFFLINE_CHANNEL changes that). What it can't see is the shell itself: Rust, IPC, WebView2.
 */
import { readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { TID } from '../packages/shared/src/testids.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'apps/web/dist/offline');
/** the page sits in a folder, as it will under apps/desktop/ui: every path of the bundle must be relative */
const MOUNT = '/reception/';
/** the same page with the driver of the shell's self-test (npm run build:offline:selftest -w @ecms/web) */
const DRIVER_DIST = join(ROOT, 'apps/web/dist/offline-selftest');
const DRIVER_MOUNT = '/driver/';
const SHELL_CSP = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).app.security.csp as Record<string, string>;
const csp = (over: Record<string, string> = {}) => Object.entries({ ...SHELL_CSP, ...over }).map(([k, v]) => `${k} ${v}`).join('; ');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json',
};

test.use({ channel: process.env['E2E_OFFLINE_CHANNEL'] ?? 'msedge' });

let server: Server;
let origin = '';
let policy = csp();
const served: string[] = [];
const missing: string[] = [];

test.beforeAll(async () => {
  test.skip(!statSync(join(DIST, 'index.html'), { throwIfNoEntry: false }), 'no offline build: npm run build:offline -w @ecms/web');
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    served.push(path);
    const [mount, dist] = path.startsWith(DRIVER_MOUNT) ? [DRIVER_MOUNT, DRIVER_DIST] : [MOUNT, DIST];
    const rel = path === mount ? 'index.html' : path.startsWith(mount) ? path.slice(mount.length) : null;
    const file = rel === null ? null : normalize(join(dist, decodeURIComponent(rel)));
    if (!file || !file.startsWith(dist) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      missing.push(path);
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': policy });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => server?.close());

/** The shell's conditions, in its order: the frozen prototype first; only then the counters. Nothing but the page's own origin answers. */
async function asTheShell(page: Page): Promise<{ errors: string[]; external: string[]; violations: string[] }> {
  const errors: string[] = [];
  const external: string[] = [];
  const violations: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Content Security Policy/i.test(text)) violations.push(text);
    errors.push(`console: ${text}`);
  });
  await page.context().route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    external.push(url);
    return route.abort();
  });
  await page.addInitScript('Object.freeze(Object.prototype);');
  await page.addInitScript(() => {
    const w = window as unknown as { __prints: number; __fetches: string[] };
    w.__prints = 0;
    w.__fetches = [];
    window.print = () => { w.__prints++; };
    const f = window.fetch;
    window.fetch = (input, init) => {
      w.__fetches.push(String(input instanceof Request ? input.url : input));
      return f.call(window, input, init);
    };
  });
  return { errors, external, violations };
}

const prints = (page: Page) => page.evaluate(() => (window as unknown as { __prints: number }).__prints);

/** A scanner: fast keys, then Enter, with nothing focused (the page's ScanRouter catches it). */
async function scan(page: Page, code: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
}

/**
 * Why the shell's style-src has `'unsafe-inline'`: under `'self'` alone Angular's and Taiga's run-time styles are refused, and nothing else
 * is. No fetch, script, font, image or <base> is refused. A CSP_NONCE was tried instead and is not enough: Taiga's inline styles carry no nonce.
 */
test('the driver of the shell self-test walks the screen, asks to print once and says ok', async ({ browser }) => {
  test.skip(!statSync(join(DRIVER_DIST, 'index.html'), { throwIfNoEntry: false }), 'no driver build: npm run build:offline:selftest -w @ecms/web');
  test.setTimeout(120_000);
  policy = csp();
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 ECMS-Pro-Desktop/0.2.0 np/1' });
  await context.addInitScript('Object.freeze(Object.prototype);');
  // the page's own calls: an aborted popup's request can be seen more than once, so requests would not count a job
  await context.addInitScript(() => {
    const w = window as unknown as { __asks: string[] };
    w.__asks = [];
    const open = window.open.bind(window);
    window.open = (url, ...rest) => {
      if (String(url).includes('/__ecms_desktop/print')) w.__asks.push(String(url));
      return open(url, ...rest);
    };
  });
  const reports: URL[] = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('http://selftest.invalid/')) reports.push(new URL(url));
    else if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(`${origin}${DRIVER_MOUNT}`);
  const isFinal = (r: URL) => r.searchParams.get('k') === 'final';
  await expect.poll(() => reports.some(isFinal), { timeout: 100_000 }).toBe(true);
  const final = JSON.parse(reports.find(isFinal)!.searchParams.get('d')!) as { ok: boolean };
  expect(final).toMatchObject({ ok: true });
  expect(await page.evaluate(() => (window as unknown as { __asks: string[] }).__asks)).toEqual(['/__ecms_desktop/print']);
  await context.close();
});

test('under style-src \'self\' alone, only style-src refuses anything', async ({ page }) => {
  policy = csp({ 'style-src': "'self'" });
  const seen = await asTheShell(page);
  await page.goto(`${origin}${MOUNT}`);
  await expect(page.getByTestId(TID.pos.page)).toBeAttached({ timeout: 20_000 });
  await expect.poll(() => seen.violations.length).toBeGreaterThan(0);
  const directives = new Set(seen.violations.map((v) => /directive '([a-z-]+)/.exec(v)?.[1] ?? v));
  expect([...directives]).toEqual(['style-src']);
  expect(seen.external).toEqual([]);
});

test('the reception screen: load, scan, shift, collect and print once, check-in, with no network', async ({ page }) => {
  policy = csp();
  const seen = await asTheShell(page);
  missing.length = 0;

  await test.step('it opens, in Arabic and right to left, with the real texts', async () => {
    await page.goto(`${origin}${MOUNT}`);
    await expect(page.getByTestId(TID.pos.page)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar-EG');
    await expect(page.getByTestId(TID.pos.page)).toContainText('امسح');
    // Rubik came from the bundle, and an icon's mask from its assets
    await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Rubik Variable"'))).toBe(true);
    await expect.poll(() => served.some((p) => p.includes('/assets/taiga-ui/icons/'))).toBe(true);
    // the component's own styles took effect: Taiga's button is laid out, the page is not raw HTML
    const display = await page.getByTestId(TID.pos.scanSubmit).evaluate((el) => getComputedStyle(el).display);
    expect(display).not.toBe('inline');
    await page.screenshot({ path: test.info().outputPath('reception-start.png') });
  });

  await test.step('the shift: the banner, then opening one through its dialog', async () => {
    await expect(page.getByTestId(TID.pos.shift.banner)).toBeVisible();
    await page.getByTestId(TID.pos.shift.bannerOpen).click();
    await expect(page.getByTestId(TID.pos.shift.openDialog)).toBeVisible();
    await page.getByTestId(TID.pos.shift.openConfirm).click();
    await expect(page.getByTestId(TID.pos.shift.openDialog)).toBeHidden();
    await expect(page.getByTestId(TID.pos.shift.banner)).toBeHidden();
    await expect(page.getByTestId(TID.pos.shift.chip)).toHaveAttribute('data-shift', 'open');
  });

  await test.step('a keyboard burst through ScanRouter finds the student', async () => {
    await scan(page, 'N00016');
    await expect(page.getByTestId(TID.pos.card)).toBeVisible();
    await expect(page.getByTestId(TID.pos.cardName)).toHaveText('رنا أيمن المصري');
    await expect(page.getByTestId(TID.pos.amount)).toContainText('1800');
    await page.screenshot({ path: test.info().outputPath('reception-card.png') });
  });

  await test.step('«تحصيل وطباعة»: one payment, one print, the receipt in the print slot', async () => {
    expect(await prints(page)).toBe(0);
    await page.getByTestId(TID.pos.collect).click();
    await expect(page.getByTestId(TID.pos.collected)).toContainText('OFF-3-000045');
    await expect.poll(() => prints(page)).toBe(1);
    const slot = page.getByTestId(TID.pos.printSlot);
    await page.emulateMedia({ media: 'print' });
    await expect(slot).toContainText('OFF-3-000045');
    await expect(slot).toContainText('رنا أيمن المصري');
    await expect(slot).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('reception-receipt.png'), fullPage: true });
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(slot).toBeEmpty({ timeout: 15_000 });
    expect(await prints(page)).toBe(1);
  });

  await test.step('a check-in, on the card scanned again', async () => {
    if (!(await page.getByTestId(TID.pos.card).isVisible())) await scan(page, 'N00016');
    await page.getByTestId(TID.pos.tab('attendance')).click();
    await page.getByTestId(TID.pos.checkIn(501)).click();
    await expect(page.getByTestId(TID.pos.status(501))).toBeVisible();
  });

  await test.step('nothing left the page, and nothing complained', async () => {
    expect(seen.external).toEqual([]);
    expect(missing).toEqual([]);
    expect(served.filter((p) => p.includes('/api/') || p.includes('/i18n/'))).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __fetches: string[] }).__fetches)).toEqual([]);
    expect(seen.violations).toEqual([]);
    expect(seen.errors).toEqual([]);
  });
});
