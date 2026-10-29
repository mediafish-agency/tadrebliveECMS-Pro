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

/** The last day of the month before `today`'s. */
export const endOfLastMonth = (today: string = cairoToday()): string => addDays(`${today.slice(0, 8)}01`, -1);

/** GET API.acc.periodLock ?date. */
export async function periodLockState(conn: TenantConn, proposed: string | undefined, rights: { canLock: boolean; canUnlock: boolean }): Promise<PeriodLockState> {
  const date = proposed ?? endOfLastMonth();
  const s = await one<{ lockDate: string | null; reconcile: AccReconciliation | null; reconcileAt: Date | null }>(conn, sql`
    select lock_date as "lockDate", reconcile, reconcile_at as "reconcileAt" from acc_settings where id = 1`);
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
      pendingExpenses: c?.pending ?? 0, pendingAmount: c?.pendingAmount ?? 0, queued: c?.queued ?? 0, openShifts: c?.openShifts ?? 0,
      reconciled: s?.reconcile ? s.reconcile.ok : null, reconcileAt: toIso(s?.reconcileAt ?? null),
    },
    history: history.map((h) => ({ ...h, at: toIso(h.at)! })),
    canLock: rights.canLock, canUnlock: rights.canUnlock,
  };
}

/** POST API.acc.periodLock. Returns the lock date now. */
export async function setPeriodLock(
  tx: TenantConn, req: PeriodLockRequest, actor: { userId: number; ip?: string | null; canLock: boolean; isOwner: boolean },
): Promise<string | null> {
  const s = await one<{ lockDate: string | null }>(tx, sql`select lock_date as "lockDate" from acc_settings where id = 1 for update`);
  const from = s?.lockDate ?? null;
  const to = req.lockDate ?? null;
  if (to === from) return from;
  const forward = to !== null && (from === null || to > from);
  const reason = req.reason?.trim() || null;
  if (forward) {
    if (!actor.canLock) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'acc:close' } });
    if (to! >= cairoToday()) throw err('acc_lock_future');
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
