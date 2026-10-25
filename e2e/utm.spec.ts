/**
 * Campaign attribution through the front door (Phase 7, P7-B; docs/PHASE7-PLAN.md §B.5): site.js keeps the landing's
 * tags for the tab's session (sessionStorage `ecms_utm`, always — no identifier) and the first touch (localStorage
 * `ecms_ft`) only with analytics consent; a lead and a signup carry them to the console («المصدر», «مصدر أول زيارة»).
 *  1. a landing with tags → a lead on another page carries them, without consent (no first touch kept);
 *  2. the first touch with consent: a later campaign changes the session's tags, not the first touch;
 *  3. the returning visitor (a new tab: the session's tags gone, the first touch kept);
 *  4. a signup carries the landing's tags: the /signup link is decorated and the wizard sends them (since 2026-10-25 the
 *     link waits for an answer to the banner: «رفض الكل» here, the tags need no consent).
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type SignupMode } from '@ecms/shared';
import { DOOR, freshPage, getPlatformSetting, ownerApi, setSignupMode, uniqueMobile, type Api } from './helpers/door.js';
import { fillIn } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

let owner: Api;
let signupBefore: SignupMode | null = null;

test.beforeAll(async () => {
  // every door request comes from 127.0.0.1: the leads of the suites before this one count against the API's DB-counted
  // per-address limit (5 an hour) — move that history back, as door.setup.ts does
  execFileSync('bash', [resolve(dirname(fileURLToPath(import.meta.url)), 'helpers/stack.sh'), 'reset-limits'], { encoding: 'utf8', timeout: 30_000 });
  owner = await ownerApi();
  signupBefore = (await getPlatformSetting<{ mode: SignupMode }>(owner, 'signup')).mode;
  await setSignupMode(owner, 'assisted');
});

test.afterAll(async () => {
  if (signupBefore) await setSignupMode(owner, signupBefore);
});

const storage = (page: Page) => page.evaluate(() => ({
  session: JSON.parse(sessionStorage.getItem('ecms_utm') ?? 'null') as Record<string, string> | null,
  first: JSON.parse(localStorage.getItem('ecms_ft') ?? 'null') as Record<string, string> | null,
}));

interface LeadRow { utm: Record<string, string> | null; channel: string; firstChannel: string | null; utmSource: string | null; utmCampaign: string | null; clickIds: string | null }
async function leadOf(e164: string): Promise<LeadRow | null> {
  const r = await owner.search<LeadRow>('lead', { domain: ['phoneE164', '=', e164], fields: ['utm', 'channel', 'firstChannel', 'utmSource', 'utmCampaign', 'clickIds'], limit: 1 });
  return r.records[0] ?? null;
}

/** A lead from /demo with JS (at a person's pace: the 3-second time trap). */
async function lead(page: Page, phone: string): Promise<void> {
  await page.goto(`${DOOR.url}/demo`);
  const shownAt = Date.now();
  const form = page.locator('form[data-lead-form]');
  await form.locator('input[name="name"]').fill('كريم عادل');
  await form.locator('input[name="phone"]').fill(phone);
  for (const [sel, v] of [['input[name="centerName"]', 'مركز الريادة'], ['textarea[name="message"]', 'نريد عرضًا توضيحيًا للمجموعات والمواعيد.']] as const) {
    if (await form.locator(sel).count()) await form.locator(sel).fill(v);
  }
  for (const [sel, v] of [['select[name="governorate"]', 'cairo'], ['select[name="studentsRange"]', '50_150']] as const) {
    if (await form.locator(sel).count()) await form.locator(sel).selectOption(v);
  }
  await page.waitForTimeout(Math.max(0, shownAt + 3_500 - Date.now()));
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leads && r.status() === 200);
  await form.locator('button[type="submit"]').click();
  await answered;
}

test('a landing with tags: a lead on another page carries them, without consent; no first touch is kept', async ({ browser }) => {
  const { page, ctx } = await freshPage(browser);
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/?utm_source=facebook&utm_medium=paid_social&utm_campaign=p7_utm_e2e&utm_content=reel_9x16_v1&fbclid=IwAR_utm_one`);
  const s = await storage(page);
  expect(s.session).toMatchObject({ source: 'facebook', medium: 'paid_social', campaign: 'p7_utm_e2e', content: 'reel_9x16_v1', fbclid: 'IwAR_utm_one', landing: '/' });
  expect(s.first).toBeNull();
  await lead(page, phone.local);
  await expect.poll(() => leadOf(phone.e164)).toMatchObject({
    utm: { source: 'facebook', medium: 'paid_social', campaign: 'p7_utm_e2e', content: 'reel_9x16_v1', fbclid: 'IwAR_utm_one' }, channel: 'meta', firstChannel: null,
    utmSource: 'facebook', utmCampaign: 'p7_utm_e2e', clickIds: 'fbclid',
  });
  expect((await storage(page)).first, 'no first touch without analytics consent').toBeNull();
  await ctx.close();
});

let returning: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;

test('the first touch with consent: a later campaign changes the session\'s tags, never the first touch', async ({ browser }) => {
  const { page, ctx } = await freshPage(browser);
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/?utm_source=google&utm_medium=cpc&utm_campaign=p7_search&gclid=Cj0_utm_two`);
  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await expect.poll(async () => (await storage(page)).first).toMatchObject({ source: 'google', gclid: 'Cj0_utm_two', landing: '/' });
  await page.goto(`${DOOR.url}/pricing?utm_source=tiktok&utm_medium=paid_video&utm_campaign=p7_video&ttclid=E.C.P.utm_two`);
  const s = await storage(page);
  expect(s.session).toMatchObject({ source: 'tiktok', ttclid: 'E.C.P.utm_two', landing: '/pricing' });
  expect(s.first).toMatchObject({ source: 'google', gclid: 'Cj0_utm_two' });
  await lead(page, phone.local);
  await expect.poll(() => leadOf(phone.e164)).toMatchObject({ channel: 'tiktok', firstChannel: 'google', clickIds: 'ttclid' });
  returning = await ctx.storageState();
  await ctx.close();
});

test('the returning visitor: a new tab has no session tags (direct) but the first touch it kept', async ({ browser }) => {
  test.skip(!returning, 'needs the previous test');
  const ctx = await browser.newContext({ storageState: returning!, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  const page = await ctx.newPage();
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/`);
  expect((await storage(page)).session).toBeNull();
  await lead(page, phone.local);
  await expect.poll(() => leadOf(phone.e164)).toMatchObject({ utm: null, channel: 'direct', firstChannel: 'google' });
  // withdrawing analytics removes the first touch
  await page.locator('[data-consent-open]').first().click();
  await page.locator('[data-consent-dialog] [data-consent="reject"]').click();
  await expect.poll(async () => (await storage(page)).first).toBeNull();
  await ctx.close();
});

test('a signup carries the landing\'s tags: the /signup link is decorated, the wizard sends them, the console shows the channel', async ({ browser }) => {
  const { page, ctx } = await freshPage(browser);
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/pricing?utm_source=instagram&utm_medium=paid_social&utm_campaign=p7_signup_e2e&fbclid=IwAR_signup`);
  await page.goto(`${DOOR.url}/features`);
  const cta = page.locator('.site-header a.btn-primary[href^="/signup"]').first();
  await expect(cta).toBeVisible();
  await cta.click();
  // no answer yet: the banner asks first, and the choice follows the decorated link
  await expect(page.locator('[data-consent-ask]')).toBeVisible();
  await page.locator('[data-consent-banner] [data-consent="reject"]').click();
  await page.waitForURL(/\/signup/);
  const u = new URL(page.url());
  expect(Object.fromEntries(['utm_source', 'utm_campaign', 'fbclid'].map((k) => [k, u.searchParams.get(k)]))).toEqual({ utm_source: 'instagram', utm_campaign: 'p7_signup_e2e', fbclid: 'IwAR_signup' });
  await page.getByTestId(TID.signup.ownerName).fill('مها سعيد');
  await fillIn(page.getByTestId(TID.signup.phone), phone.local);
  await page.getByTestId(TID.signup.terms).check();
  await page.getByTestId(TID.signup.privacy).check();
  const started = page.waitForResponse((r) => new URL(r.url()).pathname === API.saas.signup.start && r.request().method() === 'POST');
  await page.getByTestId(TID.signup.start).click();
  const res = await started;
  expect(res.status(), await res.text()).toBeLessThan(300);
  expect(JSON.parse(res.request().postData() ?? '{}')).toMatchObject({ utm: { source: 'instagram', campaign: 'p7_signup_e2e', fbclid: 'IwAR_signup' } });
  const r = await owner.search<{ utm: Record<string, string> | null; channel: string; utmSource: string | null }>('signup', {
    domain: ['phoneE164', '=', phone.e164], fields: ['utm', 'channel', 'utmSource'], limit: 1,
  });
  expect(r.records[0]).toMatchObject({ utm: { source: 'instagram', medium: 'paid_social', campaign: 'p7_signup_e2e', fbclid: 'IwAR_signup' }, channel: 'meta', utmSource: 'instagram' });
  await ctx.close();
});
