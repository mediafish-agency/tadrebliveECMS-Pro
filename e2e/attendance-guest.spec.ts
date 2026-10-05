/**
 * Round 4: a student from another group on the attendance sheet (a free make-up visit), with warnings.
 * A fresh center gets two teachers and three groups meeting daily at 4 pm (set up through the API — the flow under test
 * is the sheet): «فيزيا منى» (the sheet), «فيزيا سامح» (the guest's own group: time_conflict) and «فيزيا منى التانية»
 * (same teacher, same time: the parallel-sessions notice). On the sheet: a scanned code from another group opens the
 * warning dialog and «إلغاء» adds nobody; «طالب من مجموعة أخرى» picks a student, the dialog shows not_enrolled and
 * time_conflict (12-hour time), «إضافة إلى الكشف» adds the row, the autosave confirms the guest; the scanned student is then
 * confirmed too, while a member scanned with the dialog open is still marked (the dialog holds the focus); the warnings
 * tooltip opens from the keyboard; a member withdrawn while the sheet is open is not saved (the row says why) until
 * «تسجيل من خارج المجموعة» confirms them; every guest is still there after a reload. «إزالة من الكشف» takes a saved guest off after a
 * confirm (DELETE; gone after a reload too, the counters follow), and a guest added by mistake goes before it is ever
 * saved without a confirm or a request. Fails on any console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/attendance-guest.spec.ts
 */
import { expect, test, type Page, type Request, type Response } from '@playwright/test';
import {
  API, TID, and, cairoToday, type RecordData, type SaveAttendanceRequest, type SaveAttendanceResponse, type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { openAttendanceSheet } from './helpers/attendance.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { expectTextContains, pathIs, pickSuggestion, readCount } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const GROUPS = { sheet: 'فيزيا منى', own: 'فيزيا سامح', parallel: 'فيزيا منى التانية' };
const STUDENTS = { member: 'يوسف أحمد كامل', guest: 'مريم سامي فؤاد', scanned: 'عمر خالد يسري', leaving: 'هالة محمود سعيد' };

/** The sheet header's counters (حاضر / متأخر / بعذر / غائب / لم يُسجَّل بعد) as numbers. */
async function sheetCounts(page: Page): Promise<Record<'present' | 'late' | 'excused' | 'absent' | 'unmarked', number>> {
  const read = (key: string) => readCount(page.locator(`.counts .count.${key} dd`));
  return { present: await read('present'), late: await read('late'), excused: await read('excused'), absent: await read('absent'), unmarked: await read('unmarked') };
}

/** Everyone on the sheet is checked in (present or late, by the clock) and nobody is left unmarked. */
async function expectCheckedIn(page: Page, n: number): Promise<void> {
  await expect.poll(async () => {
    const c = await sheetCounts(page);
    return { checkedIn: c.present + c.late, excused: c.excused, absent: c.absent, unmarked: c.unmarked };
  }).toEqual({ checkedIn: n, excused: 0, absent: 0, unmarked: 0 });
}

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
      leaving: await student(STUDENTS.leaving, groups.sheet.id),
    };
    const session = await api.one('session', and(['groupId', '=', groups.sheet.id], ['date', '=', today]), ['id']);
    return { students, sessionId: session.id, sheetGroupId: groups.sheet.id };
  });
  const { students, sessionId, sheetGroupId } = setup;

  await test.step('the sheet says it runs together with the same teacher\'s other group', async () => {
    await openAttendanceSheet(page, center.url, sessionId);
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toBeVisible();
    const notice = page.getByTestId(TID.attendance.parallelNotice);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(GROUPS.parallel);
    await expectTextContains(notice, '4:00 م');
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

  await test.step('«طالب من مجموعة أخرى»: pick, see not_enrolled + time_conflict, «إضافة إلى الكشف», autosave confirms the guest', async () => {
    await page.getByTestId(TID.attendance.addGuest).click();
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('إضافة طالب من مجموعة أخرى');
    await pickSuggestion(page, page.getByTestId(TID.attendance.guestPicker), STUDENTS.guest);

    await expect(dialog.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
    const conflict = dialog.getByTestId(TID.attendance.guestWarning('time_conflict'));
    await expect(conflict).toContainText(GROUPS.own);
    await expectTextContains(conflict, '4:00 م');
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

  await test.step('scan path: confirm the scanned student; a member scanned while the dialog is open is still marked', async () => {
    const scan = page.getByTestId(TID.attendance.scan);
    await scan.fill(students.scanned.code);
    await scan.press('Enter');
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
    // the dialog holds the focus: the scanner's keystrokes are collected by the sheet, its Enter presses no button
    await expect(scan).not.toBeFocused();
    await page.keyboard.type(`${students.member.code}\n`);
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toHaveAttribute('data-status', /^(present|late)$/);
    await expect(dialog).toBeVisible();

    const saved = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(sessionId))
      && (r.request().postDataJSON() as SaveAttendanceRequest).marks.some((m) => m.studentId === students.scanned.id));
    await page.getByTestId(TID.attendance.guestConfirm).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId(TID.attendance.row(students.scanned.id))).toHaveAttribute('data-status', /^(present|late)$/);
    const res = await saved;
    expect(res.ok(), `save attendance: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    expect((res.request().postDataJSON() as SaveAttendanceRequest).guestsConfirmed).toEqual(expect.arrayContaining([students.scanned.id]));
    expect((await res.json() as SaveAttendanceResponse).rejected).toEqual([]);

    // the warnings are reachable from the keyboard: Tab from the row onto the icon opens the tooltip. Keyboard only:
    // park the mouse, still where the dialog's confirm button was — a hint opening under it takes the hover, and an
    // anchor behind the save bar (obscured) then closes its hint
    await page.mouse.move(5, 5);
    await page.getByTestId(TID.attendance.row(students.scanned.id)).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId(TID.attendance.guestWarnings(students.scanned.id))).toBeFocused();
    await expect(page.locator('tui-hint')).toContainText('غير مشترك في هذه المجموعة');
    await expect(page.getByTestId(TID.attendance.saved)).toBeVisible();
  });

  await test.step('a member withdrawn while the sheet is open: the mark is not saved, the row says why, «تسجيل من خارج المجموعة» fixes it', async () => {
    const enrollment = await api.one('enrollment', and(['studentId', '=', students.leaving.id], ['groupId', '=', sheetGroupId]), ['id']);
    await api.patch(API.record('enrollment', enrollment.id), { state: 'withdrawn' });
    const refused = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(sessionId)));
    await page.getByTestId(TID.attendance.mark(students.leaving.id, 'present')).click();
    const res = await refused;
    expect(res.ok()).toBe(true);
    expect((await res.json() as SaveAttendanceResponse).rejected).toEqual([{ studentId: students.leaving.id, code: 'guest_unconfirmed' }]);
    const row = page.getByTestId(TID.attendance.row(students.leaving.id));
    await expect(page.getByTestId(TID.attendance.rejected(students.leaving.id))).toBeVisible();
    await expect(row).not.toHaveAttribute('data-status');
    await expect(page.getByRole('alert').filter({ hasText: STUDENTS.leaving })).toBeVisible();

    const confirmed = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(sessionId))
      && (r.request().postDataJSON() as SaveAttendanceRequest).marks.some((m) => m.studentId === students.leaving.id));
    await page.getByTestId(TID.attendance.rejectedFix(students.leaving.id)).click();
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog.getByTestId(TID.attendance.guestWarning('inactive_member'))).toContainText('منسحب من هذه المجموعة');
    await page.getByTestId(TID.attendance.guestConfirm).click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveAttribute('data-status', /^(present|late)$/);
    await expect(page.getByTestId(TID.attendance.rejected(students.leaving.id))).toHaveCount(0);
    const ok = await confirmed;
    expect((await ok.json() as SaveAttendanceResponse).rejected).toEqual([]);
    expect((ok.request().postDataJSON() as SaveAttendanceRequest).guestsConfirmed).toEqual(expect.arrayContaining([students.leaving.id]));
  });

  await test.step('after a reload the guests are still on the sheet (and recorded on the session)', async () => {
    await page.reload();
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toBeVisible();
    const row = page.getByTestId(TID.attendance.row(students.guest.id));
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-status', /^(present|late)$/);
    await expect(page.getByTestId(TID.attendance.guestTag(students.guest.id))).toBeVisible();
    await expect(page.getByTestId(TID.attendance.guestTag(students.scanned.id))).toBeVisible();
    expect(await api.count('attendance', and(['sessionId', '=', sessionId], ['studentId', '=', students.guest.id]))).toBe(1);
    expect(await api.count('attendance', and(['sessionId', '=', sessionId], ['studentId', '=', students.scanned.id]))).toBe(1);
    await expect(page.getByTestId(TID.attendance.guestTag(students.leaving.id))).toBeVisible();
    expect(await api.count('attendance', ['sessionId', '=', sessionId])).toBe(4);
    await expectCheckedIn(page, 4);
  });

  await test.step('«إزالة من الكشف» on a saved guest: confirm, DELETE, the row and its count go (also after a reload)', async () => {
    await expect(page.getByTestId(TID.attendance.guestRemove(students.member.id))).toHaveCount(0); // members: mark them absent
    const deleted = page.waitForResponse((r: Response) => r.request().method() === 'DELETE'
      && pathIs(r.url(), API.attendance.removeGuest(sessionId, students.guest.id)));
    await page.getByTestId(TID.attendance.guestRemove(students.guest.id)).click();
    await expect(page.getByRole('dialog')).toContainText(STUDENTS.guest);
    await page.getByTestId('confirm-ok').click();
    expect((await deleted).status()).toBe(204);
    await expect(page.getByTestId(TID.attendance.row(students.guest.id))).toHaveCount(0);
    await expectCheckedIn(page, 3);

    await page.reload();
    await expect(page.getByTestId(TID.attendance.row(students.member.id))).toBeVisible();
    await expect(page.getByTestId(TID.attendance.row(students.guest.id))).toHaveCount(0);
    await expectCheckedIn(page, 3);
    expect(await api.count('attendance', and(['sessionId', '=', sessionId], ['studentId', '=', students.guest.id]))).toBe(0);
    expect(await api.count('attendance', ['sessionId', '=', sessionId])).toBe(3);
  });

  await test.step('a guest added by mistake goes before it is ever saved: no confirm, no request', async () => {
    const sent: string[] = [];
    const watch = (r: Request): void => {
      const url = r.url();
      if (pathIs(url, API.attendance.save(sessionId)) || pathIs(url, API.attendance.removeGuest(sessionId, students.guest.id))) sent.push(r.method());
    };
    page.on('request', watch);
    try {
      await page.getByTestId(TID.attendance.addGuest).click();
      await pickSuggestion(page, page.getByTestId(TID.attendance.guestPicker), STUDENTS.guest);
      await expect(page.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
      await page.getByTestId(TID.attendance.guestConfirm).click();
      await expect(page.getByTestId(TID.attendance.row(students.guest.id))).toBeVisible();
      await expectCheckedIn(page, 4);
      // within the 1 s autosave delay: the guest never reached the server, so it just goes
      await page.getByTestId(TID.attendance.guestRemove(students.guest.id)).click();
      await expect(page.getByTestId(TID.attendance.row(students.guest.id))).toHaveCount(0);
      await expect(page.getByTestId('confirm-ok')).toHaveCount(0);
      await expectCheckedIn(page, 3);
      await page.waitForTimeout(1_500); // past the autosave delay: nothing left to send
      expect(sent).toEqual([]);
    } finally {
      page.off('request', watch);
    }
    expect(await api.count('attendance', ['sessionId', '=', sessionId])).toBe(3);
  });

  expect(consoleErrors).toEqual([]);
});
