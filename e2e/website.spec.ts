/**
 * «الموقع الإلكتروني» — the center website builder (Phase 3, W5; docs/SAAS-DESIGN.md §6), end to end. Two parts:
 *
 *  A. the builder against e2e/website-api-mock.ts (A5's behaviour through Playwright's routing; runs on any server):
 *     1. the owner: the starter site, «تفعيل الموقع» with its confirm, the overview's state;
 *     2. the design: a palette failing WCAG AA cannot be saved (each failing pair named), a good one is saved;
 *     3. the page editor in scope 'center': an achievement naming a student needs the guardian's consent — the toggle,
 *        the server's stamp under it — then the page publishes; a conflicting save (409) stops the editor with
 *        «إعادة التحميل»;
 *     4. the teachers' and groups' public sides; the settings (404 / 503 texts);
 *     5. permissions (real API, no mock): the secretary lands on «طلبات الالتحاق», a teacher sees nothing of the website.
 *  B. against A5's real website API: starter → edit → publish → the site is published; the inquiry intake (with its
 *     time-trap token) reaches «طلبات الالتحاق» and «تسجيل طالب جديد بهذه البيانات» opens the student form prefilled;
 *     a missing consent is refused by the server.
 *
 * Runs in both projects (playwright.config.ts BOTH): `chromium` on the dev servers, `front-door` on the door
 * (`npx playwright test --project=front-door e2e/website.spec.ts`, docs/QA.md).
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API, TID, type CenterLearnTrim, type CenterPublishIssue, type CenterSitePageListItem, type CenterSiteStatus } from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, signIn, target, uniqueMobile, type DoorCenter, type Target } from './helpers/door.js';
import { createMockSite, installWebsiteMock, type MockSite } from './website-api-mock.js';

test.describe.configure({ mode: 'serial' });

let t: Target;
let center: DoorCenter;
let centerApi: Api;
const teachers: { id: number; name: string }[] = [];
const groups: { id: number; name: string }[] = [];

/** The builder's address on the center host (the staff app at the root while the website is off). */
const builder = (path = '') => `${center.url}/settings/website${path}`;

test.beforeAll(async ({}, info) => {
  t = target(info);
  center = await provisionCenter(await ownerApi(t), { nameAr: 'مركز النور التعليمي', platform: t.platformUrl });
  centerApi = await Api.login(center.url, center.ownerPhone, center.ownerPassword);
  for (const [name, phone] of [['أحمد سامي', uniqueMobile().local], ['منى عبد الله', uniqueMobile().local]] as const) {
    teachers.push({ id: (await centerApi.post<{ id: number }>(API.m('teacher'), { nameAr: name, phone, title: 'mr' })).id, name });
  }
  const grade = (await centerApi.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  let subject = (await centerApi.search('subject', { fields: ['nameAr'], limit: 1 })).records[0];
  subject ??= await centerApi.post<{ id: number }>(API.m('subject'), { nameAr: 'الرياضيات', nameEn: 'Mathematics' });
  const plan = await centerApi.post<{ id: number }>(API.m('payment-plan'), { nameAr: 'شهري', type: 'monthly', amount: 350 });
  const g = await centerApi.post<{ id: number }>(API.m('group'), {
    name: 'رياضيات الثالث الثانوي', subjectId: subject.id, teacherId: teachers[0]!.id, gradeId: grade.id, capacity: 30, defaultPlanId: plan.id, startDate: '2026-10-01',
  });
  groups.push({ id: g.id, name: 'رياضيات الثالث الثانوي' });
});

/**
 * The UI sign-in (helpers' signIn). Chromium sometimes drops the login response's body once the app has moved on to its
 * first page; the sign-in itself went through (the helper saw the side menu), so only that read is forgiven here.
 */
async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

/** The center owner signed in, with the website API answered by the mock (installed after the sign-in). */
async function ownerWithMock(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<{ ctx: BrowserContext; page: Page; site: MockSite }> {
  // the sign-in waits for the side menu, a closed drawer on a phone: sign in wide, then take the asked size
  const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
  await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
  await page.setViewportSize(viewport);
  const site = createMockSite({ origin: center.url, teachers, groups, userId: centerApi.auth.user.id });
  await installWebsiteMock(ctx, site);
  return { ctx, page, site };
}

/** «تفعيل الموقع» + «نشر الموقع» (on) or «تفعيل الموقع» off, through A5's API; waits until the site is (not) live. */
async function siteLive(on: boolean): Promise<void> {
  const s = await centerApi.get<{ draftRev: number }>(API.website.settings);
  const saved = await centerApi.raw('PUT', API.website.settings, { enabled: on }, { 'If-Match': `"${s.draftRev}"` });
  expect(saved.ok(), await saved.text()).toBe(true);
  if (on) {
    const pub = await centerApi.raw('POST', API.website.publish, {});
    expect(pub.ok(), await pub.text()).toBe(true);
  }
  await expect.poll(async () => (await centerApi.get<CenterSiteStatus>(API.website.status)).published).toBe(on);
}

/** Waits for the editor's autosave to answer. */
async function saved(page: Page): Promise<void> {
  await expect(page.getByTestId(TID.cms.saved)).toBeVisible({ timeout: 15_000 });
}

/* ================================================================ A. against the mock */

test.describe('A. the builder (website API mocked)', () => {
  test('the owner: the starter site, «تفعيل الموقع», the state', async ({ browser }) => {
    const { ctx, page, site } = await ownerWithMock(browser);
    await page.goto(builder());
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'off');
    await page.getByTestId(TID.website.starter).first().click();
    await page.getByTestId(TID.website.theme('academic')).click();
    await page.getByTestId(TID.website.starterConfirm).click();
    await expect(page).toHaveURL(/\/settings\/website\/pages$/);
    const home = [...site.pages.values()].find((p) => p.kind === 'home')!;
    await expect(page.getByTestId(TID.website.pageRow(home.id))).toBeVisible();
    expect(site.settings.themeKey).toBe('academic');

    await page.getByTestId(TID.website.nav('overview')).click();
    await page.getByTestId(TID.website.enable).click();
    await page.getByTestId('website-enable-confirm').click();
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'unpublished');
    expect(site.settings.enabled).toBe(true);
    // the desktop app caution is on the overview
    await expect(page.getByText('/admin').first()).toBeVisible();
    await ctx.close();
  });

  test('the design: a palette failing WCAG AA cannot be saved; a good one is', async ({ browser }) => {
    const { ctx, page, site } = await ownerWithMock(browser);
    await page.goto(builder('/theme'));
    await page.getByTestId(TID.website.theme('fresh')).click();
    await page.getByTestId(TID.website.color('primary')).fill('#F5D90A');
    await expect(page.getByTestId(TID.website.contrastIssue('primary-surface'))).toBeVisible();
    await expect(page.getByTestId(TID.website.themeApply)).toBeDisabled();
    await page.getByTestId(TID.website.color('primary')).fill('#0B5E57');
    await expect(page.getByTestId(TID.website.contrastIssue('primary-surface'))).toHaveCount(0);
    await page.getByTestId(TID.website.radius('pill')).click();
    await page.getByTestId(TID.website.fontPair('tajawal')).click();
    await page.getByTestId(TID.website.themeApply).click();
    await expect.poll(() => site.settings.tokens).toEqual({ primary: '#0B5E57', accent: '#E8634A', radius: 'pill', fontPair: 'tajawal' });
    expect(site.settings.themeKey).toBe('fresh');
    await ctx.close();
  });

  test('the page editor: a student\'s name needs the guardian\'s consent, stamped by the server; then it publishes', async ({ browser }) => {
    const { ctx, page, site } = await ownerWithMock(browser);
    await page.goto(builder());
    await page.getByTestId(TID.website.starter).first().click();
    await page.getByTestId(TID.website.starterConfirm).click();
    await expect(page).toHaveURL(/\/settings\/website\/pages$/);
    const about = [...site.pages.values()].find((p) => p.kind === 'about')!;
    await page.getByTestId(TID.website.pageRow(about.id)).click();
    await expect(page.getByTestId(TID.cms.outline)).toBeVisible();

    await page.getByTestId(TID.cms.addSection).click();
    await page.getByTestId(TID.cms.blockOption('achievements')).click();
    await page.getByTestId(TID.cms.field('items')).click();
    await page.getByTestId(`${TID.cms.field('items.0.title')}-ar`).fill('الأولى على الجمهورية');
    await page.getByTestId(`${TID.cms.field('items.0.studentName')}-ar`).fill('سارة محمد');
    await expect(page.getByTestId(`${TID.website.consent('items.0.guardianConsent')}-needed`)).toBeVisible();
    await saved(page);

    // publishing now is refused: the consent is missing
    await page.getByTestId(TID.cms.publish).click();
    await expect(page.getByTestId(TID.cms.publishNow)).toBeDisabled();
    await page.keyboard.press('Escape');

    await page.getByTestId(TID.website.consent('items.0.guardianConsent')).click();
    await expect(page.getByTestId(`${TID.website.consent('items.0.guardianConsent')}-stamp`)).toContainText('2026', { timeout: 15_000 });
    const stored = site.pages.get(about.id)!.draft.sections.find((s) => s.type === 'achievements')!;
    expect((stored.data as { items: { consentStamp: unknown }[] }).items[0]!.consentStamp).toMatchObject({ by: site.userId });

    await page.getByTestId(TID.cms.publish).click();
    await page.getByTestId(TID.cms.publishNow).click();
    await expect.poll(() => site.pages.get(about.id)!.publishedVersionNo).toBe(1);
    await expect(page.getByTestId(TID.cms.status)).toContainText('منشورة');

    // another editor saved in between: the next save is refused and the editor stops with «إعادة التحميل»
    await expect(page.getByTestId(TID.cms.publishNow)).toHaveCount(0);
    site.conflictOn.add(about.id);
    await page.getByTestId(`${TID.cms.field('items.0.title')}-ar`).fill('الأولى على المحافظة');
    await expect(page.getByTestId(TID.cms.stale)).toBeVisible({ timeout: 15_000 });
    await ctx.close();
  });

  test('teachers and groups: the public profile, the course\'s public side', async ({ browser }) => {
    const { ctx, page, site } = await ownerWithMock(browser);
    await page.goto(builder('/teachers'));
    const t0 = teachers[0]!;
    // switched on without an address: the profile dialog opens first
    await page.getByTestId(TID.website.teacherVisible(t0.id)).click();
    await page.getByTestId(TID.website.settingsField('teacher-slug')).fill('ahmed-sami');
    await page.getByTestId(TID.website.settingsField('teacher-save')).click();
    await expect(page.getByTestId(TID.website.teacherVisible(t0.id))).toBeChecked();
    expect(site.teachers.find((x) => x.teacherId === t0.id)).toMatchObject({ visible: true, slug: 'ahmed-sami' });

    await page.goto(builder('/groups'));
    const g0 = groups[0]!;
    await page.getByTestId(TID.website.groupRow(g0.id)).getByRole('button').click();
    await page.getByTestId(TID.website.settingsField('group-slug')).fill('math-sec3');
    await page.getByTestId(TID.website.settingsField('group-visible')).click();
    await page.getByTestId(TID.website.settingsField('group-save')).click();
    await expect(page.getByTestId(TID.website.groupVisible(g0.id))).toBeChecked();
    expect(site.groups.find((x) => x.groupId === g0.id)).toMatchObject({ visible: true, slug: 'math-sec3', showFee: null });
    await ctx.close();
  });

  test('settings: fees hidden by default, the 404 text', async ({ browser }) => {
    const { ctx, page, site } = await ownerWithMock(browser, { width: 390, height: 844 });
    await page.goto(builder('/settings'));
    await expect(page.getByTestId(TID.website.showFees)).not.toBeChecked();
    await expect(page.getByTestId(TID.website.showSeats)).toBeChecked();
    await page.getByTestId(`${TID.website.notFoundText}-ar`).fill('لم نجد هذه الصفحة. ارجع إلى الصفحة الرئيسية.');
    await page.getByTestId(TID.website.settingsSave).click();
    await expect.poll(() => site.settings.notFoundText.ar).toBe('لم نجد هذه الصفحة. ارجع إلى الصفحة الرئيسية.');
    // no horizontal overflow at 390
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await ctx.close();
  });
});

test.describe('A. «نشر الموقع» and the learn catalog (Phase 9 item 20, mocked)', () => {
  test('a publish that left courses out of «التعلّم الإلكتروني» lists them under the button, at 1440 and 390 px; the next publish without warnings clears it', async ({ browser }) => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const { ctx, page, site } = await ownerWithMock(browser, viewport);
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      const course = { slug: 'physics', title: { ar: 'الفيزياء الحديثة', en: 'Modern physics' } };
      const issue = (learn: CenterLearnTrim): CenterPublishIssue => ({ sectionId: null, path: 'learn', lang: null, code: 'learn_trimmed', learn });
      site.publishWarnings = [
        issue({ reason: 'courses_cap', course, lesson: null, count: 1 }),
        issue({ reason: 'courses_cap', course: null, lesson: null, count: 4 }),
        issue({ reason: 'preview_bytes', course, lesson: { ar: 'مقدمة طويلة', en: 'A long introduction' }, count: 1 }),
      ];
      await page.goto(builder());
      // a site with pages (the publish button waits for them): the starter, as the first test makes it
      await page.getByTestId(TID.website.starter).first().click();
      await page.getByTestId(TID.website.theme('academic')).click();
      await page.getByTestId(TID.website.starterConfirm).click();
      await expect(page).toHaveURL(/\/settings\/website\/pages$/);
      await page.goto(builder());
      await expect(page.getByTestId('website-learn-trimmed')).toHaveCount(0);
      await page.getByTestId(TID.website.publishSite).click();
      await page.getByTestId('website-publish-confirm').click();
      const notice = page.getByTestId('website-learn-trimmed');
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('تم نشر الموقع، ولم تتّسع صفحة «التعلّم الإلكتروني» لكل المحتوى');
      await expect(notice.locator('li')).toHaveText([
        /^مقررات لم تظهر على الموقع \(الحد الأقصى للمقررات المعروضة: .*60.*\): «الفيزياء الحديثة»، مقررات أخرى: .*4.*\. تبقى متاحة في البوابة\.$/,
        /^معاينات مجانية لم تظهر لأن نصّها أطول من المسموح على الموقع: «مقدمة طويلة» من «الفيزياء الحديثة»\./,
      ]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await expect(page.getByTestId('website-publish-confirm')).toHaveCount(0);
      await notice.scrollIntoViewIfNeeded();
      await notice.screenshot({ path: `.tmp/qa/website-learn-trimmed-${viewport.width}.png` });
      // the next publish without warnings: the notice goes
      site.publishWarnings = [];
      await page.getByTestId(TID.website.publishSite).click();
      await page.getByTestId('website-publish-confirm').click();
      await expect(notice).toHaveCount(0);
      expect(errors).toEqual([]);
      await ctx.close();
    }
  });
});

/* ================================================================ A5. permissions (the real API) */

test.describe('A. who sees the website', () => {
  async function userWithRole(roleKey: string): Promise<{ phone: string; password: string }> {
    const roles = await centerApi.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
    const roleId = roles.records.find((r) => r.key === roleKey)!.id;
    const phone = uniqueMobile().local;
    const password = 'Staff-pw-2026';
    await centerApi.post('/api/users', { name: `مستخدم ${roleKey}`, phone, roleIds: [roleId], password });
    return { phone, password };
  }

  test('the secretary lands on «طلبات الالتحاق»; a teacher sees nothing of the website', async ({ browser }) => {
    for (const [roleKey, expectPath, menu] of [['secretary', /\/m\/site-inquiry/, ['site-inquiry']], ['teacher', /\/(?:\?.*)?$/, []]] as const) {
      const u = await userWithRole(roleKey);
      const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
      await signInUi(page, center.url, u.phone, u.password);
      const aside = page.getByTestId(TID.shell.sidebar);
      await expect(aside.getByTestId('nav-website')).toHaveCount(0);
      await expect(aside.getByTestId('nav-site-inquiry')).toHaveCount(menu.length);
      await page.goto(builder());
      await expect(page).toHaveURL(expectPath);
      await ctx.close();
    }
  });
});

/* ================================================================ B. against A5's API (needs A5) */

test.describe('B. the builder against A5\'s website API', () => {
  test.beforeAll(async () => {
    const res = await centerApi.raw('GET', API.website.status);
    expect(res.status(), 'GET /api/website/status (A5)').toBe(200);
  });

  test('the starter drafts (made at provisioning) → publish the home page → turn the site on → publish the site', async ({ browser }) => {
    // a new center gets the starter site's DRAFTS when it is provisioned (platform/tenants.service.ts): nothing published
    const pages = await centerApi.get<CenterSitePageListItem[]>(API.website.pages);
    expect(pages.map((p) => p.kind).sort()).toEqual(['about', 'contact', 'courses', 'home', 'register', 'schedule', 'teachers']);
    expect(pages.every((p) => p.publishedVersionId === null)).toBe(true);
    const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
    await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
    await page.goto(builder('/pages'));
    const home = pages.find((p) => p.kind === 'home')!;
    await page.getByTestId(TID.website.pageRow(home.id)).click();
    await page.getByTestId(TID.cms.publish).click();
    const published = page.waitForResponse((r) => new URL(r.url()).pathname === API.website.pagePublish(home.id));
    await page.getByTestId(TID.cms.publishNow).click();
    expect((await published).status()).toBe(200);
    await expect(page.getByTestId(TID.cms.status)).toContainText('منشورة');

    await page.goto(builder());
    await page.getByTestId(TID.website.enable).click();
    await page.getByTestId('website-enable-confirm').click();
    await page.getByTestId(TID.website.publishSite).click();
    await page.getByTestId('website-publish-confirm').click();
    await expect.poll(async () => (await centerApi.get<CenterSiteStatus>(API.website.status)).published).toBe(true);
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'live');
    // switch it off again: the center keeps its staff app at the root for the other suites
    await page.getByTestId(TID.website.enable).click();
    await page.getByTestId('website-enable-confirm').click();
    await expect.poll(async () => (await centerApi.get<CenterSiteStatus>(API.website.status)).published).toBe(false);
    await ctx.close();
  });

  test('an inquiry from the site reaches «طلبات الالتحاق»; «تسجيل طالب جديد بهذه البيانات» opens the student form prefilled', async ({ browser, request }) => {
    const phone = uniqueMobile();
    // as site.js posts it: the time-trap token fetched when the form shows, the post at least 3 s later
    const { token } = (await (await request.get(`${center.url}${API.publicSite.formToken}`)).json()) as { token: string };
    await new Promise((done) => setTimeout(done, 3_500));
    const post = () => request.post(`${center.url}${API.publicSite.inquiries}`, {
      headers: { Origin: center.url, 'Content-Type': 'application/json' },
      data: { kind: 'registration', studentName: 'يوسف أحمد', phone: phone.local, lang: 'ar', consent: true, website: '', formToken: token },
    });
    // the intake is open only while the site is live: refused now (the previous test switched it off)…
    const off = await post();
    expect(off.status(), await off.text()).toBe(400);
    // …and taken while it is published
    await siteLive(true);
    const res = await post().finally(() => siteLive(false));
    expect(res.status(), await res.text()).toBeLessThan(300);
    const { page, ctx } = await freshPage(browser, { platform: t.platformUrl });
    await signInUi(page, center.url, center.ownerPhone, center.ownerPassword);
    await page.goto(`${center.url}/m/site-inquiry`);
    const row = page.getByText('يوسف أحمد').first();
    await expect(row).toBeVisible();
    await row.click();
    await page.getByTestId(TID.website.inquiryRegister).click();
    await expect(page).toHaveURL(/\/m\/student\/new\?defaults=/);
    await expect(page.getByTestId(TID.form.field('nameAr')).locator('input')).toHaveValue('يوسف أحمد');
    await ctx.close();
  });

  test('a page naming a student without the guardian\'s consent is refused by the server (site_consent_missing)', async () => {
    const pages = await centerApi.get<CenterSitePageListItem[]>(API.website.pages);
    const about = pages.find((p) => p.kind === 'about')!;
    const page = await centerApi.get<{ draft: { sections: unknown[]; seo: unknown }; draftRev: number }>(API.website.pageDraft(about.id));
    const ach = {
      id: 'achw5e2e1', type: 'achievements', data: {
        title: { ar: 'إنجازات', en: '' }, subtitle: { ar: '', en: '' },
        items: [{ title: { ar: 'الأولى', en: '' }, text: { ar: '', en: '' }, studentName: { ar: 'سارة', en: '' }, year: '', photo: null, guardianConsent: false, consentStamp: null }],
      },
    };
    const save = await centerApi.raw('PUT', API.website.pageDraft(about.id), { draft: { ...page.draft, sections: [...page.draft.sections, ach] } }, { 'If-Match': `"${page.draftRev}"` });
    expect(save.ok(), await save.text()).toBe(true);
    const { draftRev } = (await save.json()) as { draftRev: number };
    const pub = await centerApi.raw('POST', API.website.pagePublish(about.id), { draftRev });
    expect(pub.status()).toBe(422);
    expect(((await pub.json()) as { code: string }).code).toBe('site_consent_missing');
  });
});
