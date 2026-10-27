/**
 * The console's «منطقة الخطر» of a center (@ecms/shared center-wipe.ts), end to end against e2e/helpers/billing-stack.sh
 * (API + ng serve + the fake mediafish), on a throw-away center made for the run:
 *  A. Arabic, 1440 px: the card shows «إعادة تهيئة» and «حذف المركز»; «إعادة تهيئة» asks a question, needs a reason and
 *     the slug typed exactly, then the job panel follows the steps to the end (the safety copy's date shown) and the center
 *     is active again; «حذف المركز» the same way, then the archived banner (its reason), the danger zone and the
 *     subscription's actions gone; the centers list hides the deleted center until «المحذوفة» is picked; its address no
 *     longer answers.
 *  B. English, a 390 px phone (another center): the dialog fits (no horizontal overflow) and «Cancel» leaves the center as
 *     it was.
 * 0 console errors (besides the deliberate answers). Run:
 *   E2E_PLATFORM_URL=http://ecms.localhost:4480 E2E_PLATFORM_EMAIL=admin@e2e.local E2E_PLATFORM_PASSWORD='E2e#Owner2026' \
 *   npx playwright test --project=chromium e2e/admin-center-wipe.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type CreateTenantResponse, type ProvisionStatus, type TenantWipeDto } from '@ecms/shared';
import { PlatformApi, watchAccess, type AccessWatch } from './helpers/access.js';
import { switchLanguage } from './helpers/auth.js';
import { signIn } from './helpers/door.js';
import { ENV, centerUrl } from './helpers/env.js';
import { ListPage } from './helpers/list.js';

const CONSOLE = `${ENV.platformUrl}/admin`;
const CONSOLE_API = new URL(ENV.platformUrl).origin;

interface Center {
  tenantId: number;
  slug: string;
  url: string;
}

async function open(browser: Browser, width: number): Promise<{ ctx: BrowserContext; page: Page; watch: AccessWatch }> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width, height: width < 600 ? 844 : 900 } });
  return { ctx, page: await ctx.newPage(), watch: watchAccess(ctx) };
}

const unexpected = (errors: string[], statuses: number[]) =>
  errors.filter((e) => !statuses.some((s) => e.includes(`Failed to load resource: the server responded with a status of ${s}`)));
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function createCenter(platform: PlatformApi, slug: string): Promise<Center> {
  const phone = `011${String(Date.now() % 100_000_000).padStart(8, '0')}`;
  const r = await platform.call<CreateTenantResponse>('POST', API.platform.tenants, {
    slug, nameAr: `مركز التجربة ${slug.slice(-4)}`, ownerName: 'أ. منى رشاد', ownerPhone: phone, ownerPassword: 'Owner#2026x', subscription: { planCode: 'standard' },
  });
  await expect.poll(async () => (await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(r.tenantId))).status, { timeout: 120_000 }).toBe('active');
  return { tenantId: r.tenantId, slug, url: centerUrl(slug) };
}

/** The dialog of `kind`: the reason, the slug typed, «تأكيد» only once both are right. */
async function confirmWipe(page: Page, center: Center, kind: 'reset' | 'delete', reason: string, title: string): Promise<void> {
  await page.getByTestId(TID.admin.wipeAction(kind)).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(title);
  const go = page.getByTestId(TID.admin.wipeConfirm);
  await expect(go).toBeDisabled();
  await page.getByTestId(TID.admin.wipeReason).fill(reason);
  await page.getByTestId(TID.admin.wipeSlug).fill(`${center.slug}-x`);
  await expect(go).toBeDisabled();
  await page.getByTestId(TID.admin.wipeSlug).fill(center.slug);
  await expect(go).toBeEnabled();
  const res = page.waitForResponse((r) => r.url().endsWith(API.platform.tenantWipe(center.tenantId, kind)) && r.request().method() === 'POST');
  await go.click();
  expect((await res).status()).toBe(202);
}

let platform: PlatformApi;
let center: Center;
/** B's own center (A deletes the first one) */
let spare: Center;
let consoleCtx: BrowserContext | null = null;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD (e2e/helpers/billing-stack.sh)');
  test.setTimeout(4 * 60_000);
  const { ctx, page } = await open(browser, 1440);
  consoleCtx = ctx;
  const auth = await signIn(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
  platform = new PlatformApi(page.request, CONSOLE_API, auth.accessToken);
  center = await createCenter(platform, `wipeadm-${Date.now().toString(36)}`);
  spare = await createCenter(platform, `wipeadm-${(Date.now() + 1).toString(36)}b`);
});

test.afterAll(async () => {
  await consoleCtx?.close();
});

test('A. Arabic, 1440: «إعادة تهيئة» to the end, then «حذف المركز»: archived, hidden from the list, its address gone', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const { ctx, page, watch } = await open(browser, 1440);
  await signIn(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
  await switchLanguage(page, 'ar'); // the admin's saved language (B, or another suite, may have left English)
  await page.goto(`${CONSOLE}/centers/${center.tenantId}`);
  const zone = page.getByTestId(TID.admin.dangerZone);
  await expect(zone).toBeVisible();
  await expect(zone).toContainText('منطقة الخطر');

  // «إعادة تهيئة»: a question, a reason, the slug; the job panel to the end; the center active again
  await confirmWipe(page, center, 'reset', 'تجربة إعادة التهيئة من لوحة التحكم', 'هل تريد');
  const job = page.getByTestId(TID.admin.wipeJob);
  await expect(job).toBeVisible();
  await expect(job).toHaveAttribute('data-state', 'done', { timeout: 120_000 });
  await expect(page.getByTestId(TID.admin.wipeStep('rebuild'))).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId(TID.admin.wipeDump)).toContainText('نسخة الأمان');
  await page.screenshot({ path: 'test-results/admin-wipe-ar-1440-reset.png', fullPage: true });
  expect((await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(center.tenantId))).status).toBe('active');
  expect((await page.request.get(`${center.url}${API.boot}`)).status()).toBe(200);

  // «حذف المركز»: archived, with its reason; no danger zone left
  await expect(zone).toBeVisible();
  await confirmWipe(page, center, 'delete', 'إغلاق المركز بطلب مالكه', 'هل تريد');
  await expect(page.getByTestId(TID.admin.archivedBanner)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId(TID.admin.archivedBanner)).toContainText('إغلاق المركز بطلب مالكه');
  await expect(page.getByTestId(TID.admin.dangerZone)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/admin-wipe-ar-1440-archived.png', fullPage: true });
  expect((await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(center.tenantId))).status).toBe('archived');
  expect((await page.request.get(`${center.url}${API.boot}`)).status()).toBe(404);

  // the centers list: hidden by default, shown under «المحذوفة»
  const list = new ListPage(page, CONSOLE, 'tenant');
  await list.open();
  await list.search(center.slug);
  await expect(list.rows).toHaveCount(0);
  await list.toggleFilter('not_archived');
  await list.toggleFilter('archived');
  await expect(list.rows).toHaveCount(1);
  await expect(list.rows.first()).toContainText('مؤرشف');

  expect(unexpected(watch.errors, [404]), 'console errors').toEqual([]);
  await ctx.close();
});

test('B. English, 390: the dialog fits; «Cancel» changes nothing', async ({ browser }) => {
  test.setTimeout(2 * 60_000);
  // signed in on a desktop (the phone layout hides the side menu the sign-in waits for), then the phone's width
  const { ctx, page, watch } = await open(browser, 1440);
  await signIn(page, CONSOLE, ENV.platformEmail!, ENV.platformPassword!);
  await page.setViewportSize({ width: 390, height: 844 });
  await switchLanguage(page, 'en');
  await page.goto(`${CONSOLE}/centers/${spare.tenantId}`);
  await expect(page.getByTestId(TID.admin.dangerZone)).toBeVisible();
  await page.getByTestId(TID.admin.wipeAction('delete')).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByTestId(TID.admin.wipeReason).fill('A test that is cancelled');
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({ path: 'test-results/admin-wipe-en-390.png', fullPage: true });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await platform.call<ProvisionStatus>('GET', API.platform.tenantStatus(spare.tenantId))).status).toBe('active');
  expect(await platform.call<TenantWipeDto[]>('GET', API.platform.tenantWipes(spare.tenantId))).toEqual([]);
  await switchLanguage(page, 'ar'); // the admin's language back for the other suites
  expect(unexpected(watch.errors, []), 'console errors').toEqual([]);
  await ctx.close();
});
