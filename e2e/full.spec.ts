/**
 * The release gate flow (docs/PLAN.md §8): a platform admin provisions a fresh center, its owner imports
 * students from a messy Arabic Excel sheet, finds them, schedules a group, takes attendance, collects money,
 * exports what they filtered and finally switches the UI to English.
 *
 * Requires the API (:3300) and web dev server (:4300) against the local docker DB, plus a platform admin:
 *   E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npm run e2e
 */
import { expect, test } from '@playwright/test';
import { API, TID, and, cairoToday, studentModel, weekdayOf, type M2O, type ReminderLogEntry, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { markAttendance, openAttendanceSheet } from './helpers/attendance.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { STUDENTS, STUDENTS_XLSX } from './helpers/fixtures.js';
import { FormPage } from './helpers/form.js';
import { enrollStudents, generateSessions, setWeeklySchedule } from './helpers/groups.js';
import { ImportWizard } from './helpers/importer.js';
import { ListPage } from './helpers/list.js';
import { collectPayment, expectReceiptNumber } from './helpers/payments.js';
import { sendAbsenceReminder, stubWhatsApp } from './helpers/reminders.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { allByTid } from './helpers/ui.js';
import { readFirstSheet } from './helpers/xlsx.js';

/** Group taught on Saturday and Tuesday at 4 pm (JS weekdays: 6 = Sat, 2 = Tue). */
const SCHEDULE: ScheduleSlot[] = [
  { day: 6, start: '16:00', end: '18:00' },
  { day: 2, start: '16:00', end: '18:00' },
];
const TEACHER = { title: 'mr', nameAr: 'خالد عبد الفتاح منصور', phone: '01098765400' };
const SUBJECT = { nameAr: 'الكيمياء', nameEn: 'Chemistry' };
const MONTHLY_PLAN = 'اشتراك شهري';

test.describe.configure({ mode: 'serial' });

test('center lifecycle: provision → import → search → group → attendance → payment → export → English', async ({ page }, testInfo) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to run the full flow');
  test.setTimeout(10 * 60_000);
  // the receipt page prints itself; keep the browser from opening a print dialog
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  // the app must not log any error on the way (receipt popups and pre-login pages included: no session = 204, not a 401)
  const consoleErrors: string[] = [];
  page.context().on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(`${m.page()?.url()}: ${m.text()}`);
  });
  page.context().on('weberror', (e) => consoleErrors.push(`${e.page()?.url()}: ${e.error().message}`));

  const today = cairoToday();
  const { term, field: searchField, filterKey } = STUDENTS.search;

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });

  const api = await test.step('owner logs in on the center domain', async () => {
    const auth = await loginAs(page, center.url, center.ownerPhone, center.ownerPassword);
    expect(auth.user.isOwner).toBe(true);
    expect(new URL(page.url()).hostname).toBe(new URL(center.url).hostname);
    return ApiSession.fromLogin(page, center.url, auth);
  });

  await test.step('import students.xlsx: remap 2 columns, save the template, dry run, import the valid rows', async () => {
    const wizard = new ImportWizard(page, center.url, 'student');
    await wizard.open();
    const upload = await wizard.upload(STUDENTS_XLSX);
    expect(upload.rowCount).toBe(STUDENTS.rows);
    expect(upload.columns.map((c) => c.header)).toEqual(STUDENTS.headers);

    for (const m of STUDENTS.manualMappings) {
      expect(upload.suggested[m.index] ?? null, `«${m.header}» should not be auto-mapped`).toBeNull();
      await wizard.mapColumn(m.index, m.field);
    }
    const templateName = `شيت الطلاب ${center.slug}`;
    await wizard.saveTemplateAs(templateName);

    const dryRun = await wizard.validate();
    expect(dryRun).toMatchObject({ total: STUDENTS.rows, valid: STUDENTS.valid, invalid: STUDENTS.invalid, toCreate: STUDENTS.valid });
    const bad = STUDENTS.invalidRows[0]!;
    expect(dryRun.errors).toEqual([expect.objectContaining({ row: bad.row, field: bad.field })]);

    const result = await wizard.commit();
    expect(result.created).toBe(STUDENTS.valid);
    expect(result.updated).toBe(0);

    expect(await api.count('student')).toBe(STUDENTS.valid);
    expect(await api.count('import-template', and(['model', '=', 'student'], ['name', '=', templateName]))).toBe(1);
    // the two remapped columns really landed in their fields
    const sample = await api.one<{ whatsapp: string | null; gradeId: M2O | null }>(
      'student',
      ['nameAr', '=', STUDENTS.payment.payer],
      ['whatsapp', 'gradeId'],
    );
    expect(sample.whatsapp).toMatch(/^\+201[0125]\d{8}$/);
    expect(sample.gradeId?.display).toBe(STUDENTS.enroll.groupGrade);
  });

  await test.step(`students list: search «${term}», filter, group by grade`, async () => {
    const list = new ListPage(page, center.url, 'student');
    await list.open();
    await list.expectTotal(STUDENTS.valid);
    await list.search(term, searchField);
    await list.toggleFilter(filterKey);
    await list.expectTotal(STUDENTS.search.count);

    await list.groupBy(STUDENTS.search.groupBy);
    await expect(list.groups).toHaveCount(STUDENTS.search.groups);
    for (const [grade, count] of Object.entries(STUDENTS.search.byGrade)) {
      await expect(list.groups.filter({ hasText: grade })).toContainText(String(count));
    }
  });

  const groupId = await test.step('create a teacher, a subject and a Sat/Tue 16:00 group on the monthly plan', async () => {
    const teacher = new FormPage(page, center.url, 'teacher');
    await teacher.openNew();
    await teacher.setAll(TEACHER);
    await teacher.save();

    const subject = new FormPage(page, center.url, 'subject');
    await subject.openNew();
    await subject.setAll(SUBJECT);
    await subject.save();

    const group = new FormPage(page, center.url, 'group');
    await group.openNew();
    await group.setAll({
      name: 'كيمياء تالتة ثانوي - سبت وتلات',
      subjectId: SUBJECT.nameAr,
      teacherId: TEACHER.nameAr,
      gradeId: STUDENTS.enroll.groupGrade,
      capacity: 30,
      startDate: today,
      defaultPlanId: MONTHLY_PLAN,
    });
    await setWeeklySchedule(page, SCHEDULE);
    const id = await group.save();

    const saved = await api.get<{ schedule: ScheduleSlot[]; teacherId: M2O; defaultPlanId: M2O }>('group', id);
    expect(saved.teacherId.display).toBe(TEACHER.nameAr);
    expect(saved.defaultPlanId.display).toBe(MONTHLY_PLAN);
    expect(saved.schedule).toEqual(
      expect.arrayContaining(SCHEDULE.map((s) => expect.objectContaining({ day: s.day, start: expect.stringMatching(new RegExp(`^${s.start}`)) }))),
    );
    return id;
  });

  const enrolled = await test.step('enroll 5 students (monthly plan from the group)', async () => {
    const result = await enrollStudents(page, STUDENTS.enroll.names);
    expect(result.errors).toEqual([]);
    expect(result.enrolled).toHaveLength(STUDENTS.enroll.names.length);
    expect(await api.count('enrollment', and(['groupId', '=', groupId], ['state', '=', 'active']))).toBe(STUDENTS.enroll.names.length);
    expect(await api.count('student-plan', ['groupId', '=', groupId])).toBe(STUDENTS.enroll.names.length);
    // the group's «الطلاب» tab reloads in place
    await expect(allByTid(page, TID.list.row)).toHaveCount(STUDENTS.enroll.names.length);

    const students = await api.search<{ nameAr: string }>('student', {
      domain: ['nameAr', 'in', STUDENTS.enroll.names],
      fields: ['nameAr'],
      limit: 10,
    });
    return new Map(students.records.map((s) => [s.nameAr, s.id]));
  });

  const absence = await test.step('generate sessions and take attendance', async () => {
    await generateSessions(page, groupId);
    const sessions = await api.search<{ date: string }>('session', {
      domain: and(['groupId', '=', groupId], ['date', '>=', today]),
      order: 'date asc',
      fields: ['date'],
      limit: 20,
    });
    expect(sessions.total).toBeGreaterThan(0);
    for (const s of sessions.records) expect(SCHEDULE.map((x) => x.day)).toContain(weekdayOf(s.date));

    const session = sessions.records[0]!;
    const ids = [...enrolled.values()];
    const absent = enrolled.get(STUDENTS.enroll.names[4]!)!;
    await openAttendanceSheet(page, center.url, session.id);
    await expect(page.getByTestId(TID.attendance.row(absent))).toBeVisible();
    await markAttendance(page, session.id, ids, { [absent]: 'absent' });
    // the sheet offers WhatsApp for the saved absent mark only, with the Arabic message
    const wa = page.getByTestId(TID.attendance.whatsapp(absent));
    await expect(wa).toBeVisible();
    await expect(wa).toHaveAttribute('rel', 'noopener noreferrer');
    const text = new URL((await wa.getAttribute('href'))!).searchParams.get('text')!;
    expect(text).toContain(STUDENTS.enroll.names[4]!);
    // the session time as a guardian reads it: 12-hour Arabic («4:00 م»), never 24-hour
    expect(text).toMatch(/الساعة \d{1,2}:\d{2} [صم]\./);
    await expect(page.locator('[data-testid^="att-wa-"]')).toHaveCount(1);

    expect(await api.count('attendance', ['sessionId', '=', session.id])).toBe(ids.length);
    expect(await api.count('attendance', and(['sessionId', '=', session.id], ['status', '=', 'absent']))).toBe(1);
    return { sessionId: session.id, date: session.date, studentId: absent, name: STUDENTS.enroll.names[4]! };
  });

  await test.step(`WhatsApp the guardian of «${absence.name}» from /reminders: wa.me opens, the message is logged`, async () => {
    await stubWhatsApp(page);
    const { url, entry } = await sendAbsenceReminder(page, center.url, absence.date, absence.sessionId, absence.studentId);
    expect(url.hostname).toBe('wa.me');
    expect(url.pathname).toMatch(/^\/201[0125]\d{8}$/);
    expect(url.searchParams.get('text')).toContain(absence.name);
    expect(entry).toMatchObject({ kind: 'absence', studentId: absence.studentId, channel: 'wa_link', ref: { sessionId: absence.sessionId, date: absence.date } });
    expect(entry.message).toBe(url.searchParams.get('text'));
    expect(`+${url.pathname.slice(1)}`).toBe(entry.phone);

    const history = await api.getJson<ReminderLogEntry[]>(`${API.reminders.history}?studentId=${absence.studentId}`);
    expect(history.map((h) => h.id)).toEqual([entry.id]);
  });

  await test.step(`collect ${STUDENTS.payment.amount} EGP and open the receipt`, async () => {
    const payerId = enrolled.get(STUDENTS.payment.payer)!;
    await new FormPage(page, center.url, 'student').open(payerId);
    const { payment, receipt } = await collectPayment(page, STUDENTS.payment.amount, 'cash');

    expect(payment.receiptNo).toMatch(/\d/);
    const allocated = payment.allocations.reduce((sum, a) => sum + a.amount, 0);
    expect(allocated + payment.unallocated).toBe(STUDENTS.payment.amount);

    await expectReceiptNumber(receipt, payment.receiptNo);
    await expect(receipt.locator('body')).toContainText(STUDENTS.payment.payer);
    if (receipt !== page) await receipt.close();

    const stored = await api.get<{ receiptNo: string; amount: number; state: string }>('payment', payment.paymentId);
    expect(stored).toMatchObject({ receiptNo: payment.receiptNo, amount: STUDENTS.payment.amount, state: 'posted' });
  });

  await test.step('export the filtered students and check the file', async () => {
    const list = new ListPage(page, center.url, 'student');
    await list.open();
    await list.search(term, searchField);
    await list.toggleFilter(filterKey);
    await list.expectTotal(STUDENTS.export.count);

    const download = await list.exportXlsx();
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    const file = testInfo.outputPath('students-export.xlsx');
    await download.saveAs(file);

    const sheet = await readFirstSheet(file);
    const nameHeader = studentModel.fields['nameAr']!.label.ar;
    expect(sheet.headers).toContain(nameHeader);
    expect(sheet.rows).toHaveLength(STUDENTS.export.count);
    expect(sheet.rows.map((r) => r[nameHeader]).sort()).toEqual([...STUDENTS.export.names].sort());
    expect(sheet.rightToLeft, 'Arabic exports are right-to-left sheets').toBe(true);
  });

  await test.step('switch to English: the whole UI flips to LTR and stays there', async () => {
    const html = page.locator('html');
    await expect(html).toHaveAttribute('dir', 'rtl');
    await switchLanguage(page, 'en');
    await expect(html).toHaveAttribute('dir', 'ltr');
    await expect(html).toHaveAttribute('lang', /^en/);
    await expect(page.getByTestId(TID.shell.sidebar)).toContainText(studentModel.label.many.en);

    await page.reload();
    await expect(html).toHaveAttribute('dir', 'ltr');
  });

  expect(consoleErrors, 'browser console errors').toEqual([]);
});
