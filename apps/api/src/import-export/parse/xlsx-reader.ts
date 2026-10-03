import ExcelJS from 'exceljs';
import { importHttpError } from '../import-messages.js';
import { type Cell, cellToPrimitive } from './cell.js';
import { buildSheet, type DataRow, type ParsedSheet } from './parsed-sheet.js';

/** Visible worksheet names (hidden helper sheets such as our template's `lists` are skipped). */
function visibleSheets(wb: ExcelJS.Workbook): ExcelJS.Worksheet[] {
  return wb.worksheets.filter((ws) => !ws.state || ws.state === 'visible');
}

async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  try {
    // Files are ≤ IMPORT_LIMITS.maxBytes, so the in-memory reader is fine (and gives random sheet access).
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw importHttpError.unreadableFile();
  }
  return wb;
}

/** Parse an .xlsx upload. `sheet` defaults to the first visible worksheet. */
export async function readXlsx(buffer: Buffer, sheet: string | undefined, headerRow: number): Promise<ParsedSheet> {
  const wb = await loadWorkbook(buffer);
  const sheets = visibleSheets(wb);
  if (sheets.length === 0) throw importHttpError.emptySheet();
  const ws = sheet ? sheets.find((s) => s.name === sheet) : sheets[0];
  if (!ws) throw importHttpError.sheetNotFound(sheet ?? '');

  const raw: DataRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber < headerRow) return;
    const values = Array.isArray(row.values) ? (row.values as unknown[]) : [];
    const cells: Cell[] = [];
    for (let i = 1; i < values.length; i++) cells.push(cellToPrimitive(values[i]));
    raw.push({ rowNo: rowNumber, cells });
  });
  return buildSheet(sheets.map((s) => s.name), ws.name, headerRow, raw);
}

/** Zip local-file magic: every .xlsx starts with "PK\x03\x04". */
export function looksLikeXlsx(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}
