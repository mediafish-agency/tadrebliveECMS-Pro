/**
 * Q3 — «الموقع الإلكتروني», the builder, in the integrated build through the door, at 1440 px and at 390 px: one pass
 * of the main flow against the REAL website API (no mock) with 0 console errors:
 *   a center from before Phase 3 (no drafts) → «إنشاء موقع مبدئي» with a theme → «التصميم» another theme → the home
 *   page's hero edited in the page editor (autosave) → «نشر» → «تفعيل الموقع» + «نشر الموقع» (the site is live with the
 *   edit) → an inquiry from the site's registration form → «طلبات الالتحاق» → «تسجيل طالب جديد بهذه البيانات» → the
 *   student form prefilled.
 * Screenshots of every step go to .tmp/qa/center-site-builder/<width>-<step>.png for review.
 *
 *   npx playwright test --project=front-door e2e/center-site-builder.spec.ts      (the door in center_site mode)
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { API, TID, type CenterSitePageDto, type CenterSitePageListItem, type CenterSiteSettingsDto } from '@ecms/shared';
import { Api, freshPage, ownerApi, provisionCenter, runStamp, signIn, uniqueMobile } from './helpers/door.js';
import { CENTER_SITE_DOOR_HINT, centerSiteDoor, savePublishPage } from './helpers/center-site.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = resolve(ROOT, '.tmp/qa/center-site-builder');
const PLATFORM_DB = process.env['E2E_PLATFORM_DB'] ?? 'ecms_platform_e2e';
mkdirSync(SHOTS, { recursive: true });

test.beforeAll(async () => {
  test.skip(!(await centerSiteDoor()), CENTER_SITE_DOOR_HINT);
});

function psql(db: string, sql: string): string {
  if (!/^ecms_[a-z0-9_]+$/.test(db)) throw new Error(`db ${db}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', db, '-c', sql],
    { encoding: 'utf8', timeout: 30_000 }).trim();
}

async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the builder at ${vp.width} px: starter → theme → edit → publish → live → inquiry → prefilled student form`, async ({ browser, request }) => {
    test.setTimeout(4 * 60_000);
    const narrow = vp.width < 600;
    let step = 0;
    const shot = async (page: Page, name: string) => {
      // the staff app keeps its notification stream open (never network-idle): fonts, then a short settle
      await page.evaluate(() => document.fonts.ready).catch(() => undefined);
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve(SHOTS, `${vp.width}-${String(++step).padStart(2, '0')}-${name}.png`), fullPage: !narrow || name !== 'editor' });
    };

    const owner = await ownerApi();
    const c = await provisionCenter(owner, { nameAr: 'مركز الأوائل التعليمي', nameEn: 'Al-Awael Learning Center' });
    // a center created before this release: no starter drafts and the settings as migration 0013 inserted them (the
    // builder's «إنشاء موقع مبدئي» makes both)
    const db = psql(PLATFORM_DB, `select db_name from tenants where id = ${c.tenantId}`);
    psql(db, 'delete from site_pages; delete from site_settings; insert into site_settings (id) values (1);');
    const api = await Api.login(c.url, c.ownerPhone, c.ownerPassword);
    const grade = (await api.search('grade', { fields: ['nameAr'], order: 'sequence asc', limit: 1 })).records[0]!;

    // the sign-in waits for the side menu (a closed drawer on a phone): sign in wide, then take the size
    const { page, ctx, w } = await freshPage(browser);
    await signInUi(page, c.url, c.ownerPhone, c.ownerPassword);
    await page.setViewportSize(vp);

    // 1. the overview of a center without a site: «إنشاء موقع مبدئي»
    await page.goto(`${c.url}/settings/website`);
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'off');
    await shot(page, 'overview-empty');
    await page.getByTestId(TID.website.starter).first().click();
    await page.getByTestId(TID.website.theme('academic')).click();
    await shot(page, 'starter-dialog');
    await page.getByTestId(TID.website.starterConfirm).click();
    await expect(page).toHaveURL(/\/settings\/website\/pages$/);
    const pages = await api.get<CenterSitePageListItem[]>(API.website.pages);
    expect(pages.map((p) => p.kind).sort()).toEqual(['about', 'contact', 'courses', 'home', 'register', 'schedule', 'teachers']);
    expect((await api.get<CenterSiteSettingsDto>(API.website.settings)).themeKey).toBe('academic');
    const home = pages.find((p) => p.kind === 'home')!;
    await expect(page.getByTestId(TID.website.pageRow(home.id))).toBeVisible();
    await shot(page, 'pages');

    // 2. «التصميم»: another theme
    await page.goto(`${c.url}/settings/website/theme`);
    await page.getByTestId(TID.website.theme('fresh')).click();
    await expect(page.getByTestId(TID.website.themeApply)).toBeEnabled();
    await shot(page, 'theme');
    await page.getByTestId(TID.website.themeApply).click();
    await expect.poll(async () => (await api.get<CenterSiteSettingsDto>(API.website.settings)).themeKey).toBe('fresh');

    // 3. the page editor: the home page's hero, autosaved
    const subtitle = `مجموعات للمرحلة الثانوية بمتابعة أسبوعية ${runStamp().slice(-4)}`;
    const draft = await api.get<CenterSitePageDto>(API.website.pageDraft(home.id));
    const hero = draft.draft.sections.find((s) => s.type === 'hero')!;
    await page.goto(`${c.url}/settings/website/pages`);
    await page.getByTestId(TID.website.pageRow(home.id)).click();
    await expect(page.getByTestId(TID.cms.outline)).toBeAttached();
    if (narrow) await page.locator('.panes button').nth(0).click();
    await page.getByTestId(TID.cms.section(hero.id)).click();
    const field = page.getByTestId(`${TID.cms.field('subtitle')}-ar`);
    await expect(field).toBeVisible();
    await field.fill(subtitle);
    await expect(page.getByTestId(TID.cms.saved)).toBeVisible({ timeout: 15_000 });
    await shot(page, 'editor');
    await page.getByTestId(TID.cms.publish).click();
    await shot(page, 'publish-dialog');
    await page.getByTestId(TID.cms.publishNow).click();
    await expect(page.getByTestId(TID.cms.status)).toContainText('منشورة');

    // 4. «تفعيل الموقع» + «نشر الموقع»: the site is live with the edit
    await page.goto(`${c.url}/settings/website`);
    await page.getByTestId(TID.website.enable).click();
    await page.getByTestId('website-enable-confirm').click();
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'unpublished');
    await page.getByTestId(TID.website.publishSite).click();
    await page.getByTestId('website-publish-confirm').click();
    await expect(page.getByTestId(TID.website.status)).toHaveAttribute('data-site-state', 'live');
    await shot(page, 'overview-live');
    await expect.poll(async () => (await (await request.get(`${c.url}/`)).text()).includes(subtitle), { timeout: 15_000 }).toBe(true);
    expect(await (await request.get(`${c.url}/`)).text()).toContain('data-theme="fresh"');

    // 5. an inquiry from the site's registration form (published from the API; the site with JS, at a person's pace)
    const register = pages.find((p) => p.kind === 'register')!;
    await savePublishPage(api, register.id, (cur) => ({ draft: cur.draft }));
    const visitor = await browser.newContext({ viewport: vp, locale: 'ar-EG' });
    const site = await visitor.newPage();
    await site.goto(`${c.url}/register`);
    const name = `سلمى ${runStamp().slice(-4)}`;
    const phone = uniqueMobile();
    const form = site.locator('form[data-inquiry-form]').first();
    await form.locator('input[name="studentName"]').fill(name);
    await form.locator('input[name="phone"]').fill(phone.local);
    if (await form.locator('select[name="gradeId"]').count()) await form.locator('select[name="gradeId"]').selectOption(String(grade.id));
    await form.locator('input[name="consent"]').check();
    await site.waitForTimeout(3_500);
    await form.locator('button[type="submit"]').click();
    await expect(site.locator('[data-form-success]').first()).toBeVisible();
    await visitor.close();

    // 6. «طلبات الالتحاق» (the staff app is under /admin now) → «تسجيل طالب جديد بهذه البيانات» → the student form
    await page.goto(`${c.url}/admin/m/site-inquiry`);
    const row = page.getByText(name).first();
    await expect(row).toBeVisible();
    await shot(page, 'inquiries');
    await row.click();
    await expect(page.getByTestId(TID.website.inquiryRegister)).toBeVisible();
    await shot(page, 'inquiry');
    await page.getByTestId(TID.website.inquiryRegister).click();
    await expect(page).toHaveURL(/\/admin\/m\/student\/new\?defaults=/);
    await expect(page.getByTestId(TID.form.field('nameAr')).locator('input')).toHaveValue(name);
    await shot(page, 'student-form');

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal overflow').toBe(true);
    expect(w.errors, 'console errors').toEqual([]);
    expect(w.thirdParty, 'third-party requests').toEqual([]);
    await ctx.close();
    await api.dispose();
  });
}
