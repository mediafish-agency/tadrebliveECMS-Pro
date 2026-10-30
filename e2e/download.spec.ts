/**
 * The public «تطبيق الكمبيوتر» page (/download) and the links to it. The manifest is stubbed with page.route, so the
 * suite runs against any web server (published installers or not); nothing is created or changed.
 *   E2E_BASE_URL=http://uidemo.ecms.localhost:4300 npx playwright test e2e/download.spec.ts
 * The platform-console checks also need E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD.
 */
import { expect, test, type Page } from '@playwright/test';
import { API, TID } from '@ecms/shared';
import { loginAs } from './helpers/auth.js';
import { navItem } from './helpers/nav.js';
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
/** test-id key of a manifest file: «<kind>-<arch>» (download-file-exe-x64, download-get-dmg-aarch64…) */
const key = (f: { kind: string; arch?: string }): string => (f.arch ? `${f.kind}-${f.arch}` : f.kind);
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

/**
 * Phone layout: the top bar and the content keep 16px side gutters, every top-bar control stays inside them and the
 * page never scrolls sideways.
 */
async function expectPhoneLayout(page: Page, width: number, label: string): Promise<void> {
  for (const sel of ['header.bar', 'main.content']) {
    const box = await page.locator(sel).boundingBox();
    expect(box, `${label} ${sel}`).not.toBeNull();
    expect(Math.round(box!.x), `${label} ${sel} start gutter`).toBe(16);
    expect(Math.round(width - box!.x - box!.width), `${label} ${sel} end gutter`).toBe(16);
  }
  const outside = await page.locator('header.bar > :not(.spacer)').evaluateAll(
    (els, w) =>
      els
        .map((e) => ({ cls: e.className, r: e.getBoundingClientRect() }))
        .filter(({ r }) => r.left < 15.5 || r.right > w - 15.5)
        .map(({ cls, r }) => `${cls} ${Math.round(r.left)}–${Math.round(r.right)}`),
    width,
  );
  expect(outside, `${label}: top-bar controls outside the gutters`).toEqual([]);
  const { scrollWidth, clientWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `${label}: sideways scroll`).toBeLessThanOrEqual(innerWidth);
  expect(scrollWidth, `${label}: sideways scroll`).toBeLessThanOrEqual(clientWidth);
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** The answer of the console's switch `desktop_release.downloads` (BootResponse.desktopDownloads): the links are on. */
async function linksOn(page: Page): Promise<void> {
  await page.route('**/api/boot*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), desktopDownloads: true } });
  });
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
      const row = page.getByTestId(`download-file-${key(f)}`);
      await expect(row).toContainText(f.name);
      // the file name is announced as «اسم الملف: …» (a visually hidden prefix, not an aria-label on <code>)
      await expect(row.locator('.fname')).toHaveText(`اسم الملف: ${f.name}`);
      expect((await row.locator('.fname .sr-only').boundingBox())!.width, 'visually hidden prefix').toBeLessThanOrEqual(1);
      await expect(row.locator('code[aria-label]')).toHaveCount(0);
      await expect(page.getByTestId(`download-get-${key(f)}`)).toHaveAttribute('href', f.url);
      await expect(page.getByTestId(`download-sha-${key(f)}`)).toBeVisible();
    }
    await expect(page.getByTestId('download-get-exe-x64')).toContainText('2.4');
    await expect(page.getByTestId('download-get-appimage-amd64')).toContainText('80.4');
    // the size-only buttons are named by OS + file type + architecture + size for screen readers
    await expect(page.getByRole('link', { name: 'تحميل ويندوز .exe (x64) – 2.4 ميجابايت', exact: true })).toHaveAttribute('href', MANIFEST.files[0]!.url);
    await expect(page.getByRole('link', { name: 'تحميل لينكس .AppImage (amd64) – 80.4 ميجابايت', exact: true })).toHaveAttribute('href', MANIFEST.files[4]!.url);
    // no Linux-only second choice under the Windows button; the «switch center» tip gives the real shortcut
    await expect(page.getByTestId('download-alt')).toHaveCount(0);
    await expect(page.getByTestId('download-switch-tip')).toContainText('Ctrl+Shift+O');
    // the visitor's OS is listed first and marked
    await expect(page.locator('[data-testid^="download-os-"]').first()).toHaveAttribute('data-testid', 'download-os-windows');
    await expect(page.getByTestId('download-notes-windows')).toContainText('تشغيل على أي حال');

    // the SHA-256 copy button copies the full hash
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId('download-sha-exe-x64').click();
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
    await expect(page.getByRole('link', { name: 'Download Linux .deb (amd64) – 3.4 MB', exact: true })).toHaveAttribute('href', MANIFEST.files[3]!.url);
    await expect(page.getByTestId('download-file-deb-amd64').locator('.fname')).toHaveText('File name: ecms-pro-0.1.0-amd64.deb');
    expect(errors).toEqual([]);
  });

  test('two installers of one kind (Apple Silicon + Intel DMGs) are told apart by architecture', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const dmgs = [
      file('macos', 'dmg', 'ecms-pro-0.2.0-aarch64.dmg', 6_025_253, 'c'),
      file('macos', 'dmg', 'ecms-pro-0.2.0-x64.dmg', 6_025_253, 'f'), // the same size on purpose: only the arch differs
    ];
    await emulateOs(page, 'macos');
    await stubManifest(page, { ...MANIFEST, version: '0.2.0', files: [MANIFEST.files[0], ...dmgs] });
    await page.goto(`${ENV.baseUrl}/download`);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');

    const card = page.getByTestId('download-os-macos');
    await expect(card.locator('[data-testid^="download-file-"]')).toHaveCount(2);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    for (const [f, label] of [
      [dmgs[0]!, 'تحميل ماك .dmg (aarch64) – 5.7 ميجابايت'],
      [dmgs[1]!, 'تحميل ماك .dmg (x64) – 5.7 ميجابايت'],
    ] as const) {
      const row = page.getByTestId(`download-file-dmg-${f.arch}`);
      await expect(row).toContainText(f.name);
      await expect(row.locator('.arch')).toHaveText(f.arch!);
      await expect(page.getByTestId(`download-get-dmg-${f.arch}`)).toHaveAttribute('href', f.url);
      await expect(page.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', f.url);
      await page.getByTestId(`download-sha-dmg-${f.arch}`).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(f.sha256);
    }
    // every test id on the page is unique
    const ids = await page.locator('[data-testid^="download-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);

    await page.getByTestId(TID.shell.langToggle).click();
    await expect(page.getByRole('link', { name: 'Download macOS .dmg (aarch64) – 5.7 MB', exact: true })).toHaveAttribute('href', dmgs[0]!.url);
    await expect(page.getByRole('link', { name: 'Download macOS .dmg (x64) – 5.7 MB', exact: true })).toHaveAttribute('href', dmgs[1]!.url);
    expect(errors).toEqual([]);
  });

  test('phone, signed out (Arabic, 390 and 320px): 16px side gutters and no sideways scroll', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, MANIFEST);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${ENV.baseUrl}/download`);
      await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      // «تسجيل الدخول» is an icon button on phones, still named by its label
      const signIn = page.getByRole('link', { name: 'تسجيل الدخول', exact: true });
      await expect(signIn).toBeVisible();
      expect((await signIn.boundingBox())!.width, 'icon-only sign-in').toBeLessThanOrEqual(48);
      await expectPhoneLayout(page, width, `signed out ar ${width}`);
    }
    expect(errors).toEqual([]);
  });

  test('phone, signed in (English, 390px): «Back to the system» fits the top bar', async ({ page }) => {
    test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD');
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, MANIFEST);
    // the shared admin's saved language stays Arabic: the toggle's PATCH /api/settings/me never reaches the API
    await page.route(`**${API.settings.me}`, (route) =>
      route.request().method() === 'PATCH' ? route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) : route.fallback(),
    );
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${ENV.platformUrl}/download`);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('download-open-app')).toHaveAccessibleName('الرجوع إلى النظام');
    await page.getByTestId(TID.shell.langToggle).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    const back = page.getByRole('link', { name: 'Back to the system', exact: true });
    await expect(back).toBeVisible();
    expect((await back.boundingBox())!.width, 'icon-only «Back to the system»').toBeLessThanOrEqual(48);
    await expectPhoneLayout(page, 390, 'signed in en 390');
    // the hint names the icon button on hover
    await back.hover();
    await expect(page.locator('tui-hint')).toHaveText('Back to the system');
    expect(errors).toEqual([]);
  });

  test('nothing published yet: a friendly «قريبًا», no buttons, no console error', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, null);
    await page.goto(`${ENV.baseUrl}/download`);

    await expect(page.getByTestId('download-soon')).toContainText('قريبًا');
    await expect(page.getByTestId('download-primary')).toHaveCount(0);
    await expect(page.locator('[data-testid^="download-file-"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('a signed installer: no warning about signing, no SmartScreen step', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await emulateOs(page, 'windows');
    await stubManifest(page, { ...MANIFEST, files: [{ ...MANIFEST.files[0], signed: true }] });
    await page.goto(`${ENV.baseUrl}/download`);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByTestId('download-notes-windows')).toBeVisible();
    await expect(page.getByTestId('download-unsigned')).toHaveCount(0);
    await expect(page.getByTestId('download-smartscreen')).toHaveCount(0);
    await expect(page.getByTestId('download-notes-windows')).not.toContainText('تشغيل على أي حال');
    expect(errors).toEqual([]);
  });

  test('an unsigned installer: the page says so', async ({ page }) => {
    await emulateOs(page, 'windows');
    await stubManifest(page, { ...MANIFEST, files: [MANIFEST.files[0]] });
    await page.goto(`${ENV.baseUrl}/download`);
    await expect(page.getByTestId('download-unsigned')).toBeVisible();
    await expect(page.getByTestId('download-smartscreen')).toContainText('تشغيل على أي حال');
  });

  test('the console\'s switch off (the default): no link on the login page', async ({ page }) => {
    await page.route('**/api/boot*', async (route) => {
      const response = await route.fetch();
      const { desktopDownloads: _off, ...boot } = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: boot });
    });
    await page.goto(`${ENV.baseUrl}/login`);
    await expect(page.getByTestId(TID.login.form)).toBeVisible();
    await expect(page.getByTestId('login-download-link')).toHaveCount(0);
  });

  test('the login page links to /download, except inside the desktop app', async ({ page }) => {
    await stubManifest(page, MANIFEST);
    await linksOn(page);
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
    await linksOn(page);
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    await expect(await navItem(page, 'download')).toBeVisible(); // inside the «المنصة» accordion group
    await page.getByTestId(TID.shell.userMenu).click();
    await page.getByTestId('menu-download').click();
    await expect(page).toHaveURL(/\/download$/);
    await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
    // signed in: the top bar leads back to the console instead of the login page
    await expect(page.getByTestId('download-open-app')).toHaveText(/الرجوع إلى النظام|Back to the system/);
  });
});
