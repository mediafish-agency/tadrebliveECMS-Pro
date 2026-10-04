/**
 * Hand-built .xlsx files for the parser-limit tests: a tiny zip writer (whose declared sizes may lie, like a
 * crafted upload's), the minimal workbook parts, and deflate streams that expand far beyond their size.
 */
import { constants, deflateRawSync } from 'node:zlib';

export interface CraftEntry {
  name: string;
  /** raw DEFLATE data (method 8) */
  deflated: Buffer;
  /** uncompressed size written in the headers (true or not) */
  declaredSize: number;
}

/** A deflated part (true sizes). */
export function part(name: string, text: string | Buffer): CraftEntry {
  const raw = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
  return { name, deflated: deflateRawSync(raw), declaredSize: raw.length };
}

/**
 * A DEFLATE stream of `head`, then `body` repeated `times` times, then `tail` — built without ever holding the
 * expanded data: each piece is compressed by a fresh compressor and full-flushed, so the compressed bytes of
 * `body` can simply be repeated (no block refers back to an earlier one).
 */
export function repeatedDeflate(head: string, body: string, times: number, tail: string): { deflated: Buffer; size: number } {
  const flushed = (s: string) => deflateRawSync(Buffer.from(s, 'utf8'), { finishFlush: constants.Z_FULL_FLUSH, level: 9 });
  const b = flushed(body);
  const pieces = [flushed(head), ...Array.from({ length: times }, () => b), deflateRawSync(Buffer.from(tail, 'utf8'))];
  const size = Buffer.byteLength(head) + Buffer.byteLength(body) * times + Buffer.byteLength(tail);
  return { deflated: Buffer.concat(pieces), size };
}

/** Store the entries in a zip (deflate, no data descriptors, no zip64). */
export function zip(entries: CraftEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // utf-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 14); // crc (not checked by readers of uploads)
    local.writeUInt32LE(e.deflated.length, 18);
    local.writeUInt32LE(e.declaredSize, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(e.deflated.length, 20);
    central.writeUInt32LE(e.declaredSize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, e.deflated);
    centrals.push(central, name);
    offset += 30 + name.length + e.deflated.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export const SHEET_HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet ${NS}><sheetData>`;
export const SHEET_TAIL = '</sheetData></worksheet>';

/** Header row (row 1) with inline strings. */
export function headerRow(names: string[]): string {
  const col = (i: number) => String.fromCharCode(65 + i);
  return `<row r="1">${names.map((n, i) => `<c r="${col(i)}1" t="inlineStr"><is><t>${n}</t></is></c>`).join('')}</row>`;
}

/** The workbook parts around one worksheet (`sheet` = deflated sheet1.xml). */
export function workbook(sheet: CraftEntry): Buffer {
  return zip([
    part('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    part('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    part('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook ${NS}><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    part('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    { ...sheet, name: 'xl/worksheets/sheet1.xml' },
  ]);
}

/** A worksheet built from row XML generated on the fly (true sizes). */
export function sheetOfRows(rows: number, row: (n: number) => string, header = headerRow(['name'])): CraftEntry {
  const parts: string[] = [SHEET_HEAD, header];
  for (let n = 2; n <= rows + 1; n++) parts.push(row(n));
  parts.push(SHEET_TAIL);
  return part('xl/worksheets/sheet1.xml', parts.join(''));
}
