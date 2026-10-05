/** The side menu (Taiga Navigation aside, apps/web/src/app/core/layout/sidebar.ts). */
import { expect, type Locator, type Page } from '@playwright/test';
import { TID } from '@ecms/shared';

/**
 * The visible side-menu row `nav-<key>` (or another test id of a menu row, e.g. TID.platform.newCenter).
 * Use it instead of `page.getByTestId(TID.shell.nav(key))`: a row of a closed accordion group stays in the DOM
 * (hidden), and the icon rail's hover sub-menu renders a second copy of its group's rows. When the row is not shown,
 * this opens its group first (a click on the expanded menu, a hover on the rail) and returns the copy that shows.
 */
export async function navItem(page: Page, key: string, testId: string = TID.shell.nav(key)): Promise<Locator> {
  const shown = page.getByTestId(testId).filter({ visible: true }).first();
  const aside = page.getByTestId(TID.shell.sidebar);
  await expect(aside.getByTestId(testId).first(), `menu row ${testId}`).toBeAttached();
  if (await shown.isVisible()) return shown;

  const group = aside.locator('tui-aside-group').filter({ has: page.getByTestId(testId) });
  if (await group.count()) {
    const head = group.locator('[tuiAsideItem][tuiChevron]').first();
    const expanded = await aside.evaluate((el) => el.classList.contains('_expanded'));
    if (expanded) await head.click();
    else await head.hover();
  }
  await expect(shown).toBeVisible();
  return shown;
}

/**
 * Opens (or closes) an accordion group of the expanded side menu — a menu section by key, or Favorites
 * (TID.shell.navFavorites) — and waits for its aria-expanded.
 */
export async function setNavGroup(page: Page, group: string, open: boolean): Promise<Locator> {
  const head = page.getByTestId(group === TID.shell.navFavorites ? group : TID.shell.navGroup(group));
  await expect(head).toHaveAttribute('aria-expanded', /true|false/);
  if ((await head.getAttribute('aria-expanded')) !== String(open)) await head.click();
  await expect(head).toHaveAttribute('aria-expanded', String(open));
  return head;
}
