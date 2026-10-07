/**
 * Exams «الاختبارات», on a fresh center (groups and students through the API; the flow under test is the UI):
 *   1. the group page's «الاختبارات» tab: «اختبار جديد» → the dialog → «إنشاء في جميع مجموعاتك للمادة نفسها والصف نفسه»
 *      lists the other group of the same teacher, subject and grade (ticked) → one series in both groups, and the sheet of
 *      this group opens;
 *   2. the sheet: scores typed in Latin and Arabic-Indic digits («١٥٫٥»), «غائب» on a third row, an out-of-range score
 *      flagged on its row and never sent; autosave; everything is still there after a reload; the other copy is linked;
 *   3. «نشر النتائج» after a confirmation: the published badge, then per-row WhatsApp links to the guardian (wa.me, the
 *      Arabic text with «18 من 20» and the student's /s/ results link) and the «إرسال للتالي» queue;
 *   4. a guardian link opens WhatsApp (stubbed) and records the message (POST /api/reminders/log, kind 'exam',
 *      ref.examId); the link shows as sent, also after a reload (the sheet's lastSent); «إلغاء النشر» takes the links
 *      away and the log then refuses the exam (422 exam_not_published);
 *   5. «الاختبارات» in the menu lists both copies;
 *   6. no console errors anywhere.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/exams.spec.ts
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import {
  API, TID, cairoToday, type CreateExamsResponse, type ExamSheet, type RecordData, type ReminderLogEntry, type SaveExamResultsResponse,
  type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { navItem } from './helpers/nav.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { stubWhatsApp } from './helpers/reminders.js';
import { bidiFree, fillIn, pathIs } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const GROUPS = { a: 'رياضيات الثالث الثانوي (أ)', b: 'رياضيات الثالث الثانوي (ب)', other: 'فيزياء الثالث الثانوي' };
const STUDENTS = { top: 'يوسف أحمد عبد الحميد', arabic: 'مريم خالد فؤاد', absent: 'عمر سامي يسري', b: 'هالة محمود سعيد' };
const TITLE = 'اختبار الوحدة الأولى';

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

test('exams: create in two groups from the group page, enter scores (Arabic digits, absent), publish, WhatsApp links', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  await stubWhatsApp(page);
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const auth = await test.step('the owner signs in', async () => loginAs(page, center.url, center.ownerPhone, center.ownerPassword));
  const owner = ApiSession.fromLogin(page, center.url, auth);

  const setup = await test.step('two equivalent groups (same teacher, subject, grade), another subject, students (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const math = await create('subject', { nameAr: 'الرياضيات' });
    const physics = await create('subject', { nameAr: 'الفيزياء' });
    const teacher = await create('teacher', { nameAr: 'سامح فؤاد', title: 'mr' });
    const group = (name: string, subjectId: number) => create('group', {
      name, subjectId, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: DAILY,
    });
    const a = await group(GROUPS.a, math.id);
    const b = await group(GROUPS.b, math.id);
    const other = await group(GROUPS.other, physics.id);
    const student = async (nameAr: string, groupId: number, guardianPhone: string | null = null) => {
      const s = await create('student', { nameAr, gradeId: grade.id, ...(guardianPhone ? { guardianPhone } : {}) });
      await owner.post(API.groups.enroll(groupId), { studentIds: [s.id] });
      return s.id;
    };
    return {
      a: a.id, b: b.id, other: other.id,
      top: await student(STUDENTS.top, a.id, '01012345678'),
      arabic: await student(STUDENTS.arabic, a.id, '01112345678'),
      absent: await student(STUDENTS.absent, a.id),
      inB: await student(STUDENTS.b, b.id),
    };
  });

  const created = await test.step('the group page: «الاختبارات» → «اختبار جديد» in both groups of the same subject and grade', async () => {
    await page.goto(`${center.url}/m/group/${setup.a}`);
    await page.getByTestId(TID.form.tab('exams')).click();
    await expect(page.getByTestId(TID.exam.groupTab)).toBeVisible();
    await page.getByTestId(TID.exam.create).click();
    const dialog = page.getByTestId(TID.exam.dialog);
    await expect(dialog).toBeVisible();
    await fillIn(dialog.getByTestId(TID.exam.title), TITLE);
    await fillIn(dialog.getByTestId(TID.exam.max), '20');
    await dialog.getByTestId(TID.exam.allGroups).check();
    // the other math group is offered and ticked; the physics group is not offered
    await expect(dialog.getByTestId(TID.exam.group(setup.b))).toBeChecked();
    await expect(dialog.getByTestId(TID.exam.group(setup.a))).toBeChecked();
    await expect(dialog.getByTestId(TID.exam.group(setup.other))).toHaveCount(0);
    await expect(dialog).toContainText(GROUPS.b);

    const made = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.exams.create));
    await dialog.getByTestId(TID.exam.submit).click();
    const res = await made;
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as CreateExamsResponse;
    expect(body.exams.map((e) => e.groupId)).toEqual([setup.a, setup.b]);
    const mine = body.exams.find((e) => e.groupId === setup.a)!.id;
    const sibling = body.exams.find((e) => e.groupId === setup.b)!.id;
    await expect(page).toHaveURL(new RegExp(`/m/exam/${mine}$`));
    await expect(page.getByTestId(TID.exam.sheet)).toBeVisible();
    // the dialog has finished leaving (its focus trap would take the keystrokes meant for the sheet)
    await expect(dialog).toHaveCount(0);
    return { mine, sibling };
  });

  await test.step('the sheet: the group\'s three students; the copy in the other group is linked', async () => {
    for (const id of [setup.top, setup.arabic, setup.absent]) await expect(page.getByTestId(TID.exam.row(id))).toBeVisible();
    await expect(page.getByTestId(TID.exam.row(setup.inB))).toHaveCount(0);
    await expect(page.getByTestId(TID.exam.sibling(created.sibling))).toContainText(GROUPS.b);
  });

  await test.step('scores in Latin and Arabic-Indic digits, «غائب», an out-of-range score flagged and never sent; autosave', async () => {
    const saves: { results: { studentId: number; score: number | null; absent: boolean }[] }[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PUT' && pathIs(r.url(), API.exams.results(created.mine))) saves.push(r.postDataJSON());
    });
    await page.getByTestId(TID.exam.score(setup.top)).fill('25');
    await expect(page.getByTestId(TID.exam.rejected(setup.top))).toBeVisible();
    await page.getByTestId(TID.exam.score(setup.top)).fill('18');
    await expect(page.getByTestId(TID.exam.rejected(setup.top))).toHaveCount(0);
    await page.getByTestId(TID.exam.score(setup.arabic)).fill('١٥٫٥');
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.exams.results(created.mine)) && r.ok());
    await page.getByTestId(TID.exam.absent(setup.absent)).click();
    await expect(page.getByTestId(TID.exam.absent(setup.absent))).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId(TID.exam.score(setup.absent))).toBeDisabled();
    const res = (await (await saved).json()) as SaveExamResultsResponse;
    expect(res.rejected).toEqual([]);
    await expect(page.getByTestId(TID.exam.saved)).toBeVisible();
    // 25 was never sent; the last values are
    const sent = saves.flatMap((s) => s.results);
    expect(sent.some((r) => r.studentId === setup.top && r.score === 25)).toBe(false);
    const last = (id: number) => sent.filter((r) => r.studentId === id).at(-1);
    expect(last(setup.top)).toMatchObject({ score: 18, absent: false });
    expect(last(setup.arabic)).toMatchObject({ score: 15.5, absent: false });
    expect(last(setup.absent)).toMatchObject({ score: null, absent: true });
  });

  await test.step('after a reload everything is still there', async () => {
    await page.reload();
    await expect(page.getByTestId(TID.exam.score(setup.top))).toHaveValue('18');
    await expect(page.getByTestId(TID.exam.score(setup.arabic))).toHaveValue('15.5');
    await expect(page.getByTestId(TID.exam.absent(setup.absent))).toHaveAttribute('aria-pressed', 'true');
    // no WhatsApp before publishing
    await expect(page.getByTestId(TID.exam.waGuardian(setup.top))).toHaveCount(0);
    const sheet = await owner.getJson<ExamSheet>(API.exams.sheet(created.mine));
    expect(sheet.exam.publishedAt).toBeNull();
  });

  await test.step('«نشر النتائج» after a confirmation: the badge, the WhatsApp links and the send-next queue', async () => {
    await page.getByTestId(TID.exam.publish).click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'هل تريد نشر نتائج هذا الاختبار؟' });
    await expect(confirm).toBeVisible();
    const published = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.exams.publish(created.mine)));
    await confirm.getByTestId('confirm-ok').click();
    expect((await published).status()).toBe(200);
    await expect(page.getByTestId(TID.exam.published)).toBeVisible();
    await expect(page.getByTestId(TID.exam.unpublish)).toBeVisible();

    const link = page.getByTestId(TID.exam.waGuardian(setup.top));
    await expect(link).toBeVisible();
    const href = (await link.getAttribute('href'))!;
    expect(href).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    const text = bidiFree(decodeURIComponent(href.split('?text=')[1]!));
    expect(text).toContain('18 من 20');
    expect(text).toContain('ممتاز');
    expect(text).toContain(TITLE);
    expect(text).toContain('الرياضيات');
    expect(text).toMatch(/\/s\/[A-Za-z0-9_-]{22}/);
    // the student whose score is «١٥٫٥» gets «15.5 من 20»; the absent one has no link; nobody has a student number
    const second = decodeURIComponent((await page.getByTestId(TID.exam.waGuardian(setup.arabic)).getAttribute('href'))!.split('?text=')[1]!);
    expect(second).toContain('15.5 من 20');
    await expect(page.getByTestId(TID.exam.waGuardian(setup.absent))).toHaveCount(0);
    await expect(page.getByTestId(TID.exam.waStudent(setup.top))).toHaveCount(0);
    // the queue starts with the first row that can be sent
    await expect(page.getByTestId(TID.exam.waQueue)).toBeVisible();
    await expect(page.getByTestId(TID.exam.waQueueNext)).toHaveAttribute('href', /^https:\/\/wa\.me\/20\d+\?text=/);
  });

  await test.step('a guardian link opens WhatsApp and records the message; it shows as sent, also after a reload', async () => {
    const link = page.getByTestId(TID.exam.waGuardian(setup.top));
    await expect(link).not.toHaveAttribute('data-sent', 'true');
    const [popup, logged] = await Promise.all([
      page.context().waitForEvent('page'),
      page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.reminders.log)),
      link.click(),
    ]);
    expect(logged.status(), `POST /api/reminders/log: ${await logged.text()}`).toBe(201);
    const entry = (await logged.json()) as ReminderLogEntry;
    expect(entry).toMatchObject({ kind: 'exam', studentId: setup.top, phone: '+201012345678', ref: { examId: created.mine } });
    expect(entry.message).toContain('18 من 20');
    await popup.waitForURL(/^https:\/\/wa\.me\//);
    await popup.close();
    await expect(link).toHaveAttribute('data-sent', 'true');
    // the queue moved on to the next student
    await expect(page.getByTestId(TID.exam.waQueue)).toContainText(STUDENTS.arabic);

    await page.reload();
    await expect(page.getByTestId(TID.exam.waGuardian(setup.top))).toHaveAttribute('data-sent', 'true');
    await expect(page.getByTestId(TID.exam.waGuardian(setup.arabic))).not.toHaveAttribute('data-sent', 'true');
    const sheet = await owner.getJson<ExamSheet>(API.exams.sheet(created.mine));
    expect(sheet.rows.find((r) => r.studentId === setup.top)!.lastSent.exam).toBeTruthy();
    expect(sheet.rows.find((r) => r.studentId === setup.arabic)!.lastSent.exam).toBeUndefined();
  });

  await test.step('«إلغاء النشر»: the links go, and the log refuses an unpublished exam', async () => {
    await page.getByTestId(TID.exam.unpublish).click();
    const confirm = page.getByRole('dialog').filter({ hasText: 'هل تريد إلغاء نشر النتائج؟' });
    await expect(confirm).toBeVisible();
    const unpublished = page.waitForResponse((r) => r.request().method() === 'DELETE' && pathIs(r.url(), API.exams.publish(created.mine)));
    await confirm.getByTestId('confirm-ok').click();
    expect((await unpublished).status()).toBe(200);
    await expect(page.getByTestId(TID.exam.publish)).toBeVisible();
    await expect(page.getByTestId(TID.exam.waGuardian(setup.top))).toHaveCount(0);
    await expect(page.getByTestId(TID.exam.waQueue)).toHaveCount(0);
    // straight to the API (outside the page: the browser would log the 422 as a console error)
    const refused = await page.request.post(center.url + API.reminders.log, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
      data: { kind: 'exam', studentId: setup.arabic, phone: '01112345678', message: 'نتيجة', ref: { examId: created.mine } },
    });
    expect(refused.status(), await refused.text()).toBe(422);
    expect(await refused.json()).toMatchObject({ code: 'exam_not_published' });
  });

  await test.step('«الاختبارات» in the menu lists both copies', async () => {
    await (await navItem(page, 'exam')).click();
    await expect(page).toHaveURL(/\/m\/exam(\?|$)/);
    await expect(page.getByTestId(TID.list.row(0))).toBeVisible();
    await expect(page.getByText(GROUPS.a).first()).toBeVisible();
    await expect(page.getByText(GROUPS.b).first()).toBeVisible();
  });

  expect(errors, errors.join('\n')).toEqual([]);
});
