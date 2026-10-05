/**
 * Child process for error-file.spec.ts: stage `rows` rows × `cols` columns where EVERY cell failed validation,
 * then stream the error file into a byte counter, under the heap limit the parent gave us. Prints one JSON line.
 */
import '../core/test-env.js';
import { Writable } from 'node:stream';
import type { ImportRowError } from '@ecms/shared';
import { ResponseSink } from '../../src/registry/export/response-sink.js';
import { type ImportJobMeta, ImportStore } from '../../src/import-export/store/import-store.js';
import { failingRows, writeErrorWorkbook } from '../../src/import-export/xlsx/error-workbook.js';

const [dir, rowsArg, colsArg] = process.argv.slice(2) as [string, string, string];
process.env['IMPORT_DIR'] = dir;
const rows = Number(rowsArg);
const cols = Number(colsArg);

let peak = 0;
const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 2);

const store = new ImportStore();
const headers = Array.from({ length: cols }, (_, i) => `عمود ${i + 1}`);
const jobId = await store.create('limits', Buffer.from('x'), 'csv');
const meta: ImportJobMeta = {
  jobId, tenantId: 1, tenantSlug: 'limits', userId: 1, model: 'student', fileName: 'كبير.xlsx', kind: 'csv', sheets: ['CSV'],
  sheet: 'CSV', headerRow: 1, headers, rowCount: rows, createdAt: new Date().toISOString(), committedAt: null,
};
// staged rows, written in slices like the upload does
const sheetRows = Array.from({ length: rows }, (_, r) => ({ rowNo: r + 2, cells: headers.map((_, c) => `قيمة ${r}-${c}`) }));
await store.writeRows('limits', jobId, { sheets: ['CSV'], sheet: 'CSV', headerRow: 1, headers, rows: sheetRows });
sheetRows.length = 0;
const out = await store.openErrors(meta);
for (let r = 0; r < rows; r++) {
  const errs: ImportRowError[] = headers.map((_, c) => ({
    row: r + 2, column: c, field: `f${c}`, code: 'invalid_mobile', value: `قيمة ${r}-${c}`,
    message: { ar: 'رقم المحمول غير صحيح — يجب أن يتكون من 11 رقمًا ويبدأ بـ 010/011/012/015', en: 'Invalid mobile number' },
  }));
  await out.append(errs);
}
await out.close();

let bytes = 0;
const sinkTarget = new Writable({
  write(chunk: Buffer, _enc, cb) {
    bytes += chunk.length;
    cb();
  },
});
const t0 = Date.now();
const before = process.memoryUsage().heapUsed;
peak = before;
const sink = new ResponseSink(sinkTarget);
await writeErrorWorkbook(sink, headers, failingRows(store.chunks(meta, 500), store.errorChunks(meta, 500)), 'ar');
sink.dispose();
clearInterval(sample);
console.log(JSON.stringify({ bytes, ms: Date.now() - t0, peakHeapMb: Math.round(peak / 2 ** 20), baseHeapMb: Math.round(before / 2 ** 20) }));
