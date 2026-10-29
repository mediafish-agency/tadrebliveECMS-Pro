/**
 * The showcase capture (docs/SHOWCASE.md, docs/PHASE7-PLAN.md §D): Google Chrome (Playwright's own Chromium cannot
 * decode H.264), one worker, Cairo time, the four views of every shot and the clips. Against the isolated stack of
 * scripts/showcase/stack.sh, seeded by scripts/showcase/seed.ts:
 *
 *   npx playwright test -c e2e/showcase/showcase.config.ts                      every shot in every view
 *   npx playwright test -c e2e/showcase/showcase.config.ts --project=ar-desk    one view
 *   SHOWCASE_ONLY=feat.attendance npx playwright test -c e2e/showcase/showcase.config.ts   shots whose key starts so
 *   npx playwright test -c e2e/showcase/showcase.config.ts --project=clips      the clips
 */
import { defineConfig } from '@playwright/test';

/**
 * «مسح بالكاميرا» (2026-10-29, e2e/showcase/shots/accounting.ts `feat.reception.camera-scan`): with SHOWCASE_FAKE_CAMERA set
 * to a .y4m / .mjpeg file, Chrome's fake camera plays it (no permission prompt) — a student card on a desk, its codes out of
 * focus so the scanner stays open for the picture. Unset (every other run), Chrome has no camera, as before.
 */
function fakeCamera(): string[] {
  const file = process.env['SHOWCASE_FAKE_CAMERA']?.trim();
  return file ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${file}`] : [];
}

const chrome = {
  channel: 'chrome' as const,
  timezoneId: 'Africa/Cairo',
  testIdAttribute: 'data-testid',
  reducedMotion: 'reduce' as const,
  colorScheme: 'light' as const,
  actionTimeout: 15_000,
  navigationTimeout: 45_000,
  launchOptions: { args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text', ...fakeCamera()] },
};
const desk = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false };
/** a 390 × 844 phone at 3x (Chrome on Android's user agent: the same engine as the capture) */
const phone = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
};

/**
 * Phase 8: the app's devices — the stores' screenshot sizes in pixels (iPhone 6.9" 1320 × 2868, iPad 13" 2064 × 2752,
 * Android phone 1080 × 2400, Android tablet 1600 × 2560) as CSS viewport × scale; touch, no scrollbars.
 */
const appDevice = (width: number, height: number, scale: number, userAgent: string) =>
  ({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: true, hasTouch: true, userAgent });
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID_TABLET_UA = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/showcase',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60 * 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: chrome,
  projects: [
    { name: 'ar-desk', testMatch: /\/shots\.spec\.ts$/, metadata: { view: 'ar-desk' }, use: { ...chrome, ...desk, locale: 'ar-EG' } },
    { name: 'en-desk', testMatch: /\/shots\.spec\.ts$/, metadata: { view: 'en-desk' }, use: { ...chrome, ...desk, locale: 'en-US' } },
    { name: 'ar-phone', testMatch: /\/shots\.spec\.ts$/, metadata: { view: 'ar-phone' }, use: { ...chrome, ...phone, locale: 'ar-EG' } },
    { name: 'en-phone', testMatch: /\/shots\.spec\.ts$/, metadata: { view: 'en-phone' }, use: { ...chrome, ...phone, locale: 'en-US' } },
    { name: 'clips', testMatch: /clips\.spec\.ts$/, metadata: { view: 'ar-desk' }, use: { ...chrome, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'ar-EG' } },
    // Phase 8 (P8-R): the «ECMS Pro» app's store screenshots (app-shots.spec.ts), at the stores' pixel sizes; Arabic and
    // English inside the spec. `npx playwright test -c e2e/showcase/showcase.config.ts --project='app-*'`
    // (the four views above match `/shots.spec.ts` only: never this one)
    { name: 'app-iphone', testMatch: /app-shots\.spec\.ts$/, use: { ...chrome, ...appDevice(440, 956, 3, IOS_UA) } },
    { name: 'app-ipad', testMatch: /app-shots\.spec\.ts$/, use: { ...chrome, ...appDevice(1032, 1376, 2, IPAD_UA) } },
    { name: 'app-android', testMatch: /app-shots\.spec\.ts$/, use: { ...chrome, ...appDevice(360, 800, 3, phone.userAgent) } },
    { name: 'app-android-tablet', testMatch: /app-shots\.spec\.ts$/, use: { ...chrome, ...appDevice(800, 1280, 2, ANDROID_TABLET_UA) } },
  ],
});
