/**
 * «تعديل الخطة» and the group-move fix (2026-11-12, ibrahiemel-tatawy ST01117), on a fresh center through the real API
 * and the student's «خطة الدفع والمدفوعات» tab:
 *   1. a student enrolled from the 1st is moved to another group (the enrollment's group edited): this month's charge
 *      follows; «تعيين خطة» with the same plan from mid-month bills the month once (it was billed twice);
 *   2. «تعديل الخطة» on the active plan: a fixed discount, «معاينة» lists the month (discount 0 → 150), «تأكيد التعديل»;
 *      the account then shows ONE charge for the month with the discount and its remaining amount; no console errors.
 * Both projects (BOTH in playwright.config.ts); at the door: e2e/helpers/stack.sh up, then
 *   E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=front-door e2e/plan-edit.spec.ts
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import { API, TID, cairoToday, type RecordData, type StudentAccount } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { target } from './helpers/door.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { selectOption } from './helpers/ui.js';

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

test('a moved student is billed once; «تعديل الخطة» re-prices this month in place', async ({ page }, testInfo) => {
  const t = target(testInfo);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();
  const month0 = `${today.slice(0, 7)}-01`;

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
    return createCenter(page, t.consoleUrl, uniqueCenter(), t.platformUrl);
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const world = await test.step('two groups of one grade, a student enrolled in the first from the 1st (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id', 'amount'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الكيمياء' });
    const teacher = await create('teacher', { nameAr: 'هشام سعيد', title: 'mr' });
    const group = (name: string, start: string) => create('group', {
      name, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: month0,
      schedule: [{ day: 0, start, end: '14:00' }, { day: 3, start, end: '14:00' }],
    });
    const a = await group('الأحد - الأربعاء - 12:30 ظهرًا', '12:30');
    const b = await group('الأحد - الأربعاء - 10:00 صباحًا', '10:00');
    const s = await create('student', { nameAr: 'سلمى حسن سعد الدين', gradeId: grade.id });
    await owner.post(API.groups.enroll(a.id), { studentIds: [s.id], startDate: month0 });
    const enr = (await owner.search('enrollment', { domain: ['studentId', '=', s.id], limit: 1, fields: ['id'] })).records[0]!;
    return { studentId: s.id, planId: Number(plan.id), price: Number(plan['amount']), groupA: a.id, groupB: b.id, enrollmentId: Number(enr.id) };
  });
  const account = () => owner.getJson<StudentAccount>(API.billing.account(world.studentId));
  const thisMonth = async () => (await account()).installments.filter((i) => i.kind === 'monthly' && i.periodMonth === month0 && i.state !== 'cancelled');

  await test.step('1. the move takes this month along; «تعيين خطة» from mid-month bills it once', async () => {
    await owner.patch(API.record('enrollment', world.enrollmentId), { groupId: world.groupB });
    expect((await thisMonth()).map((i) => i.groupId)).toEqual([world.groupB]);
    const mid = today > month0 ? today : month0;
    await owner.post(API.billing.assignPlan(world.studentId), {
      enrollmentId: world.enrollmentId, planId: world.planId, startDate: mid, discountType: 'fixed', discountValue: 150, discountReason: 'siblings',
    });
    expect(await thisMonth()).toHaveLength(1);
  });

  await test.step('2. «تعديل الخطة»: a fixed discount, «معاينة», «تأكيد التعديل» — one charge for the month, with the discount', async () => {
    const acc = await account();
    const active = acc.plans.find((p) => p['state'] === 'active')!;
    const charge = (await thisMonth())[0]!;
    await page.goto(`${center.url}/m/student/${world.studentId}`);
    await page.getByTestId(TID.form.tab('billing')).click();
    await page.getByTestId(TID.planEdit.open(active.id)).click();
    const dialog = page.getByTestId(TID.planEdit.dialog);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId(TID.planEdit.amount)).toHaveValue(new RegExp(String(world.price)));
    await selectOption(page, dialog.locator('tui-textfield').filter({ has: page.locator('input[formcontrolname="discountType"]') }), 'مبلغ ثابت');
    const value = dialog.getByTestId(TID.planEdit.discountValue);
    await value.fill('');
    await value.pressSequentially('100');
    const previewed = page.waitForResponse((r) => r.url().endsWith(API.billing.editPlanPreview(active.id)) && r.request().method() === 'POST');
    await dialog.getByTestId(TID.planEdit.preview).click();
    expect((await previewed).status()).toBe(200);
    await expect(dialog.getByTestId(TID.planEdit.row(charge.id))).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().endsWith(API.billing.editPlan(active.id)) && r.request().method() === 'POST');
    await dialog.getByTestId(TID.planEdit.confirm).click();
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();

    const month = await thisMonth();
    expect(month.map((i) => [i.id, i.amount, i.discountAmount, i.residual])).toEqual([[charge.id, world.price, 100, world.price - 100]]);
    const plan = (await account()).plans.find((p) => p['state'] === 'active')!;
    expect(plan['discountValue']).toBe(100);
  });

  expect(errors).toEqual([]);
});
