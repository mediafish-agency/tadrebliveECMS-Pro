/**
 * The self check-in device «جهاز الحضور الذاتي» (/kiosk), on a fresh center whose group meets right now (API setup):
 *   1. a device account with the seeded «جهاز الحضور الذاتي» role (kiosk:checkin only) signs in and lands on /kiosk;
 *      «/» and any other page send it back there;
 *   2. a scan (typed fast with Enter; the hidden input keeps the focus, nothing is typed into it) shows the greeting with
 *      the first name and the session — never money — and the student is checked in; the session is not marked taken;
 *   3. the same card again after a moment: «تم تسجيل حضورك مسبقًا»; an excused classmate («بعذر») and an unknown
 *      card: «راجع الاستقبال»;
 *   4. the result goes back to «امسح بطاقتك» on its own;
 *   5. holding the logo for 3 s → the confirmation → signed out;
 *   6. no console errors.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/kiosk.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, and, cairoToday, type AttendanceSheet, type KioskCheckInResult, type RecordData, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { pathIs } from './helpers/ui.js';

const GROUP = 'فيزياء الآن';
const STUDENT = 'عبد الرحمن خالد يسري';
const DEVICE = { name: 'جهاز الحضور عند الباب', phone: '01123456784', password: 'Kiosk#2026x' };

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** 'HH:mm' in Cairo, `offsetMin` minutes from now, kept inside today. */
function cairoTime(offsetMin: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date());
  const now = Number(parts.find((p) => p.type === 'hour')!.value) * 60 + Number(parts.find((p) => p.type === 'minute')!.value);
  const t = Math.min(23 * 60 + 59, Math.max(0, now + offsetMin));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Signs in through the login page; a kiosk account never sees the shell, so this waits for /kiosk instead. */
async function signInDevice(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(DEVICE.phone);
  await page.getByTestId(TID.login.password).fill(DEVICE.password);
  await page.getByTestId(TID.login.submit).click();
  await expect(page).toHaveURL(/\/kiosk$/);
}

/** A scanner: fast keys and Enter (the hidden input has the focus). */
async function scan(page: Page, code: string): Promise<KioskCheckInResult> {
  const answered = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.kiosk.checkIn));
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  const res = await answered;
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as KioskCheckInResult;
}

test('self check-in: a kiosk account lands on /kiosk, a scan greets the student by first name, never money', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group meeting right now, a student owing money, the device account (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الفيزياء' });
    const teacher = await create('teacher', { nameAr: 'منى عادل', title: 'ms' });
    const slots: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: cairoTime(-5), end: cairoTime(115) }));
    const group = await create('group', {
      name: GROUP, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const student = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: [student.id], startDate: `${today.slice(0, 7)}-01` });
    const code = String((await owner.get('student', student.id))['code']);
    const session = await owner.one('session', and(['groupId', '=', group.id], ['date', '=', today]), ['id']);
    // a student of another group meeting now, whom the desk marked «بعذر» (a sheet save: that session is taken, not
    // the one above): the kiosk never checks them in
    const otherGroup = await create('group', {
      name: `${GROUP} (ب)`, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const otherSession = await owner.one('session', and(['groupId', '=', otherGroup.id], ['date', '=', today]), ['id']);
    const excused = await create('student', { nameAr: 'نور الدين سامي', gradeId: grade.id });
    await owner.post(API.groups.enroll(otherGroup.id), { studentIds: [excused.id], startDate: `${today.slice(0, 7)}-01` });
    const excusedCode = String((await owner.get('student', excused.id))['code']);
    // (ApiSession has no PUT: the owner's page sends it with a fresh access token)
    await page.evaluate(async ({ url, studentId }) => {
      const auth = (await (await fetch('/api/auth/refresh', { method: 'POST', headers: { 'X-ECMS': '1' } })).json()) as { accessToken: string };
      const r = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.accessToken}` },
        body: JSON.stringify({ marks: [{ studentId, status: 'excused', mode: 'set' }] }),
      });
      if (!r.ok) throw new Error(`excuse: ${r.status} ${await r.text()}`);
    }, { url: API.attendance.save(otherSession.id), studentId: excused.id });
    const role = (await owner.search<{ key: string; permissions: string[] }>('role', { domain: ['key', '=', 'kiosk'], fields: ['key', 'permissions'], limit: 1 })).records[0]!;
    expect(role.permissions).toEqual(['kiosk:checkin']);
    await owner.post('/api/users', { name: DEVICE.name, phone: DEVICE.phone, password: DEVICE.password, roleIds: [role.id] });
    return { studentId: student.id, code, sessionId: session.id, excusedCode };
  });

  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors);
  const kiosk = await ctx.newPage();

  await test.step('1. the device signs in and lands on /kiosk; «/» and other pages send it back', async () => {
    await signInDevice(kiosk, center.url);
    await expect(kiosk.getByTestId(TID.kiosk.page)).toBeVisible();
    await expect(kiosk.getByTestId(TID.kiosk.prompt)).toContainText('امسح بطاقتك');
    await expect(kiosk.getByTestId(TID.kiosk.input)).toBeFocused();
    for (const path of ['/', '/m/student', '/pos', '/attendance']) {
      await kiosk.goto(`${center.url}${path}`);
      await expect(kiosk).toHaveURL(/\/kiosk$/);
      await expect(kiosk.getByTestId(TID.kiosk.page)).toBeVisible();
    }
    await expect(kiosk.getByTestId(TID.shell.sidebar)).toHaveCount(0);
  });

  await test.step('2. a scan: «أهلًا عبد الرحمن — تم تسجيل حضورك: …», no money; checked in, the session not taken', async () => {
    await expect(kiosk.getByTestId(TID.kiosk.input)).toBeFocused();
    const r = await scan(kiosk, setup.code);
    expect(r).toMatchObject({ ok: true, result: 'checked_in', firstName: 'عبد الرحمن', groupName: GROUP, status: 'present' });
    // full screen by default: the first scan (a key) is the gesture the browser needs
    await expect.poll(() => kiosk.evaluate(() => !!document.fullscreenElement)).toBe(true);
    const result = kiosk.getByTestId(TID.kiosk.result);
    await expect(result).toHaveAttribute('data-kind', 'ok');
    await expect(kiosk.getByTestId(TID.kiosk.greeting)).toHaveText('أهلًا عبد الرحمن');
    await expect(kiosk.getByTestId(TID.kiosk.session)).toContainText(GROUP);
    await expect(kiosk.getByTestId(TID.kiosk.session)).toContainText('تم تسجيل حضورك');
    // never money, never the code
    const text = await kiosk.locator('body').innerText();
    expect(text).not.toMatch(/ج\.م|جنيه|EGP|المستحق|الرصيد/);
    expect(text).not.toContain(setup.code);
    expect(await kiosk.getByTestId(TID.kiosk.input).inputValue()).toBe('');

    const sheet = await owner.getJson<AttendanceSheet>(API.attendance.sheet(setup.sessionId));
    expect(sheet.rows.find((x) => x.studentId === setup.studentId)?.status).toBe('present');
    expect((await owner.get('session', setup.sessionId))['state']).toBe('scheduled');
  });

  await test.step('3. the same card again: «تم تسجيل حضورك مسبقًا»; an unknown card: «راجع الاستقبال»', async () => {
    await kiosk.waitForTimeout(3100); // a double read within 3 s is ignored
    const again = await scan(kiosk, setup.code);
    expect(again).toMatchObject({ ok: true, result: 'already' });
    await expect(kiosk.getByTestId(TID.kiosk.result)).toHaveAttribute('data-kind', 'already');
    await expect(kiosk.getByTestId(TID.kiosk.session)).toHaveText('تم تسجيل حضورك مسبقًا');

    await kiosk.waitForTimeout(3100);
    const excused = await scan(kiosk, setup.excusedCode);
    expect(excused).toEqual({ ok: false, reason: 'excused' });
    await expect(kiosk.getByTestId(TID.kiosk.result)).toHaveAttribute('data-kind', 'excused');
    await expect(kiosk.getByTestId(TID.kiosk.result)).toContainText('راجع الاستقبال');
    await expect(kiosk.getByTestId(TID.kiosk.reason)).toHaveText('سُجِّل لك عذر في هذه الحصة.');

    const unknown = await scan(kiosk, 'ST99999');
    expect(unknown).toEqual({ ok: false, reason: 'not_found' });
    await expect(kiosk.getByTestId(TID.kiosk.result)).toHaveAttribute('data-kind', 'not_found');
    await expect(kiosk.getByTestId(TID.kiosk.result)).toContainText('راجع الاستقبال');
  });

  await test.step('4. back to «امسح بطاقتك» on its own', async () => {
    await expect(kiosk.getByTestId(TID.kiosk.prompt)).toBeVisible({ timeout: 6_000 });
    await expect(kiosk.getByTestId(TID.kiosk.result)).toHaveCount(0);
  });

  await test.step('5. holding the logo for 3 s → the confirmation → signed out', async () => {
    const logo = kiosk.getByTestId(TID.kiosk.logo);
    const box = (await logo.boundingBox())!;
    await kiosk.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await kiosk.mouse.down();
    await kiosk.waitForTimeout(1500);
    await kiosk.mouse.up(); // too short: nothing
    await expect(kiosk.getByRole('dialog')).toHaveCount(0);
    await kiosk.mouse.down();
    await expect(kiosk.getByRole('dialog')).toBeVisible({ timeout: 5_000 });
    await kiosk.mouse.up();
    await expect(kiosk.getByRole('dialog')).toContainText('هل تريد الخروج من جهاز الحضور الذاتي؟');
    await kiosk.getByTestId(TID.kiosk.exitConfirm).click();
    await expect(kiosk).toHaveURL(/\/login/);
  });

  await ctx.close();
  expect(errors, errors.join('\n')).toEqual([]);
});
