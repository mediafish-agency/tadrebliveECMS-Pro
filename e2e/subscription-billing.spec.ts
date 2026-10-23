/**
 * «اشتراك المركز» with billing ON against the FAKE Odoo (W4; docs/SAAS-DESIGN.md §9 Phase 2 acceptance, docs/BILLING.md):
 *   A. a trial center's owner checks out (period + «بيانات الفاتورة» in one press) → the pay page as a TOP-LEVEL navigation
 *      (never a frame) → the fake's /__pay (Odoo's signed callback reaches the API) → back on `?inv=` the page says
 *      «تم الدفع», the subscription is active, the invoice paid with its PDF, and the shell's banner is gone;
 *   B. (English, a 390 px phone) a Pay-at-Fawry reference: the reference card with its number and expiry → «إلغاء الرقم
 *      المرجعي والدفع بالبطاقة» → the pay page → paid;
 *   C. a read-only center: the banner with the last day and «الدفع الآن»; a locked center: the paywall with the
 *      reactivation checkout → paid while Odoo's callback is held (the return page's pull applies it) → the full app;
 *   D. the console: the invoices list and an invoice's detail (Odoo mirror, payment, «فتح في mediafish», resync with a
 *      reason), revenue, «جاهزية الفوترة», the center panel's invoices;
 *   E. an unpaid first invoice's period changes before payment (the old one cancelled in Odoo, a yearly one issued);
 *   and on A: «إلغاء الاشتراك» at the period end with a reason, then «الإبقاء على الاشتراك».
 * 0 console errors throughout. Run against e2e/helpers/billing-stack.sh (API + ng serve + the fake Odoo):
 *   E2E_PLATFORM_URL=http://ecms.localhost:4326 E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:3426 npx playwright test --project=chromium e2e/subscription-billing.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID,
  type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus, type SaasAdminInvoiceActionResponse, type SearchResponse,
} from '@ecms/shared';
import { PlatformApi, signIn, watchAccess, type AccessWatch } from './helpers/access.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';
import { bidiFree } from './helpers/ui.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
/**
 * Phase 7: where the console's routes live — E2E_CONSOLE_URL (the console's own host, http://admin.ecms.localhost:<port>,
 * or <platform>/admin), else the platform host's root as before; its API on that origin.
 */
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const PASSWORD = 'Owner#2026x';
const MONTHLY = 1140;
const YEARLY = 11400;

interface Center {
  id: number;
  slug: string;
  url: string;
  phone: string;
}

interface FakeInvoice {
  ecms_invoice_ref: string;
  move_id: number;
  state: string;
  payment_state: string;
}

const fake = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(ODOO + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect(res.ok, `fake Odoo ${path} → ${res.status}`).toBe(true);
  return (await res.json()) as T;
};

/** The fake's invoice behind a pay URL (`/ecms/pay/<move id>?access_token=…`). */
async function invoiceOfPayUrl(url: string): Promise<FakeInvoice> {
  const moveId = Number(/\/ecms\/pay\/(\d+)/.exec(url)?.[1]);
  const list = await fake<FakeInvoice[]>('/__invoices');
  const inv = list.find((i) => i.move_id === moveId);
  expect(inv, `fake invoice of move ${moveId}`).toBeTruthy();
  return inv!;
}

/**
 * Odoo's pay page stands in as a plain page (the fake serves no HTML): it is reached by a top-level navigation of the
 * center's tab — the page asserts it is the main frame and that no frame ever loaded it.
 */
async function servePayPage(ctx: BrowserContext): Promise<void> {
  await ctx.route(`${ODOO}/ecms/pay/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><title>Pay (fake Odoo)</title><h1>Fake Odoo pay page</h1></html>' }));
}

/** Waits for the top-level navigation to the pay page and returns its invoice; never in a frame. */
async function onPayPage(page: Page): Promise<FakeInvoice> {
  await page.waitForURL((u) => u.href.startsWith(`${ODOO}/ecms/pay/`), { timeout: 45_000 });
  expect(page.frames(), 'the pay page is the main frame, never an iframe').toHaveLength(1);
  return invoiceOfPayUrl(page.url());
}

/** Back from Odoo: the invoice's return URL (`/admin/subscription?inv=<ref>`, docs/ODOO-ECMS-API.md §12). */
const returnUrl = (c: Center, ref: string) => `${c.url}/admin/subscription?inv=${ref}`;

async function createCenter(platform: PlatformApi, slug: string, phone: string): Promise<Center> {
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز الفوترة ${slug.slice(-4)}`, ownerName: 'أ. هالة سمير', ownerPhone: phone, ownerPassword: PASSWORD, subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { id: r.tenantId, slug, url: centerUrl(slug), phone };
}

/** The standard plan's monthly and yearly prices (VAT included), created once per e2e database. */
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

async function ownerPage(browser: Browser, c: Center, opts: { lang?: 'ar' | 'en'; width?: number } = {}): Promise<{ page: Page; ctx: BrowserContext; watch: AccessWatch }> {
  const w = opts.width ?? 1440;
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: w, height: w < 600 ? 844 : 900 } });
  await servePayPage(ctx);
  const watch = watchAccess(ctx);
  const page = await ctx.newPage();
  await signIn(page, c.url, c.phone, PASSWORD);
  if (opts.lang) await switchLanguage(page, opts.lang);
  return { page, ctx, watch };
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

let restore: (() => Promise<void>) | null = null;
test.afterAll(async () => {
  await restore?.();
});

test('billing ON: checkout → pay page → paid; Pay-at-Fawry → card; read-only and locked; the console', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (the fake Odoo of e2e/helpers/billing-stack.sh)');
  test.setTimeout(12 * 60_000);
  const stamp = Date.now().toString(36);
  const phone = (n: number) => `011${String((Date.now() + n) % 100_000_000).padStart(8, '0')}`;

  const { platform, centers } = await test.step('console: prices, three trial centers, billing on for them (test environment), a ping', async () => {
    const auth = await loginAs(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
    const platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
    await ensurePrices(platform);
    const centers = [await createCenter(platform, `bill-a-${stamp}`, phone(1)), await createCenter(platform, `bill-b-${stamp}`, phone(2)),
      await createCenter(platform, `bill-c-${stamp}`, phone(3))];
    const before = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    const ids = [...new Set([...before.value.testTenantIds, ...centers.map((c) => c.id)])];
    await platform.call('PUT', API.platform.settings('billing'), { value: { enabled: true, testTenantIds: ids }, version: before.version });
    restore = async () => {
      const headers = { Authorization: `Bearer ${auth.accessToken}`, 'content-type': 'application/json' };
      const url = CONSOLE_API + API.platform.settings('billing');
      const now = (await (await fetch(url, { headers })).json()) as PlatformSettingDto<'billing'>;
      await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ value: before.value, version: now.version }) });
    };
    await platform.call('POST', API.platform.integrations.odooPing, {}); // a healthy ping within 24 h (checkout's billing_not_ready)
    await fake('/__callbacks', { hold: false });
    return { platform, centers };
  });
  const [a, b, c] = centers as [Center, Center, Center];

  await test.step('A. trial: the banner, the checkout (details in the same press), the pay page top-level, paid, the banner gone', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, a);
    await expect(p.getByTestId(TID.subscription.banner)).toBeVisible();
    await p.goto(`${a.url}/subscription`);
    await expect(p.getByTestId(TID.subscription.page)).toBeVisible();
    await expect(p.getByTestId(TID.subscription.testEnvironment).first()).toBeVisible();
    // both periods VAT included, the yearly saving, the monthly one chosen; the details form starts from the center
    await expect(p.getByTestId(TID.subscription.period('month'))).toBeChecked();
    expect(bidiFree(await p.locator('.periods').textContent())).toContain('1,140 ج.م');
    expect(bidiFree(await p.locator('.periods').textContent())).toContain('11,400 ج.م');
    await expect(p.getByTestId(TID.subscription.detailsField('legalName'))).toHaveValue(/مركز الفوترة/);
    await p.getByTestId(TID.subscription.detailsField('email')).fill('billing@example.com');
    await p.getByTestId(TID.subscription.checkout).click();
    const inv = await onPayPage(p);
    expect(inv.state).toBe('posted');
    await fake('/__pay', { ref: inv.ecms_invoice_ref, method: 'card' });

    await p.goto(returnUrl(a, inv.ecms_invoice_ref));
    await expect(p.getByTestId(TID.subscription.paid)).toBeVisible({ timeout: 30_000 });
    await expect(p.getByTestId(TID.subscription.state)).toHaveAttribute('data-subscription-state', 'active');
    await expect(p).not.toHaveURL(/inv=/); // the return URL is done with
    const row = p.getByTestId(TID.subscription.invoiceRow(inv.ecms_invoice_ref));
    await expect(row).toHaveAttribute('data-state', 'paid');
    await expect(p.getByTestId(TID.subscription.invoicePdf(inv.ecms_invoice_ref)).first()).toHaveAttribute('href', new RegExp(`^${ODOO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/my/invoices/`));
    // cancel at the period end (an optional reason), then keep it
    await p.getByTestId(TID.subscription.cancel).click();
    await p.getByTestId(TID.subscription.cancelReason).fill('e2e: نجرب الإلغاء');
    await p.getByTestId(TID.subscription.cancelConfirm).click();
    await expect(p.getByTestId(TID.subscription.notice)).toHaveAttribute('data-key', 'subscription.notes.cancelling');
    await expect(p.getByTestId(TID.subscription.cancel)).toHaveCount(0);
    await p.getByTestId(TID.subscription.keep).click();
    await expect(p.getByTestId(TID.subscription.notice)).toHaveAttribute('data-key', /subscription\.notes\.(active|renewalOpen)/);
    await expect(p.getByTestId(TID.subscription.cancel)).toBeVisible();
    await p.goto(`${a.url}/`);
    await expect(p.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect(p.getByTestId(TID.subscription.banner)).toHaveCount(0);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('B. (English, 390 px) Pay-at-Fawry: the reference and its expiry → cancel it and pay by card → paid', async () => {
    const { page: p, ctx, watch } = await ownerPage(browser, b, { lang: 'en', width: 390 });
    await p.goto(`${b.url}/subscription`);
    await expect(p.getByTestId(TID.subscription.checkout)).toHaveText(/Subscribe now/);
    expect(await noOverflow(p)).toBe(true);
    await p.getByTestId(TID.subscription.period('year')).check();
    await p.getByTestId(TID.subscription.checkout).click();
    const inv = await onPayPage(p);
    // the payer picks Pay at Fawry on Odoo's page: a pending reference, then back to ECMS
    await fake('/__pending', { ref: inv.ecms_invoice_ref, method: 'pay_at_fawry', reference: '9876543210', expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString() });
    await p.goto(returnUrl(b, inv.ecms_invoice_ref));
    const card = p.getByTestId(TID.subscription.reference);
    await expect(card).toBeVisible({ timeout: 30_000 });
    expect(bidiFree(await card.textContent())).toContain('987 654 3210');
    await expect(card).toContainText('Valid until');
    expect(await noOverflow(p)).toBe(true);
    await expect(p.getByTestId(TID.subscription.pay)).toHaveCount(0); // a pending reference blocks a second payment

    await p.getByTestId(TID.subscription.referenceCancel).click();
    await p.getByTestId('confirm-ok').click();
    const again = await onPayPage(p);
    expect(again.ecms_invoice_ref).toBe(inv.ecms_invoice_ref);
    await fake('/__pay', { ref: inv.ecms_invoice_ref, method: 'card' });
    await p.goto(returnUrl(b, inv.ecms_invoice_ref));
    await expect(p.getByTestId(TID.subscription.paid)).toBeVisible({ timeout: 30_000 });
    await expect(p.getByTestId(TID.subscription.paid)).toContainText('Payment received');
    expect(await noOverflow(p)).toBe(true);
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('C. read-only: the banner names the last day and «الدفع الآن»; locked: the paywall, paid while the callback is held → the full app', async () => {
    await platform.forceState(c.id, 'read_only');
    const { page: p, ctx, watch } = await ownerPage(browser, c);
    const banner = p.getByTestId(TID.subscription.banner);
    await expect(banner).toHaveAttribute('data-kind', 'readOnly');
    await expect(banner).toContainText('للقراءة فقط');
    await expect(banner).toContainText('حتى لا يُغلق المركز');
    await expect(p.getByTestId(TID.subscription.bannerAction)).toHaveAttribute('data-action', 'pay');
    await p.getByTestId(TID.subscription.bannerAction).click();
    await expect(p.getByTestId(TID.subscription.notice)).toHaveAttribute('data-key', 'subscription.notes.readOnly');
    await expect(p.getByTestId(TID.subscription.checkout)).toBeVisible();

    await platform.forceState(c.id, 'locked');
    watch.reset();
    await p.goto(`${c.url}/m/student`);
    await expect(p).toHaveURL(/\/subscription$/);
    await expect(p.getByTestId(TID.subscription.paywall)).toBeVisible();
    await expect(p.getByTestId(TID.subscription.notice)).toHaveAttribute('data-key', 'subscription.notes.locked');
    await expect(p.locator('#checkout-title')).toContainText('إعادة تفعيل اشتراك المركز');
    expect(watch.gated).toEqual([]);

    await fake('/__callbacks', { hold: true }); // only the return page's pull can learn the payment now
    await p.getByTestId(TID.subscription.checkout).click();
    const inv = await onPayPage(p);
    await fake('/__pay', { ref: inv.ecms_invoice_ref, method: 'card' });
    await p.goto(returnUrl(c, inv.ecms_invoice_ref));
    // paid → the boot is read again → out of the paywall into the full app (the home page, or the page itself when a
    // background pull applied it before the tab came back)
    await expect(p.getByTestId(TID.shell.sidebar)).toBeVisible({ timeout: 45_000 });
    await expect(p.getByTestId(TID.subscription.paywall)).toHaveCount(0);
    test.info().annotations.push({ type: 'paywall exit', description: new URL(p.url()).pathname });
    await fake('/__callbacks', { hold: false });
    await fake('/__callbacks/flush', {});
    expect(watch.errors.filter((e) => !/status of 402/.test(e))).toEqual([]);
    await ctx.close();
  });

  await test.step('E. an unpaid first invoice changes its period: the old one is cancelled, a yearly one issued', async () => {
    const d = await createCenter(platform, `bill-d-${stamp}`, phone(4));
    const cur = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    await platform.call('PUT', API.platform.settings('billing'), { value: { ...cur.value, testTenantIds: [...cur.value.testTenantIds, d.id] }, version: cur.version });
    const { page: p, ctx, watch } = await ownerPage(browser, d);
    await p.goto(`${d.url}/subscription`);
    await p.getByTestId(TID.subscription.checkout).click();
    const first = await onPayPage(p);
    await p.goBack(); // the payer comes back without paying
    await expect(p.getByTestId(TID.subscription.openInvoice)).toHaveAttribute('data-ref', first.ecms_invoice_ref);
    await expect(p.getByTestId(TID.subscription.pay)).toBeVisible();
    await p.getByTestId(TID.subscription.changePeriod).click();
    // Phase 10 (W1): with two plans for sale the form opens on the invoice's own period (the plan may be what changes):
    // the owner picks the yearly period
    await p.getByTestId(TID.subscription.period('year')).check();
    await expect(p.getByTestId(TID.subscription.period('year'))).toBeChecked();
    await p.getByTestId(TID.subscription.checkout).last().click();
    await p.getByTestId('confirm-ok').click();
    const second = await onPayPage(p);
    expect(second.ecms_invoice_ref).not.toBe(first.ecms_invoice_ref);
    const list = await fake<(FakeInvoice & { amount_total: number })[]>('/__invoices');
    expect(list.find((i) => i.ecms_invoice_ref === second.ecms_invoice_ref)?.amount_total).toBe(YEARLY);
    expect(list.find((i) => i.ecms_invoice_ref === first.ecms_invoice_ref)?.state).toBe('cancel');
    await p.goBack();
    await expect(p.getByTestId(TID.subscription.invoiceRow(first.ecms_invoice_ref))).toHaveAttribute('data-state', 'cancelled');
    expect(watch.errors).toEqual([]);
    await ctx.close();
  });

  await test.step('D. the console: the invoice, its detail and resync, revenue, readiness, the center panel', async () => {
    const watch = watchAccess(page.context());
    await page.goto(`${CONSOLE}/billing/invoices`);
    await expect(page.getByTestId(TID.admin.billingNav('invoices'))).toHaveAttribute('aria-current', 'page');
    const ids = await platform.call<SearchResponse<{ number: string; state: string }>>('POST', API.search('saas-invoice'), {
      domain: ['tenantId', '=', a.id], fields: ['number', 'state'], limit: 1,
    });
    const id = ids.records[0]!.id;
    await page.goto(`${CONSOLE}/m/saas-invoice/${id}`);
    await expect(page.getByTestId(TID.admin.invoiceDetail)).toBeVisible();
    await expect(page.locator('[data-invoice-state]').first()).toHaveAttribute('data-invoice-state', 'paid');
    await expect(page.getByTestId(TID.admin.invoiceOdoo)).toHaveAttribute('href', /\/odoo\/account\.move\/\d+$/);
    expect(bidiFree(await page.getByTestId(TID.admin.invoiceDetail).textContent())).toContain('1,140 ج.م');
    await expect(page.getByTestId(TID.admin.invoiceAction('cancel'))).toBeDisabled(); // paid: a credit note instead
    await page.getByTestId(TID.admin.invoiceAction('resync')).click();
    await page.getByTestId(TID.admin.invoiceReason).fill('e2e: مزامنة يدوية');
    const resp = page.waitForResponse((r) => r.url().endsWith(API.platform.billing.invoiceAction(id, 'resync')));
    await page.getByTestId(TID.admin.invoiceSubmit).click();
    expect(((await (await resp).json()) as SaasAdminInvoiceActionResponse).invoice.state).toBe('paid');

    await page.goto(`${CONSOLE}/billing/revenue`);
    await expect(page.getByTestId(TID.admin.revenue)).toBeVisible();
    await expect(page.locator('tr[data-month]').first()).toBeVisible();
    expect(bidiFree(await page.locator('tfoot').textContent())).toMatch(/\d[\d,]* ج\.م/);

    await page.goto(`${CONSOLE}/settings/integrations`);
    await expect(page.getByTestId(TID.admin.readinessItem('credentials'))).toHaveAttribute('data-ok', 'true', { timeout: 30_000 });
    await expect(page.getByTestId(TID.admin.readinessItem('ping_recent'))).toHaveAttribute('data-ok', 'true');

    await page.goto(`${CONSOLE}/m/tenant/${a.id}`);
    await expect(page.getByTestId(TID.admin.centerInvoices)).toContainText(ids.records[0]!.number);
    expect(watch.errors).toEqual([]);
  });
});
