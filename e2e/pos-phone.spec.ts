/**
 * The reception screen «شاشة الاستقبال» (/pos) on a phone (390 × 844, touch), in Arabic and in English, with the cashier's
 * shift open (the header's shift chip: its number over the cash expected now) and a student's card open after a scan:
 *   1. nothing is wider than the screen: the page never zooms out or scrolls sideways (nor does tui-root, the app's scroller),
 *      and no box of the screen reaches past either edge — the regression: the page's grid had an `auto` column, which took
 *      the scan box's min-content (its input's own ~20 characters of the big font), so at 390 the whole screen was 445px wide
 *      (English cut at the right edge, Arabic zoomed out); every button is at least 44px tall (or has a 44px hitbox), and the
 *      card's mobile numbers stay on one line;
 *   2. «مسح بالكاميرا» is on screen and opens the scanner (this headless Chromium has no camera: it says why);
 *   3. the «الكتب» tab opens with a tap (nothing covers it) and a book goes in the basket; still nothing wider than the screen;
 *   4. «إيرادات ومصروفات أخرى» and «إغلاق الوردية» open inside the screen;
 *   5. no console errors.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4300 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/pos-phone.spec.ts
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API, TID, cairoToday, type AccOptions, type GoodsReceiptResponse, type RecordData, type ScheduleSlot, type ShiftDto,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter, type ProvisionedCenter } from './helpers/platform.js';
import { pathIs } from './helpers/ui.js';

const PHONE = { width: 390, height: 844 };
const STUDENT = { ar: 'عبد الرحمن محمد عبد العزيز الشناوي', en: 'Abdelrahman Mohamed Abdelaziz El-Shennawy' };
const BOOK = { ar: 'كتاب الجبر والهندسة الفراغية للصف الثالث الثانوي', en: 'Algebra and Solid Geometry, Secondary 3', price: 1250 };
const FLOAT = 12_345.5;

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

/**
 * What does not fit a `width`-wide screen: the page's own width (a phone zooms out to show a wider layout), any sideways
 * scroller, any visible box past an edge (the outermost one of each branch), any button under 44px tall without a 44px hitbox,
 * a number of the student's card (a mobile) broken across two lines.
 */
async function misfits(page: Page, width: number): Promise<string[]> {
  return page.evaluate(({ W, card }) => {
    const name = (e: Element) => {
      const id = e.getAttribute('data-testid');
      const cls = typeof e.className === 'string' ? e.className.split(/\s+/).filter((c) => c && !c.startsWith('_') && !c.startsWith('ng-')).slice(0, 2).join('.') : '';
      return `${e.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${id ? `[${id}]` : ''}`;
    };
    const shown = (e: Element) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const bad: string[] = [];
    const doc = document.documentElement;
    if (innerWidth > W) bad.push(`the layout viewport is ${innerWidth}px wide (zoomed out)`);
    if (doc.scrollWidth > W) bad.push(`the page is ${doc.scrollWidth}px wide`);
    const boxes = [...document.querySelectorAll('body *')].filter((e) => !e.closest('.print-slot, svg') && shown(e));
    for (const e of boxes) {
      if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) continue;
      const ox = getComputedStyle(e).overflowX;
      if ((ox === 'auto' || ox === 'scroll') && e.scrollWidth > e.clientWidth + 1) bad.push(`${name(e)} scrolls sideways (${e.scrollWidth} > ${e.clientWidth})`);
    }
    const out = boxes.filter((e) => {
      const r = e.getBoundingClientRect();
      return r.right > W + 1 || r.left < -1;
    });
    for (const e of out) {
      if (out.includes(e.parentElement!)) continue;
      const r = e.getBoundingClientRect();
      bad.push(`${name(e)} spans ${Math.round(r.left)}…${Math.round(r.right)}`);
    }
    for (const b of document.querySelectorAll('button')) {
      if (b.closest('.print-slot') || !shown(b)) continue;
      const after = getComputedStyle(b, '::after');
      const hitbox = after.content !== 'none' && after.position === 'absolute' && after.display !== 'none' ? parseFloat(after.height) || 0 : 0;
      const h = Math.max(b.getBoundingClientRect().height, hitbox);
      if (h < 43.5) bad.push(`${name(b)} «${(b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 30)}» is ${Math.round(h)}px tall`);
    }
    // the card's mobiles, codes and amounts stay on one line
    for (const n of document.querySelectorAll(`[data-testid="${card}"] bdi[dir="ltr"]`)) {
      if (new Set([...n.getClientRects()].map((r) => Math.round(r.top))).size > 1) bad.push(`«${n.textContent}» breaks across lines`);
    }
    return bad;
  }, { W: width, card: TID.pos.card });
}

async function expectFits(page: Page, what: string): Promise<void> {
  await expect.poll(() => misfits(page, PHONE.width), { message: `${what}: fits ${PHONE.width}px` }).toEqual([]);
}

/** The owner on a phone (390 × 844, touch), signed in through the login page. */
async function phone(browser: Browser, center: ProvisionedCenter, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors);
  await ctx.addInitScript(() => {
    window.print = () => undefined;
  });
  const page = await ctx.newPage();
  await page.goto(`${center.url}/login`);
  await page.getByTestId(TID.login.login).fill(center.ownerPhone);
  await page.getByTestId(TID.login.password).fill(center.ownerPassword);
  const signedIn = page.waitForResponse((r) => pathIs(r.url(), API.auth.login) && r.request().method() === 'POST');
  await page.getByTestId(TID.login.submit).click();
  expect((await signedIn).ok()).toBe(true);
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  return page;
}

test('reception screen on a phone: no sideways overflow with a shift open and a student loaded, in Arabic and English', async ({ page, browser }) => {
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

  const setup = await test.step('a group meeting now, a student with a long name, a book in stock, the owner\'s shift open (API)', async () => {
    const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
    const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
    const subject = await create('subject', { nameAr: 'الرياضيات' });
    const teacher = await create('teacher', { nameAr: 'سامح فؤاد عبد الحميد', title: 'mr' });
    const slots: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: cairoTime(-5), end: cairoTime(115) }));
    const group = await create('group', {
      name: 'رياضيات الثالث الثانوي - مجموعة السبت', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id,
      capacity: 20, startDate: `${today.slice(0, 7)}-01`, schedule: slots,
    });
    const s = await create('student', {
      nameAr: STUDENT.ar, nameEn: STUDENT.en, gradeId: grade.id, phone: '01012345678', guardianPhone: '01198765432', guardianName: 'محمد عبد العزيز الشناوي',
    });
    await owner.post(API.groups.enroll(group.id), { studentIds: [s.id], startDate: `${today.slice(0, 7)}-01` });
    const code = String((await owner.get('student', s.id))['code']);
    const book = await create('inv-item', { nameAr: BOOK.ar, nameEn: BOOK.en, kind: 'book', price: BOOK.price });
    await owner.post<GoodsReceiptResponse>(API.inventory.receipts, { lines: [{ itemId: book.id, qty: 10, unitCost: 900 }] });
    const options = await owner.getJson<AccOptions>(API.acc.options);
    expect(options.live).toBe(true);
    const shift = await owner.attempt<ShiftDto>(API.acc.openShift, { drawerId: options.drawers[0]!.id, openingFloat: FLOAT, floatReason: 'رصيد البداية' });
    expect(shift.status).toBe(201);
    return { code, bookId: book.id, shiftNo: shift.json.shiftNo };
  });

  for (const lang of ['ar', 'en'] as const) {
    await test.step(`${lang}: the shift chip, a scanned student's card, «مسح بالكاميرا», «الكتب», the cash panel and the close dialog fit 390px`, async () => {
      // the user's saved language (it wins over the device's), then a phone signed in
      await owner.patch(API.settings.me, { lang });
      const p = await phone(browser, center, errors);
      await p.goto(`${center.url}/pos`);
      await expect(p.getByTestId(TID.pos.page)).toBeVisible();
      await expect(p.locator('html')).toHaveAttribute('lang', lang === 'ar' ? 'ar-EG' : 'en');
      const chip = p.getByTestId(TID.pos.shift.chip);
      await expect(chip).toHaveAttribute('data-shift', 'open');
      await expect(chip).toContainText(setup.shiftNo);
      await expect(chip).toContainText(lang === 'ar' ? 'المتوقع' : 'Expected');
      await expectFits(p, `${lang} idle`);

      // a scanner's read (typed fast + Enter, nothing focused) opens the card
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      await p.keyboard.type(setup.code);
      await p.keyboard.press('Enter');
      await expect(p.getByTestId(TID.pos.cardName)).toContainText(lang === 'ar' ? STUDENT.ar : STUDENT.en);
      await expect(p.getByTestId(TID.pos.collect)).toBeVisible();
      await expectFits(p, `${lang} card`);

      // «مسح بالكاميرا»: on screen, and it opens the scanner
      const camera = p.getByTestId(TID.pos.camera);
      await expect(camera).toBeInViewport({ ratio: 1 });
      await camera.click();
      const scanner = p.getByTestId(TID.pos.cameraScan.dialog);
      await expect(scanner.getByTestId(TID.pos.cameraScan.error)).toBeVisible();
      await expectFits(p, `${lang} camera scanner`);
      // closed with its own button (Esc may leave full screen instead: the first scan asked for it)
      await scanner.getByTestId(TID.pos.cameraScan.cancel).click();
      await expect(scanner).toBeHidden();

      // «الكتب»: a tap opens the tab (no other box covers it), a book into the basket
      await p.getByTestId(TID.pos.tab('books')).click();
      const books = p.getByTestId(TID.pos.books.panel);
      await expect(books).toBeVisible();
      await books.getByTestId(TID.pos.books.search).fill(lang === 'ar' ? 'الجبر' : 'Algebra');
      await books.getByTestId(TID.pos.books.searchResult(setup.bookId)).click();
      await expect(books.getByTestId(TID.pos.books.line(setup.bookId, false))).toBeVisible();
      await expectFits(p, `${lang} books`);

      // «إيرادات ومصروفات أخرى» and «إغلاق الوردية» (opened and dismissed: nothing recorded)
      await p.getByTestId(TID.pos.cash.button).click();
      const cash = p.getByTestId(TID.pos.cash.dialog);
      await expect(cash.getByTestId(TID.pos.cash.amount)).toBeVisible();
      await expectFits(p, `${lang} cash panel`);
      await cash.getByRole('button', { name: lang === 'ar' ? 'إغلاق' : 'Close', exact: true }).click();
      await expect(cash).toBeHidden();
      await chip.click();
      const close = p.getByTestId(TID.pos.shift.closeDialog);
      await expect(close.getByTestId(TID.pos.shift.counted)).toBeVisible();
      await expectFits(p, `${lang} close dialog`);
      await close.getByRole('button', { name: lang === 'ar' ? 'إلغاء' : 'Cancel', exact: true }).click();
      await expect(close).toBeHidden();
      await p.context().close();
    });
  }

  expect(errors, errors.join('\n')).toEqual([]);
});
