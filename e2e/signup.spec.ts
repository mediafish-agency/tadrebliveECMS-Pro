/**
 * Self-signup through the front door (docs/SAAS-DESIGN.md §5.4, §9 Phase 1; docs/SALES.md):
 *  1. assisted (the live default until M1.3): the wizard in English → «طلبك وصل» → the request awaits approval in
 *     the console's «طلبات التسجيل» (Phase 7: on the console's own host; the menu badge counts it; the dialog names the owner's language) → «اعتماد» provisions the center
 *     → the owner signs in on the new center in the signup's language → «ابدأ مركزك في خمس خطوات» on the home page;
 *  2. instant with OTP_DELIVERY=log (codes read from the fake Odoo's /__otp): the wizard in Arabic → the code →
 *     provisioning → «الدخول إلى مركزك» → the handoff lands the owner signed in on the center, the `#handoff=` fragment
 *     gone from the address bar and from history, the checklist shown;
 *  3. `/signup` on a center host is a full redirect to the platform's `/signup` (query kept).
 * Public forms carry the time trap: step 3 within 3 s of step 1 is refused (form_rejected too_fast), so the wizard
 * waits that out like a person would.
 */
import { expect, test, type Page } from '@playwright/test';
import { API, SAAS_TRIAL_PLAN, TID, type CenterSubscriptionView, type SignupMode } from '@ecms/shared';
import { Api, DOOR, centerAt, freshPage, getPlatformSetting, otpCode, ownerApi, provisionCenter, setSignupMode, shownMobile, signIn, uniqueMobile, uniqueSlug, type Watch } from './helpers/door.js';
import { fillIn } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

const PASSWORD = 'Owner-pw-2026';
let modeBefore: SignupMode | null = null;
const watches: Watch[] = [];
/** the center the assisted flow created (step 3 reuses its host) */
let assistedSlug = '';

test.beforeAll(async () => {
  modeBefore = (await getPlatformSetting<{ mode: SignupMode }>(await ownerApi(), 'signup')).mode;
});

test.afterAll(async () => {
  if (modeBefore) await setSignupMode(await ownerApi(), modeBefore);
  for (const w of watches) expect(w.googleOrMeta, 'Google / Meta requests').toEqual([]);
});

/** The /signup header's language toggle (the wizard has no shell). */
async function wizardLanguage(page: Page, lang: 'ar' | 'en'): Promise<void> {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  if ((await page.locator('html').getAttribute('dir')) !== dir) await page.getByTestId(TID.shell.langToggle).first().click();
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
}

async function pickFirstOption(page: Page, testId: string): Promise<void> {
  await page.getByTestId(testId).click();
  await page.getByRole('option').first().click();
  await expect(page.getByRole('option')).toHaveCount(0);
}

/** Step 1 «بياناتك»; returns when step 1 was sent (the time trap counts from here). */
async function details(page: Page, name: string, phone: string): Promise<number> {
  await page.getByTestId(TID.signup.ownerName).fill(name);
  await fillIn(page.getByTestId(TID.signup.phone), phone);
  await page.getByTestId(TID.signup.terms).check();
  await page.getByTestId(TID.signup.privacy).check();
  const started = page.waitForResponse((r) => new URL(r.url()).pathname === API.saas.signup.start && r.request().method() === 'POST');
  await page.getByTestId(TID.signup.start).click();
  const res = await started;
  expect(res.status(), `signup start: ${await res.text()}`).toBeLessThan(300);
  return Date.now();
}

/** Step 3 «بيانات مركزك»; waits out the 3-second time trap before «إنشاء المركز». */
async function centerStep(page: Page, slug: string, startedAt: number, nameEn: string | null): Promise<void> {
  await expect(page.getByTestId(TID.signup.centerNameAr)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(TID.signup.centerNameAr).fill('مركز الفجر التعليمي');
  if (nameEn) await page.getByTestId(TID.signup.centerNameEn).fill(nameEn);
  await page.getByTestId(TID.signup.slug).fill(slug);
  await expect(page.getByTestId(TID.signup.slugStatus)).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });
  await pickFirstOption(page, TID.signup.governorate);
  await pickFirstOption(page, TID.signup.studentsRange);
  await page.getByTestId(TID.signup.password).fill(PASSWORD);
  const wait = startedAt + 3_500 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait); // a person takes longer than the time trap's 3 s
  await page.getByTestId(TID.signup.complete).click();
}

test('assisted (default): the wizard → awaiting approval in /admin → «اعتماد» → the owner signs in, in the signup language → the checklist', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  await setSignupMode(await ownerApi(), 'assisted');
  const phone = uniqueMobile();
  const slug = uniqueSlug('qa');
  assistedSlug = slug;

  await test.step('the wizard in English: no code is sent, the request is received', async () => {
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    await page.goto(`${DOOR.url}/signup`);
    await expect(page.getByTestId(TID.signup.ownerName)).toBeVisible();
    await wizardLanguage(page, 'en');
    const startedAt = await details(page, 'Sara Adel', phone.local);
    // assisted: straight to the center's details (no «تأكيد الرقم» step)
    await expect(page.getByTestId(TID.signup.otp)).toHaveCount(0);
    await centerStep(page, slug, startedAt, 'Dawn Learning Center');
    await expect(page.getByTestId(TID.signup.assistedDone)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(TID.signup.assistedDone)).toContainText(shownMobile(phone.local));
    expect(w.errors).toEqual([]);
    expect(w.thirdParty).toEqual([]);
    await ctx.close();
  });

  await test.step('the console (Phase 7: its own host): the badge counts it; the dialog names English; «اعتماد» provisions the center', async () => {
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    await signIn(page, DOOR.consoleUrl, DOOR.ownerEmail, DOOR.ownerPassword);
    await expect(page.getByTestId(TID.shell.navBadge('signups')).first()).toBeAttached();
    await page.goto(`${DOOR.consoleUrl}/signups`);
    const row = page.getByTestId(TID.list.table).locator('tr', { hasText: slug }).first();
    await expect(row).toBeVisible();
    await row.click();
    const approve = page.getByTestId(TID.admin.signupApprove);
    await expect(approve).toBeVisible();
    await expect(page.locator('tui-dialog, [role="dialog"]').first()).toContainText(/English|الإنجليزية/);
    await approve.click();
    await expect(page.getByTestId(TID.admin.signupApproved)).toBeVisible({ timeout: 90_000 });
    expect(w.errors).toEqual([]);
    await ctx.close();

    const owner = await ownerApi();
    const signup = await owner.search<{ status: string; slug: string }>('signup', { domain: ['slug', '=', slug], fields: ['status', 'slug'] });
    expect(signup.records[0]?.status).toBe('done');
  });

  await test.step('the owner signs in on the new center: English, the onboarding checklist', async () => {
    const { page, ctx, w } = await freshPage(browser, { viewport: { width: 390, height: 844 } });
    watches.push(w);
    await page.goto(`${centerAt(slug)}/admin/login`);
    await page.getByTestId(TID.login.login).fill(phone.local);
    await page.getByTestId(TID.login.password).fill(PASSWORD);
    await page.getByTestId(TID.login.submit).click();
    await expect(page.getByTestId(TID.onboarding.card)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', /^en\b/);
    await expect(page.locator(`[data-testid^="onboarding-step-"]`)).toHaveCount(5);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal overflow at 390 px').toBeLessThanOrEqual(0);

    // the trial: the shell's banner counts the days and leads to «اشتراك المركز», where billing (off in Phase 1)
    // turns «الاشتراك الآن» into «التواصل معنا»
    await expect(page.getByTestId(TID.subscription.banner)).toContainText(/14/);
    await page.goto(`${centerAt(slug)}/admin/subscription`);
    await expect(page.getByTestId(TID.subscription.page)).toBeVisible();
    await expect(page.getByTestId(TID.subscription.state)).toHaveAttribute('data-subscription-state', 'trialing');
    await expect(page.getByTestId(TID.subscription.daysLeft)).toContainText(/14/);
    await page.getByTestId(TID.subscription.subscribe).click();
    await expect(page.locator('#subscription-contact')).toBeVisible();
    expect(w.errors).toEqual([]);
    await ctx.close();
  });
});

test('instant (OTP_DELIVERY=log): the code from the fake Odoo → provisioning → the handoff lands the owner signed in, the fragment gone', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  await setSignupMode(await ownerApi(), 'instant');
  const phone = uniqueMobile();
  const slug = uniqueSlug('qi');
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const navigations: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });

  await page.goto(`${DOOR.url}/signup`);
  await expect(page.getByTestId(TID.signup.ownerName)).toBeVisible();
  await wizardLanguage(page, 'ar');
  const sentAt = Date.now();
  const startedAt = await details(page, 'عمر نبيل', phone.local);

  await test.step('«تأكيد الرقم»: the code sent by SMS, typed in (the last digit submits)', async () => {
    await expect(page.getByTestId(TID.signup.otp)).toBeVisible();
    await expect(page.getByTestId(TID.signup.channel).first()).toHaveAttribute('data-channel', 'sms');
    await expect(page.getByTestId(TID.signup.resend)).toHaveAttribute('data-resend', 'wait');
    const code = await otpCode(phone.e164, sentAt, 'signup');
    await page.getByTestId(TID.signup.otp).fill(code);
  });

  await test.step('«بيانات مركزك» → «تجهيز مركزك» (≤ 60 s) → «الدخول إلى مركزك»', async () => {
    await centerStep(page, slug, startedAt, null);
    const completedAt = Date.now();
    await expect(page.getByTestId(TID.signup.enter)).toBeVisible({ timeout: 90_000 });
    const provisionMs = Date.now() - completedAt;
    console.log(`instant signup: center ready ${provisionMs} ms after «إنشاء المركز»`);
    expect(provisionMs, 'provisioned within 60 s (§9 acceptance)').toBeLessThanOrEqual(60_000);
    await page.getByTestId(TID.signup.enter).click();
    await page.waitForURL((u) => u.hostname === new URL(centerAt(slug)).hostname, { timeout: 20_000 });
  });

  await test.step('the center: signed in, the checklist, no handoff token left in the URL or history', async () => {
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(TID.onboarding.card)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', /^ar\b/);
    expect(navigations.some((u) => u.includes('#handoff=')), 'the handoff link was followed').toBe(true);
    expect(new URL(page.url()).hash, 'the address bar').toBe('');
    expect(await page.evaluate(() => location.href.includes('handoff')), 'the location').toBe(false);
    // a reload keeps the session (the refresh cookie the handoff set), still without any fragment
    await page.reload();
    await expect(page.getByTestId(TID.onboarding.card)).toBeVisible();
    // the token is single use: going back to the handoff link does not sign anyone in again
    const used = navigations.find((u) => u.includes('#handoff='))!;
    const { page: other, ctx: otherCtx } = await freshPage(browser);
    await other.goto(used);
    await expect(other.getByTestId(TID.login.form)).toBeVisible({ timeout: 15_000 });
    await expect(other.getByTestId(TID.shell.sidebar)).toHaveCount(0);
    // the link's fallback: the sign-in form waits with the owner's mobile filled in, and the fragment is gone
    await expect(other.getByTestId(TID.login.login)).toHaveValue(phone.local);
    expect(new URL(other.url()).hash).toBe('');
    await otherCtx.close();
  });

  const owner = await ownerApi();
  const signup = await owner.search<{ status: string }>('signup', { domain: ['slug', '=', slug], fields: ['status'] });
  expect(signup.records[0]?.status).toBe('done');
  // a 14-day trial of the standard plan
  const center = await Api.login(centerAt(slug), phone.local, PASSWORD);
  const sub = await center.get<CenterSubscriptionView>(API.saas.subscription);
  // Phase 10: every new trial is on the Learning plan (SAAS_TRIAL_PLAN), whatever `?plan=` preferred
  expect(sub).toMatchObject({ state: 'trialing', plan: { code: SAAS_TRIAL_PLAN }, daysLeft: 14 });
  await center.dispose();
  expect(w.errors).toEqual([]);
  expect(w.thirdParty).toEqual([]);
  await ctx.close();
});

test('«ابدأ مركزك في خمس خطوات»: steps detected from the center\'s data, «طباعة» counts, «إخفاء القائمة» hides it for good; founding centers never see it', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const owner = await ownerApi();
  const trial = await provisionCenter(owner, { planCode: 'standard' });
  const founding = await provisionCenter(owner, { planCode: 'founding' });
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const card = page.getByTestId(TID.onboarding.card);
  const progress = () => card.locator('progress').evaluate((p: HTMLProgressElement) => `${p.value}/${p.max}`);
  const done = (key: string) => page.getByTestId(TID.onboarding.step(key)).locator('xpath=..');

  await signIn(page, `${trial.url}/admin`, trial.ownerPhone, trial.ownerPassword);
  await expect(card).toBeVisible();
  expect(await progress()).toBe('0/5');
  await expect(page.getByTestId(TID.onboarding.step('logo'))).toHaveAttribute('aria-current', 'step');

  // a student (through the API, as the owner) → «استورد طلابك» done
  const center = await Api.login(trial.url, trial.ownerPhone, trial.ownerPassword);
  const student = await center.post<{ id: number }>(API.m('student'), { nameAr: 'طالب التجربة الأول' });
  await page.reload();
  await expect(card).toBeVisible();
  await expect.poll(progress).toBe('1/5');
  await expect(done('students')).toHaveClass(/\bdone\b/);

  // the cards page's «طباعة» → «اطبع بطاقات الطلاب» done
  await page.goto(`${trial.url}/admin/print/cards?ids=${student.id}`);
  const printed = page.waitForResponse((r) => new URL(r.url()).pathname === API.onboarding.cardsPrinted);
  await page.getByTestId('cards-print').click();
  expect((await printed).status()).toBeLessThan(300);
  await page.goto(`${trial.url}/admin`);
  await expect.poll(progress).toBe('2/5');
  await expect(done('cards')).toHaveClass(/\bdone\b/);

  // «إخفاء القائمة» asks first, then the card is gone, also after a reload
  await page.getByTestId(TID.onboarding.dismiss).click();
  await page.getByTestId('confirm-ok').click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
  await expect(card).toHaveCount(0);
  const state = await center.get<{ visible: boolean; hiddenBy: string | null }>(API.onboarding.state);
  expect(state).toMatchObject({ visible: false, hiddenBy: 'dismissed' });
  await center.dispose();
  await ctx.close();

  // a founding center (established): no checklist
  const f = await freshPage(browser);
  watches.push(f.w);
  const asked = f.page.waitForResponse((r) => new URL(r.url()).pathname === API.onboarding.state, { timeout: 20_000 });
  await signIn(f.page, `${founding.url}/admin`, founding.ownerPhone, founding.ownerPassword);
  // the home page asks for the checklist's state (the API says hidden: established), then shows the KPIs alone
  expect(await (await asked).json()).toMatchObject({ visible: false, hiddenBy: 'established' });
  await expect(f.page.getByTestId('kpi-activeStudents')).toBeVisible();
  await expect(f.page.getByTestId(TID.onboarding.card)).toHaveCount(0);
  expect(w.errors).toEqual([]);
  expect(f.w.errors).toEqual([]);
  await f.ctx.close();
});

test('/signup on a center host goes to the platform (a full redirect, the query kept)', async ({ browser }) => {
  expect(assistedSlug, 'the assisted test made a center').not.toBe('');
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${centerAt(assistedSlug)}/signup?utm_source=e2e`);
  await page.waitForURL(`${DOOR.url}/signup?utm_source=e2e`);
  await expect(page.getByTestId(TID.signup.ownerName)).toBeVisible();
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('signup off: /signup says so and points to the demo request', async ({ browser }) => {
  await setSignupMode(await ownerApi(), 'off');
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${DOOR.url}/signup`);
  await expect(page.getByTestId('signup-closed')).toBeVisible();
  await expect(page.getByTestId('signup-demo')).toHaveAttribute('href', /\/demo$/);
  expect(w.errors).toEqual([]);
  await ctx.close();
});
