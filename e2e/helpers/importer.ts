/** Page object for the import wizard (F3) at /m/:model/import: upload → mapping → dry run → commit. */
import { expect, type Page, type Response } from '@playwright/test';
import {
  API,
  TID,
  getModelDef,
  type ImportCommitResponse,
  type ImportUploadResponse,
  type ImportValidateResponse,
} from '@ecms/shared';
import { fillIn, readCount, selectOption } from './ui.js';

const isPost = (r: Response, test: (path: string) => boolean): boolean =>
  r.request().method() === 'POST' && test(new URL(r.url()).pathname);

export class ImportWizard {
  private jobId: string | null = null;

  constructor(
    readonly page: Page,
    readonly baseUrl: string,
    readonly model: string,
  ) {}

  async open(): Promise<void> {
    await this.page.goto(`${this.baseUrl}/m/${this.model}/import`);
    await expect(this.page.getByTestId(TID.import.file)).toBeAttached();
  }

  /** Uploads the workbook and waits for the mapping step; returns the server's parse result. */
  async upload(path: string): Promise<ImportUploadResponse> {
    const uploaded = this.page.waitForResponse((r) => isPost(r, (p) => p === API.importUpload(this.model)));
    const target = this.page.getByTestId(TID.import.file);
    const isFileInput = await target.evaluate((el) => el instanceof HTMLInputElement && el.type === 'file');
    await (isFileInput ? target : target.locator('input[type=file]')).setInputFiles(path);
    // some wizards upload on file selection, others behind an explicit button
    const button = this.page.getByTestId(TID.import.upload);
    if (await button.isVisible()) await button.click();

    const res = await uploaded;
    expect(res.ok(), `upload: HTTP ${res.status()}`).toBe(true);
    const body = (await res.json()) as ImportUploadResponse;
    this.jobId = body.jobId;
    await expect(this.page.getByTestId(TID.import.mappingRow(0))).toBeVisible();
    return body;
  }

  /** Maps file column `index` to a registry field, choosing it by its Arabic label in the field select. */
  async mapColumn(index: number, field: string): Promise<void> {
    const label = getModelDef(this.model)?.fields[field]?.label.ar;
    if (!label) throw new Error(`${this.model}.${field} is not in the registry`);
    await selectOption(this.page, this.page.getByTestId(TID.import.mappingSelect(index)), label);
    await expect(this.page.getByTestId(TID.import.mappingRow(index))).toContainText(label);
  }

  /**
   * «حفظ كقالب»: stores the current mapping under `name`. Supports both wizard designs:
   *  - a checkbox/switch + name field, saved together with the dry run / commit (ImportRunRequest.saveTemplate);
   *  - a button that reveals a name prompt (inline or dialog) and saves right away.
   * The caller verifies persistence through the API (import-template model).
   */
  async saveTemplateAs(name: string): Promise<void> {
    const trigger = this.page.getByTestId(TID.import.saveTemplate);
    const nameInput = this.page.getByTestId(TID.import.templateName);
    const toggle = trigger.getByRole('checkbox').or(trigger.getByRole('switch'));
    const isToggle =
      (await trigger.evaluate((el) => ['checkbox', 'switch'].includes(el.getAttribute('role') ?? '') || (el as HTMLInputElement).type === 'checkbox')) ||
      (await toggle.count()) > 0;

    if (isToggle) {
      await ((await toggle.count()) > 0 ? toggle.first() : trigger).check();
      await fillIn(nameInput, name);
      return;
    }
    if (!(await nameInput.isVisible())) await trigger.click();
    await fillIn(nameInput, name);
    const dialogSave = this.page.getByRole('dialog').getByRole('button', { name: /حفظ|Save/ });
    await ((await dialogSave.count()) > 0 ? dialogSave.first() : trigger).click();
  }

  /** Dry run: returns the server summary after the UI shows it. */
  async validate(): Promise<ImportValidateResponse> {
    const validated = this.page.waitForResponse((r) => isPost(r, (p) => this.jobId !== null && p === API.importValidate(this.jobId)));
    await this.page.getByTestId(TID.import.validate).click();
    const res = await validated;
    expect(res.ok(), `validate: HTTP ${res.status()}`).toBe(true);
    const body = (await res.json()) as ImportValidateResponse;
    await expect.poll(() => readCount(this.page.getByTestId(TID.import.validCount))).toBe(body.valid);
    await expect.poll(() => readCount(this.page.getByTestId(TID.import.invalidCount))).toBe(body.invalid);
    return body;
  }

  /** «استيراد السليم فقط»: commits the valid rows and skips the rest. */
  async commit(): Promise<ImportCommitResponse> {
    const committed = this.page.waitForResponse((r) => isPost(r, (p) => this.jobId !== null && p === API.importCommit(this.jobId)));
    await this.page.getByTestId(TID.import.commit).click();
    const res = await committed;
    expect(res.ok(), `commit: HTTP ${res.status()}`).toBe(true);
    const body = (await res.json()) as ImportCommitResponse;
    await expect(this.page.getByTestId(TID.import.done)).toBeVisible();
    await expect.poll(() => readCount(this.page.getByTestId(TID.import.createdCount))).toBe(body.created);
    return body;
  }
}
