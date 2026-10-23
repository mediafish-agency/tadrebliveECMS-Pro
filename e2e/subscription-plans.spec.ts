/**
 * Phase 10 «باقتان ومساحة إضافية» — the center owner's UI (W1; docs/PHASE10-PLANS-PLAN.md §3.6 flows 1–10). Until B1
 * lands, the owner's Phase 10 endpoints are answered by e2e/subscription-plans-mock.ts (the contract's DTOs and the
 * shared `saasProrate`) through Playwright's routing; the rest — the center, the owner's sign-in, the boot, «التعلّم»'s
 * courses and lessons — is the real API.
 *   A. (AR, 1440 → EN, 390) a trial chooses its plan and packs: both plans with what they include, the Learning plan
 *      preselected, +2 packs → the live total and its lines, yearly, Basic warns that «التعلّم» stops at the trial's
 *      end; «الاستمرار إلى الدفع» sends {period, planCode, addons} and the method list shows the order's lines;
 *   B. (EN, 390) Basic → Learning mid-period: «Upgrade to the Learning plan» → the prorated quote (12 days of 30 =
 *      EGP 200), +2 packs (EGP 320), the day moves (409 change_quote_changed → the new quote shown) → confirm → the
 *      `change` order's method list;
 *   C. (AR, 1440) «زيادة المساحة» on the Learning plan: one more pack quoted (60 ج.م), confirmed; the storage near full;
 *   D. (AR, 390) «تغيير الباقة عند التجديد»: one pack fewer warns that the files exceed the renewal's storage, saved →
 *      «المساحة الإضافية من التجديد في …: حزمة واحدة»; then Basic warns «يتوقف التعلّم…», saved → the note;
 *   E. (EN, 1440) a renewal paid early: «You can upgrade or add storage from {{date}}», no change offered;
 *   F. (AR, 1440) the grace: the shell's banner «يستمر التعلّم في باقتك حتى …» → «اختيار الباقة» opens the renewal choice;
 *   G. (AR, 1440 → EN, 390) «التعلّم»: the overview's meter with the packs and «زيادة المساحة» → the change dialog, the
 *      media page's warning; a PDF upload refused (409 learn_quota_exceeded) → the toast's «زيادة المساحة»;
 *   H. (AR + EN, 390 + 1440) /signup?plan=standard: the Basic plan summarized, the trial «بكل مزايا باقة التعلّم».
 * axe: 0 serious / critical on every screen at 390 and 1440, Arabic and English; no horizontal scroll at 390; 0 console
 * errors. Run against e2e/helpers/billing-stack.sh (API + ng serve):
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   npx playwright test --project=chromium e2e/subscription-plans.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LRN_TID, SAAS_STORAGE_ADDON, TID, addDays, cairoToday,
  type AuthResponse, type CenterSubscriptionView, type LrnCourseDto, type LrnLessonDto, type LrnUnitDto, type SaasCenterBillingView, type SaasCheckoutAddonOption,
  type SaasCheckoutPlanOption, type SaasInvoiceDto,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { bidiFree } from './helpers/ui.js';
import { axeCheck, expectNoSideScroll, learningCenter, watchErrors, type LearningCenter } from './learning-staff-setup.js';
import { installPlansMock, quoteFor, type PlansWorld } from './subscription-plans-mock.js';

const GiB = 1024 ** 3;
const PLAN_TID = TID.subscription.plans;
const L = (ar: string, en: string) => ({ ar, en });
const BASIC: SaasCheckoutPlanOption = {
  code: 'standard', name: L('الباقة الأساسية', 'Basic plan'), tagline: L('كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل', 'Everything your center needs to run students, attendance, payments and messages'),
  entitlements: { learning: false, video: false }, includedStorageBytes: null, prices: [{ period: 'month', amountGross: 1140 }, { period: 'year', amountGross: 11400 }],
  current: false, preferred: false,
};
const LEARNING: SaasCheckoutPlanOption = {
  code: 'learning', name: L('باقة التعلّم', 'Learning plan'), tagline: L('كل ما في الباقة الأساسية، ومعها التعلّم الإلكتروني لطلاب مركزك', 'Everything in the Basic plan, plus online learning for your students'),
  entitlements: { learning: true, video: true }, includedStorageBytes: 5 * GiB, prices: [{ period: 'month', amountGross: 1640 }, { period: 'year', amountGross: 16400 }],
  current: false, preferred: false,
};
const PACK: SaasCheckoutAddonOption = {
  code: SAAS_STORAGE_ADDON, name: L('مساحة تعلّم إضافية 5 جيجابايت', 'Extra learning storage 5 GB'), description: L('5 جيجابايت إضافية لملفات التعلّم', '5 GB more for learning files'),
  limitKey: 'learningStorageBytes', unitValue: 5 * GiB, requires: 'learning', maxQuantity: 20,
  prices: [{ period: 'month', amountGross: 150, currency: 'EGP' }, { period: 'year', amountGross: 1500, currency: 'EGP' }], quantity: 0,
};
const DETAILS = {
  legalName: 'مركز النور التعليمي', legalNameEn: null, phone: '+201012345678', email: null, taxId: null, nationalId: null, address: null, lang: 'ar', syncedAt: new Date().toISOString(),
  syncFailed: false,
} as unknown as SaasCenterBillingView['details'];

/** A world of the mock: a subscription view + a billing view (cart mode, mediafish with order lines). */
function world(patch: { view?: Partial<CenterSubscriptionView>; planState?: Partial<NonNullable<CenterSubscriptionView['planState']>>; billing?: Partial<SaasCenterBillingView>; checkout?: Partial<SaasCenterBillingView['checkout']> }): PlansWorld {
  const today = cairoToday();
  const view: CenterSubscriptionView = {
    state: 'active', access: 'full', plan: { code: 'standard', name: BASIC.name }, billingMode: 'invoice', period: 'month', trialEndsAt: null,
    currentPeriodEnd: addDays(today, 11), graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null, cancelAtPeriodEnd: false, daysLeft: null, billingEnabled: true,
    contactWhatsApp: '201000000000', currentPeriodStart: addDays(today, -18), nextPeriod: null, cancellable: true, mode: 'cart', cartOrder: null,
    ...patch.view,
    planState: {
      entitlements: { learning: false, video: false, source: { learning: 'none', video: 'none' }, graceUntil: null }, learningGraceUntil: null, pendingPlan: null, nextPlan: null,
      addons: [], learningStorage: null, change: { available: true, blockedBy: null }, ...patch.planState,
    },
  };
  const billing: SaasCenterBillingView = {
    environment: 'test',
    checkout: {
      available: false, blockedBy: null, periods: [{ period: 'month', amountGross: 1140, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }], periodStart: null,
      plans: [{ ...BASIC, current: view.plan.code === 'standard' }, { ...LEARNING, current: view.plan.code === 'learning', preferred: view.state === 'trialing' }],
      addons: [{ ...PACK, quantity: view.planState?.addons.find((a) => a.code === SAAS_STORAGE_ADDON)?.quantity ?? 0 }], linesSupported: true, ...patch.checkout,
    },
    details: DETAILS, openInvoice: null, invoices: [], payMethods: [], mode: 'cart', openOrder: null, cart: { available: true, blockedBy: null, methods: ['card', 'pay_at_fawry'], cardEntry: null },
    ...patch.billing,
  } as SaasCenterBillingView;
  return { today, view, billing, orders: new Map(), calls: [], seq: 0 };
}

const packsRow = (quantity: number, extra: Partial<NonNullable<CenterSubscriptionView['planState']>['addons'][number]> = {}) => ({
  code: SAAS_STORAGE_ADDON, name: PACK.name, limitKey: 'learningStorageBytes' as const, unitValue: 5 * GiB, quantity, nextQuantity: null, pendingQuantity: null, pendingFrom: null, ...extra,
});
const learningOn = { learning: true, video: true, source: { learning: 'plan' as const, video: 'plan' as const }, graceUntil: null };
const learningActive = (packs: number, usedGiB: number) => world({
  view: { plan: { code: 'learning', name: LEARNING.name } },
  planState: {
    entitlements: learningOn, addons: [packsRow(packs)],
    learningStorage: { usedBytes: usedGiB * GiB, limitBytes: (5 + 5 * packs) * GiB, baseBytes: 5 * GiB, addonBytes: 5 * packs * GiB },
  },
});

let center: LearningCenter;
const errors: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const page = await browser.newPage();
  center = await learningCenter(page);
  await page.close();
});

/** The refusals this suite asks for on purpose (409 change_quote_changed, learn_quota_exceeded): the browser logs them. */
const EXPECTED_REFUSALS = [/the server responded with a status of 409 \(Conflict\)/];

async function ownerPage(page: Page, w: PlansWorld, opts: { lang: 'ar' | 'en'; width: 390 | 1440 }): Promise<AuthResponse> {
  watchErrors(page.context(), errors, EXPECTED_REFUSALS);
  await installPlansMock(page.context(), w);
  await page.setViewportSize({ width: opts.width, height: opts.width === 390 ? 844 : 900 });
  const auth = await ownerSignIn(page);
  await switchLanguage(page, opts.lang);
  return auth;
}

/**
 * The owner signs in through the login page. The answer's body (the token the API setup of G needs) is read where it
 * passes the router, never from the response object after the app navigated (the helper's flake, P8-Q item 4).
 */
async function ownerSignIn(page: Page): Promise<AuthResponse> {
  let auth: AuthResponse | null = null;
  const isLogin = (u: URL) => u.pathname === API.auth.login;
  await page.route(isLogin, async (route) => {
    const res = await route.fetch();
    auth = (await res.json().catch(() => null)) as AuthResponse | null;
    await route.fulfill({ response: res });
  });
  await page.goto(`${center.url}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(center.login);
  await page.getByTestId(TID.login.password).fill(center.password);
  await page.getByTestId(TID.login.submit).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
  await page.unroute(isLogin);
  expect(auth, 'the login answer').not.toBeNull();
  return auth!;
}

async function openSubscription(page: Page, query = ''): Promise<void> {
  await page.goto(`${center.url}/subscription${query}`);
  await expect(page.getByTestId(TID.subscription.page)).toBeVisible();
  await expect(page.getByTestId(PLAN_TID.card)).toBeVisible();
}

const text = async (page: Page, id: string) => bidiFree(await page.getByTestId(id).innerText());
/** A test id's text (bidi isolates removed: numbers are wrapped in them) contains `part`. */
const expectText = (page: Page, id: string, part: string | RegExp) =>
  typeof part === 'string' ? expect.poll(() => text(page, id)).toContain(part) : expect.poll(() => text(page, id)).toMatch(part);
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
const lastCall = (w: PlansWorld, call: string) => [...w.calls].reverse().find((c) => c.call === call);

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

test.afterAll(() => {
  expect(errors, 'console errors').toEqual([]);
});

test('A. a trial chooses its plan and packs: the live total, then the order with its lines', async ({ page }) => {
  const today = cairoToday();
  const trialEnds = addDays(today, 6);
  const w = world({
    view: {
      state: 'trialing', plan: { code: 'learning', name: LEARNING.name }, period: null, trialEndsAt: trialEnds, currentPeriodEnd: null, currentPeriodStart: null, daysLeft: 6,
      cancellable: false,
    },
    planState: { entitlements: learningOn, learningStorage: { usedBytes: 1.2 * GiB, limitBytes: 5 * GiB, baseBytes: 5 * GiB, addonBytes: 0 }, change: { available: false, blockedBy: 'trial' } },
    checkout: { available: true, periods: [{ period: 'month', amountGross: 1640, currency: 'EGP' }, { period: 'year', amountGross: 16400, currency: 'EGP' }], periodStart: trialEnds },
  });
  await ownerPage(page, w, { lang: 'ar', width: 1440 });
  await openSubscription(page);

  await test.step('«باقتك»: the trial plan includes «التعلّم» and 5 GB; the checkout offers both plans, Learning first', async () => {
    await expect(page.getByTestId(PLAN_TID.include('learning'))).toContainText('التعلّم: المقررات والدروس والاختبارات الإلكترونية');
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
    await page.getByTestId(TID.subscription.cart.continue).click();
    await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible();
    expect(lastCall(w, `POST ${API.saas.subscriptionOrders.create}`)?.body).toEqual({ period: 'month', planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    await expect.poll(() => text(page, TID.subscription.cart.amount)).toBe('1,940 ج.م');
    await expect(page.getByTestId(PLAN_TID.line(1))).toContainText('باقة التعلّم');
    await expectText(page, PLAN_TID.line(2), /×\s2/);
    await axeAll(page, 'method list with lines ar 1440');
    await page.setViewportSize({ width: 390, height: 844 });
    await switchLanguage(page, 'en');
    await expectText(page, PLAN_TID.line(2), /Extra learning storage 5 GB ×\s2/);
    await axeAll(page, 'method list with lines en 390');
  });
});

test('B. Basic → Learning mid-period: the prorated quote, the day moves, confirmed → the change order', async ({ page }) => {
  const w = world({});
  await ownerPage(page, w, { lang: 'en', width: 390 });
  await openSubscription(page);
  await expect(page.getByTestId(PLAN_TID.include('learning'))).toContainText('No Learning');

  await test.step('the quote: 12 days of 30 = EGP 200, its line and days, then +2 packs = EGP 320', async () => {
    await page.getByTestId(PLAN_TID.change).click();
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toBeVisible();
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe('EGP 200');
    await expect(page.getByTestId(PLAN_TID.changeLine(1))).toContainText('Upgrade to the Learning plan');
    await expectText(page, PLAN_TID.changeLine(1), '12 days');
    await expectText(page, PLAN_TID.quoteAfter, '5 GB');
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).fill('2');
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).blur();
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe('EGP 320');
    await expectText(page, PLAN_TID.quoteAfter, '15 GB');
    expect(lastCall(w, `POST ${API.saas.subscriptionOrders.changeQuote}`)?.body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    await axeAll(page, 'upgrade dialog en 390');
  });

  await test.step('the day moved: 409 change_quote_changed shows the new quote; confirmed again → the method list', async () => {
    w.priceMovesOnce = true;
    await page.getByTestId(PLAN_TID.changeConfirm).click();
    await expect(page.getByTestId(PLAN_TID.quoteChanged)).toContainText('The amount due has changed');
    const fresh = quoteFor(w, { planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 } });
    expect(fresh.totalGross).toBe(293.33);
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe('EGP 293.33');
    await page.getByTestId(PLAN_TID.changeConfirm).click();
    await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible();
    expect(lastCall(w, `POST ${API.saas.subscriptionOrders.change}`)?.body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: 293.33 });
    await expect.poll(() => text(page, TID.subscription.cart.amount)).toBe('EGP 293.33');
    await expectText(page, PLAN_TID.line(1), '11 days');
    await axeAll(page, 'change order method list en 390');
  });

  await test.step('axe: the upgrade dialog in Arabic at 1440', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchLanguage(page, 'ar');
    w.billing = { ...w.billing, openOrder: null };
    await openSubscription(page);
    await page.getByTestId(PLAN_TID.change).click();
    await expect.poll(() => text(page, PLAN_TID.changeTotal)).toMatch(/ج\.م$/);
    await expect(page.getByTestId(PLAN_TID.changeLine(1))).toContainText('ترقية إلى باقة التعلّم');
    await axeAll(page, 'upgrade dialog ar 1440');
  });
});

test('C. «زيادة المساحة» on the Learning plan: one more pack quoted and ordered', async ({ page }) => {
  const w = learningActive(1, 9.6);
  w.billing = { ...w.billing, invoices: [invoiceWithLines()] };
  await ownerPage(page, w, { lang: 'ar', width: 1440 });
  await openSubscription(page);
  await expect(page.getByTestId(PLAN_TID.storage)).toHaveAttribute('data-level', 'warn');
  await expect(page.getByTestId(PLAN_TID.packsInForce)).toContainText('حزمة واحدة');
  await expectText(page, TID.subscription.invoices, /مساحة تعلّم إضافية 5 جيجابايت ×\s2/);
  await axeAll(page, 'Learning plan, storage near full ar 1440');
  await page.getByTestId(PLAN_TID.addStorage).click();
  await expect(page.getByTestId(PLAN_TID.changeDialog)).toHaveAttribute('data-kind', 'storage');
  await expect.poll(() => text(page, PLAN_TID.changeTotal)).toBe('60 ج.م');
  await expectText(page, PLAN_TID.changeLine(1), '12 يومًا');
  await axeAll(page, 'add storage dialog ar 1440');
  await page.getByTestId(PLAN_TID.changeConfirm).click();
  await expect(page.getByTestId(TID.subscription.cart.checkout)).toBeVisible();
  expect(lastCall(w, `POST ${API.saas.subscriptionOrders.change}`)?.body).toEqual({ planCode: 'learning', addons: { [SAAS_STORAGE_ADDON]: 2 }, expectedGross: 60 });
});

test('D. «تغيير الباقة عند التجديد»: fewer packs warn over the limit; Basic warns «التعلّم» stops; both saved', async ({ page }) => {
  const w = learningActive(2, 12);
  await ownerPage(page, w, { lang: 'ar', width: 390 });
  await openSubscription(page);

  await test.step('one pack fewer: the files (12 GB) exceed the renewal\'s 10 GB — saved, the card names it', async () => {
    await page.getByTestId(PLAN_TID.renewal).click();
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toBeVisible();
    await expect(page.getByTestId(PLAN_TID.renewalSave)).toBeDisabled();
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).fill('1');
    await page.getByTestId(PLAN_TID.addonQty(SAAS_STORAGE_ADDON)).blur();
    await expect(page.getByTestId(PLAN_TID.warnOver)).toContainText('لن يُحذف أي ملف');
    await expect.poll(() => text(page, PLAN_TID.renewalPrice)).toBe('1,790 ج.م');
    await axeAll(page, 'renewal dialog ar 390');
    await page.getByTestId(PLAN_TID.renewalSave).click();
    await expect(page.getByTestId(PLAN_TID.renewalDialog)).toHaveCount(0);
    expect(lastCall(w, `PUT ${API.saas.subscriptionBilling.renewal}`)?.body).toEqual({ planCode: 'learning', period: 'month', addons: { [SAAS_STORAGE_ADDON]: 1 } });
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
    await page.getByTestId(PLAN_TID.renewalSave).click();
    expect(lastCall(w, `PUT ${API.saas.subscriptionBilling.renewal}`)?.body).toEqual({ planCode: 'standard', period: 'year', addons: { [SAAS_STORAGE_ADDON]: 0 } });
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
});

test('E. a renewal paid early: the day upgrades become possible, no change offered', async ({ page }) => {
  const today = cairoToday();
  const from = addDays(today, 5);
  const w = learningActive(1, 2);
  w.view = {
    ...w.view, currentPeriodStart: from, currentPeriodEnd: addDays(from, 29),
    planState: { ...w.view.planState!, addons: [packsRow(1, { pendingQuantity: 1, pendingFrom: from })], change: { available: false, blockedBy: 'renewal_paid' } },
  };
  await ownerPage(page, w, { lang: 'en', width: 1440 });
  await openSubscription(page);
  const blocked = page.getByTestId(PLAN_TID.changeBlocked);
  await expect(blocked).toHaveAttribute('data-why', 'renewal_paid');
  await expect(blocked).toContainText('You can upgrade or add storage from');
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${from}T12:00:00Z`));
  expect(bidiFree(await blocked.innerText())).toContain(shown);
  await expect(page.getByTestId(PLAN_TID.change)).toHaveCount(0);
  await expect(page.getByTestId(PLAN_TID.addStorage)).toHaveCount(0);
  await axeVariants(page, 'renewal paid', () => openSubscription(page));
});

test('F. the grace: the banner «يستمر التعلّم في باقتك حتى …» → «اختيار الباقة» opens the renewal choice', async ({ page }) => {
  const today = cairoToday();
  const until = addDays(today, 10);
  const w = world({
    view: { currentPeriodEnd: until },
    planState: { entitlements: { learning: true, video: true, source: { learning: 'grace', video: 'grace' }, graceUntil: until }, learningGraceUntil: until },
  });
  await ownerPage(page, w, { lang: 'ar', width: 1440 });
  await page.goto(`${center.url}/`);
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
});

test('G. «التعلّم»: the meter with the packs and «زيادة المساحة»; an upload refused offers it too', async ({ page }) => {
  const w = learningActive(1, 9.6);
  w.usage = {
    storage: { used: 9.6 * GiB, reserved: 0, limit: 10 * GiB, source: 'addon' }, bandwidth: { used: 0, limit: 0, source: 'default' },
    transcodeMinutes: { used: 0, limit: 0, source: 'default' }, queue: { items: 0, etaSec: null },
  };
  const auth = await ownerPage(page, w, { lang: 'ar', width: 1440 });
  const api = ApiSession.fromLogin(page, center.url, auth);

  await test.step('the overview: «حسب الباقة + مساحة إضافية», the parts, «اقتربت…», «زيادة المساحة» → the dialog', async () => {
    await page.goto(`${center.url}/learning`);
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
    await page.goto(`${center.url}/learning/media`);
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
    w.uploadRefusal = { used: 9.6 * GiB, reserved: 0, limit: 10 * GiB, upsell: 'addon', owner: true };
    await page.goto(`${center.url}/learning/lessons/${lesson.id}`);
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    await page.getByTestId(LRN_TID.lesson.upload).setInputFiles({ name: 'ملخص.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
    const upsell = page.getByTestId('lrn-quota-upsell');
    await expect(upsell).toHaveText('زيادة المساحة');
    await axeAll(page, 'upload refused toast ar 1440');
    await upsell.click();
    await expect(page.getByTestId(PLAN_TID.changeDialog)).toBeVisible();
  });
});

test('H. /signup?plan=standard: the Basic plan summarized, the trial is the Learning plan', async ({ page }) => {
  watchErrors(page.context(), errors);
  await page.route((u) => new URL(u.toString()).pathname === API.saas.plans, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      plans: [BASIC, LEARNING].map((p) => ({ code: p.code, name: p.name, tagline: p.tagline, features: [], highlight: p.code === 'learning', trialDays: 14, prices: p.prices.map((x) => ({ ...x, currency: 'EGP' })), entitlements: p.entitlements, includedStorageBytes: p.includedStorageBytes })),
      vatRate: 0.14, currency: 'EGP', addons: [PACK],
    }),
  }));
  await page.route((u) => new URL(u.toString()).pathname === API.saas.signup.config, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'instant', texts: null, legalVersions: {}, salesWhatsApp: null }),
  }));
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
});

/** A paid invoice of a Phase 10 order: Learning + 2 packs (its lines). */
function invoiceWithLines(): SaasInvoiceDto {
  const today = cairoToday();
  const start = addDays(today, -18);
  const end = addDays(today, 11);
  const base = { period: 'month' as const, periodStart: start, periodEnd: end, prorated: false, days: null, periodDays: null };
  return {
    ref: '11111111-1111-4111-8111-111111111111', number: 'SUB-2026-000777', odooName: 'ECMS/2026/00777', kind: 'initial', state: 'paid', period: 'month', periodStart: start, periodEnd: end,
    amountGross: 1940, amountTotal: 1940, amountResidual: 0, currency: 'EGP', invoiceDate: start, dueDate: start, paidAt: `${start}T10:00:00Z`, pendingReference: null, cancelReason: null,
    payable: false, pdfUrl: null, createdAt: `${start}T10:00:00Z`,
    lines: [
      { ...base, lineNo: 1, kind: 'plan', code: 'learning', name: LEARNING.name, productCode: 'ECMS-LRN-M', quantity: 1, unitGross: 1640, amountGross: 1640, listGross: 1640, description: L('', '') },
      { ...base, lineNo: 2, kind: 'addon', code: SAAS_STORAGE_ADDON, name: PACK.name, productCode: 'ECMS-STG5-M', quantity: 2, unitGross: 150, amountGross: 300, listGross: 150, description: L('', '') },
    ],
  };
}
