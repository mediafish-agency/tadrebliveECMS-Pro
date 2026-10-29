/**
 * The student page's tab bar (/m/student/:id) with every tab a center can have — البيانات الأساسية، ولي الأمر، المجموعات،
 * الحضور، الدرجات، خطة الدفع والمدفوعات، المنصة، البوابة، التعلّم، الكتب — at 1280 × 800 with the side menu open, in
 * Arabic and English (owner report 2026-10-29: «التعلّم» was cut off at the bar's end, reachable only by a sideways
 * scroll whose scrollbar Taiga hides):
 *   1. every [role=tab] lies inside the bar's box and the bar never scrolls sideways (the tabs wrap to a second row,
 *      styles/_taiga.scss `.tabs-wrap`);
 *   2. the last tab, on the second row, opens with a click; the active underline is drawn under that tab (not at the
 *      bar's bottom edge under another row);
 *   3. ArrowRight moves the focus to the next tab;
 *   4. no console errors.
 * «البوابة» and «التعلّم»: the platform lists every center for the portal and learning (restored afterwards) and the
 * center switches its portal on; «المنصة» (the LMS integration) shows while its status says enabled — answered here.
 *   E2E_PLATFORM_URL=http://ecms.localhost:4300 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test --project=chromium e2e/student-tabs.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { API, TID, type LmsStatus, type PortalSettingsDto, type RecordData } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ownerApi, setPlatformSetting } from './helpers/door.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';

type CenterList = { allCenters: boolean; tenantIds: number[] };

const LMS_ON: LmsStatus = {
  configured: true, enabled: true, environment: 'test', instanceId: 1, instanceName: 'tadreb.live', paused: false, pausedReason: null,
  attention: 0, counts: {}, serverKeyReady: true,
};

/** Each tab's box against the bar's: the ones that stick out (or are scrolled out of it). */
async function outside(page: Page): Promise<{ tabs: number; out: string[]; scroll: string }> {
  return page.getByTestId(TID.student.tabs).evaluate((bar) => {
    const b = bar.getBoundingClientRect();
    const tabs = [...bar.querySelectorAll('[role=tab]')];
    const out = tabs.filter((t) => {
      const r = t.getBoundingClientRect();
      return r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5 || r.right > innerWidth;
    }).map((t) => t.textContent!.trim());
    return { tabs: tabs.length, out, scroll: bar.scrollWidth > bar.clientWidth + 1 ? `${bar.scrollWidth} > ${bar.clientWidth}` : '' };
  });
}

test('student page: every tab inside the bar at 1280 with the side menu open, the underline under the active tab, arrows', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(4 * 60_000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  await page.setViewportSize({ width: 1280, height: 800 });

  const platform = await ownerApi({ consoleOrigin: ENV.platformUrl, ownerEmail: ENV.platformEmail, ownerPassword: ENV.platformPassword });
  const portalBefore = await setPlatformSetting<CenterList>(platform, 'portal', (v) => ({ ...v, allCenters: true }));
  const learningBefore = await setPlatformSetting<CenterList>(platform, 'learning', (v) => ({ ...v, allCenters: true }));
  try {
    const center = await test.step('platform admin creates a center', async () => {
      await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
      return createCenter(page, ENV.platformUrl, uniqueCenter());
    });
    const owner = await test.step('the owner signs in', async () =>
      ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword)));

    const studentId = await test.step('the center switches its portal on; a student (API); the LMS integration answered as enabled', async () => {
      const portal = await owner.getJson<PortalSettingsDto>(API.portalAdmin.settings);
      await owner.post(API.portalAdmin.acceptNotice, { version: portal.processorNotice.current });
      await owner.put(API.portalAdmin.settings, { enabled: true });
      await page.route('**/api/lms/status', (r) => r.fulfill({ json: LMS_ON }));
      const grade = (await owner.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
      return (await owner.post<RecordData & { id: number }>(API.m('student'), { nameAr: 'عبد الرحمن محمد عبد العزيز', gradeId: grade.id })).id;
    });

    for (const lang of ['ar', 'en'] as const) {
      await test.step(`${lang}: all ten tabs inside the bar; the last one opens, its underline under it; ArrowRight`, async () => {
        await owner.patch(API.settings.me, { lang });
        await page.goto(`${center.url}/m/student/${studentId}`);
        await expect(page.locator('html')).toHaveAttribute('lang', lang === 'ar' ? 'ar-EG' : 'en');
        await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
        const bar = page.getByTestId(TID.student.tabs);
        const tabs = bar.getByRole('tab');
        await expect(tabs).toHaveCount(10);
        for (const id of [TID.lms.student.tab, TID.form.tab('portal'), TID.form.tab('learning'), TID.form.tab('books')]) {
          await expect(bar.getByTestId(id)).toBeVisible();
        }
        await expect.poll(() => outside(page)).toEqual({ tabs: 10, out: [], scroll: '' });

        // the last tab: a click opens it; the underline is that tab's own bottom edge (the bar's ::before is off)
        const last = tabs.last();
        await last.click();
        await expect(last).toHaveAttribute('aria-selected', 'true');
        const drawn = await last.evaluate((t) => ({
          underline: getComputedStyle(t).boxShadow,
          barLine: getComputedStyle(t.parentElement!, '::before').display,
          rowOfFirst: Math.round(t.parentElement!.querySelector('[role=tab]')!.getBoundingClientRect().top),
          row: Math.round(t.getBoundingClientRect().top),
        }));
        expect(drawn.underline).toMatch(/inset/);
        expect(drawn.barLine).toBe('none');
        expect(drawn.row, 'the ten tabs take two rows at 1280 with the menu open').toBeGreaterThan(drawn.rowOfFirst);
        await expect.poll(() => outside(page)).toEqual({ tabs: 10, out: [], scroll: '' });

        // the arrow keys: from the first tab to the next one
        await tabs.first().click();
        await tabs.first().focus();
        await page.keyboard.press('ArrowRight');
        await expect(tabs.nth(1)).toBeFocused();
      });
    }
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await setPlatformSetting<CenterList>(platform, 'portal', (v) => ({ ...v, allCenters: portalBefore.allCenters }));
    await setPlatformSetting<CenterList>(platform, 'learning', (v) => ({ ...v, allCenters: learningBefore.allCenters }));
  }
});
