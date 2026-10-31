/**
 * «وردية الصندوق» (docs/ACCOUNTING.md §5): one open shift per drawer and per user (cash_sessions' partial unique
 * indexes), opened with the counted float (a difference from the drawer's balance comes from / goes back to the main
 * treasury), closed with the counted cash (the variance to 5209 «فروق الصندوق», an optional handover to the main
 * treasury). While a shift is open, the cash documents its user records carry its id, whatever the screen (cashShiftFor,
 * called by the receipts, refunds and walk-in sales before they insert: FOR SHARE on the shift row — the close takes FOR
 * UPDATE, so a receipt either commits before the close and is counted, or finds the shift closed).
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, cairoToday, round2,
  type AccOption, type CurrentShift, type Lang, type ShiftCash, type ShiftCloseRequest, type ShiftDto, type ShiftLine, type ShiftOpenRequest, type ShiftReport,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { maybeCtx } from '../core/tenancy/tenant-context.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { isUniqueViolation, one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { acct, cr, dr, methodTreasury, postEntry, postingContext, voidTargetNow } from './post.js';
import { flushOwn, processRows, type QueueRow } from './queue.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

export interface AccActor {
  userId: number | null;
  ip?: string | null;
}

async function cashSettings(tx: TenantConn, method: string): Promise<{ requireShift: boolean; live: boolean; cashLike: boolean } | undefined> {
  const s = await one<{ requireShift: boolean; live: boolean; kind: string | null }>(tx, sql`
    select require_shift as "requireShift", live,
      (select a.treasury_kind from acc_accounts a where a.id = (method_accounts ->> ${method})::int and a.active) as kind
    from acc_settings where id = 1`);
  return s && { requireShift: s.requireShift, live: s.live, cashLike: method === 'cash' || (s.kind ?? 'cash') === 'cash' || s.kind === 'drawer' };
}

/** Money of this method belongs to a shift (cashShiftFor's rule): the center is live, and it is cash at the desk. */
export async function takenInShift(tx: TenantConn, method: string): Promise<boolean> {
  const s = await cashSettings(tx, method);
  return !!s?.live && s.cashLike;
}

/**
 * The open shift a cash document of `userId` belongs to (FOR SHARE: a close waits for it), or null. Once the center is
 * live, a cash-like method (`cash`, or one whose treasury is a cash box — `other` by default) taken by a user with an
 * open shift is that shift's cash, whatever the screen (the drawer is where the cash physically is). Only at the
 * reception screen (the request's station `pos`; owner decision 2026-10-29) does a user without one get 409
 * acc_shift_required when the center requires a shift; elsewhere the cash goes to the method's treasury.
 */
export async function cashShiftFor(tx: TenantConn, userId: number | null, method: string): Promise<number | null> {
  const settings = await cashSettings(tx, method);
  if (!settings?.live || !settings.cashLike) return null;
  // an offline operation's cash belongs to the shift it was taken in, never to whatever is open when it reaches the server
  const off = maybeCtx()?.offline;
  if (off) return off.sessionId;
  if (userId != null) {
    const s = await one<{ id: number }>(tx, sql`select id from cash_sessions where user_id = ${userId} and state = 'open' for share`);
    if (s) return s.id;
  }
  if (settings.requireShift && maybeCtx()?.station === 'pos') throw err('acc_shift_required');
  return null;
}

/**
 * A receipt's or a refund's void, in the voiding request: where its cash goes is fixed now and kept on the document
 * (void_session_id / void_account_id), so a posting that runs later (the sweep, after a failed flush) still puts it there
 * — the shift then open, never the shifts as they are by the time it posts (voidTargetNow, post.ts).
 */
export async function recordVoidTarget(tx: TenantConn, doc: 'payment' | 'refund', id: number, voider: number | null): Promise<void> {
  const table = sql.raw(doc === 'payment' ? 'payments' : 'refunds');
  const d = await one<{ sessionId: number | null; method: string }>(tx, sql`select session_id as "sessionId", method from ${table} where id = ${id}`);
  if (!d) return;
  const t = await voidTargetNow(tx, d.sessionId, voider, async () => methodTreasury(tx, await postingContext(tx), d.method));
  await tx.execute(sql`update ${table} set void_session_id = ${t.sessionId}, void_account_id = ${t.accountId} where id = ${id}`);
}

/** 422 acc_not_live until the go-live step (docs/ACCOUNTING.md §10): shifts and cash documents wait for it. */
export async function assertLive(conn: TenantConn): Promise<void> {
  const s = await one<{ live: boolean }>(conn, sql`select live from acc_settings where id = 1`);
  if (!s?.live) throw err('acc_not_live');
}

/** The balance of an account (debit − credit) over every posted line. */
export async function accountBalance(conn: TenantConn, accountId: number): Promise<number> {
  const r = await one<{ b: number }>(conn, sql`select coalesce(sum(debit - credit), 0)::float8 as b from acc_lines where account_id = ${accountId}`);
  return round2(r?.b ?? 0);
}

const shiftSql = (lang: Lang) => sql`
  select s.id, s.shift_no as "shiftNo", s.drawer_id as "drawerId", ${lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`} as "drawerName",
    s.user_id as "userId", coalesce(u.name, '') as "userName", s.state, s.opened_at as "openedAt", s.opening_float::float8 as "openingFloat",
    s.closed_at as "closedAt", cu.name as "closedBy", s.counted::float8 as counted, s.expected::float8 as expected,
    s.pending_expenses::float8 as "pendingExpenses", s.variance::float8 as variance, s.variance_reason as "varianceReason", s.handover::float8 as handover
  from cash_sessions s join acc_accounts a on a.id = s.drawer_id left join users u on u.id = s.user_id left join users cu on cu.id = s.closed_by`;

type ShiftRow = Omit<ShiftDto, 'openedAt' | 'closedAt'> & { openedAt: Date; closedAt: Date | null };
const toDto = (r: ShiftRow): ShiftDto => ({ ...r, openedAt: toIso(r.openedAt)!, closedAt: toIso(r.closedAt) });

export async function loadShift(conn: TenantConn, id: number, lang: Lang = 'ar'): Promise<ShiftDto | null> {
  const r = await one<ShiftRow>(conn, sql`${shiftSql(lang)} where s.id = ${id}`);
  return r ? toDto(r) : null;
}

/** The cash of a shift now (documents of the shift + other movements of its drawer while it was open). */
export async function shiftCash(conn: TenantConn, shiftId: number): Promise<ShiftCash> {
  const r = await one<Omit<ShiftCash, 'expected' | 'pendingExpenses' | 'rejectedExpenses'> & { expenseCash: number; pendingCash: number }>(conn, sql`
    with s as (select * from cash_sessions where id = ${shiftId})
    select s.opening_float::float8 as "openingFloat",
      coalesce((select sum(p.amount) from payments p where p.session_id = s.id and p.state = 'posted'), 0)::float8 as receipts,
      coalesce((select sum(r.amount) from refunds r where r.session_id = s.id and r.state = 'posted'), 0)::float8 as refunds,
      coalesce((select sum(c.amount) from inv_cash_sales c where c.session_id = s.id and c.kind = 'sale'), 0)::float8 as "walkIns",
      coalesce((select -sum(c.amount) from inv_cash_sales c where c.session_id = s.id and c.kind = 'return'), 0)::float8 as "walkInReturns",
      coalesce((select sum(i.amount) from acc_other_income i where i.session_id = s.id and i.state = 'posted'), 0)::float8 as "otherIncome",
      coalesce((select sum(e.amount) from acc_expenses e where e.session_id = s.id and e.state = 'posted'), 0)::float8 as expenses,
      -- the cash this shift's expenses took out of the drawer, from the drawer's own lines: a pending one's advance, and a
      -- rejected one whose cash did not come back, are out of the drawer as much as a posted one
      coalesce((select -sum(l.debit - l.credit) from acc_lines l join acc_entries e on e.id = l.entry_id
        where l.account_id = s.drawer_id and l.session_id = s.id and e.source_type = 'expense'
          and exists (select 1 from acc_expenses d where d.id = e.source_id and d.session_id = s.id)), 0)::float8 as "expenseCash",
      -- of which the expenses still awaiting approval
      coalesce((select -sum(l.debit - l.credit) from acc_lines l join acc_entries e on e.id = l.entry_id
        where l.account_id = s.drawer_id and l.session_id = s.id and e.source_type = 'expense'
          and exists (select 1 from acc_expenses d where d.id = e.source_id and d.session_id = s.id and d.state = 'pending')), 0)::float8 as "pendingCash",
      coalesce((select sum(t.amount) from acc_cash_transfers t where t.session_id = s.id and t.state = 'posted' and t.to_id = s.drawer_id), 0)::float8 as "cashIn",
      coalesce((select sum(t.amount) from acc_cash_transfers t where t.session_id = s.id and t.state = 'posted' and t.from_id = s.drawer_id), 0)::float8 as "cashOut",
      -- ACC-2: what this shift paid vendors from its drawer, from the drawer's own lines (a void whose cash came back to it nets out)
      coalesce((select -sum(l.debit - l.credit) from acc_lines l join acc_entries e on e.id = l.entry_id
        where l.account_id = s.drawer_id and l.session_id = s.id and e.source_type = 'vendor_payment'
          and exists (select 1 from acc_vendor_payments d where d.id = e.source_id and d.session_id = s.id)), 0)::float8 as "vendorPayments",
      -- everything else that moved this drawer while the shift was open: entries not from this shift's own documents (nor
      -- their voids), e.g. an earlier shift's receipt voided at the desk now. An open shift counts all of them, an offline operation's too: its
      -- float was posted, so its expected cash is the drawer's balance and its close makes the balance what was counted. A shift that opened
      -- offline leaves out what other offline operations posted (device_id): its float was counted by hand and posted nothing, the entry was written
      -- now, and its money moved when it happened, maybe before that count
      coalesce((select sum(l.debit - l.credit) from acc_lines l join acc_entries e on e.id = l.entry_id
        where l.account_id = s.drawer_id and e.created_at >= s.opened_at and (s.closed_at is null or e.created_at <= s.closed_at)
          and (e.device_id is null or s.state = 'open')
          and not (e.source_type = 'cash_session' and e.source_id = s.id)
          and not (case e.source_type
            when 'payment' then exists (select 1 from payments d where d.id = e.source_id and d.session_id = s.id)
            when 'refund' then exists (select 1 from refunds d where d.id = e.source_id and d.session_id = s.id)
            when 'cash_sale' then exists (select 1 from inv_cash_sales d where d.id = e.source_id and d.session_id = s.id)
            when 'expense' then exists (select 1 from acc_expenses d where d.id = e.source_id and d.session_id = s.id)
            when 'other_income' then exists (select 1 from acc_other_income d where d.id = e.source_id and d.session_id = s.id)
            when 'cash_transfer' then exists (select 1 from acc_cash_transfers d where d.id = e.source_id and d.session_id = s.id)
            when 'vendor_payment' then exists (select 1 from acc_vendor_payments d where d.id = e.source_id and d.session_id = s.id)
            else false end)), 0)::float8 as other
    from s`);
  if (!r) throw err('acc_shift_not_found');
  // a pending expense's cash left the drawer when it was recorded (Dr 1107 / Cr drawer), and stays out when it is rejected
  // without the cash coming back (the recorder's advance): the expected cash counts what the ledger says left the drawer
  // posted (`expenses`), awaiting approval, and the rest: rejected ones whose cash did not come back to this drawer
  const { expenseCash, pendingCash, ...cash } = r;
  const pendingExpenses = round2(pendingCash);
  const rejectedExpenses = round2(expenseCash - r.expenses - pendingCash);
  const expected = round2(r.openingFloat + r.receipts - r.refunds + r.walkIns - r.walkInReturns + r.otherIncome - expenseCash
    + r.cashIn - r.cashOut - (r.vendorPayments ?? 0) + r.other);
  return { ...cash, pendingExpenses, rejectedExpenses, expected };
}

/** The drawers (with who holds each), for the open dialog. */
async function drawers(conn: TenantConn, lang: Lang): Promise<CurrentShift['drawers']> {
  const r = await rows<AccOption & { busyBy: string | null; balance: number; nameAr: string; nameEn: string | null }>(conn, sql`
    select * from (
      select a.id, a.code, a.name_ar as "nameAr", a.name_en as "nameEn", a.treasury_kind as "treasuryKind",
        (select coalesce(u.name, '—') from cash_sessions s left join users u on u.id = s.user_id where s.drawer_id = a.id and s.state = 'open') as "busyBy",
        coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = a.id), 0)::float8 as balance
      from acc_accounts a where a.treasury_kind = 'drawer' and a.active
    ) d order by (d."busyBy" is not null), d.code`);
  return r.map((d) => ({ id: d.id, code: d.code, name: { ar: d.nameAr, en: d.nameEn ?? d.nameAr }, treasuryKind: 'drawer', busyBy: d.busyBy, balance: round2(d.balance) }));
}

/** GET API.acc.currentShift: the user's open shift (else their last one opened today), its cash, the drawers. */
export async function currentShift(conn: TenantConn, userId: number, lang: Lang): Promise<CurrentShift> {
  const s = await one<ShiftRow>(conn, sql`${shiftSql(lang)}
    where s.user_id = ${userId} and (s.state = 'open' or s.opened_at >= (${cairoToday()}::date::timestamp at time zone 'Africa/Cairo'))
    order by (s.state = 'open') desc, s.opened_at desc limit 1`);
  const settings = await one<{ requireShift: boolean; live: boolean }>(conn, sql`select require_shift as "requireShift", live from acc_settings where id = 1`);
  return {
    shift: s ? toDto(s) : null,
    cash: s ? (s.state === 'open' ? await shiftCash(conn, s.id) : await closedCash(conn, s.id)) : null,
    drawers: await drawers(conn, lang),
    requireShift: settings?.requireShift ?? false,
    live: settings?.live ?? false,
  };
}

async function closedCash(conn: TenantConn, id: number): Promise<ShiftCash> {
  const r = await one<{ snap: ShiftCash | null }>(conn, sql`select close_snapshot as snap from cash_sessions where id = ${id}`);
  // a snapshot taken before `rejectedExpenses` existed has none: 0
  return r?.snap ? { ...r.snap, rejectedExpenses: r.snap.rejectedExpenses ?? 0 } : shiftCash(conn, id);
}

/** POST API.acc.openShift (cash:shift). */
export async function openShift(tx: TenantConn, req: ShiftOpenRequest, actor: AccActor & { userId: number }, lang: Lang): Promise<ShiftDto> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const drawerId = req.drawerId ?? (await one<{ id: number }>(tx, sql`
    select a.id from acc_accounts a where a.treasury_kind = 'drawer' and a.active
      and not exists (select 1 from cash_sessions s where s.drawer_id = a.id and s.state = 'open')
    order by (a.system_key = 'drawer_main') desc, a.code limit 1`))?.id;
  if (!drawerId) throw err('acc_drawer_busy');
  const d = await one<{ kind: string | null; active: boolean }>(tx, sql`select treasury_kind as kind, active from acc_accounts where id = ${drawerId} for share`);
  if (!d || d.kind !== 'drawer') throw err('acc_not_treasury');
  if (!d.active) throw err('acc_account_inactive');
  const float = round2(req.openingFloat);
  if (float < 0) throw err('acc_amount_positive');
  // a shift a PC opened with no connection: `offline`, outside the open-shift rules (they are about now); modules/offline/ops.ts flags an overlap
  const off = maybeCtx()?.offline;
  if (!off && await one(tx, sql`select 1 from cash_sessions where user_id = ${actor.userId} and state = 'open'`)) throw err('acc_shift_open');
  // what the drawer should hold: its ledger balance (its last close's counted − handover, plus what was posted to it since)
  const gap = round2(float - (await accountBalance(tx, drawerId)));
  let floatReason = req.floatReason?.trim() || null;
  if (off) {
    // the PC counted against the balance it knew, and the books have moved since: this gap is measured at sync, so it proves nothing about the
    // cashier. The declared float is on record and a manager is told (the handler's result carries the amount); nothing posts
    if (gap !== 0) {
      floatReason = 'وردية دون اتصال: رصيد الخزينة تغيّر عما كان على الجهاز';
      off.flags.push('shift_float_gap');
    }
  } else if (gap !== 0 && !floatReason) {
    throw err('acc_float_reason', { gap });
  }
  const [shiftNo] = await nextSequence(tx, 'acc_shift');
  let id: number;
  try {
    // a savepoint: a concurrent open of the same drawer / by the same user fails here without aborting the transaction
    id = await tx.transaction(async (sp) => (await one<{ id: number }>(sp as unknown as TenantConn, sql`
      insert into cash_sessions (shift_no, drawer_id, user_id, opening_float, open_note, state, opened_at)
      values (${shiftNo!}, ${drawerId}, ${actor.userId}, ${float}, ${req.note?.trim() || null}, ${off ? 'offline' : 'open'},
        ${off ? sql`${off.at.toISOString()}::timestamptz` : sql`now()`}) returning id`))!.id);
  } catch (e) {
    if (isUniqueViolation(e, 'cash_sessions_open_user_uq')) throw err('acc_shift_open');
    if (isUniqueViolation(e, 'cash_sessions_open_drawer_uq')) throw err('acc_drawer_busy');
    throw e;
  }
  // a float that differs from what the drawer should hold is an over / short (5209) with its reason — never a transfer
  // from the main treasury (topping up is an explicit «إيداع نقدية» after opening)
  if (gap !== 0 && !off) {
    await postEntry(tx, pc, {
      date: pc.today, kind: 'auto', source: { type: 'cash_session', id, purpose: 'open', ref: shiftNo }, createdBy: actor.userId, dating: 'clamp',
      memo: `${gap > 0 ? 'زيادة' : 'عجز'} في رصيد بداية الوردية ${shiftNo}: ${floatReason}`,
      lines: [dr(drawerId, gap, { sessionId: id }), cr(acct(pc, 'cash_over_short'), gap, { party: { type: 'user', id: actor.userId } })],
    });
  }
  await audit(tx, { userId: actor.userId, model: 'cash-session', recordId: id, action: 'open', ip: actor.ip, changes: { shiftNo, drawerId, openingFloat: float, gap, floatReason } });
  return (await loadShift(tx, id, lang))!;
}

/** POST API.acc.closeShift(id): its cashier, or a user with acc:journal (`canCloseOthers`). */
export async function closeShift(
  tx: TenantConn, id: number, req: ShiftCloseRequest, actor: AccActor & { userId: number; canCloseOthers: boolean }, lang: Lang,
): Promise<ShiftReport> {
  const s = await one<{ id: number; shiftNo: string; userId: number; drawerId: number; state: string }>(tx, sql`
    select id, shift_no as "shiftNo", user_id as "userId", drawer_id as "drawerId", state from cash_sessions where id = ${id} for update`);
  if (!s) throw err('acc_shift_not_found');
  const off = maybeCtx()?.offline;
  if (s.state === 'closed') throw err('acc_shift_closed');
  // a shift a PC opened and will never close (lost, or a manager dismissed its close): the way out is a manager, counting what is there
  if (s.state === 'offline' && !off && !actor.canCloseOthers) throw err('acc_shift_not_yours');
  if (s.userId !== actor.userId && !actor.canCloseOthers) throw err('acc_shift_not_yours');
  // every queued posting of this shift's documents first (a failed flush of another transaction, and this one's own) —
  // and of the voids whose cash went into this shift — so the drawer's movements are all in the ledger before it is counted
  await flushOwn(tx);
  const waiting = await rows<QueueRow>(tx, sql`
    select q.kind, q.ref_id as "refId" from acc_queue q
    where (q.kind = 'payment' and exists (select 1 from payments d where d.id = q.ref_id and (d.session_id = ${id} or d.void_session_id = ${id})))
       or (q.kind = 'refund' and exists (select 1 from refunds d where d.id = q.ref_id and (d.session_id = ${id} or d.void_session_id = ${id})))
       or (q.kind = 'cash_sale' and exists (select 1 from inv_cash_sales d where d.id = q.ref_id and d.session_id = ${id}))
    for update skip locked`);
  if (waiting.length) {
    await processRows(tx, await postingContext(tx), waiting, { mode: 'live', skipLocked: true });
    await tx.execute(sql`
      delete from acc_queue q using unnest(${pgArray(waiting.map((w) => w.kind))}::text[], ${pgArray(waiting.map((w) => w.refId))}::bigint[]) as d(kind, ref_id)
      where q.kind = d.kind and q.ref_id = d.ref_id`);
  }
  // an offline shift ended when the PC says: only what moved its drawer in that window is its own
  if (off) await tx.execute(sql`update cash_sessions set closed_at = ${off.at.toISOString()}::timestamptz where id = ${id}`);
  const cash = await shiftCash(tx, id);
  const counted = round2(req.counted);
  if (counted < 0) throw err('acc_amount_positive');
  const variance = round2(counted - cash.expected);
  let reason = req.varianceReason?.trim() || null;
  if (variance !== 0 && !reason) {
    if (!off) throw err('acc_variance_reason', { variance });
    // the cashier counted what they counted: on record, and for a manager to look at
    reason = 'وردية دون اتصال: الفرق ظهر عند الإرسال';
    off.flags.push('shift_float_gap');
  }
  const handover = round2(req.handover ?? 0);
  if (handover < 0) throw err('acc_amount_positive');
  if (handover > counted) throw err('acc_handover_exceeds');
  await tx.execute(sql`
    update cash_sessions set state = 'closed', closed_at = ${off ? sql`${off.at.toISOString()}::timestamptz` : sql`now()`}, closed_by = ${actor.userId}, counted = ${counted}, expected = ${cash.expected},
      pending_expenses = ${cash.pendingExpenses}, variance = ${variance}, variance_reason = ${reason}, handover = ${handover},
      close_snapshot = ${JSON.stringify(cash)}::jsonb
    where id = ${id}`);
  const pc = await postingContext(tx);
  if (variance !== 0) {
    await postEntry(tx, pc, {
      date: pc.today, kind: 'auto', source: { type: 'cash_session', id, purpose: 'close', ref: s.shiftNo }, createdBy: actor.userId, dating: 'clamp',
      memo: `${variance > 0 ? 'زيادة' : 'عجز'} الصندوق عند إغلاق الوردية ${s.shiftNo}: ${reason}`,
      lines: [dr(s.drawerId, variance, { sessionId: id }), cr(acct(pc, 'cash_over_short'), variance, { party: { type: 'user', id: s.userId } })],
    });
  }
  if (handover > 0) {
    await postEntry(tx, pc, {
      date: pc.today, kind: 'auto', source: { type: 'cash_session', id, purpose: 'handover', ref: s.shiftNo }, createdBy: actor.userId, dating: 'clamp',
      memo: `تسليم نقدية الوردية ${s.shiftNo} للخزينة الرئيسية`,
      lines: [dr(acct(pc, 'cash_main'), handover), cr(s.drawerId, handover, { sessionId: id })],
    });
  }
  await audit(tx, {
    userId: actor.userId, model: 'cash-session', recordId: id, action: 'close', ip: actor.ip,
    changes: { counted, expected: cash.expected, pendingExpenses: cash.pendingExpenses, variance, reason, handover },
  });
  return shiftReport(tx, id, lang);
}

/** GET API.acc.shiftReport(id): the shift, its cash, every method's totals in its window, its lines. */
export async function shiftReport(conn: TenantConn, id: number, lang: Lang, now: Date = new Date()): Promise<ShiftReport> {
  const shift = await loadShift(conn, id, lang);
  if (!shift) throw err('acc_shift_not_found');
  const cash = shift.state === 'open' ? await shiftCash(conn, id) : await closedCash(conn, id);
  const name = lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`;
  const acc = lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`;
  const from = sql`(select opened_at from cash_sessions where id = ${id})`;
  const to = sql`coalesce((select closed_at from cash_sessions where id = ${id}), now())`;
  const uid = shift.userId;
  const list = await rows<Omit<ShiftLine, 'createdAt'> & { createdAt: Date }>(conn, sql`
    select * from (
      select 'payment' as kind, p.id, p.receipt_no as no, ${name} as label, p.amount::float8 as amount, p.method, p.created_at as "createdAt", p.state
      from payments p join students st on st.id = p.student_id
      where p.session_id = ${id} or (p.session_id is null and p.received_by = ${uid} and p.created_at >= ${from} and p.created_at <= ${to})
      union all
      select 'refund', r.id, r.refund_no, ${name}, r.amount::float8, r.method, r.created_at, r.state
      from refunds r join students st on st.id = r.student_id
      where r.paid_by = ${uid} and r.created_at >= ${from} and r.created_at <= ${to}
      union all
      select case c.kind when 'sale' then 'walk_in' else 'walk_in_return' end, c.id, c.sale_no, c.buyer_name, abs(c.amount)::float8, c.method, c.created_at, 'posted'
      from inv_cash_sales c where c.session_id = ${id} or (c.session_id is null and c.received_by = ${uid} and c.created_at >= ${from} and c.created_at <= ${to})
      union all
      select 'income', i.id, i.income_no, coalesce(i.payer, ${acc}), i.amount::float8, 'cash', i.created_at, i.state
      from acc_other_income i join acc_accounts a on a.id = i.category_id where i.session_id = ${id}
      union all
      select 'expense', e.id, e.expense_no, coalesce(e.payee, ${acc}), e.amount::float8, 'cash', e.created_at, e.state
      from acc_expenses e join acc_accounts a on a.id = e.category_id where e.session_id = ${id}
      union all
      select case when t.to_id = s.drawer_id then 'cash_in' else 'cash_out' end, t.id, t.transfer_no, t.note, t.amount::float8, 'cash', t.created_at, t.state
      from acc_cash_transfers t join cash_sessions s on s.id = t.session_id where t.session_id = ${id}
      union all
      select 'vendor_payment', v.id, v.payment_no, su.name, v.amount::float8, 'cash', v.created_at, v.state
      from acc_vendor_payments v join inv_suppliers su on su.id = v.vendor_id where v.session_id = ${id}
    ) x order by "createdAt", kind, id`);
  const lines: ShiftLine[] = list.map((l) => ({ ...l, createdAt: toIso(l.createdAt)! }));
  const byMethod = new Map<string, { method: string; collected: number; refunded: number; net: number }>();
  for (const l of lines) {
    if (l.state !== 'posted' || !['payment', 'refund', 'walk_in', 'walk_in_return'].includes(l.kind)) continue;
    const m = byMethod.get(l.method) ?? { method: l.method, collected: 0, refunded: 0, net: 0 };
    if (l.kind === 'payment' || l.kind === 'walk_in') m.collected = round2(m.collected + l.amount);
    else m.refunded = round2(m.refunded + l.amount);
    m.net = round2(m.collected - m.refunded);
    byMethod.set(l.method, m);
  }
  return { shift, cash, methods: [...byMethod.values()], lines, generatedAt: now.toISOString() };
}
