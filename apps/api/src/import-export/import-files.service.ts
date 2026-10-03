import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { Lang } from '@ecms/shared';
import { IMPORT_LIMITS, tr } from '@ecms/shared';
import { assertCan, ctx, tdb } from '../core/tenancy/tenant-context.js';
import { getBinding } from '../registry/model-registry.js';
import { importableModel, loadJob } from './import-access.js';
import { importHttpError } from './import-messages.js';
import type { DataRow } from './parse/parsed-sheet.js';
import { ImportStore } from './store/import-store.js';
import { buildErrorWorkbook } from './xlsx/error-workbook.js';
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
  constructor(private readonly store: ImportStore) {}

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

  async errorFile(jobId: string, langParam: Lang | undefined): Promise<XlsxFile> {
    const { meta } = await loadJob(this.store, jobId);
    const errors = await this.store.errors(meta);
    if (errors.length === 0) throw importHttpError.noErrors();
    const wanted = new Set(errors.map((e) => e.row));
    const rows: DataRow[] = [];
    for await (const chunk of this.store.chunks(meta, IMPORT_LIMITS.batch)) for (const r of chunk) if (wanted.has(r.rowNo)) rows.push(r);
    const lang = langParam ?? ctx().lang ?? 'ar';
    const buffer = await buildErrorWorkbook(meta.headers, rows, errors, lang);
    const base = meta.fileName.replace(/\.[^.]+$/, '');
    return { buffer, fileName: `${base} - ${lang === 'ar' ? 'الأخطاء' : 'errors'}.xlsx` };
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
