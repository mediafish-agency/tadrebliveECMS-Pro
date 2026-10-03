import ExcelJS from 'exceljs';
import type { ImportRowError, Lang } from '@ecms/shared';
import { tr } from '@ecms/shared';
import type { DataRow } from '../parse/parsed-sheet.js';
import { ERROR_FILL, ERROR_FONT, HEADER_FILL, HEADER_FONT, REASON_FONT, safeSheetName, sheetViews, workbookBuffer } from './styles.js';

/** First column of the error file. Auto-mapping ignores it, so the fixed file can be re-uploaded as-is. */
export const ERROR_REASON_HEADER: Record<Lang, string> = { ar: 'سبب الخطأ', en: 'Error' };

/**
 * Error file: the failing rows with their original columns, a leading «سبب الخطأ» column, and the
 * failing cells filled red. RTL for Arabic.
 */
export async function buildErrorWorkbook(headers: string[], rows: DataRow[], errors: ImportRowError[], lang: Lang): Promise<Buffer> {
  const byRow = new Map<number, ImportRowError[]>();
  for (const e of errors) byRow.set(e.row, [...(byRow.get(e.row) ?? []), e]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'ECMS Pro';
  const ws = wb.addWorksheet(safeSheetName(lang === 'ar' ? 'الأخطاء' : 'Errors'), { views: sheetViews(lang) });
  ws.columns = [{ width: 60 }, ...headers.map((h) => ({ width: Math.min(Math.max(h.length + 4, 14), 40) }))];

  const head = ws.addRow([ERROR_REASON_HEADER[lang], ...headers]);
  head.font = HEADER_FONT;
  head.eachCell((c) => (c.fill = HEADER_FILL));

  for (const r of [...rows].sort((a, b) => a.rowNo - b.rowNo)) {
    const errs = byRow.get(r.rowNo);
    if (!errs) continue;
    const reason = errs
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
    for (const e of errs) {
      if (e.column == null) continue;
      const cell = row.getCell(e.column + 2);
      cell.fill = ERROR_FILL;
      cell.font = ERROR_FONT;
    }
  }
  return workbookBuffer(wb);
}
