/**
 * LMS integration (docs/LMS.md, design §9): a paid month subscribes the student to the course mapped to (grade, month)
 * on the LMS — here a local stub of the LMS developer API (apps/api/test/lms/fake-lms-server.ts). A fresh center:
 *   1. «المنصة التعليمية» settings: keys, test environment, «اختبار الاتصال», pick the instance, enable;
 *   2. «ربط الدورات بالصفوف»: map the group's grade × this month to course 9001 / group 9501;
 *   3. a student whose mobile matches a stub account pays the month → the «المنصة» tab shows «مشترك», and the stub saw
 *      exactly one create_subscription for that account;
 *   4. the payment is voided while the LMS fails the first remove (500): the row stays «جارٍ الإلغاء» with «الشهر لم يعد
 *      مسددًا…» and «إعادة المحاولة» (lmsCanRetry), which runs it again → «أُلغي الاشتراك» (removed on the LMS);
 *   5. a student with no account → «لا يوجد حساب على المنصة»; «رقم حساب المنصة» entered → «مشترك»; another student's
 *      number on a fourth student → «رقم الحساب مستخدم لطالب آخر» naming them → «استخدامه رغم ذلك» saves it (`force`);
 *   6. «اشتراكات المنصة»: the «تحتاج متابعة» chip lists a waiting student; after the account appears on the LMS,
 *      «إعادة المحاولة للمتعثرة» subscribes them (the row form shows «مشترك»);
 *   7. no console errors.
 * Skipped unless E2E_LMS_STUB is the stub's base URL. Servers:
 *   node apps/api/test/lms/fake-lms-server.ts --port 3398
 *   API with LMS_API_URL=http://127.0.0.1:3398/lms/api/developer ECMS_SECRET_KEY=<dev key> LMS_OFF_GRACE_SEC=0 LMS_SWEEP_MS=2000
 *   E2E_LMS_STUB=http://127.0.0.1:3398 E2E_PLATFORM_URL=http://ecms.localhost:4304 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… \
 *     npx playwright test e2e/lms.spec.ts
 * Or on the e2e stack: E2E_LMS_API_URL=http://127.0.0.1:3398/lms/api/developer e2e/helpers/stack.sh up && e2e/helpers/stack.sh dev
 * (the API then talks to the stub with the timings above), then the same playwright line with E2E_PLATFORM_URL=http://ecms.localhost:4300.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  API, LMS_SYNC_STATUSES, TID, cairoToday, firstOfMonth, type LmsSettingsDto, type LmsSyncStatus, type RecordData, type ScheduleSlot,
  type StudentAccount,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { collectPayment } from './helpers/payments.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { chooseOption, pathIs, watchNetwork } from './helpers/ui.js';

const STUB = process.env['E2E_LMS_STUB']?.trim().replace(/\/+$/, '');
const KEYS = { publicKey: 'pk_lmsdev_e2e0000a1b2', secret: 'e2e-secret-2026' };
const COURSE = { id: 9001, group: 9501, instance: 1001 };
const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
/** students: A matches a stub account by mobile; B has none (manual number); C waits until its account appears */
const STUDENTS = {
  a: { nameAr: 'يوسف أحمد كامل', phone: '01011110001', account: '20000000001' },
  b: { nameAr: 'مريم سامي فؤاد', phone: '01011110002', account: '20000000002' },
  c: { nameAr: 'عمر خالد يسري', phone: '01011110003', account: '20000000003' },
  d: { nameAr: 'هالة محمود سعيد', phone: '01011110004' },
};
const label = (s: LmsSyncStatus) => LMS_SYNC_STATUSES[s].label.ar;

/** The stub's control API (seeding, recorded calls). */
async function stub<T>(page: Page, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await page.request.fetch(`${STUB}${path}`, { method, data: body });
  expect(res.ok(), `stub ${method} ${path} → ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

interface StubCall { callname: string; data: Record<string, unknown>; code: number }

/** The «المنصة» tab of a student, refreshed until its row of `month` shows `status` (the worker runs every few seconds). */
async function expectStudentRow(page: Page, month: string, status: LmsSyncStatus, timeout = 60_000): Promise<Locator> {
  const tab = page.getByTestId(TID.lms.student.tab);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  const row = page.locator(`[data-testid^="lms-row-"]:not([data-testid^="lms-row-retry-"])`).filter({ hasText: monthText(month) });
  const refresh = page.getByRole('button', { name: 'تحديث' });
  await expect.poll(async () => {
    if ((await row.count()) && (await row.first().getAttribute('data-status')) === status) return status;
    await refresh.click();
    await page.waitForTimeout(1000);
    return (await row.count()) ? await row.first().getAttribute('data-status') : 'none';
  }, { timeout, intervals: [500, 1000, 2000] }).toBe(status);
  await expect(row.first().getByTestId(TID.lms.status(status))).toContainText(label(status));
  return row.first();
}

/** «أكتوبر 2026» as the Arabic UI writes a month (appDate 'month'). */
function monthText(month: string): string {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}T12:00:00Z`));
}

test('LMS: settings → courses by grade → paid month subscribes, void removes, manual account, follow-up list', async ({ page }) => {
  test.skip(!STUB, 'set E2E_LMS_STUB to the LMS stub server (fake-lms-server.ts) to run the LMS flow');
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to run this flow');
  test.setTimeout(11 * 60_000);
  const consoleErrors: string[] = [];
  /**
   * The browser itself logs every 4xx answer as «Failed to load resource». The one designed 409 of this flow (the
   * account number another student holds, step 5b: the app asks, then sends `force`) is expected while `expect409` is
   * set; any other error, and any second 409, still fails the test.
   */
  let expect409 = 0;
  page.context().on('console', (m) => {
    if (m.type() !== 'error') return;
    if (expect409 > 0 && /status of 409 \(Conflict\)/.test(m.text())) {
      expect409--;
      return;
    }
    consoleErrors.push(`${m.page()?.url()}: ${m.text()}`);
  });
  page.context().on('weberror', (e) => consoleErrors.push(`${e.page()?.url()}: ${e.error().message}`));
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const month = firstOfMonth(cairoToday())!;

  await test.step('the LMS stub starts clean, with student A\'s account on their mobile', async () => {
    await stub(page, 'POST', '/__reset');
    await stub(page, 'POST', '/__accounts', [
      { phone: STUDENTS.a.phone, accountNumber: STUDENTS.a.account, displayName: 'Youssef Ahmed' },
      { accountNumber: STUDENTS.b.account, displayName: 'Mariam Samy' },
    ]);
  });

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const api = await test.step('owner logs in on the center domain', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a monthly group in the first grade and three students in it (API setup)', async () => {
    const create = (model: string, values: Record<string, unknown>) => api.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await api.search('grade', { order: 'sequence asc', limit: 1, fields: ['id', 'nameAr'] })).records[0]!;
    const plan = (await api.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الفيزياء' });
    const teacher = await create('teacher', { nameAr: 'منى عادل', title: 'ms' });
    const group = await create('group', {
      name: 'فيزياء المنصة', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: cairoToday(), schedule: DAILY,
    });
    const student = async (s: { nameAr: string; phone: string }) => {
      const rec = await create('student', { nameAr: s.nameAr, phone: s.phone, gradeId: grade.id });
      await api.post(API.groups.enroll(group.id), { studentIds: [rec.id] });
      return rec.id;
    };
    return {
      gradeId: grade.id, gradeName: String(grade['nameAr']),
      a: await student(STUDENTS.a), b: await student(STUDENTS.b), c: await student(STUDENTS.c), d: await student(STUDENTS.d),
    };
  });

  await test.step('1. «المنصة التعليمية»: keys, test environment, «اختبار الاتصال», instance, enable', async () => {
    await page.goto(`${center.url}/settings/center/lms`);
    const section = page.getByTestId(TID.lms.settings.section);
    await expect(section).toBeVisible();
    await page.getByTestId(TID.lms.settings.publicKey).fill(KEYS.publicKey);
    await page.getByTestId(TID.lms.settings.secret).fill(KEYS.secret);
    await expect(page.getByTestId(TID.lms.settings.environment('test'))).toBeChecked();
    // the enable switch stays off until an instance is chosen
    await expect(page.getByTestId(TID.lms.settings.enabled)).toBeDisabled();

    const tested = page.waitForResponse((r) => pathIs(r.url(), API.lms.settingsTest));
    await page.getByTestId(TID.lms.settings.test).click();
    expect((await tested).ok()).toBe(true);
    await expect(page.getByTestId(TID.lms.settings.testResult)).toContainText('تم الاتصال بنجاح');

    await page.getByTestId(TID.lms.settings.instance).click();
    await chooseOption(page, /Demo Academy/);
    await page.getByTestId(TID.lms.settings.enabled).check();

    const saved = page.waitForResponse((r) => pathIs(r.url(), API.lms.settings) && r.request().method() === 'PUT');
    await page.getByTestId(TID.lms.settings.save).click();
    const res = await saved;
    const body = await res.text();
    expect(res.ok(), `PUT settings → ${res.status()} ${body}`).toBe(true);
    expect(body, 'the secret is never echoed').not.toContain(KEYS.secret);
    const dto = JSON.parse(body) as LmsSettingsDto;
    expect(dto).toMatchObject({ enabled: true, environment: 'test', instanceId: COURSE.instance, hasSecret: true });
    expect(dto.publicKeyHint).toBe('pk_lmsdev_…a1b2');
    await expect(section).toContainText('مفعّل');
    // the secret field gives way to «تغيير المفتاح السري»
    await expect(page.getByTestId(TID.lms.settings.changeSecret)).toBeVisible();
    await expect(page.getByTestId(TID.lms.settings.secret)).toHaveCount(0);
  });

  await test.step(`2. «ربط الدورات بالصفوف»: ${setup.gradeName} × this month → course ${COURSE.id} / group ${COURSE.group}`, async () => {
    const net = watchNetwork(page);
    await page.getByTestId(TID.lms.settings.mappingLink).click();
    await expect(page).toHaveURL(/\/lms\/courses$/);
    await net.quiet();
    const cell = page.getByTestId(TID.lms.mapping.cell(setup.gradeId, month));
    await expect(cell).toContainText('اختيار دورة');
    await cell.click();

    const picker = page.getByTestId(TID.lms.picker.dialog);
    await expect(picker).toBeVisible();
    await page.getByTestId(TID.lms.picker.search).fill('Physics');
    await page.getByTestId(TID.lms.picker.course(COURSE.id)).click();
    // a course with groups needs one before it can be saved
    await expect(page.getByTestId(TID.lms.picker.confirm)).toBeDisabled();
    await page.getByTestId(TID.lms.picker.group(COURSE.group)).click();
    await expect(page.getByTestId(TID.lms.picker.scope('month'))).toBeChecked();

    const saved = page.waitForResponse((r) => pathIs(r.url(), API.lms.mappings) && r.request().method() === 'PUT');
    await page.getByTestId(TID.lms.picker.confirm).click();
    const res = await saved;
    expect(res.ok(), `PUT mappings → ${res.status()} ${await res.text()}`).toBe(true);
    expect(JSON.parse(res.request().postData() ?? '{}')).toEqual({
      set: [{ gradeId: setup.gradeId, subjectId: null, periodMonth: month, courseId: COURSE.id, groupId: COURSE.group }],
    });
    await expect(picker).toBeHidden();
    await expect(cell).toHaveAttribute('data-state', 'mapped');
    await expect(cell).not.toContainText('اختيار دورة');
  });

  const paymentA = await test.step('3. student A pays the month → «مشترك», exactly one create_subscription on the LMS', async () => {
    const account = await api.getJson<StudentAccount>(API.billing.account(setup.a));
    await page.goto(`${center.url}/m/student/${setup.a}`);
    const { payment, receipt } = await collectPayment(page, account.balance.totalOpen);
    if (receipt !== page) await receipt.close();
    await page.goto(`${center.url}/m/student/${setup.a}?tab=lms`);
    const row = await expectStudentRow(page, month, 'active');
    await expect(row).toContainText('Physics');
    await expect(page.getByTestId(TID.lms.student.autoMatch)).toContainText(STUDENTS.a.account);
    const creates = await stub<StubCall[]>(page, 'GET', '/__calls?callname=create_subscription');
    expect(creates.filter((c) => c.data['account_number'] === STUDENTS.a.account)).toHaveLength(1);
    return payment;
  });

  await test.step('4. void while the LMS fails the remove (500): «جارٍ الإلغاء» + «إعادة المحاولة» → «أُلغي الاشتراك»', async () => {
    // the first remove is answered 500 (recorded, nothing removed): the worker backs off 30 s, staff need not wait
    await stub(page, 'POST', '/__fail', { callname: 'remove_subscription', mode: 'answer', code: 500, message: 'Internal Server Error' });
    await api.post(API.billing.void(paymentA.paymentId), { reason: 'اختبار المنصة' });
    await expect.poll(async () => (await stub<StubCall[]>(page, 'GET', '/__calls?callname=remove_subscription')).map((c) => c.code), { timeout: 30_000 })
      .toContain(500);
    const row = await expectStudentRow(page, month, 'removing');
    // the month is unpaid and the subscription still live on the LMS: lmsNeedsSync → the retry button
    await expect(row).toContainText('الشهر لم يعد مسددًا');
    const id = Number((await row.getAttribute('data-testid'))!.replace('lms-row-', ''));
    const retried = page.waitForResponse((r) => pathIs(r.url(), API.lms.subscriptionRetry(id)));
    await page.getByTestId(TID.lms.student.retry(id)).click();
    expect((await retried).ok()).toBe(true);
    await expectStudentRow(page, month, 'removed', 25_000);
    const removes = await stub<StubCall[]>(page, 'GET', '/__calls?callname=remove_subscription');
    expect(removes.map((c) => c.code)).toEqual([500, 200]);
  });

  await test.step('5. student B has no LMS account → «لا يوجد حساب على المنصة»; «رقم حساب المنصة» → «مشترك»', async () => {
    const account = await api.getJson<StudentAccount>(API.billing.account(setup.b));
    await page.goto(`${center.url}/m/student/${setup.b}`);
    const { receipt } = await collectPayment(page, account.balance.totalOpen);
    if (receipt !== page) await receipt.close();
    await page.goto(`${center.url}/m/student/${setup.b}?tab=lms`);
    await expectStudentRow(page, month, 'no_account');

    const input = page.getByTestId(TID.lms.student.account);
    await input.fill('12ab');
    await page.getByTestId(TID.lms.student.accountSave).click();
    await expect(page.getByText('رقم حساب المنصة أرقام فقط')).toBeVisible();
    await input.fill(STUDENTS.b.account);
    const saved = page.waitForResponse((r) => pathIs(r.url(), API.lms.studentAccount(setup.b)));
    await page.getByTestId(TID.lms.student.accountSave).click();
    expect((await saved).ok()).toBe(true);
    await expect(page.getByTestId(TID.lms.student.autoMatch)).toContainText(STUDENTS.b.account);
    await expect(page.getByTestId(TID.lms.student.accountClear)).toBeVisible();
    await expectStudentRow(page, month, 'active');
  });

  await test.step('5b. student A\'s account number on student D → «رقم الحساب مستخدم لطالب آخر» → «استخدامه رغم ذلك»', async () => {
    await page.goto(`${center.url}/m/student/${setup.d}?tab=lms`);
    await page.getByTestId(TID.lms.student.tab).click();
    const input = page.getByTestId(TID.lms.student.account);
    await input.fill(STUDENTS.a.account);
    const refused = page.waitForResponse((r) => pathIs(r.url(), API.lms.studentAccount(setup.d)));
    expect409 = 1;
    await page.getByTestId(TID.lms.student.accountSave).click();
    const first = await refused;
    expect(first.status()).toBe(409);
    expect(((await first.json()) as { code: string; details: { studentIds: number[] } })).toMatchObject({ code: 'lms_account_in_use', details: { studentIds: [setup.a] } });

    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('رقم الحساب مستخدم لطالب آخر');
    await expect(dialog).toContainText(STUDENTS.a.nameAr);
    const forced = page.waitForResponse((r) => pathIs(r.url(), API.lms.studentAccount(setup.d)));
    await dialog.getByTestId('confirm-ok').click();
    const res = await forced;
    expect(res.ok(), `force → ${res.status()}`).toBe(true);
    expect(JSON.parse(res.request().postData() ?? '{}')).toEqual({ accountNumber: STUDENTS.a.account, force: true });
    await expect(page.getByTestId(TID.lms.student.autoMatch)).toContainText(STUDENTS.a.account);
    await expect(page.getByTestId(TID.lms.student.accountClear)).toBeVisible();
    await expect.poll(() => expect409, { message: 'the 409 was logged once' }).toBe(0);
  });

  await test.step('6. «اشتراكات المنصة»: «تحتاج متابعة» lists student C; «إعادة المحاولة للمتعثرة» subscribes them', async () => {
    const account = await api.getJson<StudentAccount>(API.billing.account(setup.c));
    await page.goto(`${center.url}/m/student/${setup.c}`);
    const { receipt } = await collectPayment(page, account.balance.totalOpen);
    if (receipt !== page) await receipt.close();
    await page.goto(`${center.url}/m/student/${setup.c}?tab=lms`);
    await expectStudentRow(page, month, 'no_account');

    await page.goto(`${center.url}/lms/subscriptions`);
    await expect(page.getByTestId(TID.lms.subscriptions.page)).toBeVisible();
    const attention = page.getByTestId(TID.lms.subscriptions.summary('attention'));
    await attention.click();
    await expect(attention).toHaveAttribute('aria-checked', 'true');
    await expect(page).toHaveURL(/status=attention/);
    await expect(page.getByTestId(TID.list.row(0))).toContainText(STUDENTS.c.nameAr);
    await expect(page.locator('[data-testid^="list-row-"]').filter({ hasText: STUDENTS.a.nameAr })).toHaveCount(0);
    // «مشترك» lists B (and not C)
    await page.getByTestId(TID.lms.subscriptions.summary('live')).click();
    await expect(page.locator('[data-testid^="list-row-"]').filter({ hasText: STUDENTS.b.nameAr })).toHaveCount(1);
    await expect(page.locator('[data-testid^="list-row-"]').filter({ hasText: STUDENTS.c.nameAr })).toHaveCount(0);

    // C's account appears on the LMS: the bulk retry looks again now (instead of the next recheck)
    await stub(page, 'POST', '/__accounts', { phone: STUDENTS.c.phone, accountNumber: STUDENTS.c.account, displayName: 'Omar Khaled' });
    await page.getByTestId(TID.lms.subscriptions.summary('attention')).click();
    const retried = page.waitForResponse((r) => pathIs(r.url(), API.lms.subscriptionsRetry));
    await page.getByTestId(TID.lms.subscriptions.retryFailed).click();
    await page.getByTestId('confirm-ok').click();
    expect((await retried).ok()).toBe(true);

    // the row form of C's month: «مشترك» once the worker has run
    await page.getByTestId(TID.lms.subscriptions.summary('all')).click();
    await page.locator('[data-testid^="list-row-"]').filter({ hasText: STUDENTS.c.nameAr }).first().click();
    await expect(page).toHaveURL(/\/m\/lms-subscription\/\d+/);
    await expect.poll(async () => {
      if (await page.getByTestId(TID.lms.status('active')).isVisible()) return 'active';
      await page.reload();
      await page.waitForTimeout(1500);
      return 'waiting';
    }, { timeout: 60_000, intervals: [1000, 2000] }).toBe('active');
    await expect(page.getByTestId(TID.lms.subscriptions.openStudent)).toBeVisible();
  });

  await test.step('6b. «إيقاف مؤقت» on B\'s month: «موقوف مؤقتًا», suspended on the LMS; «استئناف» → «مشترك» (unsuspended)', async () => {
    await page.goto(`${center.url}/m/student/${setup.b}?tab=lms`);
    const row = await expectStudentRow(page, month, 'active');
    const id = Number((await row.getAttribute('data-testid'))!.replace('lms-row-', ''));
    await page.getByTestId(TID.lms.student.hold(id)).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('يبقى الاشتراك محسوبًا');
    await dialog.getByTestId(TID.lms.student.holdReason).fill('مخالفة تعليمات الحضور');
    const held = page.waitForResponse((r) => pathIs(r.url(), API.lms.subscriptionHold(id)));
    await dialog.getByTestId('confirm-ok').click();
    expect((await held).ok()).toBe(true);
    await expect(page.getByTestId(TID.lms.student.held(id))).toContainText('موقوف مؤقتًا');
    await expect(row).toContainText('مخالفة تعليمات الحضور');
    await expectStudentRow(page, month, 'suspended');
    const suspends = await stub<StubCall[]>(page, 'GET', '/__calls?callname=suspend_subscription');
    expect(suspends.filter((c) => c.code === 200)).toHaveLength(1);
    // held: no «إعادة المحاولة» although the month is paid and suspended
    await expect(page.getByTestId(TID.lms.student.retry(id))).toHaveCount(0);

    await page.getByTestId(TID.lms.student.release(id)).click();
    const released = page.waitForResponse((r) => pathIs(r.url(), API.lms.subscriptionRelease(id)));
    await page.getByTestId('confirm-ok').click();
    expect((await released).ok()).toBe(true);
    await expect(page.getByTestId(TID.lms.student.held(id))).toHaveCount(0);
    // lifecycle calls on one subscription are spaced 130 s apart
    await expectStudentRow(page, month, 'active', 200_000);
    const unsuspends = await stub<StubCall[]>(page, 'GET', '/__calls?callname=unsuspend_subscription');
    expect(unsuspends.filter((c) => c.code === 200)).toHaveLength(1);
  });

  await test.step('7. no console errors', async () => {
    expect(consoleErrors).toEqual([]);
  });
});
