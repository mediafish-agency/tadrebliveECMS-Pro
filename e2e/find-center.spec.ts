/**
 * «دخول» and «نسيت رابط مركزك؟» on the platform host (docs/SAAS-DESIGN.md §5.5; docs/SITE.md §3; ecms-site's /signin and
 * site.js against API.saas.findCenter):
 *  1. /signin?center=<slug of a live center> → 302 to that center's /admin/login (the location built from the slug,
 *     never from the input: a full address is reduced to its slug); an unknown or invalid input → the page again with
 *     an inline error and no redirect (in the browser too: the URL stays on /signin);
 *  2. the find flow: the owner's mobile → the code (fake Odoo /__otp) → the owner's centers, each a link to its own
 *     sign-in, which opens; a wrong code says how many tries are left;
 *  3. a mobile that owns no center gets the same answer, and no code is sent.
 */
import { expect, test } from '@playwright/test';
import { API, TID } from '@ecms/shared';
import { DOOR, freshPage, otpCode, otpCount, ownerApi, provisionCenter, uniqueMobile, type DoorCenter, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial' });

let center: DoorCenter;
const watches: Watch[] = [];
const base = new URL(DOOR.url).hostname;

test.beforeAll(async () => {
  test.setTimeout(2 * 60_000);
  center = await provisionCenter(await ownerApi());
});

test.afterAll(() => {
  for (const w of watches) expect(w.googleOrMeta).toEqual([]);
});

test('/signin?center=: a live center → 302 to its sign-in; anything else → the inline error, never a redirect', async ({ request, browser }) => {
  // production builds the location from the slug alone, on https (ecms-site in production mode)
  for (const input of [center.slug, center.slug.toUpperCase(), `${center.slug}.${base}`, `https://${center.slug}.${base}/admin`]) {
    const res = await request.get(`${DOOR.url}/signin?center=${encodeURIComponent(input)}`, { maxRedirects: 0 });
    expect(res.status(), `«${input}»`).toBe(302);
    expect(res.headers()['location'], `«${input}»`).toBe(`https://${center.slug}.${base}/admin/login`);
    expect(res.headers()['cache-control'] ?? '', 'never cached').toMatch(/no-store/);
  }
  for (const input of ['no-such-center-xyz', 'https://evil.example/', '//evil.example', 'admin', `${center.slug}.evil.example`, '<script>']) {
    const res = await request.get(`${DOOR.url}/signin?center=${encodeURIComponent(input)}`, { maxRedirects: 0 });
    expect(res.status(), `«${input}»`).toBe(200);
    expect(res.headers()['location'], `«${input}»`).toBeUndefined();
    const html = await res.text();
    expect(html, `«${input}»: the inline error`).toContain('id="signin-center-err" role="alert"');
    expect(html, `«${input}» is escaped`).not.toContain('<script>"');
  }

  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${DOOR.url}/signin`);
  await page.locator('#signin-center').fill('no-such-center-xyz');
  await page.locator('form[data-signin-form] button[type="submit"]').click();
  await expect(page.locator('#signin-center-err')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/signin');
  await expect(page.locator('#signin-center')).toHaveValue('no-such-center-xyz');
  expect(w.errors).toEqual([]);
  await ctx.close();
});

test('«نسيت رابط مركزك؟»: the owner\'s mobile → the code → the center\'s own sign-in link, which opens', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${DOOR.url}/signin`);
  await page.getByRole('link', { name: 'نسيت رابط مركزك؟' }).first().click();
  await page.waitForURL(/\/signin\?find=1$/);
  const find = page.locator('[data-find-center]');

  const since = Date.now();
  await find.locator('input[name="phone"]').fill(center.ownerPhone);
  await find.locator('[data-step="phone"] button[type="submit"]').click();
  const codeStep = find.locator('[data-step="code"]');
  await expect(codeStep).toBeVisible();
  await expect(codeStep.locator('[data-resend]')).toBeDisabled();
  const code = await otpCode(center.ownerE164, since, 'find_center');

  // a wrong code first: the tries left
  const wrong = code === '000000' ? '111111' : '000000';
  await codeStep.locator('input[name="code"]').fill(wrong);
  await codeStep.locator('button[type="submit"]').click();
  await expect(find.locator('[data-form-status]')).toBeVisible();
  await expect(find.locator('[data-form-status]')).toContainText(/المحاولات المتبقية/);

  await codeStep.locator('input[name="code"]').fill(code);
  await codeStep.locator('button[type="submit"]').click();
  const result = find.locator('[data-step="result"]');
  await expect(result).toBeVisible();
  const link = result.locator('[data-centers] a');
  await expect(link).toHaveCount(1);
  await expect(result).toContainText(center.nameAr);
  await expect(result).toContainText(`${center.slug}.${base}`);
  await expect(link).toHaveAttribute('href', `${center.url}/admin/login`);
  await link.click();
  await page.waitForURL(`${center.url}/admin/login`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  // the wrong code's 422 is the browser's own network line, the only console error expected here
  const refused = /status of 422/;
  expect(w.errors.filter((e) => refused.test(e))).toHaveLength(1);
  expect(w.errors.filter((e) => !refused.test(e))).toEqual([]);
  expect(w.thirdParty).toEqual([]);
  await ctx.close();
});

test('a mobile that owns no center: the same answer, no code sent', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser, { locale: 'en-US' });
  watches.push(w);
  const stranger = uniqueMobile();
  const since = Date.now();
  await page.goto(`${DOOR.url}/en/signin?find=1`);
  const find = page.locator('[data-find-center]');
  await find.locator('input[name="phone"]').fill(stranger.local);
  const started = page.waitForResponse((r) => new URL(r.url()).pathname === API.saas.findCenter.start);
  await find.locator('[data-step="phone"] button[type="submit"]').click();
  expect((await started).status()).toBe(200);
  await expect(find.locator('[data-step="code"]')).toBeVisible();
  await expect(find.locator('[data-step="code"] .form-note')).toContainText(/If this number/i);
  await page.waitForTimeout(2_000);
  expect(await otpCount(stranger.e164, since), 'codes sent to a mobile with no center').toBe(0);
  expect(w.errors).toEqual([]);
  await ctx.close();
});
