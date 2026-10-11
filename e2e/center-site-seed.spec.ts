/**
 * Q3: published center websites for the tools that run outside Playwright (docs/QA.md §6): the crawl load test
 * (e2e/center-site-crawl.mjs) and the Lighthouse / axe / visual scripts' `--centers` targets. Builds
 * `E2E_CENTER_SITE_SEED` centers (default 3; 0 = off, the default inside `npm run e2e:door`) through the real API
 * (helpers/center-site.ts: catalog, profiles, every page published in Arabic and English), one per theme in order, and
 * writes `.tmp/qa/center-sites.json` (`{door, centers: [{slug, url, tenantId, theme, paths: {ar, en}, …}]}`).
 *
 *   E2E_CENTER_SITE_SEED=3 npx playwright test --project=front-door e2e/center-site-seed.spec.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import { DOOR, ownerApi } from './helpers/door.js';
import { THEMES, buildCenterSite, sitePaths } from './helpers/center-site.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = Number(process.env['E2E_CENTER_SITE_SEED'] ?? 0);
export const MANIFEST = resolve(ROOT, '.tmp/qa/center-sites.json');

test('published center websites for the crawl and the budgets', async () => {
  test.skip(!COUNT, 'E2E_CENTER_SITE_SEED=<n> builds the centers');
  test.setTimeout(COUNT * 90_000);
  const owner = await ownerApi();
  const centers = [];
  for (let i = 0; i < COUNT; i++) {
    const theme = THEMES[i % THEMES.length]!;
    const site = await buildCenterSite(owner, { theme, nameAr: ['مركز المستقبل التعليمي', 'مركز النور للدروس', 'أكاديمية الرواد', 'مركز التفوق'][i % 4]!,
      nameEn: ['Al-Mostaqbal Learning Center', 'Al-Nour Tutoring Center', 'Al-Rowad Academy', 'Al-Tafawok Center'][i % 4]! });
    centers.push({
      slug: site.center.slug, url: site.center.url, tenantId: site.center.tenantId, theme,
      owner: { phone: site.center.ownerPhone, password: site.center.ownerPassword },
      paths: { ar: sitePaths(site, 'ar'), en: sitePaths(site, 'en') },
      course: site.courses[0], teacher: site.teachers[0],
    });
    await site.api.dispose();
  }
  mkdirSync(dirname(MANIFEST), { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify({ door: DOOR.url, at: new Date().toISOString(), centers }, null, 2));
  console.log(`${centers.length} center sites → ${MANIFEST}`);
});
