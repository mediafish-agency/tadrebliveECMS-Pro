/**
 * Receipts: the center logo, the title per method, the QR to the online receipt, and printing. On a fresh center:
 *   1. «هوية المركز»: upload a 600 px PNG logo → the browser scales it to 512 px and the PUT body stays within 300 KB;
 *      the top bar shows the logo at once;
 *   2. a monthly group, a student in it, a cash payment (API); the staff receipt shows «إيصال استلام نقدية», the logo,
 *      the month once, and a QR that decodes (jsQR) to the API's publicUrl;
 *   3. the publicUrl in a new, logged-out browser: the receipt renders with a noindex robots meta, without a 401 or
 *      any authenticated call (no session restore, no notification stream, no LMS); after a void (API) a reload
 *      shows «ملغى»; a malformed link shows the friendly not-found state;
 *   4. print emulation (tall viewport): the document is as tall as the receipt (no 100dvh tail); the A5 PDF is exactly
 *      one page, the 80 mm one (80 mm wide, a long roll) too;
 *   5. no console errors anywhere.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4301 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/receipt.spec.ts
 */
import { createRequire } from 'node:module';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, LOGO_LIMITS, TID, cairoToday, type CollectPaymentResponse, type RecordData, type ReceiptData, type ReceiptPaper, type ScheduleSlot,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { logoPng } from './helpers/png.js';

const JSQR = createRequire(import.meta.url).resolve('jsqr/dist/jsQR.js');
const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const STUDENT = 'سلمى حسن عبد العزيز';

/** Every console error and page error of a context (the test expects none). */
function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** The text of the QR image on the page: drawn on a canvas, read with jsQR (injected from node_modules). */
async function decodeQr(page: Page): Promise<string | null> {
  await page.addScriptTag({ path: JSQR });
  return page.getByTestId(TID.payment.receiptQr).evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const size = 480;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size, size);
    g.drawImage(img, 0, 0, size, size);
    const { data } = g.getImageData(0, 0, size, size);
    const jsQR = (window as unknown as { jsQR: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).jsQR;
    return jsQR(data, size, size)?.data ?? null;
  });
}

/** Pages of a PDF: its /Type /Page objects (not /Pages). */
const pdfPages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test('receipt: logo upload, title, QR to the public receipt (logged out), void, print to one page', async ({ page, browser }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  // the staff receipt prints itself: count the calls instead of opening a print dialog
  await page.context().addInitScript(() => {
    const w = window as unknown as { __prints: number };
    w.__prints = 0;
    window.print = () => { w.__prints++; };
  });

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const logoUrl = await test.step('«هوية المركز»: a 600 px PNG logo → ≤ 300 KB upload, shown in the top bar at once', async () => {
    await page.goto(`${center.url}/settings/center/identity`);
    const upload = page.waitForRequest((r) => r.method() === 'PUT' && new URL(r.url()).pathname === API.settings.centerLogo);
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === API.settings.centerLogo);
    await page.getByTestId(TID.settings.logoFile).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng(600) });
    const request = await upload;
    const res = await saved;
    expect(res.status(), await res.text()).toBe(200);
    // the whole multipart body (the scaled image plus the part headers) is within the server's limit
    const length = Number((await request.allHeaders())['content-length']);
    expect(length).toBeGreaterThan(1_000);
    expect(length).toBeLessThanOrEqual(LOGO_LIMITS.maxBytes);
    const url = ((await res.json()) as { logoUrl: string }).logoUrl;
    expect(url).toMatch(/^\/api\/public\/center-logo\?v=/);
    await expect(page.getByTestId(TID.settings.logoPreview)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'تم رفع الشعار' })).toBeVisible();
    // the top bar (ecms-brand-mark) switched to it without a reload, and it really loads
    const topLogo = page.locator('ecms-topbar ecms-brand-mark img, .ecms-topbar ecms-brand-mark img').first();
    await expect(topLogo).toHaveAttribute('src', url);
    await expect.poll(() => topLogo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(LOGO_LIMITS.targetSide);
    return url;
  });

  const paid = await test.step('a monthly group, a student in it, a cash payment (API setup)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'اللغة العربية' });
    const teacher = await create('teacher', { nameAr: 'هالة إبراهيم', title: 'ms' });
    const group = await create('group', {
      name: 'عربي الصف الأول', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
      startDate: cairoToday(), schedule: DAILY,
    });
    const student = await create('student', { nameAr: STUDENT, gradeId: grade.id });
    await owner.post(API.groups.enroll(group.id), { studentIds: [student.id] });
    return owner.post<CollectPaymentResponse>(API.billing.collect, { studentId: student.id, amount: 350, method: 'cash' });
  });
  const staff = await owner.getJson<ReceiptData>(API.billing.receipt(paid.paymentId));
  expect(staff.publicUrl).toMatch(/\/r\/[A-Za-z0-9_-]{22}$/);
  expect(new URL(staff.publicUrl).origin).toBe(center.url);

  await test.step('the staff receipt: cash title, the logo, the month once, a QR that decodes to the public link', async () => {
    await page.goto(`${center.url}/print/receipt/${paid.paymentId}`);
    const doc = page.getByTestId(TID.payment.receiptDoc);
    await expect(doc).toBeVisible();
    await expect(page.getByTestId(TID.payment.receiptTitle)).toHaveText('إيصال استلام نقدية');
    await expect(page.getByTestId(TID.payment.receiptNo)).toContainText(paid.receiptNo);
    const logo = page.getByTestId(TID.payment.receiptLogo);
    await expect(logo).toHaveAttribute('src', logoUrl);
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByTestId(TID.payment.receiptQr)).toBeVisible();
    await expect(doc).toContainText('امسح الرمز لعرض الإيصال');
    // «Powered by» sits above the tadreb.live mark
    const [text, mark] = await Promise.all([doc.locator('.powered span').boundingBox(), doc.locator('.powered img').boundingBox()]);
    expect(text!.y + text!.height).toBeLessThanOrEqual(mark!.y + 1);
    // the month of the line is written once (server text in Latin digits, never repeated by the client)
    const line = (await doc.locator('.lines tbody tr').first().innerText()).replace(/\s+/g, ' ');
    expect(line.match(/(أكتوبر|نوفمبر|ديسمبر|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر)/g) ?? []).toHaveLength(1);
    // it printed itself once the fonts and images were ready
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(1);

    expect(await decodeQr(page)).toBe(staff.publicUrl);
  });

  await test.step('the public link, logged out: the receipt, noindex, no 401 and no authenticated call; void → «ملغى»', async () => {
    const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const anonErrors: string[] = [];
    watchErrors(ctx, anonErrors);
    const calls: string[] = [];
    const unauthorized: string[] = [];
    ctx.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`);
    });
    ctx.on('response', (r) => { if (r.status() === 401) unauthorized.push(r.url()); });
    const anon = await ctx.newPage();
    await anon.goto(staff.publicUrl);
    const doc = anon.getByTestId(TID.payment.receiptDoc);
    await expect(doc).toBeVisible();
    await expect(doc).toContainText(STUDENT);
    await expect(doc).toContainText(paid.receiptNo);
    await expect(anon.getByTestId(TID.payment.receiptLogo)).toHaveAttribute('src', logoUrl);
    await expect(anon.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
    await expect(anon.locator('meta[name="referrer"]')).toHaveAttribute('content', 'strict-origin');
    await expect(anon).toHaveTitle(new RegExp(paid.receiptNo));
    // the cashier and the student's phone are not on the public receipt
    await expect(doc).not.toContainText('المستلم');
    await expect(anon.getByTestId(TID.payment.receiptVoid)).toHaveCount(0);

    await anon.waitForTimeout(1_000);
    expect(unauthorized, '401 responses').toEqual([]);
    const token = staff.publicUrl.split('/r/')[1]!;
    expect(calls.filter((c) => !['GET /api/boot', `GET ${API.publicReceipt(token)}`, `GET ${API.publicLogo}`].includes(c.split('?')[0]!)), 'API calls').toEqual([]);

    await owner.post(API.billing.void(paid.paymentId), { reason: 'خطأ في المبلغ' });
    await anon.reload();
    await expect(anon.getByTestId(TID.payment.receiptVoid)).toContainText('ملغى');
    await expect(anon.getByTestId(TID.payment.receiptDoc)).toBeVisible();

    await anon.goto(`${center.url}/r/not-a-receipt`);
    await expect(anon.getByTestId(TID.payment.receiptNotFound)).toContainText('رابط الإيصال غير صحيح');
    await anon.goto(`${center.url}/r/${'A'.repeat(22)}`);
    await expect(anon.getByTestId(TID.payment.receiptNotFound)).toBeVisible();
    // the API's 404 for an unknown token is the only failed request; nothing else went wrong
    expect(anonErrors.filter((e) => !/404 \(Not Found\)/.test(e)), 'console errors (logged out)').toEqual([]);
    await ctx.close();
  });

  await test.step('print: no blank tail; A5 and 80 mm each print on exactly one page', async () => {
    const setPaper = (receiptPaper: ReceiptPaper) => owner.patch(API.settings.center, { receiptPaper });
    // a full receipt: phone, address, footer, notes, the month and an advance credit line
    await owner.patch(API.settings.center, {
      phone: '+20225551234', address: 'ش التحرير، الدقي، الجيزة', receiptFooter: 'شكرًا لثقتكم.\nالمبالغ المدفوعة لا تُسترد بعد بدء الشهر.',
    });
    const studentId = (await owner.one('student', ['nameAr', '=', STUDENT])).id;
    const fresh = await owner.post<CollectPaymentResponse>(API.billing.collect, {
      studentId, amount: 400, method: 'instapay', reference: 'IP-778812', notes: 'دفعة شهر هذا الشهر وجزء مقدَّم من الشهر القادم',
    });
    expect(fresh.allocations.length + (fresh.unallocated > 0 ? 1 : 0)).toBe(2);
    /** Heights in print: the receipt's bottom, and every box around it (none may reach below it) */
    const printHeights = () => page.evaluate(() => {
      const h = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().height;
      return {
        receipt: Math.ceil(document.querySelector('ecms-receipt-document')!.getBoundingClientRect().bottom),
        html: h('html'), body: h('body'), root: h('ecms-root'), tui: h('tui-root'), scroll: document.documentElement.scrollHeight,
      };
    });
    const open = async (paper: ReceiptPaper) => {
      await setPaper(paper);
      await page.emulateMedia({ media: 'screen' });
      await page.setViewportSize({ width: 900, height: 2400 });
      await page.goto(`${center.url}/print/receipt/${fresh.paymentId}?autoprint=0`);
      await expect(page.getByTestId(TID.payment.receiptDoc)).toBeVisible();
      await expect(page.getByTestId(TID.payment.receiptTitle)).toHaveText('إيصال سداد');
      await page.emulateMedia({ media: 'print' });
      // a viewport far taller than the receipt: a 100% / 100dvh height left in print would show here
      const tall = await printHeights();
      for (const k of ['html', 'body', 'root', 'tui'] as const) expect(tall[k], `${paper}: ${k} height in print`).toBeLessThanOrEqual(tall.receipt + 4);
      // a viewport shorter than the receipt: the document scrolls exactly to the receipt's end
      await page.setViewportSize({ width: 900, height: 300 });
      const short = await printHeights();
      expect(Math.abs(short.scroll - short.receipt), `${paper}: scrollHeight ${short.scroll} vs receipt ${short.receipt}`).toBeLessThanOrEqual(4);
      await page.setViewportSize({ width: 900, height: 1200 });
    };

    await open('a5');
    expect(pdfPages(await page.pdf({ preferCSSPageSize: true, printBackground: true })), 'A5 pages').toBe(1);

    await open('80mm');
    expect(pdfPages(await page.pdf({ width: '80mm', height: '600mm', printBackground: true })), '80 mm pages').toBe(1);

    await open('58mm');
    expect(pdfPages(await page.pdf({ width: '58mm', height: '600mm', printBackground: true })), '58 mm pages').toBe(1);
    await page.emulateMedia({ media: 'screen' });
  });

  expect(errors, 'console errors').toEqual([]);
});
