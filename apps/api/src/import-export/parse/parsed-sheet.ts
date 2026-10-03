import { IMPORT_LIMITS } from '@ecms/shared';
import { importHttpError } from '../import-messages.js';
import { type Cell, columnLetter, isBlankCell } from './cell.js';

export type SourceKind = 'xlsx' | 'csv';

/** One data row: its 1-based spreadsheet row number and the cells, aligned with `headers`. */
export interface DataRow {
  rowNo: number;
  cells: Cell[];
}

export interface ParsedSheet {
  sheets: string[];
  sheet: string;
  headerRow: number;
  headers: string[];
  rows: DataRow[];
}

/**
 * Turn raw rows (rowNo → cells, 0-based cells) into header + aligned data rows, enforcing limits.
 * Columns extend to the last column holding any value; blank headers get their Excel letter.
 */
export function buildSheet(sheets: string[], sheet: string, headerRow: number, raw: DataRow[]): ParsedSheet {
  const headerCells = raw.find((r) => r.rowNo === headerRow)?.cells ?? [];
  const data = raw.filter((r) => r.rowNo > headerRow && r.cells.some((c) => !isBlankCell(c)));
  if (data.length > IMPORT_LIMITS.maxRows) throw importHttpError.tooManyRows(data.length);

  let width = lastFilled(headerCells);
  for (const r of data) width = Math.max(width, lastFilled(r.cells));
  if (width === 0 || data.length === 0) throw importHttpError.emptySheet();
  if (width > IMPORT_LIMITS.maxColumns) throw importHttpError.tooManyColumns(width);

  const headers = Array.from({ length: width }, (_, i) => {
    const h = headerCells[i];
    const text = h instanceof Date ? h.toISOString().slice(0, 10) : h == null ? '' : String(h).trim();
    return text || columnLetter(i);
  });
  const rows = data.map((r) => ({ rowNo: r.rowNo, cells: Array.from({ length: width }, (_, i) => normalizeCell(r.cells[i])) }));
  return { sheets, sheet, headerRow, headers, rows };
}

function lastFilled(cells: Cell[]): number {
  for (let i = cells.length - 1; i >= 0; i--) if (!isBlankCell(cells[i])) return i + 1;
  return 0;
}

function normalizeCell(c: Cell | undefined): Cell {
  if (c === undefined || c === null) return null;
  if (typeof c === 'string') {
    const t = c.trim();
    return t === '' ? null : t;
  }
  return c;
}
