/**
 * Phase 7 P7-C — the public site's media at the front door, in Google Chrome (e2e/media.config.ts: H.264): a published
 * page with a framed real screenshot and a silent loop clip in a phone frame.
 *  - the screenshot stands in the browser frame (the example center's address and the path), the clip in the phone;
 *  - the clip plays only while it is on screen (≥ 50%) and pauses when scrolled away; its toggle pauses and plays it;
 *  - under prefers-reduced-motion it never starts by itself (the toggle says «تشغيل المقطع») and plays on request;
 *  - without JS it is the native player (controls, nothing loaded before play: preload=none);
 *  - the CSP gains `media-src` only on that page; no console error, no third-party request.
 */
import { expect, test, type Page } from '@playwright/test';
import type { CmsMediaDto } from '@ecms/shared';
import { DOOR, freshPage, ownerApi, runStamp } from './helpers/door.js';
import { publishPage, uploadImage, uploadVideo } from './helpers/media.js';

test.describe.configure({ mode: 'serial' });

const L = (ar: string, en: string) => ({ ar, en });
let path = '';
let shot: CmsMediaDto;
let clip: CmsMediaDto;

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'media') return;
  test.setTimeout(90_000);
  const owner = await ownerApi();
  shot = await uploadImage(owner, 'og-1200x630.jpg', L('كشف الحضور بعد الحفظ', 'The attendance sheet after saving'));
  const poster = await uploadImage(owner, 'hqdefault.jpg', L('مسح بطاقة الطالب', 'Scanning a student card'));
  clip = await uploadVideo(owner, 'video-loop.mp4', L('مسح البطاقة يسجّل الحضور', 'A card scan records attendance'), poster.id);
  const stamp = runStamp();
  // a long text first, so the clip starts below the fold
  const filler = Array.from({ length: 14 }, (_, i) => `فقرة ${i + 1}: نص تجريبي يملأ الصفحة قبل الصور.`).join('\n\n');
  const fillerEn = Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: filler text before the pictures.`).join('\n\n');
  const row = (title: string, extra: Record<string, unknown>) => ({ title: L(title, title), text: L('', ''), bullets: [], media: null, mock: null, link: null, before: L('', ''), ...extra });
  await publishPage(owner, `media-${stamp}`, L('صفحة الوسائط', 'Media page'), [
    { id: 'mhero00001', type: 'hero', variant: 'centered', data: { eyebrow: L('', ''), title: L('من داخل النظام', 'Inside the system'), subtitle: L('', ''), primary: null, secondary: null, media: null, mock: null, badges: [], flow: [] } },
    { id: 'mtext00001', type: 'rich-text', variant: 'narrow', data: { body: L(filler, fillerEn) } },
    {
      id: 'mrows00001', type: 'feature-rows', variant: 'alternate', data: {
        title: L('الحضور', 'Attendance'), subtitle: L('', ''),
        items: [row('الكشف', { media: { mediaId: shot.id }, frame: 'browser', framePath: '/attendance' }), row('المسح', { media: { mediaId: poster.id }, clip: { mediaId: clip.id }, frame: 'phone' })],
      },
    },
  ]);
  path = `/p/media-${stamp}`;
});

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'media', 'runs in e2e/media.config.ts (Google Chrome: H.264)');
});

const video = (page: Page) => page.locator('video[data-play="loop"]');
const paused = (page: Page) => video(page).evaluate((v: HTMLVideoElement) => v.paused);
const time = (page: Page) => video(page).evaluate((v: HTMLVideoElement) => v.currentTime);

test('a framed screenshot and a loop that plays only while on screen; its toggle pauses and plays it', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  const res = await page.goto(`${DOOR.url}${path}`);
  expect(res?.status()).toBe(200);
  const csp = res!.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("media-src 'self'");

  const browserFrame = page.locator('.row-img.shot-browser .device-browser.is-shot');
  await expect(browserFrame.locator('.browser-bar .url')).toContainText('/attendance');
  await expect(browserFrame.locator(`img[src*="${shot.sha256}"]`)).toHaveAttribute('alt', 'كشف الحضور بعد الحفظ');
  await expect(page.locator('.row-img.shot-phone .device-phone.is-shot video[data-play="loop"]')).toHaveCount(1);
  // site.js took over: no native controls, the toggle shown, nothing played yet (below the fold)
  await expect(video(page)).not.toHaveAttribute('controls', /.*/);
  const toggle = page.locator('.vid-toggle');
  await expect(toggle).toBeVisible();
  expect(await paused(page)).toBe(true);

  await video(page).scrollIntoViewIfNeeded();
  await expect.poll(() => paused(page), { timeout: 10_000, message: 'plays once on screen' }).toBe(false);
  await expect.poll(() => time(page), { timeout: 10_000 }).toBeGreaterThan(0.1);
  await expect(toggle).toHaveAttribute('aria-label', 'إيقاف المقطع مؤقتًا');

  // scrolled away: it pauses
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(() => paused(page), { timeout: 10_000, message: 'pauses off screen' }).toBe(true);

  // back on screen it plays again; the visitor's pause wins over the visibility
  await video(page).scrollIntoViewIfNeeded();
  await expect.poll(() => paused(page), { timeout: 10_000 }).toBe(false);
  await toggle.click();
  await expect.poll(() => paused(page)).toBe(true);
  await expect(toggle).toHaveAttribute('aria-label', 'تشغيل المقطع');
  await page.evaluate(() => scrollBy(0, 1));
  await page.waitForTimeout(500);
  expect(await paused(page)).toBe(true);
  await toggle.click();
  await expect.poll(() => paused(page)).toBe(false);

  expect(w.errors, 'console errors').toEqual([]);
  expect(w.thirdParty, 'third-party requests').toEqual([]);
  await ctx.close();
});

test('under prefers-reduced-motion the loop never starts by itself; the toggle plays it', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'ar-EG', timezoneId: 'Africa/Cairo', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${DOOR.url}${path}`);
  await video(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  expect(await paused(page)).toBe(true);
  const toggle = page.locator('.vid-toggle');
  await expect(toggle).toHaveAttribute('aria-label', 'تشغيل المقطع');
  await toggle.click();
  await expect.poll(() => paused(page), { timeout: 10_000 }).toBe(false);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('without JS: the native player, nothing fetched before play; media-src only on the page with a video', async ({ browser, request }) => {
  const { page, ctx, w } = await freshPage(browser, { javaScriptEnabled: false });
  await page.goto(`${DOOR.url}${path}`);
  await expect(video(page)).toHaveAttribute('controls', '');
  await expect(video(page)).toHaveAttribute('preload', 'none');
  // a loop is muted in the markup itself (Phase 11: only a click-to-play video plays its sound)
  await expect(video(page)).toHaveAttribute('muted', '');
  await expect(page.locator('.vid-toggle')).toBeHidden();
  expect(w.requests.filter((r) => r.url.endsWith('.mp4')), 'no video byte before play').toEqual([]);
  await ctx.close();
  // pages without a video (P7-E: the Arabic home and the Arabic feature pages loop the showcase's clips; their English
  // pages, the pricing page, do not)
  for (const other of ['/en', '/pricing', '/en/features/reception']) {
    const csp = (await request.get(`${DOOR.url}${other}`)).headers()['content-security-policy'] ?? '';
    expect(csp, other).not.toContain('media-src');
  }
});
