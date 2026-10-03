/**
 * Spreadsheet cell values as stored in the staging NDJSON. Dates survive JSON as `{ $d: iso }`.
 */
export type Cell = string | number | boolean | Date | null;
type StoredCell = string | number | boolean | null | { $d: string };

/** Unwrap an exceljs cell value (richText, formula result, hyperlink, error, Date …) to a primitive. */
export function cellToPrimitive(value: unknown): Cell {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>;
    if (Array.isArray(v['richText'])) return (v['richText'] as { text?: string }[]).map((r) => r.text ?? '').join('');
    if ('formula' in v || 'sharedFormula' in v) return cellToPrimitive(v['result']);
    if ('hyperlink' in v || 'text' in v) return cellToPrimitive(v['text']);
    if ('error' in v) return null;
  }
  return String(value);
}

export function isBlankCell(v: unknown): boolean {
  return v == null || (typeof v === 'string' && v.trim() === '');
}

/** Human-readable rendering for samples / error files. */
export function cellToText(v: Cell): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function encodeRow(rowNo: number, cells: Cell[]): string {
  const stored: StoredCell[] = cells.map((c) => (c instanceof Date ? { $d: c.toISOString() } : c));
  return JSON.stringify([rowNo, stored]);
}

export function decodeRow(line: string): { rowNo: number; cells: Cell[] } {
  const [rowNo, stored] = JSON.parse(line) as [number, StoredCell[]];
  return { rowNo, cells: stored.map((c) => (c !== null && typeof c === 'object' ? new Date(c.$d) : c)) };
}

/** Excel column letters for a 0-based index (0 → A, 26 → AA). */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
