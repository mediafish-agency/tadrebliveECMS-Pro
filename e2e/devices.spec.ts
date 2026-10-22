/**
 * «الأجهزة» — Phase 8, P8-W (docs/PHASE8-APPS-PLAN.md §2.4; docs/CONTRACTS.md «Phase 8 — step 0»): «أجهزتي» on
 * /settings/me and a user's «الأجهزة» (Settings → المستخدمون → the row's actions), on a fresh center.
 *  A. the device routes answered in the browser (helpers/app-web.ts installDeviceMock: P8-A1's DEVICE_PATHS), the rest
 *     the real API:
 *     1. the app OFF for the center (the platform setting `apps` does not list it — the default): the panels list the
 *        web sessions only, the center settings have no «تطبيق المحمول», `/app` says «قريبًا» and asks nothing;
 *     2. ON (the center listed): the app devices too — label, platform, version; «تسجيل الخروج» of one,
 *        «تسجيل الخروج من الأجهزة الأخرى» (asked first); a user's dialog: «تسجيل الخروج من كل الأجهزة» (asked first);
 *     3. axe (serious / critical: none) on «أجهزتي» and the user's dialog, Arabic and English, 1440 and 390.
 *     (1. also: with the app OFF no page asks for an app route — no @MobileApi call, no 404 in the console.)
 *  B. the real devices API (P8-A1): skipped while `GET /api/auth/devices` does not answer 200 — «أجهزتي» lists this
 *     browser and a second sign-in; «تسجيل الخروج من الأجهزة الأخرى» ends the second one (its refresh is refused); a
 *     teacher has «أجهزتي» at 390 (Arabic and English, the app OFF and ON; axe); a kiosk account never reaches it.
 * Everything it changes is put back (the `apps` setting).
 *   E2E_PLATFORM_URL=http://ecms.localhost:4445 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/devices.spec.ts
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, APP_WEB_TID, DEVICE_PATHS, TID, type AppsPlatformSetting } from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, signInSlot, target, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import { appRow, appsFor, axeAt, createDeviceMock, devicesLive, installDeviceMock, restoreApps, settled, signInUi, waitForBootApp, webRow, type DeviceMock } from './helpers/app-web.js';
import { switchLanguage } from './helpers/auth.js';

test.describe.configure({ mode: 'serial' });

const D = APP_WEB_TID.devices;
const STAFF = { name: 'سارة محمود', phone: '01198765432', password: 'Staff#2026x' };
const TEACHER = { name: 'أحمد سمير', phone: '01198765433', password: 'Teach#2026x' };
const KIOSK = { name: 'جهاز الحضور', phone: '01198765434', password: 'Kiosk#2026x' };
let t: Target;
let api: Api;
let center: DoorCenter;
let staffId = 0;
let appsBefore: AppsPlatformSetting | null = null;
const watches: Watch[] = [];

async function ownerPage(browser: Browser, m: DeviceMock | null, viewport = { width: 1440, height: 900 }): Promise<{ page: Page }> {
  const { page, ctx, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  if (m) await installDeviceMock(ctx, m);
  await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
  return { page };
}

function mockFor(): DeviceMock {
  return createDeviceMock({
    mine: [webRow('web:1', { current: true }), webRow('web:2', { lastSeenAt: '2026-10-18T07:00:00.000Z' }), appRow('a1b2c3d4-0000-4000-8000-000000000001')],
    users: new Map([[staffId, [webRow('web:9'), appRow('a1b2c3d4-0000-4000-8000-000000000009', { label: 'iPhone 15', platform: 'ios', appVersion: '1.1.0', push: false })]]]),
  });
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  center = await provisionCenter(api, { nameAr: 'مركز أجهزة الاختبار', platform: t.platformUrl });
  appsBefore = await appsFor(api, center.tenantId, false);
  const owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { domain: ['key', 'in', ['secretary', 'teacher', 'kiosk']], fields: ['key'], limit: 5 })).records;
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
  staffId = (await owner.post<{ id: number }>('/api/users', { ...STAFF, roleIds: [roleId('secretary')] })).id;
  await owner.post('/api/users', { ...TEACHER, roleIds: [roleId('teacher')] });
  await owner.post('/api/users', { ...KIOSK, roleIds: [roleId('kiosk')] });
  await owner.dispose();
});

test.afterAll(async () => {
  await restoreApps(api, appsBefore);
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test.describe('A. the panels against the device routes\' stand-in', () => {
  test('1. the app OFF: web sessions only, no «تطبيق المحمول», `/app` says «قريبًا»', async ({ browser }) => {
    await waitForBootApp(api, center.url, false);
    const m = mockFor();
    const { page } = await ownerPage(browser, m);
    // nothing of the app is asked for while it is OFF: no @MobileApi route, no app endpoint (no 404 in the console)
    const appCalls: string[] = [];
    page.context().on('request', (r) => {
      if (/\/api\/(?:auth\/mobile|portal\/auth\/mobile|public\/app|auth\/devices\/current|portal\/(?:push|notifications|devices\/current))(?:[/?]|$)/.test(r.url())) appCalls.push(r.url());
    });
    await page.goto(`${center.url}/`);
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await page.goto(`${center.url}/settings/me`);
    const panel = page.getByTestId(D.panel);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId(D.row)).toHaveCount(2);
    await expect(panel.locator(`[data-testid="${D.row}"][data-kind="app"]`)).toHaveCount(0);
    await expect(panel.getByTestId(D.current)).toHaveCount(1);
    await expect(panel.getByTestId(D.current)).toHaveText('هذا الجهاز');
    expect(m.calls).toEqual(['GET /api/auth/devices']);

    await page.goto(`${center.url}/settings/center/identity`);
    await expect(page.getByTestId('settings-tab-identity')).toBeVisible();
    await expect(page.getByTestId('settings-tab-app')).toHaveCount(0);

    const versions: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/public/app/')) versions.push(r.url()); });
    await page.goto(`${center.url}/app`);
    await expect(page.getByTestId(APP_WEB_TID.appLanding.page)).toHaveAttribute('data-app', 'off');
    await expect(page.getByTestId(APP_WEB_TID.appLanding.soon)).toBeVisible();
    await expect(page.getByTestId(APP_WEB_TID.appLanding.badges)).toHaveCount(0);
    await page.goto(`${center.url}/app/pair`);
    await expect(page.getByTestId(APP_WEB_TID.appLanding.pair)).toBeVisible();
    await page.goto(`${center.url}/settings/center/users`);
    await page.getByTestId(`user-actions-${staffId}`).click();
    await page.getByTestId(D.userOpen(staffId)).click();
    await expect(page.locator('tui-dialog').getByTestId(D.row)).toHaveCount(1);
    expect(versions).toEqual([]);
    expect(appCalls).toEqual([]);
  });

  test('2. the app ON: the app devices too; sign out of one, of the others, and a user out of every device', async ({ browser }) => {
    await appsFor(api, center.tenantId, true);
    await waitForBootApp(api, center.url, true);
    const m = mockFor();
    const { page } = await ownerPage(browser, m);
    await page.goto(`${center.url}/settings/me`);
    const panel = page.getByTestId(D.panel);
    await expect(panel.getByTestId(D.row)).toHaveCount(3);
    const app = panel.locator(`[data-testid="${D.row}"][data-kind="app"]`);
    await expect(app).toContainText('Samsung SM-A546E');
    await expect(app).toContainText('Android');
    await expect(app).toContainText('1.0.0');
    await expect(app).toContainText('الإشعارات مفعّلة');
    await expect(panel.getByTestId(D.row).first()).toHaveAttribute('data-current', 'true');

    // one device
    await app.getByTestId(D.revoke).click();
    await expect(panel.getByTestId(D.row)).toHaveCount(2);
    expect(m.calls).toContain(`DELETE ${DEVICE_PATHS.mineOne('a1b2c3d4-0000-4000-8000-000000000001')}`);
    // every other one, asked first (cancel keeps them)
    await panel.getByTestId(D.revokeOthers).click();
    await page.getByTestId('confirm-cancel').click();
    await expect(panel.getByTestId(D.row)).toHaveCount(2);
    await panel.getByTestId(D.revokeOthers).click();
    await page.getByTestId(D.confirm).click();
    await expect(panel.getByTestId(D.row)).toHaveCount(1);
    await expect(panel.getByTestId(D.revokeOthers)).toHaveCount(0);
    expect(m.calls).toContain('DELETE /api/auth/devices?others=1');

    // a user's devices (Settings → المستخدمون → «الأجهزة»): no pairing for a staff account
    await page.goto(`${center.url}/settings/center/users`);
    await page.getByTestId(`user-actions-${staffId}`).click();
    await page.getByTestId(D.userOpen(staffId)).click();
    const dialog = page.locator('tui-dialog').getByTestId(D.panel);
    await expect(dialog.getByTestId(D.row)).toHaveCount(2);
    await expect(dialog).toContainText('iPhone 15');
    await expect(dialog).toContainText('iOS');
    await expect(dialog).toContainText('الإشعارات غير مفعّلة');
    await expect(page.getByTestId(APP_WEB_TID.kioskPairing.open)).toHaveCount(0);
    await dialog.getByTestId(D.revokeAll).click();
    await page.getByTestId(D.confirm).click();
    await expect(dialog.getByTestId(D.empty)).toBeVisible();
    expect(m.calls).toContain(`DELETE ${DEVICE_PATHS.user(staffId)}`);
  });

  test('3. axe: «أجهزتي» and a user\'s dialog — Arabic and English, 1440 and 390', async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    await appsFor(api, center.tenantId, true);
    await waitForBootApp(api, center.url, true);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const m = mockFor();
      const { page } = await ownerPage(browser, m, viewport);
      for (const lang of ['ar', 'en'] as const) {
        await page.goto(`${center.url}/settings/me`);
        await switchLanguage(page, lang);
        await expect(page.getByTestId(D.panel).getByTestId(D.row)).toHaveCount(3);
        await page.getByTestId(D.panel).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.tmp/qa/p8w/devices-me-${lang}-${viewport.width}.png`, fullPage: true });
        await axeAt(page, `«أجهزتي» ${lang} ${viewport.width}`);
        const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(sideways, 'no sideways scroll').toBeLessThanOrEqual(0);

        await page.goto(`${center.url}/settings/center/users`);
        await page.getByTestId(`user-actions-${staffId}`).click();
        await page.getByTestId(D.userOpen(staffId)).click();
        await expect(page.locator('tui-dialog').getByTestId(D.row)).toHaveCount(2);
        await settled(page);
        await page.screenshot({ path: `.tmp/qa/p8w/devices-user-${lang}-${viewport.width}.png` });
        await axeAt(page, `a user's «الأجهزة» ${lang} ${viewport.width}`);
        await page.keyboard.press('Escape');
        await expect(page.locator('tui-dialog').getByTestId(D.panel)).toHaveCount(0);
      }
      // the owner's language is saved with the account: back to Arabic for the next run
      await page.goto(`${center.url}/settings/me`);
      await switchLanguage(page, 'ar');
      await page.context().close();
    }
  });
});

test.describe('B. the real devices API (P8-A1)', () => {
  test('«أجهزتي» lists this browser and another sign-in; «تسجيل الخروج من الأجهزة الأخرى» ends the other one', async ({ browser }) => {
    const other = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
    test.skip(!(await devicesLive(other, center.url, other.auth.accessToken)), 'the devices API is not merged yet (P8-A1): run part B once it is');
    // the other sign-in's session renews through its cookie (POST API.auth.refresh, X-ECMS and the center's Origin)
    const refresh = () => other.ctx.post(`${center.url}${API.auth.refresh}`, { headers: { 'X-ECMS': '1', Origin: center.url } });
    expect((await refresh()).status()).toBe(200);
    const { page } = await ownerPage(browser, null);
    await page.goto(`${center.url}/settings/me`);
    const panel = page.getByTestId(D.panel);
    await expect(panel.getByTestId(D.current)).toHaveCount(1);
    expect(await panel.locator(`[data-testid="${D.row}"][data-kind="web"]`).count()).toBeGreaterThanOrEqual(2);
    await panel.getByTestId(D.revokeOthers).click();
    await page.getByTestId(D.confirm).click();
    await expect(panel.getByTestId(D.row)).toHaveCount(1);
    // the other sign-in's session is over: its refresh is refused (its access token simply runs out)
    expect([204, 401]).toContain((await refresh()).status());
    await other.dispose();
  });

  test('every role that opens /settings/me has «أجهزتي» — a teacher at 390, Arabic and English; a kiosk account never reaches it', async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    const probe = await Api.login(center.url, TEACHER.phone, TEACHER.password);
    test.skip(!(await devicesLive(probe, center.url, probe.auth.accessToken)), 'the devices API is not merged yet (P8-A1): run part B once it is');
    await probe.dispose();
    for (const on of [false, true]) {
      await appsFor(api, center.tenantId, on);
      await waitForBootApp(api, center.url, on);
      const { page, w } = await freshPage(browser, { viewport: { width: 390, height: 844 }, platform: t.platformUrl });
      watches.push(w);
      await signInUi(page, center.url, TEACHER.phone, TEACHER.password);
      for (const lang of ['ar', 'en'] as const) {
        await page.goto(`${center.url}/settings/me`);
        await switchLanguage(page, lang);
        const panel = page.getByTestId(D.panel);
        await expect(panel.getByTestId(D.current)).toHaveCount(1);
        await expect(panel.getByTestId(D.current)).toHaveText(lang === 'ar' ? 'هذا الجهاز' : 'This device');
        await panel.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.tmp/qa/p8w/devices-teacher-${on ? 'on' : 'off'}-${lang}-390.png`, fullPage: true });
        await axeAt(page, `a teacher's «أجهزتي» (app ${on ? 'ON' : 'OFF'}) ${lang} 390`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      }
      await switchLanguage(page, 'ar');
      await page.context().close();
    }
    // a self check-in device account only ever sees /kiosk (kioskLockGuard): /settings/me sends it back
    const { page, w } = await freshPage(browser, { viewport: { width: 390, height: 844 }, platform: t.platformUrl });
    watches.push(w);
    await signInSlot(center.url);
    await page.goto(`${center.url}/login`);
    await page.getByTestId(TID.login.login).fill(KIOSK.phone);
    await page.getByTestId(TID.login.password).fill(KIOSK.password);
    await page.getByTestId(TID.login.submit).click();
    await expect(page).toHaveURL(/\/kiosk$/);
    await page.goto(`${center.url}/settings/me`);
    await expect(page).toHaveURL(/\/kiosk$/);
    await expect(page.getByTestId(D.panel)).toHaveCount(0);
    await page.context().close();
  });
});
