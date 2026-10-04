import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import iconv from 'iconv-lite';
import { cellToPrimitive, columnLetter, decodeRow, encodeRow } from '../../src/import-export/parse/cell.js';
import { decodeCsv, detectDelimiter, readCsv } from '../../src/import-export/parse/csv-reader.js';
import { readXlsx } from '../../src/import-export/parse/xlsx-reader.js';

describe('cellToPrimitive', () => {
  it('unwraps rich text, formulas, hyperlinks and errors', () => {
    expect(cellToPrimitive({ richText: [{ text: 'محمد ' }, { text: 'علي' }] })).toBe('محمد علي');
    expect(cellToPrimitive({ formula: 'A1*2', result: 600 })).toBe(600);
    expect(cellToPrimitive({ sharedFormula: 'A1', result: { error: '#N/A' } })).toBeNull();
    expect(cellToPrimitive({ text: 'site', hyperlink: 'https://x.y' })).toBe('site');
    expect(cellToPrimitive({ error: '#DIV/0!' })).toBeNull();
    const d = new Date(Date.UTC(2010, 8, 25));
    expect(cellToPrimitive(d)).toBe(d);
  });
  it('round-trips dates through NDJSON', () => {
    const d = new Date(Date.UTC(2010, 8, 25));
    const back = decodeRow(encodeRow(7, ['x', 1, null, d]));
    expect(back.rowNo).toBe(7);
    expect(back.cells[3]).toBeInstanceOf(Date);
    expect((back.cells[3] as Date).toISOString()).toBe(d.toISOString());
  });
  it('names columns like Excel', () => {
    expect([0, 25, 26, 51, 52].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA']);
  });
});

describe('CSV reading', () => {
  it('strips the UTF-8 BOM', () => {
    expect(decodeCsv(Buffer.from('﻿الاسم,الموبايل', 'utf8'))).toBe('الاسم,الموبايل');
  });
  it('falls back to windows-1256 when bytes are not UTF-8', () => {
    const bytes = iconv.encode('الاسم;الموبايل\r\nمحمد;01012345678', 'win1256');
    expect(decodeCsv(bytes)).toContain('محمد');
  });
  it('detects ; , and tab delimiters', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a,b\n"1,5",2')).toBe(',');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
  });
  it('keeps spreadsheet row numbers and skips blank rows', async () => {
    const sheet = await readCsv(Buffer.from('الاسم,الموبايل\nمحمد,010\n,\nعلي,011\n', 'utf8'), 1);
    expect(sheet.headers).toEqual(['الاسم', 'الموبايل']);
    expect(sheet.rows.map((r) => r.rowNo)).toEqual([2, 4]);
  });
});

describe('XLSX reading', () => {
  it('reads the first visible sheet, honours the header row and skips hidden sheets', async () => {
    const wb = new ExcelJS.Workbook();
    const hidden = wb.addWorksheet('lists', { state: 'hidden' });
    hidden.addRow(['x']);
    const ws = wb.addWorksheet('الطلاب');
    ws.addRow(['كشف الطلاب']);
    ws.addRow(['الاسم', 'تاريخ الميلاد', 'الموبايل']);
    ws.addRow([{ richText: [{ text: 'محمد' }] }, new Date(Date.UTC(2010, 8, 25)), '01012345678']);
    ws.addRow([]);
    ws.addRow(['علي', 40446, { formula: '"0111"&"2345678"', result: '01112345678' }]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const sheet = await readXlsx(buf, undefined, 2);
    expect(sheet.sheets).toEqual(['الطلاب']);
    expect(sheet.headers).toEqual(['الاسم', 'تاريخ الميلاد', 'الموبايل']);
    expect(sheet.rows.map((r) => r.rowNo)).toEqual([3, 5]);
    expect(sheet.rows[0]!.cells[0]).toBe('محمد');
    expect(sheet.rows[0]!.cells[1]).toBeInstanceOf(Date);
    expect(sheet.rows[1]!.cells[2]).toBe('01112345678');
  });
});

describe('upload file names', () => {
  it('recovers UTF-8 names that busboy decoded as latin1, and leaves proper names alone', async () => {
    const { decodeUploadName } = await import('../../src/import-export/import-staging.service.js');
    const mojibake = Buffer.from('طلاب.xlsx', 'utf8').toString('latin1');
    expect(decodeUploadName(mojibake)).toBe('طلاب.xlsx');
    expect(decodeUploadName('طلاب.xlsx')).toBe('طلاب.xlsx');
    expect(decodeUploadName('students.xlsx')).toBe('students.xlsx');
  });
});
