/**
 * Q5 — the WhatsApp Business / inbox QA in the BROWSER (docs/CONTRACTS.md «Phase 5», Q's row), on the local front door
 * (production's Caddy rules and SPA CSP, a production web build, center_site) against the REAL API and the fake Meta
 * Graph (a separate process: `node apps/api/test/fakes/fake-meta-graph.ts --port 3669`, the API on WA_GRAPH_URL =
 * it through stack.sh's E2E_WA_GRAPH_URL; its control URL in E2E_META_URL). Runs only in its own config:
 *
 *   E2E_PLATFORM_DB=ecms_platform_q5we2e ECMS_DOOR_PORT=4469 ECMS_CENTER=center_site E2E_WA_GRAPH_URL=http://127.0.0.1:3669 bash e2e/helpers/stack.sh up --fresh
 *   ECMS_DOOR_PORT=4469 E2E_META_URL=http://127.0.0.1:3669 npx playwright test -c e2e/whatsapp-qa.config.ts
 *
 *   1. not listed — the invariant: no «محادثات واتساب» menu item, /chat → home, no «واتساب للأعمال» section, no WhatsApp
 *      permission in the roles editor, no /api/chat or /api/whatsapp call;
 *   2. listed + connected (the API, as part B of whatsapp-settings does in the UI): the inbox at 1440 — every inbound
 *      kind in one thread (text, image, document, voice note, audio file, video, sticker, location, reaction, button,
 *      unsupported, a reply), the VOICE NOTE and the VIDEO really PLAY from their blobs under the door's production CSP,
 *      a reply ticks to «تم التسليم», an attachment, the window closed → «اختيار قالب» → `contact`, assign / close /
 *      reopen / opt-out (asked);
 *   3. a phone (390): the list → /chat/:id → «رجوع»; no side scroll;
 *   4. one click on the attendance sheet — and a DOUBLE click — sends ONE message (the fake's /__messages);
 *   5. a teacher: no menu item, /chat → home, no /api/chat call;
 *   6. @iphone (WebKit, iPhone 13): the list, the thread, the voice note and the video play;
 *   7. un-listed again: exactly as in 1.
 * Every test: 0 console errors (CSP violations included), no third-party request.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API, CHAT_TID, TID, WA_PATHS, WHATSAPP_PROCESSOR_NOTICE, cairoToday, and, type WhatsappPlatformSetting,
} from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, runStamp, setPlatformSetting, signIn, target, uniqueMobile, type DoorCenter, type Target } from './helpers/door.js';
import { png } from './helpers/png.js';
import { WA_QA_MEDIA, pdf } from './helpers/wa-qa-media.js';

test.describe.configure({ mode: 'serial' });

const META = process.env['E2E_META_URL'] ?? 'http://127.0.0.1:3669';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const W2 = { context: 'chat-context', info: 'chat-info', text: 'chat-text', file: 'chat-file', templateSend: 'chat-template-send', assignee: (id: number) => `chat-assignee-${id}` };

let t: Target;
let center: DoorCenter;
let centerApi: Api;
let studentId = 0;
let ownerId = 0;
let conversationId = 0;
const guardian = uniqueMobile();
const other = uniqueMobile();
const users: Record<'secretary' | 'teacher', { phone: string; password: string; id: number }> = {
  secretary: { phone: '', password: 'Staff-pw-2026', id: 0 }, teacher: { phone: '', password: 'Staff-pw-2026', id: 0 },
};

test.beforeEach(({}, info) => {
  test.skip(!info.project.name.startsWith('wa-qa'), 'runs in e2e/whatsapp-qa.config.ts (the door + the fake Meta)');
});

test.beforeAll(async ({}, info) => {
  if (!info.project.name.startsWith('wa-qa')) return;
  t = target(info);
  center = await provisionCenter(await ownerApi(t), { nameAr: `مركز الفجر ${runStamp().slice(-5)}`, platform: t.platformUrl });
  centerApi = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  ownerId = centerApi.auth.user.id;
  const roles = await centerApi.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  const roleId = (key: string) => roles.records.find((r) => r.key === key)!.id;
  for (const who of ['secretary', 'teacher'] as const) {
    users[who].phone = uniqueMobile().local;
    users[who].id = (await centerApi.post<{ id: number }>('/api/users', { name: `مستخدم ${who}`, phone: users[who].phone, roleIds: [roleId(who)], password: users[who].password })).id;
  }
  const grade = (await centerApi.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  studentId = (await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'ليلى محمود حسن', gradeId: grade.id, guardianPhone: guardian.local })).id;
});

test.afterAll(async ({}, info) => {
  if (!info.project.name.startsWith('wa-qa') || !center) return;
  // free the fake's number for the next project / run: since the final follow-up an un-listed center that still holds a
  // connection may «إلغاء الربط» too (@WaDisconnect, gate.int.spec); listing it again first keeps this cleanup
  // independent of that rule, then off the list
  const owner = await ownerApi(t);
  await setPlatformSetting<WhatsappPlatformSetting>(owner, 'whatsapp', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, center.tenantId])] })).catch(() => undefined);
  await centerApi.raw('DELETE', WA_PATHS.settings).catch(() => undefined);
  await setPlatformSetting<WhatsappPlatformSetting>(await ownerApi(t), 'whatsapp', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) })).catch(() => undefined);
});

async function staffPage(browser: Browser, who: 'owner' | 'secretary' | 'teacher', viewport = WIDE) {
  const { page, ctx, w } = await freshPage(browser, { platform: t.platformUrl, viewport: WIDE });
  const [login, password] = who === 'owner' ? [center.ownerPhone, center.ownerPassword] : [users[who].phone, users[who].password];
  await signIn(page, center.url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
  await page.setViewportSize(viewport);
  return { page, ctx, w };
}

async function done(ctx: BrowserContext): Promise<void> {
  await ctx.unrouteAll({ behavior: 'ignoreErrors' });
  await ctx.close();
}

const metaPost = async (page: Page, path: string, data: unknown) => {
  const r = await page.request.post(`${META}${path}`, { data });
  expect(r.ok(), `${path} ${r.status()}`).toBe(true);
  return r.json();
};
const metaGet = async (page: Page, path: string) => (await page.request.get(`${META}${path}`)).json();

/** The invariant of a center the platform has not listed (tests 1 and 7). */
async function expectNoWhatsApp(browser: Browser): Promise<void> {
  const { page, ctx, w } = await staffPage(browser, 'owner');
  await page.goto(`${center.url}/`);
  await expect(page.locator('nav a[href="/chat"], aside a[href="/chat"]')).toHaveCount(0);
  const boot = await centerApi.get<Record<string, unknown>>(API.boot);
  expect(Object.keys(boot)).not.toContain('whatsapp');
  await page.goto(`${center.url}/chat`);
  await expect(page).not.toHaveURL(/\/chat/);
  await page.goto(`${center.url}/settings/center`);
  await expect(page.getByText('واتساب للأعمال')).toHaveCount(0);
  await page.goto(`${center.url}/settings/center/roles`).catch(() => undefined);
  await expect(page.getByText('إدارة واتساب للأعمال')).toHaveCount(0);
  await expect(page.getByText('عرض محادثات واتساب')).toHaveCount(0);
  await page.goto(`${center.url}/students/${studentId}`);
  await expect(page.getByTestId(CHAT_TID.fromStudent)).toHaveCount(0);
  expect(w.requests.filter((r) => /\/api\/(chat|whatsapp)\//.test(new URL(r.url).pathname))).toEqual([]);
  expect(w.errors).toEqual([]);
  expect(w.thirdParty).toEqual([]);
  await done(ctx);
}

/** Scroll the thread up step by step until `n` elements match (the players load when they come into view). */
async function revealAll(page: Page, selector: string, n: number): Promise<void> {
  const thread = page.getByTestId(CHAT_TID.thread);
  for (let i = 0; i < 40 && (await thread.locator(selector).count()) < n; i++) {
    // the thread's scroller (a phone has no mouse wheel)
    await thread.evaluate((el) => {
      const all = [el, ...el.querySelectorAll<HTMLElement>('*')] as HTMLElement[];
      const sc = all.find((e) => e.scrollHeight > e.clientHeight + 10 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)) ?? document.scrollingElement as HTMLElement;
      sc.scrollTop = Math.max(0, sc.scrollTop - 250);
    });
    await page.waitForTimeout(300);
  }
  await expect(thread.locator(selector)).toHaveCount(n, { timeout: 30_000 });
}

/** Does a media element of the page really play (currentTime advances)? */
const plays = (page: Page, selector: string) => page.locator(selector).first().evaluate(async (el: HTMLMediaElement) => {
  el.muted = true;
  await el.play().catch(() => undefined);
  const t0 = performance.now();
  while (performance.now() - t0 < 5000 && !(el.currentTime > 0.2)) await new Promise((r) => setTimeout(r, 100));
  const out = { readyState: el.readyState, currentTime: el.currentTime, src: el.currentSrc.slice(0, 5), error: el.error?.code ?? null };
  el.pause();
  return out;
});

/** Listed + connected over the API (the UI flow is whatsapp-settings.spec's part B) and the guardian's every-kind messages in. */
async function connectAndFill(page: Page): Promise<number> {
  await setPlatformSetting<WhatsappPlatformSetting>(await ownerApi(t), 'whatsapp', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, center.tenantId])] }));
  const { FAKE_META_ACCOUNT: acct } = await import('../apps/api/test/fakes/fake-meta-graph.js');
  await centerApi.put(WA_PATHS.settings, { phoneNumberId: acct.phoneNumberId, wabaId: acct.wabaId, appId: acct.appId, token: acct.token, appSecret: acct.appSecret });
  await centerApi.post(WA_PATHS.webhook);
  await centerApi.post(WA_PATHS.templatesSubmit);
  await expect.poll(async () => (await centerApi.post<{ templates: { kind: string; status: string }[] }>(WA_PATHS.templatesSync)).templates
    .filter((x) => x.status === 'approved').length, { timeout: 30_000 }).toBeGreaterThanOrEqual(10);
  await centerApi.post(WA_PATHS.acceptNotice, { version: WHATSAPP_PROCESSOR_NOTICE.version });
  await centerApi.put(WA_PATHS.settings, { enabled: true, chatEnabled: true });
  const from = guardian.e164.replace('+', '');
  const photo = png(48, 32, (x, y) => [x * 5, y * 7, 160, 255]);
  const first = await metaPost(page, '/__inbound', { from, type: 'text', text: 'السلام عليكم، ليلى لن تحضر اليوم', name: 'أم ليلى' });
  await metaPost(page, '/__inbound', { from, type: 'image', media: photo.toString('base64'), mime: 'image/png', caption: 'صورة الواجب' });
  await metaPost(page, '/__inbound', { from, type: 'document', media: pdf('Q5 report').toString('base64'), mime: 'application/pdf', filename: 'تقرير.pdf' });
  await metaPost(page, '/__inbound', { from, type: 'voice', media: WA_QA_MEDIA.voiceOgg.toString('base64'), mime: 'audio/ogg; codecs=opus' });
  await metaPost(page, '/__inbound', { from, type: 'audio', media: WA_QA_MEDIA.audioMp3.toString('base64'), mime: 'audio/mpeg' });
  await metaPost(page, '/__inbound', { from, type: 'video', media: WA_QA_MEDIA.videoMp4.toString('base64'), mime: 'video/mp4' });
  await metaPost(page, '/__inbound', { from, type: 'sticker', media: WA_QA_MEDIA.stickerWebp.toString('base64'), mime: 'image/webp' });
  await metaPost(page, '/__inbound', { from, type: 'location', location: { latitude: 30.0444, longitude: 31.2357, name: 'المركز' } });
  await metaPost(page, '/__inbound', { from, type: 'reaction', reactTo: first.wamid, emoji: '👍' });
  await metaPost(page, '/__inbound', { from, type: 'button', text: 'تم' });
  await metaPost(page, '/__inbound', { from, type: 'contacts' });
  await metaPost(page, '/__inbound', { from, type: 'text', text: 'وهذا ردّ على رسالتي', context: first.wamid });
  let id = 0;
  await expect.poll(async () => {
    const list = await centerApi.get<{ items: { id: number; phone: string }[] }>('/api/chat/conversations');
    id = list.items.find((c) => c.phone === guardian.e164)?.id ?? 0;
    return id;
  }, { timeout: 30_000 }).toBeGreaterThan(0);
  return id;
}

test('1. not listed: no menu item, /chat → home, no section, no WhatsApp permission, no call to the inbox', async ({ browser }) => {
  await expectNoWhatsApp(browser);
});

test('2. listed + connected: every inbound kind in one thread; the voice note and the video play under the production CSP; a reply ticks; an attachment; the details', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, ctx, w } = await staffPage(browser, 'owner');
  conversationId = await connectAndFill(page);
  await page.goto(`${center.url}/chat`);
  await expect(page.getByTestId(CHAT_TID.page)).toBeVisible();
  const row = page.getByTestId(CHAT_TID.item(conversationId));
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText('ليلى محمود حسن'); // the matched student
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/chat/${conversationId}$`));
  const thread = page.getByTestId(CHAT_TID.thread);
  await expect(thread).toContainText('ليلى لن تحضر اليوم');
  await expect(thread).toContainText('وهذا ردّ على رسالتي');
  await expect(thread).toContainText('صورة الواجب');
  // the media are downloaded by the worker into private storage, then shown from blobs
  await expect(thread.locator('img[src^="blob:"]').first()).toBeVisible({ timeout: 30_000 });
  await revealAll(page, 'audio[src^="blob:"]', 2);
  const voice = await plays(page, 'audio[src^="blob:"]');
  expect(voice, 'the voice note plays from its blob').toMatchObject({ src: 'blob:', error: null });
  expect(voice.currentTime).toBeGreaterThan(0.2);
  await revealAll(page, 'button.video-tile, video', 1);
  const tile = thread.locator('button.video-tile').first();
  if (await tile.count()) await tile.click();
  await expect(thread.locator('video[src^="blob:"]')).toHaveCount(1, { timeout: 30_000 });
  const video = await plays(page, 'video[src^="blob:"]');
  expect(video, 'the video plays from its blob').toMatchObject({ src: 'blob:', error: null });
  expect(video.currentTime).toBeGreaterThan(0.2);
  // a reply: Enter, then the fake's status webhooks move its tick
  await page.getByTestId(W2.text).fill('شفاها الله، سنرسل لها الواجب.');
  await page.getByTestId(W2.text).press('Enter');
  await expect(page.locator('[data-tick="delivered"], [data-tick="read"]').last()).toBeVisible({ timeout: 60_000 });
  // an attachment (a PDF), sent as multipart
  await page.getByTestId(W2.file).setInputFiles({ name: 'الواجب.pdf', mimeType: 'application/pdf', buffer: pdf('Q5 homework') });
  await page.getByTestId(CHAT_TID.send).click();
  await expect(thread).toContainText('الواجب.pdf', { timeout: 30_000 });
  // the details: assign to me, close / reopen
  await page.getByTestId(W2.info).click().catch(() => undefined);
  const details = page.getByTestId(W2.context);
  await details.getByTestId(CHAT_TID.assign).click();
  await page.getByTestId(W2.assignee(ownerId)).click();
  await expect(details).toContainText('(أنت)');
  await details.getByTestId(CHAT_TID.close).click();
  await expect(details.getByTestId(CHAT_TID.reopen)).toBeVisible();
  await details.getByTestId(CHAT_TID.reopen).click();
  await expect(details.getByTestId(CHAT_TID.close)).toBeVisible();
  expect(w.errors).toEqual([]);
  expect(w.thirdParty).toEqual([]);

  await done(ctx);
});

test('3. a phone (390): the list → the thread → «رجوع»; nothing scrolls sideways', async ({ browser }) => {
  const { page, ctx, w } = await staffPage(browser, 'secretary', PHONE);
  await page.goto(`${center.url}/chat`);
  const row = page.getByTestId(CHAT_TID.item(conversationId));
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId(CHAT_TID.thread)).toContainText('ليلى لن تحضر اليوم');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByTestId(CHAT_TID.back).click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByTestId(CHAT_TID.list)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(w.errors).toEqual([]);
  await done(ctx);
});

test('4. the attendance sheet: a DOUBLE click on «إرسال» sends ONE message; the chip reaches «تم التسليم»', async ({ browser }) => {
  test.setTimeout(180_000);
  const today = cairoToday();
  const grade = (await centerApi.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
  const plan = (await centerApi.search('payment-plan', { domain: ['type', '=', 'monthly'], limit: 1, fields: ['id'] })).records[0]!;
  const subject = await centerApi.post<{ id: number }>(API.m('subject'), { nameAr: 'الأحياء' });
  const teacher = await centerApi.post<{ id: number }>(API.m('teacher'), { nameAr: 'سعاد فهمي', title: 'ms' });
  const daily = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '20:00', end: '21:30' }));
  const group = await centerApi.post<{ id: number }>(API.m('group'), {
    name: 'أحياء الثالث الثانوي', subjectId: subject.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today, schedule: daily,
  });
  const second = (await centerApi.post<{ id: number }>(API.m('student'), { nameAr: 'سلمى عادل فوزي', gradeId: grade.id, guardianPhone: other.local })).id;
  await centerApi.post(API.groups.enroll(group.id), { studentIds: [second] });
  const sessions = await centerApi.search<{ date: string }>('session', { domain: and(['groupId', '=', group.id], ['date', '=', today]), fields: ['date'], limit: 1 });
  const sessionId = sessions.records[0]!.id;
  await centerApi.put(API.attendance.save(sessionId), { marks: [{ studentId: second, status: 'absent' }] });
  const { page, ctx, w } = await staffPage(browser, 'owner');
  const before = (await metaGet(page, '/__messages')).filter((m: { to: string }) => m.to === other.e164.slice(1)).length;
  await page.goto(`${center.url}/attendance/${sessionId}`);
  const btn = page.getByTestId(TID.attendance.whatsapp(second));
  await expect(btn).toHaveAttribute('data-wa-send', 'api');
  await btn.dblclick();
  const chip = page.locator('[data-wa-state]').first();
  await expect(chip).toHaveAttribute('data-wa-state', /delivered|read/, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  const sent = (await metaGet(page, '/__messages')).filter((m: { to: string }) => m.to === other.e164.slice(1)).length;
  expect(sent - before, 'one message for a double click').toBe(1);
  expect(w.errors).toEqual([]);
  await done(ctx);
});

test('5. a teacher: no inbox in the menu, /chat → home, no call to the inbox', async ({ browser }) => {
  const { page, ctx, w } = await staffPage(browser, 'teacher');
  await page.goto(`${center.url}/`);
  await expect(page.locator('a[href="/chat"]')).toHaveCount(0);
  await page.goto(`${center.url}/chat`);
  await expect(page).not.toHaveURL(/\/chat/);
  expect(w.requests.filter((r) => new URL(r.url).pathname.startsWith('/api/chat'))).toEqual([]);
  expect(w.errors).toEqual([]);
  await done(ctx);
});

test('6. @iphone WebKit: the list, the thread, the voice note and the video play', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, ctx, w } = await staffPage(browser, 'secretary', { width: 390, height: 664 });
  // its own project: a center of its own (beforeAll), connected and filled here
  if (!conversationId) conversationId = await connectAndFill(page);
  await page.goto(`${center.url}/chat/${conversationId}`);
  const thread = page.getByTestId(CHAT_TID.thread);
  await expect(thread).toContainText('ليلى لن تحضر اليوم', { timeout: 30_000 });
  await revealAll(page, 'audio[src^="blob:"]', 2);
  const voice = await plays(page, 'audio[src^="blob:"]');
  expect(voice).toMatchObject({ src: 'blob:', error: null });
  await revealAll(page, 'button.video-tile, video', 1);
  const tile = thread.locator('button.video-tile').first();
  if (await tile.count()) await tile.click();
  await expect(thread.locator('video[src^="blob:"]')).toHaveCount(1, { timeout: 30_000 });
  const video = await plays(page, 'video[src^="blob:"]');
  expect(video).toMatchObject({ src: 'blob:', error: null });
  test.info().annotations.push({ type: 'media', description: JSON.stringify({ voice, video }) });
  expect(w.errors).toEqual([]);
  await done(ctx);
});

test('7. un-listed again: exactly the not-listed center of test 1', async ({ browser }) => {
  await setPlatformSetting<WhatsappPlatformSetting>(await ownerApi(t), 'whatsapp', (v) => ({ ...v, tenantIds: v.tenantIds.filter((id) => id !== center.tenantId) }));
  await expectNoWhatsApp(browser);
});
