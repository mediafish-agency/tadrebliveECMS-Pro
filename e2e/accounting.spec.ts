/**
 * «الحسابات» ACC-1 at the reception and in the back office (docs/ACCOUNTING.md §5, §6, §11 example 10), on a fresh center
 * (API setup: a group, an enrolled student with this month's charge due, a secretary user):
 *   1. the secretary opens a shift at /pos with a float of 500 («وردية الصندوق»);
 *   2. collects 1,200 in cash for the student (one receipt, printed; it belongs to the shift);
 *   3. «إيرادات ومصروفات أخرى» → «مصروف» of 150 (under the limit): posted at once, its voucher;
 *   4. another «مصروف» of 800 (over the limit, she may not approve): the notice before sending, then «في انتظار الاعتماد»;
 *   5. the owner approves it on its record page in the back office;
 *   6. «إيراد متنوع» of 50; 7. «سحب نقدية» of 400 to the main treasury;
 *   8. «إغلاق الوردية»: expected 400 (500 + 1,200 − 150 − 800 + 50 − 400), counted 390 → a shortage of 10 with its reason →
 *      the shift report (printed, «ملخص اليوم» shows it);
 *   9. the owner's reports: the trial balance balanced, the daily cash lists the shift with its −10, the income statement
 *      shows the expenses and the other income, the Excel export downloads; the reconciliation is all green; no console
 *      errors in either window.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4490 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/accounting.spec.ts
 */
import { expect, test, type BrowserContext, type Page, type Response } from '@playwright/test';
import {
  API, TID, cairoToday,
  type AccOptions, type AccReconciliation, type CashDocResponse, type CollectPaymentResponse, type RecordData, type ScheduleSlot, type ShiftDto, type ShiftReport,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, pathIs } from './helpers/ui.js';

const STUDENT = 'كريم حسن عبد الله';
const SECRETARY = { name: 'منى السكرتيرة', phone: '01223456781', password: 'Secretary#2026x' };

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** A money figure as shown → its number. */
const amountOf = (text: string): number => {
  const latin = bidiFree(text).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[٬,]/g, '').replace('٫', '.').replace('−', '-');
  const m = latin.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

const prints = (page: Page) => page.evaluate(() => (window as unknown as { __prints: number }).__prints);

async function scan(page: Page, code: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
}

const posted = (page: Page, path: string): Promise<Response> =>
  page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), path));

test('accounting ACC-1: a shift at the reception, expenses with the limit and approval, other income, cash out, a close with a variance, the reports', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, { ...uniqueCenter(), slug: `acc-${Date.now().toString(36)}` });
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group, an enrolled student with this month\'s charge due, a secretary (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الفيزياء' });
    const teacher = await create('teacher', { nameAr: 'هشام رشدي', title: 'mr' });
    const slots: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
    const group = await create('group', {
      name: 'فيزياء الثالث', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const s = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: [s.id], startDate: `${today.slice(0, 7)}-01` });
    const code = String((await owner.get('student', s.id))['code']);
    const role = (await owner.search<{ key: string }>('role', { domain: ['key', '=', 'secretary'], fields: ['key'], limit: 1 })).records[0]!;
    await owner.post('/api/users', { name: SECRETARY.name, phone: SECRETARY.phone, password: SECRETARY.password, roleIds: [role.id] });
    const options = await owner.getJson<AccOptions>(API.acc.options);
    const utilities = options.expenseCategories.find((c) => c.code === '5204')!;
    const maintenance = options.expenseCategories.find((c) => c.code === '5207')!;
    const misc = options.incomeCategories.find((c) => c.code === '410501')!;
    expect([utilities, maintenance, misc].every(Boolean)).toBe(true);
    expect(options.expenseLimit).toBe(500);
    return { studentId: s.id, code, drawerId: options.drawers[0]!.id, utilities: utilities.id, maintenance: maintenance.id, misc: misc.id };
  });

  // the secretary works the desk in her own window
  const desk = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(desk, errors);
  await desk.addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });
  const pos = await desk.newPage();
  const sec = ApiSession.fromLogin(pos, center.url, await loginAs(pos, center.url, SECRETARY.phone, SECRETARY.password));

  const shift = await test.step('1. «فتح وردية» with a float of 500', async () => {
    await pos.goto(`${center.url}/pos`);
    await expect(pos.getByTestId(TID.pos.page)).toBeVisible();
    const chip = pos.getByTestId(TID.pos.shift.chip);
    await expect(chip).toHaveAttribute('data-shift', 'none');
    await chip.click();
    const dialog = pos.getByTestId(TID.pos.shift.openDialog);
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(TID.pos.shift.drawer(setup.drawerId)).click();
    await dialog.getByTestId(TID.pos.shift.float).fill('500');
    const opened = posted(pos, API.acc.openShift);
    await dialog.getByTestId(TID.pos.shift.openConfirm).click();
    const res = await opened;
    expect(res.status(), await res.text()).toBe(201);
    const s = (await res.json()) as ShiftDto;
    expect(s).toMatchObject({ state: 'open', openingFloat: 500, drawerId: setup.drawerId });
    await expect(chip).toHaveAttribute('data-shift', 'open');
    await expect(chip).toContainText(s.shiftNo);
    return s;
  });

  const receipt = await test.step('2. collect 1,200 in cash: one receipt, printed, in the shift', async () => {
    await scan(pos, setup.code);
    await expect(pos.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
    const keypad = pos.getByTestId(TID.pos.keypad);
    for (let i = 0; i < 5; i++) await keypad.locator('[data-key="back"]').click();
    for (const k of ['1', '2', '0', '0']) await keypad.locator(`[data-key="${k}"]`).click();
    await expect.poll(async () => amountOf(await pos.getByTestId(TID.pos.amount).innerText())).toBe(1200);
    await expect(pos.getByTestId(TID.pos.method('cash'))).toHaveAttribute('aria-checked', 'true');
    const paid = posted(pos, API.billing.collect);
    await pos.getByTestId(TID.pos.collect).click();
    const res = await paid;
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as CollectPaymentResponse;
    await expect.poll(() => prints(pos)).toBeGreaterThanOrEqual(1);
    await expect(pos.getByTestId(TID.pos.collected)).toContainText(body.receiptNo);
    const report = await sec.getJson<ShiftReport>(API.acc.shiftReport(shift.id));
    expect(report.cash).toMatchObject({ receipts: 1200, expected: 1700 });
    return body;
  });

  /** One document from the «إيرادات ومصروفات أخرى» panel; returns the API's answer. */
  async function cashDoc(action: 'income' | 'expense' | 'in' | 'out', o: { category?: number; amount: number; party?: string; note?: string; approval?: boolean }): Promise<CashDocResponse> {
    const dialog = pos.getByTestId(TID.pos.cash.dialog);
    if (!(await dialog.isVisible())) {
      await pos.getByTestId(TID.pos.cash.button).click();
      await expect(dialog).toBeVisible();
    } else if (await dialog.getByTestId(TID.pos.cash.another).isVisible()) {
      await dialog.getByTestId(TID.pos.cash.another).click();
    }
    await dialog.getByTestId(TID.pos.cash.action(action)).click();
    if (o.category) await dialog.getByTestId(TID.pos.cash.categoryOption(o.category)).click();
    if (action === 'out' || action === 'in') await dialog.getByTestId(TID.pos.cash.side('main')).click();
    await dialog.getByTestId(TID.pos.cash.amount).fill(String(o.amount));
    if (o.party) await dialog.getByTestId(TID.pos.cash.party).fill(o.party);
    if (o.note) await dialog.getByTestId(TID.pos.cash.note).fill(o.note);
    if (o.approval) await expect(dialog.getByTestId(TID.pos.cash.approval)).toBeVisible();
    else await expect(dialog.getByTestId(TID.pos.cash.approval)).toHaveCount(0);
    const path = action === 'expense' ? API.acc.expenses : action === 'income' ? API.acc.income : API.acc.transfers;
    const sent = posted(pos, path);
    await dialog.getByTestId(TID.pos.cash.submit).click();
    const res = await sent;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().headers()['idempotency-key']).toBeTruthy();
    const body = (await res.json()) as CashDocResponse;
    await expect(dialog.getByTestId(TID.pos.cash.result)).toContainText(body.no);
    await expect(dialog.getByTestId(TID.pos.cash.state)).toHaveAttribute('data-state', body.state);
    return body;
  }

  const small = await test.step('3. «مصروف» of 150 (under the limit): posted at once, its voucher printed', async () => {
    const before = await prints(pos);
    const doc = await cashDoc('expense', { category: setup.utilities, amount: 150, party: 'شركة الكهرباء' });
    expect(doc).toMatchObject({ state: 'posted', amount: 150 });
    expect(doc.no).toMatch(/^EX-\d{4}-\d{6}$/);
    expect(doc.entryId).toBeTruthy();
    await pos.getByTestId(TID.pos.cash.print).click();
    await expect.poll(() => prints(pos)).toBeGreaterThan(before);
    return doc;
  });

  const big = await test.step('4. «مصروف» of 800 (over the limit): told first, then «في انتظار الاعتماد»', async () => {
    const doc = await cashDoc('expense', { category: setup.maintenance, amount: 800, party: 'فني التكييف', approval: true });
    expect(doc).toMatchObject({ state: 'pending', amount: 800, entryId: null });
    await expect(pos.getByTestId(TID.pos.cash.state)).toContainText('في انتظار الاعتماد');
    return doc;
  });

  await test.step('5. the owner approves it on its record page', async () => {
    await page.goto(`${center.url}/m/expense/${big.id}`);
    const panel = page.getByTestId(TID.acc.docPanel);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId(TID.acc.docState)).toContainText('في انتظار الاعتماد');
    const approved = posted(page, API.acc.approveExpense(big.id));
    await panel.getByTestId(TID.acc.docApprove).click();
    const res = await approved;
    expect(res.status(), await res.text()).toBe(200);
    expect(((await res.json()) as CashDocResponse).state).toBe('posted');
    // posted: the pending notice and «اعتماد» are gone
    await expect(panel.getByTestId(TID.acc.docState)).toHaveCount(0);
    await expect(panel.getByTestId(TID.acc.docApprove)).toHaveCount(0);
  });

  await test.step('6–7. «إيراد متنوع» of 50, «سحب نقدية» of 400 to the main treasury', async () => {
    const oi = await cashDoc('income', { category: setup.misc, amount: 50, party: 'تصوير مستندات' });
    expect(oi.no).toMatch(/^OI-\d{4}-\d{6}$/);
    const out = await cashDoc('out', { amount: 400, note: 'توريد للخزينة' });
    expect(out.no).toMatch(/^CT-\d{4}-\d{6}$/);
    await pos.keyboard.press('Escape');
    await expect(pos.getByTestId(TID.pos.cash.dialog)).toHaveCount(0);
  });

  const closed = await test.step('8. «إغلاق الوردية»: expected 400, counted 390 → short 10 with a reason → the report', async () => {
    const chip = pos.getByTestId(TID.pos.shift.chip);
    await expect.poll(async () => amountOf(await chip.locator('small').innerText())).toBe(400);
    await chip.click();
    const dialog = pos.getByTestId(TID.pos.shift.closeDialog);
    await expect(dialog).toBeVisible();
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.pos.shift.expected).innerText())).toBe(400);
    await dialog.getByTestId(TID.pos.shift.counted).fill('390');
    await expect(dialog.getByTestId(TID.pos.shift.variance)).toHaveAttribute('data-value', '-10');
    await expect(dialog.getByTestId(TID.pos.shift.closeConfirm)).toBeDisabled();
    await dialog.getByTestId(TID.pos.shift.reason).fill('عملة معدنية ناقصة');
    const before = await prints(pos);
    const done = posted(pos, API.acc.closeShift(shift.id));
    await dialog.getByTestId(TID.pos.shift.closeConfirm).click();
    const res = await done;
    expect(res.status(), await res.text()).toBe(200);
    const report = (await res.json()) as ShiftReport;
    expect(report.shift).toMatchObject({ state: 'closed', expected: 400, counted: 390, variance: -10, pendingExpenses: 0 });
    expect(report.cash).toMatchObject({ openingFloat: 500, receipts: 1200, expenses: 950, otherIncome: 50, cashOut: 400 });
    expect(report.lines.map((l) => l.no)).toEqual(expect.arrayContaining([receipt.receiptNo, small.no, big.no]));
    await expect.poll(() => prints(pos)).toBeGreaterThan(before);
    await expect(chip).not.toHaveAttribute('data-shift', 'open');
    // «ملخص اليوم» is the shift report while she had a shift today
    await pos.getByTestId(TID.pos.summary).click();
    const summary = pos.getByTestId(TID.pos.shift.report);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(shift.shiftNo);
    await expect(summary).toContainText(big.no);
    await pos.keyboard.press('Escape');
    return report;
  });

  await test.step('9. the reports: balanced, the daily cash with the shift\'s −10, the income statement, Excel; reconciled; no console errors', async () => {
    await page.goto(`${center.url}/accounting/reports?kind=trial-balance`);
    await expect(page.getByTestId(TID.acc.reports)).toBeVisible();
    await expect(page.getByTestId(TID.acc.reportBalanced)).toHaveClass(/ok/);
    const download = page.waitForEvent('download');
    await page.getByTestId(TID.acc.reportExport).click();
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);

    await page.getByTestId(TID.acc.reportTab('daily-cash')).click();
    const row = page.getByTestId(TID.acc.reportRow(0));
    await expect(row).toContainText(shift.shiftNo);
    await expect(row).toContainText(SECRETARY.name);

    await page.getByTestId(TID.acc.reportTab('income-statement')).click();
    const body = page.getByTestId(TID.acc.reports);
    await expect(body).toContainText('كهرباء ومياه وإنترنت');
    await expect(body).toContainText('صيانة');
    await expect(body).toContainText('إيرادات متنوعة أخرى');
    await expect(page.getByTestId(TID.acc.reportNet)).toBeVisible();

    const rec = await owner.getJson<AccReconciliation>(API.acc.report('reconciliation'));
    expect(rec.checks.filter((c) => !c.ok)).toEqual([]);
    const daily = await owner.getJson<{ shifts: { shift: ShiftDto }[] }>(`${API.acc.report('daily-cash')}?date=${today}`);
    expect(daily.shifts.find((s) => s.shift.id === shift.id)?.shift.variance).toBe(closed.shift.variance);
    expect(errors).toEqual([]);
  });

  await desk.close();
});
