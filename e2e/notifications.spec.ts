/**
 * Notifications, live: on a fresh center the owner (context A) is signed in; a secretary (created through the API,
 * signed in in context B) collects a payment. Without a reload A's bell shows 1 and a toast says so; B, the actor, gets
 * nothing. A opens the panel, marks all read (the badge goes), then finds the item on /notifications. Last, A turns on
 * desktop alerts in «إعداداتي», the tab goes to the background, B collects again and A gets a desktop popup (the
 * browser's Notification is stubbed, permission granted). Fails on any console error in either context.
 *   E2E_PLATFORM_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/notifications.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type CollectPaymentResponse, type RecordData } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';

const SECRETARY = { name: 'منى عبد الرحمن', phone: '01123456781', password: 'Secretary#2026x' };
const STUDENT = 'يوسف أحمد كامل';

interface Popup {
  title: string;
  body?: string;
  tag?: string;
  icon?: string;
}

/** Every console error and page error of a context (the test expects none). */
function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/**
 * The owner's browser: notifications permission granted, `window.Notification` replaced by a recorder
 * (`window.__popups`), and `document.visibilityState` switchable with `window.__forceHidden`.
 */
async function ownerContext(page: Page, origin: string): Promise<void> {
  await page.context().grantPermissions(['notifications'], { origin });
  await page.context().addInitScript(() => {
    const w = window as unknown as { __popups: unknown[]; __forceHidden?: boolean };
    w.__popups = [];
    class RecordingNotification {
      static permission: NotificationPermission = 'granted';
      static requestPermission = async (): Promise<NotificationPermission> => 'granted';
      onclick: (() => void) | null = null;
      constructor(title: string, options: NotificationOptions = {}) {
        w.__popups.push({ title, body: options.body, tag: options.tag, icon: options.icon });
      }
      close(): void {}
    }
    Object.defineProperty(window, 'Notification', { value: RecordingNotification, configurable: true, writable: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.__forceHidden ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !!w.__forceHidden });
  });
}

async function secretaryPage(browser: Browser, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', reducedMotion: 'reduce' });
  watchErrors(ctx, errors);
  return ctx.newPage();
}

test('notifications: a payment reaches the owner live (badge + toast), mark all read, the page, a desktop popup', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  await ownerContext(page, center.url);

  const owner = await test.step('A: the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));
  // nothing yet: no badge
  await expect(page.getByTestId(TID.notif.bell)).toBeVisible();
  await expect(page.getByTestId(TID.notif.bellBadge)).toHaveCount(0);

  const studentId = await test.step('a secretary (API) and a student to pay for', async () => {
    const roles = await owner.search<{ key: string; permissions: string[] }>('role', { fields: ['key', 'permissions'], limit: 50 });
    const secretaryRole = roles.records.find((r) => r.key === 'secretary');
    expect(secretaryRole, 'seeded secretary role').toBeDefined();
    // payment notifications go to report:finance / payment:void holders: the secretary holds neither
    expect(secretaryRole!.permissions).not.toContain('report:finance');
    expect(secretaryRole!.permissions).not.toContain('payment:void');
    await owner.post('/api/users', { name: SECRETARY.name, phone: SECRETARY.phone, password: SECRETARY.password, roleIds: [secretaryRole!.id] });
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    return (await owner.post<RecordData & { id: number }>(API.m('student'), { nameAr: STUDENT, gradeId: grade.id })).id;
  });

  const pageB = await secretaryPage(browser, errors);
  const secretary = await test.step('B: the secretary signs in', async () =>
    ApiSession.fromLogin(pageB, center.url, await loginAs(pageB, center.url, SECRETARY.phone, SECRETARY.password)));
  const collect = (amount: number) =>
    secretary.post<CollectPaymentResponse>(API.billing.collect, { studentId, amount, method: 'cash' });

  await test.step('B collects a payment: A\'s bell shows 1 without a reload, with a toast; B gets nothing', async () => {
    await expect(pageB.getByTestId(TID.notif.bell)).toBeVisible();
    await collect(300);
    await expect(page.getByTestId(TID.notif.bellBadge)).toHaveText('1', { timeout: 20_000 });
    await expect(page.getByRole('alert').filter({ hasText: 'تم تحصيل دفعة' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: STUDENT })).toBeVisible();
    // the actor is never told about their own payment
    await pageB.waitForTimeout(1_500);
    await expect(pageB.getByTestId(TID.notif.bellBadge)).toHaveCount(0);
    await expect(pageB.getByRole('alert').filter({ hasText: 'تم تحصيل دفعة' })).toHaveCount(0);
  });

  await test.step('A opens the panel, marks all read: the badge goes', async () => {
    await page.getByTestId(TID.notif.bell).click();
    const panel = page.getByTestId(TID.notif.panel);
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('تم تحصيل دفعة');
    await expect(panel).toContainText(STUDENT);
    const readAll = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === API.notifications.readAll);
    await panel.getByTestId(TID.notif.markAllRead).click();
    expect((await readAll).ok()).toBe(true);
    await expect(page.getByTestId(TID.notif.bellBadge)).toHaveCount(0);
    await panel.getByTestId(TID.notif.viewAll).click();
    await expect(panel).toBeHidden();
  });

  await test.step('/notifications lists it (read); «غير المقروءة» is empty', async () => {
    await expect(page).toHaveURL(/\/notifications$/);
    const list = page.getByTestId(TID.notif.page);
    await expect(list).toBeVisible();
    const row = list.locator('[data-testid^="notif-item-"]').filter({ hasText: STUDENT });
    await expect(row).toHaveCount(1);
    await expect(row).not.toHaveClass(/unread/);
    await page.getByTestId(TID.notif.filterUnread).click();
    await expect(list.locator('[data-testid^="notif-item-"]')).toHaveCount(0);
    await expect(list).toContainText('لا توجد إشعارات غير مقروءة');
  });

  await test.step('desktop alerts on in «إعداداتي»; the tab in the background gets a popup for the next payment', async () => {
    await page.goto(`${center.url}/settings/me`);
    const desktop = page.getByTestId(TID.notif.prefsDesktop);
    await expect(desktop).toBeEnabled();
    await expect(desktop).not.toBeChecked();
    await desktop.click();
    await expect(desktop).toBeChecked();
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === API.settings.me);
    await page.getByTestId(TID.settings.save).click();
    expect((await saved).ok()).toBe(true);

    await page.evaluate(() => {
      (window as unknown as { __forceHidden: boolean }).__forceHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const { paymentId } = await collect(150);
    expect(paymentId).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __popups: Popup[] }).__popups), { timeout: 20_000 }).toHaveLength(1);
    const [popup] = await page.evaluate(() => (window as unknown as { __popups: Popup[] }).__popups);
    expect(popup!.title).toBe('تم تحصيل دفعة');
    expect(popup!.body).toContain(STUDENT);
    expect(popup!.tag).toMatch(new RegExp(`^ecms:${center.slug}:\\d+$`));
    expect(popup!.icon).toBe('/brand/mark-192.png');
    // a hidden tab gets no toast for it
    await expect(page.getByRole('alert').filter({ hasText: 'تم تحصيل دفعة' })).toHaveCount(0);
    await expect(page.getByTestId(TID.notif.bellBadge)).toHaveText('1');
  });

  await pageB.context().close();
  expect(errors, 'console errors').toEqual([]);
});
