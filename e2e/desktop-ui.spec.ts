/**
 * The desktop app's own pages (apps/desktop/ui) in a plain browser with the shell's IPC mocked: the same files, served as they are,
 * under the same CSP the shell gives them. No stack needed:  npx playwright test --project=chromium e2e/desktop-ui.spec.ts
 * What it can't see is the shell itself (Rust, WebView2, NSIS): see apps/desktop/README.md «Windows spike».
 */
import { readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/desktop');
const UI = join(ROOT, 'ui');
const CSP = Object.entries(JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')).app.security.csp as Record<string, string>).map(([k, v]) => `${k} ${v}`).join('; ');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const CENTER = { host: 'demo.ecms.tadreb.live', kind: 'tenant', slug: 'demo', nameAr: 'مركز النور', nameEn: 'Al Nour Center', students: false, logo: LOGO };
const START = { version: '0.3.0', osArabic: true, baseDomain: 'ecms.tadreb.live', consoleHost: 'admin.ecms.tadreb.live', autoOpen: null, recent: [], tag: null, pcs: [], skipped: [] };
const STATION = {
  version: '0.3.0', osArabic: true, canPrint: true, canAutostart: true, printers: ['XP-80', 'HP LaserJet'], defaultPrinter: 'HP LaserJet', printer: null, silentPrint: false, autostart: false,
  center: { ...CENTER, kind: 'tenant' }, pc: null,
};

let server: Server;
let origin = '';

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    const file = join(UI, path === '/' ? 'index.html' : path);
    if (!file.startsWith(UI) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => server.close());

/** The shell's commands as a table of answers; `{ reject: x }` rejects. Each call is logged on window.__calls. */
async function mockShell(page: Page, answers: Record<string, unknown>): Promise<void> {
  await page.addInitScript((a) => {
    const w = window as unknown as { __calls: [string, unknown][]; __TAURI_INTERNALS__: unknown; __answers: Record<string, unknown> };
    w.__calls = [];
    w.__answers = a;
    w.__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: unknown) => {
        w.__calls.push([cmd, args]);
        const r = w.__answers[cmd] as { reject?: unknown } | undefined;
        return r && typeof r === 'object' && 'reject' in r ? Promise.reject(r.reject) : Promise.resolve(r ?? null);
      },
    };
  }, answers);
}
const calls = (page: Page, cmd: string) => page.evaluate((c) => (window as unknown as { __calls: [string, unknown][] }).__calls.filter(([n]) => n === c).map(([, a]) => a), cmd);
const collect = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
};
const noSideScroll = async (page: Page) => {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw).toBeLessThanOrEqual(iw);
};

test.describe('the center tie: an installer named for a center', () => {
  test('verified: the first-run page with the center\'s name and logo; the code; the reception screen', async ({ page }) => {
    const errors = collect(page);
    await mockShell(page, {
      startup: { ...START, tag: 'demo' },
      check_tag: CENTER,
      approve_pc: { reject: { code: 'code_invalid', host: CENTER.host } },
    });
    await page.goto(`${origin}/index.html`);
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'approve');
    await expect(page.locator('#approve-name')).toHaveText('مركز النور');
    await expect(page.locator('#approve-host')).toHaveText(CENTER.host);
    await expect(page.locator('#approve-avatar img')).toHaveAttribute('src', LOGO);
    await expect(page.locator('#approve')).toContainText('لا تمنع الموافقة أحدًا من العمل');
    // no picker in sight
    await expect(page.locator('#picker')).toBeHidden();
    if (process.env['DESKTOP_UI_SHOTS']) await page.screenshot({ path: `${process.env['DESKTOP_UI_SHOTS']}/approve.png` });
    expect(await calls(page, 'check_tag')).toEqual([{ slug: 'demo' }]);

    // a refused code says so and stays
    await page.locator('#approve-code').fill('ABCD-1234');
    await page.locator('#approve-submit').click();
    await expect(page.locator('#approve-error-text')).toContainText('كود الموافقة غير صحيح');
    expect(await calls(page, 'open_center')).toEqual([]);

    // the right one: approved as reception, the tag dealt with, the reception screen opens
    await page.evaluate(() => { (window as unknown as { __answers: Record<string, unknown> }).__answers['approve_pc'] = { host: 'demo.ecms.tadreb.live', deviceNo: 3, name: 'Reception', profile: 'reception', lastContact: 1 }; });
    await page.locator('#approve-submit').click();
    await expect.poll(() => calls(page, 'open_center')).toEqual([{ host: CENTER.host, entry: 'reception' }]);
    expect(await calls(page, 'approve_pc')).toEqual([{ host: CENTER.host, code: 'ABCD-1234' }, { host: CENTER.host, code: 'ABCD-1234' }]);
    expect(await calls(page, 'tag_done')).toEqual([{ slug: 'demo' }]);
    expect(errors).toEqual([]);
  });

  test('«المتابعة دون موافقة» opens the staff app, and the page is not offered again', async ({ page }) => {
    await mockShell(page, { startup: { ...START, tag: 'demo' }, check_tag: CENTER });
    await page.goto(`${origin}/index.html`);
    await page.locator('#approve-skip').click();
    await expect.poll(() => calls(page, 'open_center')).toEqual([{ host: CENTER.host, entry: 'staff' }]);
    expect(await calls(page, 'skip_approval')).toEqual([{ host: CENTER.host }]);
    expect(await calls(page, 'tag_done')).toEqual([{ slug: 'demo' }]);
  });

  test('a name the server denies: the address form, and the name is not tried again', async ({ page }) => {
    await mockShell(page, { startup: { ...START, tag: 'ghost' }, check_tag: { reject: { code: 'not_found', host: 'ghost.ecms.tadreb.live' } } });
    await page.goto(`${origin}/index.html`);
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'picker');
    await expect(page.locator('#error-text')).toContainText('لا يوجد مركز');
    await expect(page.locator('#address')).toHaveValue('');
    expect(await calls(page, 'tag_done')).toEqual([{ slug: 'ghost' }]);
  });

  test('no internet proves nothing: the address form with the host filled, and the name is tried next time', async ({ page }) => {
    await mockShell(page, { startup: { ...START, tag: 'demo' }, check_tag: { reject: { code: 'offline', host: CENTER.host } } });
    await page.goto(`${origin}/index.html`);
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'picker');
    await expect(page.locator('#error-text')).toContainText('لا يوجد اتصال');
    await expect(page.locator('#address')).toHaveValue(CENTER.host);
    expect(await calls(page, 'tag_done')).toEqual([]);
  });

  test('an approved PC goes straight in; no tag: the picker, then the same first-run page', async ({ page }) => {
    await mockShell(page, { startup: START, check_center: CENTER });
    await page.goto(`${origin}/index.html`);
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'picker');
    await page.locator('#address').fill('demo');
    await page.locator('#submit').click();
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'approve');
    await expect(page.locator('#approve-name')).toHaveText('مركز النور');

    const again = await page.context().newPage();
    await mockShell(again, { startup: { ...START, tag: 'demo', pcs: [{ host: CENTER.host, deviceNo: 1, name: 'x', profile: 'attendance', lastContact: 1 }] }, check_tag: CENTER });
    await again.goto(`${origin}/index.html`);
    await expect.poll(() => calls(again, 'open_center')).toEqual([{ host: CENTER.host, entry: 'staff' }]);
  });
});

test.describe('a center page that failed to load', () => {
  const failed = (u: string) => `${origin}/index.html?view=failed&u=${encodeURIComponent(u)}`;

  test('the app\'s own screen with the center\'s name and logo, in both languages', async ({ page }) => {
    const errors = collect(page);
    await mockShell(page, { startup: { ...START, recent: [{ ...CENTER, entry: 'staff' }] } });
    await page.goto(failed('https://demo.ecms.tadreb.live/pos'));
    await expect(page.locator('#shell')).toHaveAttribute('data-view', 'failed');
    await expect(page.locator('#failed')).toContainText('تعذّر فتح المركز');
    await expect(page.locator('#failed-name')).toHaveText('مركز النور');
    await expect(page.locator('#failed-avatar img')).toHaveAttribute('src', LOGO);
    await expect(page.locator('#failed-host')).toHaveText(CENTER.host);
    if (process.env['DESKTOP_UI_SHOTS']) await page.screenshot({ path: `${process.env['DESKTOP_UI_SHOTS']}/failed.png` });
    await page.locator('#lang').click();
    await expect(page.locator('#failed')).toContainText("Couldn't open the center");
    await expect(page.locator('#failed-name')).toBeVisible();
    await noSideScroll(page);
    expect(errors).toEqual([]);
  });

  test('«حاول مرة أخرى» goes back to the page that failed; with no IPC (a pop-up) it still works', async ({ page }) => {
    const tried: string[] = [];
    await page.route('https://demo.ecms.tadreb.live/**', (r) => { tried.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }); });
    await page.goto(failed('https://demo.ecms.tadreb.live/print/receipt/9'));
    await expect(page.locator('#failed')).toBeVisible();
    // no shell at all: no name to show, and no picker to go to
    await expect(page.locator('#failed-center')).toBeHidden();
    await expect(page.locator('#failed-picker')).toBeHidden();
    await page.locator('#failed-retry').click();
    await expect.poll(() => tried).toEqual(['https://demo.ecms.tadreb.live/print/receipt/9']);
  });

  test('an address that is not https never becomes a navigation', async ({ page }) => {
    await page.goto(failed('javascript:alert(1)'));
    await page.locator('#failed-retry').click();
    await expect(page).toHaveURL(/index\.html$/);
  });
});

test('the server\'s minimum version: the page says so, and its button asks for the update', async ({ page }) => {
  await mockShell(page, { startup: START });
  await page.goto(`${origin}/index.html?view=must-update`);
  await expect(page.locator('#must-update')).toContainText('يجب تحديث البرنامج');
  await page.locator('#must-update-now').click();
  await expect.poll(async () => (await calls(page, 'update_now')).length).toBe(1);
});

test.describe('this PC\'s settings', () => {
  test('the printer first, then silent printing; the test page; autostart; both languages', async ({ page }) => {
    const errors = collect(page);
    await mockShell(page, { station_info: STATION });
    await page.goto(`${origin}/index.html?view=station`);
    await expect(page.locator('#station')).toBeVisible();
    await expect(page.locator('#station-printer option')).toHaveText(['لم تُختر طابعة', 'XP-80', 'HP LaserJet (الافتراضية)']);
    await expect(page.locator('#station-silent')).toBeDisabled();
    await expect(page.locator('#station-test')).toBeDisabled();
    await expect(page.locator('#station')).toContainText('بطاقات الطلاب والملصقات');

    await page.evaluate((s) => { (window as unknown as { __answers: Record<string, unknown> }).__answers['station_info'] = s; }, { ...STATION, printer: 'XP-80' });
    await page.locator('#station-printer').selectOption('XP-80');
    await expect.poll(() => calls(page, 'set_printer')).toEqual([{ printer: 'XP-80', silent: false }]);
    await expect(page.locator('#station-silent')).toBeEnabled();

    await page.evaluate((s) => { (window as unknown as { __answers: Record<string, unknown> }).__answers['station_info'] = s; }, { ...STATION, printer: 'XP-80', silentPrint: true });
    await page.locator('#station-silent').check();
    await expect(page.locator('#station-test')).toBeEnabled();
    await page.locator('#station-test').click();
    await expect.poll(async () => (await calls(page, 'test_print')).length).toBe(1);

    await page.evaluate((st) => { (window as unknown as { __answers: Record<string, unknown> }).__answers['station_info'] = st; }, { ...STATION, printer: 'XP-80', silentPrint: true, autostart: true });
    await page.locator('#station-autostart').check();
    await expect.poll(() => calls(page, 'set_autostart')).toEqual([{ on: true }]);
    if (process.env['DESKTOP_UI_SHOTS']) await page.screenshot({ path: `${process.env['DESKTOP_UI_SHOTS']}/station.png`, fullPage: true });

    await page.locator('#lang').click();
    await expect(page.locator('#station')).toContainText('Silent printing');
    await noSideScroll(page);
    expect(errors).toEqual([]);
  });

  test('a printer that is gone stays visible; not Windows: no printing; a package: no autostart', async ({ page }) => {
    await mockShell(page, { station_info: { ...STATION, printer: 'Old printer', silentPrint: true, canPrint: false, canAutostart: false } });
    await page.goto(`${origin}/index.html?view=station`);
    await expect(page.locator('#station-print')).toBeHidden();
    await expect(page.locator('#station-print-off')).toBeVisible();
    await expect(page.locator('#station-autostart-block')).toBeHidden();
    await expect(page.locator('#station-printer option', { hasText: 'Old printer' })).toHaveCount(1);
  });

  test('the approval: the form until approved, then the number and last contact', async ({ page }) => {
    await mockShell(page, { station_info: STATION, approve_pc: { host: CENTER.host, deviceNo: 4, name: 'الاستقبال', profile: 'reception', lastContact: 1_700_000_000 } });
    await page.goto(`${origin}/index.html?view=station`);
    await expect(page.locator('#station-pc-form')).toBeVisible();
    await expect(page.locator('#station-pc-yes')).toBeHidden();
    await page.evaluate((s) => { (window as unknown as { __answers: Record<string, unknown> }).__answers['station_info'] = s; }, { ...STATION, pc: { host: CENTER.host, deviceNo: 4, name: 'الاستقبال', profile: 'reception', lastContact: 1_700_000_000 } });
    await page.locator('#station-code').fill('abcd-1234');
    await page.locator('#station-approve').click();
    await expect(page.locator('#station-pc-name')).toContainText('جهاز رقم 4');
    await expect(page.locator('#station-pc-form')).toBeHidden();
    await expect(page.locator('#station-pc-contact')).toContainText('آخر اتصال');
  });

  test('on paper only the test page prints', async ({ page }) => {
    await mockShell(page, { station_info: { ...STATION, printer: 'XP-80', silentPrint: true } });
    await page.goto(`${origin}/index.html?view=station`);
    await expect(page.locator('.test-paper')).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.test-paper')).toBeVisible();
    await expect(page.locator('.test-paper')).toContainText('صفحة تجريبية');
    await expect(page.locator('#station')).toBeHidden();
    await expect(page.locator('.brand')).toBeHidden();
  });
});
