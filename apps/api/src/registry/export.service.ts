import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { cairoToday, tr, type ExportRequest, type Lang } from '@ecms/shared';
import { retainTenantPool } from '../db/tenant-pools.js';
import type { TenantDb } from '../db/types.js';
import { csvEscape, csvText, exportColumns, type CellValue, type ExportColumn } from './export/columns.js';
import { DownloadAborted, ResponseSink } from './export/response-sink.js';
import { Semaphore } from './export/semaphore.js';
import { sqlAnd } from './query/domain-compiler.js';
import { hiddenFields } from './query/field-access.js';
import { baseColumn, fieldDef, m2oColumnExpr } from './query/fields.js';
import { compileOrder } from './query/order.js';
import { readSelection, mapRecord, validateFields } from './query/read.js';
import { buildWhere, securityWhere } from './query/where.js';
import { matchingIds, selectRows } from './records.js';
import { openScope, type EngineScope } from './scope.js';

export const EXPORT_MAX_ROWS = 50_000;
export const EXPORT_CHUNK = 2_000;
/** Hard time budget of one export, queueing included: a slot can never be held forever (e.g. a stalled client). */
export const EXPORT_TIMEOUT_MS = 15 * 60_000;

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const KEY_SUFFIX = '__key';
const HEADER_FILL = 'FFE8EEF5';

/**
 * Streams xlsx (exceljs WorkbookWriter) or CSV (UTF-8 BOM) exports of any exportable model.
 * Ids are resolved once in the requested order (≤ 50k), then rows are fetched in chunks of 2000
 * by primary key and written as they arrive, so memory stays flat.
 * At most 2 exports run at once (process-wide). A slot is always given back: when the export ends, fails,
 * the client goes away (response 'close') or EXPORT_TIMEOUT_MS passes — see ResponseSink.
 */
@Injectable()
export class ExportService {
  private readonly gate = new Semaphore(2);
  private readonly log = new Logger('export');

  /** Exports holding / waiting for a slot (tests, metrics). */
  get load(): { running: number; queued: number } {
    return { running: this.gate.running, queued: this.gate.queued };
  }

  async export(model: string, req: ExportRequest, res: Response): Promise<void> {
    const s = openScope(model, 'export');
    const b = s.binding;
    const hidden = hiddenFields(b, s.user);
    const keys = validateFields(b, req.fields, hidden);
    if (req.keys && fieldDef(b, 'code') && !keys.includes('code')) keys.unshift('code');
    const columns = exportColumns(b, keys, req.lang, !!req.keys);
    const where = req.ids
      ? sqlAnd([sql`${baseColumn(b, 'id')} = any(${sql.param(req.ids)}::int[])`, securityWhere(b, s.env, s.user)])
      : buildWhere(b, s.env, s.user, req);
    const order = compileOrder(b, req.order, hidden);

    await this.stream(res, async (sink) => {
      const ids = await matchingIds(s, where, order.sql, EXPORT_MAX_ROWS);
      sink.throwIfAborted();
      this.writeHeaders(res, fileName(b.meta.label.many, model, req.lang, req.format), req.format, ids.length);
      const chunks = this.rowChunks(s, keys, columns, ids, sink);
      if (req.format === 'csv') await writeCsv(sink, columns, chunks);
      else await writeXlsx(sink, columns, chunks, sheetName(tr(b.meta.label.many, req.lang)), req.lang);
    }, s.conn as unknown as TenantDb);
  }

  /**
   * Run one download in an export slot. The slot is released when `work` settles, and `work` is made to settle
   * when the client goes away or the time budget runs out (every wait of the sink rejects with DownloadAborted).
   * Errors before the response started go to Nest's exception filter; later ones cut the download.
   */
  async stream(res: Response, work: (sink: ResponseSink) => Promise<void>, db?: TenantDb): Promise<void> {
    const sink = new ResponseSink(res, { timeoutMs: EXPORT_TIMEOUT_MS });
    try {
      await this.gate.run(async () => {
        const release = retainTenantPool(db); // an evicted tenant pool is not ended under a long export
        try {
          await work(sink);
        } finally {
          release();
        }
      }, sink.signal);
      sink.dispose();
    } catch (e) {
      if (!sink.aborted && !res.headersSent) {
        sink.dispose();
        res.removeHeader('Content-Disposition'); // the error answer must not be saved as the file
        throw e;
      }
      if (!(e instanceof DownloadAborted)) this.log.warn({ msg: 'export failed mid-stream', err: e instanceof Error ? e.message : String(e) });
      sink.close();
    }
  }

  private writeHeaders(res: Response, name: { utf8: string; ascii: string }, format: 'xlsx' | 'csv', rows: number): void {
    res.status(200);
    res.setHeader('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Rows', String(rows));
  }

  /** Yields rows (already converted to cells) chunk by chunk, preserving the id order. Stops once the download is aborted. */
  private async *rowChunks(s: EngineScope, keys: string[], columns: ExportColumn[], ids: number[], sink: ResponseSink): AsyncGenerator<CellValue[][]> {
    const b = s.binding;
    const sel = readSelection(b, keys, { avatars: false });
    for (const c of columns) if (c.keyColumn && c.keyColumn !== 'id') sel[c.key + KEY_SUFFIX] = m2oColumnExpr(b, c.key, c.keyColumn);
    for (let i = 0; i < ids.length; i += EXPORT_CHUNK) {
      sink.throwIfAborted();
      const chunk = ids.slice(i, i + EXPORT_CHUNK);
      const rows = await selectRows(s, sel, sql`${baseColumn(b, 'id')} = any(${sql.param(chunk)}::int[])`);
      const byId = new Map(rows.map((r) => [Number(r['id']), r]));
      const out: CellValue[][] = [];
      for (const id of chunk) {
        const raw = byId.get(id);
        if (!raw) continue;
        const rec: Record<string, unknown> = mapRecord(b, keys, raw);
        out.push(columns.map((c) => c.cell(rec[c.key], c.keyColumn === 'id' ? (rec[c.key] as { id?: number } | null)?.id : raw[c.key + KEY_SUFFIX])));
      }
      yield out;
    }
  }
}

export async function writeXlsx(sink: ResponseSink, columns: ExportColumn[], chunks: AsyncIterable<CellValue[][]>, name: string, lang: Lang): Promise<void> {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: sink.res, useStyles: true, useSharedStrings: false });
  wb.creator = 'ECMS Pro';
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.numFmt ? { numFmt: c.numFmt } : {} }));
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  header.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(columns.length, 1) } };
  header.commit();
  for await (const rows of sink.iterate(chunks)) {
    for (const r of rows) ws.addRow(r).commit();
    await sink.breathe(); // backpressure: let the zip reach the client before the next chunk
  }
  ws.commit();
  // resolves on the response's 'finish', which a closed response never emits → race it with the abort
  await sink.until(wb.commit());
}

export async function writeCsv(sink: ResponseSink, columns: ExportColumn[], chunks: AsyncIterable<CellValue[][]>): Promise<void> {
  const line = (cells: string[]) => cells.map(csvEscape).join(',') + '\r\n';
  await sink.write('﻿' + line(columns.map((c) => c.header)));
  for await (const rows of sink.iterate(chunks)) {
    await sink.write(rows.map((r) => line(r.map((v, i) => csvText(columns[i]!, v)))).join(''));
  }
  await sink.end();
}

/** Excel sheet names: ≤ 31 chars, no []:*?/\ . */
function sheetName(label: string): string {
  return label.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1';
}

/** `<model label>_<YYYY-MM-DD>.<ext>` (Cairo date) + an ASCII fallback for old clients. */
export function fileName(label: { ar: string; en: string }, model: string, lang: Lang, format: 'xlsx' | 'csv'): { utf8: string; ascii: string } {
  const today = cairoToday();
  const safe = tr(label, lang).replace(/[\\/:*?"<>|]/g, ' ').trim() || model;
  return { utf8: `${safe}_${today}.${format}`, ascii: `${model}_${today}.${format}` };
}
