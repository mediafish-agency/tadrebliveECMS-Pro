/**
 * Every link that existed before Phase 1 still works through production's Caddy rules (docs/SAAS-DESIGN.md §1.2–1.3,
 * §9 «links regression»): center hosts answer exactly as in Release 0 while the platform's root moved to ecms-site.
 * On a fresh center (made by the platform API, data set up through the center API):
 *  1. the public links, signed out: the receipt /r/<token> (and /admin/r/<token>) and the results /s/<token> — noindex,
 *     no session restored, no request of theirs carrying the token in its Referer (their icons included: docs/QA.md
 *     Q1-B2), kept out of the access log;
 *  2. the owner, signed in on the center: /pos, /print/cards, /print/receipt/<id> at the ROOT, /kiosk, and a
 *     notification's link opened under /admin stays under /admin;
 *  3. /download and /downloads (platform and center), the center's /login and /admin/login (the SPA, framing denied),
 *     the center's / (still the SPA, not ecms-site) and its robots.txt (Disallow: /);
 *  4. a custom-domain host (`<name>.localhost`, verified at once in development): its sign-in, the app and /r/<token>.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  API, SITE_RENDERER_HEADER, TID, cairoToday,
  type CollectPaymentResponse, type ReceiptData, type RecordData, type ResultsLinkResponse, type ScheduleSlot, type TenantDomainInfo,
} from '@ecms/shared';
import { Api, DOOR, doorAccessLog, freshPage, ownerApi, provisionCenter, runStamp, signIn, type DoorCenter, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial' });

const STUDENT = 'نورهان سامح الشافعي';
const DAILY: ScheduleSlot[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' }));
const SECRETARY = { name: 'منى عبد الرحمن', password: 'Secretary#2026x' };
/** the desktop manifest is stubbed: these checks are about the route, not about published installers */
const MANIFEST = { version: '0.1.0', publishedAt: '2026-10-04T16:12:00.000Z', files: [] };

let center: DoorCenter;
let customHost = '';
const data = { studentId: 0, paymentId: 0, receiptToken: '', resultsToken: '' };
const watches: Watch[] = [];

const pathOf = (page: Page): string => new URL(page.url()).pathname;

test.beforeAll(async () => {
  test.setTimeout(3 * 60_000);
  center = await provisionCenter(await ownerApi());
  const owner = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  const create = (model: string, values: Record<string, unknown>) => owner.post<RecordData & { id: number }>(API.m(model), values);
  const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
  const plan = (await owner.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
  const subject = await create('subject', { nameAr: 'الكيمياء' });
  const teacher = await create('teacher', { nameAr: 'سامي عبد الحميد', title: 'mr' });
  const group = await create('group', {
    name: 'كيمياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20,
    startDate: cairoToday(), schedule: DAILY,
  });
  const student = await create('student', { nameAr: STUDENT, gradeId: grade.id });
  await owner.post(API.groups.enroll(group.id), { studentIds: [student.id] });
  const paid = await owner.post<CollectPaymentResponse>(API.billing.collect, { studentId: student.id, amount: 250, method: 'cash' });
  const receipt = await owner.get<ReceiptData>(API.billing.receipt(paid.paymentId));
  const results = await owner.post<ResultsLinkResponse>(API.marks.regenerateLink(student.id));
  Object.assign(data, {
    studentId: student.id, paymentId: paid.paymentId,
    receiptToken: new URL(receipt.publicUrl).pathname.split('/r/')[1]!, resultsToken: new URL(results.resultsUrl).pathname.split('/s/')[1]!,
  });

  // a secretary collects a payment: the owner gets a notification with a router-level link
  const roles = await owner.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  const secretaryRole = roles.records.find((r) => r.key === 'secretary')!;
  const secretaryPhone = `011${String(Date.now() % 100_000_000).padStart(8, '0')}`;
  await owner.post('/api/users', { name: SECRETARY.name, phone: secretaryPhone, password: SECRETARY.password, roleIds: [secretaryRole.id] });
  const secretary = await Api.login(center.url, secretaryPhone, SECRETARY.password);
  await secretary.post(API.billing.collect, { studentId: student.id, amount: 100, method: 'cash' });

  // a custom domain: *.localhost passes the DNS check in development (dns-check.ts), and Chromium resolves it locally
  customHost = `q${runStamp()}.localhost`;
  const domain = await owner.post<TenantDomainInfo>('/api/settings/domains', { domain: customHost });
  const verified = await owner.post<TenantDomainInfo>(`/api/settings/domains/${domain.id}/verify`);
  expect(verified.verifiedAt).not.toBeNull();
  await Promise.all([owner.dispose(), secretary.dispose()]);
});

test.afterAll(() => {
  for (const w of watches) {
    expect(w.errors, 'console errors').toEqual([]);
    expect(w.thirdParty, 'third-party requests').toEqual([]);
  }
});

test('the public links, signed out: /r/<token>, /admin/r/<token>, /s/<token> (noindex, no session)', async ({ browser, request }) => {
  for (const path of [`/r/${data.receiptToken}`, `/admin/r/${data.receiptToken}`, `/s/${data.resultsToken}`, `/admin/s/${data.resultsToken}`]) {
    const res = await request.get(`${center.url}${path}`);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['x-robots-tag'], `${path} is never indexed`).toMatch(/noindex/);
    expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], `${path} is the SPA`).toBeUndefined();
  }
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  // every request's headers as the browser sent them (allHeaders: the network stack's own, Referer included)
  const sent: Promise<{ url: string; referer: string | undefined }>[] = [];
  ctx.on('request', (r) => sent.push(r.allHeaders().then((h) => ({ url: r.url(), referer: h['referer'] }), () => ({ url: r.url(), referer: undefined }))));
  /** the icon a Taiga icon mask shows: a data: URL on the public links, never a request (public-link-icons.ts) */
  const DRAWN_ICON = /^url\("data:image\/svg\+xml;charset=UTF-8,[^"]*%3Csvg[^"]*%3C(path|rect|circle|line|polyline)/;
  const iconOf = (testId: string) => page.getByTestId(testId).evaluate((el) => el.style.getPropertyValue('--t-icon-start'));
  for (const base of ['', '/admin']) {
    await page.goto(`${center.url}${base}/r/${data.receiptToken}`);
    await expect(page.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
    await expect.poll(() => iconOf(TID.payment.receiptPrint), 'the print button\'s icon').toMatch(DRAWN_ICON);
    await page.goto(`${center.url}${base}/s/${data.resultsToken}`);
    await expect(page.getByTestId(TID.marks.results.page)).toBeVisible();
    await expect(page.getByTestId(TID.marks.results.student)).toHaveText(STUDENT);
    await expect.poll(() => iconOf(TID.marks.results.lang), 'the language button\'s icon').toMatch(DRAWN_ICON);
  }
  // while a public link is shown, nothing it loads or links to gets a Referer (index.html says strict-origin)
  expect(await page.locator('meta[name="referrer"]').getAttribute('content')).toBe('no-referrer');
  const sessionCalls = w.requests.filter((r) => new URL(r.url).pathname.startsWith('/api/auth/') && r.method === 'POST');
  expect(sessionCalls, 'session calls on a public link').toEqual([]);
  const requests = await Promise.all(sent);
  const icons = requests.filter((r) => new URL(r.url).pathname.startsWith('/assets/taiga-ui/icons/'));
  expect(icons.length, 'the pages\' icons were fetched').toBeGreaterThan(0);
  expect(icons.filter((r) => r.referer !== undefined), 'icon requests with a Referer').toEqual([]);
  const leaks = requests.filter((r) => r.referer?.includes(data.receiptToken) || r.referer?.includes(data.resultsToken));
  expect(leaks.map((r) => `${r.url} ← ${r.referer}`), 'requests whose Referer holds a token').toEqual([]);
  await ctx.close();
});

test('the receipt and results tokens never reach the access log (the pages, their API, their sub-requests)', async () => {
  // Q1-B2 (docs/QA.md): Chromium sends the URLs of inline styles — the pages' Taiga icon masks — with the page's full
  // URL as Referer whatever its referrer policy says, and Caddy logs request headers. Both layers hold now: the pages
  // fetch their icons without a Referer (the test above), and deploy/caddy/common.caddy keeps any request whose
  // Referer is a token page out of the log.
  const log = doorAccessLog();
  test.skip(!log, `no access log at ${DOOR.accessLog}`);
  expect(log, 'the door logged this center').toContain(center.slug);
  const leaks = log.split('\n').filter((l) => l.includes(data.receiptToken) || l.includes(data.resultsToken))
    .map((l) => { const r = (JSON.parse(l) as { request: { method: string; uri: string } }).request; return `${r.method} ${r.uri}`; });
  expect(leaks, 'access-log lines holding a token').toEqual([]);
});

test('the owner on the center: /pos, /print/* at the root, /kiosk; a notification link under /admin stays under /admin', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await signIn(page, `${center.url}/admin`, center.ownerPhone, center.ownerPassword);

  await page.goto(`${center.url}/pos`);
  await expect(page.getByTestId(TID.pos.page)).toBeVisible();
  expect(pathOf(page)).toBe('/pos');

  await page.goto(`${center.url}/print/cards?ids=${data.studentId}`);
  await expect(page.getByTestId(TID.cards.page)).toBeVisible();
  await expect(page.locator('ecms-student-card')).toHaveCount(1);

  await page.goto(`${center.url}/print/receipt/${data.paymentId}`);
  await expect(page.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
  expect(pathOf(page)).toBe(`/print/receipt/${data.paymentId}`);

  await page.goto(`${center.url}/admin/notifications`);
  await expect(page.getByTestId(TID.notif.page)).toBeVisible();
  const item = page.locator('[data-testid^="notif-item-"]').filter({ hasText: STUDENT }).first();
  await expect(item).toBeVisible();
  await item.click();
  await expect.poll(() => pathOf(page)).not.toBe('/admin/notifications');
  expect(pathOf(page), 'the notification link, under the /admin base').toMatch(/^\/admin\/m\//);
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();

  await page.goto(`${center.url}/kiosk`);
  await expect(page.getByTestId(TID.kiosk.page)).toBeVisible();
  expect(pathOf(page)).toBe('/kiosk');
  await ctx.close();
});

test('/download and /downloads, the center\'s /login, /admin/login, / and robots.txt answer as in Release 0', async ({ browser, request }) => {
  for (const origin of [DOOR.url, center.url]) {
    for (const path of ['/download', '/downloads']) {
      const res = await request.get(`${origin}${path}`, { maxRedirects: 0 });
      expect(res.status(), `${origin}${path}`).toBe(200);
      expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], `${origin}${path} is the SPA`).toBeUndefined();
      expect(await res.text(), `${origin}${path} is the SPA`).toContain('<base href="/">');
    }
    expect((await request.get(`${origin}/downloads/no-such-installer.exe`)).status(), `${origin}/downloads/<missing>`).toBe(404);
  }
  for (const path of ['/login', '/admin/login', '/', '/m/student']) {
    const res = await request.get(`${center.url}${path}`, { maxRedirects: 0 });
    expect(res.status(), `center ${path}`).toBe(200);
    if (path !== '/') expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], `center ${path} is Caddy's SPA`).toBeUndefined();
    expect(await res.text(), `center ${path} is the SPA`).toContain('<base href="/">');
    expect(res.headers()['x-frame-options'], `center ${path}`).toBe('DENY');
  }
  const robots = await request.get(`${center.url}/robots.txt`);
  expect(await robots.text()).toMatch(/Disallow: \/\s*$/m);

  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.route('**/downloads/manifest.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MANIFEST) }));
  await page.goto(`${DOOR.url}/downloads`);
  await expect(page.getByTestId('download-page')).toBeVisible();
  expect(pathOf(page)).toBe('/download');
  await page.goto(`${center.url}/download`);
  await expect(page.getByTestId('download-page')).toBeVisible();
  for (const path of ['/login', '/admin/login']) {
    await page.goto(`${center.url}${path}`);
    await expect(page.getByTestId(TID.login.form)).toBeVisible();
    expect(pathOf(page)).toBe(path);
  }
  await ctx.close();
});

test('a custom-domain host: its sign-in, the app and /r/<token>', async ({ browser, request }) => {
  const door = new URL(DOOR.url);
  const origin = `${door.protocol}//${customHost}:${door.port}`;
  const res = await request.get(`${origin}/admin/login`, { maxRedirects: 0 }).catch(() => null);
  test.skip(!res, `${customHost} does not resolve from Node here (Chromium resolves *.localhost itself)`);
  expect(res!.status()).toBe(200);

  // first party here is the custom host itself
  const { page, ctx, w } = await freshPage(browser, { platform: origin });
  watches.push(w);
  await page.goto(`${origin}/r/${data.receiptToken}`);
  await expect(page.getByTestId(TID.payment.receiptDoc)).toContainText(STUDENT);
  await signIn(page, `${origin}/admin`, center.ownerPhone, center.ownerPassword);
  expect(new URL(page.url()).host).toBe(`${customHost}:${door.port}`);
  await page.goto(`${origin}/admin/m/student`);
  await expect(page.getByTestId(TID.list.table)).toContainText(STUDENT);
  await ctx.close();
});
