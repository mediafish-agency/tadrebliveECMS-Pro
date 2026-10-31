/**
 * The sales workflow through the front door (docs/SALES.md §7): one customer, one lead, by mobile number. The real forms and
 * the signup wizard on the site side; the console's board, list and lead page on the other:
 *  1. a form makes a lead at the top of «جديد»; the same number on another form, written another way, reopens that lead
 *     (the same L-number, back to «جديد», at the top of the board and the list, both messages in its history);
 *  2. a signup on a known number lands on the same lead and shows its stage; a signup first, then a form, too;
 *  3. the console refuses a second lead with the same number and names the first;
 *  4. two forms at the same moment leave one lead; a fourth form in a day is refused in words, and the lead stays as it was.
 * SHOTS_DIR=<dir> keeps screenshots of the console's screens for a visual review.
 */
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { API, TID, type SignupMode } from '@ecms/shared';
import { Api, DOOR, freshPage, getPlatformSetting, ownerApi, setSignupMode, signIn, uniqueMobile } from './helpers/door.js';
import { fillIn } from './helpers/ui.js';

test.describe.configure({ mode: 'serial' });

interface Lead { id: number; number: string; status: string; kind: string; name: string; message: string | null; signupStage: string | null }
interface Activity { id: number; kind: string; body: string | null; leadKind: string | null; sourcePath: string | null }

const FIELDS = ['number', 'status', 'kind', 'name', 'message', 'signupStage'];
let modeBefore: SignupMode | null = null;
let consolePage: Page;

async function leadsOf(e164: string): Promise<Lead[]> {
  const r = await (await ownerApi()).search<Lead>('lead', { domain: ['phoneE164', '=', e164], fields: FIELDS, limit: 5 });
  return r.records;
}

async function activitiesOf(leadId: number): Promise<Activity[]> {
  const r = await (await ownerApi()).search<Activity>('lead-activity', {
    domain: ['leadId', '=', leadId], fields: ['kind', 'body', 'leadKind', 'sourcePath'], order: 'id asc', limit: 50,
  });
  return r.records;
}

/** A person fills a site form and sends it; waits out the form's 3 s time trap. Returns the API's answer. */
async function sendForm(browser: Browser, path: string, name: string, phone: string, message: string): Promise<{ status: number; page: Page; close: () => Promise<void> }> {
  const { page, ctx } = await freshPage(browser);
  await page.goto(`${DOOR.url}${path}`);
  const form = page.locator('form[data-lead-form]');
  await expect(form).toBeVisible();
  const shownAt = Date.now();
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="phone"]').fill(phone);
  const area = form.locator('textarea[name="message"]');
  if (await area.count()) await area.fill(`${message} (من صفحة ${path})`);
  const topic = form.locator('select[name="topic"]');
  if (await topic.count()) await topic.selectOption('system');
  const center = form.locator('input[name="centerName"]');
  if (await center.count()) await center.fill('مركز التجربة التعليمي');
  const gov = form.locator('select[name="governorate"]');
  if (await gov.count()) await gov.selectOption('giza');
  const students = form.locator('select[name="studentsRange"]');
  if (await students.count()) await students.selectOption('150_400');
  await page.waitForTimeout(Math.max(0, shownAt + 3_500 - Date.now()));
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leads);
  await form.locator('button[type="submit"]').click();
  const res = await answer;
  return { status: res.status(), page, close: () => ctx.close() };
}

/** The signup wizard's first step, as a person sends it. */
async function startSignup(browser: Browser, name: string, phone: string): Promise<void> {
  const { page, ctx } = await freshPage(browser);
  await page.goto(`${DOOR.url}/signup`);
  await page.getByTestId(TID.signup.ownerName).fill(name);
  await fillIn(page.getByTestId(TID.signup.phone), phone);
  await page.getByTestId(TID.signup.terms).check();
  await page.getByTestId(TID.signup.privacy).check();
  const started = page.waitForResponse((r) => new URL(r.url()).pathname === API.saas.signup.start && r.request().method() === 'POST');
  await page.getByTestId(TID.signup.start).click();
  const res = await started;
  expect(res.status(), `signup start: ${await res.text()}`).toBeLessThan(300);
  await ctx.close();
}

async function shot(page: Page, name: string): Promise<void> {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: join(process.env['SHOTS_DIR'], `${name}.png`), fullPage: true });
}

/** The cards of a board column, top to bottom. */
async function column(status: string): Promise<string[]> {
  await consolePage.goto(`${DOOR.consoleUrl}/leads/board`);
  const col = consolePage.getByTestId(TID.admin.leadColumn(status));
  await expect(consolePage.getByTestId(TID.admin.leadsBoard)).toHaveAttribute('aria-busy', 'false');
  return col.locator('article.lead').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
}

test.beforeAll(async ({ browser }) => {
  const owner = await ownerApi();
  modeBefore = (await getPlatformSetting<{ mode: SignupMode }>(owner, 'signup')).mode;
  await setSignupMode(owner, 'assisted');
  const { page } = await freshPage(browser);
  await signIn(page, DOOR.consoleUrl, DOOR.ownerEmail, DOOR.ownerPassword);
  consolePage = page;
});

// every request through the door comes from one address, and the forms allow 5 an hour per address
test.beforeEach(() => {
  execFileSync('bash', [resolve('e2e/helpers/stack.sh'), 'reset-limits'], { encoding: 'utf8', timeout: 30_000 });
});

test.afterAll(async () => {
  if (modeBefore) await setSignupMode(await ownerApi(), modeBefore);
  await consolePage?.context().close();
});

const reopen = uniqueMobile();
let reopenId = 0;
let reopenNo = '';

test('a form makes one lead, New; the board can close it', async ({ browser }) => {
  const f = await sendForm(browser, '/contact', 'سارة الإمام', reopen.local, 'الرسالة الأولى');
  expect(f.status).toBe(200);
  await f.close();
  const [lead, ...rest] = await leadsOf(reopen.e164);
  expect(rest).toEqual([]);
  expect(lead).toMatchObject({ status: 'new', kind: 'contact', name: 'سارة الإمام' });
  reopenId = lead!.id;
  reopenNo = lead!.number;

  expect((await column('new'))[0]).toBe(TID.admin.leadCard(reopenId));
  const card = consolePage.getByTestId(TID.admin.leadCard(reopenId));
  await card.getByRole('button', { name: 'نقل إلى' }).click();
  await consolePage.getByRole('option', { name: 'لم يتم التعاقد' }).click();
  await expect(consolePage.getByTestId(TID.admin.leadColumn('lost')).getByTestId(TID.admin.leadCard(reopenId))).toBeVisible();
  await expect.poll(async () => (await leadsOf(reopen.e164))[0]?.status).toBe('lost');
});

test('the same number on another form, written another way: the same lead, back to New, at the top everywhere, both messages kept', async ({ browser }) => {
  // a newer lead, so that a sort by lead number would put the reopened one under it
  const other = uniqueMobile();
  const first = await sendForm(browser, '/contact', 'أحمد سالم', other.local, 'عميل أحدث');
  expect(first.status).toBe(200);
  await first.close();

  const again = await sendForm(browser, '/demo', 'سارة عادل', reopen.e164, 'الرسالة الثانية');
  expect(again.status).toBe(200);
  await again.close();

  const all = await leadsOf(reopen.e164);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: reopenId, number: reopenNo, status: 'new', kind: 'demo', name: 'سارة عادل' });

  const acts = await activitiesOf(reopenId);
  expect(acts.filter((a) => a.kind === 'inbound').map((a) => a.sourcePath)).toEqual(['/contact', '/demo']);
  expect(acts.some((a) => a.kind === 'inbound' && a.body?.includes('الرسالة الأولى'))).toBe(true);
  expect(acts.filter((a) => a.kind === 'status').map((a) => a.body)).toEqual(['lost', 'new']);

  await test.step('the board: at the top of «جديد», gone from «لم يتم التعاقد»', async () => {
    const cards = await column('new');
    expect(cards[0], 'the customer who just wrote is first').toBe(TID.admin.leadCard(reopenId));
    expect(await column('lost')).not.toContain(TID.admin.leadCard(reopenId));
    await column('new');
    await shot(consolePage, 'board');
  });

  await test.step('the list: first row, found by the number as a person types it', async () => {
    await consolePage.goto(`${DOOR.consoleUrl}/leads`);
    await expect(consolePage.getByText(reopenNo).first()).toBeVisible();
    await shot(consolePage, 'list');
    const first = await (await ownerApi()).search<Lead>('lead', { fields: FIELDS, limit: 1 });
    expect(first.records[0]?.id, 'the default order').toBe(reopenId);
    const found = await (await ownerApi()).search<Lead>('lead', { search: reopen.local, fields: FIELDS, limit: 5 });
    expect(found.records.map((r) => r.id)).toEqual([reopenId]);
  });

  await test.step('the lead page: both messages, the reopening, the last contact', async () => {
    await consolePage.goto(`${DOOR.consoleUrl}/leads/${reopenId}`);
    const timeline = consolePage.getByTestId(TID.admin.leadTimeline);
    await expect(timeline).toContainText('الرسالة الأولى');
    await expect(timeline).toContainText('الرسالة الثانية');
    await expect(consolePage.getByText('آخر تواصل من العميل').first()).toBeVisible();
    await shot(consolePage, 'lead-page');
  });
});

test('a signup on a known number lands on the same lead and shows how far it got', async ({ browser }) => {
  await startSignup(browser, 'سارة عادل', reopen.local);
  const all = await leadsOf(reopen.e164);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: reopenId, number: reopenNo, status: 'new', kind: 'signup' });
  expect(all[0]!.signupStage).toBeTruthy();

  const signups = await (await ownerApi()).search('signup', { domain: ['phoneE164', '=', reopen.e164], fields: ['status'], limit: 5 });
  expect(signups.records).toHaveLength(1);

  await consolePage.goto(`${DOOR.consoleUrl}/leads/${reopenId}`);
  await expect(consolePage.getByText('مرحلة التسجيل').first()).toBeVisible();
  await expect(consolePage.getByTestId(TID.admin.leadTimeline)).toContainText('الرسالة الثانية');
  await shot(consolePage, 'lead-page-signup');
  await consolePage.goto(`${DOOR.consoleUrl}/signups`);
  await expect(consolePage.getByText(/سجل التسجيل/).first()).toBeVisible();
  await shot(consolePage, 'signups-log');
});

test('a signup first, then a form: one lead; its stage stays', async ({ browser }) => {
  const phone = uniqueMobile();
  await startSignup(browser, 'منى فؤاد', phone.local);
  const [made, ...none] = await leadsOf(phone.e164);
  expect(none).toEqual([]);
  expect(made).toMatchObject({ status: 'new', kind: 'signup', name: 'منى فؤاد' });
  const stage = made!.signupStage;
  expect(stage).toBeTruthy();

  const f = await sendForm(browser, '/contact', 'منى فؤاد', phone.local, 'لم أكمل التسجيل، أريد مساعدة');
  expect(f.status).toBe(200);
  await f.close();
  const all = await leadsOf(phone.e164);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: made!.id, status: 'new', kind: 'contact', signupStage: stage, message: expect.stringContaining('أريد مساعدة') });
});

test('the console refuses a second lead with the same number and names the first', async () => {
  const owner: Api = await ownerApi();
  const res = await owner.raw('POST', API.m('lead'), { name: 'نسخة مكررة', phoneE164: reopen.local, kind: 'contact', status: 'new', lang: 'ar' });
  expect(res.status(), await res.text()).toBe(409);
  expect(await res.text()).toContain(reopenNo);
  expect(await leadsOf(reopen.e164)).toHaveLength(1);
});

test('two forms at the same moment leave one lead', async ({ browser }) => {
  const phone = uniqueMobile();
  const { page, ctx } = await freshPage(browser);
  await page.goto(`${DOOR.url}/demo`);
  const { token: formToken } = await (await page.request.get(`${DOOR.url}${API.publicSite.formToken}`)).json() as { token: string };
  await page.waitForTimeout(3_500);
  const statuses = await page.evaluate(async ({ path, phoneNo, formToken }) => {
    const body = (message: string) => JSON.stringify({ kind: 'demo', name: 'طلبان معًا', phone: phoneNo, message, sourcePath: '/demo', lang: 'ar', consent: { privacy: true, marketing: false }, formToken });
    const post = (message: string) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body(message) }).then((r) => r.status);
    return Promise.all([post('الأول'), post('الثاني')]);
  }, { path: API.publicSite.leads, phoneNo: phone.local, formToken });
  await ctx.close();
  expect(statuses).toEqual([200, 200]);
  const all = await leadsOf(phone.e164);
  expect(all).toHaveLength(1);
  expect((await activitiesOf(all[0]!.id)).filter((a) => a.kind === 'inbound')).toHaveLength(2);
});

test('a fourth form in a day is refused in words; the lead stays as it was', async ({ browser }) => {
  const phone = uniqueMobile();
  for (const n of [1, 2, 3]) {
    const f = await sendForm(browser, '/contact', 'هدى ناصر', phone.local, `رسالة ${n}`);
    expect(f.status, `form ${n}`).toBe(200);
    await f.close();
  }
  const [lead] = await leadsOf(phone.e164);
  await (await ownerApi()).patch(API.record('lead', lead!.id), { status: 'contacted' });

  const fourth = await sendForm(browser, '/contact', 'هدى ناصر', phone.local, 'رسالة 4');
  expect(fourth.status).toBe(429);
  await expect(fourth.page.locator('form[data-lead-form]').getByText(/طلبات كثيرة|واتساب/).first()).toBeVisible();
  await shot(fourth.page, 'form-limit');
  await fourth.close();

  const all = await leadsOf(phone.e164);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: lead!.id, status: 'contacted' });
});
