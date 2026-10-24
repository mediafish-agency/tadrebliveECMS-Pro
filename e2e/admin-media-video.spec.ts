/**
 * Phase 7 P7-C — a video through the console, at the front door in Google Chrome (e2e/media.config.ts: H.264):
 *  1. «مكتبة الوسائط»: a member of the `content` role uploads an MP4; the browser captures its poster from a frame (shown
 *     in the alt-text dialog), uploads it as a library image, then the video with it; the tile says «فيديو» with its
 *     length, its thumbnail is the poster;
 *  2. a page holding that video (a `video` section, source file, click-to-play) is published from the editor («نشر»);
 *     the live page plays it from /files with the captured poster — unmuted once the visitor presses play (Phase 11) —
 *     names it in its VideoObject JSON-LD, and lists `media-src` in its CSP. No console error anywhere, no third-party
 *     request.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { API, TID, cmsRevTag, mediaKindOf, type CmsMediaDto, type CmsPageDto } from '@ecms/shared';
import { DOOR, createStaff, freshPage, ownerApi, runStamp, signInSlot, type Watch } from './helpers/door.js';

/**
 * A clip of this run only (a colour of its own: the library keeps one item per content, and the site spec uploads the
 * repo's fixture): ffmpeg's libx264, baseline, faststart, silent — a few KB.
 */
function uniqueClip(): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-e2e-clip-'));
  try {
    const color = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
    const out = join(dir, 'clip.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x${color}:size=64x36:rate=10:duration=1`,
      '-c:v', 'libx264', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', '-map_metadata', '-1', out]);
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.describe.configure({ mode: 'serial' });

/**
 * The console's sign-in (helpers/auth.ts loginAs), reading the answer before the app navigates: Google Chrome drops a
 * response's body once its page moved on (Playwright's Chromium keeps it).
 */
async function consoleSignIn(p: Page, login: string, password: string): Promise<void> {
  await signInSlot(DOOR.url);
  await p.goto(`${DOOR.url}/admin/login`);
  await expect(p.getByTestId(TID.login.form)).toBeVisible();
  await p.getByTestId(TID.login.login).fill(login);
  await p.getByTestId(TID.login.password).fill(password);
  const answered = p.waitForResponse((r) => new URL(r.url()).pathname === API.auth.login && r.request().method() === 'POST');
  await p.getByTestId(TID.login.submit).click();
  expect((await answered).status()).toBe(200);
  await expect(p.getByTestId(TID.shell.sidebar)).toBeVisible();
}

const L = (ar: string, en: string) => ({ ar, en });
let page: Page;
let w: Watch;
let video: CmsMediaDto;
let pageId = 0;
const stamp = runStamp();

test.beforeAll(async ({ browser }, info) => {
  if (info.project.name !== 'media') return;
  test.setTimeout(2 * 60_000);
  const member = await createStaff(await ownerApi(), 'content');
  const fresh = await freshPage(browser);
  page = fresh.page;
  w = fresh.w;
  await consoleSignIn(page, member.email, member.password);
});

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'media', 'runs in e2e/media.config.ts (Google Chrome: H.264)');
});

test.afterAll(async ({}, info) => {
  if (info.project.name !== 'media') return;
  await page?.context().close();
  expect(w.errors, 'console errors').toEqual([]);
  expect(w.thirdParty, 'third-party requests').toEqual([]);
});

test('the library: an MP4 uploaded with its poster captured in the browser', async () => {
  await page.goto(`${DOOR.url}/admin/content/media`);
  const posterUp = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.media && r.request().method() === 'POST');
  const videoUp = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.mediaVideo);
  await page.getByTestId(TID.cms.mediaUpload).setInputFiles({ name: `clip-${stamp}.mp4`, mimeType: 'video/mp4', buffer: uniqueClip() });
  // the frame the browser drew, in the alt-text dialog
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('img[src^="blob:"]')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId(`${TID.cms.mediaAlt}-ar`).fill(`مسح بطاقة الطالب ${stamp}`);
  await page.getByTestId(`${TID.cms.mediaAlt}-en`).fill(`A student card scan ${stamp}`);
  await dialog.getByRole('button', { name: 'رفع' }).click();
  const poster = (await (await posterUp).json()) as CmsMediaDto;
  video = (await (await videoUp).json()) as CmsMediaDto;
  expect(poster).toMatchObject({ mime: 'image/webp', width: 64, height: 36 });
  expect(video).toMatchObject({ kind: 'video', mime: 'video/mp4', durationMs: 1000, posterMediaId: poster.id, alt: L(`مسح بطاقة الطالب ${stamp}`, `A student card scan ${stamp}`) });
  const tile = page.getByTestId(TID.cms.mediaItem(video.id));
  await expect(tile).toContainText('فيديو');
  await expect(tile).toContainText('0:01');
  await expect(tile.locator('img')).toHaveAttribute('src', new RegExp(poster.sha256));
  expect(mediaKindOf(video)).toBe('video');
});

test('a page with the video, published from the editor: the live page plays it with its poster, its VideoObject, media-src', async ({ request }) => {
  const owner = await ownerApi();
  const created = await owner.post<CmsPageDto>(API.platform.cms.pages, { slug: `p/video-${stamp}`, kind: 'standard', title: L('فيديو المركز', 'The center video') });
  pageId = created.id;
  const section = { id: 'vblock0001', type: 'video', variant: 'default', data: { youtubeId: null, title: L('كيف يسجّل المسح الحضور', 'How a scan records attendance'), poster: null, source: 'file', file: { mediaId: video.id }, playback: 'click', frame: 'none', framePath: null } };
  const empty = { title: L('', ''), description: L('', ''), ogImageMediaId: null, noindex: false };
  await owner.put(API.platform.cms.pageDraft(pageId), { draft: { sections: [section], seo: empty }, title: L('فيديو المركز', 'The center video'), langs: ['ar', 'en'] }, { 'If-Match': cmsRevTag(created.draftRev) });

  await page.goto(`${DOOR.url}/admin/content/pages`);
  await page.getByTestId(TID.cms.pageRow(pageId)).click();
  await expect(page.getByTestId(TID.cms.outline)).toBeVisible();
  await page.getByTestId(TID.cms.publish).click();
  const published = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.pagePublish(pageId));
  await page.getByTestId(TID.cms.publishNow).click();
  expect((await published).status()).toBe(200);

  const path = `/p/video-${stamp}`;
  await expect.poll(async () => (await request.get(`${DOOR.url}${path}`)).status(), { timeout: 10_000 }).toBe(200);
  const res = await request.get(`${DOOR.url}${path}`);
  const html = await res.text();
  expect(html).toContain(`<source src="${video.variants[0]!.path}"`);
  // click-to-play is never muted (Phase 11: a video's sound — the tour's music — plays once the visitor presses play)
  expect(html).toMatch(/<video playsinline preload="none" poster="\/files\/p\/[0-9a-f]{2}\/[0-9a-f]{64}-64\.webp" width="64" height="36" controls data-play="click"/);
  expect(html).not.toMatch(/<video[^>]* muted/);
  expect(html).toContain('"@type":"VideoObject"');
  expect(res.headers()['content-security-policy']).toContain("media-src 'self'");
  // the file itself is served as a video, in ranges
  const file = await request.get(`${DOOR.url}${video.variants[0]!.path}`, { headers: { Range: 'bytes=0-15' } });
  expect(file.status()).toBe(206);
  expect(file.headers()['content-type']).toBe('video/mp4');

  // and it plays in the visitor's browser once pressed — unmuted (a real click: the user activation an unmuted video
  // needs; site.js leaves a click-to-play video alone)
  const visitor = await page.context().browser()!.newContext({ locale: 'ar-EG' });
  const vp = await visitor.newPage();
  await vp.goto(`${DOOR.url}${path}`);
  const player = vp.locator('video[data-play="click"]');
  await expect(player).toHaveAttribute('controls', '');
  await player.click();
  // Chrome's native controls start it on that click; if the click met the control bar instead, it still activated the page
  await player.evaluate((v: HTMLVideoElement) => (v.paused ? v.play() : undefined));
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.1);
  expect(await player.evaluate((v: HTMLVideoElement) => ({ muted: v.muted, volume: v.volume }))).toEqual({ muted: false, volume: 1 });
  await visitor.close();
});
