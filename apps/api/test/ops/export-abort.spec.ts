/**
 * Review findings #5 / #14: an export whose client goes away must give its slot of the process-wide
 * Semaphore(2) back, so the next exports of every center do not hang forever.
 */
import { createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Response } from 'express';
import type { ExportRequest, FieldDef } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import { ExportService, writeCsv, writeXlsx } from '../../src/registry/export.service.js';
import type { CellValue, ExportColumn } from '../../src/registry/export/columns.js';
import type { ResponseSink } from '../../src/registry/export/response-sink.js';
import { Semaphore } from '../../src/registry/export/semaphore.js';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';

const COLUMNS: ExportColumn[] = ['a', 'b', 'c'].map((key) => ({
  key, header: key.toUpperCase(), width: 10, f: { type: 'char', label: { ar: key, en: key } } as unknown as FieldDef, cell: (v) => v as CellValue,
}));
const ROW: CellValue[] = ['x'.repeat(200), 'y'.repeat(200), 42];

/** Endless chunks of 2000 rows (like a 50k-row export), optionally blocked until `gate` resolves. */
async function* endless(gate?: Promise<void>): AsyncGenerator<CellValue[][]> {
  if (gate) await gate;
  for (;;) yield Array.from({ length: 2000 }, () => ROW);
}

const within = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p.then(() => 'settled' as const, () => 'settled' as const), new Promise<'hung'>((r) => setTimeout(() => r('hung'), ms))]);

describe('export slots over real HTTP', () => {
  let server: Server;
  let url = '';
  const exporter = new ExportService();
  const handlers = new Map<string, (res: Response, sink: ResponseSink) => Promise<void>>();
  const settled = new Map<string, Promise<void>>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const id = req.url!.slice(1);
      const work = handlers.get(id)!;
      settled.set(id, exporter.stream(res as unknown as Response, (sink) => {
        res.setHeader('Content-Type', 'text/csv');
        return work(res as unknown as Response, sink);
      }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  /** Start a download and cancel it after the first bytes (or right away). */
  function cancelled(id: string, afterFirstBytes = true): Promise<void> {
    return new Promise((resolve) => {
      const req = get(`${url}/${id}`, (res) => {
        if (!afterFirstBytes) return;
        res.once('data', () => {
          req.destroy();
          resolve();
        });
      });
      req.on('error', () => resolve());
      if (!afterFirstBytes) setTimeout(() => {
        req.destroy();
        resolve();
      }, 50);
    });
  }

  /** The server-side export promise of request `id` (wrapped: awaiting must not flatten it). */
  async function waitFor(id: string): Promise<{ done: Promise<void> }> {
    while (!settled.has(id)) await new Promise((r) => setTimeout(r, 5));
    return { done: settled.get(id)! };
  }

  it('cancelled CSV and xlsx downloads release their slot (3 in a row with only 2 slots)', async () => {
    for (const [i, kind] of (['csv', 'xlsx', 'csv'] as const).entries()) {
      const id = `cancel-${kind}-${i}`;
      handlers.set(id, (_res, sink) => (kind === 'csv' ? writeCsv(sink, COLUMNS, endless()) : writeXlsx(sink, COLUMNS, endless(), 'S', 'ar')));
      await cancelled(id);
      expect(await within((await waitFor(id)).done, 3000)).toBe('settled');
    }
    expect(exporter.load).toEqual({ running: 0, queued: 0 });
  });

  it('a stalled data source and a queued export are released when their clients go away', async () => {
    let unblock!: () => void;
    const blocked = new Promise<void>((r) => (unblock = r));
    for (const id of ['stall-1', 'stall-2']) handlers.set(id, (_res, sink) => writeCsv(sink, COLUMNS, endless(blocked)));
    handlers.set('queued', (_res, sink) => writeCsv(sink, COLUMNS, endless()));

    const c1 = cancelled('stall-1', false);
    const c2 = cancelled('stall-2', false);
    const s1 = (await waitFor('stall-1')).done;
    const s2 = (await waitFor('stall-2')).done;
    const c3 = cancelled('queued', false);
    const s3 = (await waitFor('queued')).done;
    await new Promise((r) => setTimeout(r, 20));
    expect(exporter.load).toEqual({ running: 2, queued: 1 });
    await Promise.all([c1, c2, c3]);
    expect(await within(Promise.all([s1, s2, s3]), 3000)).toBe('settled');
    expect(exporter.load).toEqual({ running: 0, queued: 0 });
    unblock();
  });
});

describe('Semaphore', () => {
  it('hands a released slot to the next waiter (no oversubscription) and drops aborted waiters', async () => {
    const gate = new Semaphore(1);
    let running = 0;
    let peak = 0;
    const job = async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    };
    const ac = new AbortController();
    const a = gate.run(job);
    const b = gate.run(job, ac.signal);
    const c = gate.run(job);
    ac.abort(new Error('client gone'));
    await expect(b).rejects.toThrow('client gone');
    await a;
    const d = gate.run(job); // arrives while c is being handed the slot
    await Promise.all([c, d]);
    expect(peak).toBe(1);
    expect({ running: gate.running, queued: gate.queued }).toEqual({ running: 0, queued: 0 });
  });
});

const NAME = process.env['ECMS_OPS_TEST_DB'] ?? process.env['ECMS_IMPORT_TEST_DB'] ?? 'a3';
async function tenantDbReady(): Promise<boolean> {
  const c = new pg.Client({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  try {
    await c.connect();
    await c.query('select 1 from students limit 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const ready = await tenantDbReady();

describe.skipIf(!ready)('ExportService.export with a client that is already gone', () => {
  const { db, pool } = devTenantDb(NAME);
  afterAll(() => pool.end());

  /** An Express-like response whose client disconnected while the ids were being queried. */
  function goneResponse(): Response {
    const stream = new PassThrough();
    stream.resume();
    const res = Object.assign(stream, { status: () => res, setHeader: () => undefined, headersSent: false }) as unknown as Response;
    stream.destroy();
    return res;
  }

  it('csv and xlsx exports return (and free their slot) instead of waiting forever', async () => {
    const exporter = new ExportService();
    const req = (format: 'csv' | 'xlsx'): ExportRequest => ({ domain: ['id', '<', 0], fields: ['nameAr'], format, lang: 'ar' });
    for (const format of ['csv', 'xlsx', 'csv', 'xlsx'] as const) {
      const p = withTenant(db, () => exporter.export('student', req(format), goneResponse()));
      expect(await within(p, 3000)).toBe('settled');
    }
    expect(exporter.load).toEqual({ running: 0, queued: 0 });
  });
});
