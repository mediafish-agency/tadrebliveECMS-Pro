/** Reads an exported workbook back so tests can assert on what the user actually downloaded. */
import ExcelJS from 'exceljs';

export interface SheetData {
  name: string;
  rightToLeft: boolean;
  headers: string[];
  rows: Record<string, string>[];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('text' in value) return String(value.text);
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    return '';
  }
  return String(value).trim();
}

/** First worksheet as header-keyed rows (blank rows dropped). */
export async function readFirstSheet(path: string): Promise<SheetData> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error(`${path} has no worksheet`);

  const headers: string[] = [];
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    headers[col - 1] = cellText(cell.value);
  });

  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = cellText(row.getCell(i + 1).value);
    });
    if (Object.values(record).some(Boolean)) rows.push(record);
  });

  return { name: sheet.name, rightToLeft: Boolean(sheet.views[0]?.rightToLeft), headers, rows };
}
