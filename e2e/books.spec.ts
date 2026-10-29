/**
 * «الكتب والمذكرات» at the reception (/pos, docs/INVENTORY.md), on a fresh center (API setup: a group, an enrolled
 * student, a paid book with a publisher's EAN, a free handout for the group, a goods receipt):
 *   1. scan the student's card → the «الكتب» tab offers the free handout; a scanned EAN (typed fast + Enter, no field
 *      focused) adds the paid book to the basket; the free chip adds the handout;
 *   2. «تحصيل وطباعة» → one checkout with an Idempotency-Key: one receipt (RC-…) paying exactly the book, the free copy
 *      granted, the receipt printed; a second tap sends nothing;
 *   3. a second free copy is refused: no chip any more, and the API answers 409 inv_free_given;
 *   4. «بيع سريع»: a walk-in buyer (no card) buys the book and an item whose label is not an EAN (Code 128) by scanning
 *      them → WS-…;
 *   5. «ملخص اليوم» shows the receipt and the walk-in sale; no console errors;
 *   6. that Code 128 label with no card: no student has it, so it is the item → «امسح بطاقة الطالب أولًا».
 *   E2E_PLATFORM_URL=http://ecms.localhost:4484 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/books.spec.ts
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, cairoToday, eanCheckDigit,
  type CheckoutResponse, type GoodsReceiptResponse, type PosBooksCard, type RecordData, type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { bidiFree, pathIs } from './helpers/ui.js';

const STUDENT = 'يوسف أحمد كامل';
const BOOK = { name: 'كتاب الجبر للصف الثالث', price: 60 };
const HANDOUT = 'مذكرة المراجعة النهائية';
/** an item whose printed label is not an EAN (Code 128): the scan router sends it to the student lookup first */
const LABEL = { name: 'كراسة التدريبات', price: 15 };

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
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

/** A publisher-like EAN-13 no other run used (Egyptian prefix 622 + random digits + the check digit). */
function randomEan(): string {
  const body = `622${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  return `${body}${eanCheckDigit(body)}`;
}

test('books at the reception: scan, sell and hand over, a second free copy refused, a walk-in sale, the day\'s summary', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  await page.context().addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });
  const today = cairoToday();
  const ean = randomEan();
  const labelCode = `LBL-${Date.now().toString(36).toUpperCase()}`;

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group, an enrolled student, a paid book (EAN), a free handout for the group, a goods receipt (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الرياضيات' });
    const teacher = await create('teacher', { nameAr: 'سامح فؤاد', title: 'mr' });
    const slots: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
    const group = await create('group', {
      name: 'رياضيات الثالث', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const s = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: [s.id], startDate: `${today.slice(0, 7)}-01` });
    const code = String((await owner.get('student', s.id))['code']);
    const book = await create('inv-item', { nameAr: BOOK.name, kind: 'book', price: BOOK.price, barcode: ean });
    const handout = await create('inv-item', { nameAr: HANDOUT, kind: 'handout', price: 25, freeForEnrolled: true, groupId: group.id });
    const label = await create('inv-item', { nameAr: LABEL.name, kind: 'other', price: LABEL.price, barcode: labelCode });
    expect(label['barcodeType']).toBe('other');
    expect(String(handout['barcode'])).toMatch(/^29\d{11}$/); // an internal EAN-13 for an item without one
    const receipt = await owner.post<GoodsReceiptResponse>(API.inventory.receipts, {
      lines: [{ itemId: book.id, qty: 5, unitCost: 40 }, { itemId: handout.id, qty: 5, unitCost: 10 }, { itemId: label.id, qty: 3, unitCost: 5 }],
    });
    expect(receipt.receiptNo).toMatch(/^GR-\d{4}-\d{6}$/);
    return { studentId: s.id, code, bookId: book.id, handoutId: handout.id, labelId: label.id };
  });

  await test.step('1. the card, the «الكتب» tab: the free handout offered; a scanned EAN and the chip fill the basket', async () => {
    await page.goto(`${center.url}/pos`);
    await expect(page.getByTestId(TID.pos.page)).toBeVisible();
    await scan(page, setup.code);
    await expect(page.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
    await page.getByTestId(TID.pos.tab('books')).click();
    const panel = page.getByTestId(TID.pos.books.panel);
    await expect(panel.getByTestId(TID.pos.books.free(setup.handoutId))).toBeVisible();
    // an EAN typed fast is a scan, never digits for the amount: the book lands in the basket
    const looked = page.waitForResponse((r) => pathIs(r.url(), API.inventory.posCatalog));
    await scan(page, ean);
    expect(new URL((await looked).url()).searchParams.get('barcode')).toBe(ean);
    await expect(panel.getByTestId(TID.pos.books.line(setup.bookId, false))).toBeVisible();
    await panel.getByTestId(TID.pos.books.free(setup.handoutId)).click();
    await expect(panel.getByTestId(TID.pos.books.line(setup.handoutId, true))).toBeVisible();
    await expect.poll(async () => amountOf(await panel.getByTestId(TID.pos.books.total).innerText())).toBe(BOOK.price);
  });

  const sale = await test.step('2. «تحصيل وطباعة»: one checkout, one receipt paying the book, the free copy granted, printed', async () => {
    let posts = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && pathIs(r.url(), API.inventory.checkout)) posts++;
    });
    const panel = page.getByTestId(TID.pos.books.panel);
    const done = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.inventory.checkout));
    await panel.getByTestId(TID.pos.books.checkout).click();
    await panel.getByTestId(TID.pos.books.checkout).click({ force: true, timeout: 2_000 }).catch(() => undefined);
    const res = await done;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().headers()['idempotency-key']).toBeTruthy();
    expect(res.request().postDataJSON()).toMatchObject({
      studentId: setup.studentId, method: 'cash', expectedTotal: BOOK.price,
      lines: expect.arrayContaining([{ itemId: setup.bookId, qty: 1, free: false }, { itemId: setup.handoutId, qty: 1, free: true }]),
    });
    const body = (await res.json()) as CheckoutResponse;
    expect(body).toMatchObject({ total: BOOK.price, handedOver: 1 });
    expect(body.receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
    await expect(panel.getByTestId(TID.pos.books.done)).toContainText(body.receiptNo!);
    await expect.poll(() => prints(page)).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(800);
    expect(posts).toBe(1);
    // the receipt pays exactly the book: its one allocation is the book's charge
    const pay = await owner.get<{ amount: number; unallocatedAmount: number }>('payment', body.paymentId!);
    expect(pay).toMatchObject({ amount: BOOK.price, unallocatedAmount: 0 });
    return body;
  });

  await test.step('3. a second free copy is refused: no chip any more, and the API answers 409 inv_free_given', async () => {
    const card = await owner.getJson<PosBooksCard>(API.inventory.posStudent(setup.studentId));
    expect(card.free.map((f) => f.itemId)).not.toContain(setup.handoutId);
    expect(card.given.map((g) => g.itemId)).toContain(setup.handoutId);
    const again = await owner.attempt<{ code: string }>(API.inventory.checkout, {
      studentId: setup.studentId, lines: [{ itemId: setup.handoutId, qty: 1, free: true }], expectedTotal: 0,
    }, { 'Idempotency-Key': `e2e-books-${Date.now()}` });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('inv_free_given');
    await expect(page.getByTestId(TID.pos.books.free(setup.handoutId))).toHaveCount(0);
  });

  const walkIn = await test.step('4. «بيع سريع»: a walk-in buyer, the book and a Code 128 label scanned, cash → WS-…', async () => {
    await page.getByTestId(TID.pos.clear).click();
    await page.getByTestId(TID.pos.books.quickSale).click();
    const quick = page.getByTestId(TID.pos.books.quickDialog);
    await expect(quick).toBeVisible();
    await quick.getByTestId(TID.pos.books.walkInName).fill('ولي أمر زائر');
    await scan(page, ean);
    await expect(quick.getByTestId(TID.pos.books.line(setup.bookId, false))).toBeVisible();
    // a label that is not an EAN: tried as an item first while «بيع سريع» is open
    await scan(page, labelCode);
    await expect(quick.getByTestId(TID.pos.books.line(setup.labelId, false))).toBeVisible();
    const done = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.inventory.checkout));
    await quick.getByTestId(TID.pos.books.checkout).click();
    const res = await done;
    expect(res.status(), await res.text()).toBe(201);
    expect(res.request().postDataJSON()).toMatchObject({
      walkIn: { name: 'ولي أمر زائر' }, lines: [{ itemId: setup.bookId, qty: 1, free: false }, { itemId: setup.labelId, qty: 1, free: false }],
    });
    const body = (await res.json()) as CheckoutResponse;
    expect(body.saleNo).toMatch(/^WS-\d{4}-\d{6}$/);
    expect(body).toMatchObject({ paymentId: null, balance: null, total: BOOK.price + LABEL.price });
    await expect(quick.getByTestId(TID.pos.books.done)).toContainText(body.saleNo!);
    return body;
  });

  await test.step('5. «ملخص اليوم»: the receipt, the walk-in sale; the stock is right; no console errors', async () => {
    await page.getByTestId(TID.pos.summary).click();
    const dialog = page.getByTestId(TID.pos.summaryDialog);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(sale.receiptNo!);
    await expect(dialog).toContainText(walkIn.saleNo!);
    await expect.poll(async () => amountOf(await dialog.getByTestId(TID.pos.summaryNet).innerText())).toBe(2 * BOOK.price + LABEL.price);
    await page.keyboard.press('Escape');
    const book = await owner.get<{ onHand: number }>('inv-item', setup.bookId);
    const handout = await owner.get<{ onHand: number }>('inv-item', setup.handoutId);
    const label = await owner.get<{ onHand: number }>('inv-item', setup.labelId);
    expect([book.onHand, handout.onHand, label.onHand]).toEqual([3, 4, 2]);
    expect(errors).toEqual([]);
  });

  await test.step('6. the Code 128 label with no card and «بيع سريع» closed: no student has it, so it is the item — «امسح بطاقة الطالب أولًا»', async () => {
    const close = page.getByTestId(TID.pos.books.quickClose);
    if (await close.isVisible()) await close.click();
    await expect(page.getByTestId(TID.pos.books.quickDialog)).toHaveCount(0);
    const asStudent = page.waitForResponse((r) => pathIs(r.url(), API.pos.lookup));
    const asItem = page.waitForResponse((r) => pathIs(r.url(), API.inventory.posCatalog) && new URL(r.url()).searchParams.get('barcode') === labelCode);
    await scan(page, labelCode);
    await asStudent;
    await asItem;
    const hint = page.getByTestId(TID.pos.books.needCard);
    await expect(hint).toBeVisible();
    await expect(hint).toContainText(LABEL.name);
    expect(errors).toEqual([]);
  });
});
