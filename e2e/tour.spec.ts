/**
 * «الجولة الإرشادية» on the front door (docs/TOURS.md; e2e/helpers/door.ts), fresh trial centers:
 *   1. the owner's first sign-in at 1440: the welcome tour (role-filtered: «الحسابات» and «الإدارة» for the owner), done
 *      once; the next page view shows the home page's own tour; the student list's tour runs once (not on a second
 *      list, not again); a model's form shows the generic form steps first; «عدم إظهار الجولات تلقائيًا» survives a
 *      reload (the API keeps tours.auto = false), and «؟» still replays the page's tour;
 *   2. the welcome tour at 390 wide opens the phone drawer for the menu steps and closes it for the top bar's;
 *   3. a secretary's welcome tour has no finance and no settings steps; their first visit to the reception screen
 *      runs its tour, and the card follows the page into full screen (document.fullscreenElement);
 *   4. an account older than the tours gets the one-time invitation, the welcome tour on «بدء الجولة», then no tour by
 *      itself;
 *   5. «أرني كيف»: the group task walks the owner through «جديد» → the form → «إضافة موعد» → «حفظ» → «توليد الحصص» and
 *      the checklist's step is ticked (the next-step notice); the payment task at the reception screen likewise;
 *   6. no console errors anywhere.
 * Automatic tours are off in automated browsers (TourService): every context here opts in.
 *   TOUR_SHOTS=1 also writes the screenshots (AR / EN × light / dark × desk / phone of the welcome, list, student form
 *   and POS tours) to .tmp/tour-shots/.
 * Stack: E2E_PLATFORM_DB=ecms_platform_tour_e2e ECMS_DOOR_PORT=4487 e2e/helpers/stack.sh up; then
 *   ECMS_DOOR_PORT=4487 npx playwright test --project=front-door e2e/tour.spec.ts
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, cairoToday, type OnboardingState, type UserSettings } from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, signIn, signInSlot, uniqueMobile, type DoorCenter, type Watch } from './helpers/door.js';
import { FormPage } from './helpers/form.js';
import { setWeeklySchedule } from './helpers/groups.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = resolve(ROOT, '.tmp/tour-shots');
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Automatic tours in this (automated) browser: TourService's opt-in. */
const optIn = (ctx: BrowserContext) => ctx.addInitScript(() => localStorage.setItem('ecms.tours.automation', 'on'));

async function open(browser: Browser, viewport = DESK): Promise<{ page: Page; ctx: BrowserContext; w: Watch }> {
  const f = await freshPage(browser, { viewport });
  await optIn(f.ctx);
  return f;
}

const card = (page: Page) => page.getByTestId(TID.tour.card);
const title = (page: Page) => page.getByTestId(TID.tour.title);

/** Walks a tour to its end with «التالي» / «إنهاء»; returns every step's title. */
async function walk(page: Page): Promise<string[]> {
  const titles: string[] = [];
  for (let i = 0; i < 30; i++) {
    await expect(card(page)).toBeVisible();
    titles.push((await title(page).textContent())!.trim());
    const finish = page.getByTestId(TID.tour.finish);
    if (await finish.isVisible()) {
      await finish.click();
      await expect(card(page)).toHaveCount(0);
      return titles;
    }
    const before = await page.getByTestId(TID.tour.progress).textContent();
    await page.getByTestId(TID.tour.next).click();
    await expect(page.getByTestId(TID.tour.progress)).not.toHaveText(before ?? '');
  }
  throw new Error('the tour never ended');
}

/** «التالي», then the next step on screen (a press while that step is still on its way is ignored by the runner). */
async function nextStep(page: Page): Promise<void> {
  const before = await page.getByTestId(TID.tour.progress).textContent();
  await page.getByTestId(TID.tour.next).click();
  await expect(page.getByTestId(TID.tour.progress)).not.toHaveText(before ?? '');
}

/** No tour starts here within a moment (the automatic start waits for the page). */
async function expectNoTour(page: Page): Promise<void> {
  await page.waitForTimeout(2_500);
  await expect(card(page)).toHaveCount(0);
}

/** Signs in on a phone (the side menu is the closed drawer there: helpers/auth.ts waits for it to show) */
async function phoneSignIn(page: Page, base: string, login: string, password: string): Promise<void> {
  await signInSlot(base);
  await page.goto(`${base}/login`);
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);
  await page.getByTestId(TID.login.submit).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  await expect(page.getByTestId('shell-menu-toggle')).toBeVisible();
}

async function settings(api: Api): Promise<UserSettings> {
  return api.get<UserSettings>(API.settings.me);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!process.env['TOUR_SHOTS']) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(350); // the card's move
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

let centerA: DoorCenter;
let centerB: DoorCenter;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const owner = await ownerApi();
  centerA = await provisionCenter(owner, { planCode: 'standard' });
  centerB = await provisionCenter(owner, { planCode: 'standard' });
});

test('owner at 1440: the welcome tour once, the home and student-list tours once, «عدم الإظهار» persists, «؟» replays', async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const { page, ctx, w } = await open(browser);
  const base = `${centerA.url}/admin`;
  await signIn(page, base, centerA.ownerPhone, centerA.ownerPassword);
  const api = await Api.login(centerA.url, centerA.ownerPhone, centerA.ownerPassword);

  await test.step('the welcome tour on the first sign-in, the owner\'s sections included', async () => {
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(title(page)).toContainText(centerA.nameAr);
    await expect(card(page)).toHaveAttribute('role', 'dialog');
    await expect(page.getByTestId(TID.tour.progress)).toContainText('الخطوة');
    await shot(page, 'welcome-first-desk');
    const titles = await walk(page);
    expect(titles).toEqual(expect.arrayContaining(['الحسابات', 'الإدارة', 'شاشة الاستقبال', 'زر «؟»', 'ابدأ مركزك خطوة بخطوة']));
    await expect.poll(async () => (await settings(api)).tours.seen['welcome']?.s).toBe('done');
  });

  await test.step('the next page view: the home page\'s own tour (Esc skips it), never the welcome again', async () => {
    await page.reload();
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(title(page)).toHaveText('الصفحة الرئيسية');
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    await expect.poll(async () => (await settings(api)).tours.seen['dashboard']?.s).toBe('skipped');
    await page.reload();
    await expectNoTour(page);
  });

  await test.step('the student list: its tour runs once — not on another list, not on a second visit', async () => {
    await page.goto(`${base}/m/student`);
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(title(page)).toHaveText('الطلاب');
    await expect(page.getByTestId(TID.tour.text)).toContainText('مستمر');
    await page.getByTestId(TID.tour.next).click();
    await expect(title(page)).toHaveText('البحث');
    await page.getByTestId(TID.tour.prev).click();
    await expect(title(page)).toHaveText('الطلاب');
    await page.getByTestId(TID.tour.skip).click();
    await expect(card(page)).toHaveCount(0);
    await page.goto(`${base}/m/group`);
    await expect(page.getByTestId(TID.cp.search)).toBeVisible();
    await expectNoTour(page);
    await page.goto(`${base}/m/student`);
    await expect(page.getByTestId(TID.cp.search)).toBeVisible();
    await expectNoTour(page);
  });

  await test.step('a new student\'s form: the generic form steps first; «عدم إظهار الجولات تلقائيًا» survives a reload', async () => {
    await page.goto(`${base}/m/student/new`);
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(title(page)).toHaveText('مسار التنقل');
    await page.getByTestId(TID.tour.never).click();
    await expect(card(page)).toHaveCount(0);
    await expect.poll(async () => (await settings(api)).tours.auto).toBe(false);
    await page.goto(`${base}/m/teacher/new`);
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    await expectNoTour(page);
    await page.reload();
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    await expectNoTour(page);
  });

  await test.step('«؟»: the switch shows off, and «جولة في هذه الصفحة» replays the page\'s tour', async () => {
    await page.goto(`${base}/m/student`);
    await expect(page.getByTestId(TID.cp.search)).toBeVisible();
    await page.getByTestId(TID.tour.help).click();
    await expect(page.getByTestId(TID.tour.menu)).toBeVisible();
    await expect(page.getByTestId(TID.tour.auto)).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId(TID.tour.guide)).toHaveAttribute('href', /\/help\/admin\/lists-filters-export$/);
    await page.getByTestId(TID.tour.page).click();
    await expect(page.getByTestId(TID.tour.menu)).toHaveCount(0); // the menu closed (its leave animation done)
    await expect(card(page)).toBeVisible();
    await expect(title(page)).toHaveText('الطلاب');
    await expect(page.getByTestId(TID.tour.readGuide)).toHaveAttribute('target', '_blank');
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
    // the welcome tour, replayed from the menu
    await page.getByTestId(TID.tour.help).click();
    await page.getByTestId(TID.tour.welcome).click();
    await expect(title(page)).toContainText(centerA.nameAr, { timeout: 15_000 });
    await page.keyboard.press('Escape');
  });

  await api.dispose();
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('phone (390): the welcome tour opens the drawer for the menu, closes it for the top bar', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const { page, ctx, w } = await open(browser, PHONE);
  await phoneSignIn(page, `${centerB.url}/admin`, centerB.ownerPhone, centerB.ownerPassword);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  await shot(page, 'welcome-first-phone');
  await page.getByTestId(TID.tour.next).click();
  await expect(title(page)).toHaveText('شاشة الاستقبال');
  await expect(page.locator('ecms-shell')).toHaveClass(/drawer-open/);
  await expect(page.getByTestId(TID.tour.ring)).toBeVisible();
  const next = page.getByTestId(TID.tour.next);
  expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot(page, 'welcome-drawer-phone');
  // on to the top bar: the drawer closes
  for (let i = 0; i < 20 && (await title(page).textContent()) !== 'الإشعارات'; i++) await nextStep(page);
  await expect(title(page)).toHaveText('الإشعارات');
  await expect(page.locator('ecms-shell')).not.toHaveClass(/drawer-open/);
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('a secretary: no finance or settings steps; the reception screen\'s tour, also in full screen', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const owner = await Api.login(centerA.url, centerA.ownerPhone, centerA.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { fields: ['key'], limit: 50 })).records;
  const phone = uniqueMobile();
  const password = 'Secretary#2026x';
  await owner.post('/api/users', { name: 'منى عبد الرحمن', phone: phone.local, password, roleIds: [roles.find((r) => r.key === 'secretary')!.id] });
  await owner.dispose();

  const { page, ctx, w } = await open(browser);
  await signIn(page, `${centerA.url}/admin`, phone.local, password);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  const titles = await walk(page);
  for (const no of ['الحسابات', 'الإدارة', 'ابدأ مركزك خطوة بخطوة']) expect(titles).not.toContain(no);
  expect(titles).toEqual(expect.arrayContaining(['شاشة الاستقبال', 'الطلاب', 'المجموعات والحضور']));

  await page.goto(`${centerA.url}/admin/pos`);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  await expect(title(page)).toHaveText('امسح بطاقة الطالب');
  // full screen: the overlay moves into the full-screen element (Taiga's root)
  await page.getByTestId(TID.pos.fullscreen).click({ force: true });
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement?.querySelector('[data-testid="tour-card"]'))).toBe(true);
  await expect(card(page)).toBeVisible();
  await shot(page, 'pos-fullscreen-desk');
  const posTitles = await walk(page);
  expect(posTitles).toEqual(expect.arrayContaining(['تحصيل', 'ملخص اليوم', 'إعدادات الجهاز']));
  await page.evaluate(() => document.exitFullscreen());
  // «؟» on the reception screen replays it
  await page.getByTestId(TID.tour.posHelp).click();
  await expect(title(page)).toHaveText('امسح بطاقة الطالب');
  await page.keyboard.press('Escape');
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('an account older than the tours: the one-time invitation, then no tour by itself', async ({ browser }) => {
  test.setTimeout(2 * 60_000);
  const owner = await Api.login(centerA.url, centerA.ownerPhone, centerA.ownerPassword);
  const roles = (await owner.search<{ key: string }>('role', { fields: ['key'], limit: 50 })).records;
  const phone = uniqueMobile();
  const password = 'Accountant#2026x';
  await owner.post('/api/users', { name: 'كريم عادل', phone: phone.local, password, roleIds: [roles.find((r) => r.key === 'accountant')!.id] });
  await owner.dispose();
  // what tenant migration 0022 wrote for accounts older than 30 days
  const self = await Api.login(centerA.url, phone.local, password);
  await self.patch(API.settings.me, { tours: { auto: false, invite: 'pending' } });

  const { page, ctx, w } = await open(browser);
  await signIn(page, `${centerA.url}/admin`, phone.local, password);
  const invite = page.getByTestId(TID.tour.invite);
  await expect(invite).toBeVisible({ timeout: 20_000 });
  await expect(invite).toContainText('جديد: الجولة الإرشادية');
  await shot(page, 'invite-desk');
  await page.getByTestId(TID.tour.finish).click(); // «بدء الجولة»: the welcome tour
  await expect(title(page)).toContainText(centerA.nameAr, { timeout: 15_000 });
  const titles = await walk(page);
  expect(titles).toContain('الحسابات'); // an accountant: finance, never administration
  expect(titles).not.toContain('الإدارة');
  expect((await settings(self)).tours).toMatchObject({ auto: false, invite: 'done' });
  await page.goto(`${centerA.url}/admin/m/payment`);
  await expect(page.getByTestId(TID.cp.search)).toBeVisible();
  await expectNoTour(page);
  await page.reload();
  await expectNoTour(page);
  await self.dispose();
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('«أرني كيف»: the group and the payment tasks walk the owner through and tick their steps', async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  const api = await Api.login(centerB.url, centerB.ownerPhone, centerB.ownerPassword);
  const teacher = await api.post<{ id: number }>(API.m('teacher'), { nameAr: 'أ. سامح فؤاد', phone: '01123456783' });
  expect(teacher.id).toBeGreaterThan(0);
  await api.post(API.m('subject'), { nameAr: 'الكيمياء' });
  const student = await api.post<{ id: number }>(API.m('student'), { nameAr: 'يوسف أحمد كامل' });
  const code = (await api.search<{ code: string }>('student', { domain: ['id', '=', student.id], fields: ['code'] })).records[0]!.code;
  const grade = (await api.search<{ nameAr: string }>('grade', { fields: ['nameAr'], limit: 1 })).records[0]!.nameAr;
  const steps = async () => (await api.get<OnboardingState>(API.onboarding.state)).steps;

  const { page, ctx, w } = await open(browser);
  const base = `${centerB.url}/admin`;
  await signIn(page, base, centerB.ownerPhone, centerB.ownerPassword);
  // the welcome tour was taken on the phone: the home page's tour may start — skip it
  await page.waitForTimeout(2_500);
  if (await card(page).isVisible()) await page.keyboard.press('Escape');
  await expect(page.getByTestId(TID.onboarding.card)).toBeVisible();
  await expect(page.locator('[data-testid^="onboarding-step-"]')).toHaveCount(7);

  await test.step('group: «جديد» → the form → «إضافة موعد» → «حفظ» → «توليد الحصص»', async () => {
    await page.getByTestId(TID.onboarding.showMe('group')).click();
    await expect(page).toHaveURL(/\/m\/group(\?|$)/);
    await expect(title(page)).toHaveText('أنشئ مجموعة', { timeout: 15_000 });
    await shot(page, 'task-group-new-desk');
    await page.getByTestId(TID.cp.new).click();
    await expect(title(page)).toHaveText('بيانات المجموعة', { timeout: 15_000 });
    const form = new FormPage(page, base, 'group');
    await form.setAll({ name: 'كيمياء الثالث - السبت', subjectId: 'الكيمياء', teacherId: 'سامح', gradeId: grade, startDate: cairoToday(), defaultPlanId: 'اشتراك شهري' });
    await setWeeklySchedule(page, [{ day: 6, start: '16:00', end: '17:30' }]);
    await expect(title(page)).toHaveText('مواعيد المجموعة');
    await form.save();
    await expect(title(page)).toHaveText('توليد الحصص', { timeout: 15_000 });
    await page.getByTestId(TID.group.generateSessions).click();
    await expect(page.getByTestId(TID.onboarding.nextNotice)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(TID.onboarding.nextNotice)).toContainText('أنشئ مجموعة وولّد حصصها');
    await shot(page, 'task-next-notice-desk');
    await page.getByTestId(TID.tour.skip).click(); // «لاحقًا»
    await expect.poll(async () => (await steps()).find((s) => s.key === 'group')?.done).toBe(true);
  });

  await test.step('payment: the reception screen → scan → the amount → «تحصيل وطباعة»', async () => {
    await page.goto(base);
    await expect(page.getByTestId(TID.onboarding.card)).toBeVisible();
    await page.getByTestId(TID.onboarding.showMe('payment')).click();
    await expect(page).toHaveURL(/\/pos(\?|$)/);
    await expect(title(page)).toHaveText('امسح بطاقة الطالب', { timeout: 15_000 });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.type(code);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId(TID.pos.card)).toBeVisible();
    await expect(title(page)).toHaveText('حصّل الدفعة', { timeout: 15_000 });
    const keypad = page.getByTestId(TID.pos.keypad);
    for (let i = 0; i < 4; i++) await keypad.locator('[data-key="back"]').click();
    for (const k of ['1', '0', '0']) await keypad.locator(`[data-key="${k}"]`).click();
    await page.getByTestId(TID.pos.collect).click();
    await expect(page.getByTestId(TID.pos.collected)).toBeVisible();
    await expect(title(page)).toHaveText('تم التحصيل', { timeout: 15_000 });
    await page.getByTestId(TID.tour.finish).click();
    await expect(page.getByTestId(TID.onboarding.nextNotice)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(TID.onboarding.nextNotice)).toContainText('حصّل أول دفعة');
    await page.getByTestId(TID.tour.skip).click();
    await expect.poll(async () => (await steps()).find((s) => s.key === 'payment')?.done).toBe(true);
    expect((await steps()).find((s) => s.key === 'teacher')?.done).toBe(true);
  });

  await api.dispose();
  expect(w.errors).toEqual([]);
  await ctx.close();
});

/** TOUR_SHOTS=1: the welcome, list, student form and POS tours in AR / EN × light / dark × desk / phone (replayed with «؟»). */
test('screenshots (TOUR_SHOTS=1)', async ({ browser }) => {
  test.skip(!process.env['TOUR_SHOTS'], 'TOUR_SHOTS=1 writes them');
  test.setTimeout(12 * 60_000);
  const api = await Api.login(centerB.url, centerB.ownerPhone, centerB.ownerPassword);
  const student = (await api.search<{ id: number }>('student', { fields: ['id'], limit: 1 })).records[0]!.id;
  const base = `${centerB.url}/admin`;
  for (const lang of ['ar', 'en'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      await api.patch(API.settings.me, { lang, theme, tours: { auto: false } });
      for (const [size, viewport] of [['desk', DESK], ['phone', PHONE]] as const) {
        const { page, ctx, w } = await open(browser, viewport);
        const tag = `${lang}-${theme}-${size}`;
        if (size === 'phone') await phoneSignIn(page, base, centerB.ownerPhone, centerB.ownerPassword);
        else await signIn(page, base, centerB.ownerPhone, centerB.ownerPassword);
        const replay = async (url: string, name: string, step = 1) => {
          await page.goto(url);
          await expect(page.getByTestId(TID.shell.sidebar)).toBeAttached();
          await page.waitForTimeout(800);
          await page.getByTestId(TID.tour.help).click();
          await page.getByTestId(name === 'welcome' ? TID.tour.welcome : TID.tour.page).click();
          await expect(page.getByTestId(TID.tour.menu)).toHaveCount(0);
          await expect(card(page)).toBeVisible({ timeout: 15_000 });
          for (let i = 0; i < step; i++) await nextStep(page);
          await shot(page, `${name}-${tag}`);
          await page.keyboard.press('Escape');
          await expect(card(page)).toHaveCount(0);
        };
        await replay(base, 'welcome', size === 'phone' ? 4 : 4);
        await replay(`${base}/m/student`, 'list', 0);
        await replay(`${base}/m/student/${student}`, 'student-form', 5);
        await page.goto(`${base}/pos`);
        await page.getByTestId(TID.tour.posHelp).click();
        await expect(card(page)).toBeVisible({ timeout: 15_000 });
        await shot(page, `pos-${tag}`);
        await page.keyboard.press('Escape');
        expect(w.errors, tag).toEqual([]);
        await ctx.close();
      }
    }
  }
  await api.patch(API.settings.me, { lang: 'ar', theme: 'light' });
  await api.dispose();
});
