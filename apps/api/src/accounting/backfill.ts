/**
 * The history backfill (docs/ACCOUNTING.md §10): post what happened before accounting existed, dated on the real dates,
 * in resumable steps. Each chunk is one transaction that also saves its cursor (acc_settings.backfill_cursor) and the
 * progress (acc_settings.backfill): a crash resumes where it stopped; a second run posts nothing new (document keys and
 * the diff state). Steps: students (charges, their applications, the opening debt) → payments → refunds → walk-in sales →
 * paid goods receipts → stock → live (the queue drained) → verify (the reconciliation, stored and returned).
 * `dryRun`: everything runs in transactions that are rolled back, and the result tells what would be posted.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, type AccBackfillStatus, type AccReconciliation } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { one, rows } from '../modules/billing/sql.js';
import { postCashSale, postPayment, postReceiptPaid, postRefund } from './documents.js';
import { postingContext } from './post.js';
import { drainQueue } from './queue.js';
import { reconcile } from './reconcile.js';
import { syncItems } from './sync-items.js';
import { syncStudents } from './sync-students.js';

export const BACKFILL_STEPS = ['students', 'payments', 'refunds', 'cash_sales', 'receipts', 'stock'] as const;
type Step = (typeof BACKFILL_STEPS)[number];

const STEP_SQL: Record<Step, { list: (after: number, limit: number) => ReturnType<typeof sql>; count: ReturnType<typeof sql> }> = {
  students: {
    list: (after, limit) => sql`select id from students where id > ${after} and exists (select 1 from installments i where i.student_id = students.id) order by id limit ${limit}`,
    count: sql`select count(*)::int as n from students where exists (select 1 from installments i where i.student_id = students.id)`,
  },
  payments: { list: (a, l) => sql`select id from payments where id > ${a} order by id limit ${l}`, count: sql`select count(*)::int as n from payments` },
  refunds: { list: (a, l) => sql`select id from refunds where id > ${a} order by id limit ${l}`, count: sql`select count(*)::int as n from refunds` },
  cash_sales: { list: (a, l) => sql`select id from inv_cash_sales where id > ${a} order by id limit ${l}`, count: sql`select count(*)::int as n from inv_cash_sales` },
  receipts: { list: (a, l) => sql`select id from inv_receipts where id > ${a} and paid_account_id is not null order by id limit ${l}`, count: sql`select count(*)::int as n from inv_receipts where paid_account_id is not null` },
  stock: { list: (a, l) => sql`select distinct item_id as id from inv_stock where item_id > ${a} order by item_id limit ${l}`, count: sql`select count(distinct item_id)::int as n from inv_stock` },
};

export interface BackfillOptions {
  /** roll every transaction back: report what would be posted */
  dryRun?: boolean;
  /** rows per transaction */
  chunk?: number;
  /** the Cairo day (default today) */
  asOf?: string;
  /** progress callback (the CLI prints it) */
  onProgress?: (s: AccBackfillStatus) => void;
}

export interface BackfillResult {
  status: AccBackfillStatus;
  /** entries and lines written (in a dry run: that would be) */
  entries: number;
  lines: number;
  reconciliation: AccReconciliation;
}

class DryRunRollback extends Error {
  constructor(readonly payload: unknown) {
    super('dry run rolled back');
  }
}

async function saveStatus(tx: TenantConn, s: AccBackfillStatus, cursor: Record<string, number> | null): Promise<void> {
  await tx.execute(sql`
    update acc_settings set backfill = ${JSON.stringify(s)}::jsonb ${cursor ? sql`, backfill_cursor = ${JSON.stringify(cursor)}::jsonb` : sql``}, updated_at = now()
    where id = 1`);
}

/**
 * Run the backfill of one center on `db` (a pool handle, not a transaction). Safe to run again; a center already live
 * gets its missing history only (nothing when complete).
 */
export async function runBackfill(db: TenantConn, opts: BackfillOptions = {}): Promise<BackfillResult> {
  const asOf = opts.asOf ?? cairoToday();
  const chunk = opts.chunk ?? 100;
  const dry = !!opts.dryRun;
  const before = await one<{ e: number; l: number }>(db, sql`select (select count(*) from acc_entries)::int as e, (select count(*) from acc_lines)::int as l`);
  const settings = await one<{ cursor: Record<string, number> }>(db, sql`select backfill_cursor as cursor from acc_settings where id = 1`);
  const cursor: Record<string, number> = dry ? {} : { ...(settings?.cursor ?? {}) };
  const status: AccBackfillStatus = { state: 'running', step: null, done: 0, total: 0, startedAt: new Date().toISOString(), finishedAt: null, result: null, error: null };
  let written = { e: 0, l: 0 };

  // in a dry run every step runs inside ONE transaction that is rolled back at the end (the counts come from it)
  const inTx = async <T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> => db.transaction(async (tx) => fn(tx as unknown as TenantConn));

  const work = async (tx0: TenantConn | null): Promise<AccReconciliation> => {
    const run = <T>(fn: (tx: TenantConn) => Promise<T>) => (tx0 ? fn(tx0) : inTx(fn));
    if (!dry) await run((tx) => saveStatus(tx, status, null));
    for (const step of BACKFILL_STEPS) {
      status.step = step;
      status.done = 0;
      status.total = (await one<{ n: number }>(tx0 ?? db, STEP_SQL[step].count))?.n ?? 0;
      for (;;) {
        const n = await run(async (tx) => {
          const ids = (await rows<{ id: number }>(tx, STEP_SQL[step].list(cursor[step] ?? 0, chunk))).map((r) => r.id);
          if (!ids.length) return 0;
          const pc = await postingContext(tx, asOf);
          switch (step) {
            case 'students': await syncStudents(tx, pc, ids, { asOf, mode: 'backfill', lock: !dry }); break;
            case 'payments': for (const id of ids) await postPayment(tx, pc, id); break;
            case 'refunds': for (const id of ids) await postRefund(tx, pc, id); break;
            case 'cash_sales': for (const id of ids) await postCashSale(tx, pc, id); break;
            case 'receipts': for (const id of ids) await postReceiptPaid(tx, pc, id); break;
            case 'stock': await syncItems(tx, pc, ids, { asOf, mode: 'backfill', lock: !dry }); break;
          }
          cursor[step] = ids.at(-1)!;
          status.done += ids.length;
          if (!dry) await saveStatus(tx, status, cursor);
          return ids.length;
        });
        opts.onProgress?.({ ...status });
        if (n < chunk) break;
      }
    }
    // live: what was recorded meanwhile posts now (dated today), then the check
    status.step = 'live';
    await run(async (tx) => {
      await tx.execute(sql`update acc_settings set live = true where id = 1`);
    });
    if (!tx0) await drainQueue(db, { force: true, mode: 'live', maxRounds: 1000, asOf });
    status.step = 'verify';
    return reconcile(tx0 ?? db, asOf);
  };

  try {
    let reconciliation: AccReconciliation;
    if (dry) {
      try {
        await inTx(async (tx) => {
          const r = await work(tx);
          const after = await one<{ e: number; l: number }>(tx, sql`select (select count(*) from acc_entries)::int as e, (select count(*) from acc_lines)::int as l`);
          throw new DryRunRollback({ r, after });
        });
        throw new Error('backfill dry run: not rolled back');
      } catch (e) {
        if (!(e instanceof DryRunRollback)) throw e;
        const p = e.payload as { r: AccReconciliation; after: { e: number; l: number } };
        reconciliation = p.r;
        written = { e: p.after.e - (before?.e ?? 0), l: p.after.l - (before?.l ?? 0) };
      }
    } else {
      reconciliation = await work(null);
      const after = await one<{ e: number; l: number }>(db, sql`select (select count(*) from acc_entries)::int as e, (select count(*) from acc_lines)::int as l`);
      written = { e: (after?.e ?? 0) - (before?.e ?? 0), l: (after?.l ?? 0) - (before?.l ?? 0) };
    }
    status.state = 'done';
    status.finishedAt = new Date().toISOString();
    status.result = reconciliation;
    if (!dry) await inTx((tx) => saveStatus(tx, status, null));
    return { status, entries: written.e, lines: written.l, reconciliation };
  } catch (e) {
    status.state = 'failed';
    status.error = e instanceof Error ? e.message : String(e);
    if (!dry) await inTx((tx) => saveStatus(tx, status, null)).catch(() => undefined);
    throw e;
  }
}
