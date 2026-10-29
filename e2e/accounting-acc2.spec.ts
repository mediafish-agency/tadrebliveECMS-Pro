/**
 * «الحسابات» ACC-2 in the browser (docs/ACCOUNTING.md §16–§21), on a fresh center (API setup: a vendor, a book, a goods
 * receipt of 100 × 30 on account, the owner's open shift with 2,000 cash in):
 *   1. «الموردون وفواتيرهم»: the vendor with its receipt not billed (3,000);
 *   2. «فاتورة مورد جديدة» from that receipt for 3,050 (the price variance said) → the bill clears 2105 against 2101 (+50 on
 *      5104), the receipt is no longer billable;
 *   3. «سداد مورد» of 1,000 from the owner's open shift (no treasury chosen), oldest first → the bill's open 2,050, the
 *      shift's «سداد الموردين» 1,000 and its expected cash 1,000; the home page's «المستحق للموردين» 2,050 due now;
 *   4. «أعمار الديون»: the vendor's 2,050 in 0–30 days, the total = the ledger; the students' tab;
 *   5. «الميزانية»: balanced;
 *   6. «إقفال الفترة»: last month locked (the confirmation, the date shown, the setting stored);
 *   7. a back-dated «مصروف» in last month → refused («هذه الفترة مغلقة»), nothing recorded;
 *   8. every new screen in English and in Arabic on a 390 px phone: its title, no horizontal scroll;
 * and no console error but the refusal of step 7.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4496 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/accounting-acc2.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, addDays, cairoToday,
  type AccOptions, type AccSettings, type CurrentShift, type GoodsReceiptResponse, type RecordData, type ShiftDto, type VendorBillDto, type VendorOpenItems,
  type VendorPaymentDto,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { toDmy } from './helpers/form.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, selectOption } from './helpers/ui.js';

const VENDOR = 'مكتبة النور للتوزيع';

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

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const key = () => `acc2-e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

test('accounting ACC-2: goods → bill → a partial payment from a shift → aging → balance sheet → lock last month → a back-dated expense refused; EN + AR at 390 px', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(8 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();
  const lastMonthEnd = addDays(`${today.slice(0, 8)}01`, -1);

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, { ...uniqueCenter(), slug: `acc2-${Date.now().toString(36)}` });
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a vendor, a book, a goods receipt on account, the owner\'s open shift with 2,000 cash in (API)', async () => {
    const vendor = await owner.post<RecordData & { id: number }>(API.m('inv-supplier'), { name: VENDOR, phone: '01001234567', taxId: '123-456-789' });
    const item = await owner.post<RecordData & { id: number }>(API.m('inv-item'), { nameAr: 'كتاب الفيزياء', kind: 'book', price: 60, barcode: null });
    const receipt = await owner.post<GoodsReceiptResponse>(API.inventory.receipts, { supplierId: vendor.id, reference: 'F-77', lines: [{ itemId: item.id, qty: 100, unitCost: 30 }] });
    const options = await owner.getJson<AccOptions>(API.acc.options);
    expect(options.live).toBe(true);
    const shift = await owner.post<ShiftDto>(API.acc.openShift, { drawerId: options.drawers[0]!.id, openingFloat: 0 });
    const cashIn = await owner.attempt(API.acc.transfers, { kind: 'in', amount: 2000 }, { 'Idempotency-Key': key() });
    expect(cashIn.status).toBe(201);
    const supplies = options.expenseCategories.find((c) => c.code === '5206')!;
    return { vendorId: vendor.id, receiptId: receipt.receiptId, receiptNo: receipt.receiptNo, shiftId: shift.id, supplies };
  });

  await test.step('1. «الموردون وفواتيرهم»: the vendor and its receipt not billed', async () => {
    await page.goto(`${center.url}/accounting/vendors`);
    const row = page.getByTestId(TID.acc.vendorRow(setup.vendorId));
    await expect(row).toBeVisible();
    await expect(row).toContainText(VENDOR);
    await expect(page.getByTestId(TID.acc.vendorsTotal)).toContainText(/3[,٬]?000|٣٬?٠٠٠/);
  });

  const billNo = await test.step('2. «فاتورة مورد جديدة» from the receipt for 3,050: the variance said; 2105 cleared against 2101', async () => {
    await page.getByTestId(TID.acc.vendorsNewBill).click();
    await expect(page.getByTestId(TID.acc.billNew)).toBeVisible();
    await selectOption(page, page.getByTestId(TID.acc.billVendor), VENDOR);
    await page.getByTestId(TID.acc.billReceipt(setup.receiptId)).click();
    await expect(page.getByTestId(TID.acc.billGrni)).toContainText(/3[,٬]?000/);
    await page.getByTestId(TID.acc.billAmount).fill('3050');
    await expect(page.getByTestId(TID.acc.billVariance)).toBeVisible();
    await page.getByTestId(TID.acc.billReference).fill('F-77');
    await page.getByTestId(TID.acc.billSave).click();
    const done = page.getByTestId(TID.acc.docDone);
    await expect(done).toBeVisible();
    const no = bidiFree((await done.locator('.num').first().textContent()) ?? '').trim();
    expect(no).toMatch(/^VB-\d{4}-\d{6}$/);
    const open = await owner.getJson<VendorOpenItems>(API.acc.vendorOpen(setup.vendorId));
    expect(open.bills.map((b) => [b.no, b.open])).toEqual([[no, 3050]]);
    expect(open.receipts.map((r) => r.id)).not.toContain(setup.receiptId);
    expect(open.balance).toBe(3050);
    const bill = await owner.getJson<VendorBillDto>(API.acc.vendorBill(open.bills[0]!.id));
    expect([bill.grni, bill.variance, bill.receipts.map((r) => r.no)]).toEqual([3000, 50, [setup.receiptNo]]);
    return no;
  });

  await test.step('3. «سداد مورد» of 1,000 from the owner\'s open shift, oldest first: the bill\'s open 2,050; the shift counts it', async () => {
    await page.goto(`${center.url}/accounting/vendor-payments/new?vendorId=${setup.vendorId}`);
    await expect(page.getByTestId(TID.acc.payNew)).toBeVisible();
    await expect(page.locator('[data-testid^="acc-pay-bill-"]').first()).toBeVisible();
    await page.getByTestId(TID.acc.payAmount).fill('1000');
    await expect(page.getByTestId(TID.acc.payUnallocated)).toBeVisible();
    await page.getByTestId(TID.acc.paySave).click();
    await expect(page.getByTestId(TID.acc.docDone)).toBeVisible();
    const open = await owner.getJson<VendorOpenItems>(API.acc.vendorOpen(setup.vendorId));
    expect(open.bills.map((b) => [b.no, b.open])).toEqual([[billNo, 2050]]);
    expect(open.balance).toBe(2050);
    const paymentId = (await owner.search('vendor-payment', { limit: 1, fields: ['id'] })).records[0]!.id;
    const pay = await owner.getJson<VendorPaymentDto>(API.acc.vendorPayment(paymentId));
    expect([pay.sessionId, pay.unallocated, pay.allocations.map((a) => a.amount)]).toEqual([setup.shiftId, 0, [1000]]);
    const cur = await owner.getJson<CurrentShift>(API.acc.currentShift);
    expect([cur.cash?.vendorPayments, cur.cash?.expected]).toEqual([1000, 1000]);
  });

  await test.step('3b. the home page: «المستحق للموردين» 2,050, «مستحق حتى اليوم»', async () => {
    await page.goto(`${center.url}/`);
    const tile = page.locator('a, div, section').filter({ hasText: 'المستحق للموردين' }).filter({ hasText: /مستحق حتى اليوم/ }).last();
    await expect(tile).toBeVisible();
    await expect(tile).toContainText(/2[,٬]?050/);
  });

  await test.step('4. «أعمار الديون»: 2,050 in 0–30 days, the total = the ledger; the students\' tab', async () => {
    await page.goto(`${center.url}/accounting/aging`);
    const row = page.getByTestId(TID.acc.agingRow(0));
    await expect(row).toContainText(VENDOR);
    await expect(page.getByTestId(TID.acc.agingTotal)).toBeVisible();
    expect(amountOf((await page.getByTestId(TID.acc.agingTotal).locator('th').nth(2).textContent()) ?? '')).toBe(2050);
    await expect(page.getByTestId(TID.acc.agingLedger)).toHaveClass(/ok/);
    await page.getByTestId(TID.acc.agingTab('ar')).click();
    await expect(page).toHaveURL(/kind=ar/);
    await expect(page.getByTestId(TID.acc.agingGroup)).toBeVisible();
  });

  await test.step('5. «الميزانية»: balanced', async () => {
    await page.goto(`${center.url}/accounting/balance-sheet`);
    await expect(page.getByTestId(TID.acc.bsBalanced)).toHaveClass(/ok/);
    await expect(page.getByTestId(TID.acc.bsTotal('liabilities'))).toBeVisible();
    await expect(page.getByTestId(TID.acc.bsResult).first()).toBeVisible();
  });

  await test.step('6. «إقفال الفترة»: last month locked', async () => {
    await page.goto(`${center.url}/accounting/period-lock`);
    await expect(page.getByTestId(TID.acc.lockCurrent)).toBeVisible();
    await expect(page.getByTestId(TID.acc.lockChecks)).toBeVisible();
    await page.getByTestId(TID.acc.lockSave).click();
    await page.getByTestId(TID.acc.lockConfirm).click();
    await expect(page.getByTestId(TID.acc.lockHistory)).toContainText(/إقفال/);
    const settings = await owner.getJson<AccSettings>(API.acc.settings);
    expect(settings.lockDate).toBe(lastMonthEnd);
  });

  await test.step('7. a back-dated «مصروف» in last month → refused; nothing recorded', async () => {
    await page.goto(`${center.url}/accounting/expenses/new`);
    await selectOption(page, page.getByTestId(TID.acc.docCategory), setup.supplies.name.ar);
    await page.getByTestId(TID.acc.docAmount).fill('50');
    await page.getByTestId(TID.acc.docDate).fill(toDmy(addDays(lastMonthEnd, -5)));
    await page.getByTestId(TID.acc.docDate).press('Tab');
    const answer = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(API.acc.expenses));
    await page.getByTestId(TID.acc.docSave).click();
    const r = await answer;
    expect(r.status()).toBe(422);
    expect(((await r.json()) as { code: string }).code).toBe('acc_period_locked');
    await expect(page.getByText('هذه الفترة مغلقة').first()).toBeVisible();
    expect(await owner.count('expense')).toBe(0);
  });

  await test.step('8. every new screen in English and in Arabic at 390 px: its title, no horizontal scroll', async () => {
    const billId = (await owner.search('vendor-bill', { limit: 1, fields: ['id'] })).records[0]!.id;
    const paymentId = (await owner.search('vendor-payment', { limit: 1, fields: ['id'] })).records[0]!.id;
    const screens: [string, string, RegExp, RegExp][] = [
      ['/accounting/vendors', TID.acc.vendors, /Vendors and bills/, /الموردون وفواتيرهم/],
      [`/accounting/vendors/${setup.vendorId}`, TID.acc.vendorOpenBills, /Open bills/, /الفواتير المفتوحة/],
      ['/accounting/vendor-bills/new', TID.acc.billNew, /New vendor bill/, /فاتورة مورد جديدة/],
      ['/accounting/vendor-payments/new', TID.acc.payNew, /Pay a vendor/, /سداد مورد/],
      ['/accounting/aging', TID.acc.aging, /Aging/, /أعمار الديون/],
      ['/accounting/aging?kind=ar', TID.acc.aging, /Receivables/, /ديون الطلاب/],
      ['/accounting/balance-sheet', TID.acc.balanceSheet, /Balance sheet/, /الميزانية/],
      ['/accounting/period-lock', TID.acc.periodLock, /Period lock/, /إقفال الفترة/],
      ['/accounting/opening', TID.acc.opening, /Opening balances/, /الأرصدة الافتتاحية/],
      [`/m/vendor-bill/${billId}`, TID.acc.vendorDocPanel, /Fully paid|Left to pay/, /متبقٍ عليها|مسددة بالكامل/],
      [`/m/vendor-payment/${paymentId}`, TID.acc.vendorDocPanel, /Bills it paid/, /الفواتير التي سددها/],
    ];
    await page.setViewportSize({ width: 390, height: 844 });
    for (const lang of ['en', 'ar'] as const) {
      await page.goto(`${center.url}/accounting/vendors`);
      await expect(page.getByTestId(TID.acc.vendors)).toBeVisible();
      await switchLanguage(page, lang);
      for (const [url, tid, en, ar] of screens) {
        await page.goto(`${center.url}${url}`);
        const root = page.getByTestId(tid);
        await expect(root, `${lang} ${url}`).toBeVisible();
        await expect(root, `${lang} ${url}`).toContainText(lang === 'en' ? en : ar);
        await page.waitForTimeout(300);
        expect(await overflow(page), `${lang} ${url}: no sideways scroll at 390 px`).toBeLessThanOrEqual(0);
      }
    }
  });

  // the refusal of step 7 is the browser's only error
  expect(errors.filter((e) => !/Failed to load resource: the server responded with a status of 422/.test(e))).toEqual([]);
  expect(errors.length).toBeLessThanOrEqual(1);
});
