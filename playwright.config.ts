import { defineConfig, devices } from '@playwright/test';
import { ENV } from './e2e/helpers/env.js';

/**
 * ECMS Pro e2e. Servers are started separately (API :3300, web :4300 locally; production for the smoke run):
 *   npm run e2e                                   full flow against local docker PG (needs E2E_PLATFORM_EMAIL/PASSWORD)
 *   E2E_BASE_URL=https://demo.ecms.tadreb.live E2E_LOGIN=… E2E_PASSWORD=… npm run e2e:smoke
 * `*.localhost` resolves natively in Chromium, so every center gets its own origin locally too.
 */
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
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], locale: 'ar-EG', timezoneId: 'Africa/Cairo' } }],
});
