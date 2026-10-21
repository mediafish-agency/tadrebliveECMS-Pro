/**
 * «نسيت كلمة المرور؟» of a center OWNER, end to end (@ecms/shared owner-reset.ts), against e2e/helpers/billing-stack.sh
 * (API + ng serve + the fake Odoo; OTP_DELIVERY=log, so the API posts every code to the fake's /__otp, read here):
 *  A. Arabic, 1440 px: the sign-in page's «نسيت كلمة المرور؟» and the staff line → /admin/forgot-password (the
 *     number typed in the sign-in field carried over) → «إرسال الرمز» → the generic «إذا كان هذا الرقم لمالك هذا
 *     المركز…» → the code from /__otp in the six boxes (one autocomplete="one-time-code" field, LTR) → the new password
 *     twice → the sign-in page says «تم تغيير كلمة المرور…» with the number filled in → the old password is refused, the
 *     new one signs in; the owner's earlier signed-in tab is signed out. An unknown number gets the same line and no code.
 *  B. English, a 390 px phone: a guessable password and a mismatch are refused in the page, a wrong code shows the
 *     tries left, the right code changes the password; no horizontal overflow.
 * 0 console errors throughout. Run:
 *   E2E_PLATFORM_URL=http://ecms.localhost:4399 E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:3499 npx playwright test --project=chromium e2e/owner-password-reset.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type CreateTenantResponse, type ProvisionStatus } from '@ecms/shared';
import { PlatformApi, watchAccess, type AccessWatch } from './helpers/access.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';
import { bidiFree, pathIs } from './helpers/ui.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const OLD_PASSWORD = 'Owner#2026x';

interface FakeOtp {
  at: string;
  phone: string;
  code: string;
  purpose: string;
}

interface Center {
  slug: string;
  url: string;
  /** local 01… */
  phone: string;
  e164: string;
}

/** Every password-reset code the fake Odoo got for a number (oldest first). */
async function codesFor(e164: string): Promise<FakeOtp[]> {
  const res = await fetch(`${ODOO}/__otp`);
  expect(res.ok, 'fake Odoo /__otp').toBe(true);
  return ((await res.json()) as FakeOtp[]).filter((d) => d.phone === e164 && d.purpose === 'password_reset');
}

/** The newest code for a number once there are `count` of them. */
async function nthCode(e164: string, count: number): Promise<string> {
  await expect.poll(async () => (await codesFor(e164)).length, { message: `password-reset code #${count} for ${e164}`, timeout: 15_000 }).toBe(count);
  return (await codesFor(e164)).at(-1)!.code;
}

async function createCenter(platform: PlatformApi, slug: string, phone: string): Promise<Center> {
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز الأمل ${slug.slice(-4)}`, ownerName: 'أ. محمد العلا', ownerPhone: phone, ownerPassword: OLD_PASSWORD, subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { slug, url: centerUrl(slug), phone, e164: `+2${phone}` };
}

async function open(browser: Browser, width: number): Promise<{ ctx: BrowserContext; page: Page; watch: AccessWatch }> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width, height: width < 600 ? 844 : 900 } });
  const watch = watchAccess(ctx);
  return { ctx, page: await ctx.newPage(), watch };
}

/**
 * Console errors that are not the browser's own line for a request the test makes fail on purpose (the old password's
 * 401, the wrong code's 422, the ended session's refresh 401): every script error, every other failed request.
 */
const unexpected = (errors: string[], statuses: number[]) =>
  errors.filter((e) => !statuses.some((s) => e.includes(`Failed to load resource: the server responded with a status of ${s}`)));

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const text = async (page: Page, testId: string) => bidiFree(await page.getByTestId(testId).textContent());

/** Step 2's fields: the code (one real input under the boxes), the new password twice. */
async function fillConfirm(page: Page, code: string, password: string, password2 = password): Promise<void> {
  await page.getByTestId(TID.forgot.code).fill(code);
  await page.getByTestId(TID.forgot.password).fill(password);
  await page.getByTestId(TID.forgot.password2).fill(password2);
}

let center: Center;
let other: { phone: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (the fake Odoo of e2e/helpers/billing-stack.sh)');
  test.setTimeout(4 * 60_000);
  const { ctx, page } = await open(browser, 1440);
  const auth = await loginAs(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
  const platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
  const stamp = Date.now().toString(36);
  const phone = `012${String(Date.now() % 100_000_000).padStart(8, '0')}`;
  center = await createCenter(platform, `reset-${stamp}`, phone);
  other = { phone: `015${String((Date.now() + 7) % 100_000_000).padStart(8, '0')}` };
  await ctx.close();
});

test('A. Arabic, 1440: the link → the code → a new password; the old one and the old session are over', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { ctx, page, watch } = await open(browser, 1440);
  // the owner is signed in on another tab of another browser (its session must end)
  const before = await open(browser, 1440);
  await loginAs(before.page, `${center.url}/admin`, center.phone, OLD_PASSWORD);

  await page.goto(`${center.url}/admin/login`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const link = page.getByTestId(TID.login.forgot);
  await expect(link).toHaveText('نسيت كلمة المرور؟');
  await expect(page.locator('.forgot')).toContainText('إن لم تكن مالك المركز فاطلب كلمة مرور جديدة من إدارة المركز.');
  // a number typed in the sign-in field goes along
  await page.getByTestId(TID.login.login).fill(center.phone);
  await link.click();
  await expect(page).toHaveURL(/\/admin\/forgot-password\?phone=/);
  await expect(page.getByTestId(TID.forgot.page)).toHaveAttribute('data-step', 'request');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('نسيت كلمة المرور؟');
  const mobile = page.getByTestId(TID.forgot.mobile);
  await expect(mobile).toHaveValue(center.phone);
  await expect(mobile).toHaveAttribute('dir', 'ltr');
  await expect(page.getByLabel('رقم المحمول')).toBeVisible();

  // an unknown number: the same line, no code
  await mobile.fill(other.phone);
  await page.getByTestId(TID.forgot.send).click();
  await expect(page.getByTestId(TID.forgot.sent)).toContainText('إذا كان هذا الرقم لمالك هذا المركز فسيصلك رمز التحقق خلال دقيقة.');
  await expect(page.getByTestId(TID.forgot.resend)).toHaveAttribute('data-resend', 'wait');
  await page.getByTestId(TID.forgot.changeNumber).click();
  await expect(page.getByTestId(TID.forgot.page)).toHaveAttribute('data-step', 'request');

  // the owner's number
  await mobile.fill(center.phone);
  const req = page.waitForResponse((r) => pathIs(r.url(), API.auth.passwordReset.request));
  await page.getByTestId(TID.forgot.send).click();
  expect((await req).status()).toBe(200);
  await expect(page.getByTestId(TID.forgot.sent)).toContainText('إذا كان هذا الرقم لمالك هذا المركز فسيصلك رمز التحقق خلال دقيقة.');
  expect(await text(page, TID.forgot.sent)).toContain(`${center.phone.slice(0, 3)} ${center.phone.slice(3, 7)} ${center.phone.slice(7)}`);
  const code = await nthCode(center.e164, 1);
  expect(await codesFor(`+2${other.phone}`)).toHaveLength(0);

  const field = page.getByTestId(TID.forgot.code);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(field).toHaveAttribute('dir', 'ltr');
  await expect(field).toHaveAttribute('aria-label', 'رمز التحقق');
  // the two passwords must match (checked in the page, nothing sent)
  await fillConfirm(page, code, 'Sahara#Wind-2026', 'Sahara#Wind-2027');
  await page.getByTestId(TID.forgot.confirm).click();
  await expect(page.getByText('كلمتا المرور غير متطابقتين')).toBeVisible();
  await page.getByTestId(TID.forgot.password2).fill('Sahara#Wind-2026');
  const conf = page.waitForResponse((r) => pathIs(r.url(), API.auth.passwordReset.confirm));
  await page.getByTestId(TID.forgot.confirm).click();
  expect((await conf).status()).toBe(200);

  // back on the sign-in page: the success line, the number filled in
  await expect(page).toHaveURL(/\/admin\/login\?reset=1/);
  await expect(page.getByTestId(TID.forgot.done)).toHaveText('تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.');
  await expect(page.getByTestId(TID.login.login)).toHaveValue(center.phone);
  await page.screenshot({ path: 'test-results/owner-reset-ar-1440.png' });
  // the old password no longer works
  await page.getByTestId(TID.login.password).fill(OLD_PASSWORD);
  const bad = page.waitForResponse((r) => pathIs(r.url(), API.auth.login));
  await page.getByTestId(TID.login.submit).click();
  expect((await bad).status()).toBe(401);
  await expect(page.getByTestId(TID.login.error)).toBeVisible();
  // the new one does
  await page.getByTestId(TID.login.password).fill('Sahara#Wind-2026');
  await page.getByTestId(TID.login.submit).click();
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();

  // the other browser's session is over: its next refresh is refused and it lands on the sign-in page
  await before.page.reload();
  await expect(before.page).toHaveURL(/\/login/);
  expect(unexpected(before.watch.errors, [401]), 'console errors (the old session)').toEqual([]);
  await before.ctx.close();

  expect(unexpected(watch.errors, [401]), 'console errors').toEqual([]);
  await ctx.close();
});

test('B. English, 390: the password rule, a wrong code (tries left), then the right one', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { ctx, page, watch } = await open(browser, 390);
  await page.goto(`${center.url}/admin/forgot-password`);
  await switchLanguage(page, 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Forgot your password?');
  await expect(page.locator('.forgot')).toContainText("Not the center owner? Ask the center's management for a new password.");
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({ path: 'test-results/owner-reset-en-390-step1.png' });

  // a malformed number is refused in the page
  await page.getByTestId(TID.forgot.mobile).fill('0123');
  await page.getByTestId(TID.forgot.send).click();
  await expect(page.getByTestId(TID.forgot.page)).toHaveAttribute('data-step', 'request');
  // A's request for this number is under a minute old: the 60 s between two requests
  const last = Date.parse((await codesFor(center.e164)).at(-1)!.at);
  const wait = last + 61_000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.getByTestId(TID.forgot.mobile).fill(center.phone);
  await page.getByTestId(TID.forgot.send).click();
  await expect(page.getByTestId(TID.forgot.sent)).toContainText("If this number belongs to this center's owner, a verification code will reach it within a minute.");
  const code = await nthCode(center.e164, 2);
  expect(await noOverflow(page)).toBe(true);

  // easy to guess: refused in the page
  await fillConfirm(page, code, '12345678');
  await page.getByTestId(TID.forgot.confirm).click();
  await expect(page.getByText('This password is easy to guess. Add more letters or digits.')).toBeVisible();
  // a wrong code: the fixed message and the tries left; the boxes are emptied
  const wrong = code === '000000' ? '111111' : '000000';
  await fillConfirm(page, wrong, 'Delta#Breeze-2026');
  const r1 = page.waitForResponse((r) => pathIs(r.url(), API.auth.passwordReset.confirm));
  await page.getByTestId(TID.forgot.confirm).click();
  expect((await r1).status()).toBe(422);
  await expect(page.getByTestId(TID.forgot.error)).toContainText('The verification code is wrong or has expired.');
  await expect(page.getByTestId(TID.forgot.error)).toContainText('Tries left: 4');
  await expect(page.getByTestId(TID.forgot.code)).toHaveValue('');
  await page.screenshot({ path: 'test-results/owner-reset-en-390-step2.png', fullPage: true });
  expect(await noOverflow(page)).toBe(true);
  // the right one
  await page.getByTestId(TID.forgot.code).fill(code);
  const r2 = page.waitForResponse((r) => pathIs(r.url(), API.auth.passwordReset.confirm));
  await page.getByTestId(TID.forgot.confirm).click();
  expect((await r2).status()).toBe(200);
  await expect(page.getByTestId(TID.forgot.done)).toHaveText('Your password was changed. Sign in with your new password.');
  await page.getByTestId(TID.login.password).fill('Delta#Breeze-2026');
  await page.getByTestId(TID.login.submit).click();
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();

  expect(unexpected(watch.errors, [422]), 'console errors').toEqual([]);
  await ctx.close();
});
