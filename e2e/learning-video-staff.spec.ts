/**
 * «التعلّم» — protected video, the STAFF side, on the real API (video-core, Phase 9b; docs/PHASE9-LMS-PLAN.md §9.1, §5.1)
 * with the learning bucket = the fake S3 + CDN (apps/api/test/fakes/fake-s3.ts: LEARN_S3_* / LEARN_CDN_BASE of the API)
 * and the fake worker (apps/api/test/fakes/fake-worker.ts) speaking protocol v1 on the console host:
 *   1. a video lesson: the upload from the browser (the presigned PUT to the bucket) → «في قائمة انتظار المعالجة» with its
 *      place; the worker processes a REAL ffmpeg ladder (when ffmpeg is installed; else synthetic segments) → «الفيديو
 *      جاهز للنشر» → «معاينة الفيديو» plays the encrypted HLS in the learners' player (ecms-lrn-player on the staff
 *      transport: hls.js, the keys from the staff key route) under the moving watermark; «عدد مرات المشاهدة»;
 *   2. «ملفات التعلّم»: a video the worker rejects shows its reason and «إعادة المحاولة» puts it back in the queue;
 *   3. «إعدادات التعلّم»: the protected-video settings saved;
 *   4. «تنبيهات الحماية»: the search by the session code finds the preview; «إيقاف الجلسة»;
 *   5. axe-core: 0 serious / critical, Arabic and English, 390 and 1440 px; no side scroll at 390; no console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web port> E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… E2E_WORKER_TOKEN=<the API's
 *   worker token> npx playwright test e2e/learning-video-staff.spec.ts --project=chromium
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, LEARNING_PATHS, LRN_TID, type LrnCourseDto, type LrnLessonDto, type LrnUnitDto, type PlatformSettingDto, type PlayStart } from '@ecms/shared';
import { clearLadderFromDir, FakeWorker, syntheticSource, type FakeSource } from '../apps/api/test/fakes/fake-worker.js';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { axeCheck, consoleUrl, expectNoSideScroll, learningCenter, platformApi, watchErrors, type LearningCenter } from './learning-staff-setup.js';

const TOKEN = process.env['E2E_WORKER_TOKEN']?.trim() ?? '';

/** A 12-s real ladder (720p + 480p + 360p — the API's ladder for a 720p source; 6-s CMAF segments, the plan's §5.3 settings) — or null without ffmpeg. */
function realLadder(): { dir: string; src: FakeSource } | null {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'lrn-e2e-ladder-'));
  const src = join(dir, 'src.mp4');
  const run = (args: string[]) => spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' }).status === 0;
  if (!run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=12', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-c:a', 'aac', '-shortest', src])) return null;
  for (const [h, crf] of [[720, 23], [480, 24], [360, 26]] as const) {
    mkdirSync(join(dir, `${h}p`));
    if (!run(['-protocol_whitelist', 'file', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale=-2:${h}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'high',
      '-crf', String(crf), '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-c:a', 'aac', '-b:a', '64k', '-ac', '2', '-ar', '48000',
      '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-start_number', '1', '-hls_fmp4_init_filename', 'init.mp4',
      '-hls_segment_filename', join(dir, `${h}p`, '%05d.m4s'), join(dir, `${h}p`, 'clear.m3u8')])) return null;
  }
  return { dir, src: clearLadderFromDir(dir) };
}

/** A tiny "video" the API's sniff accepts (an ISO-BMFF `ftyp` box); the worker never reads it in this suite. */
const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 7)]);

test.describe.configure({ mode: 'serial' });

let center: LearningCenter;
let lessonId = 0;
let courseId = 0;
let ladder: { dir: string; src: FakeSource } | null = null;
let wmCode = '';
const errors: string[] = [];
const worker = () => new FakeWorker({ api: consoleUrl(), token: TOKEN, workerId: 'e2e1' });

type VideoListing = { allCenters: boolean; tenantIds: number[] };
let previousListing: VideoListing | null = null;

/** The console's `learning.video` listing, changed through the platform API on a page of its own. */
async function setVideoListing(browser: Browser, next: (prev: VideoListing) => VideoListing): Promise<void> {
  const page = await browser.newPage();
  const platform = await platformApi(page);
  const cur = await platform.call<PlatformSettingDto>('GET', API.platform.settings('learning'));
  const v = cur.value as unknown as { video: VideoListing };
  await platform.call('PUT', API.platform.settings('learning'), { value: { ...v, video: next(v.video) }, version: cur.version });
  await page.close();
}

/** axe at 390 and 1440, Arabic and English, after `ready`. */
async function axeAll(page: Page, url: string, label: string, ready: (p: Page) => Promise<void>): Promise<void> {
  for (const lang of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await page.goto(url);
      await switchLanguage(page, lang);
      await ready(page);
      if (width === 390) await expectNoSideScroll(page, `${label} ${lang}`);
      expect(await axeCheck(page, `${label} ${lang} ${width}`), `${label} ${lang} ${width}`).toEqual([]);
    }
  }
  await switchLanguage(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  test.skip(!TOKEN, 'E2E_WORKER_TOKEN: the API\'s worker token (its sha256 in LEARN_WORKER_TOKEN_SHA256)');
  const page = await browser.newPage();
  center = await learningCenter(page);
  // protected video on for THIS center only during the run (the console's `learning.video`; restored after): the worker
  // below claims this run's videos, never an earlier run's leftovers. A page of its own: this one is signed in already.
  await setVideoListing(browser, (prev) => {
    previousListing = prev;
    return { allCenters: false, tenantIds: [center.tenantId!] };
  });
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'فيزياء الثالث الثانوي', en: '' } });
  courseId = course.id;
  const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الكهربية', en: '' } });
  const lesson = await api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), { kind: 'video', title: { ar: 'قانون أوم', en: '' } });
  lessonId = lesson.id;
  ladder = realLadder();
  await page.close();
});

test.afterAll(async ({ browser }) => {
  if (ladder) rmSync(ladder.dir, { recursive: true, force: true });
  if (previousListing) await setVideoListing(browser, () => previousListing!);
});

test('a video lesson: upload → queued → processed → the staff preview plays', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  watchErrors(page.context(), errors);
  await loginAs(page, center.url, center.login, center.password);
  await switchLanguage(page, 'ar');
  const url = `${center.url}/learning/lessons/${lessonId}`;

  await test.step('the upload from the browser → «في قائمة انتظار المعالجة», place 1', async () => {
    await page.goto(url);
    await page.getByTestId('lrn-video-upload').setInputFiles({ name: 'ohm.mp4', mimeType: 'video/mp4', buffer: FAKE_MP4 });
    await expect(page.getByTestId('lrn-video-state')).toContainText('في قائمة انتظار المعالجة', { timeout: 30_000 });
    await expect(page.getByText(/الترتيب في قائمة الانتظار: \d+/)).toBeVisible();
    // the lesson saved the media (a draft autosaves)
    await expect.poll(async () => (await page.evaluate(() => document.querySelector('[data-testid="lrn-lesson-save-state"]')?.textContent ?? '')), { timeout: 15_000 }).not.toContain('غير محفوظة');
  });

  await axeAll(page, url, 'lesson (queued)', async (p) => {
    await expect(p.getByTestId('lrn-video-state')).toBeVisible();
  });

  await test.step('the worker processes it (protocol v1 on the console host)', async () => {
    const done = await worker().drain(ladder?.src ?? syntheticSource(12, { height: 720, renditions: ['720p', '480p', '360p'] }));
    expect(done).toHaveLength(1);
    await page.goto(url);
    await expect(page.getByTestId('lrn-video-status')).toContainText('جاهز', { timeout: 30_000 });
  });

  await test.step('«معاينة الفيديو»: the learners\' player (ecms-lrn-player, staff transport) plays the encrypted segments; the watermark moves over it', async () => {
    test.skip(!ladder, 'no ffmpeg: synthetic segments do not play');
    const preview = page.getByTestId('lrn-video-preview');
    const video = preview.locator('video');
    await preview.getByTestId('learn-player-start').click();
    await video.evaluate((v: HTMLVideoElement) => { v.muted = true; });
    await expect(preview.getByTestId('learn-player')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await expect(preview.getByTestId('learn-player-notice')).toBeVisible();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(1.5);
    const wm = await preview.getByTestId('learn-player-watermark').innerText();
    expect(wm).toMatch(/[A-HJ-NP-Z2-9]{6} · \d{2}:\d{2}/);
    wmCode = /([A-HJ-NP-Z2-9]{6})/.exec(wm)![1]!;
    // seek into the second key group: a seek beat moves the window first, the key follows
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 7; });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(7.5);
    // «إغلاق المعاينة»: the session ends, a fresh idle player is back
    await page.getByTestId('lrn-video-preview-close').click();
    await expect(preview.getByTestId('learn-player-start')).toBeVisible();
  });

  await test.step('«عدد مرات المشاهدة» saved with the lesson', async () => {
    await page.getByTestId('lrn-lesson-max-views').fill('3');
    await expect.poll(async () => (await page.evaluate(() => document.querySelector('[data-testid="lrn-lesson-save-state"]')?.textContent ?? '')), { timeout: 15_000 }).toContain('تم');
  });
  expect(errors).toEqual([]);
});

test('«إضافة درس» offers «درس فيديو» only while protected video is on: a video lesson created through the menu; the entry gone when video is off', async ({ page, browser }) => {
  watchErrors(page.context(), errors);
  await loginAs(page, center.url, center.login, center.password);
  await switchLanguage(page, 'ar');
  const kind = (k: string) => page.getByTestId(`${LRN_TID.course.lessonKind}-${k}`);
  await test.step('video on (this center listed): the menu has «درس فيديو»; it opens the new lesson on the upload', async () => {
    await page.goto(`${center.url}/learning/courses/${courseId}`);
    await page.getByTestId(LRN_TID.course.addLesson).click();
    await expect(kind('video')).toBeVisible();
    await kind('video').click();
    await page.getByTestId(`${LRN_TID.course.lessonTitle}-ar`).fill('القدرة الكهربية');
    await page.getByTestId(LRN_TID.course.lessonCreate).click();
    await expect(page.locator('tui-dialog')).toHaveCount(0);
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    // the video section's drop zone (its file input is hidden behind it)
    await expect(page.getByTestId('lrn-video-upload')).toBeAttached();
    await expect(page.getByText('اختر ملف الفيديو أو اسحبه إلى هنا')).toBeVisible();
  });
  await test.step('video off (the center unlisted): no «درس فيديو» in the menu, the other kinds as before', async () => {
    await setVideoListing(browser, () => ({ allCenters: false, tenantIds: [] }));
    try {
      await page.goto(`${center.url}/learning/courses/${courseId}`);
      await page.getByTestId(LRN_TID.course.addLesson).click();
      await expect(kind('text')).toBeVisible();
      await expect(kind('youtube')).toBeVisible();
      await expect(kind('video')).toHaveCount(0);
    } finally {
      await setVideoListing(browser, () => ({ allCenters: false, tenantIds: [center.tenantId!] }));
    }
  });
  expect(errors).toEqual([]);
});

test('«ملفات التعلّم»: a rejected video shows why; «إعادة المحاولة» queues it again', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  const start = await api.post<{ mediaId: number; url: string; headers: Record<string, string> }>(LEARNING_PATHS.uploads, { kind: 'video', name: 'broken.mp4', bytes: FAKE_MP4.length, mime: 'video/mp4' });
  expect((await page.request.put(start.url, { headers: start.headers, data: FAKE_MP4 })).ok()).toBe(true);
  await api.post(LEARNING_PATHS.uploadComplete(start.mediaId), { parts: [] });
  const w = worker();
  const c = await w.claim();
  expect(c.status).toBe(200);
  expect((await w.probe(c.body, { ...syntheticSource(30), vCodec: 'mpeg2video' })).status).toBe(422);
  await switchLanguage(page, 'ar');
  await page.goto(`${center.url}/learning/media`);
  const row = page.getByTestId('lrn-media-row').filter({ hasText: 'broken.mp4' });
  await expect(row).toContainText('صيغة الفيديو غير مدعومة');
  await axeAll(page, `${center.url}/learning/media`, 'media', async (p) => {
    await expect(p.getByTestId('lrn-media-retry').first()).toBeVisible();
  });
  await page.goto(`${center.url}/learning/media`);
  await row.getByTestId('lrn-media-retry').click();
  await expect(row.getByTestId('lrn-video-state')).toContainText('في قائمة انتظار المعالجة');
  // the queue left empty for the next run
  expect(await worker().drain(syntheticSource(12, { height: 360, renditions: ['360p'] }))).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('«إعدادات التعلّم»: the protected-video settings', async ({ page }) => {
  watchErrors(page.context(), errors);
  await loginAs(page, center.url, center.login, center.password);
  await switchLanguage(page, 'ar');
  await page.goto(`${center.url}/learning/settings`);
  const card = page.getByTestId('lrn-video-settings');
  await expect(card).toContainText('لا توجد وسيلة تمنع تسجيل الشاشة تمامًا');
  await card.getByTestId('lrn-video-devices').fill('3');
  await card.getByTestId('lrn-video-1080p').check();
  await card.getByTestId('lrn-video-settings-save').click();
  await expect(page.getByText('تم حفظ إعدادات التعلّم')).toBeVisible();
  await axeAll(page, `${center.url}/learning/settings`, 'settings (video)', async (p) => {
    await expect(p.getByTestId('lrn-video-settings')).toBeVisible();
  });
  expect(errors).toEqual([]);
});

test('«تنبيهات الحماية»: the search by the session code; «إيقاف الجلسة»', async ({ page }) => {
  watchErrors(page.context(), errors, [/status of 4(09|10)/]);
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  // a live session to stop: a fresh staff preview of the lesson's video (its code is the watermark's)
  const lesson = await api.getJson<LrnLessonDto>(LEARNING_PATHS.lesson(lessonId));
  const live = await api.post<PlayStart>(LEARNING_PATHS.mediaPlay(lesson.mediaId!), {});
  expect(live.watermark.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  await switchLanguage(page, 'ar');
  await page.goto(`${center.url}/learning`);
  await page.getByTestId('lrn-nav-security').or(page.locator('a[href$="/learning/security"]')).first().click();
  await expect(page.getByTestId('lrn-security-events')).toBeVisible();
  if (wmCode) {
    // the earlier preview (test 1), by its code typed in lower case
    await page.getByTestId('lrn-security-code').fill(wmCode.toLowerCase());
    await page.getByRole('button', { name: 'بحث' }).click();
    await expect(page.getByTestId('lrn-security-session')).toHaveCount(1);
    await expect(page.getByTestId('lrn-security-session')).toContainText('معاينة من فريق المركز');
  }
  await page.getByTestId('lrn-security-code').fill(live.watermark.code);
  await page.getByRole('button', { name: 'بحث' }).click();
  const s = page.getByTestId('lrn-security-session');
  await expect(s).toHaveCount(1);
  await expect(s).toContainText('تعمل الآن');
  await s.getByTestId('lrn-security-revoke').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('تم إيقاف الجلسة')).toBeVisible();
  await expect(s).toContainText('أوقفها المركز');
  await expect(s.getByTestId('lrn-security-revoke')).toHaveCount(0);
  // the stopped session's playlist answers 410 learn_play_revoked (the staff bearer, as the preview's hls.js sends it)
  const master = await page.request.get(new URL(live.masterUrl, center.url).toString(), { headers: { Authorization: `Bearer ${auth.accessToken}` } });
  expect(master.status()).toBe(410);
  expect(await master.json()).toMatchObject({ code: 'learn_play_revoked' });
  await axeAll(page, `${center.url}/learning/security`, 'security', async (p) => {
    await expect(p.getByTestId('lrn-security-events')).toBeVisible();
  });
  expect(errors).toEqual([]);
});
