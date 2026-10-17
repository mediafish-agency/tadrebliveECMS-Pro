/**
 * «التحقق بخطوتين» of the platform staff in the browser (A4), on a fresh `accounting` member (never the suite's owner:
 * its sign-in must stay password-only for every other spec):
 *  1. the dashboard nudges the member (owner / accounting need TOTP before billing goes live) → <console>/security;
 *  2. enrolment: the QR (read back with jsQR) holds the otpauth URI of the key shown for typing; the first code
 *     (computed here from that key, as an authenticator app does) turns it on; 10 recovery codes shown once, downloaded;
 *  3. sign-out → sign-in: the password, then the code step (autocomplete="one-time-code") — a generated code signs in;
 *  4. sign-out → sign-in: a wrong code is refused with a clear message; «استخدام رمز استرداد» and a recovery code sign in;
 *  5. the owner resets the member's TOTP from «فريق المنصة»; the member signs in with the password alone again.
 * Runs against the dev servers (chromium project): E2E_PLATFORM_URL, E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD; and at the
 * door (Phase 7: on the console's own host, DOOR.consoleUrl).
 */
import { expect, test, type Page } from '@playwright/test';
import { API, TID } from '@ecms/shared';
import { Api, consolePath, createStaff, freshPage, ownerApi, runStamp, signIn, signInSlot, target, type Target } from './helpers/door.js';
import { decodeQr } from './helpers/qr.js';
import { totp } from './helpers/totp.js';

test.describe.configure({ mode: 'serial' });

let t: Target;

/** The password step; resolves once the code step is shown (401 totp_required) or the console opened. */
async function passwordStep(page: Page, email: string, password: string): Promise<void> {
  await signInSlot(t.consoleOrigin);
  await page.goto(`${t.consoleUrl}/login`);
  await page.getByTestId(TID.login.login).fill(email);
  await page.getByTestId(TID.login.password).fill(password);
  await page.getByTestId(TID.login.submit).click();
}

async function signOut(page: Page): Promise<void> {
  await page.getByTestId(TID.shell.userMenu).click();
  await page.getByTestId(TID.shell.logout).click();
  await expect(page).toHaveURL((u) => u.pathname === consolePath(t, '/login'));
}

test.beforeAll(({}, info) => {
  t = target(info);
  test.skip(!t.ownerEmail || !t.ownerPassword, 'needs the platform owner (E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD)');
});

test('enrol → sign out → sign in with a generated code; a wrong code, then a recovery code; the owner resets it', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await ownerApi(t);
  const member = await createStaff(owner, 'accounting', `totp-${runStamp()}`);
  const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
  await signIn(page, t.consoleUrl, member.email, member.password);

  // 1. the nudge on the dashboard
  const nudge = page.getByTestId('admin-totp-nudge');
  await expect(nudge).toBeVisible();
  await nudge.getByRole('link').click();
  await expect(page).toHaveURL((u) => u.pathname === consolePath(t, '/security'));
  await expect(page.getByTestId('admin-totp-required')).toBeVisible();

  // 2. enrolment
  await page.getByTestId(TID.admin.totpSetup).click();
  const secret = (await page.getByTestId('admin-totp-secret').textContent())!.replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const uri = await decodeQr(page, page.getByTestId('admin-totp-qr'));
  expect(uri).toBe(`otpauth://totp/ECMS%20Pro:${encodeURIComponent(member.email)}?secret=${secret}&issuer=ECMS%20Pro&algorithm=SHA1&digits=6&period=30`);
  await expect(page.getByTestId(TID.admin.totpCode)).toHaveAttribute('autocomplete', 'one-time-code');
  await page.getByTestId(TID.admin.totpCode).fill('000000');
  await page.getByTestId(TID.admin.totpConfirm).click();
  await expect(page.locator('tui-error')).toContainText(/رمز التحقق غير صحيح/);
  await page.getByTestId(TID.admin.totpCode).fill(totp(secret));
  await page.getByTestId(TID.admin.totpConfirm).click();
  await expect(page.getByTestId(TID.admin.totpRecovery).locator('code')).toHaveCount(10);
  const codes = await page.getByTestId(TID.admin.totpRecovery).locator('code').allTextContents();
  expect(codes).toHaveLength(10);
  for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const download = page.waitForEvent('download');
  await page.getByTestId('admin-totp-recovery-download').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('ecms-recovery-codes.txt');
  await page.getByTestId('admin-totp-recovery-done').click();
  await expect(page.getByTestId('admin-totp-state')).toHaveText(/مفعّل/);
  await expect(page.getByTestId('admin-totp-recovery-left')).toContainText('10');

  // 3. sign out → the password, then the code step with a generated code (the next step's: the current one is used)
  await signOut(page);
  await passwordStep(page, member.email, member.password);
  const codeField = page.getByTestId(TID.login.totp);
  await expect(codeField).toBeVisible();
  await expect(codeField).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(codeField).toHaveAttribute('inputmode', 'numeric');
  const signedIn = page.waitForResponse((r) => new URL(r.url()).pathname === API.auth.login && r.request().method() === 'POST');
  await codeField.fill(totp(secret, Date.now() + 30_000)); // six digits: sent at once
  expect((await signedIn).status()).toBe(200);
  await expect(page).toHaveURL((u) => u.pathname === consolePath(t, '/dashboard'));
  await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
  await expect(page.getByTestId('admin-totp-nudge')).toHaveCount(0);

  // 4. a wrong code: refused, said clearly; then a recovery code
  await signOut(page);
  await passwordStep(page, member.email, member.password);
  await expect(codeField).toBeVisible();
  await codeField.fill('000000');
  await expect(page.getByTestId(TID.login.error)).toContainText(/رمز التحقق غير صحيح|تم استخدام هذا الرمز/);
  await expect(codeField).toHaveValue('');
  await page.getByTestId('login-totp-mode').click();
  await expect(page.getByTestId(TID.login.totp)).toHaveAttribute('placeholder', 'xxxx-xxxx');
  await page.getByTestId(TID.login.totp).fill(codes[0]!.toUpperCase());
  await page.getByTestId(TID.login.totpSubmit).click();
  await expect(page).toHaveURL((u) => u.pathname === consolePath(t, '/dashboard'));
  await page.goto(`${t.consoleUrl}/security`);
  await expect(page.getByTestId('admin-totp-recovery-left')).toContainText('9');
  await ctx.close();

  // 5. the owner resets it from «فريق المنصة»
  const o = await freshPage(browser, { platform: t.platformUrl });
  await signIn(o.page, t.consoleUrl, t.ownerEmail!, t.ownerPassword!);
  await o.page.goto(`${t.consoleUrl}/staff`);
  const row = o.page.getByTestId(TID.admin.staffRow(member.id));
  await expect(row.locator('tui-icon.totp')).toBeVisible();
  await o.page.getByTestId(TID.admin.staffMenu(member.id)).click();
  await o.page.getByTestId(TID.admin.staffTotpReset(member.id)).click();
  await o.page.getByRole('button', { name: /^(إعادة ضبط التحقق بخطوتين|Reset two-step verification)$/ }).last().click();
  await expect(row.getByTestId(`admin-staff-totp-missing-${member.id}`)).toBeVisible();
  await o.ctx.close();
  const again = await Api.login(t.consoleOrigin, member.email, member.password);
  expect(again.auth.user.id).toBe(member.id);
  await again.dispose();
});
