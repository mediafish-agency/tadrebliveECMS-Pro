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
 * What one parse may look at. The import limits (rows, columns) are enforced WHILE reading, and so is the work
 * spent on blank rows/cells (formatted-but-empty rows of a sheet, lines of commas in a CSV), so a small file can
 * never make the API build a huge sheet in memory.
 */
export interface ScanLimits {
  /** non-blank data rows (IMPORT_LIMITS.maxRows) */
  maxRows: number;
  /** last filled column of any row (IMPORT_LIMITS.maxColumns) */
  maxColumns: number;
  /** source rows looked at, blank ones included */
  maxScannedRows: number;
  /** cells looked at, blank ones included */
  maxScannedCells: number;
}

export const SCAN_LIMITS: ScanLimits = {
  maxRows: IMPORT_LIMITS.maxRows,
  maxColumns: IMPORT_LIMITS.maxColumns,
  maxScannedRows: 10 * IMPORT_LIMITS.maxRows,
  maxScannedCells: 8_000_000,
};

/**
 * Collects the rows of one sheet as a reader streams them, failing fast:
 *  - a filled cell past maxColumns → too_many_columns at once (cells past the last filled one are never copied);
 *  - data row maxRows + 1 → too_many_rows at once (blank rows are not data rows);
 *  - more than maxScannedRows rows / maxScannedCells cells looked at → file_too_complex.
 * Columns extend to the last column holding any value; blank headers get their Excel letter.
 */
export class SheetCollector {
  private headerCells: Cell[] = [];
  private readonly rows: DataRow[] = [];
  private width = 0;
  private scannedRows = 0;
  private scannedCells = 0;
  private lastRowNo = 0;

  constructor(private readonly headerRow: number, private readonly limits: ScanLimits = SCAN_LIMITS) {}

  /**
   * One source row: its 1-based number, how many cells it spans and a reader for cell `index` (0-based).
   * Rows must come in ascending order (spreadsheets and CSV files are written that way).
   */
  add(rowNo: number, count: number, cellAt: (index: number) => Cell): void {
    if (!Number.isInteger(rowNo) || rowNo <= this.lastRowNo) throw importHttpError.unreadableFile();
    this.lastRowNo = rowNo;
    this.scannedCells += count;
    if (++this.scannedRows > this.limits.maxScannedRows || this.scannedCells > this.limits.maxScannedCells) throw importHttpError.fileTooComplex();
    if (rowNo < this.headerRow) return;

    let last = count;
    while (last > 0 && isBlankCell(cellAt(last - 1))) last--;
    if (last > this.limits.maxColumns) throw importHttpError.tooManyColumns(last);
    if (last === 0) return;
    if (rowNo > this.headerRow && this.rows.length >= this.limits.maxRows) throw importHttpError.tooManyRows();

    const cells = Array.from({ length: last }, (_, i) => cellAt(i));
    this.width = Math.max(this.width, last);
    if (rowNo === this.headerRow) this.headerCells = cells;
    else this.rows.push({ rowNo, cells });
  }

  finish(sheets: string[], sheet: string): ParsedSheet {
    const width = this.width;
    if (width === 0 || this.rows.length === 0) throw importHttpError.emptySheet();
    const headers = Array.from({ length: width }, (_, i) => {
      const h = this.headerCells[i];
      const text = h instanceof Date ? h.toISOString().slice(0, 10) : h == null ? '' : String(h).trim();
      return text || columnLetter(i);
    });
    for (const r of this.rows) {
      const cells = r.cells;
      const filled = cells.length;
      cells.length = width;
      for (let i = 0; i < width; i++) cells[i] = i < filled ? normalizeCell(cells[i]) : null;
    }
    return { sheets, sheet, headerRow: this.headerRow, headers, rows: this.rows };
  }
}

function normalizeCell(c: Cell | undefined): Cell {
  if (c === undefined || c === null) return null;
  if (typeof c === 'string') {
    const t = c.trim();
    return t === '' ? null : t;
  }
  return c;
}
