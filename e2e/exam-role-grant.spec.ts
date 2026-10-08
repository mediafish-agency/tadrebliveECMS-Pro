/**
 * Adding an exam from the exams list, and who may add exams (the owner's choice per role («الأدوار والصلاحيات»), not fixed to teachers: the «الاختبارات» row
 * offers «إضافة» although exams are created by their own endpoint (POST /api/exams checks exam:create; the model's
 * generic create is off, so the matrix used to grey that cell out). On a fresh center:
 *   0. the owner adds an exam from the exams list (menu «الاختبارات» → «+ جديد» → pick the group → the create dialog);
 *   1. an assistant (seeded: reads exams, enters marks, cannot add them) sees no «اختبار جديد» on the group page;
 *   2. the owner ticks «إضافة» on «الاختبارات» for «المساعد» and saves;
 *   3. after a reload the assistant adds an exam from the group page and gets its sheet — still without «نشر النتائج»
 *      (exam:update was not granted);
 *   4. no console errors.
 *   E2E_PLATFORM_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/exam-role-grant.spec.ts
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import { API, TID, cairoToday, type CreateExamsResponse, type RecordData, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { fillIn, pathIs, pickSuggestion } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const ASSISTANT = { name: 'سلمى عادل حسن', phone: '01123456781', password: 'Assist#2026x' };
const TITLE = 'اختبار قصير';
const GROUP = 'كيمياء الثالث الثانوي';
const LIST_TITLE = 'اختبار الشهر';
/** test ids of the roles section (written in its template, as in users-roles.spec.ts) */
const ROLES = { tab: (key: string) => `role-${key}`, perm: (model: string, action: string) => `perm-${model}-${action}` };

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

test('roles: the owner lets the assistant add exams; the assistant adds one from the group page', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(4 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const auth = await test.step('the owner signs in', async () => loginAs(page, center.url, center.ownerPhone, center.ownerPassword));
  const owner = ApiSession.fromLogin(page, center.url, auth);

  const setup = await test.step('a group and an assistant user (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الكيمياء' });
    const teacher = await create('teacher', { nameAr: 'إبراهيم نبيل', title: 'mr' });
    const group = await create('group', {
      name: GROUP, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id,
      capacity: 20, startDate: cairoToday(), schedule: DAILY,
    });
    const role = (await owner.search<{ key: string }>('role', { domain: ['key', '=', 'assistant'], fields: ['key'], limit: 1 })).records[0]!;
    await owner.post('/api/users', { name: ASSISTANT.name, phone: ASSISTANT.phone, password: ASSISTANT.password, roleIds: [role.id] });
    return { group: group.id, assistantRole: role.id };
  });

  await test.step('the owner adds an exam from the exams list: «+ جديد» → the group → the create dialog → its sheet', async () => {
    await page.goto(`${center.url}/m/exam`);
    await page.getByTestId(TID.cp.new).first().click();
    await expect(page).toHaveURL(/\/m\/exam\/new$/);
    await expect(page.getByTestId(TID.exam.newNext)).toBeDisabled();
    await pickSuggestion(page, page.getByTestId(TID.exam.newGroup), GROUP);
    await page.getByTestId(TID.exam.newNext).click();
    const dialog = page.getByTestId(TID.exam.dialog);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(GROUP);
    await fillIn(dialog.getByTestId(TID.exam.title), LIST_TITLE);
    await fillIn(dialog.getByTestId(TID.exam.max), '30');
    const made = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.exams.create));
    await dialog.getByTestId(TID.exam.submit).click();
    const res = await made;
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as CreateExamsResponse;
    expect(body.exams.map((e) => e.groupId)).toEqual([setup.group]);
    await expect(page).toHaveURL(new RegExp(`/m/exam/${body.exams[0]!.id}$`));
    await expect(page.getByTestId(TID.exam.sheet)).toBeVisible();
    await expect(dialog).toHaveCount(0);
  });

  const assistantCtx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(assistantCtx, errors);
  const asst = await assistantCtx.newPage();

  await test.step('the assistant (seeded role) sees the exams tab but no «اختبار جديد»', async () => {
    await loginAs(asst, center.url, ASSISTANT.phone, ASSISTANT.password);
    await asst.goto(`${center.url}/m/group/${setup.group}`);
    await asst.getByTestId(TID.form.tab('exams')).click();
    await expect(asst.getByTestId(TID.exam.groupTab)).toBeVisible();
    await expect(asst.getByTestId(TID.exam.create)).toHaveCount(0);
  });

  await test.step('the owner ticks «إضافة» on «الاختبارات» for «المساعد» and saves', async () => {
    await page.goto(`${center.url}/settings/center/roles`);
    await page.getByTestId(ROLES.tab('assistant')).click();
    await expect(page.getByTestId(ROLES.tab('assistant'))).toHaveAttribute('aria-selected', 'true');
    const cell = page.getByTestId(ROLES.perm('exam', 'create'));
    await expect(cell).toBeEnabled();
    await expect(cell).not.toBeChecked();
    await cell.check();
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && pathIs(r.url(), API.record('role', setup.assistantRole)));
    await page.getByTestId(TID.settings.save).click();
    expect((await saved).status()).toBe(200);
    const role = (await owner.search<{ permissions: string[] }>('role', { domain: ['key', '=', 'assistant'], fields: ['permissions'], limit: 1 })).records[0]!;
    expect(role.permissions).toContain('exam:create');
  });

  await test.step('after a reload the assistant adds an exam from the group page; no «نشر النتائج» (not granted)', async () => {
    await asst.goto(`${center.url}/m/group/${setup.group}`);
    await asst.getByTestId(TID.form.tab('exams')).click();
    await asst.getByTestId(TID.exam.create).click();
    const dialog = asst.getByTestId(TID.exam.dialog);
    await expect(dialog).toBeVisible();
    await fillIn(dialog.getByTestId(TID.exam.title), TITLE);
    await fillIn(dialog.getByTestId(TID.exam.max), '10');
    const made = asst.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.exams.create));
    await dialog.getByTestId(TID.exam.submit).click();
    const res = await made;
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as CreateExamsResponse;
    expect(body.exams.map((e) => e.groupId)).toEqual([setup.group]);
    await expect(asst).toHaveURL(new RegExp(`/m/exam/${body.exams[0]!.id}$`));
    await expect(asst.getByTestId(TID.exam.sheet)).toBeVisible();
    await expect(asst.getByTestId(TID.exam.publish)).toHaveCount(0);
  });

  await assistantCtx.close();
  expect(errors, errors.join('\n')).toEqual([]);
});
