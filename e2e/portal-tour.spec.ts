/**
 * «الجولة الإرشادية» of the student and guardian portal on the front door (features/portal/tour/; docs/TOURS.md), a fresh
 * center with the portal on, its own guardian and student numbers:
 *   1. a guardian's first sign-in at 390: the first-sign-in tour, once — a reload shows the home page's own tour, the
 *      next reload nothing; «؟» replays the first-sign-in tour and the page's tour; each tab's tour the first time that
 *      tab opens, not again; the dues tab and its steps only where the center shows money (off by default);
 *   2. a student signed in with their own number at 1440: the student page's tour has no switcher and no dues step, and
 *      the tabs the center shows each bring their own tour (their first card is the tab's own title);
 *   3. no console errors.
 * Automatic tours are off in automated browsers (PortalTourService): every context here opts in.
 * Stack: E2E_PLATFORM_DB=ecms_platform_<name>_e2e ECMS_DOOR_PORT=<port> e2e/helpers/stack.sh up; then
 *   ECMS_DOOR_PORT=<port> npx playwright test --project=front-door e2e/portal-tour.spec.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, PORTAL_PROCESSOR_NOTICE, TID } from '@ecms/shared';
import { Api, freshPage, otpCode, ownerApi, provisionCenter, setPlatformSetting, target, uniqueMobile, type DoorCenter, type Target, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TEXTS = JSON.parse(readFileSync(resolve(ROOT, 'apps/web/public/i18n/portal-tour/ar.json'), 'utf8')) as Record<string, Record<string, { title: string; text: string }>>;
const title = (tour: string, step: string) => TEXTS[tour]![step]!.title;
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

let t: Target;
let center: DoorCenter;
let staff: Api;
const guardian = uniqueMobile();
const studentPhone = uniqueMobile();
const kids = { a: 0, b: 0 };

/** Automatic tours in this (automated) browser: PortalTourService's opt-in. */
const optIn = (ctx: BrowserContext) => ctx.addInitScript(() => localStorage.setItem('ecms.tours.automation', 'on'));

async function open(browser: Browser, viewport = PHONE): Promise<{ page: Page; ctx: BrowserContext; w: Watch }> {
  const f = await freshPage(browser, { viewport, platform: t.platformUrl });
  await optIn(f.ctx);
  return f;
}

const card = (page: Page) => page.getByTestId(TID.tour.card);
const cardTitle = (page: Page) => page.getByTestId(TID.tour.title);

/** The mobile number, the code from the fake Odoo's outbox, the privacy notice. */
async function portalSignIn(page: Page, phone: { local: string; e164: string }): Promise<void> {
  await page.goto(`${center.url}/portal/login`);
  const since = Date.now();
  await page.getByTestId(TID.portal.phone).fill(phone.local);
  await page.getByTestId(TID.portal.requestCode).click();
  await page.getByTestId(TID.portal.code).fill(await otpCode(phone.e164, since, 'portal_login'));
  await page.getByTestId(TID.portal.noticeAccept).click();
  await expect(page).toHaveURL(/\/portal(?:[?#]|$)/);
}

/** Walks a tour to its end with «التالي» / «إنهاء»; returns every step's title. */
async function walk(page: Page): Promise<string[]> {
  const titles: string[] = [];
  for (let i = 0; i < 20; i++) {
    await expect(card(page)).toBeVisible();
    titles.push((await cardTitle(page).textContent())!.trim());
    const finish = page.getByTestId(TID.tour.finish);
    if (await finish.isVisible()) {
      await finish.click();
      await expect(card(page)).toHaveCount(0);
      return titles;
    }
    const before = await page.getByTestId(TID.tour.progress).textContent();
    await page.getByTestId(TID.tour.next).click();
    await expect.poll(async () => (await card(page).count()) === 0 || (await page.getByTestId(TID.tour.progress).textContent()) !== before).toBe(true);
    if ((await card(page).count()) === 0) return titles;
  }
  throw new Error('the tour never ended');
}

/** No tour starts here within a moment (the automatic start waits for the page). */
async function expectNoTour(page: Page): Promise<void> {
  await page.waitForTimeout(2_500);
  await expect(card(page)).toHaveCount(0);
}

/** «؟» and one of its entries (the menu closes before the next pick). */
async function help(page: Page, entry: string): Promise<void> {
  await page.getByTestId(TID.tour.help).click();
  await page.getByTestId(entry).click();
  await expect(page.getByTestId(TID.tour.menu)).toHaveCount(0);
}

test.beforeAll(async ({}, info) => {
  t = target(info);
  test.skip(info.project.name !== 'front-door', 'the door only: npm run e2e:door');
  const owner = await ownerApi(t);
  center = await provisionCenter(owner, { nameAr: `مركز جولة البوابة ${Date.now().toString(36).slice(-4)}`, platform: t.platformUrl });
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(owner, 'portal', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, center.tenantId])] }));
  staff = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  expect((await staff.raw('POST', API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version })).ok()).toBe(true);
  await staff.put(API.portalAdmin.settings, { enabled: true, allowGuardians: true, allowStudents: true });
  const grade = (await staff.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  kids.a = (await staff.post<{ id: number }>(API.m('student'), { nameAr: 'سلمى عادل', gradeId: grade.id, guardianPhone: guardian.local, phone: studentPhone.local })).id;
  kids.b = (await staff.post<{ id: number }>(API.m('student'), { nameAr: 'عمر عادل', gradeId: grade.id, guardianPhone: guardian.local })).id;
});

test.afterAll(async () => {
  if (!center) return;
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(await ownerApi(t), 'portal', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
});

test('1. a guardian at 390: the first-sign-in tour once, «؟» replays it, each tab\'s tour the first time it opens', async ({ browser }) => {
  const { page, ctx, w } = await open(browser, PHONE);
  await portalSignIn(page, guardian);
  // the first-sign-in tour on the home page: the students, a student's page, «الأجهزة», the language, «؟»
  await expect(cardTitle(page)).toHaveText(title('portal-welcome', 'hello'));
  const first = await walk(page);
  expect(first).toEqual(expect.arrayContaining([title('portal-welcome', 'students'), title('portal-welcome', 'tabs'), title('portal-welcome', 'help')]));
  // not again after a reload: the home page's own tour on this next page view, then nothing
  await page.reload();
  await expect(cardTitle(page)).toHaveText(title('portal-home', 'cards'));
  expect(await walk(page)).not.toContain(title('portal-welcome', 'hello'));
  await page.reload();
  await expect(page.getByTestId(TID.portal.children)).toBeVisible();
  await expectNoTour(page);
  // «؟» → «الجولة الترحيبية» and «جولة في هذه الصفحة»
  await help(page, TID.tour.welcome);
  await expect(cardTitle(page)).toHaveText(title('portal-welcome', 'hello'));
  await page.getByTestId(TID.tour.skip).click();
  await help(page, TID.tour.page);
  await expect(cardTitle(page)).toHaveText(title('portal-home', 'cards'));
  await page.getByTestId(TID.tour.skip).click();
  await expect(card(page)).toHaveCount(0);

  // a student's page: the switcher (two children on this number), then each tab's tour once
  await page.getByTestId(TID.portal.child(kids.a)).click();
  await expect(cardTitle(page)).toHaveText(title('portal-tab-overview', 'switcher'));
  const overview = await walk(page);
  expect(overview).not.toContain(title('portal-tab-overview', 'money'));
  for (const tab of ['attendance', 'marks', 'schedule']) {
    await page.getByTestId(TID.portal.tab(tab)).click();
    await expect(cardTitle(page)).toHaveText(title(`portal-tab-${tab}`, 'tab'));
    await page.getByTestId(TID.tour.skip).click();
    await expect(card(page)).toHaveCount(0);
  }
  await page.getByTestId(TID.portal.tab('attendance')).click();
  await expectNoTour(page);
  // money is off by default: no tab, so no tour of it
  await expect(page.getByTestId(TID.portal.tab('money'))).toHaveCount(0);
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('2. a student at 1440: the right tabs, each with its own tour', async ({ browser }) => {
  const { page, ctx, w } = await open(browser, DESK);
  await portalSignIn(page, studentPhone);
  await expect(cardTitle(page)).toHaveText(title('portal-welcome', 'hello'));
  await page.getByTestId(TID.tour.skip).click();
  await page.goto(`${center.url}/portal/s/${kids.a}`);
  // one student on this number: no switcher; no money shown: no dues step
  await expect(cardTitle(page)).toHaveText(title('portal-tab-overview', 'head'));
  const overview = await walk(page);
  expect(overview).not.toContain(title('portal-tab-overview', 'switcher'));
  expect(overview).not.toContain(title('portal-tab-overview', 'money'));
  const tabs = await page.getByTestId(TID.portal.tabs).getByRole('tab').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace('portal-tab-', '')));
  expect(tabs[0]).toBe('overview');
  expect(tabs).not.toContain('money');
  for (const tab of tabs.slice(1)) {
    await page.getByTestId(TID.portal.tab(tab)).click();
    await expect(cardTitle(page)).toHaveText(title(`portal-tab-${tab}`, 'tab'));
    await page.getByTestId(TID.tour.skip).click();
    await expect(card(page)).toHaveCount(0);
  }
  expect(w.errors).toEqual([]);
  await ctx.close();
});
