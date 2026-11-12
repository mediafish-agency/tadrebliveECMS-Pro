import { defineConfig, devices } from '@playwright/test';
import { DOOR } from './e2e/helpers/door.js';
import { ENV } from './e2e/helpers/env.js';

/**
 * ECMS Pro e2e (docs/QA.md). Two projects:
 *  - `chromium`: the existing suites against the dev servers (API :3300, `ng serve` :4300 locally; production for the
 *    smoke run). `npm run e2e`.
 *  - `front-door`: the Phase 1 suites against the local front door (deploy/local-caddy: production's Caddy rules, a
 *    production web build and its CSP, ecms-site in production mode), started with `e2e/helpers/stack.sh up`.
 *    `npm run e2e:door`, or one suite: `npm run e2e:marketing` … Its setup project checks the door and moves the e2e
 *    DB's rate-limit history back (stack.sh reset-limits).
 *   npm run e2e                                   full flow against local docker PG (needs E2E_PLATFORM_EMAIL/PASSWORD)
 *   E2E_BASE_URL=https://demo.ecms.tadreb.live E2E_LOGIN=… E2E_PASSWORD=… npm run e2e:smoke
 * `*.localhost` resolves natively in Chromium, so every center gets its own origin locally too.
 */
/**
 * The suites that need the front door (marketing site, ecms-site, Caddy's rules; Phase 3's center-site*: ECMS_CENTER=center_site;
 * Phase 4's portal-qa: the real API behind the door — its WebKit test runs in e2e/portal-qa.config.ts's iPhone project;
 * Phase 5's whatsapp-qa: the real API + the fake Meta behind the door — run by e2e/whatsapp-qa.config.ts (wa-qa /
 * wa-qa-iphone; ECMS_DOOR_PORT, E2E_META_URL), its tests skip themselves in this config's projects; Phase 7's
 * console-host: the console on admin.ecms.localhost, Caddy's marketing state; Phase 7's tracking and utm (P7-B: the
 * browser tags with stubbed vendors, the fake ad networks behind the API — E2E_ADS_URL, E2E_META_URL); Phase 9's site-learn
 * (L-S1: the public `/learn` pages from ecms-site, center_site mode); Phase 8's mobile-api (P8-A4: the app's well-known files,
 * update gate, find-center, the logo's CORP and preflights through Caddy); «الصورة الشخصية»'s my-profile (Caddy serves the
 * photos from FILES_DIR, as production's does); D1's desktop-pcs (Caddy's center-named installer); «الجولة الإرشادية»'s tour (the staff app) and portal-tour (the portal).
 */
const DOOR_ONLY = /\/(marketing|sales-workflow|signup|find-center|admin-cms|links-regression|site-internal|center-site(?:-[a-z]+)?|portal-qa|whatsapp-qa|console-host|tracking|utm|site-learn|learning-off|mobile-api|my-profile|tour|portal-tour|desktop-pcs)\.spec\.ts$/;
/**
 * Suites that run on both: the console, the /admin route move, the center website builder, the portal and Phase 5's
 * WhatsApp Business settings / sends and the inbox need only the SPA and the API; the console's TOTP (Phase 7: at the
 * door on the console's own host); Phase 9's admin-learning (L-C1: the console's limits and «التعلّم» settings); the
 * reception's camera scanning (pos-camera: at the door its ZXing chunk runs under the production CSP); «تعديل الخطة» (plan-edit).
 */
const BOTH = /\/(admin-console|route-move|website|portal|portal-admin|whatsapp-settings|chat|platform-totp|admin-learning|pos-camera|plan-edit)\.spec\.ts$/;

/** The test videos carry a 440 Hz tone (the suites test their audio track): the browsers play them muted (WebKit has no switch). */
const muteChromium = { args: ['--mute-audio'] };
const browser = { ...devices['Desktop Chrome'], locale: 'ar-EG', timezoneId: 'Africa/Cairo', launchOptions: muteChromium };

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: ENV.isCI,
  retries: ENV.isCI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: ENV.baseUrl,
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    testIdAttribute: 'data-testid',
    acceptDownloads: true,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium', testIgnore: DOOR_ONLY,
      metadata: { platformUrl: ENV.platformUrl, ownerEmail: ENV.platformEmail, ownerPassword: ENV.platformPassword, door: false },
      use: browser,
    },
    { name: 'door-setup', testMatch: /\/door\.setup\.ts$/, use: { ...browser, baseURL: DOOR.url } },
    {
      name: 'front-door', testMatch: [DOOR_ONLY, BOTH], dependencies: ['door-setup'],
      metadata: { platformUrl: DOOR.url, ownerEmail: DOOR.ownerEmail, ownerPassword: DOOR.ownerPassword, door: true },
      use: { ...browser, baseURL: DOOR.url },
    },
  ],
});
