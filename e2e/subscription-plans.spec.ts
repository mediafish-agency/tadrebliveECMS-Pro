/**
 * Phase 10 «باقتان ومساحة إضافية» — the center owner's UI (W1; docs/PHASE10-PLANS-PLAN.md §3.6 flows 1–10) on the REAL
 * API (integration: B1's endpoints answer; until B1 landed W1 ran this on a Playwright stand-in). Each flow builds its
 * center the way production gets there (e2e/helpers/plans-world.ts: the console's create / «فرض حالة» / overrides, the
 * owner's own orders paid through the fake Fawry, a paid period moved to the 19th day of its month, a learning-storage filler):
 *   A. (AR, 1440 → EN, 390) a trial chooses its plan and packs: both plans with what they include, the Learning plan
 *      preselected, +2 packs → the live total and its lines, yearly, Basic warns that «التعلّم» stops at the trial's
 *      end; «الاستمرار إلى الدفع» sends {period, planCode, addons} and the method list shows the order's lines;
 *   B. (AR, 1440 → EN, 390) Basic → Learning mid-period: «Upgrade to the Learning plan» → the prorated quote (500 × the
 *      days left ÷ the month's days: EGP 200 for 12 of 30), +2 packs (EGP 320 for 12 of 30), the day moves (the period one
 *      day further: 409 change_quote_changed → the new quote shown) → confirm → the `change` order's method list; the
 *      period is a calendar month (review #4), so the figures follow today's date (e2e/helpers/period-math.ts);
 *   C. (AR, 1440) «زيادة المساحة» on the Learning plan: one more pack quoted (60 ج.م for 12 of 30), confirmed; the storage near full;
 *      the paid invoice's lines;
 *   D. (AR, 390) «تغيير الباقة عند التجديد»: one pack fewer warns that the files exceed the renewal's storage, saved →
 *      «المساحة الإضافية من التجديد في …: حزمة واحدة»; then Basic warns «يتوقف التعلّم…», saved → the note;
 *   E. (EN, 1440) a renewal paid early: «You can upgrade or add storage from {{date}}», no change offered;
 *   F. (AR, 1440) the grace («حسب الباقة» on): the shell's banner «يستمر التعلّم في باقتك حتى …» → «اختيار الباقة»
 *      opens the renewal choice;
 *   G. (AR, 1440 → EN, 390) «التعلّم» (C's center): the overview's meter with the packs and «زيادة المساحة» → the change
 *      dialog, the media page's warning; a PDF upload refused (409 learn_quota_exceeded) → the toast's «زيادة المساحة»;
 *   H. (AR + EN, 390 + 1440) /signup?plan=standard: the Basic plan summarized, the trial «بكل مزايا باقة التعلّم».
 * axe: 0 serious / critical on every screen at 390 and 1440, Arabic and English; no horizontal scroll at 390; 0 console
 * errors. Run against e2e/helpers/billing-stack.sh up --cart (API + ng serve + the fake mediafish v1.4):
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:<fake> E2E_PLATFORM_DB=<the stack's platform DB> \
 *   npx playwright test --project=chromium e2e/subscription-plans.spec.ts      (WebKit: -c e2e/plans-flows.config.ts)
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LRN_TID, SAAS_STORAGE_ADDON, TID, addDays,
  type AuthResponse, type LrnCourseDto, type LrnLessonDto, type LrnUnitDto, type PlatformSettingDto, type SaasOrderView,
} from '@ecms/shared';
import type { PlatformApi } from './helpers/access.js';
import { ApiSession } from './helpers/api.js';
import { switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import {
  GiB, OwnerApi, billingWorld, cairoDay, fillLearningStorage, midPeriod, midSegment, paidCenter, worldCenter, worldReady, type WorldCenter,
} from './helpers/plans-world.js';
import { daysAr, daysEn, egp, prorate, sumEgp } from './helpers/period-math.js';
import { bidiFree, pathIs } from './helpers/ui.js';
import { axeCheck, expectNoSideScroll, platformApi, watchErrors } from './learning-staff-setup.js';

const PLAN_TID = TID.subscription.plans;
const stamp = Date.now().toString(36);
let platform: PlatformApi;
let consoleCtx: BrowserContext;
const restore: (() => Promise<void>)[] = [];
const errors: string[] = [];
/** C's center (Learning, one pack, 9.6 GB of 10): G opens its «التعلّم» pages */
let storageCenter: WorldCenter | null = null;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !worldReady(), 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD, E2E_ODOO_URL and E2E_PLATFORM_DB (e2e/helpers/billing-stack.sh up --cart)');
  consoleCtx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  platform = await platformApi(await consoleCtx.newPage());
  restore.push(await billingWorld(platform));
  // «التعلّم» for every center, by plan OFF (production's state at the deploy); F switches «حسب الباقة» on and back
  const learning = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
  await platform.call('PUT', API.platform.settings('learning'), { value: { ...learning.value, allCenters: true, byPlan: false }, version: learning.version });
  restore.push(async () => {
    const now = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
    await platform.call('PUT', API.platform.settings('learning'), { value: learning.value, version: now.version });
  });
});

test.afterAll(async () => {
  for (const r of restore.reverse()) await r().catch(() => undefined);
  await consoleCtx?.close();
  expect(errors, 'console errors').toEqual([]);
});

/** The refusals this suite asks for on purpose (409 change_quote_changed, learn_quota_exceeded): the browser logs them. */
const EXPECTED_REFUSALS = [/the server responded with a status of 409 \(Conflict\)/];

/** The center's owner in a browser context of its own (its language and width), signed in through the login page. */
async function ownerPage(browser: Browser, c: WorldCenter, opts: { lang: 'ar' | 'en'; width: 390 | 1440 }): Promise<{ page: Page; auth: AuthResponse; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: opts.width, height: opts.width === 390 ? 844 : 900 } });
  watchErrors(ctx, errors, EXPECTED_REFUSALS);
  const page = await ctx.newPage();
  const auth = await ownerSignIn(page, c);
  await switchLanguage(page, opts.lang);
  return { page, auth, close: () => ctx.close() };
}

/**
 * The owner signs in through the login page. The answer's body (the token the API setup of G needs) is read where it
 * passes the router, never from the response object after the app navigated (the helper's flake, P8-Q item 4).
 */
async function ownerSignIn(page: Page, c: WorldCenter): Promise<AuthResponse> {
  let auth: AuthResponse | null = null;
  const isLogin = (u: URL) => u.pathname === API.auth.login;
  await page.route(isLogin, async (route) => {
    const res = await route.fetch();
    auth = (await res.json().catch(() => null)) as AuthResponse | null;
    await route.fulfill({ response: res });
  });
  await page.goto(`${c.url}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(c.phone);
  await page.getByTestId(TID.login.password).fill(c.password);
  await page.getByTestId(TID.login.submit).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  // the shell (its user menu: the side menu is a closed drawer at 390) or the paywall
  await expect(page.getByTestId(TID.shell.userMenu).or(page.getByTestId(TID.subscription.paywall)).first()).toBeVisible({ timeout: 30_000 });
  await page.unroute(isLogin);
  expect(auth, 'the login answer').not.toBeNull();
  return auth!;
}

async function openSubscription(page: Page, c: WorldCenter, query = ''): Promise<void> {
  await page.goto(`${c.url}/subscription${query}`);
  await expect(page.getByTestId(TID.subscription.page)).toBeVisible();
  await expect(page.getByTestId(PLAN_TID.card)).toBeVisible({ timeout: 30_000 });
}

const text = async (page: Page, id: string) => bidiFree(await page.getByTestId(id).innerText());
/** A test id's text (bidi isolates removed: numbers are wrapped in them) contains `part`. */
const expectText = (page: Page, id: string, part: string | RegExp) =>
  typeof part === 'string' ? expect.poll(() => text(page, id)).toContain(part) : expect.poll(() => text(page, id)).toMatch(part);
/** The JSON body of the next request to `path` (method), sent while `act` runs. */
async function bodyOf(page: Page, method: string, path: string, act: () => Promise<void>): Promise<unknown> {
  const req = page.waitForRequest((r) => r.method() === method && pathIs(r.url(), path));
  await act();
  return JSON.parse((await req).postData() ?? 'null');
}
/** W1_SHOTS=<dir>: a full-page screenshot of each named screen (the report's review), nothing otherwise. */
const shot = async (page: Page, name: string) => {
  const dir = process.env['W1_SHOTS'];
  if (!dir) return;
  const size = page.viewportSize()!;
  // the shell scrolls inside its main area: a viewport as tall as the tallest scroller shows the whole page
  const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].map((e) => e.scrollHeight)));
  const dialog = await page.locator('tui-dialog').count();
  if (!dialog) await page.setViewportSize({ width: size.width, height: Math.min(4000, Math.max(size.height, tall)) });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${dir}/${name}.png` });
  await page.setViewportSize(size);
};

async function axeAll(page: Page, label: string): Promise<void> {
  // a dialog sliding in at 390 px (a transform, not only the opacity axeCheck waits for) is measured once it settled
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity), undefined, { timeout: 5_000 })
    .catch(() => undefined);
  const violations = await axeCheck(page, label);
  await shot(page, label.replace(/[^A-Za-z0-9]+/g, '-'));
  expect(violations).toEqual([]);
  if ((page.viewportSize()?.width ?? 0) <= 400) await expectNoSideScroll(page, label);
}

/** The same screen at the other width and in the other language (axe on each). */
async function axeVariants(page: Page, label: string, reopen: () => Promise<void>): Promise<void> {
  for (const [lang, width] of [['ar', 1440], ['ar', 390], ['en', 390], ['en', 1440]] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await switchLanguage(page, lang);
    await reopen();
    await axeAll(page, `${label} ${lang} ${width}`);
  }
}

test('A. a trial chooses its plan and packs: the live total, then the order with its lines', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const c = await worldCenter(platform, `p10a-${stamp}`); // a new center: a Learning-plan trial
  await (await OwnerApi.login(consoleCtx.request, c)).details();
  const { page, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
  await openSubscription(page, c);

  await test.step('«باقتك»: the trial plan includes «التعلّم» and 5 GB; the checkout offers both plans, Learning first', async () => {
    await expect(page.getByTestId(PLAN_TID.include('learning'))).toContainText('التعلّم: المقررات والدروس والاختبارات الإلكترونية');
    await expect(page.getByTestId(PLAN_TID.include('video'))).toContainText('فيديوهات مشفّرة لا تعمل خارج حساب الطالب');
    await expectText(page, PLAN_TID.storageText, 'من 5 جيجابايت');
    await expect(page.getByTestId(TID.subscription.checkoutCard)).toContainText('اختيار الباقة والاشتراك');
    await expect(page.getByTestId(PLAN_TID.option('learning'))).toBeChecked();
    await expect(page.getByTestId(PLAN_TID.option('standard'))).not.toBeChecked();
    await expect.poll(() => text(page, PLAN_TID.total)).toBe('1,640 ج.م');
    await expect(page.getByTestId(PLAN_TID.starts)).toContainText('بعد انتهاء الفترة التجريبية');
  });

  await test.step('+2 packs → 1,940 with its lines; yearly → 19,400; Basic → no packs, the warning, 11,400', async () => {
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).fill('2');
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).blur();
    await expect.poll(() => text(page, PLAN_TID.total)).toBe('1,940 ج.م');
    await expectText(page, PLAN_TID.summaryLine('addon'), /×\s2/);
    await expect(page.getByTestId(PLAN_TID.packs)).toContainText('حزمتان');
    await page.getByTestId(TID.subscription.period('year')).check();
    await expect.poll(() => text(page, PLAN_TID.total)).toBe('19,400 ج.م');
    await page.getByTestId(PLAN_TID.option('standard')).check();
    await expect(page.getByTestId(PLAN_TID.packs)).toHaveCount(0);
    await expect(page.getByTestId(PLAN_TID.basicWarning)).toContainText('يتوقف التعلّم عند انتهاء الفترة التجريبية');
    await expect.poll(() => text(page, PLAN_TID.total)).toBe('11,400 ج.م');
    await page.getByTestId(PLAN_TID.option('learning')).check();
    await page.getByTestId(TID.subscription.period('month')).check();
    await expect.poll(() => text(page, PLAN_TID.total)).toBe('1,940 ج.م');
  });

  await test.step('axe: the trial checkout (AR / EN, 1440 / 390)', async () => {
    await axeVariants(page, 'trial checkout', async () => {
      await expect(page.getByTestId(TID.subscription.checkoutCard)).toBeVisible();
    });
    await switchLanguage(page, 'ar');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('«الاستمرار إلى الدفع» sends the plan and the packs; the method list shows the lines', async () => {
    const body = await bodyOf(page, 'POST', API.saas.subscriptionOrders.create, () => page.getByTestId(TID.subscription.cart.continue).click());
    expect(body).toEqual({ period: 'month', planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => text(page, TID.subscription.cart.amount)).toBe('1,940 ج.م');
    await expect(page.getByTestId(PLAN_TID.line(1))).toContainText('باقة التعلّم');
    await expectText(page, PLAN_TID.line(2), /×\s2/);
    await axeAll(page, 'method list with lines ar 1440');
    await page.setViewportSize({ width: 390, height: 844 });
    await switchLanguage(page, 'en');
    await expectText(page, PLAN_TID.line(2), /Extra learning storage 5 GB ×\s2/);
    await axeAll(page, 'method list with lines en 390');
  });
  await close();
});

test('B. Basic → Learning mid-period: the prorated quote, the day moves, confirmed → the change order', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { c } = await paidCenter(platform, consoleCtx.request, `p10b-${stamp}`, { planCode: 'standard', midPeriod: true });
  // the month's figures: the upgrade (1,640 − 1,140) and 2 packs (150 each) over the days left
  const seg = midSegment();
  const up = prorate(500, seg);
  const withPacks = sumEgp(up, prorate(150, seg), prorate(150, seg));
  const { page, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
  await openSubscription(page, c);

  await test.step('axe: the upgrade dialog in Arabic at 1440', async () => {
    await expect(page.getByTestId(PLAN_TID.include('learning'))).toContainText('لا تشمل التعلّم');
    await page.getByTestId(PLAN_TID.change).click();
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe(egp(up, 'ar'));
    await expect(page.getByTestId(PLAN_TID.changeLine(1))).toContainText('ترقية إلى باقة التعلّم');
    await axeAll(page, 'upgrade dialog ar 1440');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toHaveCount(0);
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await switchLanguage(page, 'en');
  await expect(page.getByTestId(PLAN_TID.include('learning'))).toContainText('No Learning');

  await test.step('the quote: the days left of the month (EGP 200 for 12 of 30), its line and days, then +2 packs (EGP 320)', async () => {
    await page.getByTestId(PLAN_TID.change).click();
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toBeVisible();
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe(egp(up, 'en'));
    await expect(page.getByTestId(PLAN_TID.changeLine(1))).toContainText('Upgrade to the Learning plan');
    await expectText(page, PLAN_TID.changeLine(1), daysEn(seg.days));
    await expectText(page, PLAN_TID.quoteAfter, '5 GB');
    const body = await bodyOf(page, 'POST', API.saas.subscriptionOrders.changeQuote, async () => {
      await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).fill('2');
      await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).blur();
    });
    expect(body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe(egp(withPacks, 'en'));
    await expectText(page, PLAN_TID.quoteAfter, '15 GB');
    await axeAll(page, 'upgrade dialog en 390');
  });

  await test.step('the day moved: 409 change_quote_changed shows the new quote; confirmed again → the method list', async () => {
    // the period one day further on (today its 20th day; 11 days of 30 left: (500 + 2 × 150) × 11 ÷ 30 = 293.33) — two days
    // when the month end clamps so that one day changes nothing (a period started on 30 and 31 January ends alike)
    const total = (s: typeof seg) => sumEgp(prorate(500, s), prorate(150, s), prorate(150, s));
    let moved = await midPeriod(c.id, -19);
    if (total(moved) === withPacks) moved = await midPeriod(c.id, -20);
    const now = total(moved);
    await page.getByTestId(PLAN_TID.changeConfirm).click();
    await expect(page.getByTestId(PLAN_TID.quoteChanged)).toContainText('The amount due has changed');
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe(egp(now, 'en'));
    const body = await bodyOf(page, 'POST', API.saas.subscriptionOrders.change, () => page.getByTestId(PLAN_TID.changeConfirm).click());
    expect(body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: now });
    await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => text(page, TID.subscription.cart.amount)).toBe(egp(now, 'en'));
    await expectText(page, PLAN_TID.line(1), daysEn(moved.days));
    await axeAll(page, 'change order method list en 390');
  });
  await close();
});

test('C. «زيادة المساحة» on the Learning plan: one more pack quoted and ordered', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { c } = await paidCenter(platform, consoleCtx.request, `p10c-${stamp}`, { planCode: 'learning', packs: 1, midPeriod: true });
  const seg = midSegment();
  const pack = prorate(150, seg);
  fillLearningStorage(c.id, 9.6 * GiB);
  storageCenter = c;
  const { page, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
  await openSubscription(page, c);
  await expect(page.getByTestId(PLAN_TID.storage)).toHaveAttribute('data-level', 'warn');
  await expect(page.getByTestId(PLAN_TID.packsInForce)).toContainText('حزمة واحدة');
  // the reactivation's invoice: the plan and the pack (an invoice of more than its plan's one line names them)
  await expectText(page, TID.subscription.invoices, 'باقة التعلّم · مساحة تعلّم إضافية 5 جيجابايت');
  await axeAll(page, 'Learning plan, storage near full ar 1440');
  await page.getByTestId(PLAN_TID.addStorage).click();
  await expect(page.getByTestId(PLAN_TID.changeDialog)).toHaveAttribute('data-kind', 'storage');
  await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe(egp(pack, 'ar'));
  await expectText(page, PLAN_TID.changeLine(1), daysAr(seg.days));
  await axeAll(page, 'add storage dialog ar 1440');
  const body = await bodyOf(page, 'POST', API.saas.subscriptionOrders.change, () => page.getByTestId(PLAN_TID.changeConfirm).click());
  expect(body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: pack });
  await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
  await close();
});

test('D. «تغيير الباقة عند التجديد»: fewer packs warn over the limit; Basic warns «التعلّم» stops; both saved', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { c } = await paidCenter(platform, consoleCtx.request, `p10d-${stamp}`, { planCode: 'learning', packs: 2, midPeriod: true });
  fillLearningStorage(c.id, 12 * GiB);
  const { page, close } = await ownerPage(browser, c, { lang: 'ar', width: 390 });
  await openSubscription(page, c);

  await test.step('one pack fewer: the files (12 GB) exceed the renewal\'s 10 GB — saved, the card names it', async () => {
    await page.getByTestId(PLAN_TID.renewal).click();
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toBeVisible();
    await expect(page.getByTestId(PLAN_TID.renewalSave)).toBeDisabled();
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).fill('1');
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).blur();
    await expect(page.getByTestId(PLAN_TID.warnOver)).toContainText('لن يُحذف أي ملف');
    await expect.poll(() => text(page, PLAN_TID.renewalPrice)).toBe('1,790 ج.م');
    await axeAll(page, 'renewal dialog ar 390');
    const body = await bodyOf(page, 'PUT', API.saas.subscriptionBilling.renewal, () => page.getByTestId(PLAN_TID.renewalSave).click());
    expect(body).toEqual({ planCode: 'learning', period: 'month', addons: { [SAAS_STORAGE_ADDON]: 1 } });
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toHaveCount(0);
    await expect(page.getByTestId(PLAN_TID.note('packsLeaving'))).toContainText('حزمة واحدة');
  });

  await test.step('the Basic plan at the renewal: «يتوقف التعلّم…» before saving, the note after', async () => {
    await page.getByTestId(PLAN_TID.renewal).click();
    await page.getByTestId(PLAN_TID.option('standard')).check();
    await expect(page.getByTestId(PLAN_TID.warnStops)).toContainText('يتوقف التعلّم للمدرسين والطلاب');
    await expect(page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON))).toHaveCount(0);
    await expect.poll(() => text(page, PLAN_TID.renewalPrice)).toBe('1,140 ج.م');
    await page.getByTestId(PLAN_TID.renewalPeriod('year')).check();
    await expect.poll(() => text(page, PLAN_TID.renewalPrice)).toBe('11,400 ج.م');
    await axeAll(page, 'renewal dialog, Basic ar 390');
    const body = await bodyOf(page, 'PUT', API.saas.subscriptionBilling.renewal, () => page.getByTestId(PLAN_TID.renewalSave).click());
    expect(body).toEqual({ planCode: 'standard', period: 'year', addons: { [SAAS_STORAGE_ADDON]: 0 } });
    await expect(page.getByTestId(PLAN_TID.note('nextPlanStops'))).toContainText('الباقة الأساسية');
    await axeAll(page, 'plan card with the renewal notes ar 390');
  });

  await test.step('axe: the renewal dialog in English at 1440', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchLanguage(page, 'en');
    await page.getByTestId(PLAN_TID.renewal).click();
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toBeVisible();
    await axeAll(page, 'renewal dialog en 1440');
  });
  await close();
});

test('E. a renewal paid early: the day upgrades become possible, no change offered', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { c, owner } = await paidCenter(platform, consoleCtx.request, `p10e-${stamp}`, { planCode: 'learning', packs: 1 });
  // the period's last days (it started 25 days ago): the renewal is ordered and paid before its first day
  const from = addDays((await midPeriod(c.id, -25)).end, 1);
  const v = await owner.ok<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month' });
  expect(v.order).toMatchObject({ kind: 'renewal', periodStart: from });
  await owner.pay(v.order.ref);
  await expect.poll(async () => (await owner.view()).planState?.change.blockedBy, { timeout: 60_000 }).toBe('renewal_paid');

  const { page, close } = await ownerPage(browser, c, { lang: 'en', width: 1440 });
  await openSubscription(page, c);
  const blocked = page.getByTestId(PLAN_TID.changeBlocked);
  await expect(blocked).toHaveAttribute('data-why', 'renewal_paid');
  await expect(blocked).toContainText('You can upgrade or add storage from');
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${from}T12:00:00Z`));
  expect(bidiFree(await blocked.innerText())).toContain(shown);
  await expect(page.getByTestId(PLAN_TID.change)).toHaveCount(0);
  await expect(page.getByTestId(PLAN_TID.addStorage)).toHaveCount(0);
  await axeVariants(page, 'renewal paid', () => openSubscription(page, c));
  await close();
});

test('F. the grace: the banner «يستمر التعلّم في باقتك حتى …» → «اختيار الباقة» opens the renewal choice', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const { c, owner } = await paidCenter(platform, consoleCtx.request, `p10f-${stamp}`, { planCode: 'standard' });
  // «حسب الباقة» on (the grace is the owner's to see only then), and the console's «استمرار التعلّم» until today + 10
  const learning = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
  await platform.call('PUT', API.platform.settings('learning'), { value: { ...learning.value, byPlan: true }, version: learning.version });
  try {
    await platform.call('POST', API.platform.subscriptions.action(c.id, 'learning-grace'), { learningGraceUntil: cairoDay(10), reason: 'e2e: مركز قديم يستكمل مقرراته' });
    await expect.poll(async () => (await owner.view()).planState?.entitlements.source.learning, { timeout: 90_000 }).toBe('grace');
    const { page, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
    await page.goto(`${c.url}/`);
    const banner = page.getByTestId(TID.subscription.banner);
    await expect(banner).toHaveAttribute('data-kind', 'learningGrace');
    await expect(banner).toContainText('يستمر التعلّم في باقتك حتى');
    await axeAll(page, 'grace banner ar 1440');
    await page.setViewportSize({ width: 390, height: 844 });
    await switchLanguage(page, 'en');
    await expect(banner).toContainText('Learning stays on your plan until');
    await axeAll(page, 'grace banner en 390');
    await page.getByTestId(TID.subscription.bannerAction).click();
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toBeVisible();
    await expect(page).not.toHaveURL(/change=/);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(PLAN_TID.learningGrace)).toContainText('Choose the Learning plan at the renewal');
    await close();
  } finally {
    const now = await platform.call<PlatformSettingDto<'learning'>>('GET', API.platform.settings('learning'));
    await platform.call('PUT', API.platform.settings('learning'), { value: { ...now.value, byPlan: false }, version: now.version });
  }
});

test('G. «التعلّم»: the meter with the packs and «زيادة المساحة»; an upload refused offers it too', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  test.skip(!storageCenter, 'C\'s center (Learning, one pack, 9.6 GB)');
  const c = storageCenter!;
  const { page, auth, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
  const api = ApiSession.fromLogin(page, c.url, auth);

  await test.step('the overview: «حسب الباقة + مساحة إضافية», the parts, «اقتربت…», «زيادة المساحة» → the dialog', async () => {
    await page.goto(`${c.url}/learning`);
    const meter = page.getByTestId(`${LRN_TID.overview}-storage`);
    await expect(meter).toContainText('حسب الباقة + مساحة إضافية');
    await expectText(page, 'lrn-storage-split', '5 جيجابايت من الباقة + 5 جيجابايت مساحة إضافية');
    await expect(page.getByTestId('lrn-storage-level')).toHaveAttribute('data-level', 'warn');
    await axeAll(page, 'learning overview ar 1440');
    await page.setViewportSize({ width: 390, height: 844 });
    await switchLanguage(page, 'en');
    await expect(meter).toContainText('Plan + extra storage');
    await axeAll(page, 'learning overview en 390');
    await page.getByTestId('lrn-storage-more').click();
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toHaveAttribute('data-kind', 'storage');
    await page.keyboard.press('Escape');
  });

  await test.step('«ملفات التعلّم»: the same warning from 90 % with «زيادة المساحة»', async () => {
    await page.goto(`${c.url}/learning/media`);
    await expect(page.getByTestId(LRN_TID.media.page)).toBeVisible();
    await expect(page.getByTestId('lrn-storage-level')).toHaveAttribute('data-level', 'warn');
    await expect(page.getByTestId('lrn-storage-more')).toHaveAttribute('href', /\/subscription\?change=storage$/);
    await axeAll(page, 'learning media en 390');
  });

  await test.step('a PDF upload refused with 409 learn_quota_exceeded: the toast offers «زيادة المساحة»', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchLanguage(page, 'ar');
    const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'فيزياء الثالث الثانوي', en: 'Physics 3' } });
    const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الوحدة الأولى', en: '' } });
    const lesson = await api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), { kind: 'pdf', title: { ar: 'ملخص الوحدة', en: '' } });
    // the storage full: the files take the whole 10 GB (the plan's 5 + one pack)
    fillLearningStorage(c.id, 10 * GiB);
    await page.goto(`${c.url}/learning/lessons/${lesson.id}`);
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    const refused = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), LEARNING_PATHS.uploads));
    await page.getByTestId(LRN_TID.lesson.upload).setInputFiles({ name: 'ملخص.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    const res = await refused;
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'learn_quota_exceeded', details: { upsell: 'addon', owner: true } });
    const upsell = page.getByTestId('lrn-quota-upsell');
    await expect(upsell).toHaveText('زيادة المساحة');
    await axeAll(page, 'upload refused toast ar 1440');
    await upsell.click();
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toBeVisible();
  });
  await close();
});

test('G2. the second review (F2 item 6): a Basic center refused for storage gets «ترقية إلى باقة التعلّم وزيادة المساحة» (the upgrade with one pack); a trial is told its packs start with the paid period', async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  /** A PDF lesson's upload refused for the storage (the files take `bytes`): the toast's text and its link. */
  const refuse = async (page: Page, c: WorldCenter, auth: AuthResponse, upsell: string) => {
    const api = ApiSession.fromLogin(page, c.url, auth);
    const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'كيمياء الثالث الثانوي', en: 'Chemistry 3' } });
    const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الوحدة الأولى', en: '' } });
    const lesson = await api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), { kind: 'pdf', title: { ar: 'ملخص الوحدة', en: '' } });
    fillLearningStorage(c.id, 5 * GiB);
    await page.goto(`${c.url}/learning/lessons/${lesson.id}`);
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    const refused = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), LEARNING_PATHS.uploads));
    await page.getByTestId(LRN_TID.lesson.upload).setInputFiles({ name: 'ملخص.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    const res = await refused;
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'learn_quota_exceeded', details: { upsell, owner: true } });
  };

  await test.step('Basic, paid mid-period («التعلّم» from the setting, byPlan OFF): the upgrade WITH one more pack', async () => {
    const { c } = await paidCenter(platform, consoleCtx.request, `p10g2-${stamp}`, { planCode: 'standard', midPeriod: true });
    const { page, auth, close } = await ownerPage(browser, c, { lang: 'ar', width: 1440 });
    await refuse(page, c, auth, 'upgrade');
    const upsell = page.getByTestId('lrn-quota-upsell');
    await expect(upsell).toHaveText('ترقية إلى باقة التعلّم وزيادة المساحة');
    await axeAll(page, 'Basic refused toast ar 1440');
    const body = await bodyOf(page, 'POST', API.saas.subscriptionOrders.changeQuote, () => upsell.click());
    expect(body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 1 } });
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toHaveAttribute('data-kind', 'upgrade');
    await expect(page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON))).toHaveValue('1');
    await expectText(page, PLAN_TID.quoteAfter, '10 جيجابايت');
    await axeAll(page, 'upgrade + a pack ar 1440');
    await page.keyboard.press('Escape');
    // the overview's meter (full): the same way out
    await page.goto(`${c.url}/learning`);
    await expect(page.getByTestId('lrn-storage-level')).toHaveAttribute('data-level', 'full');
    await expect(page.getByTestId('lrn-storage-more')).toHaveAttribute('href', /\/subscription\?change=upgrade-storage$/);
    await close();
  });

  await test.step('a trial (the Learning plan): «اختيار الباقة والمساحة» and when the packs bought now start', async () => {
    const c = await worldCenter(platform, `p10g3-${stamp}`);
    const { page, auth, close } = await ownerPage(browser, c, { lang: 'ar', width: 390 });
    const trialEnds = (await (await OwnerApi.login(consoleCtx.request, c)).view()).trialEndsAt!;
    await refuse(page, c, auth, 'upgrade');
    await expect(page.getByTestId('lrn-quota-upsell')).toHaveText('اختيار الباقة والمساحة');
    const toast = page.locator('tui-notification').filter({ has: page.getByTestId('lrn-quota-upsell') });
    await expect(toast).toContainText('تبدأ من');
    await expect(toast).toContainText('مع أول فترة مدفوعة');
    await axeAll(page, 'trial refused toast ar 390');
    await switchLanguage(page, 'en');
    await page.goto(`${c.url}/learning`);
    await expect(page.getByTestId('lrn-storage-note')).toContainText('Extra storage bought during the trial starts on');
    expect(trialEnds).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await axeAll(page, 'trial meter en 390');
    await close();
  });
});

test('H. /signup?plan=standard: the Basic plan summarized, the trial is the Learning plan', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  watchErrors(page.context(), errors);
  // the real public plans and signup config (instant signup while this runs; put back after)
  const signup = await platform.call<PlatformSettingDto<'signup'>>('GET', API.platform.settings('signup'));
  await platform.call('PUT', API.platform.settings('signup'), { value: { ...signup.value, mode: 'instant' }, version: signup.version });
  try {
    for (const [lang, width] of [['ar', 1440], ['ar', 390], ['en', 390], ['en', 1440]] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`${ENV.platformUrl}/signup?plan=standard&period=month`);
      await switchLanguage(page, lang);
      const card = page.getByTestId('signup-summary');
      await expect(card).toContainText(lang === 'ar' ? 'الباقة الأساسية' : 'Basic plan');
      await expect(card).toContainText(lang === 'ar' ? 'بكل مزايا باقة التعلّم' : 'everything in the Learning plan');
      await expect(page.getByTestId('signup-summary-includes')).toHaveAttribute('data-learning', 'false');
      await axeAll(page, `signup summary ${lang} ${width}`);
    }
    await page.goto(`${ENV.platformUrl}/signup`);
    await expect(page.getByTestId('signup-summary-includes')).toHaveAttribute('data-learning', 'true');
    await expect(page.getByTestId('signup-summary-includes')).toContainText(/5 (جيجابايت|GB)/);
  } finally {
    const now = await platform.call<PlatformSettingDto<'signup'>>('GET', API.platform.settings('signup'));
    await platform.call('PUT', API.platform.settings('signup'), { value: signup.value, version: now.version });
  }
});
