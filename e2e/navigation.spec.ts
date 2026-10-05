/**
 * The side menu on Taiga Navigation (apps/web/src/app/core/layout/sidebar.ts), on a fresh center:
 * - the current page's accordion group is open on load; a group the user opens or closes keeps that after a reload;
 * - the footer's Collapse item makes it an icon rail whose groups open as hover sub-menus (a row there navigates);
 * - Favorites: pin the plain students list and a filtered one (two labels: title + facet chips), open one from the
 *   menu, unpin (page toggle and the row's ×);
 * - no count badges while NAV_BADGES is empty (the notifications store comes later);
 * - phones (390×844): the drawer is inert while closed, focus lands on the current page's row, Escape returns it to the
 *   menu toggle, a row closes the drawer.
 * Fails on any console error.
 *   E2E_PLATFORM_URL=… E2E_BASE_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/navigation.spec.ts
 */
import { expect, test, type Page, type Response } from '@playwright/test';
import { API, TID, type UserSettingsPatch } from '@ecms/shared';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { ListPage } from './helpers/list.js';
import { navItem, setNavGroup } from './helpers/nav.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { pathIs } from './helpers/ui.js';

/** Collects every console error and page error (the test expects none). */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return errors;
}

/** The next PATCH /api/settings/me whose body passes `match` (the menu saves its state there). */
function settingsSaved(page: Page, match: (body: UserSettingsPatch) => boolean): Promise<Response> {
  return page.waitForResponse((r) => {
    if (r.request().method() !== 'PATCH' || !pathIs(r.url(), API.settings.me)) return false;
    return match(JSON.parse(r.request().postData() ?? '{}') as UserSettingsPatch);
  });
}

/** The facets a list URL carries in `q` (base64url UTF-8 JSON). */
function facetsOf(url: string): unknown {
  const q = new URL(url).searchParams.get('q');
  return q ? JSON.parse(Buffer.from(q, 'base64url').toString('utf8')) : null;
}

async function expectSaved(saved: Promise<Response>): Promise<void> {
  const res = await saved;
  expect(res.ok(), `PATCH settings/me: HTTP ${res.status()} ${await res.text()}`).toBe(true);
}

test('side menu: accordion, rail sub-menus, Favorites, phone drawer', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(4 * 60_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  const center = await test.step('platform admin creates a center; its owner signs in', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    const c = await createCenter(page, ENV.platformUrl, uniqueCenter());
    await loginAs(page, c.url, c.ownerPhone, c.ownerPassword);
    return c;
  });
  const aside = page.getByTestId(TID.shell.sidebar);

  await test.step('the current page group is open on load, its row is the current page', async () => {
    await page.goto(`${center.url}/m/payment`);
    await expect(page.getByTestId(TID.shell.navGroup('finance'))).toHaveAttribute('aria-expanded', 'true');
    const row = page.getByTestId(TID.shell.nav('payment'));
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('aria-current', 'page');
    await expect(aside.locator('[aria-current="page"]')).toHaveCount(1);
    for (const other of ['students', 'groups', 'master', 'admin']) {
      await expect(page.getByTestId(TID.shell.navGroup(other))).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(page.getByTestId(TID.shell.nav('teacher'))).toBeHidden(); // a closed group keeps its rows, hidden
  });

  await test.step('a group the user opens (or closes) stays so after a reload', async () => {
    let saved = settingsSaved(page, (b) => b.nav?.open?.['master'] === true);
    await setNavGroup(page, 'master', true);
    await expect(page.getByTestId(TID.shell.nav('teacher'))).toBeVisible();
    await expectSaved(saved);
    await page.reload();
    await expect(page.getByTestId(TID.shell.navGroup('master'))).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId(TID.shell.navGroup('finance'))).toHaveAttribute('aria-expanded', 'true'); // the page's

    saved = settingsSaved(page, (b) => b.nav?.open?.['master'] === false);
    await setNavGroup(page, 'master', false);
    await expectSaved(saved);
    await page.reload();
    await expect(page.getByTestId(TID.shell.navGroup('master'))).toHaveAttribute('aria-expanded', 'false');
    // a row of another group: navItem opens its group first
    await (await navItem(page, 'subject')).click();
    await expect(page).toHaveURL(/\/m\/subject(\?|$)/);
    await expect(page.getByTestId(TID.shell.nav('subject'))).toHaveAttribute('aria-current', 'page');
  });

  await test.step('Collapse makes an icon rail; a group opens as a hover sub-menu whose rows navigate', async () => {
    const collapse = page.getByTestId(TID.shell.navCollapse);
    let saved = settingsSaved(page, (b) => b.sidebarCollapsed === true);
    await collapse.click();
    await expectSaved(saved);
    await expect(aside).not.toHaveClass(/(^|\s)_expanded(\s|$)/);
    await expect.poll(async () => (await aside.boundingBox())?.width ?? 0).toBeLessThan(80);

    // the rail's copy of «الطلاب» (the hidden accordion copy stays in the DOM)
    const head = page.getByTestId(TID.shell.navGroup('students'));
    await head.hover();
    const sub = page.getByTestId(TID.shell.nav('student')).filter({ visible: true });
    await expect(sub).toHaveCount(1);
    await expect(page.getByRole('listbox').filter({ has: sub })).toContainText(/الطلاب|Students/);
    await sub.click();
    await expect(page).toHaveURL(/\/m\/student(\?|$)/);
    await expect(head).toHaveClass(/(^|\s)has-active(\s|$)/); // the rail head carries the current page's notch

    saved = settingsSaved(page, (b) => b.sidebarCollapsed === false);
    await collapse.click();
    await expectSaved(saved);
    await expect(aside).toHaveClass(/(^|\s)_expanded(\s|$)/);
  });

  await test.step('pin the plain and a filtered students list: two pins, two labels; open one from Favorites; unpin', async () => {
    const list = new ListPage(page, center.url, 'student');
    const toggle = page.getByTestId(TID.pin.toggle);
    await list.open();
    // the plain list still carries its default facets (?q=, e.g. «مستمر»): the pin is named after them
    await expect(page).toHaveURL(/[?&]q=/);
    const defaults = (await list.facets.locator('.chip-text').allTextContents()).map((t) => t.trim());
    const plainLabel = defaults.length ? `الطلاب · ${defaults.join('، ')}` : 'الطلاب';
    const filteredLabel = `${defaults.length ? plainLabel + '، ' : 'الطلاب · '}أحمد`;
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    let saved = settingsSaved(page, (b) => b.nav?.pins?.length === 1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expectSaved(saved);

    await list.search('أحمد');
    // the list writes its search into ?q= (replaceUrl) once the results are in
    await expect.poll(() => JSON.stringify(facetsOf(page.url()))).toContain('أحمد');
    const pinnedUrl = new URL(page.url());
    await expect(toggle).toHaveAttribute('aria-pressed', 'false'); // another page
    saved = settingsSaved(page, (b) => b.nav?.pins?.length === 2);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expectSaved(saved);

    await setNavGroup(page, TID.shell.navFavorites, true);
    await expect(page.getByTestId(TID.shell.navPin(0))).toHaveText(plainLabel);
    await expect(page.getByTestId(TID.shell.navPin(1))).toHaveText(filteredLabel);
    expect(plainLabel).not.toBe(filteredLabel);

    await page.goto(`${center.url}/m/group`);
    await (await navItem(page, 'pin-1', TID.shell.navPin(1))).click();
    // the same filters (the list re-encodes `q` with its own key order): still the same pin
    await expect(page).toHaveURL(/\/m\/student\?q=/);
    await expect.poll(() => facetsOf(page.url())).toEqual(facetsOf(pinnedUrl.toString()));
    await expect(list.facets.filter({ hasText: 'أحمد' })).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // pinning it again is not possible: the toggle unpins it
    saved = settingsSaved(page, (b) => b.nav?.pins?.length === 1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(saved);
    await expect(page.getByTestId(TID.shell.navPin(1))).toHaveCount(0);
    await expect(page.getByTestId(TID.shell.navPin(0))).toHaveText(plainLabel);

    // the row's × removes a pin too
    await page.getByTestId(TID.shell.navPin(0)).hover();
    saved = settingsSaved(page, (b) => b.nav?.pins?.length === 0);
    await aside.getByRole('button', { name: /إزالة من المفضلة|Remove from favorites/ }).click();
    await expectSaved(saved);
    await expect(page.getByTestId(TID.shell.navPin(0))).toHaveCount(0);
    await expect(page.getByTestId(TID.shell.navFavorites).locator('xpath=ancestor::tui-aside-group')).toContainText(/لا توجد صفحات مثبتة|No pinned pages/);
  });

  await test.step('no count badges while NAV_BADGES is empty', async () => {
    await expect(page.locator('[data-testid^="nav-badge-"]')).toHaveCount(0);
  });

  await test.step('phone: inert drawer, focus in on open, Escape back to the toggle, a row closes it', async () => {
    await page.goto(`${center.url}/m/payment`);
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = page.getByTestId('shell-menu-toggle');
    await expect(aside).toHaveAttribute('inert', '');
    await expect(aside).toHaveAttribute('aria-hidden', 'true');
    await expect(aside).toBeHidden();
    await expect(page.getByTestId(TID.shell.navCollapse)).toHaveCount(0); // desktop only

    await toggle.click();
    await expect(aside).not.toHaveAttribute('inert');
    await expect(aside).toBeVisible();
    await expect(page.getByTestId(TID.shell.nav('payment'))).toBeFocused();
    const rowBox = await page.getByTestId(TID.shell.nav('payment')).boundingBox();
    expect(rowBox?.height ?? 0, '44px touch targets').toBeGreaterThanOrEqual(44);

    await page.keyboard.press('Escape');
    await expect(aside).toHaveAttribute('inert', '');
    await expect(toggle).toBeFocused();

    await toggle.click();
    await (await navItem(page, 'group')).click();
    await expect(page).toHaveURL(/\/m\/group(\?|$)/);
    await expect(aside).toHaveAttribute('inert', '');
    await expect(aside).toBeHidden();
  });

  expect(errors, 'console errors').toEqual([]);
});
