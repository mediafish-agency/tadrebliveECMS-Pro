/**
 * The console's «التطبيقات» and what it switches on — Phase 8, P8-W (docs/PHASE8-APPS-PLAN.md D12, §2.7, §2.10), against
 * the real API (the platform settings `apps` and `app_release`), on a fresh center:
 *  1. Settings → «التطبيقات»: a center added to the list is saved (push and the directory kept); the release card refuses
 *     a malformed version, a minimum above the latest and a link to another store, then saves a valid release;
 *  2. the center listed: its boot carries `app` and `primaryHost`; Settings → «تطبيق المحمول» shows the poster QR
 *     (`https://<primary host>/app`) and «طباعة الملصق» lays out one A4 page; `/app` shows how to add the center
 *     (no store link published: «قريبًا على Google Play وApp Store»); `/app/pair#c=…` takes the code out of the address bar;
 *  3. taking the center off asks first; then the center has no «تطبيق المحمول» and `/app` says «قريبًا» again;
 *  4. axe (serious / critical: none) on the console section, the center section, `/app` and `/app/pair` — Arabic and
 *     English, 1440 and 390; no sideways scroll at 390.
 * Everything it changes is put back (`apps`, `app_release`).
 *   E2E_PLATFORM_URL=http://ecms.localhost:4445 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/admin-apps.spec.ts
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, APP_WEB_TID, TID, type AppReleaseSetting, type AppsPlatformSetting } from '@ecms/shared';
import { freshPage, getPlatformSetting, ownerApi, provisionCenter, setPlatformSetting, target, type Api, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import { appsFor, axeAt, readApps, restoreApps, settled, signInUi, versionStandIn, waitForBootApp } from './helpers/app-web.js';
import { switchLanguage } from './helpers/auth.js';
import { decodeQr } from './helpers/qr.js';

test.describe.configure({ mode: 'serial' });

const A = APP_WEB_TID.consoleApps;
const C = APP_WEB_TID.centerApp;
const L = APP_WEB_TID.appLanding;
const PLAY = 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app';
let t: Target;
let api: Api;
let center: DoorCenter;
let appsBefore: AppsPlatformSetting | null = null;
let releaseBefore: AppReleaseSetting | null = null;
let primaryHost = '';
const watches: Watch[] = [];

async function page(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const { page: p, ctx, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  await versionStandIn(ctx, api, center.url);
  return p;
}

async function consolePage(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const p = await page(browser, viewport);
  await signInUi(p, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
  return p;
}

async function centerPage(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const p = await page(browser, viewport);
  await signInUi(p, center.url, center.ownerPhone, center.ownerPassword);
  return p;
}

/** A release field: cleared, then typed like a person. */
async function typeField(p: Page, testId: string, value: string): Promise<void> {
  const input = p.getByTestId(testId);
  await input.fill('');
  if (value) await input.pressSequentially(value);
  await input.blur();
}

test.beforeAll(async ({}, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  center = await provisionCenter(api, { nameAr: 'مركز تطبيق الاختبار', platform: t.platformUrl });
  appsBefore = await readApps(api);
  releaseBefore = await getPlatformSetting<AppReleaseSetting>(api, 'app_release');
});

test.afterAll(async () => {
  await restoreApps(api, appsBefore);
  if (releaseBefore) await setPlatformSetting<AppReleaseSetting>(api, 'app_release', () => releaseBefore!).catch(() => undefined);
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test('1. Settings → «التطبيقات»: the center added; the release card checks each field, then saves', async ({ browser }) => {
  const p = await consolePage(browser);
  await p.goto(`${t.consoleUrl}/settings/apps`);
  const section = p.getByTestId(A.section);
  await expect(section).toBeVisible();
  await expect(p.getByTestId(TID.admin.settingsTab('apps'))).toHaveAttribute('aria-current', 'page');

  const add = section.getByTestId(A.add);
  await add.click();
  await add.pressSequentially(center.slug.slice(0, 8));
  await p.getByRole('option').filter({ hasText: center.nameAr }).first().click();
  await expect(section.getByTestId(A.mobileCenters).locator(`[data-tenant="${center.tenantId}"]`)).toBeVisible();
  const saved = p.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('apps'));
  await p.getByTestId(A.save).click();
  expect((await saved).status()).toBe(200);
  const apps = await readApps(api);
  expect(apps.mobile.tenantIds).toContain(center.tenantId);
  expect(apps.push).toBe(appsBefore!.push);
  expect(apps.directory).toBe(appsBefore!.directory);

  // versions: each field says what is wrong; nothing is sent until it is right
  const android = A.release('android');
  await typeField(p, `${android}-latest`, '1.2');
  await expect(p.getByTestId(android)).toContainText('اكتب رقم الإصدار بالصيغة 1.2.0');
  await typeField(p, `${android}-latest`, '1.2.0');
  await typeField(p, `${android}-min`, '1.3.0');
  await expect(p.getByTestId(android)).toContainText('الحد الأدنى أعلى من أحدث إصدار.');
  await typeField(p, `${android}-min`, '1.0.0');
  await typeField(p, `${android}-storeUrl`, 'https://apps.apple.com/app/x');
  await expect(p.getByTestId(android)).toContainText('يجب أن يكون الرابط على متجر هذا النظام (https).');
  let puts = 0;
  p.on('request', (r) => { if (r.method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('app_release')) puts++; });
  await p.getByTestId(A.releaseSave).click();
  await p.waitForTimeout(500);
  expect(puts).toBe(0);
  await typeField(p, `${android}-storeUrl`, PLAY);
  const savedRelease = p.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('app_release'));
  await p.getByTestId(A.releaseSave).click();
  expect((await savedRelease).status()).toBe(200);
  const release = await getPlatformSetting<AppReleaseSetting>(api, 'app_release');
  expect(release.android).toEqual({ latest: '1.2.0', min: '1.0.0', soft: null, storeUrl: PLAY });
  expect(release.ios).toEqual(releaseBefore!.ios);
  // no store link while this suite checks «قريبًا» below: put the release back
  await setPlatformSetting<AppReleaseSetting>(api, 'app_release', () => releaseBefore!);
  await p.context().close();
});

test('2. the center listed: «تطبيق المحمول» (the poster QR and its A4 print), `/app`, `/app/pair`', async ({ browser }) => {
  await appsFor(api, center.tenantId, true); // (test 1 listed it; a run of this test alone too)
  primaryHost = (await waitForBootApp(api, center.url, true)).primaryHost ?? '';
  expect(primaryHost).toBe(new URL(center.url).hostname);
  const p = await centerPage(browser);
  await p.goto(`${center.url}/settings/center/app`);
  const section = p.getByTestId(C.section);
  await expect(section).toBeVisible();
  await expect(section).toContainText(primaryHost);
  expect(await decodeQr(p, p.getByTestId(C.poster).locator('img'))).toBe(`https://${primaryHost}/app`);
  await p.getByTestId(C.print).click();
  const poster = p.locator('section.ecms-app-poster');
  await expect(poster).toHaveCount(1);
  await expect(poster).toContainText('مركز تطبيق الاختبار');
  await expect(poster).toContainText(primaryHost);
  await p.emulateMedia({ media: 'print' });
  await expect(poster).toBeVisible();
  await expect(p.locator('ecms-mobile-app-section')).toBeHidden();
  await p.emulateMedia({ media: 'screen' });

  // `/app`: how to add the center; no store link published yet
  await p.goto(`${center.url}/app`);
  const landing = p.getByTestId(L.page);
  await expect(landing).toHaveAttribute('data-app', 'on');
  await expect(p.getByTestId(L.soon)).toContainText('قريبًا على Google Play');
  await expect(landing).toContainText(primaryHost);
  await expect(p.getByRole('link', { name: 'فتح المركز في التطبيق' })).toHaveAttribute('href', `ecmspro://center?h=${encodeURIComponent(primaryHost)}`);
  await expect(p.getByTestId(L.staff)).toHaveAttribute('href', '/');

  // `/app/pair#c=…` (a phone's camera on the pairing QR): the code leaves the address bar
  await p.goto(`${center.url}/app/pair#c=ABCD2EFGH3JKMN4P`);
  await expect(p.getByTestId(L.pair)).toContainText('افتح هذا الرمز من تطبيق ECMS Pro على الجهاز اللوحي.');
  await expect.poll(() => new URL(p.url()).hash).toBe('');
  await expect(p.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await p.context().close();
});

test('3. axe: the console section, «تطبيق المحمول», `/app` and `/app/pair` — Arabic and English, 1440 and 390', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  await appsFor(api, center.tenantId, true);
  await waitForBootApp(api, center.url, true);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const sideways = async (p: Page, label: string) =>
      expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${label}: no sideways scroll`).toBeLessThanOrEqual(0);
    const cp = await consolePage(browser, viewport);
    const sp = await centerPage(browser, viewport);
    const pub = await page(browser, viewport);
    for (const lang of ['ar', 'en'] as const) {
      await cp.goto(`${t.consoleUrl}/settings/apps`);
      await switchLanguage(cp, lang);
      await expect(cp.getByTestId(A.section)).toBeVisible();
      await settled(cp);
      await cp.screenshot({ path: `.tmp/qa/p8w/console-apps-${lang}-${viewport.width}.png`, fullPage: true });
      await axeAt(cp, `console «التطبيقات» ${lang} ${viewport.width}`);
      await sideways(cp, 'console');

      await sp.goto(`${center.url}/settings/center/app`);
      await switchLanguage(sp, lang);
      await expect(sp.getByTestId(C.section)).toBeVisible();
      await settled(sp);
      await sp.screenshot({ path: `.tmp/qa/p8w/center-app-${lang}-${viewport.width}.png`, fullPage: true });
      await axeAt(sp, `«تطبيق المحمول» ${lang} ${viewport.width}`);
      await sideways(sp, 'center section');

      await pub.goto(`${center.url}/app`);
      await expect(pub.getByTestId(L.page)).toBeVisible();
      if ((await pub.locator('html').getAttribute('lang'))?.startsWith(lang === 'ar' ? 'en' : 'ar')) {
        await pub.getByRole('button', { name: lang === 'ar' ? 'العربية' : 'English' }).click();
      }
      await expect(pub.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await settled(pub);
      await pub.screenshot({ path: `.tmp/qa/p8w/app-landing-${lang}-${viewport.width}.png`, fullPage: true });
      await axeAt(pub, `/app ${lang} ${viewport.width}`);
      await sideways(pub, '/app');
      await pub.goto(`${center.url}/app/pair`);
      await expect(pub.getByTestId(L.pair)).toBeVisible();
      await settled(pub);
      await pub.screenshot({ path: `.tmp/qa/p8w/app-pair-${lang}-${viewport.width}.png`, fullPage: true });
      await axeAt(pub, `/app/pair ${lang} ${viewport.width}`);
      await sideways(pub, '/app/pair');
    }
    for (const p of [cp, sp]) await switchLanguage(p, 'ar');
    for (const p of [cp, sp, pub]) await p.context().close();
  }
});

test('4. taking the center off asks first; then no «تطبيق المحمول», and `/app` says «قريبًا»', async ({ browser }) => {
  await appsFor(api, center.tenantId, true);
  const p = await consolePage(browser);
  await p.goto(`${t.consoleUrl}/settings/apps`);
  const section = p.getByTestId(A.section);
  await section.getByTestId(A.mobileCenters).locator(`[data-tenant="${center.tenantId}"] button`).click();
  await p.getByTestId(A.save).click();
  await expect(p.getByTestId(A.confirm)).toBeVisible();
  await expect(p.locator('tui-dialog')).toContainText('هل تريد إلغاء إتاحة التطبيق؟');
  const saved = p.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('apps'));
  await p.getByTestId(A.confirm).click();
  expect((await saved).status()).toBe(200);
  expect((await readApps(api)).mobile.tenantIds).not.toContain(center.tenantId);
  await p.context().close();

  await waitForBootApp(api, center.url, false);
  const sp = await centerPage(browser);
  await sp.goto(`${center.url}/settings/center/app`);
  await expect(sp.getByTestId('settings-tab-identity')).toBeVisible();
  await expect(sp.getByTestId('settings-tab-app')).toHaveCount(0);
  await expect(sp.getByTestId(C.section)).toHaveCount(0);
  await sp.goto(`${center.url}/app`);
  await expect(sp.getByTestId(L.page)).toHaveAttribute('data-app', 'off');
  await expect(sp.getByTestId(L.soon)).toBeVisible();
  await sp.context().close();
});
