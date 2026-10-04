/**
 * Child process for limits.spec.ts: parse each `<csv|xlsx>:<path>` argument under the heap limit the parent
 * started us with and print one JSON line per file — the HTTP status/code the parse ended with, and the peak heap.
 * A parser that materializes the sheet dies here with "JavaScript heap out of memory" instead.
 */
import { readFileSync } from 'node:fs';
import { readCsv } from '../../src/import-export/parse/csv-reader.js';
import { readXlsx } from '../../src/import-export/parse/xlsx-reader.js';

let peak = 0;
const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 2);

for (const arg of process.argv.slice(2)) {
  const [kind, path] = arg.split(/:(.*)/s) as [string, string];
  const buf = readFileSync(path);
  const t0 = Date.now();
  let out: Record<string, unknown>;
  try {
    const sheet = kind === 'csv' ? await readCsv(buf, 1) : await readXlsx(buf, undefined, 1);
    out = { ok: true, rows: sheet.rows.length };
  } catch (e) {
    const err = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    out = { status: err.getStatus?.(), code: err.getResponse?.().code, error: err.getStatus ? undefined : String(e) };
  }
  peak = Math.max(peak, process.memoryUsage().heapUsed);
  console.log(JSON.stringify({ file: path, ms: Date.now() - t0, peakHeapMb: Math.round(peak / 2 ** 20), ...out }));
}
clearInterval(sample);
