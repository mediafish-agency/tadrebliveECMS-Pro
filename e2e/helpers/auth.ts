/** Login through the real UI (platform console and center apps share the same login page). */
import { expect, type Page } from '@playwright/test';
import { API, TID, type AuthResponse } from '@ecms/shared';
import { pathIs } from './ui.js';

/**
 * Logs in at `<baseUrl>/login` and returns the login response, whose access token the e2e reuses for
 * read-only API lookups (ids, counts). Waits until the app shell is shown.
 */
export async function loginAs(page: Page, baseUrl: string, login: string, password: string): Promise<AuthResponse> {
  await page.goto(`${baseUrl}/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await page.getByTestId(TID.login.login).fill(login);
  await page.getByTestId(TID.login.password).fill(password);

  const response = page.waitForResponse((r) => pathIs(r.url(), API.auth.login) && r.request().method() === 'POST');
  await page.getByTestId(TID.login.submit).click();
  const res = await response;
  if (!res.ok()) {
    const error = await page.getByTestId(TID.login.error).textContent().catch(() => null);
    throw new Error(`login as ${login} on ${baseUrl} failed: HTTP ${res.status()} ${error ?? ''}`.trim());
  }
  // the body is read before the app navigates away from /login: once the shell loads, the browser may drop the
  // response's buffer (`No resource with given identifier found`) — the core suites' flake (P8-Q item 4)
  const body = (await res.json()) as AuthResponse;

  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
  return body;
}

/** Switches the UI language with the top-bar toggle (a direct toggle or a small language menu). */
export async function switchLanguage(page: Page, lang: 'ar' | 'en'): Promise<void> {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const html = page.locator('html');
  if ((await html.getAttribute('dir')) === dir) return;
  await page.getByTestId(TID.shell.langToggle).click();
  // a plain toggle flips immediately; a language menu needs one more click
  const flipped = await expect(html)
    .toHaveAttribute('dir', dir, { timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
  if (!flipped) await page.getByRole('menuitem', { name: lang === 'en' ? /^\s*(English|EN)\s*$/i : /العربية|عربي/ }).first().click();
  await expect(html).toHaveAttribute('dir', dir);
}
