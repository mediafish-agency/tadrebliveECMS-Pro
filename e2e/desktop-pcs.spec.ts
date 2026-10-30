/**
 * The desktop app's center tie and «أجهزة الكمبيوتر» (D1, docs/CONTRACTS.md «Desktop D1»), at the local front door (real API, real
 * Caddy rules, production web build), on a fresh center:
 *  1. the owner: the section says plainly that approval gates nothing; a code (shown once), redeemed the way the app does it (a
 *     public POST with no cookie), then the PC with its number, version and last contact; revoke (asked first) → the app's
 *     report is 401; a cancelled code; axe in Arabic and English, 1440 and 390, with no sideways scroll;
 *  2. an admin sees the section, a secretary and a teacher do not;
 *  3. the console: the minimum version (a bad one refused) reaches the public version gate, the links' switch reaches the boot;
 *  4. /download on a center host: the same installer under the center's name (Caddy's Content-Disposition and the page's own
 *     `download`), never on the platform's hosts; the page warns about signing only while the file has no signature.
 *   e2e/helpers/stack.sh up, then: npx playwright test --project=front-door e2e/desktop-pcs.spec.ts
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { APP_WEB_TID, DESKTOP_PATHS, TID, type PcRedeemResponse } from '@ecms/shared';
import { Api, DOOR, freshPage, ownerApi, provisionCenter, target, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import { axeAt, settled, signInUi } from './helpers/app-web.js';
import { switchLanguage } from './helpers/auth.js';

test.describe.configure({ mode: 'serial' });

const P = APP_WEB_TID.centerPcs;
const STAFF = { name: 'مروان علي', phone: '01123456711', password: 'Staff#2026x' };
const ADMIN = { name: 'سلمى رضا', phone: '01123456712', password: 'Admin#2026x' };
const TEACHER = { name: 'أحمد سمير', phone: '01123456713', password: 'Teach#2026x' };
const DOWNLOADS = resolve(dirname(fileURLToPath(import.meta.url)), '../.tmp/e2e-stack/door/downloads');
const SETUP = 'ecms-pro-0.3.0-x64-setup.exe';
let t: Target;
let api: Api;
let center: DoorCenter;
const watches: Watch[] = [];

async function signedIn(browser: Browser, login: string, password: string, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const { page, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  await signInUi(page, center.url, login, password);
  return page;
}

const redeem = async (code: string): Promise<{ status: number; body: PcRedeemResponse }> => {
  const r = await fetch(`${center.url}${DESKTOP_PATHS.redeem}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, appVersion: '0.3.0' }) });
  return { status: r.status, body: (await r.json()) as PcRedeemResponse };
};
const heartbeat = async (token: string): Promise<number> =>
  (await fetch(`${center.url}${DESKTOP_PATHS.heartbeat}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ appVersion: '0.3.1' }) })).status;

test.beforeAll(async ({}, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  center = await provisionCenter(api, { nameAr: 'مركز أجهزة الكمبيوتر', platform: t.platformUrl });
  const owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { domain: ['key', 'in', ['secretary', 'teacher', 'admin']], fields: ['key'], limit: 5 })).records;
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
  await owner.post('/api/users', { ...STAFF, roleIds: [roleId('secretary')] });
  await owner.post('/api/users', { ...ADMIN, roleIds: [roleId('admin')] });
  await owner.post('/api/users', { ...TEACHER, roleIds: [roleId('teacher')] });
  await owner.dispose();
});

test.afterAll(async () => {
  rmSync(DOWNLOADS, { recursive: true, force: true });
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test('the owner approves a PC with a one-time code, sees its last contact and version, and revokes it', async ({ browser }) => {
  const page = await signedIn(browser, center.ownerPhone, center.ownerPassword);
  await page.goto(`${center.url}/settings/center/pcs`);
  const section = page.getByTestId(P.section);
  await expect(section).toBeVisible();
  await expect(page.getByTestId('settings-tab-pcs')).toContainText('أجهزة الكمبيوتر');
  await expect(page.getByTestId(P.notice)).toContainText('لا تمنع الموافقة أحدًا من العمل');
  await expect(page.getByTestId(P.empty)).toBeVisible();

  // nothing to submit until it has a name
  await expect(page.getByTestId(P.create)).toBeDisabled();
  await page.getByTestId(P.name).fill('كمبيوتر الاستقبال 1');
  await page.getByTestId(P.create).click();
  const box = page.getByTestId(P.code);
  await expect(box).toContainText('كود الموافقة لـ«كمبيوتر الاستقبال 1»');
  const shown = (await box.locator('bdi').textContent())!.trim();
  expect(shown).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await expect(page.getByTestId(P.approval)).toHaveCount(1);

  // a second code, cancelled: it stops working at once
  await page.getByTestId(P.name).fill('كمبيوتر ملغى');
  await page.getByTestId(P.create).click();
  await expect(page.getByTestId(P.approval)).toHaveCount(2);
  const cancelledCode = (await box.locator('bdi').textContent())!.trim();
  await page.getByTestId(P.approval).filter({ hasText: 'كمبيوتر ملغى' }).getByTestId(P.cancel).click();
  await expect(page.getByTestId(P.approval)).toHaveCount(1);
  expect((await redeem(cancelledCode)).status).toBe(422);

  // the app redeems it (from Rust: a plain POST, no cookie, no CSRF header)
  const r = await redeem(shown.toLowerCase());
  expect(r.status).toBe(200);
  expect(r.body.deviceNo).toBe(1);
  expect((await redeem(shown)).status).toBe(422);
  expect(await heartbeat(r.body.token)).toBe(200);

  await page.reload();
  const row = page.getByTestId(P.row);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-device-no', '1');
  await expect(row).toContainText('كمبيوتر الاستقبال 1');
  await expect(row).toContainText('جهاز رقم 1');
  await expect(row).toContainText('الاستقبال');
  await expect(row).toContainText('0.3.1');
  await expect(row).toContainText('آخر اتصال');
  await expect(page.getByTestId(P.approval)).toHaveCount(0);
  await axeAt(page, 'pcs ar 1440');

  // revoke: asked first; the token stops at once; the row stays as a record
  await row.getByTestId(P.revoke).click();
  await expect(page.locator('tui-dialog')).toContainText('إلغاء الموافقة على «كمبيوتر الاستقبال 1»؟');
  await page.getByTestId('confirm-ok').click();
  await expect(row).toContainText('أُلغيت الموافقة');
  await expect(row.getByTestId(P.revoke)).toHaveCount(0);
  expect(await heartbeat(r.body.token)).toBe(401);

  await switchLanguage(page, 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByTestId(P.notice)).toContainText('stops nobody from working');
  await expect(row).toContainText('PC no. 1');
  await axeAt(page, 'pcs en 1440');
  await page.context().close();
});

test('phone, Arabic and English: no sideways scroll, no axe finding', async ({ browser }) => {
  const page = await signedIn(browser, center.ownerPhone, center.ownerPassword, { width: 390, height: 844 });
  await page.goto(`${center.url}/settings/center/pcs`);
  await expect(page.getByTestId(P.section)).toBeVisible();
  await page.getByTestId(P.name).fill('Phone test PC');
  await page.getByTestId(P.create).click();
  await expect(page.getByTestId(P.code)).toBeVisible();
  await settled(page);
  for (const label of ['ar', 'en']) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
    expect(scrollWidth, `${label}: sideways scroll`).toBeLessThanOrEqual(innerWidth);
    await axeAt(page, `pcs ${label} 390`);
    if (label === 'ar') await switchLanguage(page, 'en');
  }
  await page.context().close();
});

test('an admin has the section; a secretary and a teacher do not', async ({ browser }) => {
  const admin = await signedIn(browser, ADMIN.phone, ADMIN.password);
  await admin.goto(`${center.url}/settings/center/pcs`);
  await expect(admin.getByTestId(P.section)).toBeVisible();
  await admin.context().close();
  for (const user of [STAFF, TEACHER]) {
    const page = await signedIn(browser, user.phone, user.password);
    await page.goto(`${center.url}/settings/center/pcs`);
    await expect(page.getByTestId(TID.shell.sidebar)).toBeAttached();
    await expect(page.getByTestId('settings-tab-pcs')).toHaveCount(0);
    await expect(page.getByTestId(P.section)).toHaveCount(0);
    await page.context().close();
  }
});

test('the console: the minimum desktop version and the links\' switch', async ({ browser }) => {
  const A = APP_WEB_TID.consoleApps;
  const { page, w } = await freshPage(browser, { platform: t.platformUrl });
  watches.push(w);
  await signInUi(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
  await page.goto(`${t.consoleUrl}/settings/apps`);
  const min = page.getByTestId(A.desktopMin);
  await expect(min).toHaveValue('');
  await expect(page.getByTestId(A.desktopLinks)).not.toBeChecked();
  const gate = async (version: string) => (await (await fetch(`${center.url}${DESKTOP_PATHS.version}?version=${version}`)).json()) as { status: string; min: string | null };
  const boot = async () => (await (await fetch(`${center.url}/api/boot`)).json()) as { desktopDownloads?: boolean };
  expect(await gate('0.2.0')).toEqual({ status: 'ok', min: null });
  expect((await boot()).desktopDownloads).toBeUndefined();
  try {
    await min.fill('soon');
    await expect(page.getByText('اكتب رقم الإصدار بالصيغة 1.2.0')).toBeVisible();
    await min.fill('0.3.0');
    await page.getByTestId(A.desktopLinks).check({ force: true });
    await page.getByTestId(A.desktopSave).click();
    await expect.poll(() => gate('0.2.0')).toEqual({ status: 'force', min: '0.3.0' });
    expect(await gate('0.3.0')).toEqual({ status: 'ok', min: '0.3.0' });
    // a malformed or missing version is never a lock-out
    expect((await gate('nonsense')).status).toBe('ok');
    expect((await boot()).desktopDownloads).toBe(true);
    await axeAt(page, 'console desktop ar');
  } finally {
    await page.getByTestId(A.desktopMin).fill('');
    await page.getByTestId(A.desktopLinks).uncheck({ force: true });
    await page.getByTestId(A.desktopSave).click();
    await expect.poll(() => gate('0.2.0')).toEqual({ status: 'ok', min: null });
  }
  expect((await boot()).desktopDownloads).toBeUndefined();
  await page.context().close();
});

test('/download on a center host: the same file, named for the center; never on the platform\'s hosts', async ({ browser, request }) => {
  mkdirSync(DOWNLOADS, { recursive: true });
  const bytes = Buffer.from('not a real installer');
  writeFileSync(resolve(DOWNLOADS, SETUP), bytes);
  writeFileSync(resolve(DOWNLOADS, 'manifest.json'), JSON.stringify({
    version: '0.3.0', publishedAt: '2026-10-30T12:00:00.000Z',
    files: [{ os: 'windows', kind: 'exe', arch: 'x64', name: SETUP, url: `/downloads/${SETUP}`, bytes: bytes.length, sha256: 'a'.repeat(64) }],
  }));

  // Caddy, by host
  const cd = async (origin: string) => (await request.head(`${origin}/downloads/${SETUP}`)).headers()['content-disposition'];
  expect(await cd(center.url)).toBe(`attachment; filename="ECMS-Pro-Setup-${center.slug}.exe"`);
  expect(await cd(DOOR.url)).toBe('attachment');
  if (DOOR.consoleHost) expect(await cd(DOOR.consoleOrigin)).toBe('attachment');
  // the manifest itself stays a JSON answer
  expect((await request.get(`${center.url}/downloads/manifest.json`)).headers()['content-disposition']).toBeUndefined();

  // the page, with the browser's own download
  const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl });
  watches.push(w);
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'userAgentData', { configurable: true, get: () => ({ platform: 'Windows', mobile: false }) });
    Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'Win32' });
  });
  await page.goto(`${center.url}/download`);
  await expect(page.getByTestId('download-page')).toHaveAttribute('data-state', 'ready');
  const primary = page.getByTestId('download-primary');
  await expect(primary).toHaveAttribute('download', `ECMS-Pro-Setup-${center.slug}.exe`);
  await expect(page.getByTestId('download-center-tie')).toContainText('مركز أجهزة الكمبيوتر');
  const [saved] = await Promise.all([page.waitForEvent('download'), primary.click()]);
  expect(saved.suggestedFilename()).toBe(`ECMS-Pro-Setup-${center.slug}.exe`);
  // no signature in this file: the page says so, and how to get past the warning
  await expect(page.getByTestId('download-unsigned')).toBeVisible();
  await expect(page.getByTestId('download-smartscreen')).toBeVisible();

  // the platform's host offers the generic name
  await page.goto(`${DOOR.url}/download`);
  await expect(page.getByTestId('download-primary')).toHaveAttribute('download', '');
  await expect(page.getByTestId('download-center-tie')).toHaveCount(0);
  await ctx.close();
});
