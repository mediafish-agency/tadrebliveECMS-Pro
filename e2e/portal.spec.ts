/**
 * «بوابة الطلاب وأولياء الأمور» — the student and guardian portal's web app (Phase 4, W6; docs/SAAS-DESIGN.md §7,
 * docs/CONTRACTS.md «Phase 4 (portal) — step 0»), end to end. Two parts:
 *
 *  A. the SPA against e2e/portal-api-mock.ts (the boot and every /api/portal call through Playwright's routing: no
 *     center, no DB — any server of the SPA: the dev server or the front door's production build and CSP):
 *     1. closed: the neutral page on every portal path, with NO portal call;
 *     2. the WhatsApp code sign-in at 390: the same answer for an unknown number, a wrong code, the privacy notice
 *        before any data, the students' cards, the student's tabs (no money tab by default), «الأجهزة», sign-out;
 *        the portal Bearer only, X-ECMS on the cookie calls, no staff token anywhere;
 *     3. codes off: «اطلب رابط الدخول من المركز», no request;
 *     4. a login link: the token leaves the address bar at once and reaches no request URL; a used link says so;
 *     5. money shown: the dues and the receipts' absolute /r/ links; a reload keeps the session (the cookie);
 *        a number that lost its students is signed out with the reason;
 *     6. the center's theme, the manifest link and the theme colour; English;
 *     7. every screen at 390 and 1440 (.tmp/qa/portal), 0 console errors but the expected 4xx answers.
 *  B. against the REAL portal API (A6 / A7): skipped while `POST /api/portal/auth/request` answers 501 (the p4-0
 *     skeletons) — the integrator runs it on the door once A6 and A7 are merged (the platform lists the center, the owner
 *     accepts the processor notice and switches the portal on, a student with a guardian mobile; the code from the
 *     fake Odoo's /__otp; a staff login link).
 *
 *   E2E_PLATFORM_URL=http://ecms.localhost:4343 npx playwright test --project=chromium e2e/portal.spec.ts   (dev server)
 *   E2E_PLATFORM_URL=http://ecms.localhost:4447 npx playwright test --project=chromium e2e/portal.spec.ts   (the door)
 */
import { mkdirSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, PORTAL_ERRORS, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, SITE_THEMES, TID, renderPortalNotice, type PortalLoginLinkResponse } from '@ecms/shared';
import { Api, centerAt, freshPage, otpCode, ownerApi, provisionCenter, setPlatformSetting, target, uniqueMobile, type Target } from './helpers/door.js';
import { expectTextContains } from './helpers/ui.js';
import { createPortalMock, installPortalMock, linkToken, type PortalMock, type PortalMockOptions } from './portal-api-mock.js';

test.describe.configure({ mode: 'serial' });

const SHOTS = '.tmp/qa/portal';
mkdirSync(SHOTS, { recursive: true });

let t: Target;
let origin: string;
test.beforeAll(async ({}, info) => {
  t = target(info);
  origin = centerAt('w6portal', t.platformUrl);
});

/** Console errors of a context, but the browser's own line for an expected 4xx answer (a wrong code, a used link). */
function consoleErrors(ctx: BrowserContext): string[] {
  const errors: string[] = [];
  ctx.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) errors.push(m.text());
  });
  ctx.on('weberror', (e) => errors.push(String(e.error())));
  return errors;
}

async function portal(browser: Browser, opts: Partial<PortalMockOptions> = {}, viewport = { width: 390, height: 844 }, lang: 'ar' | 'en' = 'ar') {
  const ctx = await browser.newContext({ viewport, locale: 'ar-EG', timezoneId: 'Africa/Cairo', isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
  // the reader's saved language (about:blank has no storage: the script runs there too)
  if (lang === 'en') await ctx.addInitScript(() => { try { localStorage.setItem('ecms.prefs', JSON.stringify({ lang: 'en' })); } catch { /* about:blank */ } });
  const errors = consoleErrors(ctx);
  const requests: string[] = [];
  ctx.on('request', (r) => requests.push(r.url()));
  const m = createPortalMock({ origin, ...opts });
  await installPortalMock(ctx, m);
  const page = await ctx.newPage();
  return { ctx, page, m, errors, requests };
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

/** The number → «إرسال الرمز» → the code → in. */
async function signInWithCode(page: Page, m: PortalMock, phone = '01012345678'): Promise<void> {
  await page.getByTestId(TID.portal.phone).fill(phone);
  await page.getByTestId(TID.portal.requestCode).click();
  await page.getByTestId(TID.portal.code).fill(m.opts.code);
}

/** A data call: a student section or the students' list. */
const isData = (path: string) => path === API.portal.children || path.startsWith('/api/portal/student/');

test.describe('A. the portal against the API mock', () => {
  test('a closed portal: the neutral page on every portal path, no portal call', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { open: false });
    for (const path of ['/portal', '/portal/login', '/portal/s/101', '/portal/devices']) {
      await page.goto(`${origin}${path}`);
      await expect(page.getByTestId(TID.portal.disabled)).toBeVisible();
      await expect(page.getByTestId(TID.portal.disabled)).toContainText('البوابة غير مفعّلة لهذا المركز');
    }
    await shot(page, 'closed-390');
    expect(m.calls.filter((c) => c.path.startsWith('/api/portal'))).toEqual([]);
    // switched off since the boot: config answers 404 → the same page, and nothing else is asked
    const off = await portal(browser, { configDisabled: true });
    await off.page.goto(`${origin}/portal/login`);
    await expect(off.page.getByTestId(TID.portal.disabled)).toBeVisible();
    expect(off.m.calls.map((c) => c.path).filter((p) => p !== '/api/boot')).toEqual([API.portal.auth.config]);
    expect(errors).toEqual([]);
    await ctx.close();
    await off.ctx.close();
  });

  test('the WhatsApp code sign-in, the privacy notice, the students, the tabs, «الأجهزة», sign-out (390)', async ({ browser }) => {
    const { ctx, page, m, errors, requests } = await portal(browser);
    await page.goto(`${origin}/portal/s/101?tab=marks`);
    // no session (refresh 204) → the login page; the address it wanted is kept for after the sign-in
    await expect(page).toHaveURL(/\/portal\/login$/);
    await expect(page.getByTestId(TID.portal.phone)).toBeVisible();
    await shot(page, 'login-390');

    // an unknown number gets the same answer and the same page as a linked one
    await page.getByTestId(TID.portal.phone).fill('01198765432');
    await page.getByTestId(TID.portal.requestCode).click();
    await expect(page.getByTestId(TID.portal.code)).toBeVisible();
    const unknownText = await page.locator('.sent').innerText();
    await page.getByRole('button', { name: 'تغيير الرقم' }).click();
    await page.getByTestId(TID.portal.phone).fill('01012345678');
    await page.getByTestId(TID.portal.requestCode).click();
    await expect(page.getByTestId(TID.portal.code)).toBeVisible();
    expect((await page.locator('.sent').innerText()).replace(/[\d\s\u00a0\u200e\u2066-\u2069]/g, '')).toBe(unknownText.replace(/[\d\s\u00a0\u200e\u2066-\u2069]/g, ''));
    await expect(page.locator('.sent')).toContainText('تم إرسال رمز التحقق عبر واتساب');
    await expect(page.getByTestId(TID.portal.resend)).toHaveAttribute('data-resend', 'wait');
    const req = m.calls.filter((c) => c.path === API.portal.auth.request);
    expect(req.map((c) => c.body)).toEqual([{ phone: '+201198765432', lang: 'ar' }, { phone: '+201012345678', lang: 'ar' }]);
    await shot(page, 'code-390');

    // a wrong code, then the right one
    await page.getByTestId(TID.portal.code).fill('111111');
    await expect(page.getByTestId(TID.portal.loginError)).toContainText('رمز التحقق غير صحيح');
    await page.getByTestId(TID.portal.code).fill(m.opts.code);

    // first sign-in: the privacy notice before any data
    await expect(page.getByTestId(TID.portal.notice)).toBeVisible();
    // P1's current text, every paragraph (however many), the center's name filled in
    for (const para of renderPortalNotice(PORTAL_PRIVACY_NOTICE, 'ar', m.config.center.nameAr)) await expect(page.getByTestId(TID.portal.notice)).toContainText(para);
    await shot(page, 'notice-390');
    expect(m.calls.filter((c) => isData(c.path))).toEqual([]);
    await page.getByTestId(TID.portal.noticeAccept).click();

    // back to where the visitor was going: the student, the marks tab
    await expect(page).toHaveURL(/\/portal\/s\/101\?tab=marks$/);
    await expect(page.getByTestId(TID.portal.section('marks'))).toBeVisible();
    // the tabs: the six sections, no money (showMoney is off)
    for (const key of ['overview', 'attendance', 'marks', 'results', 'exams', 'schedule', 'lms']) await expect(page.getByTestId(TID.portal.tab(key))).toBeVisible();
    await expect(page.getByTestId(TID.portal.tab('money'))).toHaveCount(0);

    // the students' cards: one guardian sign-in lists every child
    await page.getByRole('link', { name: 'الطلاب' }).first().click();
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    await expect(page.getByTestId(TID.portal.child(102))).toBeVisible();
    await expectTextContains(page.getByTestId(TID.portal.child(101)), '91.6%');
    await expectTextContains(page.locator('.me'), '010****5678');
    await shot(page, 'home-390');

    await page.getByTestId(TID.portal.child(101)).click();
    await expectTextContains(page.getByTestId(TID.portal.attendanceRate), '91.6%');
    await expect(page.getByTestId(TID.portal.nextSession)).toBeVisible();
    for (const key of ['attendance', 'marks', 'exams', 'results', 'schedule', 'lms']) {
      await page.getByTestId(TID.portal.tab(key)).click();
      await expect(page.getByTestId(TID.portal.section(key))).toBeVisible();
      await shot(page, `student-${key}-390`);
    }
    // the attendance history pages by 50: «عرض المزيد»
    await page.getByTestId(TID.portal.tab('attendance')).click();
    await expect(page.getByTestId(TID.portal.section('attendance')).locator('li.row')).toHaveCount(50);
    await page.getByRole('button', { name: 'عرض المزيد' }).click();
    await expect(page.getByTestId(TID.portal.section('attendance')).locator('li.row')).toHaveCount(64);
    // the child switcher
    await page.getByTestId(TID.portal.child(102)).click();
    await expect(page).toHaveURL(/\/portal\/s\/102\?tab=attendance$/);
    await expect(page.getByTestId(TID.portal.section('attendance'))).toContainText('لا يوجد سجل حضور بعد');

    // «الأجهزة»
    await page.goto(`${origin}/portal/devices`);
    await expect(page.getByTestId(TID.portal.devices)).toBeVisible();
    await expect(page.getByTestId(TID.portal.device(7))).toBeVisible();
    await page.getByTestId(TID.portal.deviceEnd(7)).click();
    await expect(page.getByTestId(TID.portal.device(7))).toHaveCount(0);
    await page.getByTestId(TID.portal.endOthers).click();
    await expect(page.getByText('هل تريد تسجيل الخروج من جميع الأجهزة الأخرى؟')).toBeVisible();
    await shot(page, 'devices-confirm-390');
    await page.getByTestId(TID.portal.endOthers).click();
    await expect(page.getByText('تم تسجيل الخروج من الأجهزة الأخرى.')).toBeVisible();
    expect(m.sessions.every((s) => s.current)).toBe(true);

    // sign-out
    await page.getByTestId(TID.portal.logout).click();
    await expect(page).toHaveURL(/\/portal\/login$/);
    await expect(page.getByText('تم تسجيل الخروج.')).toBeVisible();
    expect(m.cookie).toBe(false);

    // the contract on the wire
    for (const c of m.calls) {
      if (c.path === '/api/boot') continue;
      if (c.method === 'POST' && c.path.startsWith('/api/portal/auth/')) expect(c.xEcms, c.path).toBe('1');
      if (c.path.startsWith('/api/portal/auth/')) expect(c.auth, c.path).toBeNull();
      else expect(c.auth, c.path).toMatch(/^Bearer portal-token-\d+$/);
      expect(c.lang, c.path).toBe('ar');
    }
    expect(requests.some((u) => /\/api\/auth\/(refresh|login)/.test(u))).toBe(false); // the staff session never runs here
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('codes off: «اطلب رابط الدخول من المركز» and no request', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { otpAvailable: false, theme: { key: 'academic' } });
    await page.goto(`${origin}/portal/login`);
    await expect(page.getByTestId(TID.portal.noOtp)).toBeVisible();
    await expect(page.getByTestId(TID.portal.noOtp)).toContainText('اطلب رابط الدخول من المركز');
    await expect(page.getByTestId(TID.portal.phone)).toHaveCount(0);
    expect(m.calls.filter((c) => c.path === API.portal.auth.request)).toEqual([]);
    // the center's website look: «أكاديمي» draws a brand header in its primary colour
    await expect(page.locator('header.bar')).toHaveCSS('background-color', 'rgb(31, 58, 104)');
    await shot(page, 'codes-off-academic-390');
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('a login link: the token leaves the address bar at once, signs in once, and never reaches a request URL', async ({ browser }) => {
    const token = linkToken('w6e2elink');
    const { ctx, page, m, errors, requests } = await portal(browser, { linkTokens: [token], noticeAccepted: PORTAL_PRIVACY_NOTICE.version, theme: { key: 'fresh' } }, { width: 1440, height: 900 });
    await page.goto(`${origin}/portal/login#t=${token}`);
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(m.calls.filter((c) => c.path === API.portal.auth.link).map((c) => c.body)).toEqual([{ token }]);
    expect(requests.filter((u) => u.includes(token))).toEqual([]);
    await shot(page, 'link-fresh-home-1440');
    // the same link again (it was used): the reason, then the browser's own session takes over
    await page.goto(`${origin}/portal/login#t=${token}`);
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
    // signed out, a used link shows why
    await page.getByTestId(TID.portal.logout).click();
    await page.goto(`${origin}/portal/login#t=${token}`);
    await expect(page.getByTestId(TID.portal.loginError)).toContainText('رابط الدخول غير صالح أو انتهت صلاحيته');
    await shot(page, 'link-used-1440');
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('money shown: dues and receipts with absolute /r/ links; a reload keeps the session; a number that lost its students is signed out', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { showMoney: true, noticeAccepted: PORTAL_PRIVACY_NOTICE.version }, { width: 1440, height: 900 });
    await page.goto(`${origin}/portal/login`);
    await signInWithCode(page, m);
    await page.getByTestId(TID.portal.child(101)).click();
    await page.getByTestId(TID.portal.tab('money')).click();
    await expectTextContains(page.getByTestId(TID.portal.section('balance')), '350');
    const link = page.getByTestId(TID.portal.section('receipts')).getByRole('link', { name: 'عرض الإيصال' }).first();
    await expect(link).toHaveAttribute('href', new RegExp(`^${origin.replace(/[.:/]/g, '\\$&')}/r/[A-Za-z0-9_-]{43}$`));
    await expect(link).toHaveAttribute('target', '_blank');
    await shot(page, 'student-money-1440');
    // a reload: the refresh cookie brings the session back, no login form
    await page.reload();
    await expect(page.getByTestId(TID.portal.section('balance'))).toBeVisible();
    expect(m.calls.filter((c) => c.path === API.portal.auth.refresh).length).toBeGreaterThan(0);
    // the center corrected the guardian's number: the next call ends the session with the reason
    m.revoked = true;
    await page.getByTestId(TID.portal.tab('schedule')).click();
    await expect(page).toHaveURL(/\/portal\/login$/);
    await expect(page.getByText(PORTAL_ERRORS.portal_no_access.message.ar)).toBeVisible();
    expect(errors.filter((e) => !/status of 401/.test(e))).toEqual([]);
    await ctx.close();
  });

  test('sections the center switched off: no tab, no figure, no request; another family\'s student is «غير متاح»', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { noticeAccepted: PORTAL_PRIVACY_NOTICE.version, sections: { attendance: false, lms: false } });
    await page.goto(`${origin}/portal/login`);
    await signInWithCode(page, m);
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    await expect(page.getByTestId(TID.portal.child(101))).not.toContainText('نسبة الحضور');
    await page.getByTestId(TID.portal.child(101)).click();
    await expect(page.getByTestId(TID.portal.nextSession)).toBeVisible();
    await expect(page.getByTestId(TID.portal.attendanceRate)).toHaveCount(0);
    await expect(page.getByTestId(TID.portal.tab('attendance'))).toHaveCount(0);
    await expect(page.getByTestId(TID.portal.tab('lms'))).toHaveCount(0);
    await expect(page.getByTestId(TID.portal.tab('money'))).toHaveCount(0);
    expect(m.calls.filter((c) => /\/(attendance|lms|balance|receipts)$/.test(c.path))).toEqual([]);
    // a student this number does not see: the neutral page, the way back
    await page.goto(`${origin}/portal/s/999`);
    await expect(page.getByText('بيانات هذا الطالب غير متاحة')).toBeVisible();
    await shot(page, 'student-not-found-390');
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('the head: the per-center manifest, the theme colour; English', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { noticeAccepted: PORTAL_PRIVACY_NOTICE.version, theme: { key: 'fresh' } }, { width: 1440, height: 900 }, 'en');
    await page.goto(`${origin}/portal/login`);
    await expect(page.getByTestId(TID.portal.phone)).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', API.portal.auth.manifest);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', SITE_THEMES.fresh.tokens.primary);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { name: 'Sign in to the portal' })).toBeVisible();
    await signInWithCode(page, m);
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    expect(m.calls.filter((c) => isData(c.path)).every((c) => c.lang === 'en')).toBe(true);
    await shot(page, 'home-en-1440');
    await page.getByTestId(TID.portal.lang).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: 'الطلاب' })).toBeVisible();
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('every screen at 1440', async ({ browser }) => {
    const { ctx, page, m, errors } = await portal(browser, { showMoney: true }, { width: 1440, height: 900 });
    await page.goto(`${origin}/portal/login`);
    await shot(page, 'login-1440');
    await signInWithCode(page, m);
    await expect(page.getByTestId(TID.portal.notice)).toBeVisible();
    await shot(page, 'notice-1440');
    await page.getByTestId(TID.portal.noticeAccept).click();
    await expect(page.getByTestId(TID.portal.child(101))).toBeVisible();
    await shot(page, 'home-1440');
    await page.getByTestId(TID.portal.child(101)).click();
    for (const key of ['overview', 'attendance', 'marks', 'exams', 'results', 'schedule', 'lms', 'money']) {
      await page.getByTestId(TID.portal.tab(key)).click();
      await expect(page.getByTestId(TID.portal.section(key === 'money' ? 'balance' : key))).toBeVisible();
      await shot(page, `student-${key}-1440`);
    }
    await page.goto(`${origin}/portal/devices`);
    await expect(page.getByTestId(TID.portal.device(7))).toBeVisible();
    await shot(page, 'devices-1440');
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

/* ---------------------------------------------------------------- B. the real portal API (A6 / A7) */

test.describe('B. the portal against the real API', () => {
  let center: Awaited<ReturnType<typeof provisionCenter>>;
  let staff: Api;
  let owner: Api;
  const guardian = uniqueMobile();

  test.beforeAll(async () => {
    test.skip(!t.ownerEmail, 'no platform owner (E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD)');
    owner = await ownerApi(t);
    center = await provisionCenter(owner, { nameAr: 'مركز بوابة الاختبار', platform: t.platformUrl });
    await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(owner, 'portal', (v) => ({ ...v, tenantIds: [...v.tenantIds, center.tenantId] }));
    staff = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
    // A6 / A7 not merged yet: the p4-0 skeletons answer 501 — this part waits for the integrator
    const probe = await staff.raw('POST', API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version });
    test.skip(probe.status() === 501, 'the portal API is the p4-0 skeleton (501): run part B once A6 and A7 are merged');
    expect(probe.ok(), await probe.text()).toBe(true);
    await staff.put(API.portalAdmin.settings, { enabled: true });
    await staff.post(API.m('student'), { nameAr: 'يوسف أحمد سالم', guardianPhone: guardian.local });
  });

  test.afterAll(async () => {
    if (owner && center) await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(owner, 'portal', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
  });

  test('the guardian signs in with the WhatsApp code, accepts the notice and sees the student; a staff login link works too', async ({ browser }) => {
    const { page, ctx, w } = await freshPage(browser, { viewport: { width: 390, height: 844 }, platform: t.platformUrl });
    await page.goto(`${center.url}/portal/login`);
    const since = Date.now();
    await page.getByTestId(TID.portal.phone).fill(guardian.local);
    await page.getByTestId(TID.portal.requestCode).click();
    await page.getByTestId(TID.portal.code).fill(await otpCode(guardian.e164, since, 'portal_login'));
    await page.getByTestId(TID.portal.noticeAccept).click();
    await expect(page.getByText('يوسف أحمد سالم')).toBeVisible();
    await page.getByTestId(TID.portal.logout).click();
    await expect(page).toHaveURL(/\/portal\/login$/);

    // the front desk's one-time link (A6), opened on a fresh device
    const students = await staff.search<{ id: number }>('student', { domain: [['nameAr', '=', 'يوسف أحمد سالم']] });
    const link = await staff.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId: students.records[0]!.id, phone: guardian.e164 });
    expect(link.url).toMatch(/\/portal\/login#t=[A-Za-z0-9_-]{43}$/);
    const other = await freshPage(browser, { viewport: { width: 390, height: 844 }, platform: t.platformUrl });
    await other.page.goto(link.url);
    await expect(other.page.getByText('يوسف أحمد سالم')).toBeVisible();
    expect(new URL(other.page.url()).hash).toBe('');
    expect(w.errors).toEqual([]);
    expect(other.w.errors).toEqual([]);
    await ctx.close();
    await other.ctx.close();
  });
});
