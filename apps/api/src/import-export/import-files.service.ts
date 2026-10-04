import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import type { Lang } from '@ecms/shared';
import { IMPORT_LIMITS, tr } from '@ecms/shared';
import { assertCan, ctx, tdb } from '../core/tenancy/tenant-context.js';
import { ExportService } from '../registry/export.service.js';
import { getBinding } from '../registry/model-registry.js';
import { importableModel, loadJob } from './import-access.js';
import { importHttpError } from './import-messages.js';
import { ImportStore } from './store/import-store.js';
import { failingRows, writeErrorWorkbook } from './xlsx/error-workbook.js';
import { XLSX_MIME, attachmentDisposition } from './xlsx/styles.js';
import { buildTemplateWorkbook, templateFields } from './xlsx/template-workbook.js';

export interface XlsxFile {
  buffer: Buffer;
  fileName: string;
}

/** Max existing records offered in a many2one dropdown of the blank template. */
const RELATION_LIST_LIMIT = 300;

/** Downloadable workbooks: the blank import template and the per-job error file. */
@Injectable()
export class ImportFilesService {
  constructor(
    @Inject(ImportStore) private readonly store: ImportStore,
    @Inject(ExportService) private readonly exporter: ExportService,
  ) {}

  async template(modelName: string, langParam: Lang | undefined): Promise<XlsxFile> {
    const model = importableModel(modelName);
    assertCan(`${model.name}:read`);
    const lang = langParam ?? ctx().lang ?? 'ar';
    const relationValues = new Map<string, string[]>();
    for (const [key, f] of templateFields(model)) {
      if (f.type !== 'many2one' || !f.relation) continue;
      relationValues.set(key, await this.relationDisplayNames(f.relation.model, f.relation.display));
    }
    const buffer = await buildTemplateWorkbook(model, lang, relationValues);
    const suffix = lang === 'ar' ? 'قالب استيراد' : 'import template';
    return { buffer, fileName: `${tr(model.label.many, lang)} - ${suffix}.xlsx` };
  }

  /**
   * Stream the job's error file into `res`: the staged rows and the errors are read line by line and written as
   * they come (exceljs WorkbookWriter). It takes one of the export slots (shared with exports, so the 1 GB VPS
   * never builds more than two big files at once) and gives it back when done, failed or cancelled.
   */
  async errorFile(jobId: string, langParam: Lang | undefined, res: Response): Promise<void> {
    const { meta } = await loadJob(this.store, jobId);
    if (!(await this.store.hasErrors(meta))) throw importHttpError.noErrors();
    const lang = langParam ?? ctx().lang ?? 'ar';
    const base = meta.fileName.replace(/\.[^.]+$/, '');
    const fileName = `${base} - ${lang === 'ar' ? 'الأخطاء' : 'errors'}.xlsx`;
    await this.exporter.stream(res, async (sink) => {
      res.setHeader('Content-Type', XLSX_MIME);
      res.setHeader('Content-Disposition', attachmentDisposition(fileName));
      res.setHeader('Cache-Control', 'no-store');
      const failed = failingRows(this.store.chunks(meta, IMPORT_LIMITS.batch), this.store.errorChunks(meta, IMPORT_LIMITS.batch));
      await writeErrorWorkbook(sink, meta.headers, failed, lang);
    });
  }

  /** Active records' display names of a relation target (dropdown source). */
  private async relationDisplayNames(model: string, display: string): Promise<string[]> {
    const target = getBinding(model, 'tenant');
    const col = target?.allColumns[display];
    if (!target || !col) return [];
    const active = target.allColumns['active'];
    // grades & co. have a curated `sequence` (KG → 3rd secondary); otherwise alphabetical
    const order = target.allColumns['sequence'] ?? col;
    const q = tdb().select({ v: col }).from(target.table);
    const rows = await (active ? q.where(eq(active, true)) : q).orderBy(asc(order), asc(col)).limit(RELATION_LIST_LIMIT);
    return [...new Set(rows.map((r) => (r.v == null ? '' : String(r.v))).filter(Boolean))];
  }
}
