/**
 * Lesson numbers: the same lesson attended in another group counts as attended.
 * A fresh center gets one teacher with two groups of the same subject and grade (equivalent groups) meeting daily:
 * «رياضيات أ» at 10 am (the visitor's own group, with a classmate) and «رياضيات ب» at 12 pm. Through the sheets:
 * lesson 1 is typed on B's session and taken from the suggestion chip «الحصة 1؟» on A's. The visitor attends B's
 * lesson 1 as a guest (the dialog says it will count for their group); A's sheet then shows them as «حضر في مجموعة
 * أخرى» (counter and chip linking to B's sheet), «الباقون غائبون» leaves them alone, and the absence reminders do not
 * list them. Removing the visit from B's sheet puts them back to not marked on A's. Fails on any console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/attendance-lesson.spec.ts
 */
import { expect, test, type Page, type Response } from '@playwright/test';
import {
  API, TID, and, cairoToday, type AbsenceReminderRow, type RecordData, type SaveAttendanceRequest, type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { openAttendanceSheet } from './helpers/attendance.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { pathIs, pickSuggestion, readCount } from './helpers/ui.js';

const daily = (start: string, end: string): ScheduleSlot[] => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start, end }));
const GROUPS = { a: 'رياضيات أ', b: 'رياضيات ب' };
const STUDENTS = { visitor: 'سارة محمود عادل', classmate: 'كريم أشرف سالم', bMember: 'ندى هشام فاروق' };

/** A header counter of the sheet (TID.attendance.count) as a number. */
const counter = (page: Page, key: string) => readCount(page.getByTestId(TID.attendance.count(key)).locator('dd'));

test('attendance: the same lesson attended in another group counts as attended', async ({ page }) => {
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

  const { students, a, b } = await test.step('one teacher, two equivalent groups (same subject and grade), a student in each', async () => {
    const create = (model: string, values: Record<string, unknown>) => api.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await api.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await api.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الرياضيات' });
    const teacher = await create('teacher', { nameAr: 'هاني رمزي', title: 'mr' });
    const group = (name: string, slots: ScheduleSlot[]) => create('group', {
      name, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: slots,
    });
    const ga = await group(GROUPS.a, daily('10:00', '12:00'));
    const gb = await group(GROUPS.b, daily('12:00', '14:00'));
    const student = async (nameAr: string, groupId: number) => {
      const s = await create('student', { nameAr, gradeId: grade.id });
      await api.post(API.groups.enroll(groupId), { studentIds: [s.id] });
      return s.id;
    };
    const ids = { visitor: await student(STUDENTS.visitor, ga.id), classmate: await student(STUDENTS.classmate, ga.id), bMember: await student(STUDENTS.bMember, gb.id) };
    const sessionOf = async (groupId: number) => (await api.one('session', and(['groupId', '=', groupId], ['date', '=', today]), ['id'])).id;
    return { students: ids, a: await sessionOf(ga.id), b: await sessionOf(gb.id) };
  });

  const lessonSaved = (sessionId: number) =>
    page.waitForResponse((r: Response) => r.request().method() === 'PATCH' && pathIs(r.url(), API.attendance.lesson(sessionId)));

  await test.step('lesson 1 on B\'s session (typed), then on A\'s from the suggestion chip «الحصة 1؟»', async () => {
    await openAttendanceSheet(page, center.url, b);
    await page.getByTestId(TID.attendance.lessonNo).fill('1');
    const savedB = lessonSaved(b);
    await page.getByTestId(TID.attendance.lessonSave).click();
    expect((await savedB).ok()).toBe(true);
    await expect(page.getByTestId(TID.attendance.lessonSave)).toHaveCount(0);

    await openAttendanceSheet(page, center.url, a);
    const chip = page.getByTestId(TID.attendance.lessonSuggest);
    await expect(chip).toContainText('1');
    const savedA = lessonSaved(a);
    await chip.click();
    expect((await savedA).ok()).toBe(true);
    await expect(page.getByTestId(TID.attendance.lessonNo)).toHaveValue('1');
    await expect(chip).toHaveCount(0);
  });

  await test.step('the visitor attends B\'s lesson 1 as a guest: the dialog says it will count for their group', async () => {
    await openAttendanceSheet(page, center.url, b);
    await page.getByTestId(TID.attendance.addGuest).click();
    await pickSuggestion(page, page.getByTestId(TID.attendance.guestPicker), STUDENTS.visitor);
    const info = page.getByTestId(TID.attendance.guestLesson);
    await expect(info).toHaveAttribute('data-kind', 'counts');
    const saved = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(b))
      && (r.request().postDataJSON() as SaveAttendanceRequest).marks.some((m) => m.studentId === students.visitor));
    await page.getByTestId(TID.attendance.guestConfirm).click();
    expect((await saved).ok()).toBe(true);
    await expect(page.getByTestId(TID.attendance.row(students.visitor))).toHaveAttribute('data-status', /^(present|late)$/);
  });

  await test.step('A\'s sheet: the visitor shows «حضر في مجموعة أخرى»; «الباقون غائبون» marks only the classmate', async () => {
    await openAttendanceSheet(page, center.url, a);
    const row = page.getByTestId(TID.attendance.row(students.visitor));
    await expect(row).toHaveAttribute('data-status', 'covered');
    const chip = page.getByTestId(TID.attendance.covered(students.visitor));
    await expect(chip).toContainText(GROUPS.b);
    await expect(chip.getByRole('link')).toHaveAttribute('href', `/attendance/${b}`);
    await expect.poll(() => counter(page, 'covered')).toBe(1);
    await expect.poll(() => counter(page, 'unmarked')).toBe(1);

    const saved = page.waitForResponse((r: Response) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(a)));
    await page.getByTestId(TID.attendance.restAbsent).click();
    const body = (await saved).request().postDataJSON() as SaveAttendanceRequest;
    expect(body.marks).toEqual([expect.objectContaining({ studentId: students.classmate, status: 'absent' })]);
    await expect(page.getByTestId(TID.attendance.row(students.classmate))).toHaveAttribute('data-status', 'absent');
    await expect(row).toHaveAttribute('data-status', 'covered');
    await expect.poll(() => counter(page, 'absent')).toBe(1);
    await expect.poll(() => counter(page, 'unmarked')).toBe(0);
    await expect(page.getByTestId(TID.attendance.saved)).toBeVisible();
  });

  await test.step('the absence reminders list the classmate, not the visitor', async () => {
    const rows = await api.getJson<AbsenceReminderRow[]>(`${API.reminders.absences}?date=${today}`);
    const absent = rows.filter((r) => r.sessionId === a).map((r) => r.studentId);
    expect(absent).toEqual([students.classmate]);
  });

  await test.step('remove the visit from B\'s sheet: the visitor is not marked on A\'s again', async () => {
    await openAttendanceSheet(page, center.url, b);
    const removed = page.waitForResponse((r: Response) => r.request().method() === 'DELETE'
      && pathIs(r.url(), API.attendance.removeGuest(b, students.visitor)));
    await page.getByTestId(TID.attendance.guestRemove(students.visitor)).click();
    await page.getByTestId('confirm-ok').click();
    expect((await removed).status()).toBe(204);

    await openAttendanceSheet(page, center.url, a);
    const row = page.getByTestId(TID.attendance.row(students.visitor));
    await expect(row).toBeVisible();
    await expect(row).not.toHaveAttribute('data-status');
    await expect(page.getByTestId(TID.attendance.covered(students.visitor))).toHaveCount(0);
    await expect.poll(() => counter(page, 'covered')).toBe(0);
    await expect.poll(() => counter(page, 'unmarked')).toBe(1);
  });

  expect(consoleErrors).toEqual([]);
});
