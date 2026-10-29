/**
 * «إقفال الفترة» (docs/ACCOUNTING.md §8, §18). `acc_settings.lock_date`: the database refuses any entry dated on or before
 * it (the trigger acc_entries_lock); automatic postings dated in the locked period move to the first open day (post.ts
 * openDate), documents the user dates are refused (422 acc_period_locked).
 *   - Moving the date forward (locking more) is acc:close (owner / admin by default), to a day before today (422
 *     acc_lock_future): today stays open, so the day's automatic postings are never pushed into tomorrow.
 *   - Moving it back or clearing it «فتح فترة مغلقة» is the center's owner only (403 acc_unlock_owner), with a reason (422
 *     acc_unlock_reason) — never a role, whatever it grants.
 * Every change is audited (audit_log model `acc-period`: from, to, reason) and listed on the screen. The settings row is
 * locked (FOR UPDATE) for the change, so two changes run one after the other.
 * Locking forward needs the history posted: refused while the center is not live (422 acc_not_live — the backfill and the
 * go-live drain post the queue as history on its own dates, and a lock would push those dates past it), and refused while
 * postings DATED in the period are still queued (409 acc_lock_queue_pending {count}; the controller drains the queue
 * first) — a lock never moves a document's own date (queuedThrough).
 * A forward move takes `LOCK TABLE acc_entries IN SHARE ROW EXCLUSIVE MODE` before the settings row (fix round 4): it
 * waits for every transaction writing entries to commit (their entries were checked against the old date — they commit
 * before the lock), and entries written after it wait for the lock to commit and meet the new date in the trigger. The
 * order (the entries' table, then the settings row) is the order of every writer that posts and then stores into
 * acc_settings (the reconciliation, the backfill); the go-live (settings row, then entries) never meets it — a forward
 * lock is refused before any lock while the center is not live. The wait is bounded (`lock_timeout`, 5 s): then 409
 * acc_lock_busy, try again.
 */
import { ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, addDays, cairoToday,
  type AccReconciliation, type PeriodLockRequest, type PeriodLockState,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { one, rows, toIso } from '../modules/billing/sql.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/**
 * Queue rows whose postings would be dated on or before `date` (their documents' own dates): receipts and refunds (their
 * date, or their void's), walk-in sales, goods receipts, and the stock moves not posted yet. A `student` row posts on the
 * day it is drained (a live center's sync dates its differences today), so it is never one of them.
 */
export async function queuedThrough(conn: TenantConn, date: string): Promise<number> {
  const day = (ts: string) => sql.raw(`(${ts} at time zone 'Africa/Cairo')::date`);
  const r = await one<{ n: number }>(conn, sql`
    select count(*)::int as n from acc_queue q
    where (q.kind = 'payment' and exists (select 1 from payments p where p.id = q.ref_id
            and least(p.payment_date, coalesce(${day('p.voided_at')}, p.payment_date)) <= ${date}::date))
       or (q.kind = 'refund' and exists (select 1 from refunds r where r.id = q.ref_id
            and least(r.refund_date, coalesce(${day('r.voided_at')}, r.refund_date)) <= ${date}::date))
       or (q.kind = 'cash_sale' and exists (select 1 from inv_cash_sales c where c.id = q.ref_id and ${day('c.created_at')} <= ${date}::date))
       or (q.kind = 'receipt' and exists (select 1 from inv_receipts g where g.id = q.ref_id and g.receipt_date <= ${date}::date))
       or (q.kind = 'item' and exists (select 1 from inv_moves m
            left join acc_stock_state st on st.item_id = m.item_id and st.location_id = m.location_id
            where m.item_id = q.ref_id and m.id > coalesce(st.last_move_id, 0) and ${day('m.created_at')} <= ${date}::date))`);
  return r?.n ?? 0;
}

/** The last day of the month before `today`'s. */
export const endOfLastMonth = (today: string = cairoToday()): string => addDays(`${today.slice(0, 8)}01`, -1);

/** GET API.acc.periodLock ?date. */
export async function periodLockState(conn: TenantConn, proposed: string | undefined, rights: { canLock: boolean; canUnlock: boolean }): Promise<PeriodLockState> {
  const date = proposed ?? endOfLastMonth();
  const s = await one<{ lockDate: string | null; reconcile: AccReconciliation | null; reconcileAt: Date | null; live: boolean }>(conn, sql`
    select lock_date as "lockDate", reconcile, reconcile_at as "reconcileAt", live from acc_settings where id = 1`);
  const c = await one<{ pending: number; pendingAmount: number; queued: number; openShifts: number }>(conn, sql`
    select (select count(*)::int from acc_expenses where state = 'pending' and date <= ${date}::date) as pending,
      coalesce((select sum(amount) from acc_expenses where state = 'pending' and date <= ${date}::date), 0)::float8 as "pendingAmount",
      (select count(*)::int from acc_queue) as queued,
      (select count(*)::int from cash_sessions where state = 'open' and opened_at < ((${date}::date + 1)::timestamp at time zone 'Africa/Cairo')) as "openShifts"`);
  const history = await rows<{ at: Date; by: string | null; action: 'lock' | 'unlock'; from: string | null; to: string | null; reason: string | null }>(conn, sql`
    select a.at, u.name as by, a.action, a.changes ->> 'from' as "from", a.changes ->> 'to' as "to", a.changes ->> 'reason' as reason
    from audit_log a left join users u on u.id = a.user_id where a.model = 'acc-period' order by a.id desc limit 50`);
  return {
    lockDate: s?.lockDate ?? null, proposed: date,
    checks: {
      pendingExpenses: c?.pending ?? 0, pendingAmount: c?.pendingAmount ?? 0, queued: c?.queued ?? 0, queuedInPeriod: await queuedThrough(conn, date),
      openShifts: c?.openShifts ?? 0, live: s?.live ?? false,
      reconciled: s?.reconcile ? s.reconcile.ok : null, reconcileAt: toIso(s?.reconcileAt ?? null),
    },
    history: history.map((h) => ({ ...h, at: toIso(h.at)! })),
    canLock: rights.canLock, canUnlock: rights.canUnlock,
  };
}

/** POST API.acc.periodLock. Returns the lock date now. */
export async function setPeriodLock(
  tx: TenantConn, req: PeriodLockRequest, actor: { userId: number; ip?: string | null; canLock: boolean; isOwner: boolean },
  opts: { lockTimeoutMs?: number } = {},
): Promise<string | null> {
  // a forward move: its plain refusals first (no lock taken), then the entries' table (see the header)
  const peek = await one<{ lockDate: string | null; live: boolean }>(tx, sql`select lock_date as "lockDate", live from acc_settings where id = 1`);
  const target = req.lockDate ?? null;
  if (target !== null && (peek?.lockDate == null || target > peek.lockDate)) {
    if (!actor.canLock) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'acc:close' } });
    if (target >= cairoToday()) throw err('acc_lock_future');
    if (!peek?.live) throw err('acc_not_live');
    await tx.execute(sql.raw(`set local lock_timeout = '${Math.max(1, Math.floor(opts.lockTimeoutMs ?? 5000))}ms'`));
    try {
      await tx.execute(sql`lock table acc_entries in share row exclusive mode`);
    } catch (e) {
      if (((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code === '55P03') throw err('acc_lock_busy');
      throw e;
    }
  }
  const s = await one<{ lockDate: string | null; live: boolean }>(tx, sql`select lock_date as "lockDate", live from acc_settings where id = 1 for update`);
  const from = s?.lockDate ?? null;
  const to = req.lockDate ?? null;
  if (to === from) return from;
  const forward = to !== null && (from === null || to > from);
  const reason = req.reason?.trim() || null;
  if (forward) {
    if (!actor.canLock) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'acc:close' } });
    if (to! >= cairoToday()) throw err('acc_lock_future');
    // the history first: a center not live yet posts its queue as history on its own dates (the go-live drain)
    if (!s?.live) throw err('acc_not_live');
    const pending = await queuedThrough(tx, to!);
    if (pending > 0) throw err('acc_lock_queue_pending', { count: pending, lockDate: to });
  } else {
    if (!actor.isOwner) throw err('acc_unlock_owner');
    if (!reason || reason.length < 3) throw err('acc_unlock_reason');
  }
  await tx.execute(sql`update acc_settings set lock_date = ${to}, updated_at = now(), updated_by = ${actor.userId} where id = 1`);
  await audit(tx, {
    userId: actor.userId, model: 'acc-period', recordId: 1, action: forward ? 'lock' : 'unlock', ip: actor.ip ?? null, changes: { from, to, reason },
  });
  return to;
}
