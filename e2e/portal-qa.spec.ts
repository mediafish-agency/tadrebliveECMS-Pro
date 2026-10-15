/**
 * Q4 · 8 — the student and guardian portal in the browser, on the local FRONT DOOR (production's Caddy rules in the
 * center_site state, the production web build and its CSP, the real API: A6 / A7 / W6 / W7 integrated), against real
 * centers provisioned through the console API (docs/QA.md §7; run with `npx playwright test -c e2e/portal-qa.config.ts` —
 * Chromium and WebKit — or in the main config's front-door project, DOOR_ONLY, Chromium only):
 *
 *  1. a closed portal (a center the platform did not list): the neutral page on every portal path with NO portal API
 *     call, and the staff app shows nothing of the portal (no settings tab, no student tab);
 *  2. the whole guardian flow at 390 px (Chromium): the WhatsApp code from the fake Odoo, the privacy notice, exactly
 *     the family's children, every tab, another family's child «غير متاح» (its 404 is the one console line allowed),
 *     «الأجهزة», sign-out; no third-party request, no staff token / staff refresh anywhere, no horizontal scroll;
 *  3. a staff login link: the `#t=` fragment leaves the address bar BEFORE the page makes any API call (fetch / XHR
 *     record location.hash; the boot's own call is test 6), the token reaches no request URL or Referer (only the link POST's body) and no line of
 *     the door's access log; the history keeps no copy;
 *  4. @iphone — the same link flow in WebKit with the iPhone 13 profile, through every tab and «الأجهزة»;
 *  5. Q4-B2 (fixed in the final follow-up): a link whose `#` was percent-encoded on the way never puts its token in the
 *     door's log (Caddy's log_skip on /portal/login, every spelling) and the page is noindex;
 *  6. Q4-B3 (fixed in the final follow-up): the fragment leaves the address bar before ANY request, the boot's included
 *     (main.ts → portal-preload.ts strips it before bootstrapApplication and hands the token to the shell in memory).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, TID, type PortalLoginLinkResponse } from '@ecms/shared';
import { Api, doorAccessLog, freshPage, otpCode, ownerApi, provisionCenter, setPlatformSetting, target, uniqueMobile, watch, type DoorCenter, type Target, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const PHONE = { width: 390, height: 844 };
const SHOTS = '.tmp/qa/portal-qa';

let t: Target;
let open: DoorCenter;
let closed: DoorCenter;
let staff: Api;
let closedStaff: Api;
const guardian = uniqueMobile();
const otherGuardian = uniqueMobile();
const kids = { a1: 0, a2: 0, other: 0, closedKid: 0 };
const NAMES = { a1: 'سارة أحمد Q4', a2: 'يوسف أحمد Q4', other: 'خالد محمود Q4' };

/** The door's projects: this file's own config (portal-qa, portal-qa-iphone) and the main config's front-door (DOOR_ONLY). */
const isDoorProject = (name: string): boolean => name.startsWith('portal-qa') || name === 'front-door';
const onDoorProject = (): boolean => isDoorProject(test.info().project.name);

test.beforeAll(async ({}, info) => {
  t = target(info);
  test.skip(!isDoorProject(info.project.name), 'the door only: npm run e2e:door, or npx playwright test -c e2e/portal-qa.config.ts');
  const owner = await ownerApi(t);
  open = await provisionCenter(owner, { nameAr: `مركز بوابة Q4 ${Date.now().toString(36).slice(-4)}`, platform: t.platformUrl });
  closed = await provisionCenter(owner, { nameAr: `مركز مغلق Q4 ${Date.now().toString(36).slice(-4)}`, platform: t.platformUrl });
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(owner, 'portal', (v) => ({ allCenters: false, tenantIds: [...v.tenantIds.filter((id) => id !== closed.tenantId), open.tenantId] }));
  staff = await Api.login(open.url, open.ownerPhone, open.ownerPassword);
  expect((await staff.raw('POST', API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version })).ok()).toBe(true);
  await staff.put(API.portalAdmin.settings, { enabled: true });
  const grade = (await staff.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  kids.a1 = (await staff.post<{ id: number }>(API.m('student'), { nameAr: NAMES.a1, gradeId: grade.id, guardianPhone: guardian.local })).id;
  kids.a2 = (await staff.post<{ id: number }>(API.m('student'), { nameAr: NAMES.a2, gradeId: grade.id, guardianPhone: guardian.local })).id;
  kids.other = (await staff.post<{ id: number }>(API.m('student'), { nameAr: NAMES.other, gradeId: grade.id, guardianPhone: otherGuardian.local })).id;
  // the Lighthouse run of the portal (scripts/test/lighthouse.mjs --portal) uses this center
  if (info.project.name === 'portal-qa' || info.project.name === 'front-door') {
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(`${SHOTS}/lighthouse-target.json`, JSON.stringify({
      doorOrigin: open.url, slug: open.slug, tenantId: open.tenantId, ownerPhone: open.ownerPhone, ownerPassword: open.ownerPassword, studentId: kids.a1,
      phone: guardian.e164, noticeVersion: PORTAL_PRIVACY_NOTICE.version,
    }, null, 2));
  }
  closedStaff = await Api.login(closed.url, closed.ownerPhone, closed.ownerPassword);
  kids.closedKid = (await closedStaff.post<{ id: number }>(API.m('student'), { nameAr: 'طالب مركز مغلق', guardianPhone: guardian.local })).id;
});

test.afterAll(async () => {
  if (!open) return;
  await setPlatformSetting<{ allCenters: boolean; tenantIds: number[] }>(await ownerApi(t), 'portal', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== open.tenantId) }));
});

/** The browser's own console line for a portal answer the test asked for on purpose (status, path). */
const expected = (status: number, path: RegExp) => (e: string) => new RegExp(`status of ${status}`).test(e) && path.test(e);
/** the page of another family's child: its data call answers 404 (the browser logs the failed load on that page) */
const otherChild404 = () => (e: string) => /status of 404/.test(e) && (e.includes(`/portal/s/${kids.other}:`) || e.includes(`/api/portal/student/${kids.other}/`));
const unexpected = (w: Watch, ...allowed: ((e: string) => boolean)[]) => w.errors.filter((e) => !allowed.some((ok) => ok(e)));
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

/** Records, for every fetch / XHR the page makes, its URL and the address bar's fragment at that moment. */
async function recordHashes(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const w = window as unknown as { __q4calls: { url: string; hash: string; href: string }[] };
    w.__q4calls = [];
    const rec = (url: string) => w.__q4calls.push({ url: String(url), hash: location.hash, href: location.href });
    const f = window.fetch;
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      rec(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return f.call(window, input, init);
    }) as typeof window.fetch;
    const o = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      rec(String(url));
      return (o as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof XMLHttpRequest.prototype.open;
  });
}

async function issueLink(studentId: number, phone: string): Promise<{ url: string; token: string }> {
  const l = await staff.post<PortalLoginLinkResponse>(API.portalAdmin.links, { studentId, phone });
  expect(l.url).toMatch(new RegExp(`^${open.url.replace(/[.:/]/g, '\\$&')}/portal/login#t=[A-Za-z0-9_-]{43}$`));
  return { url: l.url, token: decodeURIComponent(l.url.split('#t=')[1]!) };
}

/** Every tab of a child, its section shown. */
async function everyTab(page: Page, id: number): Promise<void> {
  await page.getByTestId(TID.portal.child(id)).click();
  await expect(page).toHaveURL(new RegExp(`/portal/s/${id}`));
  for (const key of ['attendance', 'marks', 'exams', 'results', 'schedule', 'lms']) {
    await page.getByTestId(TID.portal.tab(key)).click();
    await expect(page.getByTestId(TID.portal.section(key))).toBeVisible();
  }
  // dues and receipts are off by default: no tab
  await expect(page.getByTestId(TID.portal.tab('money'))).toHaveCount(0);
}

test.describe('the portal on the door, against the real API', () => {
  test('1. a closed portal: the neutral page on every path, NO portal API call; the staff app shows nothing of it', async ({ browser }) => {
    test.skip(!onDoorProject());
    const { page, ctx, w } = await freshPage(browser, { viewport: PHONE, platform: t.platformUrl });
    for (const path of ['/portal', '/portal/login', `/portal/s/${kids.closedKid}`, '/portal/devices', `/portal/login#t=${'A'.repeat(43)}`]) {
      await page.goto(`${closed.url}${path}`);
      await expect(page.getByTestId(TID.portal.disabled)).toBeVisible();
      await expect(page.getByTestId(TID.portal.disabled)).toContainText('البوابة غير مفعّلة لهذا المركز');
    }
    const api = w.requests.filter((r) => new URL(r.url).pathname.startsWith('/api/'));
    expect(api.filter((r) => new URL(r.url).pathname.startsWith('/api/portal'))).toEqual([]);
    expect(new Set(api.map((r) => new URL(r.url).pathname))).toEqual(new Set([API.boot]));
    expect(w.thirdParty).toEqual([]);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, 'closed-390');
    expect(w.errors).toEqual([]);
    await ctx.close();

    // the staff app of the closed center: no portal settings tab, no «البوابة» tab on the student
    const s = await freshPage(browser, { platform: t.platformUrl });
    const { signIn } = await import('./helpers/door.js');
    await signIn(s.page, closed.url, closed.ownerPhone, closed.ownerPassword).catch((e: unknown) => {
      if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
    });
    await s.page.goto(`${closed.url}/settings/center`);
    await expect(s.page.getByTestId('settings-tab-general').or(s.page.locator('main'))).toBeVisible();
    await expect(s.page.getByTestId('settings-tab-portal')).toHaveCount(0);
    await s.page.goto(`${closed.url}/m/student/${kids.closedKid}`);
    await expect(s.page.getByText('طالب مركز مغلق').first()).toBeVisible();
    await expect(s.page.getByTestId(TID.form.tab('portal'))).toHaveCount(0);
    expect(s.w.requests.filter((r) => /\/api\/portal/.test(new URL(r.url).pathname))).toEqual([]);
    expect(s.w.errors).toEqual([]);
    await s.ctx.close();
  });

  test('2. the guardian at 390: the code, the notice, exactly the family, every tab, another family\'s child «غير متاح», «الأجهزة», sign-out', async ({ browser }) => {
    test.skip(!onDoorProject());
    const { page, ctx, w } = await freshPage(browser, { viewport: PHONE, platform: t.platformUrl });
    await page.goto(`${open.url}/portal/login`);
    await expect(page.getByTestId(TID.portal.phone)).toBeVisible();
    const since = Date.now();
    await page.getByTestId(TID.portal.phone).fill(guardian.local);
    await page.getByTestId(TID.portal.requestCode).click();
    await page.getByTestId(TID.portal.code).fill(await otpCode(guardian.e164, since, 'portal_login'));
    await expect(page.getByTestId(TID.portal.notice)).toBeVisible();
    await shot(page, 'notice-390');
    await page.getByTestId(TID.portal.noticeAccept).click();
    // exactly the two children of this number
    await expect(page.getByTestId(TID.portal.child(kids.a1))).toBeVisible();
    await expect(page.getByTestId(TID.portal.child(kids.a2))).toBeVisible();
    await expect(page.getByTestId(TID.portal.child(kids.other))).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(NAMES.other);
    await shot(page, 'home-390');
    await everyTab(page, kids.a1);
    await shot(page, 'student-390');
    expect(await noSideScroll(page)).toBe(true);
    // another family's child: the neutral «غير متاح», nothing of it
    await page.goto(`${open.url}/portal/s/${kids.other}`);
    await expect(page.getByText('بيانات هذا الطالب غير متاحة')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(NAMES.other);
    // «الأجهزة», then sign-out
    await page.goto(`${open.url}/portal/devices`);
    await expect(page.getByTestId(TID.portal.devices)).toBeVisible();
    await shot(page, 'devices-390');
    expect(await noSideScroll(page)).toBe(true);
    await page.getByTestId(TID.portal.logout).click();
    await expect(page).toHaveURL(/\/portal\/login$/);
    // the wire: no third party, never a staff token or the staff's refresh, the portal's bearer only on its data calls
    expect(w.thirdParty).toEqual([]);
    expect(w.requests.some((r) => /\/api\/auth\/(refresh|login|me)/.test(r.url))).toBe(false);
    // the one console line: the browser's own for the other family's child (its 404, asked on purpose)
    expect(unexpected(w, otherChild404())).toEqual([]);
    await ctx.close();
  });

  test('3. a login link: the fragment leaves the address bar before any API call; the token in no URL, Referer or log line', async ({ browser }) => {
    test.skip(!onDoorProject());
    const { url, token } = await issueLink(kids.a2, guardian.e164);
    const logBefore = doorAccessLog().length;
    const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const w = watch(ctx, t.platformUrl);
    const headers: { url: string; referer: string | undefined }[] = [];
    ctx.on('request', (r) => headers.push({ url: r.url(), referer: r.headers()['referer'] }));
    await recordHashes(ctx);
    const page = await ctx.newPage();
    await page.goto(url);
    await expect(page.getByTestId(TID.portal.notice).or(page.getByTestId(TID.portal.child(kids.a2)))).toBeVisible();
    if (await page.getByTestId(TID.portal.notice).isVisible()) await page.getByTestId(TID.portal.noticeAccept).click();
    await expect(page.getByTestId(TID.portal.child(kids.a2))).toBeVisible();
    // the address bar: no fragment; the page's API calls were all made without it
    expect(new URL(page.url()).hash).toBe('');
    const calls = await page.evaluate(() => (window as unknown as { __q4calls: { url: string; hash: string; href: string }[] }).__q4calls);
    // every PORTAL call went out with the fragment already gone (every call at all: Q4-B3, test 6)
    const portalCalls = calls.filter((c) => c.url.includes('/api/portal'));
    expect(portalCalls.length).toBeGreaterThan(1);
    expect(portalCalls.filter((c) => c.hash !== '' || c.href.includes(token)), JSON.stringify(portalCalls.slice(0, 3))).toEqual([]);
    expect(calls.some((c) => c.url.includes(API.portal.auth.link))).toBe(true);
    // the token: only in the link POST's body
    expect(headers.filter((h) => h.url.includes(token) || (h.referer ?? '').includes(token))).toEqual([]);
    const posts = w.requests.filter((r) => (r.postData ?? '').includes(token));
    expect(posts.map((r) => new URL(r.url).pathname)).toEqual([API.portal.auth.link]);
    // the history keeps no copy; a reload stays signed in without it
    expect(await page.evaluate(() => location.href)).not.toContain(token);
    await page.reload();
    await expect(page.getByTestId(TID.portal.child(kids.a2))).toBeVisible();
    // the door's access log never saw it
    await page.waitForTimeout(500);
    expect(doorAccessLog().slice(logBefore).includes(token)).toBe(false);
    expect(w.thirdParty).toEqual([]);
    expect(unexpected(w)).toEqual([]);
    await ctx.close();
  });

  test('4. @iphone WebKit (iPhone 13): the link, the notice, the family, every tab, «الأجهزة», sign-out', async ({ browser }) => {
    test.skip(!onDoorProject());
    test.skip(test.info().project.name === 'front-door', 'WebKit: the portal-qa-iphone project of e2e/portal-qa.config.ts');
    const { url, token } = await issueLink(kids.a1, guardian.e164);
    const ctx = await newIphoneContext(browser);
    const w = watch(ctx, t.platformUrl);
    await recordHashes(ctx);
    const page = await ctx.newPage();
    await page.goto(url);
    await expect(page.getByTestId(TID.portal.notice).or(page.getByTestId(TID.portal.child(kids.a1)))).toBeVisible();
    if (await page.getByTestId(TID.portal.notice).isVisible()) await page.getByTestId(TID.portal.noticeAccept).click();
    await expect(page.getByTestId(TID.portal.child(kids.a1))).toBeVisible();
    await expect(page.getByTestId(TID.portal.child(kids.other))).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe('');
    const calls = await page.evaluate(() => (window as unknown as { __q4calls: { url: string; hash: string }[] }).__q4calls);
    expect(calls.filter((c) => c.url.includes('/api/portal') && c.hash !== '')).toEqual([]);
    await shot(page, 'home-webkit-iphone');
    await everyTab(page, kids.a1);
    await shot(page, 'student-webkit-iphone');
    expect(await noSideScroll(page)).toBe(true);
    await page.goto(`${open.url}/portal/s/${kids.other}`);
    await expect(page.getByText('بيانات هذا الطالب غير متاحة')).toBeVisible();
    await page.goto(`${open.url}/portal/devices`);
    await expect(page.getByTestId(TID.portal.devices)).toBeVisible();
    await shot(page, 'devices-webkit-iphone');
    await page.getByTestId(TID.portal.logout).click();
    await expect(page).toHaveURL(/\/portal\/login$/);
    expect(w.thirdParty).toEqual([]);
    expect(w.requests.filter((r) => r.url.includes(token))).toEqual([]);
    expect(unexpected(w, otherChild404())).toEqual([]);
    await ctx.close();
  });

  test('6. Q4-B3 (fixed): the login link\'s fragment leaves the address bar before ANY request of the page (the boot included)', async ({ browser }) => {
    test.skip(!onDoorProject());
    const { url } = await issueLink(kids.a2, guardian.e164);
    const ctx = await browser.newContext({ viewport: PHONE, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    await recordHashes(ctx);
    const page = await ctx.newPage();
    await page.goto(url);
    await expect(page.getByTestId(TID.portal.child(kids.a2)).or(page.getByTestId(TID.portal.notice))).toBeVisible();
    const calls = await page.evaluate(() => (window as unknown as { __q4calls: { url: string; hash: string }[] }).__q4calls);
    await ctx.close();
    // the boot was among them, and the link was still redeemed (the token handed over in memory)
    expect(calls.some((c) => c.url.includes('/api/boot'))).toBe(true);
    expect(calls.some((c) => c.url.includes(API.portal.auth.link))).toBe(true);
    expect(calls.filter((c) => c.hash !== '').map((c) => c.url)).toEqual([]);
  });

  test('5. Q4-B2 (fixed): a link whose # was percent-encoded on the way never puts its token in the door\'s access log', async ({ browser }) => {
    test.skip(!onDoorProject());
    const { token } = await issueLink(kids.a2, guardian.e164);
    const { page, ctx } = await freshPage(browser, { viewport: PHONE, platform: t.platformUrl });
    const before = doorAccessLog().length;
    for (const path of [`/portal/login%23t=${token}`, `/portal/login%3Ft%3D${token}`, `/Portal/Login%23t%3D${token}`]) {
      const res = await page.goto(`${open.url}${path}`);
      expect(res?.headers()['x-robots-tag']).toBe('noindex, nofollow');
      await page.waitForTimeout(800);
    }
    // a marker after them: the log was written meanwhile
    await page.goto(`${open.url}/portal/devices?q4-b2-marker`);
    await expect.poll(() => doorAccessLog().slice(before).includes('q4-b2-marker')).toBe(true);
    await ctx.close();
    expect(doorAccessLog().slice(before).includes(token)).toBe(false);
  });
});

/** A WebKit context with the iPhone 13 profile (the project's browser is WebKit there). */
async function newIphoneContext(browser: Browser): Promise<BrowserContext> {
  const { defaultBrowserType: _d, ...iphone } = devices['iPhone 13'];
  void _d;
  return browser.newContext({ ...iphone, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
}

