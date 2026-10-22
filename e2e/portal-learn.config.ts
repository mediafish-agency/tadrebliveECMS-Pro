/**
 * L-W3's Playwright config: e2e/portal-learn*.spec.ts — the learner area of the portal against the dev servers (the
 * API + `ng serve`, as the main config's `chromium` project), at 390 × 844 in Chromium and in WebKit with the iPhone 13
 * profile (390 × 844):
 *
 *   E2E_PLATFORM_URL=http://ecms.localhost:4300 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test -c e2e/portal-learn.config.ts
 *
 * The main config runs the same files in its `chromium` project (desktop size; the suites set 390 × 844 themselves).
 */
import { defineConfig, devices } from '@playwright/test';
import { ENV } from './helpers/env.js';

const local = { locale: 'ar-EG', timezoneId: 'Africa/Cairo' };
/** WebKit's network process fails on a VS Code snap terminal's GIO / GTK variables (docs/QA.md §6): launched without them. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIO_|GTK_|GDK_|LOCPATH$|GSETTINGS_)/.test(k))) as Record<string, string>;
/** The test videos carry a 440 Hz tone (the suites test their audio track): the browsers play them muted (WebKit has no switch). */
const muteChromium = { args: ['--mute-audio'] };
const metadata = { platformUrl: ENV.platformUrl, ownerEmail: ENV.platformEmail, ownerPassword: ENV.platformPassword, door: false };

export default defineConfig({
  testDir: '.',
  testMatch: /\/portal-learn[^/]*\.spec\.ts$/,
  outputDir: '../test-results/portal-learn',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: { ...local, baseURL: ENV.platformUrl, testIdAttribute: 'data-testid', actionTimeout: 15_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'learn-chromium', metadata, use: { ...devices['Desktop Chrome'], ...local, viewport: { width: 390, height: 844 }, hasTouch: true, launchOptions: muteChromium } },
    { name: 'learn-webkit', metadata, use: { ...devices['iPhone 13'], ...local, launchOptions: { env: clean } } },
  ],
});
