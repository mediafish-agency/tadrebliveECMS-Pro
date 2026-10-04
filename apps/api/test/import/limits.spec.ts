/**
 * Review findings #1 (critical) and #12: an upload must never make the API build a huge sheet in memory.
 * Crafted files of a few KB / MB that expand to hundreds of thousands of rows, a column at XFD, a zip bomb, blank
 * formatted rows, CSVs of millions of lines: each ends in a clean 422 while reading — fast, and (in a child
 * process with a 96 MB heap, a quarter of production's 384 MB) without running out of memory.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { columnLetter } from '../../src/import-export/parse/cell.js';
import { readCsv } from '../../src/import-export/parse/csv-reader.js';
import { XLSX_LIMITS, readXlsx } from '../../src/import-export/parse/xlsx-reader.js';
import { ZipReader } from '../../src/import-export/parse/zip-reader.js';
import { SHEET_HEAD, SHEET_TAIL, headerRow, part, repeatedDeflate, sheetOfRows, workbook, zip } from './xlsx-craft.js';

const dir = mkdtempSync(join(tmpdir(), 'ecms-import-limits-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** status + code of a rejected parse */
async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
  try {
    await p;
    return {};
  } catch (e) {
    const err = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: err.getStatus?.(), code: err.getResponse?.().code };
  }
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - t0 };
}

const inlineStr = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const COLS = Array.from({ length: 60 }, (_, i) => columnLetter(i));

const files = {
  /** 300 000 one-cell rows (the 10 001st data row must stop the parse) */
  manyRows: () => workbook(sheetOfRows(300_000, (n) => `<row r="${n}"><c r="A${n}"><v>${n}</v></c></row>`)),
  /** 3 000 rows, each with one value in column XFD (16 384) — the review's 23 KB file */
  farColumn: () => workbook(sheetOfRows(3_000, (n) => `<row r="${n}"><c r="XFD${n}"><v>1</v></c></row>`)),
  /** one row whose cells inflate to ~280 MB, from ~100 KB, while the zip claims 1 KB */
  bomb: () => {
    const head = SHEET_HEAD + headerRow(['name']) + '<row r="2">';
    const { deflated } = repeatedDeflate(head, '<c r="B2" s="1"/>'.repeat(4096), 4_000, `</row>${SHEET_TAIL}`);
    return workbook({ name: 'xl/worksheets/sheet1.xml', deflated, declaredSize: 1024 });
  },
  /** 200 000 empty (formatted) rows */
  blankRows: () => workbook(sheetOfRows(200_000, (n) => `<row r="${n}" s="1" customFormat="1"/>`)),
  /** rows whose last (styled, empty) cell is at XFD: 16 384 cells to look at per row */
  styledBlankCells: () => workbook(sheetOfRows(3_000, (n) => `<row r="${n}"><c r="A${n}"><v>1</v></c><c r="XFD${n}" s="1"/></row>`)),
  /** a legit full-size import: 10 000 rows × 60 columns */
  fullSize: () =>
    workbook(sheetOfRows(10_000, (n) => `<row r="${n}">${COLS.map((c, i) => (i % 2 ? `<c r="${c}${n}"><v>${n * 60 + i}</v></c>` : inlineStr(`${c}${n}`, `v${n}`))).join('')}</row>`, `<row r="1">${COLS.map((c) => inlineStr(`${c}1`, `h${c}`)).join('')}</row>`)),
  csvManyLines: () => Buffer.from('h\n' + 'x\n'.repeat(2_500_000)),
  csvBlankLines: () => Buffer.from('h\n' + '\n'.repeat(5_000_000)),
  /** one line of 5 M commas: millions of fields in one record */
  csvHugeRecord: () => Buffer.from('h\n' + ','.repeat(5_000_000) + 'x'),
  /** one 5 MB quoted field */
  csvHugeField: () => Buffer.from('h\n"' + 'x'.repeat(5_000_000) + '"\n'),
  csvFarColumn: () => Buffer.from('a,b\n' + 'x,'.repeat(100) + '\n'),
};

describe('xlsx parsing stops at the limits while reading', () => {
  it('a few MB that expand to 300 000 rows → 422 too_many_rows, without reading the rest', async () => {
    const f = files.manyRows();
    expect(f.length).toBeLessThan(5 * 1024 * 1024);
    const { value, ms } = await timed(() => failure(readXlsx(f, undefined, 1)));
    expect(value).toEqual({ status: 422, code: 'too_many_rows' });
    expect(ms).toBeLessThan(3_000);
  });

  it('a value in column XFD → 422 too_many_columns at the first such row', async () => {
    const f = files.farColumn();
    expect(f.length).toBeLessThan(100 * 1024);
    const { value, ms } = await timed(() => failure(readXlsx(f, undefined, 1)));
    expect(value).toEqual({ status: 422, code: 'too_many_columns' });
    expect(ms).toBeLessThan(1_000);
  });

  it('a zip bomb (part inflating far past its declared size) → 422 file_too_complex', async () => {
    const f = files.bomb();
    expect(f.length).toBeLessThan(1024 * 1024);
    // a lower part limit keeps this fast; the child-process test below runs the bomb against the real limits
    const { value, ms } = await timed(() => failure(readXlsx(f, undefined, 1, { ...XLSX_LIMITS, maxPartBytes: 8 * 1024 * 1024 })));
    expect(value).toEqual({ status: 422, code: 'file_too_complex' });
    expect(ms).toBeLessThan(5_000);
  });

  it('the zip reader counts inflated bytes itself and stops at the part limit', async () => {
    const f = files.bomb();
    const reader = new ZipReader(f, { maxEntries: 10, maxPartBytes: 1024 * 1024, maxTotalBytes: 10 * 1024 * 1024 });
    let read = 0;
    await expect((async () => {
      for await (const chunk of reader.read('xl/worksheets/sheet1.xml')) read += chunk.length;
    })()).rejects.toThrow(/inflates past/);
    expect(read).toBeLessThanOrEqual(1024 * 1024);
    expect(reader.inflatedBytes).toBeLessThanOrEqual(1024 * 1024 + 64 * 1024);
  });

  it('too many zip entries, and parts declaring a huge size, are refused before inflating anything', async () => {
    const many = Array.from({ length: 1_001 }, (_, i) => part(`x/${i}.xml`, 'x'));
    expect(await failure(readXlsx(zip(many), undefined, 1))).toEqual({ status: 422, code: 'file_too_complex' });
    const liar = workbook({ ...part('xl/worksheets/sheet1.xml', SHEET_HEAD + SHEET_TAIL), declaredSize: 0xfffffff0 });
    expect(await failure(readXlsx(liar, undefined, 1))).toEqual({ status: 422, code: 'file_too_complex' });
  });

  it('blank formatted rows and far blank styled cells → 422 file_too_complex', async () => {
    expect(await failure(readXlsx(files.blankRows(), undefined, 1))).toEqual({ status: 422, code: 'file_too_complex' });
    expect(await failure(readXlsx(files.styledBlankCells(), undefined, 1))).toEqual({ status: 422, code: 'file_too_complex' });
  });

  it('garbage and truncated zips → 422 unreadable_file', async () => {
    const good = files.farColumn();
    expect(await failure(readXlsx(good.subarray(0, good.length - 30), undefined, 1))).toEqual({ status: 422, code: 'unreadable_file' });
    expect(await failure(readXlsx(Buffer.from('PK\u0003\u0004 not a zip at all'), undefined, 1))).toEqual({ status: 422, code: 'unreadable_file' });
  });

  it('a legit full-size import (10 000 × 60) still parses', async () => {
    const sheet = await readXlsx(files.fullSize(), undefined, 1);
    expect(sheet.rows).toHaveLength(10_000);
    expect(sheet.headers).toHaveLength(60);
    expect(sheet.rows[9_999]!.cells[1]).toBe(10_001 * 60 + 1);
  });

  it('keeps Arabic text intact across inflate chunk boundaries, reads shared strings, dates and the chosen sheet', async () => {
    const long = 'محمد أحمد علي '.repeat(10_000); // > 64 KB of 2-byte UTF-8 characters
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('أولى').addRow(['x']);
    const ws = wb.addWorksheet('الطلاب');
    ws.addRow(['الاسم', 'تاريخ', 'ملاحظات']);
    ws.addRow(['منى', new Date(Date.UTC(2010, 8, 25)), long]);
    ws.addRow([{ richText: [{ text: 'يوسف ' }, { text: 'عمر' }] }, 40446, long]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const sheet = await readXlsx(buf, 'الطلاب', 1);
    expect(sheet.sheets).toEqual(['أولى', 'الطلاب']);
    expect(sheet.rows.map((r) => r.cells[0])).toEqual(['منى', 'يوسف عمر']);
    expect(sheet.rows[0]!.cells[1]).toBeInstanceOf(Date);
    expect(sheet.rows[0]!.cells[2]).toBe(long.trim());
    expect(await failure(readXlsx(buf, 'غير موجود', 1))).toEqual({ status: 422, code: 'sheet_not_found' });
  });
});

describe('csv parsing stops at the limits while reading', () => {
  it('2.5 M one-character lines → 422 too_many_rows, fast', async () => {
    const { value, ms } = await timed(() => failure(readCsv(files.csvManyLines(), 1)));
    expect(value).toEqual({ status: 422, code: 'too_many_rows' });
    expect(ms).toBeLessThan(2_000);
  });

  it('5 M blank lines or 5 M fields → file_too_complex; a 5 MB field → unreadable_file; a far column → too_many_columns', async () => {
    expect(await failure(readCsv(files.csvBlankLines(), 1))).toEqual({ status: 422, code: 'file_too_complex' });
    expect(await failure(readCsv(files.csvHugeRecord(), 1))).toEqual({ status: 422, code: 'file_too_complex' });
    expect(await failure(readCsv(files.csvHugeField(), 1))).toEqual({ status: 422, code: 'unreadable_file' });
    expect(await failure(readCsv(files.csvFarColumn(), 1))).toEqual({ status: 422, code: 'too_many_columns' });
  });

  it('trailing commas (blank cells past the limit) are ignored', async () => {
    const sheet = await readCsv(Buffer.from('a,b' + ','.repeat(200) + '\n1,2' + ','.repeat(200) + '\n'), 1);
    expect(sheet.headers).toEqual(['a', 'b']);
    expect(sheet.rows[0]!.cells).toEqual(['1', '2']);
  });
});

describe('memory stays bounded (child process, 96 MB heap)', () => {
  it('every crafted file ends in a 422 — none runs the process out of memory — and a full-size file parses', () => {
    const plan: [string, string, Buffer, Record<string, unknown>][] = [
      ['xlsx', 'many-rows.xlsx', files.manyRows(), { status: 422, code: 'too_many_rows' }],
      ['xlsx', 'far-column.xlsx', files.farColumn(), { status: 422, code: 'too_many_columns' }],
      ['xlsx', 'bomb.xlsx', files.bomb(), { status: 422, code: 'file_too_complex' }],
      ['xlsx', 'styled-blank.xlsx', files.styledBlankCells(), { status: 422, code: 'file_too_complex' }],
      ['csv', 'many-lines.csv', files.csvManyLines(), { status: 422, code: 'too_many_rows' }],
      ['csv', 'huge-record.csv', files.csvHugeRecord(), { status: 422, code: 'file_too_complex' }],
      ['csv', 'huge-field.csv', files.csvHugeField(), { status: 422, code: 'unreadable_file' }],
      ['csv', 'blank-lines.csv', files.csvBlankLines(), { status: 422, code: 'file_too_complex' }],
      ['xlsx', 'full-size.xlsx', files.fullSize(), { ok: true, rows: 10_000 }],
    ];
    const args = plan.map(([kind, name, buf]) => {
      const path = join(dir, name);
      writeFileSync(path, buf);
      return `${kind}:${path}`;
    });
    const child = fileURLToPath(new URL('./parse-child.ts', import.meta.url));
    const r = spawnSync(process.execPath, ['--max-old-space-size=96', '--import', 'tsx', child, ...args], {
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    expect(r.stderr).not.toMatch(/heap out of memory/i);
    expect(r.status).toBe(0);
    const results = r.stdout.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(results).toHaveLength(plan.length);
    results.forEach((res, i) => expect(res).toMatchObject(plan[i]![3]));
  }, 120_000);
});
