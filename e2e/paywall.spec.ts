/**
 * «اشتراك المركز» billing_only — the minimal paywall shell (docs/SAAS-DESIGN.md §4.3; B2): on a fresh center that the
 * platform forces into `locked` (billing on, «فرض حالة»):
 *   0. a tab left open on the full app: its next API call answers 402, the boot is read again and the paywall takes
 *      over (the full shell, its stream and badges torn down);
 *   1. the owner, on any page (a deep link to the student list too), gets the paywall shell with the subscription page:
 *      no side menu, no notification stream, no badges, no LMS calls, no 402 at all, no console error; the language
 *      switch is local;
 *   2. the export stays open to the owner (API: @BillingAccess); a staff member signs in and reads «انتهى اشتراك
 *      المركز. تواصل مع مالك المركز.» with sign-out — again without a single 402 — and signs out;
 *   3. once the center is reactivated, the owner's tab goes back to the normal app when it becomes visible again.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4320 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/paywall.spec.ts
 */
import { expect, test } from '@playwright/test';
import { API, TID } from '@ecms/shared';
import { PlatformApi, signIn, watchAccess } from './helpers/access.js';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';

const STAFF = { name: 'منى السكرتيرة', phone: '01123456785', password: 'Staff#2026x' };
/** what the paywall must never start (the full shell's polling and streams) */
const SHELL_CALLS = /\/api\/(notifications|lms|dashboard|onboarding)\b/;

/** billing back off once the spec is done (the other suites run with it off) */
let restoreBilling: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restoreBilling?.();
  restoreBilling = null;
});

test('billing_only: the owner gets the paywall and the subscription page, staff get the message; no 402 burst', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const watch = watchAccess(page.context());

  const { center, platform } = await test.step('platform admin creates a center (a standard trial)', async () => {
    const auth = await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    const c = await createCenter(page, ENV.platformUrl, uniqueCenter());
    return { center: c, platform: new PlatformApi(page.request, ENV.platformUrl, auth.accessToken) };
  });

  const ownerAuth = await test.step('the owner signs in; a secretary account (API)', async () => {
    const auth = await loginAs(page, center.url, center.ownerPhone, center.ownerPassword);
    const owner = ApiSession.fromLogin(page, center.url, auth);
    const role = (await owner.search<{ key: string }>('role', { domain: ['key', '=', 'secretary'], fields: ['key'], limit: 1 })).records[0]!;
    await owner.post('/api/users', { name: STAFF.name, phone: STAFF.phone, password: STAFF.password, roleIds: [role.id] });
    return auth;
  });

  const tenantId = await test.step('the platform locks the center (billing_only)', async () => {
    const id = await platform.tenantId(center.slug);
    restoreBilling = await platform.enableBilling();
    await platform.forceState(id, 'locked');
    return id;
  });

  await test.step('a tab left open on the full app: its next call answers 402, the boot is read again, the paywall takes over', async () => {
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible(); // signed in above, the full shell (the boot said full)
    watch.reset();
    // a client-side navigation (no page load): the student list asks the API, which now answers 402 billing_only
    await page.evaluate(() => {
      history.pushState(null, '', '/m/student');
      dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await expect(page).toHaveURL(/\/subscription$/);
    await expect(page.getByTestId(TID.subscription.paywall)).toBeVisible();
    await expect(page.getByTestId(TID.subscription.page)).toBeVisible();
    await expect(page.getByTestId(TID.shell.sidebar)).toHaveCount(0);
    expect(watch.gated.length).toBeGreaterThan(0); // the refused call(s) of the full app
    expect(watch.api).toContain(`GET ${API.boot}`); // read again
    // the browser logs each refused request («Failed to load resource … 402»); nothing else, no crash
    expect(watch.errors.filter((e) => !/status of 402/.test(e))).toEqual([]);
    // the full shell is gone with its stream, badges and LMS calls: no more 402
    watch.reset();
    await page.waitForTimeout(1_500);
    expect(watch.gated).toEqual([]);
    expect(watch.api.filter((k) => SHELL_CALLS.test(k))).toEqual([]);
  });

  await test.step('the owner: any page → the paywall with the subscription page, nothing else running', async () => {
    watch.reset();
    await page.goto(`${center.url}/m/student`);
    await expect(page).toHaveURL(/\/subscription$/);
    await expect(page.getByTestId(TID.subscription.paywall)).toBeVisible();
    await expect(page.getByTestId(TID.subscription.page)).toBeVisible();
    await expect(page.getByTestId(TID.shell.sidebar)).toHaveCount(0);
    await expect(page.locator('[data-paywall=member]')).toHaveCount(0);
    await page.waitForTimeout(1_500); // a burst would have happened by now
    expect(watch.gated).toEqual([]);
    expect(watch.errors).toEqual([]);
    expect(watch.api.filter((k) => SHELL_CALLS.test(k))).toEqual([]);
    expect(watch.api).toContain(`GET ${API.saas.subscription}`);
  });

  await test.step('the language switch is local (no settings call)', async () => {
    watch.reset();
    await page.getByTestId(TID.subscription.paywall).getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.getByTestId(TID.subscription.paywall).getByRole('button', { name: 'العربية' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(watch.api.filter((k) => k.includes('/api/settings'))).toEqual([]);
  });

  await test.step('the owner may still export (API); anything else is 402', async () => {
    const headers = { Authorization: `Bearer ${ownerAuth.accessToken}` };
    const exp = await page.request.post(center.url + API.export('student'), { headers, data: { fields: ['code', 'nameAr'], format: 'csv' } });
    expect(exp.status()).toBe(200);
    const search = await page.request.post(center.url + API.search('student'), { headers, data: { limit: 1 } });
    expect(search.status()).toBe(402);
    expect(((await search.json()) as { code: string }).code).toBe('subscription_billing_only');
  });

  await test.step('a staff member: the message and sign-out, not a single 402', async () => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const w = watchAccess(ctx);
    const staff = await ctx.newPage();
    await signIn(staff, center.url, STAFF.phone, STAFF.password);
    await expect(staff).toHaveURL(/\/subscription$/);
    const message = staff.locator('[data-paywall=member]');
    await expect(message).toBeVisible();
    await expect(message).toContainText('انتهى اشتراك المركز.');
    await expect(message).toContainText('تواصل مع مالك المركز.');
    await expect(staff.getByTestId(TID.subscription.page)).toHaveCount(0);
    // a phone: no horizontal scroll
    await staff.setViewportSize({ width: 390, height: 780 });
    await expect(message).toBeVisible();
    expect(await staff.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await staff.waitForTimeout(1_000);
    expect(w.gated).toEqual([]);
    expect(w.errors).toEqual([]);
    // only the boot, the sign-in and the logo: the page is never built for them
    expect(w.api.filter((k) => !/^(GET \/api\/boot|POST \/api\/auth\/(login|refresh)|GET \/api\/public\/center-logo)$/.test(k))).toEqual([]);
    await message.getByRole('button', { name: 'تسجيل الخروج' }).click();
    await expect(staff).toHaveURL(/\/login(\?|$)/);
    expect(w.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('reactivated: the owner\'s tab goes back to the normal app when it is visible again', async () => {
    await platform.forceState(tenantId, 'active');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect(page.getByTestId(TID.subscription.paywall)).toHaveCount(0);
    expect(watch.gated).toEqual([]);
    expect(watch.errors).toEqual([]);
  });
});
