/**
 * Phase 7 P7-C's Playwright config (docs/PHASE7-PLAN.md §C, gate 3): e2e/site-media.spec.ts and
 * e2e/admin-media-video.spec.ts on the local front door, in the installed Google Chrome — Playwright's bundled Chromium
 * cannot decode H.264, so the loop clips and the poster capture need `channel: 'chrome'` (/usr/bin/google-chrome).
 *
 *   E2E_PLATFORM_DB=ecms_platform_<name> ECMS_DOOR_PORT=<door> bash e2e/helpers/stack.sh up --fresh
 *   ECMS_DOOR_PORT=<door> npx playwright test -c e2e/media.config.ts
 *
 * The main config's projects skip both specs (their tests skip themselves outside the `media` project).
 */
import { defineConfig, devices } from '@playwright/test';
import { DOOR } from './helpers/door.js';

const local = { locale: 'ar-EG', timezoneId: 'Africa/Cairo' };
/** The test videos carry a 440 Hz tone (the suites test their audio track): the browsers play them muted (WebKit has no switch). */
const muteChromium = { args: ['--mute-audio'] };
const chrome = { ...devices['Desktop Chrome'], ...local, channel: 'chrome' as const, baseURL: DOOR.url, launchOptions: muteChromium };
const metadata = { platformUrl: DOOR.url, ownerEmail: DOOR.ownerEmail, ownerPassword: DOOR.ownerPassword, door: true };

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/media',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { ...local, testIdAttribute: 'data-testid', actionTimeout: 15_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'door-setup', testMatch: /\/door\.setup\.ts$/, use: chrome },
    { name: 'media', testMatch: /\/(site-media|admin-media-video)\.spec\.ts$/, dependencies: ['door-setup'], metadata, use: chrome },
  ],
});
