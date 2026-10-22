/**
 * «ربط جهاز حضور ذاتي» — Phase 8, P8-W (docs/PHASE8-APPS-PLAN.md §2.5): Settings → المستخدمون → a self check-in device
 * account's «الأجهزة» → «ربط جهاز» → the pairing dialog (the QR and the code, shown once), on a fresh center.
 *  A. the device routes answered in the browser (helpers/app-web.ts installDeviceMock; P8-A1's DEVICE_PATHS):
 *     1. the app OFF for the center: no «ربط جهاز», even for a kiosk account;
 *     2. ON: a staff account has no «ربط جهاز»; a kiosk account has it — the QR reads
 *        `https://<primary host>/app/pair#c=<code>`, the code shows as XXXX-XXXX-XXXX-XXXX with the minutes left; the
 *        tablet pairs (the stand-in lists a new kiosk device) → «تم ربط الجهاز», the tablet in the user's list;
 *     3. «إلغاء» ends the open code (DELETE kiosk-pairing); a refused account (409 pairing_not_kiosk) says why;
 *     4. axe (serious / critical: none) on the dialog, Arabic and English, 1440 and 390.
 *  B. the real API (P8-A1): skipped while `POST /api/users/:id/kiosk-pairing` is not served — the dialog's code pairs a
 *     device through `POST MOBILE_PATHS.staff.pair` (as the tablet's app would), and the dialog says «تم ربط الجهاز».
 * Everything it changes is put back (the `apps` setting).
 *   E2E_PLATFORM_URL=http://ecms.localhost:4445 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/kiosk-pairing.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  APP_WEB_TID, DEVICE_PATHS, MOBILE_CLIENT_HEADER, MOBILE_PATHS, DEVICE_HEADER, formatPairingCode, pairingUrl, type AppsPlatformSetting,
} from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, target, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import {
  MOCK_PAIRING_CODE, appsFor, axeAt, createDeviceMock, installDeviceMock, restoreApps, settled, signInUi, waitForBootApp, webRow, type DeviceMock,
} from './helpers/app-web.js';
import { switchLanguage } from './helpers/auth.js';
import { decodeQr } from './helpers/qr.js';

test.describe.configure({ mode: 'serial' });

const D = APP_WEB_TID.devices;
const P = APP_WEB_TID.kioskPairing;
const KIOSK = { name: 'جهاز الحضور عند الباب', phone: '01123456700', password: 'Kiosk#2026x' };
const STAFF = { name: 'مروان علي', phone: '01123456701', password: 'Staff#2026x' };
let t: Target;
let api: Api;
let center: DoorCenter;
let kioskId = 0;
let staffId = 0;
let primaryHost = '';
let appsBefore: AppsPlatformSetting | null = null;
const watches: Watch[] = [];

async function ownerPage(browser: Browser, m: DeviceMock | null, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const { page, ctx, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  // (a refused pairing's 409 is an expected answer: afterAll leaves the browser's own line for it out)
  watches.push(w);
  if (m) await installDeviceMock(ctx, m);
  await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
  return page;
}

async function openDevices(page: Page, userId: number): Promise<void> {
  await page.goto(`${center.url}/settings/center/users`);
  await page.getByTestId(`user-actions-${userId}`).click();
  await page.getByTestId(D.userOpen(userId)).click();
  await expect(page.locator('tui-dialog').getByTestId(D.panel)).toBeVisible();
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  center = await provisionCenter(api, { nameAr: 'مركز ربط الأجهزة', platform: t.platformUrl });
  appsBefore = await appsFor(api, center.tenantId, false);
  const owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { domain: ['key', 'in', ['kiosk', 'secretary']], fields: ['key'], limit: 5 })).records;
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
  kioskId = (await owner.post<{ id: number }>('/api/users', { ...KIOSK, roleIds: [roleId('kiosk')] })).id;
  staffId = (await owner.post<{ id: number }>('/api/users', { ...STAFF, roleIds: [roleId('secretary')] })).id;
  await owner.dispose();
});

test.afterAll(async () => {
  await restoreApps(api, appsBefore);
  for (const w of watches) expect(w.errors.filter((e) => !/status of 409/.test(e)), 'console errors').toEqual([]);
});

test.describe('A. the dialog against the device routes\' stand-in', () => {
  test('1. the app OFF: no «ربط جهاز», even for a self check-in device account', async ({ browser }) => {
    await waitForBootApp(api, center.url, false);
    const m = createDeviceMock({ users: new Map([[kioskId, [webRow('web:5')]]]) });
    const page = await ownerPage(browser, m);
    await openDevices(page, kioskId);
    await expect(page.locator('tui-dialog').getByTestId(D.row)).toHaveCount(1);
    await expect(page.getByTestId(P.open)).toHaveCount(0);
    expect(m.calls.filter((c) => c.includes('kiosk-pairing'))).toEqual([]);
  });

  test('2. the app ON: a kiosk account pairs a tablet — the QR, the code, «تم ربط الجهاز»', async ({ browser }) => {
    await appsFor(api, center.tenantId, true);
    primaryHost = (await waitForBootApp(api, center.url, true)).primaryHost ?? '';
    expect(primaryHost).toMatch(/\.ecms\.localhost$/);
    const m = createDeviceMock({ primaryHost, users: new Map([[kioskId, []], [staffId, [webRow('web:6')]]]), pairAfterReads: 2 });
    const page = await ownerPage(browser, m);

    await openDevices(page, staffId);
    await expect(page.locator('tui-dialog').getByTestId(D.row)).toHaveCount(1);
    await expect(page.getByTestId(P.open)).toHaveCount(0);
    await page.keyboard.press('Escape');

    await openDevices(page, kioskId);
    await expect(page.locator('tui-dialog').getByTestId(D.empty)).toBeVisible();
    await page.getByTestId(P.open).click();
    const dialog = page.getByTestId(P.dialog);
    await expect(dialog).toHaveAttribute('data-state', /open|paired/);
    await expect(page.getByTestId(P.code)).toHaveText(formatPairingCode(MOCK_PAIRING_CODE));
    expect(await decodeQr(page, page.getByTestId(P.qr))).toBe(pairingUrl(primaryHost, MOCK_PAIRING_CODE));
    await expect(page.getByTestId(P.expires)).toContainText(/\d:\d\d/);
    // the stand-in lists the tablet on its second read (the dialog asks every 3 s)
    await expect(dialog).toHaveAttribute('data-state', 'paired', { timeout: 15_000 });
    await expect(page.getByTestId(P.done).first()).toContainText('تم ربط الجهاز');
    await expect(dialog).toContainText('Lenovo Tab M10');
    await dialog.getByRole('button', { name: 'إغلاق' }).click();
    const devices = page.locator('tui-dialog').getByTestId(D.panel);
    await expect(devices.locator(`[data-testid="${D.row}"][data-mode="kiosk"]`)).toHaveCount(1);
    await expect(devices.locator(`[data-testid="${D.row}"][data-mode="kiosk"]`)).toContainText('جهاز الحضور الذاتي');
    expect(m.calls).toContain(`POST ${DEVICE_PATHS.kioskPairing(kioskId)}`);
    expect(m.calls).not.toContain(`DELETE ${DEVICE_PATHS.kioskPairing(kioskId)}`);
  });

  test('3. «إلغاء» ends the open code; a refused account says why', async ({ browser }) => {
    const m = createDeviceMock({ primaryHost, users: new Map([[kioskId, []]]), pairAfterReads: null });
    const page = await ownerPage(browser, m);
    await openDevices(page, kioskId);
    await page.getByTestId(P.open).click();
    await expect(page.getByTestId(P.dialog)).toHaveAttribute('data-state', 'open');
    await page.getByTestId(P.cancel).click();
    await expect(page.getByTestId(P.dialog)).toHaveCount(0);
    expect(m.calls).toContain(`DELETE ${DEVICE_PATHS.kioskPairing(kioskId)}`);

    // the account changed meanwhile (no longer kiosk-only): the API refuses, the dialog says so
    m.notKiosk.add(kioskId);
    await page.getByTestId(P.open).click();
    await expect(page.getByTestId(P.dialog)).toHaveAttribute('data-state', 'failed');
    await expect(page.getByTestId(P.dialog)).toContainText('يمكن ربط جهاز بحساب جهاز الحضور الذاتي فقط.');
    await page.getByTestId(P.cancel).click();
  });

  test('4. axe on the pairing dialog — Arabic and English, 1440 and 390', async ({ browser }) => {
    test.setTimeout(3 * 60_000);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const m = createDeviceMock({ primaryHost, users: new Map([[kioskId, [webRow('web:7')]]]), pairAfterReads: null });
      const page = await ownerPage(browser, m, viewport);
      for (const lang of ['ar', 'en'] as const) {
        await page.goto(`${center.url}/settings/center/users`);
        await switchLanguage(page, lang);
        await openDevices(page, kioskId);
        await settled(page);
        await axeAt(page, `a kiosk account's «الأجهزة» ${lang} ${viewport.width}`);
        await page.getByTestId(P.open).click();
        await expect(page.getByTestId(P.dialog)).toHaveAttribute('data-state', 'open');
        await settled(page);
        await page.screenshot({ path: `.tmp/qa/p8w/kiosk-pairing-${lang}-${viewport.width}.png` });
        await axeAt(page, `«ربط جهاز حضور ذاتي» ${lang} ${viewport.width}`);
        const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(sideways, 'no sideways scroll').toBeLessThanOrEqual(0);
        await page.getByTestId(P.cancel).click();
        await expect(page.getByTestId(P.dialog)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('tui-dialog').getByTestId(D.panel)).toHaveCount(0);
      }
      await page.goto(`${center.url}/settings/center/users`);
      await switchLanguage(page, 'ar');
      await page.context().close();
    }
  });
});

test.describe('B. the real pairing API (P8-A1)', () => {
  test('the dialog\'s code pairs a tablet through the app\'s pair call; the dialog says «تم ربط الجهاز»', async ({ browser }) => {
    const owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
    const probe = await owner.raw('GET', DEVICE_PATHS.user(kioskId));
    test.skip(probe.status() !== 200, 'the devices API is not merged yet (P8-A1): run part B once it is');
    await appsFor(api, center.tenantId, true);
    primaryHost = (await waitForBootApp(api, center.url, true)).primaryHost ?? '';
    const page = await ownerPage(browser, null);
    await openDevices(page, kioskId);
    await page.getByTestId(P.open).click();
    await expect(page.getByTestId(P.dialog)).toHaveAttribute('data-state', 'open');
    const code = (await page.getByTestId(P.code).innerText()).replace(/-/g, '');
    const qr = await decodeQr(page, page.getByTestId(P.qr));
    expect(qr).toBe(pairingUrl(primaryHost, code));
    // the tablet's app: the code from the QR, a device of its own
    const deviceId = randomUUID();
    const res = await owner.ctx.post(`${center.url}${MOBILE_PATHS.staff.pair}`, {
      headers: { [MOBILE_CLIENT_HEADER]: 'ECMS-App/1.0.0 (android 15; 100)', [DEVICE_HEADER]: deviceId },
      data: { code, device: { id: deviceId, platform: 'android', appVersion: '1.0.0', build: 100, osVersion: '15', label: 'Lenovo Tab M10' } },
    });
    expect(res.status(), await res.text()).toBe(200);
    await expect(page.getByTestId(P.dialog)).toHaveAttribute('data-state', 'paired', { timeout: 15_000 });
    await page.getByTestId(P.dialog).getByRole('button', { name: 'إغلاق' }).click();
    const kiosk = page.locator('tui-dialog').getByTestId(D.panel).locator(`[data-testid="${D.row}"][data-mode="kiosk"]`);
    await expect(kiosk).toHaveCount(1);
    await expect(kiosk).toContainText('Lenovo Tab M10');
    // the code was used: a second pair with it is refused
    const again = await owner.ctx.post(`${center.url}${MOBILE_PATHS.staff.pair}`, {
      headers: { [MOBILE_CLIENT_HEADER]: 'ECMS-App/1.0.0 (android 15; 100)', [DEVICE_HEADER]: randomUUID() },
      data: { code, device: { id: randomUUID(), platform: 'android', appVersion: '1.0.0', build: 100, osVersion: '15' } },
    });
    expect(again.status()).toBe(422);
    // the admin signs the tablet out (asked first): gone from the list
    await kiosk.getByTestId(D.revoke).click();
    await page.getByTestId(D.confirm).click();
    await expect(kiosk).toHaveCount(0);
    await owner.dispose();
  });
});
