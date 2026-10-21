/**
 * p9-int (L-Q; docs/CONTRACTS.md «Phase 9 — integration», the OFF invariant D25) — a center the platform does NOT list for
 * «التعلّم», through the front door in center_site mode, the way a center of R1 is: its portal listed and on, its website
 * published. Nothing of «التعلّم» anywhere:
 *  - the staff app: no «التعلّم» in the menu, `/learning` goes home, the boot has no `learning`, every `/api/learning/*`
 *    answers 404 learn_disabled;
 *  - the portal: its config has no `learning`, `/portal/learn` goes to the portal (no learner area), no «الدخول بكود
 *    الطالب»;
 *  - the website: no «التعلّم الإلكتروني» in the header, `/learn` is the SPA's index.html (ecms-site's fail-open), `/en/learn`
 *    the center's 404 as before, the sitemap has no `/learn`;
 *  - 0 console errors.
 *
 *   ECMS_CENTER=center_site E2E_PLATFORM_DB=… ECMS_DOOR_PORT=… bash e2e/helpers/stack.sh up
 *   npx playwright test --project=front-door e2e/learning-off.spec.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { API, LEARNING_PATHS, LEARN_TID, PORTAL_PROCESSOR_NOTICE, type LearningPlatformSetting, type PortalPlatformSetting } from '@ecms/shared';
import { freshPage, getPlatformSetting, ownerApi, setPlatformSetting, signIn, type Api, type Watch } from './helpers/door.js';
import { CENTER_SITE_DOOR_HINT, buildCenterSite, centerSiteDoor, publishSite, type CenterSite } from './helpers/center-site.js';

test.describe.configure({ mode: 'serial' });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let owner: Api;
let site: CenterSite;
let portalBefore: PortalPlatformSetting | null = null;
const watches: Watch[] = [];

test.beforeAll(async () => {
  test.setTimeout(5 * 60_000);
  test.skip(!(await centerSiteDoor()), CENTER_SITE_DOOR_HINT);
  owner = await ownerApi();
  site = await buildCenterSite(owner, { rich: false, english: true, nameAr: 'مركز النور التعليمي', nameEn: 'Al Nour Learning Center' });
  const tenantId = site.center.tenantId;
  // never listed for learning (whatever else the platform lists)
  expect((await getPlatformSetting<LearningPlatformSetting>(owner, 'learning')).tenantIds).not.toContain(tenantId);
  portalBefore = await setPlatformSetting<PortalPlatformSetting>(owner, 'portal', (v) => ({ ...v, tenantIds: [...new Set([...v.tenantIds, tenantId])] }));
  await site.api.post(API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version });
  await site.api.put(API.portalAdmin.settings, { enabled: true });
  await publishSite(site.api);
});

test.afterAll(async () => {
  if (owner && portalBefore) await setPlatformSetting<PortalPlatformSetting>(owner, 'portal', () => portalBefore!).catch(() => undefined);
  for (const w of watches) expect(w.errors, 'console errors').toEqual([]);
});

test('the staff app: no «التعلّم» in the menu, /learning goes home, no learning in the boot, the API 404 learn_disabled', async ({ browser }) => {
  const { ctx, page, w } = await freshPage(browser, { viewport: { width: 1440, height: 900 } });
  watches.push(w);
  // the published site owns `/`: the staff app is under /admin (center_site)
  const auth = await signIn(page, `${site.center.url}/admin`, site.center.ownerPhone, site.center.ownerPassword);
  const bearer = { authorization: `Bearer ${auth.accessToken}` };
  await expect(page.getByTestId('shell-sidebar')).toBeVisible();
  await expect(page.getByTestId('nav-learning')).toHaveCount(0);
  const boot = await (await page.request.get(`${site.center.url}/api/boot`, { headers: bearer })).json() as Record<string, unknown>;
  expect(Object.keys(boot)).not.toContain('learning');
  await page.goto(`${site.center.url}/admin/learning`);
  await expect(page.getByTestId('shell-sidebar')).toBeVisible();
  await expect(page).not.toHaveURL(/\/learning/);
  await expect(page.getByTestId('nav-learning')).toHaveCount(0);
  for (const path of [LEARNING_PATHS.settings, LEARNING_PATHS.courses, LEARNING_PATHS.quizzes]) {
    const r = await page.request.get(`${site.center.url}${path}`, { headers: bearer });
    expect(r.status(), path).toBe(404);
    expect((await r.json() as { code?: string }).code, path).toBe('learn_disabled');
  }
  await ctx.close();
});

test('the portal: no `learning` in its config, /portal/learn goes to the portal, no code sign-in', async ({ browser }) => {
  const { ctx, page, w } = await freshPage(browser, { viewport: { width: 390, height: 844 } });
  watches.push(w);
  const cfg = await (await page.request.get(`${site.center.url}/api/portal/auth/config`)).json() as Record<string, unknown>;
  expect(Object.keys(cfg)).not.toContain('learning');
  await page.goto(`${site.center.url}/portal/learn`);
  await expect(page).toHaveURL(/\/portal(\/login)?([?#].*)?$/);
  await expect(page.getByTestId(LEARN_TID.codeLogin.open)).toHaveCount(0);
  await ctx.close();
});

test('the website: no «التعلّم الإلكتروني» link, /learn is the SPA\'s index.html, no /learn in the sitemap', async ({ request }) => {
  const home = await (await request.get(`${site.center.url}/`)).text();
  expect(home).not.toContain('التعلّم الإلكتروني');
  expect(home).not.toMatch(/href="\/learn/);
  const index = readFileSync(resolve(ROOT, 'apps/web/dist/web/browser/index.html'));
  for (const path of ['/learn', '/learn/any-course']) {
    const r = await request.get(`${site.center.url}${path}`);
    expect(r.status(), path).toBe(200);
    expect(Buffer.from(await r.body()).equals(index), path).toBe(true);
  }
  // `/en/learn` is an English page the site does not have — its 404, exactly as before Phase 9 (`/en/*` are site paths)
  expect((await request.get(`${site.center.url}/en/learn`)).status()).toBe(404);
  expect(await (await request.get(`${site.center.url}/sitemap.xml`)).text()).not.toContain('/learn');
});
