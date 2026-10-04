/** Page object for the generic Odoo-like list (F2): control panel + table at /m/:model. */
import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { TID, getModelDef } from '@ecms/shared';
import { allByTid, readCount, tidPrefix } from './ui.js';

export class ListPage {
  constructor(
    readonly page: Page,
    readonly baseUrl: string,
    readonly model: string,
  ) {}

  /** Field label shown in suggestions/facets («اسم الطالب»), from the registry. */
  label(field: string, lang: 'ar' | 'en' = 'ar'): string {
    const f = getModelDef(this.model)?.fields[field];
    if (!f) throw new Error(`${this.model}.${field} is not in the registry`);
    return f.label[lang];
  }

  async open(): Promise<void> {
    await this.page.goto(`${this.baseUrl}/m/${this.model}`);
    await this.waitForResults();
  }

  /** Table or empty state rendered (i.e. the search request has completed). */
  async waitForResults(): Promise<void> {
    await expect(this.page.getByTestId(TID.list.table).or(this.page.getByTestId(TID.list.empty)).first()).toBeVisible();
  }

  get facets(): Locator {
    return allByTid(this.page, TID.cp.facet, [tidPrefix(TID.cp.facetRemove)]);
  }

  get rows(): Locator {
    return allByTid(this.page, TID.list.row);
  }

  get groups(): Locator {
    return allByTid(this.page, TID.list.group);
  }

  /**
   * Types into the search box and picks the «دوّر في <field> على: …» suggestion for `field`
   * (or the first suggestion when `field` is omitted, like pressing Enter).
   */
  async search(text: string, field?: string): Promise<void> {
    const box = this.page.getByTestId(TID.cp.search);
    await box.fill(text);
    const suggestions = allByTid(this.page, TID.cp.suggestion);
    await expect(suggestions.first()).toBeVisible();
    if (field) {
      // the UI language is the signed-in user's saved preference: accept the label in either language
      const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const either = new RegExp(`${esc(this.label(field, 'ar'))}|${esc(this.label(field, 'en'))}`);
      await suggestions.filter({ hasText: either }).first().click();
    } else {
      await box.press('Enter');
    }
    await expect(this.facets.filter({ hasText: text })).toHaveCount(1);
    await this.waitForResults();
  }

  async toggleFilter(key: string): Promise<void> {
    await this.openPanel();
    await this.page.getByTestId(TID.cp.filter(key)).click();
    await this.closePanel();
  }

  async groupBy(field: string): Promise<void> {
    await this.openPanel();
    await this.page.getByTestId(TID.cp.groupBy(field)).click();
    await this.closePanel();
    await expect(this.groups.first()).toBeVisible();
  }

  /** Total number of matching records (the «/ 230» part of the pager or the total badge). */
  async total(): Promise<number> {
    const total = this.page.getByTestId(TID.list.total).or(this.page.getByTestId(TID.cp.pager)).first();
    await expect(total).toBeVisible();
    return readCount(total);
  }

  async expectTotal(expected: number): Promise<void> {
    await expect.poll(() => this.total(), { message: `${this.model} list total` }).toBe(expected);
  }

  /** Opens a record by clicking a plain cell of its row (the row's center may be a WhatsApp link or a checkbox). */
  async openRow(index: number): Promise<number> {
    const interactive = this.page.locator('a, button, input, [role=checkbox]');
    await this.rows.nth(index).locator('td').filter({ hasNot: interactive }).first().click();
    await this.page.waitForURL(new RegExp(`/m/${this.model}/\\d+`));
    await expect(this.page.getByTestId(TID.form.root)).toBeVisible();
    return Number(new URL(this.page.url()).pathname.split('/').pop());
  }

  /** Export dialog (F3) from the control-panel actions menu; resolves with the downloaded file. */
  async exportXlsx(): Promise<Download> {
    const exportItem = this.page.getByTestId(TID.cp.export);
    if (!(await exportItem.isVisible())) await this.page.getByTestId(TID.cp.actions).click();
    await exportItem.click();
    await expect(this.page.getByTestId(TID.export.dialog)).toBeVisible();
    const download = this.page.waitForEvent('download');
    await this.page.getByTestId(TID.export.submit).click();
    return download;
  }

  /** Any entry of the ▾ panel (Filters | Group by). */
  private get panelEntries(): Locator {
    return allByTid(this.page, TID.cp.filter).or(allByTid(this.page, TID.cp.groupBy));
  }

  /**
   * Opens the ▾ panel (a Taiga dropdown, or a bottom sheet on phones). The toggle's aria-expanded is the
   * source of truth: a panel that is still fading out after Escape is visible but about to be detached.
   */
  private async openPanel(): Promise<void> {
    const toggle = this.page.getByTestId(TID.cp.toggle);
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(this.panelEntries.first()).toBeVisible();
  }

  /** Escape closes the panel; wait until its leave animation has removed it from the DOM. */
  private async closePanel(): Promise<void> {
    await this.page.keyboard.press('Escape');
    await expect(this.page.getByTestId(TID.cp.toggle)).toHaveAttribute('aria-expanded', 'false');
    await expect(this.panelEntries).toHaveCount(0);
    await this.waitForResults();
  }
}
