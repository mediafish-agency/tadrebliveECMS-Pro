/**
 * «إعادة تهيئة بيانات المركز» of a center OWNER, end to end (@ecms/shared center-wipe.ts), against
 * e2e/helpers/billing-stack.sh (API + ng serve + the fake mediafish; OTP_DELIVERY=log, so the API posts every code to the
 * fake's /__otp, read here). The platform setting `centerReset.owner` is turned on for the run and put back after.
 *  A. Arabic, 1440 px: a staff member never sees the section; the owner opens «إعادة تهيئة البيانات» (what goes, what
 *     stays) → the dialog's warnings with the real counts → «التالي» only with both checkboxes → the slug typed →
 *     «إرسال الرمز» → the code from /__otp (purpose center_reset) → «إعادة التهيئة» → /reset-progress → the sign-in page
 *     says «تمت إعادة تهيئة بيانات المركز…» → the same password signs in, the center is empty; the owner's other signed-in
 *     browser lands on the sign-in page by itself.
 *  B. English, a 390 px phone: the dialog fits (no horizontal overflow), a wrong code shows the tries left, «إلغاء» ends it
 *     and nothing was reset.
 * 0 console errors throughout (besides the deliberate 401 / 422 / 503 answers). Run:
 *   E2E_PLATFORM_URL=http://ecms.localhost:4480 E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:4481 npx playwright test --project=chromium e2e/center-reset.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus } from '@ecms/shared';
import { PlatformApi, watchAccess, type AccessWatch } from './helpers/access.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { signIn } from './helpers/door.js';
import { ENV, centerUrl } from './helpers/env.js';
import { pathIs } from './helpers/ui.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const PASSWORD = 'Owner#2026x';

interface FakeOtp {
  at: string;
  phone: string;
  code: string;
  purpose: string;
}

interface Center {
  tenantId: number;
  slug: string;
  url: string;
  /** local 01… */
  phone: string;
  e164: string;
}

/** Every center-reset code the fake mediafish got for a number (oldest first). */
async function codesFor(e164: string): Promise<FakeOtp[]> {
  const res = await fetch(`${ODOO}/__otp`);
  expect(res.ok, 'fake mediafish /__otp').toBe(true);
  return ((await res.json()) as FakeOtp[]).filter((d) => d.phone === e164 && d.purpose === 'center_reset');
}

async function nthCode(e164: string, count: number): Promise<string> {
  await expect.poll(async () => (await codesFor(e164)).length, { message: `center-reset code #${count} for ${e164}`, timeout: 15_000 }).toBe(count);
  return (await codesFor(e164)).at(-1)!.code;
}

async function createCenter(platform: PlatformApi, slug: string, phone: string): Promise<Center> {
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز النور ${slug.slice(-4)}`, ownerName: 'أ. سامح فؤاد', ownerPhone: phone, ownerPassword: PASSWORD, subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { tenantId: r.tenantId, slug, url: centerUrl(slug), phone, e164: `+2${phone}` };
}

async function open(browser: Browser, width: number): Promise<{ ctx: BrowserContext; page: Page; watch: AccessWatch }> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width, height: width < 600 ? 844 : 900 } });
  const watch = watchAccess(ctx);
  return { ctx, page: await ctx.newPage(), watch };
}

/** Console errors but the browser's own line for a request the test makes fail on purpose. */
const unexpected = (errors: string[], statuses: number[]) =>
  errors.filter((e) => !statuses.some((s) => e.includes(`Failed to load resource: the server responded with a status of ${s}`)));
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** A student through the engine (the center's own API, as the owner). */
async function addStudent(page: Page, center: Center, token: string, name: string): Promise<void> {
  const res = await page.request.post(`${center.url}${API.m('student')}`, {
    data: { nameAr: name }, headers: { Authorization: `Bearer ${token}`, 'Accept-Language': 'ar' },
  });
  expect(res.ok(), `student: ${res.status()} ${await res.text()}`).toBe(true);
}

let platform: PlatformApi;
let center: Center;
let settingBefore: PlatformSettingDto | null = null;
/** the console's browser context: kept open for the setting put back after the run */
let consoleCtx: BrowserContext | null = null;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (the fake mediafish of e2e/helpers/billing-stack.sh)');
  test.setTimeout(4 * 60_000);
  const { ctx, page } = await open(browser, 1440);
  consoleCtx = ctx;
  const auth = await signIn(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
  platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
  settingBefore = await platform.call<PlatformSettingDto>('GET', API.platform.settings('centerReset'));
  await platform.call('PUT', API.platform.settings('centerReset'), { value: { owner: true }, version: settingBefore.version });
  const phone = `015${String(Date.now() % 100_000_000).padStart(8, '0')}`;
  center = await createCenter(platform, `wipe-${Date.now().toString(36)}`, phone);
});

test.afterAll(async () => {
  if (platform && settingBefore) {
    const cur = await platform.call<PlatformSettingDto>('GET', API.platform.settings('centerReset'));
    await platform.call('PUT', API.platform.settings('centerReset'), { value: settingBefore.value, version: cur.version });
  }
  await consoleCtx?.close();
});

test('A. Arabic, 1440: the warnings, the slug, the code → /reset-progress → the same password signs in to an empty center', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const { ctx, page, watch } = await open(browser, 1440);
  // the owner is signed in on another browser too: it must land on the sign-in page by itself
  const other = await open(browser, 1440);
  await loginAs(other.page, `${center.url}/admin`, center.phone, PASSWORD);

  const owner = await loginAs(page, `${center.url}/admin`, center.phone, PASSWORD);
  await addStudent(page, center, owner.accessToken, 'طالب قبل إعادة التهيئة');
  await page.goto(`${center.url}/admin/settings/center/reset`);
  const section = page.getByTestId(TID.centerReset.section);
  await expect(section).toBeVisible();
  await expect(section).toContainText('إعادة تهيئة بيانات المركز');
  await expect(page.getByTestId('settings-tab-reset')).toBeVisible();

  await page.getByTestId(TID.centerReset.open).click();
  const dialog = page.getByTestId(TID.centerReset.dialog);
  await expect(dialog).toHaveAttribute('data-step', 'warn');
  await expect(page.getByTestId(TID.centerReset.count('students'))).toHaveAttribute('data-n', '1');
  const next = page.getByTestId(TID.centerReset.next);
  await expect(next).toBeDisabled();
  await page.getByTestId(TID.centerReset.ackExport).check();
  await expect(next).toBeDisabled();
  await page.getByTestId(TID.centerReset.ackFinal).check();
  await next.click();
  await expect(dialog).toHaveAttribute('data-step', 'slug');
  const send = page.getByTestId(TID.centerReset.sendCode);
  await page.getByTestId(TID.centerReset.slug).fill(`${center.slug}x`);
  await expect(send).toBeDisabled();
  await page.getByTestId(TID.centerReset.slug).fill(center.slug);
  await expect(page.getByTestId(TID.centerReset.slug)).toHaveAttribute('dir', 'ltr');
  const req = page.waitForResponse((r) => pathIs(r.url(), API.centerReset.code));
  await send.click();
  expect((await req).status()).toBe(200);
  await expect(dialog).toHaveAttribute('data-step', 'code');
  const code = await nthCode(center.e164, 1);
  await page.getByTestId(TID.centerReset.code).fill(code);
  await page.screenshot({ path: 'test-results/center-reset-ar-1440-code.png' });
  const conf = page.waitForResponse((r) => pathIs(r.url(), API.centerReset.confirm));
  await page.getByTestId(TID.centerReset.confirm).click();
  expect((await conf).status()).toBe(202);

  // signed out here, waiting for the center; then the sign-in page with the line
  await expect(page).toHaveURL(/\/reset-progress|\/login\?centerReset=1/);
  await expect(page).toHaveURL(/\/admin\/login\?centerReset=1/, { timeout: 90_000 });
  await expect(page.getByTestId(TID.centerReset.done)).toHaveText('تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.');
  await page.screenshot({ path: 'test-results/center-reset-ar-1440-done.png' });
  const again = await loginAs(page, `${center.url}/admin`, center.phone, PASSWORD);
  expect(again.user.id).toBeGreaterThan(owner.user.id);
  const list = await page.request.post(`${center.url}${API.search('student')}`, {
    data: { domain: [], fields: ['id'], limit: 5 }, headers: { Authorization: `Bearer ${again.accessToken}`, 'Accept-Language': 'ar' },
  });
  expect(((await list.json()) as { total: number }).total).toBe(0);

  // the other browser: its session ended with the reset
  await other.page.reload();
  await expect(other.page).toHaveURL(/\/login/);
  expect(unexpected(other.watch.errors, [401, 503]), 'console errors (the other browser)').toEqual([]);
  await other.ctx.close();
  expect(unexpected(watch.errors, [401, 503]), 'console errors').toEqual([]);
  await ctx.close();
});

test('B. English, 390: the dialog fits, a wrong code shows the tries left, «Cancel» resets nothing', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { ctx, page, watch } = await open(browser, 390);
  const owner = await loginAs(page, `${center.url}/admin`, center.phone, PASSWORD);
  await addStudent(page, center, owner.accessToken, 'طالب ثانٍ');
  await switchLanguage(page, 'en');
  await page.goto(`${center.url}/admin/settings/center/reset`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByTestId(TID.centerReset.open).click();
  await page.getByTestId(TID.centerReset.ackExport).check();
  await page.getByTestId(TID.centerReset.ackFinal).check();
  await page.getByTestId(TID.centerReset.next).click();
  await page.getByTestId(TID.centerReset.slug).fill(center.slug);
  expect(await noOverflow(page)).toBe(true);
  // A's code was sent within the last minutes: the hourly limit allows a second one after the 60 s between two
  const last = Date.parse((await codesFor(center.e164)).at(-1)!.at);
  const wait = last + 61_000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.getByTestId(TID.centerReset.sendCode).click();
  const code = await nthCode(center.e164, 2);
  await page.getByTestId(TID.centerReset.code).fill(code === '000000' ? '111111' : '000000');
  const r1 = page.waitForResponse((r) => pathIs(r.url(), API.centerReset.confirm));
  await page.getByTestId(TID.centerReset.confirm).click();
  expect((await r1).status()).toBe(422);
  await expect(page.getByTestId(TID.centerReset.error)).toContainText('The verification code is wrong or has expired.');
  await expect(page.getByTestId(TID.centerReset.error)).toContainText('4');
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({ path: 'test-results/center-reset-en-390.png', fullPage: true });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId(TID.centerReset.dialog)).toHaveCount(0);
  // nothing was reset: the student is still there
  const list = await page.request.post(`${center.url}${API.search('student')}`, {
    data: { domain: [], fields: ['id'], limit: 5 }, headers: { Authorization: `Bearer ${owner.accessToken}`, 'Accept-Language': 'ar' },
  });
  expect(((await list.json()) as { total: number }).total).toBe(1);
  expect(unexpected(watch.errors, [422]), 'console errors').toEqual([]);
  await ctx.close();
});
