/**
 * L-S1 — the public learning catalog through the front door in center_site mode (docs/PHASE9-LMS-PLAN.md §9.3; the
 * door's Caddy sends `/learn*` to ecms-site): a center with a published website opens «التعلّم» the real way (the
 * platform lists it for the portal and for learning, the owner accepts both notices and turns both on), publishes a
 * PUBLIC course through the API (a description with math, a free text preview, a free YouTube preview, a lesson for the
 * students only) and «نشر الموقع»:
 *  1. `/learn` and `/learn/<slug>`, Arabic and English, at 1440 and 390: 200 from ecms-site, the theme's page, 0 console
 *     errors, 0 CSP violations, no request to another host, no sideways scroll; the formulas drawn by KaTeX with its
 *     self-hosted stylesheet and fonts;
 *  2. the YouTube preview loads youtube-nocookie.com only after a click (its frame allowed by that page's CSP);
 *  3. the CTAs: «ابدأ التعلّم» opens the portal's sign-in; «استفسر عن الاشتراك» the inquiry form with the course named;
 *  4. what the students only see never reaches the site (the other lesson's YouTube id);
 *  5. «التعلّم» turned off for the center (and «نشر الموقع»): `/learn` is the SPA's index.html again (fail-open).
 * Everything it changes on the platform is put back.
 *
 *   ECMS_CENTER=center_site E2E_PLATFORM_DB=… ECMS_DOOR_PORT=… bash e2e/helpers/stack.sh up
 *   npx playwright test --project=front-door e2e/site-learn.spec.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARNING_PROCESSOR_NOTICE, PORTAL_PROCESSOR_NOTICE, SITE_RENDERER_HEADER,
  type LearningPlatformSetting, type LrnCourseDto, type LrnDoc, type LrnLessonDto, type LrnUnitDto, type PortalPlatformSetting,
} from '@ecms/shared';
import { freshPage, getPlatformSetting, ownerApi, setPlatformSetting, type Api, type Watch } from './helpers/door.js';
import { CENTER_SITE_DOOR_HINT, buildCenterSite, centerSiteDoor, publishSite, type CenterSite } from './helpers/center-site.js';
import { axeCheck } from './learning-staff-setup.js';

test.describe.configure({ mode: 'serial' });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RENDERER = SITE_RENDERER_HEADER.toLowerCase();
const YOUTUBE_PREVIEW = 'M7lc1UVf-VE';
const YOUTUBE_STUDENTS = 'aqz-KE-bpKQ';
const l = (ar: string, en: string) => ({ ar, en });
const doc = (...content: unknown[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content } as LrnDoc);

let owner: Api;
let site: CenterSite;
let slug = '';
let portalBefore: PortalPlatformSetting | null = null;
let learningBefore: LearningPlatformSetting | null = null;
const watches: Watch[] = [];

async function open(browser: import('@playwright/test').Browser, viewport = { width: 1440, height: 900 }): Promise<{ ctx: BrowserContext; page: Page; w: Watch }> {
  const r = await freshPage(browser, { viewport });
  watches.push(r.w);
  await r.ctx.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return r;
}
const cspOf = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeAll(async () => {
  test.setTimeout(5 * 60_000);
  test.skip(!(await centerSiteDoor()), CENTER_SITE_DOOR_HINT);
  owner = await ownerApi();
  site = await buildCenterSite(owner, { rich: false, english: true, nameAr: 'مركز الأوائل التعليمي', nameEn: 'Al-Awael Learning Center' });
  const tenantId = site.center.tenantId;
  portalBefore = await setPlatformSetting<PortalPlatformSetting>(owner, 'portal', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, tenantId])] }));
  learningBefore = await setPlatformSetting<LearningPlatformSetting>(owner, 'learning', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, tenantId])] }));
  const api = site.api;
  await api.post(API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version });
  await api.put(API.portalAdmin.settings, { enabled: true });
  await api.post(LEARNING_PATHS.acceptNotice, { version: LEARNING_PROCESSOR_NOTICE.version });
  await api.put(LEARNING_PATHS.settings, { enabled: true });

  // a public course: a description with a formula and mhchem, a free text preview, a free YouTube preview, a lesson for the students only
  slug = `math-online-${Date.now().toString(36)}`;
  const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, {
    title: l('الرياضيات أونلاين – الثالث الثانوي', 'Mathematics online – Secondary 3'), slug, visibility: 'public', teacherId: null,
    summary: l('شرح التفاضل والتكامل مع اختبارات بعد كل وحدة.', 'Calculus, with a quiz after every unit.'),
  });
  await api.patch(LEARNING_PATHS.course(course.id), {
    rowVersion: course.rowVersion, settings: { priceText: l('250 ج.م شهريًا', 'EGP 250 a month') },
    description: doc(
      { type: 'paragraph', content: [{ type: 'text', text: 'نبدأ بمعادلة الدائرة ' }, { type: 'inlineMath', attrs: { latex: 'x^2 + y^2 = r^2' } }] },
      { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,dx = \\frac{1}{3}' } },
      { type: 'chemBlock', attrs: { ce: '2H2 + O2 -> 2H2O' } },
    ),
  });
  const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: l('التفاضل', 'Differentiation') });
  const lesson = async (create: Record<string, unknown>, patch: Record<string, unknown>) => {
    const x = await api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), create);
    await api.patch(LEARNING_PATHS.lesson(x.id), { rowVersion: x.rowVersion, ...patch });
    await api.post(LEARNING_PATHS.lessonPublish(x.id));
  };
  await lesson({ kind: 'text', title: l('مقدمة في المشتقات', 'Introduction') }, {
    freePreview: true, durationSec: 600,
    body: doc({ type: 'paragraph', content: [{ type: 'text', text: 'إذا كان ' }, { type: 'inlineMath', attrs: { latex: 'f(x)=3x^2' } }, { type: 'text', text: ' فإن ' }, { type: 'inlineMath', attrs: { latex: "f'(x)=6x" } }] }),
  });
  await lesson({ kind: 'youtube', title: l('شرح بالفيديو', 'A video'), youtubeId: YOUTUBE_PREVIEW }, { freePreview: true, durationSec: 900 });
  await lesson({ kind: 'youtube', title: l('فيديو للطلاب فقط', 'For the students'), youtubeId: YOUTUBE_STUDENTS }, { durationSec: 300 });
  await api.post(LEARNING_PATHS.coursePublish(course.id));
  await publishSite(api);
});

test.afterAll(async () => {
  if (owner && portalBefore) await setPlatformSetting<PortalPlatformSetting>(owner, 'portal', () => portalBefore!).catch(() => undefined);
  if (owner && learningBefore) await setPlatformSetting<LearningPlatformSetting>(owner, 'learning', () => learningBefore!).catch(() => undefined);
  for (const w of watches) {
    expect(w.errors, 'console errors').toEqual([]);
    expect(w.thirdParty.filter((u) => !/youtube-nocookie\.com|ytimg\.com|googlevideo\.com|youtube\.com|google\.com|gstatic\.com|doubleclick\.net/.test(u)), 'other hosts').toEqual([]);
  }
});

test('/learn and /learn/<slug>, Arabic and English, 1440 and 390: ecms-site\'s pages, KaTeX drawn, nothing from another host', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { ctx, page, w } = await open(browser, viewport);
    for (const path of ['/learn', `/learn/${slug}`, '/en/learn', `/en/learn/${slug}`]) {
      const res = await page.goto(`${site.center.url}${path}`);
      expect(res?.status(), path).toBe(200);
      expect(res?.headers()[RENDERER], path).toBeDefined();
      await expect(page.locator('h1')).toHaveCount(1);
      expect(await overflow(page), `${path} @${viewport.width}`).toBeLessThanOrEqual(0);
      expect(await cspOf(page), path).toEqual([]);
      // axe: 0 serious / critical on every learning page, AR and EN, 1440 and 390 (p9-int)
      expect(await axeCheck(page, `${path} ${viewport.width}`), `${path} @${viewport.width}`).toEqual([]);
      if (path.includes(slug)) {
        await expect(page.locator('.lrn-doc .katex').first()).toBeVisible();
        await expect(page.locator('.lrn-math-block .katex-display')).toHaveCount(2);
        const sheet = await page.request.get(`${site.center.url}/media/katex/katex.min.css`);
        expect(sheet.status(), 'KaTeX\'s stylesheet').toBe(200);
        expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('20px KaTeX_Main'); })).toBe(true);
      }
    }
    expect(w.thirdParty, 'no request to another host before a click').toEqual([]);
    const html = await (await page.request.get(`${site.center.url}/learn/${slug}`)).text();
    expect(html).not.toContain(YOUTUBE_STUDENTS);
    expect(html).toContain(`data-youtube="${YOUTUBE_PREVIEW}"`);
    await ctx.close();
  }
});

test('the YouTube preview: youtube-nocookie.com only after a click, allowed by the page\'s frame-src', async ({ browser }) => {
  const { ctx, page, w } = await open(browser);
  const res = await page.goto(`${site.center.url}/learn/${slug}`);
  expect(res?.headers()['content-security-policy']).toContain('frame-src https://www.youtube-nocookie.com');
  expect(w.thirdParty).toEqual([]);
  await page.locator(`a.video-facade[data-youtube="${YOUTUBE_PREVIEW}"]`).click();
  await expect(page.locator(`iframe[src^="https://www.youtube-nocookie.com/embed/${YOUTUBE_PREVIEW}"]`)).toBeAttached();
  expect(await cspOf(page)).toEqual([]);
  // the list has no facade: no frame-src at all
  const list = await page.request.get(`${site.center.url}/learn`);
  expect(list.headers()['content-security-policy']).not.toContain('frame-src');
  // the frame's own requests are YouTube's: afterAll leaves them out of «other hosts»
  await ctx.close();
});

test('the CTAs: «ابدأ التعلّم» → the portal\'s sign-in; «استفسر عن الاشتراك» → the inquiry form with the course named', async ({ browser }) => {
  const { ctx, page } = await open(browser);
  await page.goto(`${site.center.url}/learn/${slug}`);
  const start = page.locator('.detail-aside a', { hasText: 'ابدأ التعلّم' });
  await expect(start).toHaveAttribute('href', '/portal/login?next=/portal/learn');
  const ask = page.locator('.detail-aside a', { hasText: 'استفسر عن الاشتراك' });
  await expect(ask).toHaveAttribute('href', `/register?learn=${slug}`);
  await ask.click();
  await expect(page).toHaveURL(new RegExp(`/register\\?learn=${slug}$`));
  await page.goto(`${site.center.url}/learn/${slug}`);
  await start.click();
  await expect(page).toHaveURL(/\/portal\/login/);
  await ctx.close();
});

test('the sitemap lists the catalog; «التعلّم» off + «نشر الموقع»: /learn is the SPA\'s index.html again', async ({ request }) => {
  const sitemap = await (await request.get(`${site.center.url}/sitemap.xml`)).text();
  expect(sitemap).toContain(`/learn/${slug}</loc>`);
  await site.api.put(LEARNING_PATHS.settings, { enabled: false });
  await publishSite(site.api);
  const index = readFileSync(resolve(ROOT, 'apps/web/dist/web/browser/index.html'));
  await expect.poll(async () => {
    const r = await request.get(`${site.center.url}/learn`);
    return Buffer.from(await r.body()).equals(index);
  }, { timeout: 20_000 }).toBe(true);
  // ecms-site's own fail-open answer (`/learn*` are SITE_PATHS since L-X): the SPA's bytes, with its renderer header
  // (center-site.spec.ts's rule for a site path of a center without the page)
  const r = await request.get(`${site.center.url}/learn/${slug}`);
  expect(r.headers()[RENDERER]).toBe('site');
  expect(Buffer.from(await r.body()).equals(index)).toBe(true);
  expect(await (await request.get(`${site.center.url}/sitemap.xml`)).text()).not.toContain('/learn');
  // the platform's own setting back as the test found it (afterAll), and the course stays (a throw-away center)
  expect((await getPlatformSetting<LearningPlatformSetting>(owner, 'learning')).tenantIds).toContain(site.center.tenantId);
});
