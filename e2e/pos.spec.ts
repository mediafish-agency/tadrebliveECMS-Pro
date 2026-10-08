/**
 * The reception screen «شاشة الاستقبال» (/pos), on a fresh center whose group meets right now (API setup):
 *   1. a scan typed fast with Enter (no field focused: the page's ScanRouter catches it) opens the student's card;
 *   2. an amount on the keypad → «تحصيل وطباعة» → exactly one (stubbed) window.print, with the receipt in the page's
 *      print slot under print media; a second tap sends nothing;
 *   3. check-in (present; the session is NOT marked taken), the present → late switch, the recitation mark, the exam
 *      score, then «ملخص اليوم» and its closing slip (a second print);
 *   4. a scan from a PC left on the Arabic layout (synthetic KeyS / KeyT + Shift events typing «ٍلإ…») still finds the
 *      student;
 *   5. regression: a check-in at the reception after a sheet was opened survives «الباقون غائبون» on that sheet;
 *   6. a teacher (teacher-limited) gets no «تحصيل» tab, no dues and no «ملخص اليوم»;
 *   7. no console errors.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4303 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/pos.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, and, cairoToday, type AttendanceSheet, type CheckInResponse, type CollectPaymentResponse, type CreateExamsResponse,
  type ExamSheet, type PosLookupResponse, type RecordData, type SaveAttendanceResponse, type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, escapeRe, pathIs } from './helpers/ui.js';

const GROUP = 'رياضيات الآن';
const STUDENTS = { a: 'يوسف أحمد كامل', b: 'مريم سامي فؤاد' };
const TEACHER = { name: 'سامح فؤاد', phone: '01123456783', password: 'Teacher#2026x' };
const EXAM = 'اختبار الأسبوع';
const OTHER_GROUP = 'رياضيات منى';

/** a request this spec aborts on purpose: the browser logs its failure */
let abortedOnPurpose = false;

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (abortedOnPurpose && /ERR_FAILED|Failed to load resource/.test(m.text())) return;
    into.push(`${m.page()?.url()}: ${m.text()}`);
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

/** A money figure as shown → its number. */
const amountOf = (text: string): number => {
  const latin = bidiFree(text).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[٬,]/g, '').replace('٫', '.');
  const m = latin.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

const prints = (page: Page) => page.evaluate(() => (window as unknown as { __prints: number }).__prints);

/** A scanner: the code typed fast, then Enter, with no text field focused (the page itself catches it). */
async function scan(page: Page, code: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
}

/** The card of `name` is on screen (a lookup answered). */
async function expectCard(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId(TID.pos.card)).toBeVisible();
  await expect(page.getByTestId(TID.pos.cardName)).toContainText(name);
}

test('reception screen: scan, collect and print once, check-in, marks, exam, summary, Arabic layout, teacher', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  // every print is counted instead of opening a print dialog (the receipt and the slip print themselves)
  await page.context().addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a monthly group meeting right now, two students, an exam today, a teacher user (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الرياضيات' });
    const teacher = await create('teacher', { nameAr: TEACHER.name, title: 'mr' });
    // started five minutes ago: a check-in now is «حاضر» (late only after start + 15 min)
    const slots: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: cairoTime(-5), end: cairoTime(115) }));
    const group = await create('group', {
      name: GROUP, subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const student = async (nameAr: string) => {
      const s = await create('student', { nameAr, gradeId: grade.id });
      await owner.post(API.groups.enroll(group.id), { studentIds: [s.id], startDate: `${today.slice(0, 7)}-01` });
      return { id: s.id, code: String((await owner.get('student', s.id))['code']) };
    };
    const a = await student(STUDENTS.a);
    const b = await student(STUDENTS.b);
    const session = await owner.one('session', and(['groupId', '=', group.id], ['date', '=', today]), ['id']);
    // another teacher's group at the same time, nobody enrolled: the guest path
    const otherTeacher = await create('teacher', { nameAr: 'منى عادل', title: 'ms' });
    const other = await create('group', {
      name: OTHER_GROUP, subjectId: subject.id, teacherId: otherTeacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: today, schedule: slots,
    });
    const otherSession = await owner.one('session', and(['groupId', '=', other.id], ['date', '=', today]), ['id']);
    const exam = await owner.post<CreateExamsResponse>(API.exams.create, { groupIds: [group.id], title: EXAM, examDate: today, maxScore: 20 });
    const role = (await owner.search<{ key: string }>('role', { domain: ['key', '=', 'teacher'], fields: ['key'], limit: 1 })).records[0]!;
    await owner.post('/api/users', { name: TEACHER.name, phone: TEACHER.phone, password: TEACHER.password, roleIds: [role.id], teacherId: teacher.id });
    return { a, b, sessionId: session.id, examId: exam.exams[0]!.id, otherSessionId: otherSession.id };
  });

  await test.step('1. a fast typed scan + Enter opens the card, the amount due prefilled', async () => {
    await page.goto(`${center.url}/pos`);
    await expect(page.getByTestId(TID.pos.page)).toBeVisible();
    await expect(page.getByTestId(TID.pos.scan)).not.toBeFocused();
    const looked = page.waitForResponse((r) => pathIs(r.url(), API.pos.lookup));
    await scan(page, setup.a.code);
    const res = await looked;
    expect(res.ok()).toBe(true);
    expect(new URL(res.url()).searchParams.get('q')).toBe(setup.a.code);
    expect(((await res.json()) as PosLookupResponse).matchedBy).toBe('code');
    await expectCard(page, STUDENTS.a);
    await expect(page.getByTestId(TID.pos.cardCode)).toHaveText(setup.a.code);
    // full screen by default (device setting «ملء الشاشة تلقائيًا»): the first scan is the gesture the browser needs
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect.poll(async () => amountOf(await page.getByTestId(TID.pos.due).innerText())).toBe(300);
    await expect.poll(async () => amountOf(await page.getByTestId(TID.pos.amount).innerText())).toBe(300);
  });

  const receiptNo = await test.step('2. keypad 150 → «تحصيل وطباعة» → one payment, exactly one print, the receipt on paper', async () => {
    const keypad = page.getByTestId(TID.pos.keypad);
    for (let i = 0; i < 3; i++) await keypad.locator('[data-key="back"]').click();
    for (const k of ['1', '5', '0']) await keypad.locator(`[data-key="${k}"]`).click();
    await expect.poll(async () => amountOf(await page.getByTestId(TID.pos.amount).innerText())).toBe(150);
    await expect(page.getByTestId(TID.pos.method('cash'))).toHaveAttribute('aria-checked', 'true');

    let posts = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && pathIs(r.url(), API.billing.collect)) posts++;
    });
    // Enter on the focused button never collects (only a tap does)
    await page.getByTestId(TID.pos.collect).focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    expect(posts).toBe(0);
    expect(await prints(page)).toBe(0);
    const paid = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.billing.collect));
    await page.getByTestId(TID.pos.collect).click();
    // a double tap sends one payment
    await page.getByTestId(TID.pos.collect).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    const res = await paid;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().headers()['idempotency-key']).toBeTruthy();
    const body = (await res.json()) as CollectPaymentResponse;
    expect(res.request().postDataJSON()).toMatchObject({ studentId: setup.a.id, amount: 150, method: 'cash' });

    await expect.poll(() => prints(page)).toBe(1);
    // the receipt is in the print slot: visible on paper only
    const slot = page.getByTestId(TID.pos.printSlot);
    await page.emulateMedia({ media: 'print' });
    await expect(slot.getByTestId(TID.payment.receiptDoc)).toBeVisible();
    await expect(slot).toContainText(body.receiptNo);
    await expect(page.getByTestId(TID.pos.page)).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    await expect(slot.getByTestId(TID.payment.receiptDoc)).toHaveCount(0);

    await expect(page.getByTestId(TID.pos.collected)).toContainText(body.receiptNo);
    await expect(page.getByTestId(TID.pos.collect)).toBeDisabled();
    // the card was fetched again: 150 still due
    await expect.poll(async () => amountOf(await page.getByTestId(TID.pos.due).innerText())).toBe(150);
    await page.waitForTimeout(1000);
    expect(await prints(page)).toBe(1);
    expect(posts).toBe(1);
    return body.receiptNo;
  });

  const second = await test.step('2b. after a payment the first key starts a new amount (5, never «1505»); a payment lost on the way keeps its key', async () => {
    const keypad = page.getByTestId(TID.pos.keypad);
    await keypad.locator('[data-key="5"]').click();
    await expect.poll(async () => amountOf(await page.getByTestId(TID.pos.amount).innerText())).toBe(5);
    await expect(page.getByTestId(TID.pos.collected)).toHaveCount(0);

    // the first attempt never gets an answer (the connection drops): it may have been recorded
    const keys: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && pathIs(r.url(), API.billing.collect)) keys.push(r.headers()['idempotency-key'] ?? '');
    });
    abortedOnPurpose = true;
    await page.route((u) => pathIs(u.toString(), API.billing.collect), (route) => route.abort('failed'), { times: 1 });
    await page.getByTestId(TID.pos.collect).click();
    const notice = page.getByTestId('pos-unconfirmed');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('تعذّر التأكد من تسجيل الدفعة السابقة');
    // the screen is cleared and the card scanned again: the notice stays, and the retry carries the SAME key
    await page.getByTestId(TID.pos.clear).click();
    await expect(page.getByTestId(TID.pos.card)).toHaveCount(0);
    await expect(notice).toContainText(STUDENTS.a);
    abortedOnPurpose = false;
    await scan(page, setup.a.code);
    await expectCard(page, STUDENTS.a);
    await expect(notice).toContainText('تعذّر التأكد من تسجيل الدفعة السابقة');
    for (let i = 0; i < 3; i++) await page.getByTestId(TID.pos.keypad).locator('[data-key="back"]').click();
    await page.getByTestId(TID.pos.keypad).locator('[data-key="5"]').click();
    const paid = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.billing.collect));
    await page.getByTestId(TID.pos.collect).click();
    const res = await paid;
    expect(res.status(), await res.text()).toBe(201);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    await expect(notice).toHaveCount(0);
    await expect.poll(() => prints(page)).toBe(2);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    return ((await res.json()) as CollectPaymentResponse).receiptNo;
  });

  await test.step('3a. check-in → «حاضر»; the session is not marked taken; present → late', async () => {
    await page.getByTestId(TID.pos.tab('attendance')).click();
    const tile = page.getByTestId(TID.pos.session(setup.sessionId));
    await expect(tile).toBeVisible();
    await expect(page.getByTestId(TID.pos.status(setup.sessionId))).toHaveAttribute('data-status', 'none');
    const checked = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.attendance.checkIn(setup.sessionId)));
    await page.getByTestId(TID.pos.checkIn(setup.sessionId)).click();
    const res = await checked;
    expect(res.ok(), await res.text()).toBe(true);
    expect(((await res.json()) as CheckInResponse)).toMatchObject({ result: 'checked_in', status: 'present' });
    await expect(page.getByTestId(TID.pos.status(setup.sessionId))).toHaveAttribute('data-status', 'present');
    await expect(page.getByTestId(TID.pos.message)).toContainText('تم تسجيل الحضور');
    const session = await owner.get('session', setup.sessionId);
    expect(session['state']).toBe('scheduled');

    await page.getByTestId(TID.pos.switchLate(setup.sessionId)).click();
    await expect(page.getByTestId(TID.pos.status(setup.sessionId))).toHaveAttribute('data-status', 'late');
  });

  await test.step('3a\'. another group\'s session: the guest check, its dialog, «إضافة إلى الكشف» → checked in as a guest', async () => {
    await page.getByRole('button', { name: 'حصة مجموعة أخرى' }).click();
    const add = page.getByRole('button', { name: 'إضافة وتسجيل الحضور' });
    await expect(add).toHaveCount(1);
    await expect(page.locator('.other-list')).toContainText(OTHER_GROUP);
    const checked = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.attendance.checkIn(setup.otherSessionId))
      && !!(r.request().postDataJSON() as { guestConfirmed?: boolean }).guestConfirmed);
    await add.click();
    const dialog = page.getByTestId(TID.attendance.guestDialog);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId(TID.attendance.guestWarning('not_enrolled'))).toBeVisible();
    await page.getByTestId(TID.attendance.guestConfirm).click();
    const res = await checked;
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()) as CheckInResponse).toMatchObject({ result: 'checked_in', guest: true });
    await expect(page.getByTestId(TID.pos.message)).toContainText('تمت الإضافة إلى الكشف');
    const sheet = await owner.getJson<AttendanceSheet>(API.attendance.sheet(setup.otherSessionId));
    expect(sheet.rows.find((r) => r.studentId === setup.a.id)).toMatchObject({ guest: true, status: 'present' });
  });

  await test.step('3b. «التسميع والواجب»: the recitation mark (PATCH, the status untouched)', async () => {
    await page.getByTestId(TID.pos.tab('marks')).click();
    await page.getByTestId(TID.pos.score(setup.sessionId, 'recitation')).fill('8');
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && pathIs(r.url(), API.attendance.studentMarks(setup.sessionId, setup.a.id)));
    await page.getByTestId(TID.pos.scoreSave(setup.sessionId)).click();
    const res = await saved;
    expect(res.ok(), await res.text()).toBe(true);
    expect(res.request().postDataJSON()).toEqual({ recitation: 8 });
    await expect(page.getByTestId(TID.pos.message)).toContainText('تم حفظ الدرجات');
    const sheet = await owner.getJson<AttendanceSheet>(API.attendance.sheet(setup.sessionId));
    expect(sheet.rows.find((r) => r.studentId === setup.a.id)).toMatchObject({ status: 'late', recitationScore: 8 });
  });

  await test.step('3c. «الاختبارات»: one row, the score only (no note sent)', async () => {
    await page.getByTestId(TID.pos.tab('exams')).click();
    await expect(page.getByTestId(TID.pos.exam(setup.examId))).toContainText(EXAM);
    await page.getByTestId(TID.pos.examScore(setup.examId)).fill('18');
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.exams.results(setup.examId)));
    await page.getByTestId(TID.pos.examSave(setup.examId)).click();
    const res = await saved;
    expect(res.ok(), await res.text()).toBe(true);
    expect(res.request().postDataJSON()).toEqual({ results: [{ studentId: setup.a.id, score: 18, absent: false }] });
    const exam = await owner.getJson<ExamSheet>(API.exams.sheet(setup.examId));
    expect(exam.rows.find((r) => r.studentId === setup.a.id)).toMatchObject({ score: 18, absent: false });
  });

  await test.step('3d. «ملخص اليوم»: the day\'s net, the receipt line; «طباعة» prints the slip', async () => {
    await page.getByTestId(TID.pos.summary).click();
    const dialog = page.getByTestId(TID.pos.summaryDialog);
    await expect(dialog).toBeVisible();
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.pos.summaryNet).innerText())).toBe(155);
    await expect(dialog.getByTestId(TID.pos.summaryMethod('cash'))).toBeVisible();
    await expect(dialog).toContainText(receiptNo);
    await expect(dialog).toContainText(second);
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await dialog.getByTestId(TID.pos.summaryPrint).click();
    await expect.poll(() => prints(page)).toBe(3);
    // full screen is left while printing (a full-screen element prints one screen's height only)
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await page.emulateMedia({ media: 'print' });
    const slot = page.getByTestId(TID.pos.printSlot);
    await expect(slot.locator('ecms-cashier-slip')).toBeVisible();
    await expect(slot).toContainText(receiptNo);
    await expect(page.getByRole('dialog')).toBeHidden(); // tui-popups never prints
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: 'screen' });
    // …and comes back once the print is done
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('3e. a scan while a score box has the focus is still a scan; the box keeps its text', async () => {
    await page.getByTestId(TID.pos.tab('marks')).click();
    const box = page.getByTestId(TID.pos.score(setup.sessionId, 'homework'));
    await box.fill('7');
    const looked = page.waitForResponse((r) => pathIs(r.url(), API.pos.lookup));
    await page.keyboard.type(setup.b.code);
    await page.keyboard.press('Enter');
    const res = await looked;
    expect(new URL(res.url()).searchParams.get('q')).toBe(setup.b.code);
    await expectCard(page, STUDENTS.b);
    // back to A: nothing was saved from that box
    await scan(page, setup.a.code);
    await expectCard(page, STUDENTS.a);
    const sheet = await owner.getJson<AttendanceSheet>(API.attendance.sheet(setup.sessionId));
    expect(sheet.rows.find((r) => r.studentId === setup.a.id)?.homeworkScore ?? null).toBeNull();
  });

  await test.step('4. a scan from a PC on the Arabic layout (Shift+S «ٍ», Shift+T «لإ») finds the student by the key codes', async () => {
    await page.getByTestId(TID.pos.clear).click();
    await expect(page.getByTestId(TID.pos.card)).toHaveCount(0);
    const looked = page.waitForResponse((r) => pathIs(r.url(), API.pos.lookup));
    await page.evaluate((code) => {
      const ARABIC: Record<string, string> = { S: 'ٍ', T: 'لإ' };
      (document.activeElement as HTMLElement | null)?.blur?.();
      const fire = (key: string, codeName: string, shiftKey: boolean) =>
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code: codeName, shiftKey, bubbles: true, cancelable: true }));
      for (const ch of code) {
        if (/[A-Z]/.test(ch)) {
          fire('Shift', 'ShiftLeft', true);
          fire(ARABIC[ch] ?? ch, `Key${ch}`, true);
        } else fire(ch, `Digit${ch}`, false);
      }
      fire('Enter', 'Enter', false);
    }, setup.b.code);
    const res = await looked;
    expect(new URL(res.url()).searchParams.get('q')).toBe(setup.b.code);
    await expectCard(page, STUDENTS.b);
  });

  await test.step('4b. «إعدادات الجهاز»: paper, beep and idle time are kept on this device (localStorage)', async () => {
    await page.getByTestId(TID.pos.settings).click();
    const dialog = page.getByTestId(TID.pos.terminal.dialog);
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(TID.pos.terminal.paper).locator('[data-value="80mm"]').click();
    await dialog.getByTestId(TID.pos.terminal.beep).click();
    await dialog.getByTestId(TID.pos.terminal.idle).fill('120');
    await dialog.getByTestId(TID.pos.terminal.save).click();
    await expect(dialog).toBeHidden();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('ecms.pos.terminal') ?? 'null'));
    expect(stored).toMatchObject({ paper: '80mm', beep: false, autoPrint: true, idleSec: 120, autoClearSec: 8, scanGapMs: 60 });
    await page.reload();
    await expect(page.getByTestId(TID.pos.page)).toBeVisible();
    await page.getByTestId(TID.pos.settings).click();
    await expect(page.getByTestId(TID.pos.terminal.idle)).toHaveValue('120');
    await expect(page.getByTestId(TID.pos.terminal.beep)).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(TID.pos.terminal.dialog)).toBeHidden();
    // back to the student for the next step
    await scan(page, setup.b.code);
    await expect(page.getByTestId(TID.pos.card)).toBeVisible();
  });

  await test.step('5. regression: a POS check-in after the sheet was opened survives «الباقون غائبون» there', async () => {
    const sheetPage = await page.context().newPage();
    await sheetPage.goto(`${center.url}/attendance/${setup.sessionId}`);
    await expect(sheetPage.getByTestId(TID.attendance.row(setup.b.id))).toBeVisible();
    await expect(sheetPage.getByTestId(TID.attendance.row(setup.b.id))).not.toHaveAttribute('data-status', /present|late/);

    // the reception checks B in (the sheet above is now stale)
    await page.getByTestId(TID.pos.tab('attendance')).click();
    const checked = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.attendance.checkIn(setup.sessionId)));
    await page.getByTestId(TID.pos.checkIn(setup.sessionId)).click();
    expect((await checked).ok()).toBe(true);

    const saved = sheetPage.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.attendance.save(setup.sessionId)));
    await sheetPage.getByTestId(TID.attendance.restAbsent).click();
    const res = await saved;
    expect(res.ok(), await res.text()).toBe(true);
    const sent = res.request().postDataJSON() as { marks: { studentId: number; mode?: string; note?: unknown }[] };
    expect(sent.marks).toEqual([{ studentId: setup.b.id, status: 'absent', mode: 'ifUnmarked' }]);
    const answer = (await res.json()) as SaveAttendanceResponse;
    expect(answer.kept).toEqual([expect.objectContaining({ studentId: setup.b.id, status: 'present' })]);
    await expect(sheetPage.getByTestId(TID.attendance.row(setup.b.id))).toHaveAttribute('data-status', 'present');
    const sheet = await owner.getJson<AttendanceSheet>(API.attendance.sheet(setup.sessionId));
    expect(sheet.rows.find((r) => r.studentId === setup.b.id)?.status).toBe('present');
    await sheetPage.close();
  });

  await test.step('6. a teacher: attendance and marks, but no «تحصيل», no dues, no «ملخص اليوم»', async () => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    watchErrors(ctx, errors);
    const t = await ctx.newPage();
    await loginAs(t, center.url, TEACHER.phone, TEACHER.password);
    // no money anywhere in the app (the API answers 403 to a teacher on every money endpoint: none is ever called)
    await expect(t.getByTestId(TID.dashboard.kpi('activeStudents'))).toBeVisible();
    await expect(t.getByTestId(TID.dashboard.kpi('collectedMonth'))).toHaveCount(0);
    await expect(t.getByTestId(TID.dashboard.kpi('overdue'))).toHaveCount(0);
    await expect(t.getByTestId(TID.payment.collect)).toHaveCount(0);
    for (const key of ['payment', 'installment', 'refund']) await expect(t.getByTestId(TID.shell.nav(key))).toHaveCount(0);
    await t.goto(`${center.url}/m/student/${setup.a.id}`);
    await expect(t.getByTestId(TID.form.tab('groups'))).toBeVisible();
    await expect(t.getByTestId(TID.form.tab('billing'))).toHaveCount(0);
    await t.goto(`${center.url}/pos`);
    await expect(t.getByTestId(TID.pos.page)).toBeVisible();
    await scan(t, setup.a.code);
    await expectCard(t, STUDENTS.a);
    await expect(t.getByTestId(TID.pos.tab('attendance'))).toBeVisible();
    await expect(t.getByTestId(TID.pos.tab('collect'))).toHaveCount(0);
    await expect(t.getByTestId(TID.pos.due)).toHaveCount(0);
    await expect(t.getByTestId(TID.pos.summary)).toHaveCount(0);
    await expect(t.getByTestId(TID.pos.keypad)).toHaveCount(0);
    await ctx.close();
  });

  await test.step('7. «شاشة الاستقبال» as the home page: the app opens on /pos; «الرجوع إلى النظام» stays on the dashboard', async () => {
    await owner.patch(API.settings.me, { home: '/pos' });
    await page.goto(`${center.url}/`);
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.getByTestId(TID.pos.page)).toBeVisible();
    await page.getByTestId(TID.pos.back).click();
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(new RegExp(`^${escapeRe(center.url)}/?$`));
    // the menu item leads back
    const item = page.getByTestId(TID.shell.nav('pos')).filter({ visible: true }).first();
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(/\/pos$/);
  });

  await test.step('8. the app opened on /pos itself (the kiosk shortcut): the first «الرجوع إلى النظام» lands on the dashboard', async () => {
    await page.goto(`${center.url}/pos`);
    await expect(page.getByTestId(TID.pos.page)).toBeVisible();
    await page.getByTestId(TID.pos.back).click();
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(new RegExp(`^${escapeRe(center.url)}/?$`));
    // the rest of the app is never left in full screen
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  });

  expect(errors, errors.join('\n')).toEqual([]);
});
