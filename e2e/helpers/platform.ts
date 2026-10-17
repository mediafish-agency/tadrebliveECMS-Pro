/** Platform console: the create-center wizard (F1) — /centers/new on the platform host. */
import { expect, type Page } from '@playwright/test';
import { TID } from '@ecms/shared';
import { centerUrl } from './env.js';
import { fillIn, readText } from './ui.js';

export interface NewCenter {
  slug: string;
  nameAr: string;
  ownerName: string;
  /** Egyptian mobile, also the owner's login */
  ownerPhone: string;
}

export interface ProvisionedCenter extends NewCenter {
  url: string;
  ownerPassword: string;
}

/** A unique, valid slug (SLUG_RE) and owner mobile for this run. */
export function uniqueCenter(now: number = Date.now()): NewCenter {
  const stamp = now.toString(36);
  return {
    slug: `e2e-${stamp}`,
    nameAr: `سنتر النجاح ${stamp}`,
    ownerName: 'أ. محمود عبد الفتاح',
    ownerPhone: `010${String(now % 100_000_000).padStart(8, '0')}`,
  };
}

/** Moves a wizard forward until `testId` is visible (works for single-page forms and steppers). */
async function reveal(page: Page, testId: string, maxSteps = 4): Promise<void> {
  const target = page.getByTestId(testId);
  const next = page.getByRole('button', { name: /التالي|Next/ }).filter({ visible: true }).first();
  for (let step = 0; step <= maxSteps; step++) {
    // wait until the page has rendered either the field or a «next» button (isVisible() does not wait)
    await expect(target.or(next).first()).toBeVisible();
    if (await target.isVisible()) return;
    if (step < maxSteps) await next.click();
  }
  await expect(target).toBeVisible();
}

async function fill(page: Page, testId: string, value: string): Promise<void> {
  await reveal(page, testId);
  await fillIn(page.getByTestId(testId), value);
}

/**
 * Creates a center through the wizard, waits for provisioning (database → migrations → seed → domain)
 * and returns the one-time owner password shown at the end. `consoleUrl`: where the console's routes live (the platform
 * host's root on the dev server, `<platform>/admin`, or the console's own host — Phase 7); `platformUrl`: the platform
 * host whose subdomain the center gets (default: `consoleUrl`'s origin, right whenever the console runs on the platform host).
 */
export async function createCenter(page: Page, consoleUrl: string, center: NewCenter, platformUrl: string = new URL(consoleUrl).origin): Promise<ProvisionedCenter> {
  await page.goto(`${consoleUrl}/centers/new`);
  await fill(page, TID.platform.slug, center.slug);
  await fill(page, TID.platform.nameAr, center.nameAr);
  await fill(page, TID.platform.ownerName, center.ownerName);
  await fill(page, TID.platform.ownerPhone, center.ownerPhone);
  await reveal(page, TID.platform.create);
  await page.getByTestId(TID.platform.create).click();

  // provisioning creates a database and runs migrations: allow it a minute
  const password = page.getByTestId(TID.platform.password);
  await expect(password).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId(TID.platform.status)).toContainText(/نشط|شغال|active/i);
  const ownerPassword = await readText(password);
  expect(ownerPassword.length, 'owner password').toBeGreaterThanOrEqual(6);
  await expect(page.getByTestId(TID.platform.open)).toBeVisible();

  return { ...center, url: centerUrl(center.slug, platformUrl), ownerPassword };
}
