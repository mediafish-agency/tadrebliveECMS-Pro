/**
 * The history backfill (docs/ACCOUNTING.md §10): post what happened before accounting existed, dated on the real dates,
 * in resumable steps — students (charges and their applications, the opening debt) → payments → refunds → walk-in sales →
 * paid goods receipts → stock → the queue (what was recorded meanwhile, as history). Each chunk is one transaction that
 * also saves its cursor (acc_settings.backfill_cursor) and the progress (acc_settings.backfill): a crash or a time budget
 * resumes where it stopped; a second run posts nothing new. The end marks the center `backfilled` (stage `opening`): it
 * goes live only with the go-live step (golive.ts). It runs by itself at night (AccountingBackfillJob, jobs.ts: a time
 * budget per center that covers the queue drain and the verification too) and with the CLI (`acc-backfill --all --apply`
 * right after the deploy, any hour).
 * `dryRun`: every chunk in a short transaction of its own, rolled back once counted (no row lock on students or stock;
 * the count is what this chunk wrote, by id, never a count of the whole journal), plus the subledger's own identities (a
 * receipt's amount = Σ allocations + unallocated + refunded, a refund = Σ its sources): what would be posted, and what
 * would not reconcile. A center already backfilled walks no chunk (its operations post as they happen): only the
 * identities.
 */
import { sql } from 'drizzle-orm';
import { ACC_LIMITS, cairoToday, type AccBackfillStatus, type AccReconciliation } from '@ecms/shared';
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

/**
 * The read-only identities the reconciliation depends on (docs/ACCOUNTING.md §9, the SQL given there for production): a
 * posted receipt whose amount ≠ Σ allocations + unallocated + refunded, a posted refund whose amount ≠ Σ its sources.
 */
export const INVARIANT_SQL = sql`
  select 'payment' as kind, p.id, p.receipt_no as no, p.amount::float8 as amount,
    (p.unallocated_amount + p.refunded_amount + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0))::float8 as parts
  from payments p
  where p.state = 'posted'
    and p.amount <> p.unallocated_amount + p.refunded_amount + coalesce((select sum(pa.amount) from payment_allocations pa where pa.payment_id = p.id), 0)
  union all
  select 'refund', r.id, r.refund_no, r.amount::float8, coalesce((select sum(s.amount) from refund_sources s where s.refund_id = r.id), 0)::float8
  from refunds r
  where r.state = 'posted' and r.amount <> coalesce((select sum(s.amount) from refund_sources s where s.refund_id = r.id), 0)
  order by 1, 2
  limit 200`;

export interface InvariantBreak {
  kind: 'payment' | 'refund';
  id: number;
  no: string;
  amount: number;
  parts: number;
}

export interface BackfillOptions {
  /** count in rolled-back savepoints: nothing is written */
  dryRun?: boolean;
  /** rows per chunk */
  chunk?: number;
  /** the Cairo day (default today) */
  asOf?: string;
  /**
   * the time budget (the night job): no chunk, drain round or verification starts after it — the next run resumes. The
   * verification itself is bounded by ACC_LIMITS.reconcileTimeoutMs.
   */
  maxMs?: number;
  onProgress?: (s: AccBackfillStatus) => void;
}

export interface BackfillResult {
  status: AccBackfillStatus;
  /** entries and lines written (in a dry run: that would be) */
  entries: number;
  lines: number;
  /** the reconciliation after an apply that finished (null: a dry run, or stopped by the time budget) */
  reconciliation: AccReconciliation | null;
  /** the subledger identities that do not hold (each one is a mismatch the reconciliation will show) */
  invariants: InvariantBreak[];
  /** dry run: the chunks that failed (none = the apply would run) */
  errors: { step: string; after: number; error: string }[];
  /** the verdict: finished, no failing chunk, every check but the queue ok (apply) / no identity broken (dry run) */
  ok: boolean;
  /** dry run: the center is backfilled already — no chunk walked */
  alreadyBackfilled?: boolean;
}

/** The entries and lines written since `top` (an acc_entries id): by the primary key and the lines' entry index. */
const since = (conn: TenantConn, top: number) => one<{ e: number; l: number }>(conn, sql`
  select (select count(*) from acc_entries where id > ${top})::int as e, (select count(*) from acc_lines where entry_id > ${top})::int as l`);
const topEntry = async (conn: TenantConn): Promise<number> => (await one<{ m: number }>(conn, sql`select coalesce(max(id), 0)::int as m from acc_entries`))!.m;

async function saveStatus(tx: TenantConn, s: AccBackfillStatus, cursor: Record<string, number> | null): Promise<void> {
  await tx.execute(sql`
    update acc_settings set backfill = ${JSON.stringify(s)}::jsonb ${cursor ? sql`, backfill_cursor = ${JSON.stringify(cursor)}::jsonb` : sql``}, updated_at = now()
    where id = 1`);
}

async function runChunk(tx: TenantConn, step: Step, ids: number[], asOf: string, lock: boolean): Promise<void> {
  const pc = await postingContext(tx, asOf);
  switch (step) {
    case 'students': await syncStudents(tx, pc, ids, { asOf, mode: 'backfill', lock }); break;
    case 'payments': for (const id of ids) await postPayment(tx, pc, id); break;
    case 'refunds': for (const id of ids) await postRefund(tx, pc, id); break;
    case 'cash_sales': for (const id of ids) await postCashSale(tx, pc, id); break;
    case 'receipts': for (const id of ids) await postReceiptPaid(tx, pc, id); break;
    case 'stock': await syncItems(tx, pc, ids, { asOf, mode: 'backfill', lock }); break;
  }
}

/** Run the backfill of one center on `db` (a pool handle, not a transaction). */
export async function runBackfill(db: TenantConn, opts: BackfillOptions = {}): Promise<BackfillResult> {
  return opts.dryRun ? dryRun(db, opts) : apply(db, opts);
}

async function dryRun(db: TenantConn, opts: BackfillOptions): Promise<BackfillResult> {
  const asOf = opts.asOf ?? cairoToday();
  const chunk = opts.chunk ?? 100;
  const status: AccBackfillStatus = { state: 'running', step: null, done: 0, total: 0, startedAt: new Date().toISOString(), finishedAt: null, result: null, error: null };
  const errors: BackfillResult['errors'] = [];
  let entries = 0;
  let lines = 0;
  const done = await one<{ yes: boolean }>(db, sql`select backfilled_at is not null or live as yes from acc_settings where id = 1`);
  if (!done?.yes) {
    for (const step of BACKFILL_STEPS) {
      status.step = step;
      status.done = 0;
      status.total = (await one<{ n: number }>(db, STEP_SQL[step].count))?.n ?? 0;
      let after = 0;
      for (;;) {
        const ids = (await rows<{ id: number }>(db, STEP_SQL[step].list(after, chunk))).map((r) => r.id);
        if (!ids.length) break;
        // a short transaction per chunk, rolled back once what it wrote is counted (by id: never the whole journal)
        try {
          await db.transaction(async (t) => {
            const tx = t as unknown as TenantConn;
            const top = await topEntry(tx);
            await runChunk(tx, step, ids, asOf, false);
            const c = await since(tx, top);
            entries += c!.e;
            lines += c!.l;
            throw new RollbackChunk();
          });
        } catch (e) {
          if (!(e instanceof RollbackChunk)) errors.push({ step, after, error: e instanceof Error ? e.message : String(e) });
        }
        after = ids.at(-1)!;
        status.done += ids.length;
        opts.onProgress?.({ ...status });
        if (ids.length < chunk) break;
      }
    }
  }
  const invariants = await rows<InvariantBreak>(db, INVARIANT_SQL);
  status.state = 'done';
  status.finishedAt = new Date().toISOString();
  return { status, entries, lines, reconciliation: null, invariants, errors, ok: !errors.length && !invariants.length, alreadyBackfilled: !!done?.yes };
}

class RollbackChunk extends Error {}

async function apply(db: TenantConn, opts: BackfillOptions): Promise<BackfillResult> {
  const asOf = opts.asOf ?? cairoToday();
  const chunk = opts.chunk ?? 100;
  const started = Date.now();
  const top = await topEntry(db);
  const settings = await one<{ cursor: Record<string, number> }>(db, sql`select backfill_cursor as cursor from acc_settings where id = 1`);
  const cursor: Record<string, number> = Object.assign({}, settings?.cursor);
  const status: AccBackfillStatus = { state: 'running', step: null, done: 0, total: 0, startedAt: new Date().toISOString(), finishedAt: null, result: null, error: null };
  const inTx = <T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> => db.transaction(async (tx) => fn(tx as unknown as TenantConn));
  const written = async () => {
    const n = await since(db, top);
    return { e: n?.e ?? 0, l: n?.l ?? 0 };
  };
  const over = () => !!opts.maxMs && Date.now() - started > opts.maxMs;
  // the time budget: stop between chunks (or before the drain / the verification), the next run resumes from the cursor
  const stop = async (): Promise<BackfillResult> => {
    await inTx((tx) => saveStatus(tx, status, cursor));
    const w = await written();
    return { status, entries: w.e, lines: w.l, reconciliation: null, invariants: [], errors: [], ok: false };
  };
  try {
    await inTx((tx) => saveStatus(tx, status, null));
    for (const step of BACKFILL_STEPS) {
      status.step = step;
      status.done = 0;
      status.total = (await one<{ n: number }>(db, STEP_SQL[step].count))?.n ?? 0;
      for (;;) {
        if (over()) return await stop();
        const n = await inTx(async (tx) => {
          const ids = (await rows<{ id: number }>(tx, STEP_SQL[step].list(cursor[step] ?? 0, chunk))).map((r) => r.id);
          if (!ids.length) return 0;
          await runChunk(tx, step, ids, asOf, true);
          cursor[step] = ids.at(-1)!;
          status.done += ids.length;
          await saveStatus(tx, status, cursor);
          return ids.length;
        });
        opts.onProgress?.({ ...status });
        if (n < chunk) break;
      }
    }
    // what was recorded meanwhile (queued: the center is not live), as history — within the budget
    status.step = 'queue';
    if (over()) return await stop();
    const drained = await drainQueue(db, { force: true, mode: 'backfill', maxRounds: 1000, asOf, deadline: opts.maxMs ? started + opts.maxMs : undefined });
    if (drained.cut) return await stop();
    status.step = 'verify';
    if (over()) return await stop();
    const reconciliation = await inTx(async (tx) => {
      await tx.execute(sql.raw(`set local statement_timeout = ${ACC_LIMITS.reconcileTimeoutMs}`));
      return reconcile(tx, asOf);
    });
    const invariants = await rows<InvariantBreak>(db, INVARIANT_SQL);
    status.state = 'done';
    status.finishedAt = new Date().toISOString();
    status.result = reconciliation;
    await inTx(async (tx) => {
      await saveStatus(tx, status, null);
      await tx.execute(sql`update acc_settings set backfilled_at = coalesce(backfilled_at, now()), reconcile = ${JSON.stringify(reconciliation)}::jsonb, reconcile_at = now() where id = 1`);
    });
    const w = await written();
    const ok = reconciliation.checks.filter((c) => c.key !== 'queue').every((c) => c.ok);
    return { status, entries: w.e, lines: w.l, reconciliation, invariants, errors: [], ok };
  } catch (e) {
    status.state = 'failed';
    status.error = e instanceof Error ? e.message : String(e);
    await inTx((tx) => saveStatus(tx, status, null)).catch(() => undefined);
    throw e;
  }
}
