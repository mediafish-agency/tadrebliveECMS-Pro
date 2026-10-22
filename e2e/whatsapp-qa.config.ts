/**
 * Q5's Playwright config (docs/QA.md «Phase 5»): e2e/whatsapp-qa.spec.ts on the local front door (center_site) against
 * the real API and the fake Meta Graph, in Chromium (1440 + 390) and WebKit with the iPhone 13 profile (the test
 * tagged @iphone). The door must be up first, with the fake Meta as the API's Graph:
 *
 *   node apps/api/test/fakes/fake-meta-graph.ts --port 3669 &
 *   E2E_PLATFORM_DB=ecms_platform_q5we2e ECMS_DOOR_PORT=4469 ECMS_CENTER=center_site E2E_WA_GRAPH_URL=http://127.0.0.1:3669 bash e2e/helpers/stack.sh up --fresh
 *   ECMS_DOOR_PORT=4469 E2E_META_URL=http://127.0.0.1:3669 npx playwright test -c e2e/whatsapp-qa.config.ts
 *
 * The main config's projects skip the spec (its tests skip themselves outside a `wa-qa*` project).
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
  outputDir: '../test-results/wa-qa',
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
      name: 'wa-qa', testMatch: /\/whatsapp-qa\.spec\.ts$/, grepInvert: /@iphone/, dependencies: ['door-setup'], metadata,
      use: { ...devices['Desktop Chrome'], ...local, baseURL: DOOR.url, launchOptions: muteChromium },
    },
    {
      name: 'wa-qa-iphone', testMatch: /\/whatsapp-qa\.spec\.ts$/, grep: /@iphone/, dependencies: ['door-setup', 'wa-qa'], metadata,
      use: { ...devices['iPhone 13'], ...local, baseURL: DOOR.url, launchOptions: { env: clean } },
    },
  ],
});
