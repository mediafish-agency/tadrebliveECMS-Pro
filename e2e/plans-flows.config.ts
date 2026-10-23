/**
 * Phase 10's Playwright config for Chromium + WebKit (docs/PHASE10-PLANS-PLAN.md §5): T1's cross-group flows
 * (e2e/plans-flows.spec.ts) and W1's owner screens on the real API (e2e/subscription-plans.spec.ts), against
 * e2e/helpers/billing-stack.sh (cart mode, the fake mediafish v1.4). The specs open their own 390 / 1440 contexts per
 * flow. The main config runs both in its `chromium` project too.
 *
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web> E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… E2E_ODOO_URL=http://127.0.0.1:<fake> \
 *   E2E_PLATFORM_DB=<the stack's platform DB> npx playwright test -c e2e/plans-flows.config.ts
 */
import { defineConfig, devices } from '@playwright/test';

const local = { locale: 'ar-EG', timezoneId: 'Africa/Cairo' };
/** WebKit's network process fails on a VS Code snap terminal's GIO / GTK variables (docs/QA.md §6): launched without them. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIO_|GTK_|GDK_|LOCPATH$|GSETTINGS_)/.test(k))) as Record<string, string>;

export default defineConfig({
  testDir: '.',
  testMatch: /\/(plans-flows|subscription-plans)\.spec\.ts$/,
  outputDir: '../test-results/plans-flows',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { ...local, testIdAttribute: 'data-testid', acceptDownloads: true, actionTimeout: 15_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'plans-chromium', use: { ...devices['Desktop Chrome'], ...local, launchOptions: { args: ['--mute-audio'] } } },
    { name: 'plans-webkit', use: { ...devices['Desktop Safari'], ...local, launchOptions: { env: clean } } },
  ],
});
