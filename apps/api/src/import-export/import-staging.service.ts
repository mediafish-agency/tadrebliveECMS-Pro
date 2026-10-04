import { Injectable } from '@nestjs/common';
import type { ImportUploadResponse, ModelDef } from '@ecms/shared';
import { IMPORT_LIMITS, suggestMapping } from '@ecms/shared';
import { assertCan, currentTenant, currentUser, tdb } from '../core/tenancy/tenant-context.js';
import { Semaphore } from '../registry/export/semaphore.js';
import { importableModel, loadJob } from './import-access.js';
import { importHttpError } from './import-messages.js';
import { cellToText } from './parse/cell.js';
import { readCsv } from './parse/csv-reader.js';
import type { ParsedSheet, SourceKind } from './parse/parsed-sheet.js';
import { looksLikeXlsx, readXlsx } from './parse/xlsx-reader.js';
import { type ImportJobMeta, ImportStore } from './store/import-store.js';
import { applyTemplate, findMatchingTemplate, listTemplates } from './store/template-repo.js';

/** What the controller hands over from multer (memory storage). */
export interface UploadedFileLike {
  buffer: Buffer;
  originalname: string;
  size: number;
  mimetype?: string;
}

const SAMPLE_ROWS = 5;
/** Parses allowed to wait for the parse slot; more get 429 (each waiting upload holds its file in memory). */
const PARSE_QUEUE_MAX = 4;

/**
 * busboy decodes multipart file names as latin1, so UTF-8 (Arabic) names arrive as mojibake.
 * Re-decode only when the name is pure latin1 with high bytes and those bytes are valid UTF-8.
 */
export function decodeUploadName(name: string): string {
  if (!/[\u0080-ÿ]/.test(name) || /[^\u0000-ÿ]/.test(name)) return name;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1'));
  } catch {
    return name;
  }
}

function detectKind(file: UploadedFileLike, name: string): SourceKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'xlsx' || ext === 'xlsm') {
    if (!looksLikeXlsx(file.buffer)) throw importHttpError.unreadableFile();
    return 'xlsx';
  }
  if (ext === 'csv' || ext === 'txt' || ext === 'tsv') return 'csv';
  if (looksLikeXlsx(file.buffer)) return 'xlsx';
  throw importHttpError.unsupportedFile();
}

/** Upload → parse → stage as NDJSON → suggest a mapping (saved template first). */
@Injectable()
export class ImportStagingService {
  /**
   * One parse at a time per process: parsing is bounded (see SheetCollector / XLSX_LIMITS) but a full sheet is
   * still tens of MB of work, and the production VPS has 1 GB of RAM for every center.
   */
  private readonly parseGate = new Semaphore(1);

  constructor(private readonly store: ImportStore) {}

  async upload(modelName: string, file: UploadedFileLike | undefined, opts: { sheet?: string; headerRow?: number }): Promise<ImportUploadResponse> {
    const model = importableModel(modelName);
    assertCan(`${model.name}:import`);
    if (!file || !file.buffer?.length) throw importHttpError.fileRequired();
    if (file.size > IMPORT_LIMITS.maxBytes) throw importHttpError.fileTooLarge();
    const fileName = decodeUploadName(file.originalname || 'import.xlsx');
    const kind = detectKind(file, fileName);
    const headerRow = opts.headerRow ?? 1;
    const parsed = await this.parse(kind, file.buffer, opts.sheet, headerRow);

    const tenant = currentTenant();
    const jobId = await this.store.create(tenant.slug, file.buffer, kind);
    const meta: ImportJobMeta = {
      jobId,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      userId: currentUser().id,
      model: model.name,
      fileName,
      kind,
      sheets: parsed.sheets,
      sheet: parsed.sheet,
      headerRow: parsed.headerRow,
      headers: parsed.headers,
      rowCount: parsed.rows.length,
      createdAt: new Date().toISOString(),
      committedAt: null,
    };
    try {
      await this.store.writeRows(tenant.slug, jobId, parsed);
      await this.store.saveMeta(meta);
    } catch (e) {
      await this.store.remove(tenant.slug, jobId);
      throw e;
    }
    return this.describe(model, meta, parsed);
  }

  /** Re-parse the staged source with another sheet / header row. */
  async changeSheet(jobId: string, sheet: string | undefined, headerRow: number): Promise<ImportUploadResponse> {
    const { meta, model } = await loadJob(this.store, jobId);
    if (meta.committedAt) throw importHttpError.alreadyCommitted();
    const parsed = await this.parse(meta.kind, await this.store.source(meta), sheet ?? meta.sheet, headerRow);
    const next: ImportJobMeta = { ...meta, sheets: parsed.sheets, sheet: parsed.sheet, headerRow: parsed.headerRow, headers: parsed.headers, rowCount: parsed.rows.length };
    await this.store.writeRows(meta.tenantSlug, jobId, parsed);
    await this.store.saveErrors(next, []);
    await this.store.saveMeta(next);
    return this.describe(model, next, parsed);
  }

  private parse(kind: SourceKind, buffer: Buffer, sheet: string | undefined, headerRow: number): Promise<ParsedSheet> {
    if (this.parseGate.queued >= PARSE_QUEUE_MAX) throw importHttpError.serverBusy();
    return this.parseGate.run(() => (kind === 'xlsx' ? readXlsx(buffer, sheet, headerRow) : readCsv(buffer, headerRow)));
  }

  private async describe(model: ModelDef, meta: ImportJobMeta, parsed: ParsedSheet): Promise<ImportUploadResponse> {
    const templates = await listTemplates(tdb(), model.name);
    const matched = findMatchingTemplate(templates, parsed.headers);
    const samples = parsed.rows.slice(0, SAMPLE_ROWS);
    return {
      jobId: meta.jobId,
      model: model.name,
      fileName: meta.fileName,
      sheets: parsed.sheets,
      sheet: parsed.sheet,
      headerRow: parsed.headerRow,
      rowCount: parsed.rows.length,
      columns: parsed.headers.map((header, index) => ({ index, header, samples: samples.map((r) => cellToText(r.cells[index] ?? null)) })),
      suggested: matched ? applyTemplate(model, parsed.headers, matched) : suggestMapping(model, parsed.headers),
      templates: templates.map((t) => ({ id: t.id, name: t.name })),
      matchedTemplateId: matched?.id ?? null,
    };
  }
}
