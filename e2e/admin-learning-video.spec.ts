/**
 * OWNER: video-core (Phase 9b, L-C2; docs/PHASE9-LMS-PLAN.md §9.4, §12.4) — the console's «معالجة الفيديو» and
 * «استهلاك التعلّم», on the local stack (or any stack whose API has LEARN_WORKER_TOKEN_SHA256; E2E_WORKER_TOKEN = the
 * token):
 *  1. «معالجة الفيديو»: the worker that just called (id · version, its state), the video it is processing (stage,
 *     rendition, the active time), the queue in order; «نقل إلى المقدمة» marks a queued video first; «إلغاء» asks, then
 *     the video leaves the queue for «انتهت»; the worker's next heartbeat on the cancelled lease is 409 lease_lost;
 *  2. «استهلاك التعلّم»: the center's month (the upload counted), «تصدير CSV» (UTF-8 with BOM, the same rows);
 *  3. axe at 390 and 1440, Arabic and English; no sideways scroll at 390.
 * Protected video is listed for THIS center only during the run (the console's `learning.video`), put back after.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { API, cairoToday, LEARNING_PATHS, LEARNING_PLATFORM_PATHS, type LearningJobsResponse, type LearningUsageResponse, type PlatformSettingDto } from '@ecms/shared';
import { FakeWorker } from '../apps/api/test/fakes/fake-worker.js';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { axeCheck, consoleUrl, expectNoSideScroll, learningCenter, platformApi, watchErrors, type LearningCenter } from './learning-staff-setup.js';
import type { PlatformApi } from './helpers/access.js';

const TOKEN = process.env['E2E_WORKER_TOKEN']?.trim() ?? '';
/** A tiny "video" the API's sniff accepts (an ISO-BMFF `ftyp` box); the worker never reads it here. */
const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 7)]);

test.describe.configure({ mode: 'serial' });

type VideoListing = { allCenters: boolean; tenantIds: number[] };
let center: LearningCenter;
let slug = '';
let previousListing: VideoListing | null = null;
let leased: { id: number; leaseToken: string } | null = null;
let queuedId = 0;
const errors: string[] = [];
const worker = () => new FakeWorker({ api: consoleUrl(), token: TOKEN, workerId: 'e2e-c2' });

async function withPlatform<T>(browser: Browser, fn: (p: PlatformApi) => Promise<T>): Promise<T> {
  const page = await browser.newPage();
  try {
    return await fn(await platformApi(page));
  } finally {
    await page.close();
  }
}

async function setVideoListing(p: PlatformApi, next: (prev: VideoListing) => VideoListing): Promise<void> {
  const cur = await p.call<PlatformSettingDto>('GET', API.platform.settings('learning'));
  const v = cur.value as unknown as { video: VideoListing };
  await p.call('PUT', API.platform.settings('learning'), { value: { ...v, video: next(v.video) }, version: cur.version });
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

async function consoleSignIn(page: Page): Promise<void> {
  await loginAs(page, consoleUrl(), ENV.platformEmail!, ENV.platformPassword!);
  await switchLanguage(page, 'ar');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  test.skip(!TOKEN, 'E2E_WORKER_TOKEN: the API\'s worker token (its sha256 in LEARN_WORKER_TOKEN_SHA256)');
  const page = await browser.newPage();
  center = await learningCenter(page);
  slug = new URL(center.url).hostname.split('.')[0]!;
  await withPlatform(browser, (p) => setVideoListing(p, (prev) => {
    previousListing = prev;
    return { allCenters: false, tenantIds: [center.tenantId!] };
  }));
  // two videos: the worker takes the first (being processed), the second waits in the queue
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  for (const name of ['ohm-1.mp4', 'ohm-2.mp4']) {
    const start = await api.post<{ mediaId: number; url: string; headers: Record<string, string> }>(LEARNING_PATHS.uploads, { kind: 'video', name, bytes: FAKE_MP4.length, mime: 'video/mp4' });
    expect((await page.request.put(start.url, { headers: start.headers, data: FAKE_MP4 })).ok()).toBe(true);
    await api.post(LEARNING_PATHS.uploadComplete(start.mediaId), { parts: [] });
  }
  const w = worker();
  const c = await w.claim();
  expect(c.status).toBe(200);
  leased = c.body as { id: number; leaseToken: string };
  expect((await w.heartbeat(leased, { stage: 'encode', rendition: '720p', progress: 0.4, activeSec: 30 })).status).toBe(200);
  const jobs = await withPlatform(browser, (p) => p.call<LearningJobsResponse>('GET', LEARNING_PLATFORM_PATHS.jobs));
  queuedId = jobs.queue.find((j) => j.tenant.id === center.tenantId)!.id;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  if (previousListing) await withPlatform(browser, (p) => setVideoListing(p, () => previousListing!));
});

test('«معالجة الفيديو»: the worker, the video being processed, the queue; «نقل إلى المقدمة» and «إلغاء»', async ({ page }) => {
  watchErrors(page.context(), errors);
  await consoleSignIn(page);
  await page.goto(`${consoleUrl()}/learning/video`);
  await expect(page.getByTestId('admin-learning-video')).toBeVisible();
  await expect(page.getByTestId('admin-learning-workers')).toContainText('e2e-c2');
  const current = page.getByTestId('admin-learning-current').locator('li').filter({ hasText: `#${leased!.id}` });
  await expect(current).toContainText('720p');
  const queued = page.getByTestId('admin-learning-queue').locator('li').filter({ hasText: `#${queuedId}` });
  await expect(queued).toBeVisible();

  await axeAll(page, `${consoleUrl()}/learning/video`, 'console video', async (p) => {
    await expect(p.getByTestId('admin-learning-queue')).toBeVisible();
  });

  await queued.getByRole('button', { name: 'نقل إلى المقدمة' }).click();
  await expect(queued).toContainText('في المقدمة');
  await expect(queued.getByRole('button', { name: 'نقل إلى المقدمة' })).toHaveCount(0);

  await queued.getByRole('button', { name: 'إلغاء' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(queued).toHaveCount(0);
  await expect(page.getByTestId('admin-learning-finished').locator('li').filter({ hasText: `#${queuedId}` })).toBeVisible();

  // the job being processed: cancelled from the console, the worker's lease is gone
  await current.getByRole('button', { name: 'إلغاء' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(current).toHaveCount(0);
  expect((await worker().heartbeat(leased!, { stage: 'encode', rendition: '720p', progress: 0.5 })).status).toBe(409);
  expect(errors).toEqual([]);
});

test('«استهلاك التعلّم»: the center\'s month and «تصدير CSV»', async ({ page }) => {
  watchErrors(page.context(), errors);
  await consoleSignIn(page);
  await page.goto(`${consoleUrl()}/learning/usage`);
  const row = page.getByTestId('admin-learning-usage-row').filter({ hasText: slug });
  await expect(row).toBeVisible();
  await expect(row).toContainText('GB');
  const download = page.waitForEvent('download');
  await page.getByTestId('admin-learning-usage-csv').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const csv = readFileSync((await file.path())!, 'utf8');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain(slug);
  const json = await withPlatform(page.context().browser()!, (p) => p.call<LearningUsageResponse>('GET', `${LEARNING_PLATFORM_PATHS.usage}?month=${cairoToday().slice(0, 7)}`));
  expect(json.rows.find((r) => r.tenant.id === center.tenantId)?.uploadedBytes).toBe(2 * FAKE_MP4.length);

  await axeAll(page, `${consoleUrl()}/learning/usage`, 'console usage', async (p) => {
    await expect(p.getByTestId('admin-learning-usage-row').first()).toBeVisible();
  });
  expect(errors).toEqual([]);
});
