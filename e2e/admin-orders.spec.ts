/**
 * The console with cart payments (W2; docs/CART-PAYMENTS-PLAN.md §B.7, §C) against the FAKE Odoo v1.2 of
 * e2e/helpers/billing-stack.sh (`up --cart`):
 *   1. two trial centers; A's owner pays an order by a Pay-at-Fawry reference (the fake's kiosk), B's owner takes one;
 *   2. «الطلبات»: the engine list of saas-order; A's detail (paid, its attempts — no card data —, the mirror invoice →
 *      the invoice names its order and offers no refresh-link / cancel-reference); B's detail: «إلغاء محاولة الدفع» with a
 *      reason → payable again (the attempt reset in the timeline);
 *   3. settings › الفوترة «طريقة دفع المراكز»: back to invoice while B has a live reference → refused, forced with a second
 *      confirmation → invoice mode; B's owner takes an invoice-mode invoice, which «إغلاق محليًا» refuses while mediafish
 *      has it; the accountant deletes it in the fake Odoo by hand (/__delete); then to cart again with the cart's
 *      readiness shown green — the switch cannot void the deleted invoice (invoice_not_found), so it stays open and blocks
 *      B's cart order (production's SUB-2026-000006);
 *   4. «إغلاق محليًا» with a reason: the invoice is cancelled in ECMS only, and B's cart order for the same period goes
 *      through;
 *   5. a 390 px phone: the order detail without a horizontal scroll. 0 console errors throughout (but the two refusals
 *      the test provokes: the mode switch's 422 and the close's 409).
 * Run (this worktree's ports; the stack's README is billing-stack.sh):
 *   E2E_PLATFORM_DB=ecms_platform_cle2e e2e/helpers/billing-stack.sh up --cart
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web port> E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   E2E_ODOO_URL=http://127.0.0.1:<odoo port> npx playwright test --project=chromium e2e/admin-orders.spec.ts
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  API, TID,
  type AuthResponse, type CreateTenantResponse, type PlatformSettingDto, type ProvisionStatus, type SaasAdminInvoiceActionResponse, type SaasCheckoutResponse,
  type SaasInvoiceAdminDetail, type SaasOrderAdminDetail, type SaasOrderView, type SaasPayStep, type SearchResponse,
} from '@ecms/shared';
import { PlatformApi, watchAccess } from './helpers/access.js';
import { loginAs } from './helpers/auth.js';
import { ENV, centerUrl } from './helpers/env.js';

const ODOO = (process.env['E2E_ODOO_URL'] ?? '').replace(/\/+$/, '');
const CONSOLE = (process.env['E2E_CONSOLE_URL'] ?? ENV.platformUrl).replace(/\/+$/, '');
const CONSOLE_API = new URL(CONSOLE).origin;
const PASSWORD = 'Owner#2026x';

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
    slug, nameAr: `مركز الطلبات ${slug.slice(-4)}`, ownerName: 'أ. منى عادل', ownerPhone: phone, ownerPassword: PASSWORD, subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { id: r.tenantId, slug, url: centerUrl(slug), phone };
}

async function ensurePrices(platform: PlatformApi): Promise<void> {
  const prices = await platform.call<SearchResponse>('POST', API.search('saas-plan-price'), { domain: ['active', '=', true], fields: ['period'], limit: 10 });
  if (prices.total) return;
  const plan = (await platform.call<SearchResponse>('POST', API.search('saas-plan'), { domain: ['code', '=', 'standard'], fields: ['id'], limit: 1 })).records[0]!;
  await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period: 'month', amountGross: 1140, active: true });
  await platform.call('POST', API.m('saas-plan-price'), { planId: plan.id, period: 'year', amountGross: 11400, active: true });
}

/** The center owner's API (bearer, the center host through the dev proxy). */
class OwnerApi {
  constructor(private readonly request: APIRequestContext, private readonly c: Center, private readonly token: string) {}

  async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    const r = await this.raw(method, path, body);
    expect(r.status < 400, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`).toBe(true);
    return r.body as T;
  }

  /** the answer whatever its status (a refusal the test expects) */
  async raw(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const res = await this.request.fetch(this.c.url + path, { method, data: body, headers: { Authorization: `Bearer ${this.token}`, 'Accept-Language': 'ar' } });
    const text = await res.text();
    return { status: res.status(), body: text ? JSON.parse(text) : null };
  }

  /** «بيانات الفاتورة», «الاستمرار إلى الدفع» and «إصدار الرقم المرجعي» */
  async reference(): Promise<{ ref: string; reference: string }> {
    await this.call('PUT', API.saas.subscriptionBilling.details, {
      legalName: 'مركز الطلبات', legalNameEn: 'Orders Center', phone: this.c.phone, email: 'orders@example.com', taxId: null, nationalId: null,
      address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar',
    });
    const view = await this.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month' });
    const step = await this.call<SaasPayStep>('POST', API.saas.subscriptionOrders.payReference(view.order.ref));
    expect(step.step).toBe('reference');
    return { ref: view.order.ref, reference: step.step === 'reference' ? step.reference : '' };
  }
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

let restore: (() => Promise<void>) | null = null;
test.afterAll(async () => {
  await restore?.();
});

test('the console with cart payments: orders, an order\'s detail and actions, the mode switch', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword || !ODOO, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD and E2E_ODOO_URL (the fake Odoo of e2e/helpers/billing-stack.sh up --cart)');
  test.setTimeout(8 * 60_000);
  const stamp = Date.now().toString(36);
  const phone = (n: number) => `011${String((Date.now() + n) % 100_000_000).padStart(8, '0')}`;
  const watch = watchAccess(page.context());

  const { platform, a, b } = await test.step('console: prices, two trial centers, billing on for them (cart mode), a ping', async () => {
    const auth = await loginAs(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
    const platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
    await ensurePrices(platform);
    const a = await createCenter(platform, `ord-a-${stamp}`, phone(1));
    const b = await createCenter(platform, `ord-b-${stamp}`, phone(2));
    const before = await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'));
    expect(before.value.mode, 'the stack runs `billing-stack.sh up --cart`').toBe('cart');
    const ids = [...new Set([...before.value.testTenantIds, a.id, b.id])];
    // no `mode` in the body: the stored one is kept (B4)
    await platform.call('PUT', API.platform.settings('billing'), { value: { enabled: true, testTenantIds: ids }, version: before.version });
    expect((await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'))).value.mode).toBe('cart');
    restore = async () => {
      const headers = { Authorization: `Bearer ${auth.accessToken}`, 'content-type': 'application/json' };
      const url = CONSOLE_API + API.platform.settings('billing');
      const now = (await (await fetch(url, { headers })).json()) as PlatformSettingDto<'billing'>;
      if (now.value.mode !== before.value.mode) return; // a refused switch back is reported by the test itself
      await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ value: { ...before.value, mode: now.value.mode }, version: now.version, force: true }) });
    };
    await platform.call('POST', API.platform.integrations.odooPing, {});
    return { platform, a, b };
  });

  // the owners act through their API (their pages are W1's): a login on the center host
  const owner = async (c: Center) => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const res = await ctx.request.post(c.url + API.auth.login, { data: { login: c.phone, password: PASSWORD }, headers: { 'X-ECMS': '1' } });
    expect(res.ok(), `owner login ${c.slug}: ${res.status()}`).toBe(true);
    const auth = (await res.json()) as AuthResponse;
    return { ctx, api: new OwnerApi(ctx.request, c, auth.accessToken) };
  };
  const oa = await owner(a);
  const ob = await owner(b);
  /** B's invoice-mode invoice (step 3), closed locally in step 4 */
  let invoiceB = { id: 0, ref: '', periodStart: '' };

  const { orderA, orderB, refB } = await test.step('owners: A pays a reference at a kiosk, B takes one', async () => {
    const ra = await oa.api.reference();
    await fake('/__fawry/kiosk', { reference: ra.reference });
    await expect.poll(async () => (await oa.api.call<SaasOrderView>('POST', API.saas.subscriptionOrders.poll(ra.ref))).order.state, { timeout: 30_000, intervals: [1_000, 2_000, 11_000] }).toBe('paid');
    const rb = await ob.api.reference();
    const list = await platform.call<SearchResponse>('POST', API.search('saas-order'), { domain: ['tenantId', 'in', [a.id, b.id]], fields: ['number', 'tenantId', 'state'], limit: 10 });
    const of = (tenantId: number) => list.records.find((r) => (typeof r['tenantId'] === 'object' ? (r['tenantId'] as { id: number }).id : r['tenantId']) === tenantId)!;
    return { orderA: { id: Number(of(a.id).id), number: String(of(a.id)['number']) }, orderB: { id: Number(of(b.id).id), number: String(of(b.id)['number']) }, refB: rb };
  });

  await test.step('«الطلبات»: the engine list; A\'s detail (paid, attempts, the mirror invoice); the mirror names its order', async () => {
    await page.goto(`${CONSOLE}/billing/orders`);
    await expect(page.getByTestId(TID.admin.billingNav('orders'))).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(orderA.number)).toBeVisible();
    await expect(page.getByText(orderB.number)).toBeVisible();
    await page.goto(`${CONSOLE}/m/saas-order/${orderA.id}`);
    const detail = page.getByTestId(TID.admin.orderDetail);
    await expect(detail).toBeVisible();
    await expect(detail.locator('[data-order-state]')).toHaveAttribute('data-order-state', 'paid');
    await expect(detail.locator('[data-step="start"]').first()).toBeVisible();
    const mirror = detail.locator('.mirror a');
    await expect(mirror).toHaveText(/^SUB-/);
    await mirror.click();
    await expect(page.getByTestId(TID.admin.invoiceDetail)).toBeVisible();
    await expect(page.getByTestId('admin-invoice-order')).toContainText(orderA.number);
    await expect(page.getByTestId(TID.admin.invoiceAction('refresh-link'))).toHaveCount(0);
    await expect(page.getByTestId(TID.admin.invoiceAction('cancel-reference'))).toHaveCount(0);
    await expect(page.getByTestId(TID.admin.invoiceAction('resync'))).toBeVisible();
  });

  await test.step('B\'s detail: «إلغاء محاولة الدفع» with a reason → payable again', async () => {
    await page.goto(`${CONSOLE}/m/saas-order/${orderB.id}`);
    const detail = page.getByTestId(TID.admin.orderDetail);
    await expect(detail.locator('[data-order-state]')).toHaveAttribute('data-order-state', 'pending');
    await expect(detail.getByText(refB.reference)).toBeVisible();
    await expect(page.getByTestId(TID.admin.orderAction('cancel'))).toBeDisabled();
    await page.getByTestId(TID.admin.orderAction('reset-payment')).click();
    await page.getByTestId(TID.admin.invoiceReason).fill('المالك فقد الرقم المرجعي');
    await page.getByTestId(TID.admin.invoiceSubmit).click();
    await expect(detail.locator('[data-order-state]')).toHaveAttribute('data-order-state', 'awaiting_payment', { timeout: 30_000 });
    await expect(detail.locator('[data-step="reset"]').first()).toBeVisible();
    await expect(page.getByTestId(TID.admin.orderAction('cancel'))).toBeEnabled();
    const d = await platform.call<SaasOrderAdminDetail>('GET', API.platform.billing.order(orderB.id));
    expect(d.order.paymentInProgress).toBe(false);
  });

  await test.step('settings «طريقة دفع المراكز»: back to invoice refused while B pays, forced; then cart again (readiness green)', async () => {
    await ob.api.reference(); // B takes a reference again: a payment in progress
    await page.goto(`${CONSOLE}/settings/billing`);
    const mode = page.getByTestId('admin-billing-mode');
    await expect(mode).toHaveAttribute('data-mode', 'cart');
    await page.getByTestId('admin-billing-mode-to-invoice').click();
    await page.getByTestId('admin-billing-mode-confirm').click();
    // refused (a live attempt): the console offers to cancel it too
    await page.getByTestId('admin-billing-mode-force').click();
    await expect(mode).toHaveAttribute('data-mode', 'invoice', { timeout: 30_000 });
    expect((await platform.call<PlatformSettingDto<'billing'>>('GET', API.platform.settings('billing'))).value.mode).toBe('invoice');
    await expect.poll(async () => (await platform.call<SaasOrderAdminDetail>('GET', API.platform.billing.order(orderB.id))).order.state, { timeout: 30_000 }).toBe('cancelled');
    // B's owner takes an invoice in invoice mode (created in Odoo); «إغلاق محليًا» is refused while mediafish has it
    const co = await ob.api.call<SaasCheckoutResponse>('POST', API.saas.subscriptionBilling.checkout, { period: 'month' });
    expect(co.invoice.state).toBe('open');
    invoiceB = { ref: co.invoice.ref, periodStart: co.invoice.periodStart, id: 0 };
    const found = await platform.call<SearchResponse>('POST', API.search('saas-invoice'), { domain: ['tenantId', '=', b.id], fields: ['number'], limit: 10 });
    for (const r of found.records) {
      const d = await platform.call<SaasInvoiceAdminDetail>('GET', API.platform.billing.invoice(Number(r.id)));
      if (d.invoice.ref === invoiceB.ref) invoiceB.id = d.invoice.id;
    }
    expect(invoiceB.id, 'B\'s invoice in the console list').toBeGreaterThan(0);
    await page.goto(`${CONSOLE}/m/saas-invoice/${invoiceB.id}`);
    await expect(page.locator('[data-invoice-state]').first()).toHaveAttribute('data-invoice-state', 'open');
    await page.getByTestId(TID.admin.invoiceAction('close-missing')).click();
    await expect(page.getByTestId(TID.admin.invoiceCloseNote)).toBeVisible();
    await page.getByTestId(TID.admin.invoiceReason).fill('e2e: ما زالت في mediafish');
    await page.getByTestId(TID.admin.invoiceSubmit).click();
    await expect(page.getByTestId(TID.admin.invoiceRefusal)).toContainText('ما زالت موجودة في mediafish');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-invoice-state]').first()).toHaveAttribute('data-invoice-state', 'open');
    // the accountant deletes the move in Odoo by hand
    await fake('/__delete', { ref: invoiceB.ref });
    await page.goto(`${CONSOLE}/settings/billing`);
    // the cart's readiness, then the switch back
    const ready = page.getByTestId('admin-billing-mode-readiness');
    await expect(ready.locator('[data-key="cart_api"]')).toHaveAttribute('data-ok', 'true', { timeout: 30_000 });
    await expect(ready.locator('[data-key="cart_methods"]')).toHaveAttribute('data-ok', 'true');
    await page.getByTestId('admin-billing-mode-to-cart').click();
    await page.getByTestId('admin-billing-mode-confirm').click();
    await expect(mode).toHaveAttribute('data-mode', 'cart', { timeout: 30_000 });
  });

  await test.step('«إغلاق محليًا»: the deleted invoice the switch could not void is closed in ECMS only; B\'s cart order then goes through', async () => {
    // the switch's cancel_invoice answered invoice_not_found: the invoice stays open and blocks B's order
    await expect.poll(async () => (await platform.call<SaasInvoiceAdminDetail>('GET', API.platform.billing.invoice(invoiceB.id))).ops
      .find((o) => o.kind === 'cancel_invoice')?.lastError ?? null, { timeout: 60_000 }).toBe('invoice_not_found');
    const blocked = await ob.api.raw('POST', API.saas.subscriptionOrders.create, { period: 'month' });
    expect(blocked).toMatchObject({ status: 409, body: { code: 'checkout_blocked', details: { blockedBy: 'invoice_open' } } });
    await page.goto(`${CONSOLE}/m/saas-invoice/${invoiceB.id}`);
    await expect(page.locator('[data-invoice-state]').first()).toHaveAttribute('data-invoice-state', 'open');
    await page.getByTestId(TID.admin.invoiceAction('close-missing')).click();
    await expect(page.getByTestId(TID.admin.invoiceCloseNote)).toBeVisible();
    await page.getByTestId(TID.admin.invoiceReason).fill('حذف المالك الفاتورة من mediafish يدويًا');
    const resp = page.waitForResponse((r) => r.url().endsWith(API.platform.billing.invoiceAction(invoiceB.id, 'close-missing')));
    await page.getByTestId(TID.admin.invoiceSubmit).click();
    const closed = (await (await resp).json()) as SaasAdminInvoiceActionResponse;
    expect(closed.invoice).toMatchObject({ state: 'cancelled', cancelReason: 'missing_in_odoo' });
    await expect(page.locator('[data-invoice-state]').first()).toHaveAttribute('data-invoice-state', 'cancelled');
    await expect(page.getByTestId(TID.admin.invoiceAction('close-missing'))).toHaveCount(0);
    expect(closed.ops.filter((o) => o.state === 'pending' || o.state === 'in_doubt' || o.state === 'dead')).toEqual([]);
    // B's owner pays the same period through the cart
    const view = await ob.api.call<SaasOrderView>('POST', API.saas.subscriptionOrders.create, { period: 'month' });
    expect(view.order).toMatchObject({ state: 'awaiting_payment', periodStart: invoiceB.periodStart });
  });

  await test.step('a 390 px phone: the order detail fits', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${CONSOLE}/m/saas-order/${orderA.id}`);
    await expect(page.getByTestId(TID.admin.orderDetail)).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
  });

  // the refusals the test meets on purpose — the mode switch's (422 mode_switch_refused, then forced) and «إغلاق محليًا»'s
  // while mediafish still had the invoice (409 invoice_close_refused) — are the browser's only errors
  expect(watch.errors.filter((e) => !/\/settings\/billing: Failed to load resource: the server responded with a status of 422/.test(e)
    && !/\/m\/saas-invoice\/\d+: Failed to load resource: the server responded with a status of 409/.test(e))).toEqual([]);
  expect(watch.errors.length).toBeLessThanOrEqual(2);
  await oa.ctx.close();
  await ob.ctx.close();
});
