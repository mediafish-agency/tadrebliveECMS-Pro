/**
 * L-C1 — the console's «التعلّم» pieces (docs/PHASE9-LMS-PLAN.md §9.4, P1 rows), on the dev setup and at the door:
 *  1. a center's «الحدود»: every key's effective value and its source; «تعديل الحدود» needs a reason, saves only what
 *     changed, and the card shows «حد خاص بالمركز»; an emptied field goes back to the plan's value (audited, API side);
 *  2. a plan's «حدود الباقة»: a value saved with the plan reaches the center's card at once as «حسب الباقة»;
 *  3. Settings → «التعلّم»: a center added to the list is saved (the video list and the worker's controls kept), and
 *     taking it off asks first; «الفيديو المحمي» for «مراكز محددة» marks a chosen center without «التعلّم», the center
 *     and the worker's controls («معالجة الفيديو») are kept after a reload, and taking the center off video asks first
 *     (axe at 390 and 1440, Arabic and English);
 *  4. who: support reads the card without «تعديل الحدود»;
 *  5. at 390 px the card and the dialog fit the screen (no sideways scroll).
 * Everything it changes is put back (the plan's limits, the learning setting).
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, LEARNING_PLATFORM_PATHS, LRN_TID, TID, type LearningPlatformSetting, type TenantLimitsDto } from '@ecms/shared';
import { createStaff, freshPage, getPlatformSetting, ownerApi, provisionCenter, setPlatformSetting, signIn, target, type Api, type DoorCenter, type Target, type Watch } from './helpers/door.js';
import { switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll } from './learning-staff-setup.js';

test.describe.configure({ mode: 'serial' });

const L = LRN_TID.console;
const GiB = 1024 ** 3;
let t: Target;
let api: Api;
let center: DoorCenter;
let standardPlan = 0;
let planLimitsBefore: Record<string, number> = {};
let learningBefore: LearningPlatformSetting | null = null;
let owner: { ctx: BrowserContext; page: Page; w: Watch };
const watches: Watch[] = [];

async function signedIn(browser: import('@playwright/test').Browser, login: string, password: string, viewport = { width: 1440, height: 900 }) {
  const { page, ctx, w } = await freshPage(browser, { viewport, platform: t.platformUrl });
  watches.push(w);
  await signIn(page, t.consoleUrl, login, password);
  return { ctx, page, w };
}

/** Taiga's number field formats as it goes: clear it, then type like a person. */
async function typeNumber(page: Page, testId: string, value: string): Promise<void> {
  const input = page.getByTestId(testId);
  await input.click();
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  if (value) await input.pressSequentially(value);
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(3 * 60_000);
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD (the platform owner)');
  api = await ownerApi(t);
  center = await provisionCenter(api, { planCode: 'standard', platform: t.platformUrl });
  const plan = (await api.search<{ limits: Record<string, number> | null }>('saas-plan', { domain: ['code', '=', 'standard'], fields: ['limits'] })).records[0]!;
  standardPlan = plan.id;
  planLimitsBefore = plan.limits ?? {};
  learningBefore = await getPlatformSetting<LearningPlatformSetting>(api, 'learning');
  owner = await signedIn(browser, t.ownerEmail!, t.ownerPassword!);
});

test.afterAll(async () => {
  // put back what this suite changed
  if (api && standardPlan) await api.patch(API.record('saas-plan', standardPlan), { limits: planLimitsBefore }).catch(() => undefined);
  if (api && learningBefore) await setPlatformSetting<LearningPlatformSetting>(api, 'learning', () => learningBefore!).catch(() => undefined);
  await owner?.ctx.close();
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test('a center\'s «الحدود»: the defaults, then «تعديل الحدود» with a reason gives the center its own value', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  const panel = page.getByTestId(L.limits.panel);
  await expect(panel.getByTestId(L.limits.row('learningStorageBytes'))).toHaveAttribute('data-source', /^(default|plan)$/);
  await expect(panel.getByTestId(L.limits.row('learningMaxVideoMinutes'))).toContainText('180');
  expect(await axeCheck(page, 'the center\'s limits')).toEqual([]);

  await panel.getByTestId(L.limits.edit).click();
  await typeNumber(page, L.limits.field('learningStorageBytes'), '50');
  // no reason: the dialog stays, nothing is sent
  let sent = false;
  page.on('request', (r) => { if (r.method() === 'PUT' && new URL(r.url()).pathname === LEARNING_PLATFORM_PATHS.tenantLimits(center.tenantId)) sent = true; });
  await page.getByTestId(L.limits.save).click();
  await expect(page.getByTestId(L.limits.reason)).toBeVisible();
  expect(sent).toBe(false);
  await page.getByTestId(L.limits.reason).fill('مساحة إضافية بطلب المركز');
  const put = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === LEARNING_PLATFORM_PATHS.tenantLimits(center.tenantId));
  await page.getByTestId(L.limits.save).click();
  const res = await put;
  expect(res.status()).toBe(200);
  expect(JSON.parse(res.request().postData() ?? '{}')).toEqual({ values: { learningStorageBytes: 50 * GiB }, reason: 'مساحة إضافية بطلب المركز' });
  const row = panel.getByTestId(L.limits.row('learningStorageBytes'));
  await expect(row).toHaveAttribute('data-source', 'center');
  await expect(row).toContainText('50');
  await expect(row).toContainText('حد خاص بالمركز');
  const dto = await api.get<TenantLimitsDto>(LEARNING_PLATFORM_PATHS.tenantLimits(center.tenantId));
  expect(dto.effective.learningStorageBytes).toEqual({ value: 50 * GiB, source: 'center' });
});

test('a plan\'s «حدود الباقة»: a value saved with the plan reaches the center at once, «حسب الباقة»', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/plans/${standardPlan}`);
  const section = page.getByTestId(L.planLimits.section);
  await expect(section).toBeVisible();
  await typeNumber(page, L.planLimits.field('siteMediaCount'), '450');
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === API.record('saas-plan', standardPlan));
  await page.getByTestId(TID.form.save).click();
  const res = await saved;
  expect(res.status()).toBe(200);
  expect(JSON.parse(res.request().postData() ?? '{}').limits).toMatchObject({ siteMediaCount: 450 });
  await page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  const row = page.getByTestId(L.limits.row('siteMediaCount'));
  await expect(row).toHaveAttribute('data-source', 'plan');
  await expect(row).toContainText('450');
  await expect(row).toContainText('حسب الباقة');
});

test('Settings → «التعلّم»: a center added is saved (video and worker kept); taking it off asks first', async () => {
  const { page } = owner;
  await page.goto(`${t.consoleUrl}/settings/learning`);
  const section = page.getByTestId(L.settings.section);
  await expect(section).toBeVisible();
  expect(await axeCheck(page, 'Settings → التعلّم')).toEqual([]);
  // the m2o autocomplete carries its test id on the input itself (shared/ui/m2o-autocomplete.ts)
  const add = section.getByTestId(L.settings.add);
  await add.click();
  await add.pressSequentially(center.slug.slice(0, 8));
  await page.getByRole('option').filter({ hasText: center.nameAr }).first().click();
  await expect(section.getByTestId(L.settings.tenants).locator(`[data-tenant="${center.tenantId}"]`)).toBeVisible();
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await page.getByTestId(TID.admin.settingsSave).click();
  expect((await saved).status()).toBe(200);
  const after = await getPlatformSetting<LearningPlatformSetting>(api, 'learning');
  expect(after.tenantIds).toContain(center.tenantId);
  expect(after.video).toEqual(learningBefore!.video);
  expect(after.worker).toEqual(learningBefore!.worker);

  await section.getByTestId(L.settings.tenants).locator(`[data-tenant="${center.tenantId}"] button`).click();
  await page.getByTestId(TID.admin.settingsSave).click();
  const confirm = page.getByTestId('learning-console-confirm');
  await expect(confirm).toBeVisible();
  const removed = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await confirm.click();
  expect((await removed).status()).toBe(200);
  expect((await getPlatformSetting<LearningPlatformSetting>(api, 'learning')).tenantIds).not.toContain(center.tenantId);
});

test('Settings → «التعلّم» «الفيديو المحمي» + «معالجة الفيديو»: a center turned on is kept after a reload; taking it off asks first', async () => {
  test.setTimeout(3 * 60_000);
  const { page } = owner;
  const V = L.video;
  // the run starts with protected video off and the center without «التعلّم» (the hint), the worker as stored
  const start = await setPlatformSetting<LearningPlatformSetting>(api, 'learning', (v) => ({
    ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId), video: { allCenters: false, tenantIds: [] },
  }));
  await page.goto(`${t.consoleUrl}/settings/learning`);
  const section = page.getByTestId(L.settings.section);
  await expect(page.getByTestId(V.mode('off'))).toBeChecked();
  await expect(section.getByTestId(V.tenants)).toHaveCount(0);

  const pick = async (testId: string) => {
    const input = section.getByTestId(testId);
    await input.click();
    await input.pressSequentially(center.slug.slice(0, 8));
    await page.getByRole('option').filter({ hasText: center.nameAr }).first().click();
  };
  await page.getByTestId(V.mode('some')).check();
  await pick(V.add);
  const chip = section.getByTestId(V.tenants).locator(`[data-tenant="${center.tenantId}"]`);
  await expect(chip).toHaveAttribute('data-no-learning', 'true');
  await expect(section.getByTestId(V.noLearning)).toContainText('غير متاح للمراكز المميزة بعلامة التنبيه');
  // giving it «التعلّم» lifts the hint
  await pick(L.settings.add);
  await expect(chip).not.toHaveAttribute('data-no-learning');
  await expect(section.getByTestId(V.noLearning)).toHaveCount(0);

  // the worker: 22:30 → 08:00, 40 % by day, 12 a center
  await page.getByTestId(V.from).fill('22:30');
  await page.getByTestId(V.from).blur();
  await typeNumber(page, V.duty, '40');
  await typeNumber(page, V.queue, '12');
  await page.getByTestId(V.queue).blur();
  expect(await axeCheck(page, 'Settings → التعلّم, video on')).toEqual([]);

  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await page.getByTestId(TID.admin.settingsSave).click();
  const res = await saved;
  expect(res.status()).toBe(200);
  expect(JSON.parse(res.request().postData() ?? '{}').value).toMatchObject({
    video: { allCenters: false, tenantIds: [center.tenantId] },
    worker: { paused: start.worker.paused, offPeak: { from: '22:30', to: start.worker.offPeak.to }, dayDuty: 0.4, maxQueuedPerCenter: 12 },
  });
  const after = await getPlatformSetting<LearningPlatformSetting>(api, 'learning');
  expect(after.tenantIds).toContain(center.tenantId);
  expect(after.video).toEqual({ allCenters: false, tenantIds: [center.tenantId] });

  // kept after a reload — and axe at 390 and 1440, English and Arabic (the page ends in Arabic)
  for (const lang of ['en', 'ar'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await page.goto(`${t.consoleUrl}/settings/learning`);
      await switchLanguage(page, lang);
      await expect(page.getByTestId(V.mode('some'))).toBeChecked();
      await expect(chip).toBeVisible();
      await expect(chip).not.toHaveAttribute('data-no-learning');
      await expect(page.getByTestId(V.duty)).toHaveValue(/40/);
      await expect(page.getByTestId(V.queue)).toHaveValue('12');
      if (width === 390) await expectNoSideScroll(page, `Settings → التعلّم ${lang}`);
      expect(await axeCheck(page, `Settings → التعلّم ${lang} ${width}`)).toEqual([]);
    }
  }

  // taking it off asks first («الفيديو المحمي» only: the center keeps «التعلّم»)
  await chip.locator('button').click();
  await page.getByTestId(TID.admin.settingsSave).click();
  const confirm = page.getByTestId('learning-console-confirm');
  await expect(confirm).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('هل تريد إيقاف الفيديو المحمي؟');
  expect(await axeCheck(page, 'the video confirmation')).toEqual([]);
  const removed = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.platform.settings('learning'));
  await confirm.click();
  expect((await removed).status()).toBe(200);
  const last = await getPlatformSetting<LearningPlatformSetting>(api, 'learning');
  expect(last.video.tenantIds).not.toContain(center.tenantId);
  expect(last.tenantIds).toContain(center.tenantId);
  expect(last.worker).toEqual(after.worker);
});

test('support reads a center\'s limits without «تعديل الحدود»; at 390 px the card and the dialog fit', async ({ browser }) => {
  const member = await createStaff(api, 'support');
  const support = await signedIn(browser, member.email, member.password);
  await support.page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  await expect(support.page.getByTestId(L.limits.row('learningStorageBytes'))).toHaveAttribute('data-source', 'center');
  await expect(support.page.getByTestId(L.limits.edit)).toHaveCount(0);
  await support.ctx.close();

  // signed in at 1440 (the sign-in helper waits for the sidebar, a drawer at 390 px), then the phone's width
  const phone = await signedIn(browser, t.ownerEmail!, t.ownerPassword!);
  await phone.page.setViewportSize({ width: 390, height: 844 });
  await phone.page.goto(`${t.consoleUrl}/m/tenant/${center.tenantId}`);
  const panel = phone.page.getByTestId(L.limits.panel);
  await expect(panel).toBeVisible();
  const overflow = () => phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  expect(await axeCheck(phone.page, 'the limits at 390')).toEqual([]);
  await panel.getByTestId(L.limits.edit).click();
  await expect(phone.page.getByTestId(L.limits.reason)).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  expect(await axeCheck(phone.page, 'the limits dialog at 390')).toEqual([]);
  await phone.ctx.close();
});
