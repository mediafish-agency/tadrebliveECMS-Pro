/**
 * Page object for registry-driven forms (F2 generic form, F3 overrides): every field is wrapped in
 * `TID.form.field(name)`, and the right interaction is chosen from the field type in the registry.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { API, TID, getModelDef, type FieldDef } from '@ecms/shared';
import { fillIn, selectOption } from './ui.js';

/** `YYYY-MM-DD` → the `dd/MM/yyyy` the date inputs parse. */
export const toDmy = (iso: string): string => iso.split('-').reverse().join('/');

export class FormPage {
  constructor(
    readonly page: Page,
    readonly baseUrl: string,
    readonly model: string,
  ) {}

  async openNew(): Promise<void> {
    await this.page.goto(`${this.baseUrl}/m/${this.model}/new`);
    await expect(this.page.getByTestId(TID.form.root)).toBeVisible();
  }

  async open(id: number): Promise<void> {
    await this.page.goto(`${this.baseUrl}/m/${this.model}/${id}`);
    await expect(this.page.getByTestId(TID.form.root)).toBeVisible();
  }

  field(name: string): Locator {
    return this.page.getByTestId(TID.form.field(name));
  }

  /**
   * Sets a field like a user would:
   *  - selection: option key (e.g. 'mr') or its Arabic label;
   *  - many2one: text typed into the autocomplete, then the first suggestion (must contain the text);
   *  - date: ISO `YYYY-MM-DD`, typed as dd/MM/yyyy;
   *  - everything else: typed as-is.
   */
  async set(name: string, value: string | number | boolean): Promise<void> {
    const def = this.def(name);
    const box = this.field(name);
    await expect(box).toBeVisible();
    switch (def.type) {
      case 'selection': {
        const label = def.options?.find((o) => o.value === value)?.label.ar ?? String(value);
        await selectOption(this.page, box, label);
        break;
      }
      case 'many2one':
        await this.pickRelation(box, String(value));
        break;
      case 'date':
        await fillIn(box, toDmy(String(value)));
        break;
      case 'bool': {
        const toggle = box.getByRole('checkbox').or(box.getByRole('switch')).first();
        await toggle.setChecked(Boolean(value));
        break;
      }
      default:
        await fillIn(box, String(value));
    }
  }

  async setAll(values: Record<string, string | number | boolean>): Promise<void> {
    for (const [name, value] of Object.entries(values)) await this.set(name, value);
  }

  /** Saves (POST for new records, PATCH otherwise) and returns the record id. */
  async save(): Promise<number> {
    const collection = API.m(this.model);
    const saved = this.page.waitForResponse((r) => {
      const path = new URL(r.url()).pathname;
      const method = r.request().method();
      return (method === 'POST' && path === collection) || (method === 'PATCH' && path.startsWith(collection) && /^\/\d+$/.test(path.slice(collection.length)));
    });
    await this.page.getByTestId(TID.form.save).click();
    const res = await saved;
    expect(res.ok(), `save ${this.model}: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    await this.page.waitForURL(new RegExp(`/m/${this.model}/\\d+`));
    return Number(new URL(this.page.url()).pathname.split('/').pop());
  }

  private async pickRelation(box: Locator, text: string): Promise<void> {
    const input = box.getByRole('combobox').or(box.locator('input')).first();
    await input.fill(text);
    const first = this.page.getByTestId(TID.m2o.option(0));
    await expect(first).toContainText(text);
    await first.click();
  }

  private def(name: string): FieldDef {
    const def = getModelDef(this.model)?.fields[name];
    if (!def) throw new Error(`${this.model}.${name} is not in the registry`);
    return def;
  }
}
