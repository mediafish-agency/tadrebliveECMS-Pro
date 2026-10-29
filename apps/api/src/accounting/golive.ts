/**
 * The go-live step «بدء الحسابات» (owner decision 2026-10-29; docs/ACCOUNTING.md §10.1). A center with history is not
 * live after 0025: its history is backfilled (stage `history`, by the night job or the CLI), then (stage `opening`) the
 * owner or accountant stops cash collection, counts, and enters the real balance of EVERY active treasury — the cash
 * box, the drawers, the bank, the wallets (422 acc_golive_incomplete otherwise) — confirming that cash collection is
 * stopped while they count (`cashStopped`, 422 acc_golive_cash_not_stopped): the counts are then as of the go-live
 * itself, and the differences are booked against the ledger at that moment. A failed last reconciliation must be
 * acknowledged (409 acc_golive_mismatch) — unless only its queue check failed (reconcileBlocksGoLive). Then:
 *   0. (the controller, before the transaction) the queue — operations recorded since the backfill — is drained as
 *      history in short transactions of its own, rows another transaction holds skipped;
 *   1. in the go-live transaction: the settings row locked (FOR UPDATE, for this short transaction only), what is still
 *      queued posted as history with SKIP LOCKED everywhere — a student another request holds stays queued and the
 *      sweep posts it once live (never a wait on a business transaction: no deadlock);
 *   2. each treasury's difference (real − ledger) posts against 3102 «جاري المالك» (what the owner took or added over the
 *      years and never recorded), one entry «أرصدة الخزائن عند بدء الحسابات»;
 *   3. the center goes live (stage `live`): from now on every operation posts at once, shifts and cash documents work.
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, reconcileBlocksGoLive, round2, type AccBackfillStatus, type AccGoLiveRequest, type AccGoLiveState, type AccReconciliation, type TreasuryKind,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { acct, postEntry, postingContext, type Line } from './post.js';
import { checkBalancedNow, drainQueue, processRows, type DrainResult, type QueueRow } from './queue.js';
import type { AccActor } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/** GET API.acc.goLive: the stage, the last reconciliation, and every active treasury with its ledger balance. */
export async function goLiveState(conn: TenantConn): Promise<AccGoLiveState> {
  const s = await one<{ live: boolean; backfilledAt: Date | null; backfill: AccBackfillStatus | null; reconcile: AccReconciliation | null; reconcileAt: Date | null }>(conn, sql`
    select live, backfilled_at as "backfilledAt", backfill, reconcile, reconcile_at as "reconcileAt" from acc_settings where id = 1`);
  const t = await rows<{ id: number; code: string; ar: string; en: string | null; kind: TreasuryKind; ledger: number }>(conn, sql`
    select a.id, a.code, a.name_ar as ar, a.name_en as en, a.treasury_kind as kind,
      coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = a.id), 0)::float8 as ledger
    from acc_accounts a where a.treasury_kind is not null and a.active order by a.code`);
  return {
    stage: s?.live ? 'live' : s?.backfilledAt ? 'opening' : 'history',
    backfill: s?.backfill ?? null,
    lastReconcile: s?.reconcile ?? null,
    reconcileAt: toIso(s?.reconcileAt ?? null),
    treasuries: t.map((x) => ({ id: x.id, code: x.code, name: { ar: x.ar, en: x.en ?? x.ar }, kind: x.kind, ledger: round2(x.ledger) })),
  };
}

/** Step 0, on the pool (never inside a request transaction): the queue drained as history, short transactions, SKIP LOCKED. */
export async function goLiveDrain(db: TenantConn): Promise<DrainResult | null> {
  const s = await one<{ live: boolean; backfilledAt: Date | null }>(db, sql`select live, backfilled_at as "backfilledAt" from acc_settings where id = 1`);
  if (s?.live || !s?.backfilledAt) return null;
  return drainQueue(db, { force: true, mode: 'backfill', maxRounds: 200 });
}

/** POST API.acc.goLive (acc:journal). Returns the entry posted (null when every balance already matched). */
export async function goLive(tx: TenantConn, req: AccGoLiveRequest, actor: AccActor): Promise<number | null> {
  const s = await one<{ live: boolean; backfilledAt: Date | null; reconcile: AccReconciliation | null }>(tx, sql`
    select live, backfilled_at as "backfilledAt", reconcile from acc_settings where id = 1 for update`);
  if (s?.live) throw err('acc_already_live');
  if (!s?.backfilledAt) throw err('acc_not_ready');
  if (req.cashStopped !== true) throw err('acc_golive_cash_not_stopped');
  // a failed check other than the queue (what is queued posts below, before the balances are compared)
  if (reconcileBlocksGoLive(s.reconcile) && !req.acknowledgeMismatch) throw err('acc_golive_mismatch');
  // every active treasury, once
  const active = await rows<{ id: number; code: string }>(tx, sql`select id, code from acc_accounts where treasury_kind is not null and active order by code`);
  const given = new Map<number, number>();
  for (const b of req.balances) if (!given.has(b.accountId)) given.set(b.accountId, round2(b.amount));
  const activeIds = new Set(active.map((a) => a.id));
  for (const id of given.keys()) if (!activeIds.has(id)) throw err('acc_not_treasury', { accountId: id });
  const missing = active.filter((a) => !given.has(a.id));
  if (missing.length) throw err('acc_golive_incomplete', { missing: missing.map((a) => a.code) });
  const pc = await postingContext(tx);
  // 1. what is still queued, as history; nothing here waits for a business transaction (SKIP LOCKED: the queue rows,
  // the students, the items) — what is held stays queued for the sweep
  for (let round = 0; round < 20; round++) {
    const list = await rows<QueueRow>(tx, sql`select kind, ref_id as "refId" from acc_queue order by queued_at limit 500 for update skip locked`);
    if (!list.length) break;
    const done = await processRows(tx, pc, list, { mode: 'backfill', skipLocked: true });
    if (done.length) {
      await tx.execute(sql`
        delete from acc_queue q using unnest(${pgArray(done.map((d) => d.kind))}::text[], ${pgArray(done.map((d) => d.refId))}::bigint[]) as d(kind, ref_id)
        where q.kind = d.kind and q.ref_id = d.ref_id`);
    }
    if (done.length < list.length || list.length < 500) break;
  }
  // 2. each treasury's real balance against its ledger now: the difference against «جاري المالك»
  const ledger = await rows<{ id: number; b: number }>(tx, sql`
    select l.account_id as id, sum(l.debit - l.credit)::float8 as b from acc_lines l
    where l.account_id = any(${pgArray(active.map((a) => a.id))}::int[]) group by l.account_id`);
  const now = new Map(ledger.map((x) => [x.id, round2(x.b)]));
  const lines: Line[] = [];
  for (const a of active) {
    const diff = round2(given.get(a.id)! - (now.get(a.id) ?? 0));
    if (diff !== 0) lines.push({ account: a.id, amount: diff }, { account: acct(pc, 'owner_current'), amount: -diff });
  }
  const entryId = await postEntry(tx, pc, {
    // one go-live per center (the settings row's lock and `live`); the id tells a test DB's runs apart
    date: pc.today, kind: 'auto', source: { type: 'go_live', id: Math.floor(Date.now() / 1000), purpose: 'opening' }, createdBy: actor.userId, dating: 'clamp',
    memo: `أرصدة الخزائن عند بدء الحسابات${req.note?.trim() ? ` — ${req.note.trim()}` : ''}`, lines,
  });
  await checkBalancedNow(tx);
  // 3. live
  await tx.execute(sql`update acc_settings set live = true, went_live_at = now(), went_live_by = ${actor.userId}, updated_at = now(), updated_by = ${actor.userId} where id = 1`);
  await audit(tx, {
    userId: actor.userId, model: 'acc-settings', recordId: 1, action: 'go_live', ip: actor.ip,
    changes: { balances: req.balances, cashStopped: true, acknowledgeMismatch: !!req.acknowledgeMismatch, entryId },
  });
  return entryId;
}
