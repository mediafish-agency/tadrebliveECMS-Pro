/**
 * Marks «الدرجات» (session marks, the WhatsApp marks messages, the results page), on a fresh center:
 *   1. the owner sets the recitation maximum to 20 in «الإعدادات» → «الدرجات» (the rating table is shown);
 *   2. the teacher marks attendance and types the scores (18 / 20 recitation, 9 / 10 homework; Arabic-Indic digits
 *      work, Enter moves down); a reload shows them; the sheet sent only the boxes touched;
 *   3. an absent row offers the absence message; a present row with marks offers «ولي الأمر» and «الطالب»; the guardian's
 *      message carries «التسميع: 18 من 20 (ممتاز)» and the results link, and is recorded;
 *   4. `/s/<token>` opens signed out: «18 من 20», «ممتاز», no phone digits, noindex; a wrong token says so;
 *   5. a secretary sends the student's message; an accountant (no attendance:mark) cannot type a score;
 *   6. the student page's «الدرجات» tab shows the card and the link; zero console errors throughout.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4301 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/marks.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, and, cairoToday, type CenterSettings, type RecordData, type ReminderLogEntry, type SaveAttendanceRequest, type ScheduleSlot,
  type StudentResultsData,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { openAttendanceSheet } from './helpers/attendance.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { stubWhatsApp } from './helpers/reminders.js';
import { bidiFree, expectTextContains, fillIn, pathIs, readText } from './helpers/ui.js';

const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const STUDENTS = { top: 'ياسمين خالد عبد الله', second: 'كريم أشرف سليم', absent: 'هادي محمود رمضان' };
const TEACHER = { name: 'رانيا فاروق', phone: '01123456711', password: 'Teacher#2026x' };
const SECRETARY = { name: 'نهى سامي', phone: '01123456712', password: 'Secretary#2026x' };
const ACCOUNTANT = { name: 'وليد حسن', phone: '01123456713', password: 'Accountant#2026x' };
const GUARDIAN = '01012345671';
const OWN = '01112345671';

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

async function signIn(browser: import('@playwright/test').Browser, url: string, who: { phone: string; password: string }, errors: string[]): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors);
  const page = await ctx.newPage();
  await stubWhatsApp(page);
  await loginAs(page, url, who.phone, who.password);
  return { ctx, page };
}

/** Clicks a WhatsApp link and returns the opened chat's text and the recorded entry. */
async function sendWhatsApp(page: Page, testId: string): Promise<{ text: string; entry: ReminderLogEntry }> {
  const [popup, logged] = await Promise.all([
    page.context().waitForEvent('page'),
    page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.reminders.log)),
    page.getByTestId(testId).click(),
  ]);
  expect(logged.status(), `POST /api/reminders/log: ${await logged.text()}`).toBe(201);
  await popup.waitForURL(/^https:\/\/wa\.me\//);
  const text = new URL(popup.url()).searchParams.get('text') ?? '';
  await popup.close();
  return { text, entry: (await logged.json()) as ReminderLogEntry };
}

test('marks: settings, scores on the sheet, WhatsApp marks messages, the public results page, permissions', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  await stubWhatsApp(page);
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a teacher\'s group meeting daily, three students, staff users (API setup)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'اللغة العربية' });
    const teacher = await create('teacher', { nameAr: TEACHER.name, title: 'ms' });
    const group = await create('group', {
      name: 'عربي الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: today, schedule: DAILY,
    });
    const top = await create('student', { nameAr: STUDENTS.top, gradeId: grade.id, guardianPhone: GUARDIAN, phone: OWN });
    const second = await create('student', { nameAr: STUDENTS.second, gradeId: grade.id, guardianPhone: '01012345672' });
    const absent = await create('student', { nameAr: STUDENTS.absent, gradeId: grade.id, guardianPhone: '01012345673' });
    await owner.post(API.groups.enroll(group.id), { studentIds: [top.id, second.id, absent.id] });
    const session = await owner.one('session', and(['groupId', '=', group.id], ['date', '=', today]), ['id']);
    const roles = await owner.search<{ key: string }>('role', { fields: ['key'] });
    const role = (key: string) => roles.records.find((r) => r.key === key)!.id;
    await owner.post('/api/users', { name: TEACHER.name, phone: TEACHER.phone, password: TEACHER.password, roleIds: [role('teacher')], teacherId: teacher.id });
    await owner.post('/api/users', { name: SECRETARY.name, phone: SECRETARY.phone, password: SECRETARY.password, roleIds: [role('secretary')] });
    await owner.post('/api/users', { name: ACCOUNTANT.name, phone: ACCOUNTANT.phone, password: ACCOUNTANT.password, roleIds: [role('accountant')] });
    return { top: top.id, second: second.id, absent: absent.id, sessionId: session.id };
  });

  await test.step('the owner sets the recitation maximum to 20 («الدرجات»)', async () => {
    await page.goto(`${center.url}/settings/center/marks`);
    const section = page.getByTestId(TID.marks.settings.section);
    await expect(section).toBeVisible();
    await expect(page.getByTestId(TID.marks.settings.ratings)).toContainText('ممتاز');
    await expect(page.getByTestId(TID.marks.settings.recitationEnabled)).toBeChecked();
    await fillIn(page.getByTestId(TID.marks.settings.recitationMax), '20');
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && pathIs(r.url(), API.settings.center));
    await page.getByTestId(TID.settings.save).click();
    expect((await saved).status()).toBe(200);
    const settings = await owner.getJson<CenterSettings>(API.settings.center);
    expect(settings).toMatchObject({ marksRecitationMax: 20, marksHomeworkMax: 10, marksRecitationEnabled: true, marksHomeworkEnabled: true });
  });

  const teacher = await test.step('the teacher marks attendance and types the scores', async () => {
    const t = await signIn(browser, center.url, TEACHER, errors);
    const bodies: SaveAttendanceRequest[] = [];
    t.page.on('request', (r) => {
      if (r.method() === 'PUT' && pathIs(r.url(), API.attendance.save(setup.sessionId))) bodies.push(r.postDataJSON() as SaveAttendanceRequest);
    });
    await openAttendanceSheet(t.page, center.url, setup.sessionId);
    await t.page.getByTestId(TID.attendance.mark(setup.top, 'present')).click();
    await t.page.getByTestId(TID.attendance.mark(setup.second, 'present')).click();
    await t.page.getByTestId(TID.attendance.mark(setup.absent, 'absent')).click();
    // rows in Arabic name order: كريم, هادي (absent), ياسمين
    const second = t.page.getByTestId(TID.attendance.score(setup.second, 'recitation'));
    const rec = t.page.getByTestId(TID.attendance.score(setup.top, 'recitation'));
    // the box shows the new default maximum
    await expectTextContains(t.page.locator('ecms-score-box').filter({ has: rec }), '20');
    await second.fill('12');
    await second.press('Enter'); // the same box on the next row that takes a score (the absent row is skipped)
    await expect(rec).toBeFocused();
    await rec.fill('١٨'); // Arabic-Indic digits
    await t.page.getByTestId(TID.attendance.score(setup.top, 'homework')).fill('9');
    // an absent row takes no score
    await expect(t.page.getByTestId(TID.attendance.score(setup.absent, 'recitation'))).toBeDisabled();
    await expect(t.page.getByTestId(TID.attendance.saved)).toBeVisible({ timeout: 20_000 });
    // only the boxes touched travel (the absent row never carries a score)
    const sent = bodies.flatMap((b) => b.marks);
    expect(sent.filter((m) => m.studentId === setup.absent).every((m) => !('recitation' in m) && !('homework' in m))).toBe(true);
    expect(sent.some((m) => m.studentId === setup.top && m.recitation === 18)).toBe(true);

    await t.page.reload();
    await expect(t.page.getByTestId(TID.attendance.score(setup.top, 'recitation'))).toHaveValue('18');
    await expect(t.page.getByTestId(TID.attendance.score(setup.top, 'homework'))).toHaveValue('9');
    await expect(t.page.getByTestId(TID.attendance.score(setup.second, 'recitation'))).toHaveValue('12');
    return t;
  });

  const link = await test.step('WhatsApp: the absence message on the absent row, the marks to the guardian and the student', async () => {
    const p = teacher.page;
    await expect(p.getByTestId(TID.attendance.whatsapp(setup.absent))).toBeVisible();
    await expect(p.getByTestId(TID.attendance.resultGuardian(setup.absent))).toHaveCount(0);
    await expect(p.getByTestId(TID.attendance.resultGuardian(setup.top))).toBeVisible();
    await expect(p.getByTestId(TID.attendance.resultStudent(setup.top))).toBeVisible();
    // the second student has no own number: the guardian only
    await expect(p.getByTestId(TID.attendance.resultStudent(setup.second))).toHaveCount(0);
    await expect(p.getByTestId(TID.attendance.waQueue)).toBeVisible();

    const { text, entry } = await sendWhatsApp(p, TID.attendance.resultGuardian(setup.top));
    expect(text).toContain('التسميع: 18 من 20 (ممتاز)');
    expect(text).toContain('الواجب: 9 من 10 (ممتاز)');
    expect(text).toContain(STUDENTS.top);
    expect(entry).toMatchObject({ kind: 'result', ref: { sessionId: setup.sessionId } });
    await expect(p.getByTestId(TID.attendance.resultGuardian(setup.top))).toHaveAttribute('data-sent', 'yes');
    const url = text.match(/https?:\/\/\S+\/s\/[A-Za-z0-9_-]{22}/)?.[0];
    expect(url, 'results link in the message').toBeTruthy();

    // «إرسال للتالي» walks the rest in row order, one tap each: كريم's guardian, then هادي's absence message
    const next = p.getByTestId(TID.attendance.waQueueNext);
    await expect(next).toContainText(STUDENTS.second);
    const queued = await sendWhatsApp(p, TID.attendance.waQueueNext);
    expect(queued.entry).toMatchObject({ kind: 'result', studentId: setup.second });
    expect(queued.text).toContain('التسميع: 12 من 20 (مقبول)');
    await expect(next).toContainText(STUDENTS.absent);
    // after a reload the sent state comes from the server
    await p.reload();
    await expect(p.getByTestId(TID.attendance.resultGuardian(setup.top))).toHaveAttribute('data-sent', 'yes');
    return url!;
  });

  await test.step('the results page opens signed out: «18 من 20», «ممتاز», no phone digits', async () => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: 390, height: 844 } });
    watchErrors(ctx, errors);
    const pub = await ctx.newPage();
    const path = new URL(link).pathname;
    await pub.goto(`${center.url}${path}`);
    const results = pub.getByTestId(TID.marks.results.page);
    await expect(results).toBeVisible();
    await expect(pub.getByTestId(TID.marks.results.student)).toHaveText(STUDENTS.top);
    await expectTextContains(results, '18 من 20');
    await expect(results).toContainText('ممتاز');
    const all = bidiFree(await readText(pub.locator('body')));
    expect(all).not.toContain('1012345671');
    expect(all).not.toContain('1112345671');
    await expect(pub.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    // the token never leaves as a Referer: a token page switches the meta to no-referrer (public-link-icons.ts)
    await expect(pub.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    // English
    await pub.getByTestId(TID.marks.results.lang).click();
    await expectTextContains(results, '18 / 20');
    await expect(results).toContainText('Excellent');
    // a link that cannot be a results link: the page says so without asking the server (an unknown token is the API's
    // 404, marks-http.int.spec.ts; the browser would log that 404 as a console error)
    await pub.goto(`${center.url}/s/not-a-results-link`);
    await expect(pub.getByTestId(TID.marks.results.notFound)).toBeVisible();
    await ctx.close();
  });

  await test.step('a secretary sends the student\'s message; an accountant cannot type a score', async () => {
    const sec = await signIn(browser, center.url, SECRETARY, errors);
    await openAttendanceSheet(sec.page, center.url, setup.sessionId);
    const { text, entry } = await sendWhatsApp(sec.page, TID.attendance.resultStudent(setup.top));
    expect(text).toMatch(/^مرحبًا ياسمين خالد عبد الله،/);
    expect(entry).toMatchObject({ kind: 'result_student', phone: '+201112345671' });
    await sec.ctx.close();

    const acc = await signIn(browser, center.url, ACCOUNTANT, errors);
    await acc.page.goto(`${center.url}/attendance/${setup.sessionId}`);
    await expect(acc.page.getByTestId(TID.attendance.score(setup.top, 'recitation'))).toBeDisabled();
    await expect(acc.page.getByTestId(TID.attendance.score(setup.top, 'recitation'))).toHaveValue('18');
    await acc.ctx.close();
  });

  await test.step('the student page: «الدرجات» tab with the card and the link', async () => {
    await page.goto(`${center.url}/m/student/${setup.top}`);
    await page.getByTestId(TID.form.tab('marks')).click();
    const tab = page.getByTestId(TID.marks.student.tab);
    await expect(tab).toBeVisible();
    await expect(page.getByTestId(TID.marks.student.subject(0))).toContainText('اللغة العربية');
    await expect(page.getByTestId(TID.marks.student.link)).toContainText('/s/');
    const data = await owner.getJson<StudentResultsData>(API.marks.student(setup.top));
    expect(data.subjects[0]!.recitation).toMatchObject({ score: 18, max: 20, rating: 'excellent' });
    expect(data.resultsUrl).toContain(new URL(link).pathname);
  });

  await teacher.ctx.close();
  expect(errors, 'console errors').toEqual([]);
});
