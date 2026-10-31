/**
 * The posting outbox acc_queue (docs/ACCOUNTING.md §3): rows written by the migration's triggers in the business
 * transaction itself — (student | payment | refund | cash_sale | receipt | item, id, tx_id).
 *   - the flusher (before the outermost commit of every runInTx): one check of the transaction-local flag the triggers
 *     set; when set, this transaction's rows, inside a savepoint — a failure is logged and rolled back to it (the rows
 *     stay), the business write commits;
 *   - drainQueue (the sweep, the daily pass, the backfill's last step, the specs): the rows of other transactions,
 *     claimed FOR UPDATE SKIP LOCKED, oldest first, each kind in its own savepoint (a failing row is retried later with
 *     its error recorded, never blocking the others).
 * Nothing posts while the center is not `live` (its backfill first posts the history, then drains).
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { cairoToday } from '@ecms/shared';
import { maybeCtx, registerBeforeCommit, type ReqCtx } from '../core/tenancy/tenant-context.js';
import type { TenantConn } from '../db/types.js';
import { one, pgArray, rows } from '../modules/billing/sql.js';
import { postCashSale, postPayment, postReceiptPaid, postRefund } from './documents.js';
import { postingContext, type PostingContext } from './post.js';
import { syncItems } from './sync-items.js';
import { syncStudents, type SyncMode } from './sync-students.js';

const log = new Logger('Accounting');

export type QueueKind = 'student' | 'payment' | 'refund' | 'cash_sale' | 'receipt' | 'item';
export interface QueueRow {
  kind: QueueKind;
  refId: number;
}

/**
 * Specs only: faults injected into the flusher's posting (`probeFault`: at the start of its savepoint, once the flag said
 * there is work) and into a row's posting (docs/ACCOUNTING.md §3: the business write must still commit).
 */
export const accFlushTestHooks: { probeFault: (() => void) | null; rowFault: ((rows: readonly QueueRow[]) => void) | null } = { probeFault: null, rowFault: null };

const DOCS: readonly QueueKind[] = ['payment', 'refund', 'cash_sale', 'receipt'];
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/**
 * Post what these rows stand for. Returns the rows done (a student or item another transaction holds is not: it stays
 * queued). Documents first, then the students and the items.
 */
export async function processRows(
  tx: TenantConn, pc: PostingContext, list: readonly QueueRow[], opts: { mode: SyncMode; skipLocked: boolean; asOf?: string },
): Promise<QueueRow[]> {
  accFlushTestHooks.rowFault?.(list);
  const done: QueueRow[] = [];
  const asOf = opts.asOf ?? pc.today;
  // an offline operation's date dates its own documents; what is due is decided by today, or a charge recognised since would be reversed
  const offline = maybeCtx()?.offline;
  const of = (k: QueueKind) => [...new Set(list.filter((r) => r.kind === k).map((r) => r.refId))].sort((a, b) => a - b);
  for (const id of of('payment')) await postPayment(tx, pc, id);
  for (const id of of('refund')) await postRefund(tx, pc, id);
  for (const id of of('cash_sale')) await postCashSale(tx, pc, id);
  for (const id of of('receipt')) await postReceiptPaid(tx, pc, id);
  done.push(...list.filter((r) => DOCS.includes(r.kind)));
  const students = await syncStudents(tx, pc, of('student'), { asOf: offline ? cairoToday() : asOf, on: offline ? asOf : undefined, mode: opts.mode, skipLocked: opts.skipLocked });
  done.push(...students.map((refId) => ({ kind: 'student' as const, refId })));
  const items = await syncItems(tx, pc, of('item'), { asOf, mode: opts.mode, skipLocked: opts.skipLocked });
  done.push(...items.map((refId) => ({ kind: 'item' as const, refId })));
  return done;
}

async function deleteRows(tx: TenantConn, list: readonly QueueRow[], own: boolean): Promise<void> {
  if (!list.length) return;
  await tx.execute(sql`
    delete from acc_queue q using unnest(${pgArray(list.map((r) => r.kind))}::text[], ${pgArray(list.map((r) => r.refId))}::bigint[]) as d(kind, ref_id)
    where q.kind = d.kind and q.ref_id = d.ref_id ${own ? sql`and q.tx_id = txid_current()` : sql``}`);
}

/**
 * This transaction's queue rows, posted now (the flusher's work; specs call it directly). Nothing when the transaction
 * wrote no queue row (one query; no xid assigned = nothing written) or the center is not live.
 */
export async function flushOwn(tx: TenantConn, asOf?: string): Promise<number> {
  const list = await rows<QueueRow>(tx, sql`
    select q.kind, q.ref_id as "refId" from acc_queue q
    where q.tx_id = txid_current_if_assigned() and (select live from acc_settings where id = 1)`);
  if (!list.length) return 0;
  const pc = await postingContext(tx);
  const done = await processRows(tx, pc, list, { mode: 'live', skipLocked: true, asOf });
  await deleteRows(tx, done, true);
  return done.length;
}

/** The deferred balance check of the entries written so far, now (so a bad posting fails inside its savepoint). */
export async function checkBalancedNow(tx: TenantConn): Promise<void> {
  await tx.execute(sql`set constraints acc_entries_balanced immediate`);
  await tx.execute(sql`set constraints acc_entries_balanced deferred`);
}

/**
 * The before-commit flusher (core/tenancy/tenant-context.ts). Every tenant transaction pays one round trip: the
 * transaction-local flag `ecms.acc_dirty` that the queue triggers set (ecms_acc_mark, tenant migration 0025) — a
 * transaction that queued nothing (every read, most writes) stops there. That read is never caught: when it fails (the
 * transaction is already aborted by a statement the business code swallowed, or the statement was cancelled) the error
 * goes to the core, which fails the request loudly (no core savepoint: fail closed) — never a COMMIT that quietly rolls
 * back an aborted transaction while the request answers 200. A transaction that queued something gets a savepoint of
 * its own: its rows are posted inside it, and whatever fails there (a posting, the balance check made immediate) rolls
 * back to it and is logged — the business write commits and its queue rows stay for the sweep.
 */
const flusher = {
  always: true,
  hasDbWork: (): boolean => false,
  async flush(tx: TenantConn, c: ReqCtx): Promise<void> {
    if (c.kind !== 'tenant') return;
    // a center not migrated yet has no trigger: the flag is never set there
    const dirty = (await one<{ d: boolean }>(tx, sql`select coalesce(current_setting('ecms.acc_dirty', true), '') = '1' as d`))?.d ?? false;
    if (!dirty) return;
    try {
      await tx.transaction(async (sp) => {
        accFlushTestHooks.probeFault?.();
        const s = sp as unknown as TenantConn;
        await flushOwn(s);
        await checkBalancedNow(s);
      });
    } catch (e) {
      log.warn(`posting left to the sweep (the business write is kept): ${errText(e)}`);
    }
  },
};
registerBeforeCommit(flusher);

export interface DrainResult {
  done: number;
  failed: number;
  left: number;
  /** stopped by the deadline with rows still claimable */
  cut?: boolean;
}

/**
 * Drain the queue rows of other transactions (oldest first, `batch` per round, at most `maxRounds` rounds), each round
 * in its own transaction on `db`. A kind that fails is rolled back to its savepoint, its rows marked (tries, error) and
 * left for the next sweep. Nothing while the center is not live (unless `force`: the backfill's own run).
 */
export async function drainQueue(
  db: TenantConn, opts: { batch?: number; maxRounds?: number; mode?: SyncMode; force?: boolean; asOf?: string; deadline?: number } = {},
): Promise<DrainResult> {
  const batch = opts.batch ?? 200;
  const out: DrainResult = { done: 0, failed: 0, left: 0 };
  for (let round = 0; round < (opts.maxRounds ?? 50); round++) {
    if (opts.deadline && Date.now() > opts.deadline) {
      out.cut = true;
      break;
    }
    const r = await db.transaction(async (tx) => {
      const t = tx as unknown as TenantConn;
      const live = await one<{ live: boolean }>(t, sql`select live from acc_settings where id = 1`);
      if (!live?.live && !opts.force) return null;
      const claimed = await rows<QueueRow & { tries: number }>(t, sql`
        select kind, ref_id as "refId", tries from acc_queue
        where tx_id <> txid_current()
        order by tries, queued_at, kind, ref_id
        limit ${batch}
        for update skip locked`);
      if (!claimed.length) return { done: 0, failed: 0, claimed: 0 };
      const pc = await postingContext(t, cairoToday());
      let done = 0;
      let failed = 0;
      // one savepoint per kind: a failing kind never blocks the others
      const kinds = [...new Set(claimed.map((c) => c.kind))];
      const attempt = async (part: QueueRow[]): Promise<number> => t.transaction(async (sp) => {
        const s = sp as unknown as TenantConn;
        const d = await processRows(s, pc, part, { mode: opts.mode ?? 'live', skipLocked: true, asOf: opts.asOf });
        await deleteRows(s, d, false);
        await checkBalancedNow(s);
        return d.length;
      });
      for (const k of kinds) {
        const part = claimed.filter((c) => c.kind === k);
        try {
          done += await attempt(part);
        } catch {
          // a failing kind: row by row, so one bad row never holds back the others
          for (const row of part) {
            try {
              done += await attempt([row]);
            } catch (e) {
              failed++;
              await t.execute(sql`update acc_queue set tries = tries + 1, last_error = ${errText(e)} where kind = ${row.kind} and ref_id = ${row.refId}`);
              log.warn(`posting ${row.kind} #${row.refId} failed, retried later: ${errText(e)}`);
            }
          }
        }
      }
      return { done, failed, claimed: claimed.length };
    });
    if (!r) break;
    out.done += r.done;
    out.failed += r.failed;
    if (r.claimed < batch || r.done === 0) break;
  }
  const left = await one<{ n: number }>(db, sql`select count(*)::int as n from acc_queue`);
  out.left = left?.n ?? 0;
  return out;
}

/** Queue every student whose charges fell due and are not recognised yet (the daily accrual). */
export async function queueDueStudents(db: TenantConn, asOf: string): Promise<number> {
  const r = await rows<{ n: number }>(db, sql`
    with due as (
      select distinct i.student_id from installments i
      left join acc_charge_state st on st.installment_id = i.id
      where (i.state in ('open', 'paid') and i.due_date <= ${asOf}::date and coalesce(st.accrued, 0) <> greatest(i.amount - i.discount_amount, 0))
    ),
    ins as (
      insert into acc_queue (kind, ref_id, tx_id) select 'student', student_id, 0 from due
      on conflict (kind, ref_id) do nothing
      returning 1
    )
    select count(*)::int as n from ins`);
  return r[0]?.n ?? 0;
}
