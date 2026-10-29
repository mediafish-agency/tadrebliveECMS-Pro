/**
 * «مسح بالكاميرا» at the reception (/pos; shared/camera-scan), with Chromium's fake camera playing a picture we draw
 * (e2e/helpers/fake-camera.ts: a Y4M of the student card's QR, then of a book's EAN-13), on a fresh center (API setup:
 * a group, an enrolled student, a book with a publisher's EAN, a goods receipt):
 *   1. no camera in this browser (the suite's own headless Chromium has no media capture): the camera button opens the
 *      scanner, which says why it cannot start; Esc closes it and the focus is back in the scan box;
 *   2. the card's QR: the reception screen in full screen (tui-root), the camera button → the scanner shows inside the
 *      full-screen element → the QR is read → the scanner closes, the student's card opens (the path of a USB scanner's
 *      read), every camera track has ended;
 *   3. a book's EAN-13 with the student on screen: the scan bar's camera → the book in the «الكتب» basket (that tab
 *      opened, as for a scanner's read); the «الكتب» tab's own camera button → a second copy;
 *   4. a camera with nothing to read (Chromium's test pattern), in full screen: the live scanner fills the full-screen
 *      element; «إلغاء» closes it and stops the camera;
 *   5. a browser with BarcodeDetector (a stand-in, as Android / macOS Chrome have it): the native detector is chosen and
 *      reads the framed canvas;
 *   6. no console errors.
 * Linux Chromium has no BarcodeDetector: steps 2–3 run the ZXing fallback on the real camera pictures.
 * Runs on the dev server (chromium project) and at the front door (production build and CSP: the ZXing chunk must run
 * without eval / WASM), playwright.config.ts BOTH:
 *   E2E_PLATFORM_URL=http://ecms.localhost:4484 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/pos-camera.spec.ts
 *   ECMS_DOOR_PORT=… npx playwright test --project=front-door e2e/pos-camera.spec.ts
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, cairoToday, eanCheckDigit, type GoodsReceiptResponse, type RecordData, type ScheduleSlot } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { target } from './helpers/door.js';
import { bookPicture, cameraBrowser, cardPicture, recordStreams, streamState, writeY4m } from './helpers/fake-camera.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';

const STUDENT = 'يوسف أحمد كامل';
const BOOK = { name: 'كتاب الجبر للصف الثالث', price: 60 };

function watchErrors(ctx: BrowserContext, into: string[]): void {
  ctx.on('console', (m) => {
    if (m.type() === 'error') into.push(`${m.page()?.url()}: ${m.text()}`);
  });
  ctx.on('weberror', (e) => into.push(`${e.page()?.url()}: ${e.error().message}`));
}

/** A publisher-like EAN-13 no other run used (Egyptian prefix 622 + random digits + the check digit). */
function randomEan(): string {
  const body = `622${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  return `${body}${eanCheckDigit(body)}`;
}

/** A scanner: the code typed fast, then Enter, with no text field focused (the page itself catches it). */
async function scan(page: Page, code: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
}

test('camera scanning at the reception: a card QR opens the student, a book EAN lands in «الكتب», cancel and errors', async ({ page }, testInfo) => {
  const t = target(testInfo);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const today = cairoToday();
  const ean = randomEan();
  const browsers: Browser[] = [];

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
    return createCenter(page, t.consoleUrl, uniqueCenter(), t.platformUrl);
  });
  const owner = await test.step('the owner signs in', async () =>
    ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

  const setup = await test.step('a group, an enrolled student, a book with an EAN, a goods receipt (API)', async () => {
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
    const receipt = await owner.post<GoodsReceiptResponse>(API.inventory.receipts, { lines: [{ itemId: book.id, qty: 5, unitCost: 40 }] });
    expect(receipt.receiptNo).toMatch(/^GR-/);
    return { code, bookId: book.id };
  });

  // the camera pictures, drawn for this run's student and book
  const cardVideo = testInfo.outputPath('card.y4m');
  const bookVideo = testInfo.outputPath('book.y4m');
  writeY4m(cardVideo, cardPicture(setup.code));
  writeY4m(bookVideo, bookPicture(ean));
  const signedIn = await page.context().storageState();

  /** /pos in a Chromium whose camera plays `video` (none: Chromium's test pattern), signed in as the owner */
  const openPos = async (video?: string, init?: { script: (code: string) => void; arg: string }): Promise<Page> => {
    const b = await cameraBrowser(video);
    browsers.push(b);
    const ctx = await b.newContext({ ...devices['Desktop Chrome'], locale: 'ar-EG', timezoneId: 'Africa/Cairo', storageState: signedIn });
    watchErrors(ctx, errors);
    await ctx.addInitScript(recordStreams);
    if (init) await ctx.addInitScript(init.script, init.arg);
    const p = await ctx.newPage();
    await p.goto(`${center.url}/pos`);
    await expect(p.getByTestId(TID.pos.page)).toBeVisible();
    return p;
  };

  try {
    await test.step('1. no camera here: the scanner says why; Esc closes it and the focus is back in the scan box', async () => {
      await page.goto(`${center.url}/pos`);
      await expect(page.getByTestId(TID.pos.page)).toBeVisible();
      const button = page.getByTestId(TID.pos.camera);
      await expect(button).toBeVisible();
      await expect(button).toHaveAccessibleName('مسح بالكاميرا');
      await button.click();
      const dialog = page.getByTestId(TID.pos.cameraScan.dialog);
      await expect(dialog).toBeVisible();
      const error = dialog.getByTestId(TID.pos.cameraScan.error);
      await expect(error).toBeVisible();
      // the suite's headless Chromium has no media capture at all (NotSupportedError); a desktop without a webcam says
      // «لا توجد كاميرا», a refused permission the site-settings hint
      const why: Record<string, string> = {
        unsupported: 'هذا المتصفح لا يدعم الكاميرا. استخدم أحدث إصدار من Chrome أو Safari.',
        noCamera: 'لا توجد كاميرا في هذا الجهاز.',
        denied: 'اسمح للمتصفح باستخدام الكاميرا من إعدادات الموقع ثم حاول مرة أخرى.',
      };
      await expect(error).toHaveAttribute('data-error', /^(unsupported|noCamera|denied)$/);
      const code = (await error.getAttribute('data-error'))!;
      await expect(error).toContainText('تعذّر تشغيل الكاميرا');
      await expect(error).toContainText(why[code]!);
      await expect(dialog.getByTestId(TID.pos.cameraScan.retry)).toHaveCount(code === 'unsupported' ? 0 : 1);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId(TID.pos.scan)).toBeFocused();
    });

    const cam = await test.step('2. the card\'s QR in full screen: read, the scanner closes, the student\'s card opens, the camera stops', async () => {
      const p = await openPos(cardVideo);
      // the reception screen's own full screen (tui-root), as on a front-desk PC
      if (!(await p.evaluate(() => !!document.fullscreenElement))) await p.getByTestId(TID.pos.fullscreen).click();
      await expect.poll(() => p.evaluate(() => document.fullscreenElement?.tagName ?? null)).toBe('TUI-ROOT');
      // where the scanner appears (it may read and close before a poll sees it): inside the full-screen element
      await p.evaluate((id) => {
        const w = window as unknown as { __camSeen: { inFullscreen: boolean } | null };
        w.__camSeen = null;
        new MutationObserver(() => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          if (el && !w.__camSeen) w.__camSeen = { inFullscreen: !!document.fullscreenElement?.contains(el) };
        }).observe(document.body, { childList: true, subtree: true });
      }, TID.pos.cameraScan.dialog);
      const lookup = p.waitForResponse((r) => new URL(r.url()).pathname === API.pos.lookup);
      await p.getByTestId(TID.pos.camera).click();
      const looked = await lookup;
      expect(new URL(looked.url()).searchParams.get('q')).toBe(setup.code);
      expect(await p.evaluate(() => (window as unknown as { __camSeen: unknown }).__camSeen)).toEqual({ inFullscreen: true });
      const dialog = p.getByTestId(TID.pos.cameraScan.dialog);
      await expect(dialog).toBeHidden();
      await expect(p.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
      await expect.poll(() => p.evaluate(streamState)).toEqual({ opened: 1, live: 0 });
      // a read is handled like a scanner's: the focus is not left in a box
      expect(await p.evaluate(() => document.activeElement?.tagName ?? null)).not.toBe('INPUT');
      return p;
    });
    await cam.context().close();

    await test.step('3. a book\'s EAN with the student on screen: the scan bar\'s camera, then the «الكتب» tab\'s', async () => {
      const p = await openPos(bookVideo);
      await scan(p, setup.code);
      await expect(p.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
      await p.getByTestId(TID.pos.camera).click();
      const dialog = p.getByTestId(TID.pos.cameraScan.dialog);
      await expect(dialog).toBeHidden({ timeout: 20_000 });
      // the book joined the basket and «الكتب» opened, as for a scanner's read
      const panel = p.getByTestId(TID.pos.books.panel);
      await expect(p.getByTestId(TID.pos.tab('books'))).toHaveAttribute('aria-selected', 'true');
      await expect(panel.getByTestId(TID.pos.books.line(setup.bookId, false))).toBeVisible();
      await expect(panel.getByTestId(TID.pos.books.qty(setup.bookId))).toHaveValue('1');
      // the same code within 1.5 s is the same scan: wait it out, then the tab's own camera button adds a second copy
      await p.waitForTimeout(1_600);
      await panel.getByTestId(TID.pos.books.camera).click();
      await expect(panel.getByTestId(TID.pos.books.qty(setup.bookId))).toHaveValue('2', { timeout: 20_000 });
      await expect(dialog).toBeHidden();
      await expect.poll(() => p.evaluate(streamState)).toEqual({ opened: 2, live: 0 });
      await p.screenshot({ path: testInfo.outputPath('camera-book.png') }).catch(() => undefined);
      await p.context().close();
    });

    await test.step('4. nothing to read, in full screen: the live scanner fills the screen; «إلغاء» closes it and stops the camera', async () => {
      const p = await openPos();
      if (!(await p.evaluate(() => !!document.fullscreenElement))) await p.getByTestId(TID.pos.fullscreen).click();
      await expect.poll(() => p.evaluate(() => document.fullscreenElement?.tagName ?? null)).toBe('TUI-ROOT');
      await p.getByTestId(TID.pos.camera).click();
      const dialog = p.getByTestId(TID.pos.cameraScan.dialog);
      await expect(dialog).toHaveAttribute('data-phase', 'live');
      expect(await p.evaluate((id) => !!document.fullscreenElement?.querySelector(`[data-testid="${id}"]`), TID.pos.cameraScan.dialog)).toBe(true);
      await expect.poll(async () => dialog.boundingBox()).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
      await expect(dialog.getByTestId(TID.pos.cameraScan.video)).toBeVisible();
      await expect.poll(() => p.evaluate(streamState)).toEqual({ opened: 1, live: 1 });
      await expect(dialog).toContainText('وجّه الكاميرا إلى رمز QR أو الرمز الشريطي');
      await p.screenshot({ path: testInfo.outputPath('camera-live.png') }).catch(() => undefined);
      await dialog.getByTestId(TID.pos.cameraScan.cancel).click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => p.evaluate(streamState)).toEqual({ opened: 1, live: 0 });
      await expect(p.getByTestId(TID.pos.card)).toHaveCount(0);
      await p.context().close();
    });
    await test.step('5. a browser with BarcodeDetector (Android, macOS): the native detector reads the framed canvas', async () => {
      // a stand-in for the Shape Detection API: it lists every format and «reads» the student's code on a drawn canvas
      const stub = (code: string) => {
        const w = window as unknown as { BarcodeDetector: unknown; __detectCalls: { canvas: boolean; w: number; formats: string[] }[] };
        w.__detectCalls = [];
        w.BarcodeDetector = class {
          constructor(private readonly opts: { formats: string[] }) {}
          static async getSupportedFormats() {
            return ['aztec', 'code_128', 'code_39', 'ean_13', 'ean_8', 'qr_code', 'upc_a', 'upc_e'];
          }
          async detect(source: unknown) {
            const c = source as HTMLCanvasElement;
            w.__detectCalls.push({ canvas: c instanceof HTMLCanvasElement, w: c.width, formats: this.opts.formats });
            return w.__detectCalls.length < 3 ? [] : [{ rawValue: code, format: 'qr_code' }];
          }
        };
      };
      const p = await openPos(undefined, { script: stub, arg: setup.code });
      await p.getByTestId(TID.pos.camera).click();
      await expect(p.getByTestId(TID.pos.cardName)).toContainText(STUDENT);
      const calls = await p.evaluate(() => (window as unknown as { __detectCalls: { canvas: boolean; w: number; formats: string[] }[] }).__detectCalls);
      expect(calls).toHaveLength(3);
      expect(calls[0]).toMatchObject({ canvas: true, formats: ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      expect(calls[0]!.w).toBeGreaterThan(0);
      await expect.poll(() => p.evaluate(streamState)).toEqual({ opened: 1, live: 0 });
      await p.context().close();
    });
  } finally {
    for (const b of browsers) await b.close().catch(() => undefined);
  }

  await test.step('6. no console errors', async () => {
    expect(errors).toEqual([]);
  });
});
