import { parse } from 'csv-parse/sync';
import iconv from 'iconv-lite';
import { importHttpError } from '../import-messages.js';
import { buildSheet, type DataRow, type ParsedSheet } from './parsed-sheet.js';

export const CSV_SHEET = 'CSV';
const DELIMITERS = [',', ';', '\t', '|'] as const;

/**
 * Decode CSV bytes: UTF-8 (BOM stripped), UTF-16LE when it has a BOM (Excel "Unicode text"),
 * otherwise windows-1256 — what Arabic Excel writes when saving as CSV.
 */
export function decodeCsv(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return iconv.decode(buffer.subarray(2), 'utf16le');
  const body = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.subarray(3) : buffer;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return iconv.decode(body, 'win1256');
  }
}

/** Pick the delimiter that splits the first lines most consistently (quotes ignored). */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 10).map((l) => l.replace(/"[^"]*"/g, ''));
  if (lines.length === 0) return ',';
  let best: string = ',';
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const min = Math.min(...counts);
    // consistent count across lines wins; total breaks ties
    const score = min > 0 ? min * 1000 + counts.reduce((a, b) => a + b, 0) : 0;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

export function readCsv(buffer: Buffer, headerRow: number): ParsedSheet {
  const text = decodeCsv(buffer);
  let records: string[][];
  try {
    records = parse(text, {
      delimiter: detectDelimiter(text),
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: false,
      trim: false,
    });
  } catch {
    throw importHttpError.unreadableFile();
  }
  // Excel shows one CSV record per row, so the record index is the row number the user sees.
  const raw: DataRow[] = records.map((cells, i) => ({ rowNo: i + 1, cells }));
  return buildSheet([CSV_SHEET], CSV_SHEET, headerRow, raw.filter((r) => r.rowNo >= headerRow));
}
