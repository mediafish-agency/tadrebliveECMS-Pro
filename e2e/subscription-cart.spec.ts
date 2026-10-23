/**
 * «اشتراك المركز» in CART mode against the FAKE Odoo v1.2 (W1; docs/CART-PAYMENTS-PLAN.md §C, §D): every Fawry method
 * hosted in ECMS, one page per method, the order created when the owner continues to payment and the invoice only once
 * the money is in.
 *   A. (AR, 1440) the card page has NO card input (v1.3): «إضافة بطاقة جديدة» opens the fake Fawry plugin page as a
 *      TOP-LEVEL navigation (never a frame); «Cancel» and a card the plugin refuses come back with their message (the
 *      query removed); a card added comes back preselected with «تمت إضافة البطاقة •••• 0002. اضغط «دفع» لإتمام الدفع.»
 *      → «دفع» → Fawry's 3DS page (top-level) → «Approve» → the result page → paid, the invoice PDF once mirrored, the
 *      banner gone; the fake Odoo never saw a card;
 *   B. (EN, 390 px) a Mastercard added → paid → the bank's 3DS declined → the result page's reason → «Try again» → the
 *      card page → «Remove» (confirm) → no saved card → a frictionless card added → paid at once;
 *   C. (AR, 390 px) Pay at Fawry: the reference (LTR, grouped, copy, «صالح حتى»), «البدء من جديد» (confirm) → a new
 *      reference → paid at an outlet → polled to paid;
 *   D. (EN, 1440) wallet R2P: the wallet number → «افتح تطبيق المحفظة ووافق على طلب الدفع» → approved → paid;
 *   E. (AR, 1440) wallet QR → start over → myFawry: the deep link button + the QR → paid in the app;
 *   F. a LOCKED center pays from the paywall (a frictionless card added through the plugin) and is back in the full app;
 *   G. the console lists the paid orders; the PCI scan (e2e/helpers/pci-scan.ts) finds no card number or CVV in the
 *      API's log or in a data dump of the platform and center databases.
 * 0 console errors throughout. Run against e2e/helpers/billing-stack.sh (API + ng serve +
 * the fake Odoo; this spec switches billing.mode to cart and back):
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:<odoo> E2E_PLATFORM_DB=<the stack's platform DB> \
 *   npx playwright test --project=chromium e2e/subscription-cart.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import {
  API, TID,
  type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus, type SearchResponse,
} from '@ecms/shared';
import { PlatformApi, watchAccess, type AccessWatch } from './helpers/access.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';
import { pciScan, type PciCard } from './helpers/pci-scan.js';
import { bidiFree, pathIs } from './helpers/ui.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const PLATFORM_DB = process.env['E2E_PLATFORM_DB'] ?? '';
const API_LOG = resolve(process.cwd(), '.tmp/billing-stack/api.log');
const PASSWORD = 'Owner#2026x';
const MONTHLY = 1140;
const YEARLY = 11400;

/**
 * The fake plugin's test cards (fake-odoo-server.ts PLUGIN_CARDS), each with its own CVV so the PCI scan can tell them
 * apart: they are typed ONLY on the fake Fawry plugin page — none may ever appear in ECMS's log or databases.
 */
const CARDS = {
  approved3ds: { pan: '4000000000000002', cvv: '739' },
  mastercard: { pan: '5123450000000008', cvv: '416' },
  refused: { pan: '4000000000000069', cvv: '582' },
  frictionless: { pan: '4111111111111111', cvv: '927' },
} as const satisfies Record<string, PciCard>;
const NOTICE_AR = 'تُكتب بيانات بطاقتك في صفحة فوري الآمنة، ولا تمر على ECMS ولا تُحفظ لدينا؛ تحفظ فوري البطاقة لتدفع بها لاحقًا.';

interface Center {
  id: number;
  slug: string;
  url: string;
  phone: string;
}

const fake = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(ODOO + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(res.ok, `fake Odoo ${path} → ${res.status}`).toBe(true);
  return (await res.json()) as T;
};

async function createCenter(platform: PlatformApi, slug: string, phone: string): Promise<Center> {
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز السلة ${slug.slice(-4)}`, ownerName: 'أ. هالة سمير', ownerPhone: phone, ownerPassword: PASSWORD, subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { id: r.tenantId, slug, url: centerUrl(slug), phone };
}

async function ensurePrices(platform: PlatformApi): Promise<void> {
  // the Basic (standard) plan's own prices: since platform 0018 the Learning plan and the storage pack have theirs, so
  // «any active price» no longer means the Basic plan has one on a fresh stack
  const plan = (await platform.call<SearchResponse>('POST', API.search('saas-plan'), { domain: ['code', '=', 'standard'], fields: ['id'], limit: 1 })).records[0]!;
  const prices = await platform.call<SearchResponse>('POST', API.search('saas-plan-price'), {
    domain: { and: [['active', '=', true], ['planId', '=', plan.id]] }, fields: ['period'], limit: 10,
  });
  if (prices.total) return;
  await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period: 'month', amountGross: MONTHLY, active: true });
  await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period: 'year', amountGross: YEARLY, active: true });
}

/**
 * The owner signs in (helpers/access.ts signIn without reading the answer's body: the app may load another document right
 * after the login, and a body read then fails with «navigated away from»).
 */
async function ownerSignIn(page: Page, baseUrl: string, login: string, password: string): Promise<void> {
  await page.goto(`${baseUrl}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);
  const response = page.waitForResponse((r) => pathIs(r.url(), API.auth.login) && r.request().method() === 'POST');
  await page.getByTestId(TID.login.submit).click();
  const res = await response;
  expect(res.ok(), `login as ${login}: HTTP ${res.status()}`).toBe(true);
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
}

async function ownerPage(browser: Browser, c: Center, opts: { lang?: 'ar' | 'en'; width?: number } = {}): Promise<{ page: Page; ctx: BrowserContext; watch: AccessWatch }> {
  const w = opts.width ?? 1440;
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: w, height: w < 600 ? 844 : 900 }, isMobile: w < 600, hasTouch: w < 600 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const watch = watchAccess(ctx);
  const page = await ctx.newPage();
  await ownerSignIn(page, c.url, c.phone, PASSWORD);
  if (opts.lang) await switchLanguage(page, opts.lang);
  return { page, ctx, watch };
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** The order ref of the page's URL (`…/subscription/<checkout|pay|result>/<ref>…`). */
const orderRefOf = (page: Page) => /\/subscription\/(?:checkout|pay|result)\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? '';

/** «الاستمرار إلى الدفع» from the subscription page (the details on the first time), then the method list. */
async function continueToPayment(p: Page, c: Center, opts: { period?: 'month' | 'year' } = {}): Promise<string> {
  await p.goto(`${c.url}/subscription`);
  await expect(p.getByTestId(TID.subscription.cart.continue)).toBeVisible({ timeout: 30_000 });
  if (opts.period) await p.getByTestId(TID.subscription.period(opts.period)).check();
  const email = p.getByTestId(TID.subscription.detailsField('email'));
  if (await email.count()) await email.fill('billing@example.com');
  await p.getByTestId(TID.subscription.cart.continue).click();
  await expect(p.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
  return orderRefOf(p);
}

async function chooseMethod(p: Page, code: 'card' | 'pay_at_fawry' | 'wallet' | 'myfawry'): Promise<void> {
  await p.getByTestId(TID.subscription.cart.method(code)).click();
  await p.getByTestId(TID.subscription.cart.methodNext).click();
}

/**
 * «إضافة بطاقة جديدة» → the fake Fawry plugin page (the main frame: a top-level navigation) → the card typed THERE →
 * «Add card» (or «Cancel») → Odoo's card return → back on the order's card page, the return query already removed.
 */
async function addCardOnFawry(p: Page, ref: string, card: PciCard | 'cancel'): Promise<void> {
  await p.getByTestId(TID.subscription.cart.addCard).click();
  await p.waitForURL((u) => u.href.startsWith(`${ODOO}/atfawry/plugin/card-token?`), { timeout: 45_000 });
  expect(p.frames(), 'the plugin page is the main frame').toHaveLength(1);
  if (card === 'cancel') await p.getByTestId('fawry-plugin-cancel').click();
  else {
    await p.getByTestId('fawry-plugin-number').fill(card.pan);
    await p.getByTestId('fawry-plugin-expiry').fill('09/30');
    await p.getByTestId('fawry-plugin-cvv').fill(card.cvv);
    await p.getByTestId('fawry-plugin-add').click();
  }
  await p.waitForURL((u) => u.pathname.endsWith(`/subscription/pay/${ref}/card`), { timeout: 45_000 });
  await expect(p.getByTestId(TID.subscription.cart.cardPage)).toBeVisible();
  // the page read the return once and took it out of the address bar
  await expect.poll(() => new URL(p.url()).search).toBe('');
}

/** No card input exists on the page (v1.3): only the saved cards' radios. */
async function expectNoCardInput(p: Page): Promise<void> {
  expect(await p.locator('input[autocomplete^="cc-"], input[inputmode="numeric"], iframe, form[action]').count()).toBe(0);
  for (const t of await p.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).type))) expect(t).toBe('radio');
}

/** The result page says paid (the boot is read again meanwhile). */
async function expectPaid(p: Page): Promise<void> {
  await expect(p.getByTestId(TID.subscription.cart.resultState('paid'))).toBeVisible({ timeout: 60_000 });
}

let restore: (() => Promise<void>) | null = null;
test.afterAll(async () => {
  await restore?.();
});

test('cart mode: every Fawry method inside ECMS, the paywall, the console, no card data anywhere', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (the fake Odoo of e2e/helpers/billing-stack.sh)');
  test.setTimeout(20 * 60_000);
  const stamp = Date.now().toString(36);
  const phone = (n: number) => `012${String((Date.now() + n) % 100_000_000).padStart(8, '0')}`;

  const { platform, centers } = await test.step('console: prices, six trial centers, billing on in CART mode for them, a ping', async () => {
    const auth = await loginAs(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
    const platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
    await ensurePrices(platform);
    const centers: Center[] = [];
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) centers.push(await createCenter(platform, `cart-${k}-${stamp}`, phone(centers.length + 1)));
    const before = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    const ids = [...new Set([...before.value.testTenantIds, ...centers.map((c) => c.id)])];
    await platform.call('PUT', API.platform.settings('billing'), { value: { ...before.value, enabled: true, testTenantIds: ids, mode: 'cart' }, version: before.version });
    restore = async () => {
      const headers = { Authorization: `Bearer ${auth.accessToken}`, 'content-type': 'application/json' };
      const url = CONSOLE_API + API.platform.settings('billing');
      const now = (await (await fetch(url, { headers })).json()) as PlatformSettingDto<'billing'>;
      await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ value: before.value, version: now.version }) });
    };
    await platform.call('POST', API.platform.integrations.odooPing, {});
    await fake('/__callbacks', { hold: false });
    return { platform, centers };
  });
  const [a, b, c, d, e, f] = centers as [Center, Center, Center, Center, Center, Center];

  await test.step('A. no card input; the plugin cancelled and refused, then a card added → «دفع» → 3DS (top-level) → paid, the PDF, the banner gone', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, a);
    await expect(p.getByTestId(TID.subscription.banner)).toBeVisible();
    const ref = await continueToPayment(p, a);
    expect(ref).toMatch(/^[0-9a-f-]{36}$/);
    // the amount VAT included, the four methods with their logos
    expect(bidiFree(await p.getByTestId(TID.subscription.cart.amount).textContent())).toContain('1,140 ج.م');
    for (const m of ['card', 'pay_at_fawry', 'wallet', 'myfawry']) await expect(p.getByTestId(TID.subscription.cart.method(m))).toBeVisible();
    await chooseMethod(p, 'card');
    await expect(p.getByTestId(TID.subscription.cart.cardPage)).toBeVisible();

    // no saved card yet; no card input anywhere; the notice says where the card is typed
    await expect(p.getByTestId(TID.subscription.cart.noSavedCards)).toBeVisible();
    await expect(p.getByTestId(TID.subscription.cart.pay)).toHaveCount(0);
    await expectNoCardInput(p);
    await expect(p.getByTestId(TID.subscription.cart.saveNotice)).toHaveText(NOTICE_AR);

    // «Cancel» on Fawry's page, then a card the plugin refuses: each comes back with its message
    await addCardOnFawry(p, ref, 'cancel');
    await expect(p.getByTestId(TID.subscription.cart.cardReturn('failed'))).toHaveText('لم تُضف البطاقة: أُلغيت العملية في صفحة فوري.');
    await addCardOnFawry(p, ref, CARDS.refused);
    await expect(p.getByTestId(TID.subscription.cart.cardReturn('failed'))).toContainText('رفضتها فوري أو البنك');
    await expect(p.getByTestId(TID.subscription.cart.noSavedCards)).toBeVisible();

    // a card added: preselected, «تمت إضافة البطاقة •••• 0002. اضغط «دفع» لإتمام الدفع.»
    await addCardOnFawry(p, ref, CARDS.approved3ds);
    await expect(p.getByTestId(TID.subscription.cart.cardReturn('added'))).toHaveText('تمت إضافة البطاقة •••• 0002. اضغط «دفع» لإتمام الدفع.');
    const saved = p.locator(`[data-testid^="cart-saved-card-"]`);
    await expect(saved).toHaveCount(1);
    await expect(saved.locator('input[type=radio]')).toBeChecked();
    await expect(saved).toContainText('0002');
    await expectNoCardInput(p);
    expect(await noOverflow(p)).toBe(true);

    // «دفع»: Fawry's 3DS page is the main frame (never a frame), approved → back on the order's result page
    await expect(p.getByTestId(TID.subscription.cart.pay)).toContainText('دفع');
    await p.getByTestId(TID.subscription.cart.pay).click();
    await p.waitForURL((u) => u.href.startsWith(`${ODOO}/__fawry/3ds/`), { timeout: 45_000 });
    expect(p.frames(), 'the 3DS page is the main frame').toHaveLength(1);
    await p.getByTestId('fawry-3ds-approve').click();
    await p.waitForURL((u) => u.href.startsWith(a.url) && u.pathname.includes(`/subscription/result/${ref}`), { timeout: 45_000 });
    await expectPaid(p);
    await expect(p.getByTestId(TID.subscription.cart.invoicePdf)).toBeVisible({ timeout: 120_000 });
    expect(await noOverflow(p)).toBe(true);

    // the subscription is active; the paid invoice is in the list; the banner is gone
    await p.goto(`${a.url}/subscription`);
    await expect(p.getByTestId(TID.subscription.state)).toHaveAttribute('data-subscription-state', 'active');
    await expect(p.getByTestId(TID.subscription.cart.openOrder)).toHaveCount(0);
    await p.goto(`${a.url}/`);
    await expect(p.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect(p.getByTestId(TID.subscription.banner)).toHaveCount(0);

    // no card ever reached the fake Odoo (only Fawry's page saw it)
    expect(await (await fetch(`${ODOO}/__card_seen`)).json()).toEqual([]);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('B. (English, 390 px) a card added → 3DS declined → its reason → try again → «Remove» → a frictionless card added → paid', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, b, { lang: 'en', width: 390 });
    const ref = await continueToPayment(p, b, { period: 'year' });
    expect(bidiFree(await p.getByTestId(TID.subscription.cart.amount).textContent())).toContain('EGP 11,400');
    expect(await noOverflow(p)).toBe(true);
    await chooseMethod(p, 'card');
    await expect(p.getByTestId(TID.subscription.cart.saveNotice)).toHaveText("Your card details are typed on Fawry's secure page; they never pass through ECMS and are not stored with us. Fawry saves the card so you can pay with it later.");
    await addCardOnFawry(p, ref, CARDS.mastercard);
    await expect(p.getByTestId(TID.subscription.cart.cardReturn('added'))).toHaveText('The card •••• 0008 was added. Press Pay to complete the payment.');
    expect(await noOverflow(p)).toBe(true);
    await p.getByTestId(TID.subscription.cart.pay).click();
    await p.waitForURL((u) => u.href.startsWith(`${ODOO}/__fawry/3ds/`), { timeout: 45_000 });
    await p.getByTestId('fawry-3ds-decline').click();
    // the result page names the reason; «Try again» → the card page with the saved card
    await expect(p.getByTestId(TID.subscription.cart.resultState('failed'))).toBeVisible({ timeout: 60_000 });
    await expect(p.getByTestId(TID.subscription.cart.resultPage)).toContainText("The bank's verification (3D Secure) was not completed");
    await p.getByTestId(TID.subscription.cart.retry).click();
    await expect(p.getByTestId(TID.subscription.cart.cardPage)).toBeVisible();
    const saved = p.locator(`[data-testid^="cart-saved-card-"]`);
    await expect(saved).toHaveCount(1);
    await expect(saved.locator('input[type=radio]')).toBeChecked();
    // «Remove» asks first, then the card is gone
    await p.locator('[data-testid^="cart-remove-card-"]').first().click();
    await p.getByTestId(TID.subscription.cart.removeCardConfirm).click();
    await expect(p.getByTestId(TID.subscription.cart.noSavedCards)).toBeVisible({ timeout: 30_000 });
    await expect(p.getByTestId(TID.subscription.cart.pay)).toHaveCount(0);
    // a frictionless card: paid at once
    await addCardOnFawry(p, ref, CARDS.frictionless);
    await expect(p.getByTestId(TID.subscription.cart.cardReturn('added'))).toContainText('•••• 1111');
    await p.getByTestId(TID.subscription.cart.pay).click();
    await expectPaid(p);
    await expect(p.getByTestId(TID.subscription.cart.resultPage)).toContainText('Payment received');
    expect(await noOverflow(p)).toBe(true);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('C. (390 px) Pay at Fawry: the reference, «البدء من جديد», a new reference paid at an outlet → paid', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, c, { width: 390 });
    const ref = await continueToPayment(p, c);
    await chooseMethod(p, 'pay_at_fawry');
    await p.getByTestId(TID.subscription.cart.issueReference).click();
    const number = p.getByTestId(TID.subscription.cart.referenceNumber);
    await expect(number).toBeVisible({ timeout: 45_000 });
    await expect(number).toHaveAttribute('dir', 'ltr');
    const first = (await number.getAttribute('data-reference'))!;
    expect(first).toMatch(/^\d{6,}$/);
    expect(bidiFree(await number.textContent())).toContain(' '); // grouped for reading at the outlet
    await expect(p.getByTestId(TID.subscription.cart.referenceExpiry)).toContainText('صالح حتى');
    await p.getByTestId(TID.subscription.cart.referenceCopy).click();
    expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(first);
    expect(await noOverflow(p)).toBe(true);

    // the open order on the subscription page: «لديك عملية دفع قيد الانتظار» with the same reference
    await p.goto(`${c.url}/subscription`);
    await expect(p.getByTestId(TID.subscription.cart.openOrder)).toContainText('لديك عملية دفع قيد الانتظار');
    await p.getByTestId(TID.subscription.cart.openOrderResume).click();
    await expect(p.getByTestId(TID.subscription.cart.referenceNumber)).toHaveAttribute('data-reference', first);

    // start over: asks first, Fawry cancels the reference, the method list again
    await p.getByTestId(TID.subscription.cart.startOver).click();
    await p.getByTestId(TID.subscription.cart.startOverConfirm).click();
    await expect(p.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    await chooseMethod(p, 'pay_at_fawry');
    await p.getByTestId(TID.subscription.cart.issueReference).click();
    await expect(p.getByTestId(TID.subscription.cart.referenceNumber)).toBeVisible({ timeout: 45_000 });
    const second = (await p.getByTestId(TID.subscription.cart.referenceNumber).getAttribute('data-reference'))!;
    expect(second).not.toBe(first);

    // paid at an outlet → «تحديث حالة الدفع» until the result page says paid
    await fake('/__fawry/kiosk', { reference: second });
    await expect(async () => {
      if (p.url().includes('/subscription/result/')) return;
      await p.getByTestId(TID.subscription.cart.refreshStatus).click();
      await expect(p).toHaveURL(new RegExp(`/subscription/result/${ref}`), { timeout: 5_000 });
    }).toPass({ timeout: 90_000, intervals: [11_000] });
    await expectPaid(p);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('D. (English) wallet R2P: the wallet number → approve in the app → paid', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, d, { lang: 'en' });
    const ref = await continueToPayment(p, d);
    await chooseMethod(p, 'wallet');
    await p.getByTestId(TID.subscription.cart.walletMode('r2p')).click();
    await p.getByTestId(TID.subscription.cart.walletPhone).fill('٠١٠١٢٣٤٥٦٧٨'); // Arabic-Indic digits are normalized
    await p.getByTestId(TID.subscription.cart.walletSend).click();
    await expect(p.getByText('Open your wallet app and approve the payment request')).toBeVisible({ timeout: 45_000 });
    await fake('/__fawry/wallet', { ref, approve: true });
    await expectPaid(p);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('E. wallet QR → start over → myFawry (deep link + QR) → paid in the app', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, e);
    const ref = await continueToPayment(p, e);
    await chooseMethod(p, 'wallet');
    await p.getByTestId(TID.subscription.cart.walletMode('qr')).click();
    await p.getByTestId(TID.subscription.cart.walletSend).click();
    await expect(p.getByTestId(TID.subscription.cart.walletQr)).toHaveAttribute('src', /^data:image\//, { timeout: 45_000 });
    // back on the page: the QR is asked for again
    await p.reload();
    await expect(p.getByTestId(TID.subscription.cart.walletQr)).toHaveAttribute('src', /^data:image\//, { timeout: 45_000 });
    await p.getByTestId(TID.subscription.cart.startOver).click();
    await p.getByTestId(TID.subscription.cart.startOverConfirm).click();
    await expect(p.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });

    await chooseMethod(p, 'myfawry');
    await p.getByTestId(TID.subscription.cart.myfawryStart).click();
    await expect(p.getByTestId(TID.subscription.cart.myfawryQr)).toHaveAttribute('src', /^data:image\//, { timeout: 45_000 });
    await expect(p.getByTestId(TID.subscription.cart.myfawryOpen)).toBeVisible();
    await fake('/__fawry/myfawry', { ref });
    await expectPaid(p);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('F. a locked center pays from the paywall (a frictionless card added on Fawry\'s page) → the full app', async () => {
    await platform.forceState(f.id, 'locked');
    const { page: p, ctx, watch } = await ownerPage(browser, f);
    await p.goto(`${f.url}/m/student`);
    await expect(p).toHaveURL(/\/subscription$/);
    await expect(p.getByTestId(TID.subscription.paywall)).toBeVisible();
    const email = p.getByTestId(TID.subscription.detailsField('email'));
    if (await email.count()) await email.fill('billing@example.com');
    await p.getByTestId(TID.subscription.cart.continue).click();
    await expect(p.getByTestId(TID.subscription.cart.checkout)).toBeVisible({ timeout: 45_000 });
    await expect(p.getByTestId(TID.subscription.paywall)).toBeVisible(); // still the minimal shell
    const ref = orderRefOf(p);
    await chooseMethod(p, 'card');
    await addCardOnFawry(p, ref, CARDS.frictionless);
    await expect(p.getByTestId(TID.subscription.paywall)).toBeVisible(); // back from Fawry: still the minimal shell
    await p.getByTestId(TID.subscription.cart.pay).click();
    // paid at once → the result page reads the boot again → out of the paywall into the full app
    await expect(p.getByTestId(TID.shell.sidebar)).toBeVisible({ timeout: 60_000 });
    await expect(p.getByTestId(TID.subscription.paywall)).toHaveCount(0);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('G. the console lists the paid orders; no card number or CVV in the API log or the databases', async () => {
    const orders = await platform.call<SearchResponse>('POST', API.search('saas-order'), {
      domain: ['tenantId', 'in', centers.map((x) => x.id)], fields: ['number', 'state', 'method', 'tenantId'], limit: 50,
    });
    const paid = orders.records.filter((r) => r['state'] === 'paid');
    expect(paid.length).toBeGreaterThanOrEqual(6);
    const methods = new Set(paid.map((r) => r['method']));
    for (const m of ['card', 'pay_at_fawry', 'wallet', 'myfawry']) expect(methods, m).toContain(m);
    await page.goto(`${CONSOLE}/m/saas-order`);
    await expect(page.getByText(String(paid[0]!['number'])).first()).toBeVisible({ timeout: 30_000 });

    const tenants = await platform.call<SearchResponse>('POST', API.search('tenant'), { domain: ['id', 'in', centers.map((x) => x.id)], fields: ['dbName'], limit: 10 });
    const databases = [PLATFORM_DB, ...tenants.records.map((r) => String(r['dbName'] ?? ''))].filter((db) => /^ecms_[a-z0-9_]+$/.test(db));
    const cards: PciCard[] = [...Object.values(CARDS)];
    const r = pciScan({ cards, logFiles: [API_LOG], databases });
    test.info().annotations.push({ type: 'pci scan', description: r.scanned.join(', ') });
    expect(r.scanned.length).toBeGreaterThan(0);
    expect(r.hits).toEqual([]);
  });
});
