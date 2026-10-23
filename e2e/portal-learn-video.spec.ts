/**
 * OWNER: player-embeds (Phase 9b, W4) — the protected player in the browser (docs/PHASE9-LMS-PLAN.md §6, §9.2), on a
 * real learner session (a fresh center built through the staff API: portal-learn-setup.ts) and a LOCAL FAKE of the
 * playback API + learning CDN (portal-learn-video-fake.ts: real AES-128 fMP4 media made as the worker will, the §4.5
 * playlists, the §6.3 key window). Chromium and WebKit (iPhone 13) at 390 × 844 with e2e/portal-learn.config.ts;
 * WebKit polls with plain waits (S3: waitForFunction closes the WebKit page while a video plays).
 *  1. play: the facade, the press, hls.js (light) with the worker FILE, the session's playlists and keys with the bearer,
 *     the CDN's segments without it, the moving watermark (name, code, session code, time) on the picture;
 *  2. seek: a beat with the new position before the keys of its group (the window: no key outside it ever served),
 *     ±10 s; the buffer stays within S3's bound before the first seek;
 *  3. quality: the menu (720 / 480 / 360 + «تلقائي»), 360p switched to;
 *  4. takeover: the beat answers `taken_over` — the player stops (nothing more from the CDN), says why, and «المشاهدة
 *     على هذا الجهاز» starts a new session;
 *  5. expiry: a minute before the session's end a new one starts transparently (a new watermark code), still playing;
 *  6. the watermark is never dragged away (put back), and tamper → stop: hidden by an attribute, faded by a style sheet;
 *  7. fullscreen is the container's (the watermark inside it), or the CSS fullscreen where the element cannot;
 *  8. axe: 0 serious / critical on the player (Arabic 390, English 1440); no console error in the run.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { LEARN_TID, TID, type LearnLessonView } from '@ecms/shared';
import { axeCheck, watchErrors } from './learning-staff-setup.js';
import { learnFixture, type LearnFixture } from './portal-learn-setup.js';
import { FakePlay, fakeCdn, fakeMedia, type FakeMedia } from './portal-learn-video-fake.js';

test.describe.configure({ mode: 'serial', timeout: 240_000 });
test.use({ viewport: { width: 390, height: 844 } });

const LESSON = 900_001;
const P = {
  root: 'learn-player', start: 'learn-player-start', toggle: 'learn-player-toggle', forward: 'learn-player-forward', quality: 'learn-player-quality',
  qualityOption: 'learn-player-quality-option', fullscreen: 'learn-player-fullscreen', watermark: 'learn-player-watermark', message: 'learn-player-message',
  action: 'learn-player-action', notice: 'learn-player-notice', views: 'learn-player-views',
} as const;

let f: LearnFixture;
let media: FakeMedia;
let cdn: Awaited<ReturnType<typeof fakeCdn>>;
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  media = fakeMedia();
  cdn = await fakeCdn(media);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  f = await learnFixture(page, `v${test.info().project.name.slice(-3)}${Date.now().toString(36).slice(-3)}`);
  await page.close();
});

test.afterAll(async () => {
  await cdn?.close();
  expect(errors, 'console errors').toEqual([]);
});

const lessonView = (): LearnLessonView => ({
  docMedia: {}, id: LESSON, courseId: f.courseId, kind: 'video', title: { ar: 'محاضرة: الحركة في خط مستقيم', en: 'Lecture: motion in a straight line' }, body: null,
  youtubeId: null, embed: null, pdf: null, quizId: null,
  video: { durationSec: 140, protection: 'standard', posterUrl: null, maxViews: 3, viewsUsed: 1 },
  prevLessonId: null, nextLessonId: null, progress: { status: 'started', positionSec: 0, completedAt: null },
});

/** The slip's QR → the code form → the PIN → the notices (portal-learn.spec.ts's way in). */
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

/** Plain-wait polling (WebKit-safe): until `cond()` holds, or fail with the last value. */
async function until<T>(page: Page, read: () => Promise<T>, cond: (v: T) => boolean, label: string, seconds = 30): Promise<T> {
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
  const b: string[] = [];
  for (let i = 0; i < v.buffered.length; i++) b.push(`${v.buffered.start(i).toFixed(1)}-${v.buffered.end(i).toFixed(1)}`);
  return { t: Math.round(v.currentTime * 10) / 10, paused: v.paused, seeking: v.seeking, rs: v.readyState, h: v.videoHeight, b: b.join(','), ns: v.networkState, err: v.error?.code ?? null };
});

/** The watermark's box against the picture's (object-fit: contain). */
const watermarkOnPicture = (page: Page) => page.evaluate(() => {
  const box = document.querySelector<HTMLElement>('[data-testid="learn-player"]')!;
  const v = box.querySelector('video')!;
  const w = box.querySelector<HTMLElement>('[data-lrn-watermark]')!;
  const r = v.getBoundingClientRect();
  const s = Math.min(r.width / (v.videoWidth || r.width), r.height / (v.videoHeight || r.height));
  const pw = (v.videoWidth || r.width) * s;
  const ph = (v.videoHeight || r.height) * s;
  const pic = { l: r.left + (r.width - pw) / 2, t: r.top + (r.height - ph) / 2, r: r.left + (r.width + pw) / 2, b: r.top + (r.height + ph) / 2 };
  const o = w.getBoundingClientRect();
  const cs = getComputedStyle(w);
  return {
    inside: o.left >= pic.l - 2 && o.top >= pic.t - 2 && o.right <= pic.r + 2 && o.bottom <= pic.b + 2, text: w.textContent ?? '', opacity: Number(cs.opacity),
    display: cs.display, inContainer: box.contains(w), left: o.left, top: o.top,
  };
});

interface Opened { page: Page; fake: FakePlay; requests: string[] }

/** A fresh page on the video lesson with the fake API installed (the press not made yet). */
async function openLesson(context: BrowserContext, opts: FakePlay['options'] = {}): Promise<Opened> {
  const fake = new FakePlay(media, cdn.origin, LESSON, lessonView);
  fake.options = opts;
  await fake.install(context);
  const page = await context.newPage();
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  // the context's session when it has one (a second page of a test), else the code sign-in
  const signedIn = await context.cookies().then((c) => c.some((x) => /ecms_prt$/.test(x.name)));
  if (!signedIn) await signIn(page);
  await page.goto(`${f.center.url}/portal/learn/s/${f.studentId}/l/${LESSON}`);
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'video');
  await expect(page.getByTestId(P.start)).toBeVisible();
  return { page, fake, requests };
}

/** A control of the player: the controls shown first (they hide after 3 s of playing), then the click. */
async function ctl(page: Page, testId: string): Promise<void> {
  await page.getByTestId(P.root).dispatchEvent('pointermove');
  await page.getByTestId(testId).click();
}

async function press(o: Opened, toSec = 4): Promise<void> {
  await o.page.getByTestId(P.start).click();
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  // a browser that refused to start the sound after the session's request shows the button again: one more press (a
  // user's second tap — WebKit's autoplay rule)
  await o.page.waitForTimeout(1500);
  if (await o.page.getByTestId(P.start).isVisible()) await o.page.getByTestId(P.start).click();
  await until(o.page, async () => ({ ...(await videoState(o.page)), nudges: await o.page.getByTestId(P.root).getAttribute('data-nudges') }),
    (s) => s.t >= toSec && !s.paused && s.rs >= 3, `playing past ${toSec} s`, 40);
}

test.beforeEach(({ context }) => watchErrors(context, errors, [/the server responded with a status of 429/, /Failed to load resource.*\/k\/\d+/]));

test('1 · the press starts a protected session: hls.js light with the worker file, ticketed playlists and keys, the CDN without a bearer, the moving watermark', async ({ context }) => {
  const o = await openLesson(context);
  const { page, fake } = o;
  // nothing asked before the press: no session, no playlist, nothing from the CDN
  expect(fake.log.starts).toEqual([]);
  expect(cdn.log.length).toBe(0);
  await expect(page.getByTestId(P.views)).toContainText('مرات المشاهدة: 1 من 3');
  await expect(page.getByTestId(P.notice)).toContainText('هذا الفيديو محمي');
  // the media element: our controls only, no PiP / remote playback / AirPlay; every fetch of it in CORS mode (the
  // browser's own HLS fetches the CDN itself: an Origin on every segment — a CDN that does not vary by Origin never
  // keeps a no-CORS answer)
  const attrs = await page.locator('[data-testid="learn-player"] video').evaluate((v) => ['controls', 'playsinline', 'disablepictureinpicture', 'disableremoteplayback', 'x-webkit-airplay', 'crossorigin'].map((a) => `${a}=${v.getAttribute(a)}`));
  expect(attrs).toEqual(['controls=null', 'playsinline=', 'disablepictureinpicture=', 'disableremoteplayback=', 'x-webkit-airplay=deny', 'crossorigin=anonymous']);
  expect(await page.locator('[data-testid="learn-player"] video').evaluate((v) => (v as HTMLVideoElement).crossOrigin)).toBe('anonymous');

  await press(o);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-engine', 'hls');
  expect(fake.log.starts).toEqual([{ client: 'mse', auth: true }]);
  // the worker is a file of our origin (worker-src 'self', never blob:), hls.js the light build's chunk
  expect(o.requests.some((u) => new URL(u).pathname === '/media/hls/hls.worker.js')).toBe(true);
  // the session's playlists and keys: ticketed, with the bearer; the CDN never sees it
  expect(fake.log.playlists.length).toBeGreaterThanOrEqual(2);
  expect(fake.log.playlists.every((p) => p.auth)).toBe(true);
  expect(fake.log.keys.filter((k) => k.status === 200).map((k) => k.g)).toContain(0);
  expect(fake.log.keys.every((k) => k.ticketOk && k.auth)).toBe(true);
  expect(cdn.log.length).toBeGreaterThan(0);
  expect(cdn.log.filter((c) => c.auth)).toEqual([]);
  // every CDN fetch carried our Origin (CORS mode)
  expect(cdn.log.filter((c) => c.origin !== new URL(f.center.url).origin)).toEqual([]);
  // every request: our origin, the CDN, nothing else
  const origins = new Set(o.requests.map((u) => new URL(u).origin));
  expect([...origins].filter((x) => x !== new URL(f.center.url).origin && x !== cdn.origin && !x.startsWith('data:') && x !== 'null')).toEqual([]);
  // the watermark: the account's lines + the session code + the time, on the picture
  const code = fake.current()!.code;
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-session', code);
  const w1 = await watermarkOnPicture(page);
  expect(w1.text).toContain('مريم');
  expect(w1.text).toContain('ST00042');
  expect(w1.text).toMatch(new RegExp(`${code} · \\d{2}:\\d{2}`));
  expect(w1.inside).toBe(true);
  expect(w1.opacity).toBeCloseTo(0.2, 2);
  // it moves (8–15 s)
  const moved = await until(page, () => watermarkOnPicture(page), (w) => Math.abs(w.left - w1.left) + Math.abs(w.top - w1.top) > 4, 'the watermark moved', 20);
  expect(moved.inside).toBe(true);
  // a beat came (the pause beats at once)
  await ctl(page, P.toggle);
  await until(page, async () => fake.log.beats.length, (n) => n > 0, 'a beat');
  const beat = fake.log.beats.at(-1)!.body;
  expect(beat).toMatchObject({ playing: false, visible: true, fullscreen: false });
  // the egress estimate: what the beats carried since the start (the last may carry none: the buffer is full)
  expect(fake.log.beats.reduce((n, b) => n + b.body.bytes, 0)).toBeGreaterThan(0);
  await page.close();
});

test('2 · seek: the new position is beaten before its keys; no key outside the window is ever served; ±10 s', async ({ context }) => {
  const o = await openLesson(context);
  const { page, fake } = o;
  await press(o, 6);
  await page.waitForTimeout(3000);
  // S3's buffer: before the first seek, only group 0's fragments (and at most the next group's key)
  const before = new Set(fake.log.keys.filter((k) => k.status === 200).map((k) => k.g));
  expect([...before].every((g) => g <= 1)).toBe(true);
  for (const [to, group] of [[65, 1], [125, 2]] as const) {
    await page.evaluate((t) => { document.querySelector<HTMLVideoElement>('[data-testid="learn-player"] video')!.currentTime = t; }, to);
    await until(page, () => videoState(page), (s) => s.t >= to + 3 && !s.paused, `playing after the seek to ${to}`, 40);
    const served = fake.log.keys.filter((k) => k.g === group && k.status === 200);
    expect(served.length).toBeGreaterThan(0);
    // the key was served only once the beat said a position inside its window
    expect(served.every((k) => group >= Math.floor(k.pos / 60) - 1 && group <= Math.floor(k.pos / 60) + 2)).toBe(true);
    expect(fake.log.beats.some((b) => Math.abs(b.body.pos - to) < 2)).toBe(true);
  }
  // a refusal never stopped the player; nothing but 200 / 429
  expect(fake.log.keys.every((k) => k.status === 200 || k.status === 429)).toBe(true);
  // +10 s
  const t0 = (await videoState(page)).t;
  await ctl(page, P.forward);
  await until(page, () => videoState(page), (s) => s.t >= t0 + 9, '+10 s', 20);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await page.close();
});

test('3 · quality: 720p / 480p / 360p and «تلقائي»; 360p switched to', async ({ context }) => {
  const o = await openLesson(context);
  const { page } = o;
  await press(o);
  await ctl(page, P.quality);
  for (const h of [720, 480, 360]) await expect(page.getByTestId(`${P.qualityOption}-${h}`)).toBeVisible();
  await expect(page.getByTestId(`${P.qualityOption}-auto`)).toBeVisible();
  await page.getByTestId(`${P.qualityOption}-360`).click();
  await expect(page.getByTestId(P.quality)).toHaveText('360p');
  await until(page, () => videoState(page), (s) => s.h === 360 && !s.paused, 'the picture at 360p', 40);
  await ctl(page, P.quality);
  await page.getByTestId(`${P.qualityOption}-auto`).click();
  await expect(page.getByTestId(P.quality)).toHaveText('تلقائي');
  await page.close();
});

test('4 · takeover: the beat says another device took over — the player stops and says why; «المشاهدة على هذا الجهاز» starts again', async ({ context }) => {
  const o = await openLesson(context);
  const { page, fake } = o;
  await press(o);
  fake.answers.push({ stop: 'taken_over' });
  await ctl(page, P.toggle); // a pause beats at once
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-stop', 'taken_over');
  await expect(page.getByTestId(P.message)).toContainText('بدأ المشاهدة على جهاز آخر');
  expect((await videoState(page)).paused).toBe(true);
  const quiet = cdn.log.length;
  await page.waitForTimeout(3000);
  expect(cdn.log.length, 'nothing more from the CDN after the stop').toBe(quiet);
  await expect(page.getByTestId(P.action)).toHaveText('المشاهدة على هذا الجهاز');
  await page.getByTestId(P.action).click();
  await until(page, async () => fake.log.starts.length, (n) => n === 2, 'a new session');
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await until(page, () => videoState(page), (s) => !s.paused && s.t > 1, 'playing again', 40);
  await page.close();
});

test('5 · expiry: a minute before the session\'s end a new one starts transparently, with a new watermark code', async ({ context }) => {
  const o = await openLesson(context, { expiresInSec: 66 });
  const { page, fake } = o;
  await press(o, 2);
  const first = fake.sessions[0]!;
  await until(page, async () => fake.log.starts.length, (n) => n >= 2, 'the renewal', 30);
  const second = fake.sessions.at(-1)!;
  expect(second.sid).not.toBe(first.sid);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-session', second.code);
  await expect(page.getByTestId(P.watermark)).toContainText(second.code);
  expect(fake.log.ends.some((e) => e.sid === first.sid)).toBe(true);
  const t = (await videoState(page)).t;
  await until(page, () => videoState(page), (s) => s.t > t + 2 && !s.paused, 'still playing on the new session', 30);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await page.close();
});

test('6 · the watermark cannot be dragged away; hiding or fading it stops the video (tamper → stop)', async ({ context }) => {
  let o = await openLesson(context);
  await press(o);
  // dragged off the picture: put back at once, playback goes on
  await o.page.evaluate(() => { document.querySelector<HTMLElement>('[data-lrn-watermark]')!.style.left = '-900px'; });
  await o.page.waitForTimeout(800);
  expect((await watermarkOnPicture(o.page)).inside).toBe(true);
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  // hidden by an attribute: the observer stops it at once
  await o.page.evaluate(() => document.querySelector<HTMLElement>('[data-lrn-watermark]')!.style.setProperty('display', 'none', 'important'));
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-stop', 'tamper');
  await expect(o.page.getByTestId(P.message)).toContainText('العلامة المائية');
  expect((await videoState(o.page)).paused).toBe(true);
  await until(o.page, async () => o.fake.log.beats.filter((b) => (b.body.events.tamper ?? 0) > 0).length, (n) => n > 0, 'the tamper beat');
  await o.page.close();

  // faded by a style sheet (no attribute changes): the 2-s check stops it
  o = await openLesson(context);
  await press(o);
  await o.page.evaluate(() => {
    const s = document.createElement('style');
    s.textContent = '[data-lrn-watermark] { opacity: 0 !important; }';
    document.head.append(s);
  });
  await expect(o.page.getByTestId(P.root)).toHaveAttribute('data-stop', 'tamper', { timeout: 6000 });
  await expect(o.page.getByTestId(P.action)).toHaveText('إعادة تحميل الصفحة');
  await o.page.close();
});

test('7 · fullscreen is the container\'s: the watermark goes with it (a CSS fullscreen where the element cannot)', async ({ context }) => {
  const o = await openLesson(context);
  const { page } = o;
  await press(o);
  await ctl(page, P.fullscreen);
  const fs = await until(page, () => page.evaluate(() => {
    const box = document.querySelector('[data-testid="learn-player"]')!;
    return { element: document.fullscreenElement === box, pseudo: box.classList.contains('pseudo-fs'), other: !!document.fullscreenElement && document.fullscreenElement !== box };
  }), (s) => s.element || s.pseudo, 'fullscreen', 10);
  expect(fs.other).toBe(false);
  // the controls stay on the screen (inside the viewport) in either fullscreen
  const bar = await page.getByTestId(P.fullscreen).boundingBox();
  const vp = page.viewportSize()!;
  expect(bar && bar.y + bar.height <= vp.height + 1 && bar.y >= 0, `the fullscreen button on screen: ${JSON.stringify(bar)} in ${JSON.stringify(vp)} (${JSON.stringify(fs)})`).toBe(true);
  const w = await watermarkOnPicture(page);
  expect(w.inContainer && w.inside && w.display !== 'none').toBe(true);
  await expect(page.getByTestId(P.root)).toHaveAttribute('data-status', 'ready');
  await ctl(page, P.fullscreen);
  await until(page, () => page.evaluate(() => !document.fullscreenElement && !document.querySelector('.pseudo-fs')), (x) => x, 'out of fullscreen', 10);
  await page.close();
});

test('8 · axe on the player: Arabic at 390, English at 1440', async ({ context }) => {
  const o = await openLesson(context);
  const { page } = o;
  await press(o);
  await ctl(page, P.toggle);
  const v1 = await axeCheck(page, 'player ar 390', ['[data-lrn-watermark]']);
  expect(v1).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => localStorage.setItem('ecms.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('ecms.prefs') ?? '{}'), lang: 'en' })));
  await page.reload();
  await expect(page.getByTestId(P.start)).toBeVisible();
  await press(o);
  await ctl(page, P.toggle);
  const v2 = await axeCheck(page, 'player en 1440', ['[data-lrn-watermark]']);
  expect(v2).toEqual([]);
  await page.close();
});
