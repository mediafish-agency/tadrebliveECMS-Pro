/**
 * The platform console (under /admin, or on its own host — Phase 7: t.consoleUrl) (docs/SAAS-DESIGN.md §1.3, §4.6, §5.6; platform-perms.ts roles), on the front door
 * and on the dev setup:
 *  1. the owner: home /admin/dashboard, the full menu; «إضافة عضو» shows the one-time password once (and only once),
 *     and that password signs the new member in;
 *  2. every role's home and menu (sales, support, accounting, content): exactly the items its permissions open; a page
 *     outside them sends the member back to its home; the content role lands on /admin/content/pages;
 *  3. plans and prices: a new monthly price on the standard plan becomes the live one and, at the door, reaches
 *     /pricing and its JSON-LD Offer within 5 s;
 *  4. a center's subscription override needs a reason, then shows in the timeline and moves the trial's end;
 *  5. (door) the console's old paths answer 308 to /admin with the query kept;
 *  6. (door) the generic alerts list (/m/ops-alert) and an alert's record read like the dashboard card: the kind, the
 *     subject (a finding and its number, the card plugin's setup, the billing system's error) and the details as labelled
 *     rows — never their codes — on a desktop in Arabic and on a phone in English (small fixes 2026-10-21);
 *  7. sales (sales.ts): «تنبيه المبيعات» in «التسجيل الذاتي» (off, the owner's phone; on without a phone is refused
 *     before anything is sent; saved in E.164), and a new center's activity — the centers list's column and badge, the
 *     center's «النشاط» card, the dashboard's «بدء العمل خلال 3 أيام» — on a desktop in Arabic and on a phone in English.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, cairoToday, type PlatformRole, type PlatformSettings, type TenantActivityDto } from '@ecms/shared';
import {
  consolePath, createStaff, freshPage, getPlatformSetting, ownerApi, provisionCenter, runStamp, setPlatformSetting, signIn, target, type Target, type Watch,
} from './helpers/door.js';
import { switchLanguage } from './helpers/auth.js';
import { ackOpsAlerts, seedOpsAlerts } from './helpers/ops-alerts.js';
import { expectTextContains, fillIn } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

/**
 * The side-menu rows each role sees (docs/SAAS-DESIGN.md §5.6, core/layout/menu.ts PLATFORM_MENU through
 * platform-perms.ts). `new-center` is the row whose test id is TID.platform.newCenter.
 */
/** Phase 2 (W4): «الفواتير» for every role that reads saas-invoice / saas-payment (owner, support, accounting) */
// cart payments: «طلبات الاشتراكات» (saas-order:read — every role that reads the invoices)
const BILLING = ['billing-invoices', 'billing-orders', 'billing-payments', 'billing-revenue', 'billing-aging', 'billing-reconciliation'];
// Phase 9b: «معالجة الفيديو» / «استهلاك التعلّم» (tenant:read); Phase 10: «الإضافات» (saas-addon:read) — every role that reads the plans
const CATALOG = ['addons', 'learning-video', 'learning-usage'];
const MENUS: Record<PlatformRole, string[]> = {
  owner: ['dashboard', 'tenant', 'new-center', 'subscriptions', 'plans', 'leads', 'leads-board', 'signups', 'content-pages', 'content-blog',
    'content-help', 'content-media', 'content-navigation', 'content-signup-texts', 'platform-settings', 'staff', 'audit', 'health', 'me', ...BILLING, ...CATALOG],
  sales: ['dashboard', 'tenant', 'subscriptions', 'plans', 'leads', 'leads-board', 'signups', 'me', ...CATALOG],
  support: ['dashboard', 'tenant', 'new-center', 'subscriptions', 'plans', 'signups', 'health', 'me', ...BILLING, ...CATALOG],
  accounting: ['dashboard', 'tenant', 'subscriptions', 'plans', 'platform-settings', 'audit', 'health', 'me', ...BILLING, ...CATALOG],
  content: ['dashboard', 'leads', 'leads-board', 'content-pages', 'content-blog', 'content-help', 'content-media', 'content-navigation', 'content-signup-texts', 'me'],
};
/** the console's routes (Phase 7: under t.consoleUrl — `/admin/…` on the platform host, the root of the console's host) */
const HOMES: Record<PlatformRole, string> = { owner: '/dashboard', sales: '/dashboard', support: '/dashboard', accounting: '/dashboard', content: '/content/pages' };
/** a page each non-owner role may not open (its guard sends the member home) */
const FORBIDDEN: Record<Exclude<PlatformRole, 'owner'>, string> = { sales: '/staff', support: '/leads', accounting: '/content/pages', content: '/plans' };

let t: Target;
const startedAt = Date.now();
let owner: { ctx: BrowserContext; page: Page; w: Watch };
let supportMember: { email: string; password: string } | null = null;
const watches: Watch[] = [];

/** The menu rows in the sidebar (closed groups included), as MENUS keys. */
async function menuKeys(page: Page): Promise<string[]> {
  const aside = page.getByTestId(TID.shell.sidebar);
  await expect(aside.locator('[data-testid^="nav-"]').first()).toBeAttached();
  const ids = await aside.locator('[data-testid]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!));
  const keys = ids
    .map((id) => (id === TID.platform.newCenter ? 'nav-new-center' : id))
    .filter((id) => id.startsWith('nav-') && !/^nav-(group|badge|pin|collapse|favorites)(-|$)/.test(id))
    .map((id) => id.slice(4));
  return [...new Set(keys)].sort();
}

async function signedIn(browser: Browser, login: string, password: string, viewport = { width: 1440, height: 900 }): Promise<{ ctx: BrowserContext; page: Page; w: Watch }> {
  const { page, ctx, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  await signIn(page, t.consoleUrl, login, password);
  return { ctx, page, w };
}

test.beforeAll(async ({ browser }, info) => {
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  owner = await signedIn(browser, t.ownerEmail!, t.ownerPassword!);
});

test.afterAll(async () => {
  await owner?.ctx.close();
  for (const w of watches) {
    expect(w.errors, 'console errors').toEqual([]);
    expect(w.googleOrMeta).toEqual([]);
  }
});

test('the owner: the dashboard home and the full menu; «إضافة عضو» shows the one-time password once', async () => {
  const { page } = owner;
  await expect(page.getByTestId(TID.admin.dashboard)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(consolePath(t, HOMES.owner));
  expect(await menuKeys(page)).toEqual([...MENUS.owner].sort());

  const stamp = runStamp();
  const email = `support-${stamp}@e2e.local`;
  await page.goto(`${t.consoleUrl}/staff`);
  await page.getByTestId(TID.admin.staffCreate).click();
  await fillIn(page.getByTestId(TID.admin.staffName), `دعم فني ${stamp}`);
  await fillIn(page.getByTestId(TID.admin.staffEmail), email);
  await page.getByTestId(`${TID.admin.staffRole}-support`).check();
  await page.getByTestId(TID.admin.staffSubmit).click();
  const shown = page.getByTestId(TID.admin.staffPassword);
  await expect(shown).toBeVisible();
  const password = (await shown.innerText()).trim();
  expect(password.length, 'a generated password').toBeGreaterThanOrEqual(10);
  await page.locator('ecms-staff-password-dialog').getByRole('button', { name: /^(إغلاق|Close)$/ }).click();
  await expect(shown).toHaveCount(0);
  // shown once: the team list never repeats it, a reload neither
  const row = page.locator('tr', { hasText: email });
  await expect(row).toBeVisible();
  await expect(page.locator('body')).not.toContainText(password);
  await page.reload();
  await expect(page.locator('tr', { hasText: email })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(password);
  supportMember = { email, password };
});

test('each role\'s home and menu; a page outside the role sends the member home', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  expect(supportMember, 'the support member made by the previous test').not.toBeNull();
  const api = await ownerApi(t);
  const members: [Exclude<PlatformRole, 'owner'>, { email: string; password: string }][] = [
    ['support', supportMember!],
    ['sales', await createStaff(api, 'sales')],
    ['accounting', await createStaff(api, 'accounting')],
    ['content', await createStaff(api, 'content')],
  ];
  for (const [role, m] of members) {
    await test.step(role, async () => {
      const { ctx, page } = await signedIn(browser, m.email, m.password);
      await expect.poll(() => new URL(page.url()).pathname, { message: `${role}'s home` }).toBe(consolePath(t, HOMES[role]));
      expect(await menuKeys(page), `${role}'s menu`).toEqual([...MENUS[role]].sort());
      await page.goto(`${t.consoleUrl}${FORBIDDEN[role]}`);
      await expect.poll(() => new URL(page.url()).pathname, { message: `${role} at ${FORBIDDEN[role]}` }).toBe(consolePath(t, HOMES[role]));
      await ctx.close();
    });
  }
});

test('plans and prices: a new monthly price goes live (and, at the door, reaches /pricing and its JSON-LD within 5 s)', async ({ request }) => {
  const { page } = owner;
  const amount = 400 + Math.floor(Math.random() * 500);
  await page.goto(`${t.consoleUrl}/plans`);
  const api = await ownerApi(t);
  const plan = (await api.search<{ code: string }>('saas-plan', { domain: ['code', '=', 'standard'], fields: ['code'] })).records[0]!;
  await page.getByTestId(TID.admin.planRow(plan.id)).click();
  await page.getByTestId(TID.admin.priceAdd).click();
  await page.getByTestId(TID.admin.pricePeriod).locator('label', { hasText: /^\s*(شهري|Monthly)\s*$/ }).click();
  // Taiga's number field formats as it goes: type like a person
  const amountInput = page.getByTestId(TID.admin.priceAmount);
  await amountInput.click();
  await amountInput.pressSequentially(String(amount));
  await expect(amountInput).toHaveValue(new RegExp(String(amount).split('').join('[\\s,٬]?')));
  const created = page.waitForResponse((r) => new URL(r.url()).pathname === API.m('saas-plan-price') && r.request().method() === 'POST');
  await page.getByTestId(TID.admin.priceSubmit).click();
  expect((await created).status()).toBeLessThan(300);
  const history = page.getByTestId(TID.admin.priceHistory);
  await expect(history.locator('tr').filter({ hasText: String(amount) }).first()).toBeVisible();

  const live = await api.search<{ amountGross: number | string; active: boolean; period: string }>('saas-plan-price', {
    domain: [['planId', '=', plan.id], ['period', '=', 'month'], ['active', '=', true]], fields: ['amountGross', 'active', 'period'],
  });
  expect(live.records.map((r) => Number(r.amountGross)), 'the live monthly price').toEqual([amount]);

  if (!t.door) return;
  const started = Date.now();
  await expect.poll(async () => {
    const html = await (await request.get(`${t.platformUrl}/pricing`)).text();
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as unknown);
    const offers = JSON.stringify(ld);
    return html.includes(String(amount)) && offers.includes(`"price":"${amount}`) && offers.includes('"priceCurrency":"EGP"');
  }, { timeout: 5_000, intervals: [250, 500], message: `/pricing shows ${amount} ج.م and its Offer` }).toBe(true);
  console.log(`price live on /pricing after ${Date.now() - started} ms`);
});

test('a center\'s subscription: an override needs a reason, then shows in the timeline and moves the trial\'s end', async () => {
  test.setTimeout(2 * 60_000);
  const { page } = owner;
  const center = await provisionCenter(await ownerApi(t), { planCode: 'standard', platform: t.platformUrl });
  await page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  const panel = page.getByTestId(TID.admin.subscriptionPanel);
  await expect(panel.getByTestId(TID.admin.subscriptionState)).toHaveAttribute('data-state', 'trialing');
  const api = await ownerApi(t);
  const before = (await api.get<{ subscription: { trialEndsAt: string } }>(API.platform.subscriptions.get(center.tenantId))).subscription.trialEndsAt;

  await panel.getByTestId(TID.admin.override('extend-trial')).click();
  const submit = page.getByTestId(TID.admin.overrideSubmit);
  await expect(submit).toBeVisible();
  // no reason: nothing is sent, the field says why
  let posted = false;
  const onRequest = (r: { url(): string; method(): string }) => { if (r.method() === 'POST' && r.url().includes('/api/platform/subscriptions/')) posted = true; };
  page.on('request', onRequest);
  await submit.click();
  await expect(page.locator('tui-error').filter({ hasText: /\S/ }).first()).toBeVisible();
  page.off('request', onRequest);
  expect(posted, 'an override without a reason is not sent').toBe(false);

  const reason = `تمديد للتجربة بعد مكالمة المبيعات ${runStamp()}`;
  await fillIn(page.getByTestId(TID.admin.overrideReason), reason);
  const sent = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.subscriptions.action(center.tenantId, 'extend-trial'));
  await submit.click();
  expect((await sent).status()).toBeLessThan(300);
  await expect(submit).toHaveCount(0);
  await expect(panel.getByTestId(TID.admin.timeline)).toContainText(reason);

  const after = (await api.get<{ subscription: { trialEndsAt: string } }>(API.platform.subscriptions.get(center.tenantId))).subscription.trialEndsAt;
  expect(Date.parse(after) - Date.parse(before), 'the trial moved by 7 days').toBe(7 * 86_400_000);
  expect(after.slice(0, 10) > cairoToday()).toBe(true);
});

test('the alerts list and an alert read in words: the kind, the subject, the details (door)', async ({ browser }) => {
  test.skip(!t.door, 'alerts written into the e2e stack\'s platform DB: front door only');
  test.setTimeout(2 * 60_000);
  const stamp = runStamp();
  const invoice = `SUB-2026-E${stamp}`;
  const ids = seedOpsAlerts([
    { kind: 'billing_reconcile', severity: 'critical', subject: `missing_in_odoo:${invoice}`, details: { ecmsState: 'open', odooState: null, expectedGross: 1140 } },
    { kind: 'billing_card_setup', severity: 'critical', subject: 'plugin_url', details: { order: `ORD-2026-E${stamp}` } },
    { kind: 'otp_failure_rate', severity: 'warning', subject: 'odoo:timeout', details: { code: 504, error: 'timeout', purpose: 'signup' } },
  ]);
  try {
    // the list (Arabic, desktop): each row in words, its codes nowhere
    const { page } = owner;
    await page.goto(`${t.consoleUrl}/m/ops-alert`);
    const table = page.getByTestId(TID.list.table);
    const finding = table.locator('tr', { hasText: invoice });
    await expect(finding).toContainText('غير موجودة في mediafish');
    await expect(finding).toContainText('فرق في مطابقة الفوترة');
    const card = table.locator('tr', { hasText: 'رابط صفحة الدفع من mediafish خارج النطاقات المسموح بها' });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('تعذّر بدء الدفع بالبطاقة');
    const otp = table.locator('tr', { hasText: 'نسبة مرتفعة من رموز التحقق لم تصل' });
    await expect(otp.first()).toBeVisible();
    for (const [row, codes] of [[finding, ['missing_in_odoo', 'billing_reconcile']], [card, ['plugin_url', 'billing_card_setup']], [otp, ['odoo:', 'otp_failure_rate']]] as const) {
      for (const code of codes) await expect(row, code).not.toContainText(code);
    }
    // the record: its name, the subject, the details as labelled rows
    await finding.click();
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    await expect(page.locator('h1')).toContainText('فرق في مطابقة الفوترة');
    const subject = page.getByTestId(TID.form.field('subject'));
    await expect(subject).toContainText('غير موجودة في mediafish');
    await expect(subject).toContainText(invoice);
    await expect(page.getByTestId(TID.form.field('kind'))).toContainText('فرق في مطابقة الفوترة');
    const details = page.getByTestId(TID.form.field('details'));
    await expect(details).toContainText('الحالة في ECMS');
    await expect(details).toContainText('مستحقة');
    await expect(details).toContainText('المبلغ المتوقع');
    await expect(details).toContainText('1140');
    for (const key of ['ecmsState', 'odooState', 'expectedGross', 'missing_in_odoo']) await expect(page.locator('main'), key).not.toContainText(key);

    // a phone, in English: the cards read the same
    const phone = await signedIn(browser, t.ownerEmail!, t.ownerPassword!); // signed in on a desktop (its sidebar), then a phone's width
    await switchLanguage(phone.page, 'en');
    await phone.page.setViewportSize({ width: 390, height: 844 });
    await phone.page.goto(`${t.consoleUrl}/m/ops-alert`);
    const cards = phone.page.locator('ecms-mobile-cards');
    await expect(cards.locator('button.card', { hasText: invoice })).toContainText('Missing in mediafish');
    await expect(cards.locator('button.card', { hasText: invoice })).toContainText('A billing reconciliation finding');
    await expect(cards.locator('button.card', { hasText: 'mediafish answered a payment page outside the allowed hosts' })).toHaveCount(1);
    await expect(cards).not.toContainText('plugin_url');
    await expect(cards).not.toContainText('missing_in_odoo');
    // the owner's language back (a saved preference would follow the other tests' sessions)
    await phone.page.setViewportSize({ width: 1440, height: 900 });
    await switchLanguage(phone.page, 'ar');
    await phone.ctx.close();
  } finally {
    ackOpsAlerts(ids);
  }
});

test('sales: the new-trial alert\'s switch, and a new center\'s activity in the list, on its page and on the dashboard', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { page } = owner;
  const api = await ownerApi(t);
  const before = await setPlatformSetting<PlatformSettings['sales']>(api, 'sales', () => ({ trialAlert: { enabled: false, phone: '+201125353363' } }));
  try {
    // «التسجيل الذاتي»: the second card, off, the owner's phone in its local form
    await page.goto(`${t.consoleUrl}/settings/signup`);
    const card = page.getByTestId(TID.admin.salesAlert);
    await expect(card).toContainText('تنبيه المبيعات بكل مركز جديد');
    await expect(card).toContainText('رقم محمول المبيعات');
    await expect(card).toContainText('mediafish');
    await expect(card).not.toContainText(/odoo/i);
    const sw = page.getByTestId(TID.admin.salesAlertEnabled);
    const phoneField = page.getByTestId(TID.admin.salesAlertPhone);
    await expect(sw).not.toBeChecked();
    await expect(phoneField).toHaveValue('01125353363');
    // on without a phone: the field says why, nothing is sent
    let sent = false;
    const onRequest = (r: { url(): string; method(): string }) => { if (r.method() === 'PUT' && r.url().includes(API.platform.settings('sales'))) sent = true; };
    page.on('request', onRequest);
    await sw.click();
    await expect(sw).toBeChecked();
    await phoneField.fill('');
    await page.getByTestId(TID.admin.salesAlertSave).click();
    await expect(card.locator('tui-error')).toContainText('أدخل رقم المحمول لتشغيل التنبيه');
    page.off('request', onRequest);
    expect(sent, 'switching on without a phone is not sent').toBe(false);
    // a phone typed with spaces: saved in E.164
    await phoneField.fill('0100 123 4567');
    const saved = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.settings('sales') && r.request().method() === 'PUT');
    await page.getByTestId(TID.admin.salesAlertSave).click();
    expect((await saved).status()).toBe(200);
    await expect(phoneField).toHaveValue('01001234567');
    expect(await getPlatformSetting(api, 'sales')).toEqual({ trialAlert: { enabled: true, phone: '+201001234567' } });
  } finally {
    await setPlatformSetting<PlatformSettings['sales']>(api, 'sales', () => before);
  }

  // a new center: its activity is read right after its provisioning
  const center = await provisionCenter(api, { platform: t.platformUrl });
  await expect.poll(async () => (await api.get<TenantActivityDto>(API.platform.tenantActivity(center.tenantId))).computedAt, {
    message: 'the new center\'s activity is read', timeout: 30_000,
  }).not.toBeNull();
  // the centers list: the activity column in words and the badge
  await page.goto(`${t.consoleUrl}/m/tenant`);
  const row = page.getByTestId(TID.list.table).locator('tr', { hasText: center.slug });
  await expect(row).toContainText('طلاب: 0 · مجموعات: 0 · حضور: 0');
  await expect(row).toContainText('في أيامه الأولى');
  // its page: the «النشاط» card
  await page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  const panel = page.getByTestId(TID.admin.activityPanel);
  await expect(panel.getByTestId(TID.admin.activation)).toHaveAttribute('data-activation', 'waiting');
  await expect(panel.getByTestId(TID.admin.activation)).toContainText('في أيامه الأولى');
  await expectTextContains(panel.getByTestId(TID.admin.activityRow('students')), '0');
  await expect(panel.getByTestId(TID.admin.activityRow('firstAttendanceAt'))).toContainText('لم يحدث بعد');
  await expect(panel).toContainText('72 ساعة');
  // the dashboard: the block under the signup funnel (this center is in its first days)
  await page.goto(`${t.consoleUrl}/dashboard`);
  await expect(page.getByTestId(TID.admin.funnel).getByTestId(TID.admin.activation)).toContainText('في أيامها الأولى');

  // a phone, in English: the card, the list's cards, the settings card — nothing wider than the screen
  const phone = await signedIn(browser, t.ownerEmail!, t.ownerPassword!);
  await switchLanguage(phone.page, 'en');
  try {
    await phone.page.setViewportSize({ width: 390, height: 844 });
    const noSideScroll = async (where: string) =>
      expect(await phone.page.evaluate(() => document.documentElement.scrollWidth), `${where}: no horizontal scroll at 390 px`).toBeLessThanOrEqual(390);
    await phone.page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
    const p = phone.page.getByTestId(TID.admin.activityPanel);
    await expect(p).toContainText('Activity');
    await expect(p.getByTestId(TID.admin.activation)).toContainText('In its first days');
    await expect(p).toContainText('Sessions with attendance');
    await noSideScroll('the center');
    await phone.page.goto(`${t.consoleUrl}/m/tenant`);
    const cards = phone.page.locator('ecms-mobile-cards');
    // a phone's card: the name, the slug and the activation badge (its first list columns); the counts are on the center's card
    await expect(cards.locator('button.card', { hasText: center.slug })).toContainText('In its first days');
    await noSideScroll('the centers');
    await phone.page.goto(`${t.consoleUrl}/settings/signup`);
    await expect(phone.page.getByTestId(TID.admin.salesAlert)).toContainText('Alert sales about every new center');
    await noSideScroll('the settings');
  } finally {
    // the owner's language back (a saved preference would follow the other tests' sessions)
    await phone.page.setViewportSize({ width: 1440, height: 900 });
    await switchLanguage(phone.page, 'ar');
    await phone.ctx.close();
  }
});

test('every action above is in the platform audit log', async () => {
  const api = await ownerApi(t);
  const audit = await api.search<{ action: string; at: string; tenantId: number | null }>('platform-audit', { limit: 200, order: 'id desc', fields: ['action', 'at', 'tenantId'] });
  const since = audit.records.filter((r) => Date.parse(r.at) >= startedAt - 1_000).map((r) => r.action);
  for (const action of ['staff.created', 'saas-plan-price.create', 'subscription.extend-trial']) expect(since, `audit «${action}»`).toContain(action);
});

test('the console\'s old paths answer 308 to the console, the query kept (door)', async ({ request }) => {
  test.skip(!t.door, 'Caddy\'s rules: front door only');
  // to /admin on the platform host (no console host), to the console's own host (Phase 7)
  for (const path of ['/login', '/m/tenant?q=1', '/m/tenant/5', '/centers/new', '/settings/me', '/notifications', '/attendance', '/reminders', '/lms', '/lms/subscriptions']) {
    const res = await request.get(`${t.platformUrl}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(308);
    const location = res.headers()['location'] ?? '';
    expect(new URL(location, t.platformUrl).toString(), path).toBe(`${t.consoleUrl}${path}`);
  }
  // and the console itself is the SPA there
  const login = await request.get(`${t.consoleUrl}/login`);
  expect(login.status()).toBe(200);
  expect(await login.text()).toContain('<base href="/">');
});

