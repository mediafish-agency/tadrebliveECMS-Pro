import type ExcelJS from 'exceljs';
import type { Lang } from '@ecms/shared';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
export const REQUIRED_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
/** Excel's built-in "Bad" style colors. */
export const ERROR_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
export const ERROR_FONT: Partial<ExcelJS.Font> = { color: { argb: 'FF9C0006' } };
export const REASON_FONT: Partial<ExcelJS.Font> = { color: { argb: 'FF9C0006' }, bold: true };
export const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true };

/** Sheet view: RTL for Arabic, header row frozen. */
export function sheetViews(lang: Lang): Partial<ExcelJS.WorksheetView>[] {
  return [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 1 }];
}

/** Excel sheet names: ≤ 31 chars, none of : \ / ? * [ ]. */
export function safeSheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Sheet1';
}

/** RFC 5987 Content-Disposition for Arabic file names. */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function workbookBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}
