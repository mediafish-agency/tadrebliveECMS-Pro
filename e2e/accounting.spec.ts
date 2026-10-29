/**
 * «الحسابات» ACC-1 at the reception and in the back office (docs/ACCOUNTING.md §5, §6, §10, §11 example 10), on a fresh
 * center (API setup: a group, an enrolled student with this month's charge due, a secretary user, a back-office receipt):
 *   0. the go-live step: the center is put back to «before accounting» (its acc_settings, SQL on its database) → the
 *      reception shows «لم تبدأ الحسابات بعد» and no shift chip; the backfill CLI posts the history (stage `opening`); the
 *      owner enters the real balance of «الخزينة الرئيسية» (100 less than the books) on «إعدادات الحسابات» → the difference
 *      to «جاري المالك» shown, confirmed → live: the reception shows the shift chip;
 *   1. the secretary opens a shift at /pos with the drawer's float (0, no gap) and tops it up with «إيداع نقدية» 500;
 *   2. collects 1,200 in cash for the student (one receipt, printed; it belongs to the shift);
 *   3. «مصروف» of 150 (under the limit): posted at once, its voucher;
 *   4. «مصروف» of 900 (150 + 900 over the 1,000 limit of the shift): the notice, then «في انتظار الاعتماد» — its cash left now;
 *   5. the owner approves it on its record page;
 *   6. «إيراد متنوع» of 50; 7. «سحب نقدية» of 400 to the main treasury;
 *   8. «إغلاق الوردية»: expected 300 (0 + 500 + 1,200 − 150 − 900 + 50 − 400), counted 290 → short 10 with its reason → the report;
 *   9. a rejected expense after the next shift opened: shift 2 opens with what the drawer holds (290, no reason), «إيداع
 *      نقدية» 1,500, a pending «مصروف» of 1,100, closed at 690; shift 3 opens; the owner rejects it in the back office (no
 *      «عادت النقدية») → void, and the secretary's advance «عُهد وسلف» holds 1,100; shift 2's report and shift 3's cash unchanged;
 *  10. a void after the close: a receipt of 200 in shift 3, shift 3 closed, shift 4 opened; the owner voids it in the back
 *      office → its cash back from «الخزينة الرئيسية», never the closed shift 3; the owner's own shift at the reception (API,
 *      station `pos`): a receipt of 80, closed, reopened, voided at the reception → into the open shift («other» −80);
 *  11. the reports: the trial balance balanced, Excel, the daily cash, the income statement; «تشغيل المطابقة الآن» → stored,
 *      every check ok; no console errors in either window.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4490 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… E2E_PLATFORM_DB=ecms_platform_… \
 *     npx playwright test e2e/accounting.spec.ts
 * The go-live step runs SQL on the new center's database and the backfill CLI (`apps/api/src/cli/acc-backfill.ts`, through
 * tsx, on the local docker Postgres: DB_* / JWT_SECRET from the environment or the dev defaults).
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page, type Response } from '@playwright/test';
import {
  ACC_STATION_HEADER, ACC_STATION_POS, API, TID, cairoToday, reconcileBlocksGoLive,
  type AccAccountDto, type AccGoLiveState, type AccOptions, type AccReconciliation, type AccSettings, type AccountLedger, type CashDocResponse,
  type CollectPaymentResponse, type RecordData, type ScheduleSlot, type ShiftDto, type ShiftReport,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, pathIs } from './helpers/ui.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLATFORM_DB = process.env['E2E_PLATFORM_DB']?.trim() ?? '';
const STUDENT = 'كريم حسن عبد الله';
const SECRETARY = { name: 'منى السكرتيرة', phone: '01223456781', password: 'Secretary#2026x' };

/** SQL on a database of the local e2e stack (docker compose `db`): only an `ecms_platform_<x>` / `ecms_t_<x>` one. */
function psql(db: string, query: string): string {
  if (!/^ecms_(platform|t)_[a-z0-9_]+$/.test(db) || db === 'ecms_platform') throw new Error(`refusing to touch database ${db}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', db],
    { input: query, encoding: 'utf8', timeout: 30_000 }).trim();
}

/** The backfill CLI --apply on a center's database; its output. */
function backfill(db: string): string {
  if (!/^ecms_t_[a-z0-9_]+$/.test(db)) throw new Error(`refusing to backfill ${db}`);
  return execFileSync(resolve(ROOT, 'node_modules/.bin/tsx'), [resolve(ROOT, 'apps/api/src/cli/acc-backfill.ts'), '--db', db, '--apply'], {
    cwd: resolve(ROOT, 'apps/api'), encoding: 'utf8', timeout: 180_000,
    env: {
      ...process.env, PLATFORM_DB, DB_HOST: process.env['DB_HOST'] ?? 'localhost', DB_PORT: process.env['DB_PORT'] ?? '5433',
      DB_USER: process.env['DB_USER'] ?? 'ecms_app', DB_PASSWORD: process.env['DB_PASSWORD'] ?? 'ecms_dev_pw',
      JWT_SECRET: process.env['JWT_SECRET'] ?? 'e2e-acc-backfill-secret-0123456789abcdef',
    },
  });
}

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

test('accounting ACC-1: go-live, a shift at the reception, the limit and approval, a rejected expense after the next shift, a void after the close, the reports', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.skip(!/^ecms_platform_[a-z0-9_]+$/.test(PLATFORM_DB), 'set E2E_PLATFORM_DB to the stack\'s platform database (the go-live step reads the center\'s database name there)');
  test.setTimeout(10 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, { ...uniqueCenter(), slug: `acc-${Date.now().toString(36)}` });
  });
  const db = psql(PLATFORM_DB, `select db_name from tenants where slug = '${center.slug}';`);
  expect(db).toMatch(/^ecms_t_[a-z0-9_]+$/);
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group, an enrolled student with this month\'s charge due, a secretary, a back-office receipt (API)', async () => {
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
    // history: a receipt recorded in the back office (cash → «الخزينة الرئيسية»)
    const history = await owner.post<CollectPaymentResponse>(API.billing.collect, { studentId: s.id, amount: 300, method: 'cash' });
    const options = await owner.getJson<AccOptions>(API.acc.options);
    const utilities = options.expenseCategories.find((c) => c.code === '5204')!;
    const maintenance = options.expenseCategories.find((c) => c.code === '5207')!;
    const misc = options.incomeCategories.find((c) => c.code === '410501')!;
    expect([utilities, maintenance, misc].every(Boolean)).toBe(true);
    expect(options.expenseLimit).toBe(1000);
    expect(options.live).toBe(true); // a new center starts live
    const accounts = await owner.getJson<AccAccountDto[]>(API.acc.accounts);
    const key = (k: string) => accounts.find((a) => a.systemKey === k)!.id;
    return {
      studentId: s.id, code, history, drawerId: options.drawers[0]!.id, mainId: options.mainTreasuryId!, utilities: utilities.id,
      maintenance: maintenance.id, misc: misc.id, advances: key('advances'), owner: key('owner_current'), drawers: key('drawers'),
    };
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

  await test.step('0. the go-live step: not live → the reception says so; the backfill; the real balances; live', async () => {
    psql(db, `update acc_settings set live = false, backfilled_at = null, went_live_at = null, backfill_cursor = '{}'::jsonb where id = 1;`);
    await pos.goto(`${center.url}/pos`);
    await expect(pos.getByTestId(TID.pos.page)).toBeVisible();
    await expect(pos.getByTestId(TID.pos.shift.notLive)).toBeVisible();
    await expect(pos.getByTestId(TID.pos.shift.chip)).toHaveCount(0);
    await expect(pos.getByTestId(TID.pos.cash.button)).toHaveCount(0);
    expect((await sec.attempt(API.acc.openShift, { drawerId: setup.drawerId, openingFloat: 0 })).status).toBe(422);

    // the owner's settings: the history is not posted yet
    await page.goto(`${center.url}/accounting/settings`);
    await expect(page.getByTestId(TID.acc.notLive)).toHaveAttribute('data-stage', 'history');
    const out = backfill(db);
    expect(out).toContain('posted');
    expect(out).toContain('OK');
    const state = await owner.getJson<AccGoLiveState>(API.acc.goLive);
    expect(state.stage).toBe('opening');
    const ledger = state.treasuries.find((x) => x.id === setup.mainId)!.ledger;
    expect(ledger).toBe(300);

    await page.reload();
    const form = page.getByTestId(TID.acc.goLive);
    await expect(form).toBeVisible();
    const box = form.getByTestId(TID.acc.goLiveBalance(setup.mainId));
    await box.fill(String(ledger - 100));
    await expect.poll(async () => amountOf(await form.getByTestId(TID.acc.goLiveDiff(setup.mainId)).innerText())).toBe(-100);
    await expect.poll(async () => amountOf(await form.getByTestId(TID.acc.goLiveTotal).innerText())).toBe(-100);
    await form.getByTestId(TID.acc.goLiveNote).fill('سحب المالك قبل بدء الحسابات');
    // every active treasury is listed; the last reconciliation is shown; cash collection stopped while counting
    for (const t of state.treasuries) await expect(form.getByTestId(TID.acc.goLiveBalance(t.id))).toBeVisible();
    await expect(form.getByTestId(TID.acc.goLiveRecon)).toBeVisible();
    await form.getByTestId(TID.acc.goLiveCashStopped).check();
    if (reconcileBlocksGoLive(state.lastReconcile)) await form.getByTestId(TID.acc.goLiveAcknowledge).check();
    await form.getByTestId(TID.acc.goLiveSubmit).click();
    const live = posted(page, API.acc.goLive);
    await page.getByTestId(TID.acc.goLiveConfirm).click();
    const res = await live;
    expect(res.status(), await res.text()).toBe(200);
    expect(((await res.json()) as AccSettings).stage).toBe('live');
    await expect(form).toHaveCount(0);
    const after = await owner.getJson<AccGoLiveState>(API.acc.goLive);
    expect(after.stage).toBe('live');
    expect(after.treasuries.find((x) => x.id === setup.mainId)!.ledger).toBe(ledger - 100);
    const accounts = await owner.getJson<AccAccountDto[]>(API.acc.accounts);
    expect(accounts.find((a) => a.id === setup.owner)!.balance).toBe(-100); // Dr «جاري المالك» 100 (credit-normal)
    expect((await owner.attempt(API.acc.goLive, { balances: [], cashStopped: true })).status).toBe(409);

    await pos.reload();
    await expect(pos.getByTestId(TID.pos.shift.chip)).toHaveAttribute('data-shift', 'none');
    await expect(pos.getByTestId(TID.pos.shift.notLive)).toHaveCount(0);
  });

  /** «فتح وردية» on the drawer with `float` (what the drawer should hold: no gap, no reason). */
  async function openShiftUi(float: number): Promise<ShiftDto> {
    const chip = pos.getByTestId(TID.pos.shift.chip);
    await expect(chip).not.toHaveAttribute('data-shift', 'open');
    await chip.click();
    const dialog = pos.getByTestId(TID.pos.shift.openDialog);
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(TID.pos.shift.drawer(setup.drawerId)).click();
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.pos.shift.floatExpected).innerText())).toBe(float);
    await dialog.getByTestId(TID.pos.shift.float).fill(String(float));
    await expect(dialog.getByTestId(TID.pos.shift.floatGap)).toHaveCount(0);
    await expect(dialog.getByTestId(TID.pos.shift.floatReason)).toHaveCount(0);
    const opened = posted(pos, API.acc.openShift);
    await dialog.getByTestId(TID.pos.shift.openConfirm).click();
    const res = await opened;
    expect(res.status(), await res.text()).toBe(201);
    const s = (await res.json()) as ShiftDto;
    expect(s).toMatchObject({ state: 'open', openingFloat: float, drawerId: setup.drawerId });
    await expect(chip).toHaveAttribute('data-shift', 'open');
    await expect(chip).toContainText(s.shiftNo);
    return s;
  }

  /** «إغلاق الوردية» with `counted` (and a reason when it differs from `expected`). */
  async function closeShiftUi(shift: ShiftDto, expected: number, counted: number, reason?: string): Promise<ShiftReport> {
    const chip = pos.getByTestId(TID.pos.shift.chip);
    await expect.poll(async () => amountOf(await chip.locator('small').innerText())).toBe(expected);
    await chip.click();
    const dialog = pos.getByTestId(TID.pos.shift.closeDialog);
    await expect(dialog).toBeVisible();
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.pos.shift.expected).innerText())).toBe(expected);
    await dialog.getByTestId(TID.pos.shift.counted).fill(String(counted));
    await expect(dialog.getByTestId(TID.pos.shift.variance)).toHaveAttribute('data-value', String(counted - expected));
    if (reason) {
      await expect(dialog.getByTestId(TID.pos.shift.closeConfirm)).toBeDisabled();
      await dialog.getByTestId(TID.pos.shift.reason).fill(reason);
    }
    const done = posted(pos, API.acc.closeShift(shift.id));
    await dialog.getByTestId(TID.pos.shift.closeConfirm).click();
    const res = await done;
    expect(res.status(), await res.text()).toBe(200);
    const report = (await res.json()) as ShiftReport;
    expect(report.shift).toMatchObject({ state: 'closed', expected, counted, variance: counted - expected });
    await expect(chip).not.toHaveAttribute('data-shift', 'open');
    // the close prints its report on the desk's printer; the dialog that showed it goes away
    await pos.keyboard.press('Escape');
    return report;
  }

  /** Collect `amount` in cash for the student at the desk; the receipt. */
  async function collect(amount: number): Promise<CollectPaymentResponse> {
    await scan(pos, setup.code);
    await expect(pos.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
    const keypad = pos.getByTestId(TID.pos.keypad);
    for (let i = 0; i < 6; i++) await keypad.locator('[data-key="back"]').click();
    for (const k of String(amount)) await keypad.locator(`[data-key="${k}"]`).click();
    await expect.poll(async () => amountOf(await pos.getByTestId(TID.pos.amount).innerText())).toBe(amount);
    await expect(pos.getByTestId(TID.pos.method('cash'))).toHaveAttribute('aria-checked', 'true');
    const paid = posted(pos, API.billing.collect);
    await pos.getByTestId(TID.pos.collect).click();
    const res = await paid;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().headers()[ACC_STATION_HEADER]).toBe(ACC_STATION_POS);
    const body = (await res.json()) as CollectPaymentResponse;
    await expect(pos.getByTestId(TID.pos.collected)).toContainText(body.receiptNo);
    return body;
  }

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
  const closePanel = async () => {
    await pos.keyboard.press('Escape');
    await expect(pos.getByTestId(TID.pos.cash.dialog)).toHaveCount(0);
  };

  const shift = await test.step('1. «فتح وردية» with the drawer\'s float (0), «إيداع نقدية» 500', async () => {
    const s = await openShiftUi(0);
    const cin = await cashDoc('in', { amount: 500, note: 'فكة من الخزينة' });
    expect(cin.no).toMatch(/^CT-\d{4}-\d{6}$/);
    await closePanel();
    return s;
  });

  const receipt = await test.step('2. collect 1,200 in cash: one receipt, printed, in the shift', async () => {
    const before = await prints(pos);
    const body = await collect(1200);
    await expect.poll(() => prints(pos)).toBeGreaterThan(before);
    const report = await sec.getJson<ShiftReport>(API.acc.shiftReport(shift.id));
    expect(report.cash).toMatchObject({ receipts: 1200, cashIn: 500, expected: 1700 });
    return body;
  });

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

  const big = await test.step('4. «مصروف» of 900 (150 + 900 over her day\'s 1,000): told first, then «في انتظار الاعتماد», its cash out now', async () => {
    const doc = await cashDoc('expense', { category: setup.maintenance, amount: 900, party: 'فني التكييف', approval: true });
    expect(doc).toMatchObject({ state: 'pending', amount: 900 });
    expect(doc.entryId).toBeTruthy(); // Dr «عُهد وسلف» / Cr the drawer
    await expect(pos.getByTestId(TID.pos.cash.state)).toContainText('في انتظار الاعتماد');
    const report = await sec.getJson<ShiftReport>(API.acc.shiftReport(shift.id));
    expect(report.cash).toMatchObject({ pendingExpenses: 900, expected: 1700 - 150 - 900 });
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
    await expect(panel.getByTestId(TID.acc.docState)).toHaveCount(0);
    await expect(panel.getByTestId(TID.acc.docApprove)).toHaveCount(0);
  });

  await test.step('6–7. «إيراد متنوع» of 50, «سحب نقدية» of 400 to the main treasury', async () => {
    const oi = await cashDoc('income', { category: setup.misc, amount: 50, party: 'تصوير مستندات' });
    expect(oi.no).toMatch(/^OI-\d{4}-\d{6}$/);
    const out = await cashDoc('out', { amount: 400, note: 'توريد للخزينة' });
    expect(out.no).toMatch(/^CT-\d{4}-\d{6}$/);
    await closePanel();
  });

  const closed = await test.step('8. «إغلاق الوردية»: expected 300, counted 290 → short 10 with a reason → the report', async () => {
    const before = await prints(pos);
    const report = await closeShiftUi(shift, 300, 290, 'عملة معدنية ناقصة');
    expect(report.cash).toMatchObject({ openingFloat: 0, cashIn: 500, receipts: 1200, expenses: 1050, pendingExpenses: 0, otherIncome: 50, cashOut: 400 });
    expect(report.lines.map((l) => l.no)).toEqual(expect.arrayContaining([receipt.receiptNo, small.no, big.no]));
    await expect.poll(() => prints(pos)).toBeGreaterThan(before);
    // «ملخص اليوم» is the shift report while she had a shift today
    await pos.getByTestId(TID.pos.summary).click();
    const summary = pos.getByTestId(TID.pos.shift.report);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(shift.shiftNo);
    await expect(summary).toContainText(big.no);
    await pos.keyboard.press('Escape');
    return report;
  });

  const rejected = await test.step('9. a pending expense rejected after the next shift opened: it stays the secretary\'s advance', async () => {
    const s2 = await openShiftUi(290);
    await cashDoc('in', { amount: 1500 });
    const ex = await cashDoc('expense', { category: setup.maintenance, amount: 1100, party: 'سباك', approval: true });
    expect(ex.state).toBe('pending');
    await closePanel();
    const r2 = await closeShiftUi(s2, 690, 690);
    expect(r2.cash).toMatchObject({ pendingExpenses: 1100, expected: 690 });
    const s3 = await openShiftUi(690);
    // the owner rejects it in the back office, the cash did not come back
    await page.goto(`${center.url}/m/expense/${ex.id}`);
    const panel = page.getByTestId(TID.acc.docPanel);
    await expect(panel.getByTestId(TID.acc.docState)).toContainText('في انتظار الاعتماد');
    await panel.getByTestId(TID.acc.docVoid).click();
    await page.getByTestId(TID.acc.docVoidReason).fill('غير معتمد من المالك');
    await expect(page.getByTestId(TID.acc.docVoidCashReturned)).not.toBeChecked();
    const voided = posted(page, API.acc.voidDoc('expense', ex.id));
    await page.getByTestId(TID.acc.docVoidSave).click();
    const res = await voided;
    expect(res.status(), await res.text()).toBe(200);
    expect(((await res.json()) as CashDocResponse).state).toBe('void');
    // «عُهد وسلف»: the secretary's advance holds it
    const adv = await owner.getJson<AccountLedger>(`${API.acc.report('ledger')}?accountId=${setup.advances}&from=${today}&to=${today}`);
    expect(adv.closing).toBe(1100);
    expect(adv.rows.find((r) => r.source.ref === ex.no)).toMatchObject({ debit: 1100, partyName: SECRETARY.name });
    // the drawer's figures: shift 2 as it closed, shift 3 untouched
    expect((await owner.getJson<ShiftReport>(API.acc.shiftReport(s2.id))).shift).toMatchObject({ expected: 690, counted: 690, variance: 0 });
    expect((await sec.getJson<ShiftReport>(API.acc.shiftReport(s3.id))).cash).toMatchObject({ openingFloat: 690, other: 0, expected: 690 });
    return { s3, ex };
  });

  await test.step('10. a receipt voided after its shift closed: never the closed shift — the main treasury (back office) or the open shift (reception)', async () => {
    const r = await collect(200);
    const s3 = await closeShiftUi(rejected.s3, 890, 890);
    const s4 = await openShiftUi(890);
    // the owner voids it in the back office: its cash back from «الخزينة الرئيسية»
    await owner.post(API.billing.void(r.paymentId), { reason: 'إيصال مكرر' });
    const main = await owner.getJson<AccountLedger>(`${API.acc.report('ledger')}?accountId=${setup.mainId}&from=${today}&to=${today}`);
    expect(main.rows.find((x) => x.source.type === 'payment' && x.source.id === r.paymentId && x.credit === 200)).toBeTruthy();
    expect((await owner.getJson<ShiftReport>(API.acc.shiftReport(s3.shift.id))).shift).toMatchObject({ expected: 890, counted: 890 });
    expect((await sec.getJson<ShiftReport>(API.acc.shiftReport(s4.id))).cash).toMatchObject({ other: 0, expected: 890 });

    // the owner at the reception (API, station pos) on a drawer of their own: a receipt, the shift closed and reopened,
    // the receipt voided there → into the open shift
    const pos2 = { [ACC_STATION_HEADER]: ACC_STATION_POS };
    const drawer = await owner.post<AccAccountDto>(API.acc.accounts, { code: '110202', nameAr: 'صندوق المالك', parentId: setup.drawers, treasuryKind: 'drawer' });
    const o1 = await owner.attempt<ShiftDto>(API.acc.openShift, { drawerId: drawer.id, openingFloat: 0 });
    expect(o1.status).toBe(201);
    const pay = await owner.attempt<CollectPaymentResponse>(API.billing.collect, { studentId: setup.studentId, amount: 80, method: 'cash' }, pos2);
    expect(pay.status).toBe(201);
    expect((await owner.attempt(API.acc.closeShift(o1.json.id), { counted: 80 })).status).toBe(200);
    const o2 = await owner.attempt<ShiftDto>(API.acc.openShift, { drawerId: drawer.id, openingFloat: 80 });
    expect(o2.status).toBe(201);
    expect((await owner.attempt(API.billing.void(pay.json.paymentId), { reason: 'خطأ في المبلغ' }, pos2)).status).toBe(200);
    expect((await owner.getJson<ShiftReport>(API.acc.shiftReport(o2.json.id))).cash).toMatchObject({ openingFloat: 80, other: -80, expected: 0 });
    expect((await owner.getJson<ShiftReport>(API.acc.shiftReport(o1.json.id))).shift).toMatchObject({ expected: 80, counted: 80 });
    expect((await owner.attempt(API.acc.closeShift(o2.json.id), { counted: 0 })).status).toBe(200);
    await closeShiftUi(s4, 890, 890);
  });

  await test.step('11. the reports: balanced, Excel, the daily cash, the income statement; the reconciliation run and stored; no console errors', async () => {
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

    await page.getByTestId(TID.acc.reportTab('reconciliation')).click();
    const ran = posted(page, API.acc.reconcile);
    await page.getByTestId(TID.acc.reconcileRun).click();
    const res = await ran;
    expect(res.status(), await res.text()).toBe(200);
    await expect(page.getByTestId(TID.acc.reconcileAt)).toBeVisible();
    const rec = await owner.getJson<AccReconciliation>(API.acc.report('reconciliation'));
    expect(rec.checks.filter((c) => !c.ok)).toEqual([]);
    const daily = await owner.getJson<{ shifts: { shift: ShiftDto }[] }>(`${API.acc.report('daily-cash')}?date=${today}`);
    expect(daily.shifts.find((s) => s.shift.id === shift.id)?.shift.variance).toBe(closed.shift.variance);
    expect(errors).toEqual([]);
  });

  await desk.close();
});
