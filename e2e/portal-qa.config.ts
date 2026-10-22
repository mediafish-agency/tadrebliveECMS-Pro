/**
 * Q4's Playwright config (docs/QA.md §7): e2e/portal-qa.spec.ts on the local front door (center_site) only, in
 * Chromium (desktop + 390 px phones) and WebKit with the iPhone 13 profile (the tests tagged @iphone). The door must be
 * up first (e2e/helpers/stack.sh up; ECMS_DOOR_PORT / E2E_PLATFORM_DB as for the front-door project):
 *
 *   npx playwright test -c e2e/portal-qa.config.ts
 *
 * The main config runs it in its `front-door` project too (DOOR_ONLY; the WebKit test only here); `chromium` ignores it.
 */
import { defineConfig, devices } from '@playwright/test';
import { DOOR } from './helpers/door.js';

const local = { locale: 'ar-EG', timezoneId: 'Africa/Cairo' };
/** WebKit's network process fails on a VS Code snap terminal's GIO / GTK variables (docs/QA.md §6): launched without them. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIO_|GTK_|GDK_|LOCPATH$|GSETTINGS_)/.test(k))) as Record<string, string>;
/** The test videos carry a 440 Hz tone (the suites test their audio track): the browsers play them muted (WebKit has no switch). */
const muteChromium = { args: ['--mute-audio'] };
const metadata = { platformUrl: DOOR.url, ownerEmail: DOOR.ownerEmail, ownerPassword: DOOR.ownerPassword, door: true };

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/portal-qa',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { ...local, testIdAttribute: 'data-testid', actionTimeout: 15_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'door-setup', testMatch: /\/door\.setup\.ts$/, use: { ...devices['Desktop Chrome'], ...local, baseURL: DOOR.url, launchOptions: muteChromium } },
    {
      name: 'portal-qa', testMatch: /\/portal-qa\.spec\.ts$/, grepInvert: /@iphone/, dependencies: ['door-setup'], metadata,
      use: { ...devices['Desktop Chrome'], ...local, baseURL: DOOR.url, launchOptions: muteChromium },
    },
    {
      name: 'portal-qa-iphone', testMatch: /\/portal-qa\.spec\.ts$/, grep: /@iphone/, dependencies: ['door-setup'], metadata,
      use: { ...devices['iPhone 13'], ...local, baseURL: DOOR.url, launchOptions: { env: clean } },
    },
  ],
});
