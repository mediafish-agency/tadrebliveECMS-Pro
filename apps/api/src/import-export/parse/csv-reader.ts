import { Readable } from 'node:stream';
import { HttpException } from '@nestjs/common';
import { parse } from 'csv-parse';
import iconv from 'iconv-lite';
import { importHttpError } from '../import-messages.js';
import { type ParsedSheet, SCAN_LIMITS, type ScanLimits, SheetCollector } from './parsed-sheet.js';

export const CSV_SHEET = 'CSV';
const DELIMITERS = [',', ';', '\t', '|'] as const;
/** Characters of the fields of one CSV record (a legit row of 60 columns is a few KB). */
export const CSV_MAX_RECORD_CHARS = 256 * 1024;
/**
 * Delimiters on one line. Excel's widest sheet (16 384 columns, e.g. trailing commas of a formatted range) fits;
 * a line of millions of commas would make the parser build an array of millions of fields first.
 */
export const CSV_MAX_LINE_FIELDS = 16_384;
/** Text handed to the parser per step: the parser streams, and the event loop gets a turn between steps. */
const FEED_CHARS = 64 * 1024;
/** Only the start of the file is looked at to pick the delimiter. */
const SNIFF_CHARS = 64 * 1024;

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
  const lines = text.slice(0, SNIFF_CHARS).split(/\r?\n/, 50).filter((l) => l.trim() !== '').slice(0, 10).map((l) => l.replace(/"[^"]*"/g, ''));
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

/** Does any line hold more than `max` delimiters? (One pass with native searches; quotes are not special here.) */
export function hasOverlongLine(text: string, delimiter: string, max = CSV_MAX_LINE_FIELDS): boolean {
  let lineEnd = text.indexOf('\n');
  if (lineEnd < 0) lineEnd = text.length;
  let count = 0;
  for (let i = text.indexOf(delimiter); i >= 0; i = text.indexOf(delimiter, i + 1)) {
    while (i > lineEnd) {
      count = 0;
      lineEnd = text.indexOf('\n', lineEnd + 1);
      if (lineEnd < 0) lineEnd = text.length;
    }
    if (++count > max) return true;
  }
  return false;
}

/** FEED_CHARS-long pieces of `text`, never splitting a surrogate pair (each piece is encoded on its own). */
function* slices(text: string): Generator<string> {
  for (let i = 0; i < text.length; ) {
    let end = Math.min(i + FEED_CHARS, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end++;
    yield text.slice(i, end);
    i = end;
  }
}

/**
 * Parse a CSV upload with the streaming csv-parse: records go one by one into a SheetCollector, which stops
 * the parse at the first row or column past the import limits (the records are never all built in memory).
 */
export async function readCsv(buffer: Buffer, headerRow: number, scan: ScanLimits = SCAN_LIMITS): Promise<ParsedSheet> {
  const text = decodeCsv(buffer);
  const delimiter = detectDelimiter(text);
  if (hasOverlongLine(text, delimiter)) throw importHttpError.fileTooComplex();
  const parser = parse({
    delimiter,
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: false,
    trim: false,
    max_record_size: CSV_MAX_RECORD_CHARS,
  });
  const source = Readable.from(slices(text), { objectMode: false });
  source.pipe(parser);
  const collector = new SheetCollector(headerRow, scan);
  // Excel shows one CSV record per row, so the record index is the row number the user sees.
  let rowNo = 0;
  try {
    for await (const record of parser as AsyncIterable<string[]>) {
      collector.add(++rowNo, record.length, (i) => record[i] ?? null);
    }
  } catch (e) {
    if (e instanceof HttpException) throw e;
    throw importHttpError.unreadableFile();
  } finally {
    source.unpipe(parser);
    source.destroy();
    parser.destroy();
  }
  return collector.finish([CSV_SHEET], CSV_SHEET);
}
