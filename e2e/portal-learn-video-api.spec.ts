/**
 * OWNER: player-embeds (Phase 9b, W4) — the protected player on video-core's REAL playback API (p9b-vc 868ecd3a): a
 * video uploaded by the staff API into the learning bucket, made ready by video-core's fake worker
 * (apps/api/test/fakes/fake-worker.ts: a REAL clear CMAF ladder encrypted as the worker does, through the real worker
 * protocol), a published video lesson, and a learner on two devices. The API must run with the fake learning bucket:
 *
 *   node apps/api/test/fakes/fake-s3.ts --port 23631 --cdn-port 23632      (then POST /__env {"bucket":"ecms-learn"})
 *   the API with LEARN_S3_ENDPOINT=http://127.0.0.1:23631 LEARN_S3_REGION=fra1 LEARN_S3_BUCKET=ecms-learn
 *     LEARN_S3_KEY=FAKEKEY00000000000000 LEARN_S3_SECRET=fakesecret0000000000000000000000000000000
 *     LEARN_CDN_BASE=http://127.0.0.1:23633 LEARN_WORKER_TOKEN_SHA256=<sha256 of E2E_LRN_WORKER_TOKEN>
 *   E2E_LRN_VIDEO_API=1 (else skipped) · E2E_LRN_WORKER_TOKEN (default: video-core's spec token) · E2E_LRN_WORKER_API (default:
 *   the platform host of the center's URL — the worker's routes are the console's / the platform's)
 * The suite fronts the fake CDN with CORS on 23633 (the real CDN's bucket rule answers the centers' origins).
 *  1. play: the real session — the master / media playlists and keys with the bearer, the segments from the CDN without
 *     it; the watermark's lines from the API with `{time}` filled; beats; the views count;
 *  2. seek across key groups (65 s, 125 s): the beat on seeking opens the key window, keys 200 (a 429 retried);
 *  3. quality 360p;
 *  4. takeover by a second device (another browser): the first stops with «…على جهاز آخر»;
 *  5. a third device: refused (learn_device_limit, the devices named);
 *  6. tamper → stop: the beat's tamper event ends the session (the API answers stop `tamper`; the session's keys 410).
 * One learner, devices = browsers (refresh families): tests 1–3 and 6 on device A (its saved state), B and C fresh.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page, type Response } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARN_TID, TID, forbiddenLearnKeys, forbiddenPortalKeys,
  type LrnCourseDto, type LrnLessonDto, type LrnMediaDto, type LrnUploadStartResponse, type PlatformSettingDto,
} from '@ecms/shared';
import { platformApi } from './learning-staff-setup.js';
import { learnFixture, type LearnFixture } from './portal-learn-setup.js';
import { corsFront, fakeMedia, type FakeMedia } from './portal-learn-video-fake.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ON = !!process.env['E2E_LRN_VIDEO_API'];
const TOKEN = process.env['E2E_LRN_WORKER_TOKEN'] ?? 'dGVzdC13b3JrZXItdG9rZW4tMzItYnl0ZXMtLS0tLS0';
const CDN_UPSTREAM = process.env['E2E_LRN_CDN_UPSTREAM'] ?? 'http://127.0.0.1:23632';
const CDN_FRONT_PORT = Number(process.env['E2E_LRN_CDN_PORT'] ?? 23633);

test.describe.configure({ mode: 'serial', timeout: 300_000 });
test.use({ viewport: { width: 390, height: 844 } });
test.skip(!ON, 'needs the API on the fake learning bucket (E2E_LRN_VIDEO_API=1; see the header)');

const P = {
  root: 'learn-player', start: 'learn-player-start', toggle: 'learn-player-toggle', quality: 'learn-player-quality', qualityOption: 'learn-player-quality-option',
  watermark: 'learn-player-watermark', message: 'learn-player-message', views: 'learn-player-views',
} as const;

let f: LearnFixture;
let media: FakeMedia;
let cdn: Awaited<ReturnType<typeof corsFront>>;
let lessonId = 0;
/** device A: the learner's first browser (its cookies: the same refresh family, so the same device for the API) */
let deviceA: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
const leaks: string[] = [];

/** The center listed for protected video (the platform setting `learning.video`). */
async function listForVideo(page: Page, tenantId: number): Promise<void> {
  const platform = await platformApi(page);
  const cur = await platform.call<PlatformSettingDto>('GET', API.platform.settings('learning'));
  const v = cur.value as unknown as { video?: { allCenters: boolean; tenantIds: number[] } };
  const video = v.video ?? { allCenters: false, tenantIds: [] };
  if (video.tenantIds.includes(tenantId)) return;
  await platform.call('PUT', API.platform.settings('learning'), { value: { ...v, video: { ...video, tenantIds: [...video.tenantIds, tenantId] } }, version: cur.version });
}

test.beforeAll(async ({ browser }) => {
  media = fakeMedia();
  cdn = await corsFront(CDN_FRONT_PORT, CDN_UPSTREAM);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  f = await learnFixture(page, `va${test.info().project.name.slice(-3)}${Date.now().toString(36).slice(-3)}`);
  expect(f.center.tenantId, 'a fresh center (its id)').toBeTruthy();
  await page.close();
  // the console in a page of its own (the first one holds a session already)
  const console = await browser.newPage({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  await listForVideo(console, f.center.tenantId!);
  await console.close();
  // the staff upload of the source (one presigned PUT into the bucket), then video-core's fake worker makes it ready
  const src = readFileSync(media.source);
  const up = await f.staff.post<LrnUploadStartResponse>(LEARNING_PATHS.uploads, { kind: 'video', name: 'محاضرة الحركة.mp4', bytes: statSync(media.source).size, mime: 'video/mp4' });
  // a video always goes in parts (video-core: the multipart path), each part PUT to its presigned URL
  const parts: { n: number; bytes: number }[] = [];
  if (up.mode === 'single') {
    const put = await f.staff.ctx.fetch(new URL(up.url, f.center.url).toString(), { method: 'PUT', data: src, headers: up.headers });
    expect(put.ok(), `PUT the source → ${put.status()}`).toBe(true);
  } else {
    for (const part of up.parts.slice(0, up.partCount)) {
      const chunk = src.subarray((part.n - 1) * up.partSize, Math.min(src.length, part.n * up.partSize));
      const put = await f.staff.ctx.fetch(part.url, { method: 'PUT', data: chunk });
      expect(put.ok(), `PUT part ${part.n} → ${put.status()} ${await put.text()}`).toBe(true);
      parts.push({ n: part.n, bytes: chunk.length });
    }
  }
  await f.staff.post<LrnMediaDto>(LEARNING_PATHS.uploadComplete(up.mediaId), { parts });
  // the worker speaks to the platform's own host (no console host in this stack): the center's URL without its slug
  const platformOrigin = new URL(f.center.url);
  platformOrigin.hostname = platformOrigin.hostname.split('.').slice(1).join('.');
  const worker = spawnSync(process.execPath, [resolve(ROOT, 'apps/api/test/fakes/fake-worker.ts'), '--api', process.env['E2E_LRN_WORKER_API'] ?? platformOrigin.origin, '--token', TOKEN,
    '--source', media.clearDir, '--once'], { encoding: 'utf8', timeout: 240_000 });
  expect(worker.status, `the fake worker: ${worker.stdout}\n${worker.stderr}`).toBe(0);
  await expect.poll(async () => (await f.staff.get<LrnMediaDto>(LEARNING_PATHS.mediaItem(up.mediaId))).status, { timeout: 120_000, message: `the worker's job: ${worker.stdout}${worker.stderr}` }).toBe('ready');
  // the video lesson (published, «عدد مرات المشاهدة» 5)
  const course = await f.staff.get<LrnCourseDto>(LEARNING_PATHS.course(f.courseId));
  const l = await f.staff.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(course.units[0]!.id), { kind: 'video', title: { ar: 'محاضرة: الحركة في خط مستقيم', en: 'Lecture: motion' }, mediaId: up.mediaId });
  await f.staff.patch(LEARNING_PATHS.lesson(l.id), { rowVersion: l.rowVersion, maxViews: 5 });
  await f.staff.post(LEARNING_PATHS.lessonPublish(l.id), {});
  lessonId = l.id;
});

test.afterAll(async () => {
  await cdn?.close();
  expect(leaks, 'learner answers').toEqual([]);
});

/** Every learner JSON answer through both leak walkers. */
function watch(ctx: BrowserContext): void {
  ctx.on('response', async (r: Response) => {
    const path = new URL(r.url()).pathname;
    if (!/^\/api\/portal\/(learn|student\/\d+\/learn)\//.test(path) || !(r.headers()['content-type'] ?? '').includes('json')) return;
    const body = await r.json().catch(() => null);
    if (!body) return;
    for (const hit of forbiddenLearnKeys(body, 'learn')) leaks.push(`${path}: ${hit}`);
    for (const hit of forbiddenPortalKeys(body)) leaks.push(`${path} (portal): ${hit}`);
  });
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${f.center.url}/portal/login?code=${encodeURIComponent(f.code)}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(f.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  const portalNotice = page.getByTestId(TID.portal.noticeAccept);
  const learnNotice = page.getByTestId(LEARN_TID.notice.accept);
  const home = page.getByTestId(LEARN_TID.courses.page);
  await expect(portalNotice.or(learnNotice).or(home).first()).toBeVisible();
  if (await portalNotice.isVisible()) await portalNotice.click();
  await expect(learnNotice.or(home).first()).toBeVisible();
  if (await learnNotice.isVisible()) await learnNotice.click();
  await expect(home).toBeVisible();
}

async function until<T>(page: Page, read: () => Promise<T>, cond: (v: T) => boolean, label: string, seconds = 40): Promise<T> {
  let v = await read();
  for (let i = 0; i < seconds * 2 && !cond(v); i++) {
    await page.waitForTimeout(500);
    v = await read();
  }
  expect(cond(v), `${label}: ${JSON.stringify(v)}`).toBe(true);
  return v;
}

const videoState = (page: Page) => page.evaluate(() => {
  const v = document.querySelector<HTMLVideoElement>('[data-testid="learn-player"] video')!;
  return { t: Math.round(v.currentTime * 10) / 10, paused: v.paused, seeking: v.seeking, rs: v.readyState, h: v.videoHeight };
});

interface Opened { page: Page; requests: { url: string; auth: boolean; status: number }[]; beats: { sid: string; answer: unknown }[] }

/** A device = a browser context of its own (its own refresh family). */
async function openLesson(ctx: BrowserContext, signedIn = false): Promise<Opened> {
  watch(ctx);
  const page = await ctx.newPage();
  const o: Opened = { page, requests: [], beats: [] };
  page.on('response', async (r) => {
    const u = r.url();
    o.requests.push({ url: u, auth: !!(await r.request().headerValue('authorization')), status: r.status() });
    const m = /\/api\/portal\/learn\/play\/([0-9a-f-]{36})\/beat$/.exec(new URL(u).pathname);
    if (m) o.beats.push({ sid: m[1]!, answer: await r.json().catch(() => null) });
  });
  if (!signedIn) await signIn(page);
  await page.goto(`${f.center.url}/portal/learn/s/${f.studentId}/l/${lessonId}`);
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'video');
  await expect(page.getByTestId(P.start)).toBeVisible();
  return o;
}

async function ctl(page: Page, testId: string): Promise<void> {
  await page.getByTestId(P.root).dispatchEvent('pointermove');
  await page.getByTestId(testId).click();
}

async function press(o: Opened, toSec = 4): Promise<void> {
  await o.page.getByTestId(P.start).click();
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await o.page.waitForTimeout(1500);
  if (await o.page.getByTestId(P.start).isVisible()) await o.page.getByTestId(P.start).click();
  await until(o.page, () => videoState(o.page), (s) => s.t >= toSec && !s.paused, `playing past ${toSec} s`, 45);
}

/** A browser of the learner: device A (its saved state) or a new one (its own refresh family: another device for the API). */
async function device(browser: Browser, which: 'A' | 'new'): Promise<{ ctx: BrowserContext; signedIn: boolean }> {
  const u = test.info().project.use;
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, userAgent: u.userAgent, isMobile: u.isMobile, hasTouch: u.hasTouch, deviceScaleFactor: u.deviceScaleFactor,
    locale: 'ar-EG', timezoneId: 'Africa/Cairo', ...(which === 'A' && deviceA ? { storageState: deviceA } : {}),
  });
  return { ctx, signedIn: which === 'A' && !!deviceA };
}

/** Device A's lesson page (signed in once, then its state reused). */
async function openOnA(browser: Browser): Promise<Opened & { ctx: BrowserContext }> {
  const d = await device(browser, 'A');
  const o = await openLesson(d.ctx, d.signedIn);
  return { ...o, ctx: d.ctx };
}

/** Device A's browser closed — its state kept first (the portal's refresh cookie rotates on every use: an old one would be a reuse). */
async function closeA(o: { ctx: BrowserContext }): Promise<void> {
  deviceA = await o.ctx.storageState();
  await o.ctx.close();
}

test('1 · the real session: ticketed playlists and keys with the bearer, the CDN without it, the API\'s watermark lines, beats, the views', async ({ browser }) => {
  const o = await openOnA(browser);
  const { page } = o;
  await expect(page.getByTestId(P.views)).toContainText('مرات المشاهدة: 0 من 5');
  // the media element fetches in CORS mode whatever the engine (the browser's own HLS included)
  await expect(page.locator('[data-testid="learn-player"] video')).toHaveAttribute('crossorigin', 'anonymous');
  await press(o);
  const play = o.requests.filter((r) => /\/api\/portal\/learn\/play\//.test(r.url));
  expect(play.filter((r) => /master\.m3u8/.test(r.url)).length).toBeGreaterThan(0);
  expect(play.filter((r) => /\/k\/\d+/.test(r.url) && r.status === 200).length).toBeGreaterThan(0);
  expect(play.every((r) => r.auth), 'the bearer on the session\'s playlists and keys').toBe(true);
  const segs = o.requests.filter((r) => r.url.startsWith(cdn.origin));
  expect(segs.length).toBeGreaterThan(0);
  expect(cdn.log.filter((c) => c.auth)).toEqual([]);
  // every segment fetch carried an Origin (CORS mode: a CDN that does not vary by Origin never caches a no-CORS answer)
  expect(cdn.log.filter((c) => !c.origin)).toEqual([]);
  // the API's lines: «<first name> · <code>», «<session code> · HH:MM» (the `{time}` filled)
  const text = (await page.getByTestId(P.watermark).textContent()) ?? '';
  expect(text).not.toContain('{time}');
  expect(text).toMatch(/[A-HJ-NP-Z2-9]{6} · \d{2}:\d{2}/);
  const session = await page.getByTestId(P.root).getAttribute('data-session');
  expect(text).toContain(session!);
  await ctl(page, P.toggle);
  await until(page, async () => o.beats.length, (n) => n > 0, 'a beat');
  expect(o.beats.at(-1)!.answer).toEqual({ ok: true });
  await closeA(o);
});

test('2 · seek across key groups: the beat opens the window, every key served (a 429 retried, never fatal)', async ({ browser }) => {
  const o = await openOnA(browser);
  const { page } = o;
  await press(o, 4);
  for (const to of [65, 125]) {
    await page.evaluate((t) => { document.querySelector<HTMLVideoElement>('[data-testid="learn-player"] video')!.currentTime = t; }, to);
    await until(page, () => videoState(page), (s) => s.t >= to + 3 && !s.paused, `playing after the seek to ${to}`, 45);
  }
  const keys = o.requests.filter((r) => /\/k\/\d+/.test(r.url));
  for (const g of [0, 1, 2]) expect(keys.some((k) => new RegExp(`/k/${g}\\?`).test(k.url) && k.status === 200), `key ${g}`).toBe(true);
  expect(keys.every((k) => k.status === 200 || k.status === 429)).toBe(true);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await closeA(o);
});

test('3 · quality: 360p switched to on the real ladder', async ({ browser }) => {
  const o = await openOnA(browser);
  const { page } = o;
  await press(o);
  await ctl(page, P.quality);
  await page.getByTestId(`${P.qualityOption}-360`).click();
  await until(page, () => videoState(page), (s) => s.h === 360 && !s.paused, 'the picture at 360p', 45);
  await closeA(o);
});

test('4 · a second device takes over: the first stops and says why', async ({ browser }) => {
  const first = await openOnA(browser);
  await press(first);
  const b = await device(browser, 'new');
  const other = b.ctx;
  const second = await openLesson(other);
  await press(second);
  // the first device's next beat (a pause beats at once) learns it was taken over
  await ctl(first.page, P.toggle);
  await expect(first.page.getByTestId(P.root)).toHaveAttribute('data-stop', 'taken_over');
  await expect(first.page.getByTestId(P.message)).toContainText('على جهاز آخر');
  await expect(second.page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await closeA(first);
  await other.close();
});

test('5 · a third device is refused: learn_device_limit, the registered devices named', async ({ browser }) => {
  const c = await device(browser, 'new');
  const o = await openLesson(c.ctx);
  await o.page.getByTestId(P.start).click();
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-status', 'failed');
  await expect(o.page.getByTestId(P.message)).toContainText('وصلت إلى الحد الأقصى للأجهزة');
  await expect(o.page.getByTestId(P.message).locator('.devices li')).toHaveCount(2);
  await c.ctx.close();
});

test('6 · tamper → stop: the beat\'s tamper event ends the session on the API', async ({ browser }) => {
  const o = await openOnA(browser);
  const { page } = o;
  await press(o);
  const sid = (await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/learn\/play\/[0-9a-f-]{36}\/master/.test(n)) ?? ''))
    .match(/play\/([0-9a-f-]{36})\//)?.[1];
  expect(sid).toBeTruthy();
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-lrn-watermark]')!.style.setProperty('visibility', 'hidden', 'important'));
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-stop', 'tamper');
  await until(page, async () => o.beats.filter((b) => b.sid === sid).map((b) => b.answer), (a) => a.some((x) => JSON.stringify(x) === '{"stop":"tamper"}'), 'the API\'s stop');
  // the session is over on the API: its key answers 410 / 409
  const key = o.requests.find((r) => r.url.includes(`/play/${sid}/k/0?`))!;
  const res = await page.request.get(key.url);
  expect([409, 410]).toContain(res.status());
  await closeA(o);
});
