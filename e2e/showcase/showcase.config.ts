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

const chrome = {
  channel: 'chrome' as const,
  timezoneId: 'Africa/Cairo',
  testIdAttribute: 'data-testid',
  reducedMotion: 'reduce' as const,
  colorScheme: 'light' as const,
  actionTimeout: 15_000,
  navigationTimeout: 45_000,
  launchOptions: { args: ['--hide-scrollbars', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text'] },
};
const desk = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false };
/** a 390 × 844 phone at 3x (Chrome on Android's user agent: the same engine as the capture) */
const phone = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
};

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
    { name: 'ar-desk', testMatch: /shots\.spec\.ts$/, metadata: { view: 'ar-desk' }, use: { ...chrome, ...desk, locale: 'ar-EG' } },
    { name: 'en-desk', testMatch: /shots\.spec\.ts$/, metadata: { view: 'en-desk' }, use: { ...chrome, ...desk, locale: 'en-US' } },
    { name: 'ar-phone', testMatch: /shots\.spec\.ts$/, metadata: { view: 'ar-phone' }, use: { ...chrome, ...phone, locale: 'ar-EG' } },
    { name: 'en-phone', testMatch: /shots\.spec\.ts$/, metadata: { view: 'en-phone' }, use: { ...chrome, ...phone, locale: 'en-US' } },
    { name: 'clips', testMatch: /clips\.spec\.ts$/, metadata: { view: 'ar-desk' }, use: { ...chrome, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'ar-EG' } },
  ],
});
