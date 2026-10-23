/**
 * OWNER: player-embeds (Phase 9b). The protected player and the lessons from any platform in three engines, against the
 * dev servers (the API + `ng serve`, as e2e/portal-learn.config.ts): Chromium and WebKit (iPhone 13) like the learner
 * suites, and Firefox (desktop engine at 390 × 844):
 *
 *   E2E_PLATFORM_URL=http://ecms.localhost:4463 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test -c e2e/learn-player.config.ts
 *   (+ E2E_LRN_VIDEO_API=1 with the API on the fake learning bucket: portal-learn-video-api.spec.ts's header)
 */
import { defineConfig, devices } from '@playwright/test';
import { ENV } from './helpers/env.js';

const local = { locale: 'ar-EG', timezoneId: 'Africa/Cairo' };
/** WebKit's network process fails on a VS Code snap terminal's GIO / GTK variables (docs/QA.md §6): launched without them. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIO_|GTK_|GDK_|LOCPATH$|GSETTINGS_)/.test(k))) as Record<string, string>;
/** The test videos carry a 440 Hz tone (the suites test their audio track): the browsers play them muted (WebKit has no switch). */
const muteChromium = { args: ['--mute-audio'] };
const muteFirefox = { firefoxUserPrefs: { 'media.volume_scale': '0.0' } };
const metadata = { platformUrl: ENV.platformUrl, ownerEmail: ENV.platformEmail, ownerPassword: ENV.platformPassword, door: false };

export default defineConfig({
  testDir: '.',
  testMatch: /\/(portal-learn-video[^/]*|learning-embeds[^/]*)\.spec\.ts$/,
  outputDir: '../test-results/learn-player',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: { ...local, baseURL: ENV.platformUrl, testIdAttribute: 'data-testid', actionTimeout: 15_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'player-chromium', metadata, use: { ...devices['Desktop Chrome'], ...local, viewport: { width: 390, height: 844 }, hasTouch: true, launchOptions: muteChromium } },
    { name: 'player-webkit', metadata, use: { ...devices['iPhone 13'], ...local, launchOptions: { env: clean } } },
    { name: 'player-firefox', metadata, use: { ...devices['Desktop Firefox'], ...local, viewport: { width: 390, height: 844 }, launchOptions: muteFirefox } },
  ],
});
