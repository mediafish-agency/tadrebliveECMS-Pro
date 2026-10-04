import { Readable } from 'node:stream';
import { HttpException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { importHttpError } from '../import-messages.js';
import { type Cell, cellToPrimitive } from './cell.js';
import { type ParsedSheet, SCAN_LIMITS, type ScanLimits, SheetCollector } from './parsed-sheet.js';
import { ZipFormatError, ZipLimitError, type ZipLimits, ZipReader } from './zip-reader.js';

/**
 * Limits of reading one .xlsx upload (≤ IMPORT_LIMITS.maxBytes compressed). The sheet XML of a full import
 * (10 000 rows × 60 columns) is ~30 MB; anything that inflates further is refused as file_too_complex.
 */
export interface XlsxLimits extends ZipLimits {
  /** sharedStrings.xml inflated bytes, and number of strings (they are all kept in memory while the sheet is read) */
  maxSharedStringsBytes: number;
  maxSharedStrings: number;
  /** styles.xml inflated bytes (needed to tell dates from numbers) */
  maxStylesBytes: number;
}

export const XLSX_LIMITS: XlsxLimits = {
  maxEntries: 1_000,
  maxPartBytes: 64 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  maxSharedStringsBytes: 32 * 1024 * 1024,
  maxSharedStrings: 1_000_000,
  maxStylesBytes: 16 * 1024 * 1024,
};

/* The pieces of exceljs' streaming WorkbookReader used below (exceljs is pinned to 4.4.0 in package.json). */
interface Rel {
  Id: string;
  Type: string;
  Target: string;
}
interface SheetInfo {
  name: string;
  rId: string;
  state?: string;
}
interface RowLike {
  number: number;
  /** highest column index present in the row (blank styled cells included) */
  cellCount: number;
  findCell(col: number): { value: unknown } | undefined;
}
interface WorksheetInternals {
  parse(): AsyncGenerator<{ eventType: string; value: unknown }[]>;
  /** sheet extent, grown per row by walking the row's whole cell array (up to 16 384 slots) — not needed here */
  _dimensions: { expandRow(row: unknown): void };
}
interface ReaderInternals {
  options: Record<string, string>;
  workbookRels?: Rel[];
  model?: { sheets?: SheetInfo[] };
  properties?: unknown;
  sharedStrings?: unknown[];
  _parseRels(entry: Readable): Promise<void>;
  _parseWorkbook(entry: Readable): Promise<void>;
  _parseStyles(entry: Readable): Promise<void>;
  _parseSharedStrings(entry: Readable): AsyncGenerator<{ index: number; text: unknown }>;
  _parseWorksheet(chunks: AsyncIterable<string>, sheetNo: string): Generator<{ eventType: string; value: WorksheetInternals }>;
}

const REL = (kind: string) => (r: Rel) => r.Type.endsWith(`/${kind}`);

/**
 * Parse an .xlsx upload. `sheet` defaults to the first visible worksheet.
 *
 * Streaming and bounded: the zip parts are inflated on demand with counted bytes (ZipReader), only the parts
 * needed are read (workbook, styles, shared strings, the chosen sheet), the sheet's rows go one by one through
 * exceljs' streaming WorksheetReader into a SheetCollector that stops at the first row or column past the import
 * limits. The whole workbook is never materialized.
 */
export async function readXlsx(
  buffer: Buffer,
  sheet: string | undefined,
  headerRow: number,
  limits: XlsxLimits = XLSX_LIMITS,
  scan: ScanLimits = SCAN_LIMITS,
): Promise<ParsedSheet> {
  try {
    return await parseWorkbook(new ZipReader(buffer, limits), sheet, headerRow, limits, scan);
  } catch (e) {
    if (e instanceof HttpException) throw e;
    if (e instanceof ZipLimitError) throw importHttpError.fileTooComplex();
    throw importHttpError.unreadableFile(); // ZipFormatError, malformed XML, a part exceljs cannot make sense of
  }
}

async function parseWorkbook(zip: ZipReader, wanted: string | undefined, headerRow: number, limits: XlsxLimits, scan: ScanLimits): Promise<ParsedSheet> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([]), {
    worksheets: 'emit', sharedStrings: 'emit', hyperlinks: 'ignore', styles: 'cache', entries: 'ignore',
  }) as unknown as ReaderInternals;

  // _rels/.rels → the workbook part (xl/workbook.xml in practice) → its own rels
  let workbookPath = 'xl/workbook.xml';
  if (zip.has('_rels/.rels')) {
    await withPart(zip, '_rels/.rels', limits.maxStylesBytes, (s) => reader._parseRels(s));
    const doc = (reader.workbookRels ?? []).find(REL('officeDocument'));
    if (doc) workbookPath = resolveTarget('', doc.Target);
  }
  const dir = workbookPath.includes('/') ? workbookPath.slice(0, workbookPath.lastIndexOf('/')) : '';
  const relsPath = `${dir ? `${dir}/` : ''}_rels/${workbookPath.slice(dir ? dir.length + 1 : 0)}.rels`;
  reader.workbookRels = [];
  if (zip.has(relsPath)) await withPart(zip, relsPath, limits.maxStylesBytes, (s) => reader._parseRels(s));
  await withPart(zip, workbookPath, limits.maxStylesBytes, (s) => reader._parseWorkbook(s));
  const rels = reader.workbookRels ?? [];

  const visible = (reader.model?.sheets ?? []).flatMap((s) => {
    const rel = rels.find((r) => r.Id === s.rId && REL('worksheet')(r));
    return rel && (!s.state || s.state === 'visible') ? [{ name: s.name, path: resolveTarget(dir, rel.Target) }] : [];
  });
  if (visible.length === 0) throw importHttpError.emptySheet();
  const target = wanted ? visible.find((s) => s.name === wanted) : visible[0];
  if (!target) throw importHttpError.sheetNotFound(wanted ?? '');
  if (!zip.has(target.path)) throw new ZipFormatError(`missing worksheet ${target.path}`);

  const stylesPath = partPath(zip, rels, dir, 'styles', 'styles.xml');
  if (stylesPath) await withPart(zip, stylesPath, limits.maxStylesBytes, (s) => reader._parseStyles(s));
  reader.sharedStrings = [];
  const stringsPath = partPath(zip, rels, dir, 'sharedStrings', 'sharedStrings.xml');
  if (stringsPath) await readSharedStrings(zip, reader, stringsPath, limits);

  const collector = new SheetCollector(headerRow, scan);
  const [event] = [...reader._parseWorksheet(xmlChunks(zip, target.path), '1')];
  if (!event) throw new ZipFormatError('worksheet reader unavailable');
  event.value._dimensions = { expandRow: () => undefined }; // rows reaching column XFD would cost 16 384 steps each
  // the for-await stops the generators (and the inflation) as soon as the collector throws
  for await (const events of event.value.parse()) {
    for (const { eventType, value } of events) {
      if (eventType !== 'row') continue;
      const row = value as RowLike;
      collector.add(row.number, row.cellCount, (i): Cell => cellToPrimitive(row.findCell(i + 1)?.value));
    }
  }
  return collector.finish(visible.map((s) => s.name), target.name);
}

async function readSharedStrings(zip: ZipReader, reader: ReaderInternals, path: string, limits: XlsxLimits): Promise<void> {
  const strings: unknown[] = [];
  await withPart(zip, path, limits.maxSharedStringsBytes, async (s) => {
    for await (const { text } of reader._parseSharedStrings(s)) {
      if (strings.length >= limits.maxSharedStrings) throw new ZipLimitError('too many shared strings');
      strings.push(text);
    }
  });
  reader.sharedStrings = strings;
}

/** Path of a workbook-level part (styles, sharedStrings) from the workbook rels, or the conventional name. */
function partPath(zip: ZipReader, rels: Rel[], dir: string, kind: string, fallback: string): string | null {
  const rel = rels.find(REL(kind));
  const path = rel ? resolveTarget(dir, rel.Target) : `${dir ? `${dir}/` : ''}${fallback}`;
  return zip.has(path) ? path : null;
}

/** A relationship target relative to `baseDir` (or absolute) → zip part path. */
function resolveTarget(baseDir: string, target: string): string {
  const parts = target.startsWith('/') || !baseDir ? [] : baseDir.split('/');
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/**
 * A part as text chunks. Decoding here (streaming TextDecoder) keeps multi-byte UTF-8 characters (Arabic) intact
 * across chunk boundaries — exceljs decodes each Buffer chunk on its own and would corrupt them.
 */
async function* xmlChunks(zip: ZipReader, path: string, maxBytes?: number): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8');
  for await (const chunk of zip.read(path, maxBytes)) {
    const text = decoder.decode(chunk, { stream: true });
    if (text) yield text;
  }
  const tail = decoder.decode();
  if (tail) yield tail;
}

/** Hand a part to an exceljs parser that wants a stream; the inflation stops when the parser is done or fails. */
async function withPart<T>(zip: ZipReader, path: string, maxBytes: number, parse: (stream: Readable) => Promise<T>): Promise<T> {
  const stream = Readable.from(xmlChunks(zip, path, maxBytes));
  try {
    return await parse(stream);
  } finally {
    stream.destroy();
  }
}

/** Zip local-file magic: every .xlsx starts with "PK\x03\x04". */
export function looksLikeXlsx(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}
