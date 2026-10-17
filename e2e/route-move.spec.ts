/**
 * The staff app under the `/admin` base (docs/SAAS-DESIGN.md §1.3, Release 0): the same build entered at /admin/… keeps
 * every in-app URL under /admin, while today's root links (`/login`, `/m/…`, `/print/…`, `/r/<token>`) behave exactly
 * as before. On a fresh center:
 *   1. the platform console: /admin/login → its home, the dashboard at /admin/dashboard; the centers list at
 *      /admin/m/tenant (a reload stays there), the wizard at /admin/centers/new creates the center;
 *   2. the center, under /admin and then at the root, the same flow: a deep link while signed out → <base>/login with
 *      the returnUrl → back on <base>/m/student once signed in; sign out → <base>/login; sign in → the dashboard at
 *      <base>; every side-menu link points under the base; «الطلاب» → <base>/m/student → the record at
 *      <base>/m/student/<id>; its card and receipt print pages open in a new tab at the ROOT (/print/…, as
 *      window.open('/print/…') does); a reload keeps the URL; the logo goes back to the dashboard;
 *   3. the public receipt link: /r/<token> signed out; /admin/r/<token> restores no session either;
 *   4. under /admin no script, style, icon, translation or API request goes to /admin/… (index.html keeps
 *      <base href="/">); no console errors.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4310 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/route-move.spec.ts
 * It also runs in the front-door project (playwright.config.ts; docs/QA.md), on the production build behind Caddy.
 */
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { API, TID, cairoToday, type CollectPaymentResponse, type RecordData, type ReceiptData, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { consolePath, signInSlot, target } from './helpers/door.js';
import { centerUrl } from './helpers/env.js';
import { ListPage } from './helpers/list.js';
import { navItem } from './helpers/nav.js';
import { createCenter, uniqueCenter, type ProvisionedCenter } from './helpers/platform.js';

const ADMIN = '/admin';
const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const STUDENT = 'نورهان سامح الشافعي';

interface Setup {
  studentId: number;
  paymentId: number;
  publicUrl: string;
}

/** Every console error and page error of a context (the test expects none). */
function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** A fresh browser (no session) whose errors are collected; the staff receipt prints itself, so print() is stubbed. */
async function freshPage(browser: Browser, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors);
  await ctx.addInitScript(() => { window.print = () => undefined; });
  return ctx.newPage();
}

const pathOf = (page: Page): string => new URL(page.url()).pathname;
/** The dashboard of a base: `/` at the root; `/admin` as entered, `/admin/` after an in-app navigation to it. */
const dashboardPath = (base: string): RegExp => (base ? new RegExp(`^${base}/?$`) : /^\/$/);

/** Clicks a link that opens in a new tab and returns that tab, loaded. */
async function openTab(page: Page, link: Locator): Promise<Page> {
  await expect(link).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await tab.waitForLoadState();
  return tab;
}

/** The whole staff flow of one center under `base` ('' = the root of today, '/admin' = the new mount point). */
async function staffFlow(browser: Browser, center: ProvisionedCenter, setup: Setup, base: string, errors: string[]): Promise<void> {
  const page = await freshPage(browser, errors);
  const origin = center.url;
  // index.html keeps <base href="/">: under /admin only the pages themselves are /admin/… — scripts, styles, icons,
  // translations and API calls all stay at the root
  const underAdmin: string[] = [];
  page.context().on('request', (r) => {
    if (r.resourceType() !== 'document' && new URL(r.url()).pathname.startsWith('/admin')) underAdmin.push(`${r.resourceType()} ${r.url()}`);
  });

  await test.step(`${base || '/'}: a deep link signed out → ${base}/login?returnUrl → back there after signing in`, async () => {
    await page.goto(`${origin}${base}/m/student`);
    await expect(page.getByTestId(TID.login.form)).toBeVisible();
    expect(pathOf(page)).toBe(`${base}/login`);
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe('/m/student');
    await page.getByTestId(TID.login.login).fill(center.ownerPhone);
    await page.getByTestId(TID.login.password).fill(center.ownerPassword);
    await page.getByTestId(TID.login.submit).click();
    await expect(page.getByTestId(TID.list.table)).toBeVisible();
    expect(pathOf(page)).toBe(`${base}/m/student`);
  });

  await test.step(`${base || '/'}: sign out → ${base}/login`, async () => {
    await page.getByTestId(TID.shell.userMenu).click();
    await page.getByTestId(TID.shell.logout).click();
    await expect(page.getByTestId(TID.login.form)).toBeVisible();
    expect(pathOf(page)).toBe(`${base}/login`);
  });

  await test.step(`${base || '/'}: sign in → the dashboard; every side-menu link stays under the base`, async () => {
    await loginAs(page, `${origin}${base}`, center.ownerPhone, center.ownerPassword);
    expect(pathOf(page)).toMatch(dashboardPath(base));
    const hrefs = await page.getByTestId(TID.shell.sidebar).locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    expect(hrefs.length).toBeGreaterThan(5);
    for (const href of hrefs) expect(href, 'a side-menu link').toMatch(base ? /^\/admin(\/|$)/ : /^\/(?!admin)/);
  });

  await test.step(`${base || '/'}: «الطلاب» → ${base}/m/student → the record`, async () => {
    await (await navItem(page, 'student')).click();
    const list = new ListPage(page, `${origin}${base}`, 'student');
    await list.waitForResults();
    expect(pathOf(page)).toBe(`${base}/m/student`);
    expect(await list.openRow(0)).toBe(setup.studentId);
    expect(pathOf(page)).toBe(`${base}/m/student/${setup.studentId}`);
    await expect(page.getByTestId(TID.form.field('nameAr'))).toBeVisible();
  });

  await test.step(`${base || '/'}: the card and the receipt print pages open at the root (/print/…)`, async () => {
    const card = page.getByTestId(TID.cards.printStudent);
    await expect(card).toHaveAttribute('href', `/print/cards?ids=${setup.studentId}`);
    const cards = await openTab(page, card);
    await expect(cards.getByTestId(TID.cards.page)).toBeVisible();
    await expect(cards.locator('ecms-student-card')).toHaveCount(1);
    expect(pathOf(cards)).toBe('/print/cards');
    await cards.close();

    await page.getByTestId(TID.form.tab('billing')).click();
    const receiptLink = page.locator(`a.receipt[href="/print/receipt/${setup.paymentId}"]`);
    await expect(receiptLink).toBeVisible();
    const receipt = await openTab(page, receiptLink);
    await expect(receipt.getByTestId(TID.payment.receiptDoc)).toBeVisible();
    await expect(receipt.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
    expect(pathOf(receipt)).toBe(`/print/receipt/${setup.paymentId}`);
    await receipt.close();
  });

  await test.step(`${base || '/'}: a reload keeps the URL; the logo goes back to the dashboard`, async () => {
    const before = page.url();
    await page.reload();
    await expect(page.getByTestId(TID.form.field('nameAr'))).toBeVisible();
    expect(page.url()).toBe(before);
    expect(pathOf(page)).toBe(`${base}/m/student/${setup.studentId}`);
    await page.locator('ecms-topbar a.brand').click();
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect.poll(() => pathOf(page)).toMatch(dashboardPath(base));
  });

  expect(underAdmin, 'sub-resources requested under /admin').toEqual([]);
  await page.context().close();
}

test('route move: the staff app under /admin and at the root, print pages and public links at the root', async ({ page, browser }) => {
  const t = target(test.info());
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);

  // Phase 7: the console under the platform's /admin, or at the root of its own host (t.consoleUrl, the same build)
  const center = await test.step('platform console (under /admin, or on its own host): sign in, the dashboard, the centers list, a reload, a new center', async () => {
    await signInSlot(t.consoleOrigin);
    await loginAs(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
    // the console's home is its dashboard (W1: PLATFORM_HOME = /dashboard); the centers list is one menu click away
    await expect(page.getByTestId(TID.admin.dashboard)).toBeVisible();
    expect(pathOf(page)).toBe(consolePath(t, '/dashboard'));
    await page.goto(`${t.consoleUrl}/m/tenant`);
    await expect(page.getByTestId(TID.list.table)).toBeVisible();
    expect(pathOf(page)).toBe(consolePath(t, '/m/tenant'));
    await page.reload();
    await expect(page.getByTestId(TID.list.table)).toBeVisible();
    expect(pathOf(page)).toBe(consolePath(t, '/m/tenant'));
    const made = await createCenter(page, t.consoleUrl, uniqueCenter(), t.platformUrl);
    expect(pathOf(page)).toBe(consolePath(t, '/centers/new'));
    // the helper derives the center's URL from the console's; the center itself is entered at its root
    return { ...made, url: centerUrl(made.slug, t.platformUrl) };
  });

  const setup = await test.step('a student with a cash payment (API setup)', async (): Promise<Setup> => {
    const p = await freshPage(browser, errors);
    const owner = ApiSession.fromLogin(p, center.url, await loginAs(p, center.url, center.ownerPhone, center.ownerPassword));
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الكيمياء' });
    const teacher = await create('teacher', { nameAr: 'سامي عبد الحميد', title: 'mr' });
    const group = await create('group', {
      name: 'كيمياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: cairoToday(), schedule: DAILY,
    });
    const student = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: [student.id] });
    const paid = await owner.post<CollectPaymentResponse>(API.billing.collect, { studentId: student.id, amount: 250, method: 'cash' });
    const receipt = await owner.getJson<ReceiptData>(API.billing.receipt(paid.paymentId));
    await p.context().close();
    return { studentId: student.id, paymentId: paid.paymentId, publicUrl: receipt.publicUrl };
  });

  await staffFlow(browser, center, setup, ADMIN, errors);
  await staffFlow(browser, center, setup, '', errors);

  await test.step('the public receipt: /r/<token> signed out; /admin/r/<token> restores no session either', async () => {
    const token = setup.publicUrl.split('/r/')[1]!;
    expect(new URL(setup.publicUrl).pathname).toBe(`/r/${token}`);
    const anon = await freshPage(browser, errors);
    await anon.goto(setup.publicUrl);
    await expect(anon.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
    await anon.context().close();

    // a signed-in browser: the refresh cookie is there, yet neither form of the public link uses it
    const staff = await freshPage(browser, errors);
    await loginAs(staff, center.url, center.ownerPhone, center.ownerPassword);
    const calls: string[] = [];
    staff.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`);
    });
    for (const link of [`${center.url}/r/${token}`, `${center.url}${ADMIN}/r/${token}`]) {
      await staff.goto(link);
      await expect(staff.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
    }
    expect(calls.filter((c) => c.startsWith('POST /api/auth/')), 'session calls on a public link').toEqual([]);
    await staff.context().close();
  });

  expect(errors, 'console errors').toEqual([]);
});
