import ExcelJS from 'exceljs';
import type { ImportRowError, Lang } from '@ecms/shared';
import { tr } from '@ecms/shared';
import type { ResponseSink } from '../../registry/export/response-sink.js';
import type { DataRow } from '../parse/parsed-sheet.js';
import { ERROR_FILL, ERROR_FONT, HEADER_FILL, HEADER_FONT, REASON_FONT, safeSheetName, sheetViews } from './styles.js';

/** First column of the error file. Auto-mapping ignores it, so the fixed file can be re-uploaded as-is. */
export const ERROR_REASON_HEADER: Record<Lang, string> = { ar: 'سبب الخطأ', en: 'Error' };

/** A failing row with its errors. */
export interface FailedRow {
  row: DataRow;
  errors: ImportRowError[];
}

/** Rows written between two backpressure checks. */
const ROWS_PER_BREATH = 500;

/**
 * Join the staged rows with the job's errors, in one pass over both (both are in row order): yields only the
 * failing rows. Memory: one chunk of each.
 */
export async function* failingRows(rows: AsyncIterable<DataRow[]>, errors: AsyncIterable<ImportRowError[]>): AsyncGenerator<FailedRow> {
  const errs = flatten(errors);
  let next = await errs.next();
  try {
    for await (const chunk of rows) {
      for (const row of chunk) {
        if (next.done) return;
        while (!next.done && next.value.row < row.rowNo) next = await errs.next(); // (errors of rows no longer staged)
        const mine: ImportRowError[] = [];
        while (!next.done && next.value.row === row.rowNo) {
          mine.push(next.value);
          next = await errs.next();
        }
        if (mine.length) yield { row, errors: mine };
      }
    }
  } finally {
    await errs.return(undefined);
  }
}

async function* flatten<T>(chunks: AsyncIterable<T[]>): AsyncGenerator<T> {
  for await (const chunk of chunks) yield* chunk;
}

/**
 * Error file: the failing rows with their original columns, a leading «سبب الخطأ» column, and the failing cells
 * filled red. RTL for Arabic. Streamed (exceljs WorkbookWriter) straight into the download: rows are read from
 * the staging files as the zip is written, so a 10 000 × 60 file never sits in memory.
 */
export async function writeErrorWorkbook(sink: ResponseSink, headers: string[], failed: AsyncIterable<FailedRow>, lang: Lang): Promise<void> {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: sink.res, useStyles: true, useSharedStrings: false });
  wb.creator = 'ECMS Pro';
  const ws = wb.addWorksheet(safeSheetName(lang === 'ar' ? 'الأخطاء' : 'Errors'), { views: sheetViews(lang) });
  ws.columns = [{ width: 60 }, ...headers.map((h) => ({ width: Math.min(Math.max(h.length + 4, 14), 40) }))];

  const head = ws.addRow([ERROR_REASON_HEADER[lang], ...headers]);
  head.font = HEADER_FONT;
  head.eachCell((c) => (c.fill = HEADER_FILL));
  head.commit();

  let n = 0;
  for await (const { row: r, errors } of sink.iterate(failed)) {
    const reason = errors
      .map((e) => {
        const where = e.column != null && headers[e.column] ? `«${headers[e.column]}»: ` : '';
        return `${where}${tr(e.message, lang)}`;
      })
      .join('\n');
    const row = ws.addRow([reason, ...r.cells.map((c) => c ?? null)]);
    const reasonCell = row.getCell(1);
    reasonCell.font = REASON_FONT;
    reasonCell.alignment = { wrapText: true, vertical: 'top' };
    r.cells.forEach((c, i) => {
      if (c instanceof Date) row.getCell(i + 2).numFmt = 'dd/mm/yyyy';
    });
    for (const e of errors) {
      if (e.column == null) continue;
      const cell = row.getCell(e.column + 2);
      cell.fill = ERROR_FILL;
      cell.font = ERROR_FONT;
    }
    row.commit();
    if (++n % ROWS_PER_BREATH === 0) await sink.breathe();
  }
  ws.commit();
  // resolves on the response's 'finish', which a closed response never emits → race it with the abort
  await sink.until(wb.commit());
}
