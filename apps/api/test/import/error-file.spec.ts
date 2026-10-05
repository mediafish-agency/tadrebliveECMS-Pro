/**
 * Review finding #34: the error file is streamed (exceljs WorkbookWriter) from the staged NDJSON files, line by
 * line, through the export slots — a 10 000-row file where every cell failed never sits in memory.
 */
import '../core/test-env.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import type { ImportRowError } from '@ecms/shared';
import { ExportService } from '../../src/registry/export.service.js';
import { type ImportJobMeta, ImportStore } from '../../src/import-export/store/import-store.js';
import { failingRows, writeErrorWorkbook } from '../../src/import-export/xlsx/error-workbook.js';

const dir = mkdtempSync(join(tmpdir(), 'ecms-error-file-'));
process.env['IMPORT_DIR'] = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const store = new ImportStore();
const headers = ['الاسم', 'الموبايل', 'تاريخ الميلاد'];

async function stage(rows: number, errors: ImportRowError[]): Promise<ImportJobMeta> {
  const jobId = await store.create('errfile', Buffer.from('x'), 'csv');
  const meta: ImportJobMeta = {
    jobId, tenantId: 1, tenantSlug: 'errfile', userId: 1, model: 'student', fileName: 'طلاب.xlsx', kind: 'csv', sheets: ['CSV'],
    sheet: 'CSV', headerRow: 1, headers, rowCount: rows, createdAt: new Date().toISOString(), committedAt: null,
  };
  const staged = Array.from({ length: rows }, (_, i) => ({ rowNo: i + 2, cells: [`طالب ${i + 2}`, `0100000${i}`, new Date(Date.UTC(2010, 0, 1 + i))] }));
  await store.writeRows('errfile', jobId, { sheets: ['CSV'], sheet: 'CSV', headerRow: 1, headers, rows: staged });
  await store.saveErrors(meta, errors);
  return meta;
}

const err = (row: number, column: number | undefined, ar: string): ImportRowError => ({ row, column, code: 'x', message: { ar, en: ar } });

/** An Express-like response over a PassThrough that collects the body. */
function memoryResponse(): { res: Response; body: () => Buffer; headers: Record<string, string> } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  const headers: Record<string, string> = {};
  const res = Object.assign(stream, {
    headersSent: false,
    status: () => res,
    setHeader: (k: string, v: string) => (headers[k.toLowerCase()] = String(v)),
    removeHeader: (k: string) => delete headers[k.toLowerCase()],
  }) as unknown as Response;
  return { res, body: () => Buffer.concat(chunks), headers };
}

describe('error file', () => {
  it('joins the staged rows with their errors in one pass: only failing rows, in order, reasons and red cells', async () => {
    const meta = await stage(30, [
      err(3, 1, 'رقم المحمول غير صحيح'),
      err(7, 0, 'الاسم مطلوب'),
      err(7, 2, 'التاريخ غير صحيح'),
      err(30, undefined, 'مشكلة في الصف'),
      err(99, 0, 'صف غير موجود'),
    ]);
    expect(await store.hasErrors(meta)).toBe(true);
    const exporter = new ExportService();
    const out = memoryResponse();
    await exporter.stream(out.res, (sink) => writeErrorWorkbook(sink, meta.headers, failingRows(store.chunks(meta, 4), store.errorChunks(meta, 2)), 'ar'));
    expect(exporter.load).toEqual({ running: 0, queued: 0 });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out.body() as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.views[0]?.rightToLeft).toBe(true);
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual(['سبب الخطأ', ...headers]);
    expect(ws.rowCount).toBe(4);
    expect([2, 3, 4].map((r) => ws.getRow(r).getCell(2).value)).toEqual(['طالب 3', 'طالب 7', 'طالب 30']);
    expect(String(ws.getRow(3).getCell(1).value)).toBe('«الاسم»: الاسم مطلوب\n«تاريخ الميلاد»: التاريخ غير صحيح');
    expect((ws.getRow(2).getCell(3).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFC7CE');
    expect(ws.getRow(3).getCell(4).value).toBeInstanceOf(Date);
  });

  it('a job without errors has no error file; a fresh run replaces the previous errors', async () => {
    const meta = await stage(3, []);
    expect(await store.hasErrors(meta)).toBe(false);
    const chunks: ImportRowError[][] = [];
    for await (const c of store.errorChunks(meta, 10)) chunks.push(c);
    expect(chunks).toEqual([]);
    await store.saveErrors(meta, [err(2, 0, 'x')]);
    await store.saveErrors(meta, [err(3, 0, 'y')]);
    const again: ImportRowError[] = [];
    for await (const c of store.errorChunks(meta, 10)) again.push(...c);
    expect(again.map((e) => e.row)).toEqual([3]);
  });

  it('a download cancelled by the client gives its export slot back', async () => {
    const meta = await stage(2_000, Array.from({ length: 2_000 }, (_, i) => err(i + 2, 0, 'خطأ')));
    const exporter = new ExportService();
    const out = memoryResponse();
    out.res.destroy(); // the client went away before the first byte
    await exporter.stream(out.res, (sink) => writeErrorWorkbook(sink, meta.headers, failingRows(store.chunks(meta, 500), store.errorChunks(meta, 500)), 'en'));
    expect(exporter.load).toEqual({ running: 0, queued: 0 });
  });

  it('10 000 rows × 30 columns, every cell failing, streams under a 96 MB heap', () => {
    const child = fileURLToPath(new URL('./error-file-child.ts', import.meta.url));
    const r = spawnSync(process.execPath, ['--max-old-space-size=96', '--import', 'tsx', child, join(dir, 'big'), '10000', '30'], {
      encoding: 'utf8',
      timeout: 180_000,
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    expect(r.stderr).not.toMatch(/heap out of memory/i);
    expect(r.status).toBe(0);
    const res = JSON.parse(r.stdout.trim().split('\n').pop()!) as { bytes: number; peakHeapMb: number; ms: number };
    expect(res.bytes).toBeGreaterThan(1_000_000);
  }, 180_000);
});
