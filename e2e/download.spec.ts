/**
 * The public «تطبيق الكمبيوتر» page (/download) and the links to it. The manifest is stubbed with page.route, so the
 * suite runs against any web server (published installers or not); nothing is created or changed.
 *   E2E_BASE_URL=http://uidemo.ecms.localhost:4300 npx playwright test e2e/download.spec.ts
 * The platform-console checks also need E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD.
 */
import { expect, test, type Page } from '@playwright/test';
import { TID } from '@ecms/shared';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';

const SHA = (c: string): string => c.repeat(64);
const file = (os: string, kind: string, name: string, bytes: number, sha: string) => ({
  os, kind, arch: name.split('-')[3]?.split('.')[0], name, url: `/downloads/${name}`, bytes, sha256: SHA(sha),
});
const MANIFEST = {
  version: '0.1.0',
  publishedAt: '2026-10-04T16:12:00.000Z',
  files: [
    file('windows', 'exe', 'ecms-pro-0.1.0-x64-setup.exe', 2_563_446, 'a'),
    file('windows', 'msi', 'ecms-pro-0.1.0-x64.msi', 3_551_232, 'b'),
    file('macos', 'dmg', 'ecms-pro-0.1.0-universal.dmg', 6_025_253, 'c'),
    file('linux', 'deb', 'ecms-pro-0.1.0-amd64.deb', 3_603_592, 'd'),
    file('linux', 'appimage', 'ecms-pro-0.1.0-amd64.AppImage', 84_335_096, 'e'),
  ],
};
type Os = 'windows' | 'macos' | 'linux';

/** Pretend to be a Windows / macOS / Linux browser (Client Hints + legacy platform), whatever OS runs the tests. */
async function emulateOs(page: Page, os: Os): Promise<void> {
  await page.addInitScript((o) => {
    const [hint, platform] = { windows: ['Windows', 'Win32'], macos: ['macOS', 'MacIntel'], linux: ['Linux', 'Linux x86_64'] }[o];
    Object.defineProperty(Navigator.prototype, 'userAgentData', { configurable: true, get: () => ({ platform: hint, mobile: false }) });
    Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => platform });
    Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 0 });
  }, os);
}

/** Serve /downloads/manifest.json: the manifest, or what Caddy answers before anything is published (204). */
async function stubManifest(page: Page, body: object | null): Promise<void> {
  await page.route('**/downloads/manifest.json', (route) =>
    body ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) : route.fulfill({ status: 204 }),
  );
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test.describe('desktop downloads page', () => {
  test('Windows visitor: the .exe on the accent button, every installer listed with size and SHA-256', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, MANIFEST);
    await page.goto(`${ENV.baseUrl}/download`);

    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('تطبيق الكمبيوتر');
    const primary = page.getByTestId('download-primary');
    await expect(primary).toBeVisible();
    await expect(primary).toHaveAttribute('data-os', 'windows');
    await expect(primary).toHaveAttribute('data-kind', 'exe');
    await expect(primary).toHaveAttribute('href', '/downloads/ecms-pro-0.1.0-x64-setup.exe');
    await expect(primary).toContainText('ويندوز');

    for (const f of MANIFEST.files) {
      const row = page.getByTestId(`download-file-${f.kind}`);
      await expect(row).toContainText(f.name);
      await expect(page.getByTestId(`download-get-${f.kind}`)).toHaveAttribute('href', f.url);
      await expect(page.getByTestId(`download-sha-${f.kind}`)).toBeVisible();
    }
    await expect(page.getByTestId('download-get-exe')).toContainText('2.4');
    await expect(page.getByTestId('download-get-appimage')).toContainText('80.4');
    // the size-only buttons are named by OS + file type + size for screen readers
    await expect(page.getByRole('link', { name: 'تحميل ويندوز .exe – 2.4 ميجا', exact: true })).toHaveAttribute('href', MANIFEST.files[0]!.url);
    await expect(page.getByRole('link', { name: 'تحميل لينكس .AppImage – 80.4 ميجا', exact: true })).toHaveAttribute('href', MANIFEST.files[4]!.url);
    // no Linux-only second choice under the Windows button; the «switch center» tip gives the real shortcut
    await expect(page.getByTestId('download-alt')).toHaveCount(0);
    await expect(page.getByTestId('download-switch-tip')).toContainText('Ctrl+Shift+O');
    // the visitor's OS is listed first and marked
    await expect(page.locator('[data-testid^="download-os-"]').first()).toHaveAttribute('data-testid', 'download-os-windows');
    await expect(page.getByTestId('download-notes-windows')).toContainText('تشغيل على أي حال');

    // the SHA-256 copy button copies the full hash
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId('download-sha-exe').click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SHA('a'));

    expect(errors).toEqual([]);
  });

  test('macOS visitor gets the DMG; the page switches to English', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'macos');
    await stubManifest(page, MANIFEST);
    await page.goto(`${ENV.baseUrl}/download`);

    const primary = page.getByTestId('download-primary');
    await expect(primary).toHaveAttribute('data-kind', 'dmg');
    await page.getByTestId(TID.shell.langToggle).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(primary).toHaveText(/Download for macOS/);
    await expect(page.getByTestId('download-notes-macos')).toContainText('Open Anyway');
    expect(errors).toEqual([]);
  });

  test('Linux visitor: the .deb is labelled Ubuntu/Debian, the AppImage is offered for any distribution (needs FUSE 2)', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'linux');
    await stubManifest(page, MANIFEST);
    await page.goto(`${ENV.baseUrl}/download`);

    const primary = page.getByTestId('download-primary');
    await expect(primary).toHaveAttribute('data-kind', 'deb');
    await expect(primary).toHaveText(/تحميل لأوبونتو\/ديبيان/);
    const alt = page.getByTestId('download-alt');
    await expect(alt).toHaveAttribute('href', '/downloads/ecms-pro-0.1.0-amd64.AppImage');
    await expect(alt).toContainText('AppImage');
    await expect(page.getByTestId('download-notes-linux')).toContainText('sudo apt install ./ecms-pro-0.1.0-amd64.deb');
    await expect(page.getByTestId('download-fuse')).toContainText('FUSE 2');
    await expect(page.getByTestId('download-notes-linux')).toContainText('sudo apt install libfuse2t64');

    await page.getByTestId(TID.shell.langToggle).click();
    await expect(primary).toHaveText(/Download for Ubuntu\/Debian/);
    await expect(alt).toHaveText(/Get the AppImage/);
    await expect(page.getByRole('link', { name: 'Download Linux .deb – 3.4 MB', exact: true })).toHaveAttribute('href', MANIFEST.files[3]!.url);
    expect(errors).toEqual([]);
  });

  test('phone: 16px side gutters and no sideways scroll', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await emulateOs(page, 'windows');
    await stubManifest(page, MANIFEST);
    await page.goto(`${ENV.baseUrl}/download`);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');

    for (const sel of ['header.bar', 'main.content']) {
      const box = await page.locator(sel).boundingBox();
      expect(box, sel).not.toBeNull();
      expect(Math.round(box!.x), `${sel} start gutter`).toBe(16);
      expect(Math.round(390 - box!.x - box!.width), `${sel} end gutter`).toBe(16);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('nothing published yet: a friendly «قريباً», no buttons, no console error', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, null);
    await page.goto(`${ENV.baseUrl}/download`);

    await expect(page.getByTestId('download-soon')).toContainText('قريباً');
    await expect(page.getByTestId('download-primary')).toHaveCount(0);
    await expect(page.locator('[data-testid^="download-file-"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('the login page links to /download, except inside the desktop app', async ({ page }) => {
    await stubManifest(page, MANIFEST);
    await page.goto(`${ENV.baseUrl}/login`);
    const link = page.getByTestId('login-download-link');
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/download$/);
    await expect(page.getByTestId('download-page')).toBeVisible();

    await page.addInitScript(() => Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true }));
    await page.goto(`${ENV.baseUrl}/login`);
    await expect(page.getByTestId(TID.login.form)).toBeVisible();
    await expect(page.getByTestId('login-download-link')).toHaveCount(0);
  });

  test('platform console: sidebar + user menu link to /download', async ({ page }) => {
    test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD');
    await stubManifest(page, MANIFEST);
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    await expect(page.getByTestId(TID.shell.nav('download'))).toBeVisible();
    await page.getByTestId(TID.shell.userMenu).click();
    await page.getByTestId('menu-download').click();
    await expect(page).toHaveURL(/\/download$/);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
    // signed in: the top bar leads back to the console instead of the login page
    await expect(page.getByTestId('download-open-app')).toHaveText(/رجوع للسيستم|Back to the system/);
  });
});
