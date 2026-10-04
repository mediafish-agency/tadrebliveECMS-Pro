/**
 * Round 4: a student from another group on the attendance sheet (a free make-up visit), with warnings.
 * A fresh center gets two teachers and three groups meeting daily at 4 pm (set up through the API — the flow under test
 * is the sheet): «فيزيا منى» (the sheet), «فيزيا سامح» (the guest's own group: time_conflict) and «فيزيا منى التانية»
 * (same teacher, same time: the parallel-sessions notice). On the sheet: a scanned code from another group opens the
 * warning dialog and «إلغاء» adds nobody; «طالب من مجموعة تانية» picks a student, the dialog shows not_enrolled and
 * time_conflict (12-hour time), «سجّله ضيف» adds the row, the autosave confirms the guest, and it is still there after
 * a reload. Fails on any console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/attendance-guest.spec.ts
 */
import { expect, test, type Response } from '@playwright/test';
import { API, TID, and, cairoToday, type RecordData, type SaveAttendanceRequest, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { openAttendanceSheet } from './helpers/attendance.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { pathIs, pickSuggestion } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const GROUPS = { sheet: 'فيزيا منى', own: 'فيزيا سامح', parallel: 'فيزيا منى التانية' };
const STUDENTS = { member: 'يوسف أحمد كامل', guest: 'مريم سامي فؤاد', scanned: 'عمر خالد يسري' };

test('attendance: a student from another group joins the sheet as a guest after the warnings', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to run this flow');
  test.setTimeout(5 * 60_000);
  const consoleErrors: string[] = [];
  page.context().on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`${m.page()?.url()}: ${m.text()}`);
  });
  page.context().on('weberror', (e) => consoleErrors.push(`${e.page()?.url()}: ${e.error().message}`));
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const api = await test.step('owner logs in on the center domain', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('two teachers, three groups daily at 4 pm, one student in each', async () => {
    const create = (model: string, values: Record<string, unknown>) => api.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await api.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await api.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الفيزياء' });
    const mona = await create('teacher', { nameAr: 'منى عادل', title: 'ms' });
    const sameh = await create('teacher', { nameAr: 'سامح فوزي', title: 'mr' });
    const group = (name: string, teacherId: number) => create('group', {
      name, subjectId: subject.id, teacherId, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: DAILY,
    });
    const groups = { sheet: await group(GROUPS.sheet, mona.id), own: await group(GROUPS.own, sameh.id), parallel: await group(GROUPS.parallel, mona.id) };
    const student = async (nameAr: string, groupId: number) => {
      const s = await create('student', { nameAr, gradeId: grade.id });
      await api.post(API.groups.enroll(groupId), { studentIds: [s.id] });
      return { id: s.id, code: String((await api.get('student', s.id))['code']) };
    };
    const students = {
      member: await student(STUDENTS.member, groups.sheet.id),
      guest: await student(STUDENTS.guest, groups.own.id),
      scanned: await student(STUDENTS.scanned, groups.parallel.id),
    };
    const session = await api.one('session', and(['groupId', '=', groups.sheet.id], ['date', '=', today]), ['id']);
    return { students, sessionId: session.id };
  });
  const { students, sessionId } = setup;

  await test.step('the sheet says it runs together with the same teacher\'s other group', async () => {
    await openAttendanceSheet(page, center.url, sessionId);
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toBeVisible();
    const notice = page.getByTestId(TID.attendance.parallelNotice);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(GROUPS.parallel);
    await expect(notice).toContainText('4:00 م');
  });

  await test.step('a scanned code from another group opens the warning dialog; «إلغاء» adds nobody', async () => {
    const scan = page.getByTestId(TID.attendance.scan);
    await scan.fill(students.scanned.code);
    await scan.press('Enter');
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(STUDENTS.scanned);
    await expect(dialog.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
    // the student's own group is the same teacher's parallel group at the same time
    await expect(dialog.getByTestId(TID.attendance.guestWarning('time_conflict'))).toBeVisible();
    await expect(dialog.getByTestId(TID.attendance.guestWarning('parallel_session'))).toContainText(GROUPS.parallel);
    await page.getByTestId(TID.attendance.guestCancel).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId(TID.attendance.row(students.scanned.id))).toHaveCount(0);
  });

  await test.step('«طالب من مجموعة تانية»: pick, see not_enrolled + time_conflict, «سجّله ضيف», autosave confirms the guest', async () => {
    await page.getByTestId(TID.attendance.addGuest).click();
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('إضافة طالب من مجموعة تانية');
    await pickSuggestion(page, page.getByTestId(TID.attendance.guestPicker), STUDENTS.guest);

    await expect(dialog.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
    const conflict = dialog.getByTestId(TID.attendance.guestWarning('time_conflict'));
    await expect(conflict).toContainText(GROUPS.own);
    await expect(conflict).toContainText('4:00 م');
    await expect(dialog.getByTestId(TID.attendance.guestWarning('other_subject'))).toHaveCount(0);

    const saved = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(sessionId)));
    await page.getByTestId(TID.attendance.guestConfirm).click();
    await expect(dialog).toBeHidden();
    const row = page.getByTestId(TID.attendance.row(students.guest.id));
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-status', /^(present|late)$/);
    await expect(page.getByTestId(TID.attendance.guestTag(students.guest.id))).toBeVisible();

    const res = await saved;
    expect(res.ok(), `save attendance: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    const body = res.request().postDataJSON() as SaveAttendanceRequest;
    expect(body.guestsConfirmed).toEqual([students.guest.id]);
    expect(body.marks).toEqual([expect.objectContaining({ studentId: students.guest.id })]);
    await expect(page.getByTestId(TID.attendance.saved)).toBeVisible();
  });

  await test.step('after a reload the guest is still on the sheet (and recorded on the session)', async () => {
    await page.reload();
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toBeVisible();
    const row = page.getByTestId(TID.attendance.row(students.guest.id));
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-status', /^(present|late)$/);
    await expect(page.getByTestId(TID.attendance.guestTag(students.guest.id))).toBeVisible();
    expect(await api.count('attendance', and(['sessionId', '=', sessionId], ['studentId', '=', students.guest.id]))).toBe(1);
    expect(await api.count('attendance', ['sessionId', '=', sessionId])).toBe(1);
  });

  expect(consoleErrors).toEqual([]);
});
