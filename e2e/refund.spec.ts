/**
 * Refunds («استرداد»), on a fresh center:
 *   1. the owner (API setup): two monthly groups, a student in both, 900 collected (both months + 300 credit);
 *   2. «استرداد» on the student account: tick this month of the first group (the maximum grows by what it paid), turn on
 *      «سحب الطالب من جميع المجموعات» (600; 900 on the 1st, when the withdrawal also ends the other month), a deduction of
 *      50 (the amount follows the maximum less the deduction), then the maximum − 100 → 50 stays credit; the withdraw
 *      confirmation; the RF number;
 *   3. «طباعة إيصال الاسترداد»: «إيصال استرداد», «صُرف إلى», «توقيع المستلم», no QR, the lines, printed once;
 *   4. the account: the «عمليات الاسترداد» row, the credit (50), the status «منسحب», both enrollments withdrawn; the
 *      dashboard: refunded this month and the net KPI;
 *   5. «إلغاء الاسترداد»: the money is credit again (the maximum), the groups stay withdrawn;
 *   6. a secretary sees neither the «استرداد» button, nor the «عمليات الاسترداد» menu entry, nor the refunds section;
 *   7. no console errors anywhere.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4301 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/refund.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, type CollectPaymentResponse, type DashboardData, type RecordData, type RefundResponse, type RefundVoidResponse, type ScheduleSlot,
  type StudentAccount,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { navItem } from './helpers/nav.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, fillIn, pathIs, readText } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const STUDENT = 'يوسف أحمد عبد الحميد';
const SECRETARY = { name: 'نهى سامي', phone: '01123456782', password: 'Secretary#2026x' };
const REASON = 'انتقل الطالب إلى مدينة أخرى';

/** Every console error and page error of a context (the test expects none). */
function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** The first day of the current month in Cairo. */
const monthStart = (): string => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return `${d.slice(0, 7)}-01`;
};

/** A money figure as shown (Arabic-Indic digits or not, bidi marks, grouping) → its number. */
const amountOf = (text: string): number => {
  const latin = bidiFree(text).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[٬,]/g, '').replace('٫', '.');
  const m = latin.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

test('refund: tick this month, withdraw, deduction; the voucher; the account; void; a secretary cannot', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  // the voucher prints itself: count the calls instead of opening a print dialog
  await page.context().addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('two monthly groups, a student in both, 900 collected (API setup)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الرياضيات' });
    const teacher = await create('teacher', { nameAr: 'سامح فؤاد', title: 'mr' });
    const start = monthStart();
    const groupA = await create('group', {
      name: 'رياضيات الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: start, schedule: DAILY,
    });
    const groupB = await create('group', {
      name: 'رياضيات المراجعة', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: start, schedule: DAILY,
    });
    const student = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(groupA.id), { studentIds: [student.id], startDate: start });
    await owner.post(API.groups.enroll(groupB.id), { studentIds: [student.id], startDate: start });
    const paid = await owner.post<CollectPaymentResponse>(API.billing.collect, { studentId: student.id, amount: 900, method: 'cash' });
    const account = await owner.getJson<StudentAccount>(API.billing.account(student.id));
    const monthA = account.installments.find((i) => i.groupId === groupA.id && i.kind === 'monthly')!;
    expect(monthA.state).toBe('paid');
    return { studentId: student.id, groupA: groupA.id, groupB: groupB.id, monthA: monthA.id, credit: paid.balance.credit };
  });
  expect(setup.credit).toBe(300);

  const refund = await test.step('«استرداد»: tick this month, withdraw, a deduction, then the maximum − 100 → 50 stays credit', async () => {
    await page.goto(`${center.url}/m/student/${setup.studentId}`);
    await page.getByTestId(TID.form.tab('billing')).click();
    const open = page.getByTestId(TID.refund.open);
    await expect(open).toBeEnabled();
    await open.click();
    const dialog = page.getByTestId(TID.refund.dialog);
    await expect(dialog).toBeVisible();
    const max = dialog.getByTestId(TID.refund.max);
    await expect.poll(async () => amountOf(await readText(max))).toBe(300);
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.refund.amount).inputValue())).toBe(300);

    // this month of the first group: what it paid joins the maximum
    await dialog.getByTestId(TID.refund.charge(setup.monthA)).check();
    await expect.poll(async () => amountOf(await readText(max))).toBe(600);
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.refund.amount).inputValue())).toBe(600);

    // the withdrawal: 600 (900 on the 1st of a month, when it also ends the second group's month, due today)
    const previewed = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.refunds.preview));
    await dialog.getByTestId(TID.refund.deactivate).check();
    const withdrawPreview = (await (await previewed).json()) as { refundable: number };
    const top = withdrawPreview.refundable;
    expect([600, 900]).toContain(top);
    await expect(dialog).toContainText('رياضيات المراجعة');
    await expect.poll(async () => amountOf(await readText(max))).toBe(top);
    // a deduction: the amount follows what is left; then a smaller amount leaves 50 as credit
    await fillIn(dialog.getByTestId(TID.refund.deduction), '50');
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.refund.amount).inputValue())).toBe(top - 50);
    await fillIn(dialog.getByTestId(TID.refund.amount), String(top - 100));
    await expect.poll(async () => amountOf(await readText(dialog.getByTestId(TID.refund.kept)))).toBe(50);
    await fillIn(dialog.getByTestId(TID.refund.reason), REASON);

    const made = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.refunds.create));
    await dialog.getByTestId(TID.refund.submit).click();
    // «سحب الطالب من جميع المجموعات» asks first
    const confirm = page.getByRole('dialog').filter({ hasText: 'هل تريد سحب الطالب من جميع المجموعات؟' });
    await expect(confirm).toBeVisible();
    await confirm.getByTestId('confirm-ok').click();
    const res = await made;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().headers()['idempotency-key'], 'Idempotency-Key header').toBeTruthy();
    const r = (await res.json()) as RefundResponse;
    expect(r).toMatchObject({ amount: top - 100, deduction: 50, keptAsCredit: 50, deactivated: true });
    expect(r.withdrawn).toHaveLength(2);
    await expect.poll(async () => bidiFree(await readText(dialog.getByTestId(TID.refund.refundNo)))).toContain(r.refundNo);
    return { r, dialog, top };
  });

  await test.step('«طباعة إيصال الاسترداد»: the voucher', async () => {
    const popup = page.context().waitForEvent('page');
    await refund.dialog.getByTestId(TID.refund.print).click();
    const voucher = await popup;
    await voucher.waitForURL(/\/print\/refund\/\d+/);
    const doc = voucher.getByTestId(TID.refund.voucherDoc);
    await expect(doc).toBeVisible();
    await expect(voucher.getByTestId(TID.refund.voucherTitle)).toHaveText('إيصال استرداد');
    await expect.poll(async () => bidiFree(await readText(voucher.getByTestId(TID.refund.voucherNo)))).toContain(refund.r.refundNo);
    for (const text of ['صُرف إلى', 'توقيع المستلم', STUDENT, 'من رصيد الطالب', 'إلغاء: رسوم شهر', 'مبلغ مستقطع', 'يبقى رصيدًا للطالب', 'الرصيد بعد الاسترداد', REASON]) {
      await expect(doc).toContainText(text);
    }
    await expect(voucher.getByTestId(TID.payment.receiptQr)).toHaveCount(0);
    await expect(voucher.getByTestId(TID.refund.voucherVoid)).toHaveCount(0);
    await expect.poll(() => voucher.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(1);
    await voucher.close();
  });

  await test.step('the account: the refunds row, 50 credit, «منسحب», both enrollments withdrawn; the dashboard', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'إغلاق' }).first().click();
    await expect(page.getByTestId(TID.refund.dialog)).toHaveCount(0);
    const row = page.getByTestId(TID.refund.row(refund.r.refundId));
    await expect(row).toBeVisible();
    await expect.poll(async () => bidiFree(await readText(row))).toContain(refund.r.refundNo);
    await expect(row).toContainText('مسجلة');
    // the form was reloaded: the header shows the new status
    await expect(page.locator('ecms-student-header')).toContainText('منسحب');
    const account = await owner.getJson<StudentAccount>(API.billing.account(setup.studentId));
    expect(account.balance.credit).toBe(50);
    expect(account.refunds).toMatchObject([{ id: refund.r.refundId, amount: refund.top - 100, deduction: 50, state: 'posted', deactivated: true }]);
    const enrollments = await owner.search('enrollment', { domain: ['studentId', '=', setup.studentId], fields: ['state', 'withdrawReason'] });
    expect(enrollments.records.map((e) => [e['state'], e['withdrawReason']])).toEqual([['withdrawn', REASON], ['withdrawn', REASON]]);

    const board = await owner.getJson<DashboardData>(API.dashboard);
    expect(board.refundedThisMonth).toBe(refund.top - 100);
    expect(board.collectedThisMonth).toBe(900);
    await page.goto(`${center.url}/`);
    const kpi = page.getByTestId(TID.dashboard.kpi('collectedMonth'));
    await expect(kpi).toContainText('صافي المحصَّل هذا الشهر');
    await expect(kpi).toContainText('الاسترداد هذا الشهر');
    await expect.poll(async () => amountOf(await readText(kpi.locator('bdi.value')))).toBe(900 - (refund.top - 100));
    await expect.poll(async () => amountOf(await readText(kpi.locator('.hint')))).toBe(refund.top - 100);

    // «عمليات الاسترداد» in the menu → the list
    await (await navItem(page, 'refund')).click();
    await expect(page).toHaveURL(/\/m\/refund(\?|$)/);
    await expect.poll(async () => bidiFree(await readText(page.getByTestId(TID.list.table)))).toContain(refund.r.refundNo);
  });

  await test.step('«إلغاء الاسترداد»: the money is credit again; the groups stay as they are', async () => {
    await page.goto(`${center.url}/m/student/${setup.studentId}`);
    await page.getByTestId(TID.form.tab('billing')).click();
    await page.getByTestId(TID.refund.void(refund.r.refundId)).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'يعود المبلغ' });
    await expect(dialog).toContainText('لا يعيد الإلغاء الطالب إلى المجموعات');
    await fillIn(dialog.getByTestId(TID.refund.voidReason), 'تراجع ولي الأمر عن الطلب');
    const voided = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.refunds.void(refund.r.refundId)));
    await dialog.getByTestId(TID.refund.voidSubmit).click();
    const res = await voided;
    expect(res.status(), await res.text()).toBe(200);
    expect(((await res.json()) as RefundVoidResponse).balance.credit).toBe(refund.top);
    await expect(page.getByTestId(TID.refund.row(refund.r.refundId))).toContainText('ملغاة');
    await expect(page.getByTestId(TID.refund.void(refund.r.refundId))).toHaveCount(0);
    const enrollments = await owner.search('enrollment', { domain: ['studentId', '=', setup.studentId], fields: ['state'] });
    expect(enrollments.records.every((e) => e['state'] === 'withdrawn')).toBe(true);
  });

  await test.step('a secretary: no «استرداد» button and no «عمليات الاسترداد» menu entry', async () => {
    const roles = await owner.search<{ key: string }>('role', { fields: ['key'] });
    const secretaryRole = roles.records.find((r) => r.key === 'secretary')!;
    await owner.post('/api/users', { name: SECRETARY.name, phone: SECRETARY.phone, password: SECRETARY.password, roleIds: [secretaryRole.id] });
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    watchErrors(ctx, errors);
    const sec: Page = await ctx.newPage();
    await loginAs(sec, center.url, SECRETARY.phone, SECRETARY.password);
    await expect(sec.getByTestId(TID.shell.sidebar).getByTestId(TID.shell.nav('refund'))).toHaveCount(0);
    await expect(sec.getByTestId(TID.shell.sidebar).getByTestId(TID.shell.nav('payment')).first()).toBeAttached();
    await sec.goto(`${center.url}/m/student/${setup.studentId}`);
    await sec.getByTestId(TID.form.tab('billing')).click();
    await expect(sec.getByTestId(TID.payment.collect)).toBeVisible();
    await expect(sec.getByTestId(TID.refund.open)).toHaveCount(0);
    // refunds need refund:read: no «عمليات الاسترداد» section (the account API sends none), no void
    await expect(sec.getByText('عمليات الاسترداد')).toHaveCount(0);
    await expect(sec.getByTestId(TID.refund.row(refund.r.refundId))).toHaveCount(0);
    await expect(sec.getByTestId(TID.refund.void(refund.r.refundId))).toHaveCount(0);
    await ctx.close();
  });

  expect(errors, 'console errors').toEqual([]);
});
