/**
 * The cash documents (docs/ACCOUNTING.md §6): «مصروف» EX-…, «إيراد متنوع» OI-…, «إيداع نقدية» / «سحب نقدية» / «تحويل»
 * CT-…. Each is one transaction: the document, then its entry, dated the document's date (refused in a locked period).
 * Nothing before the go-live step (422 acc_not_live).
 *
 * The expense limit (owner decisions 2026-10-29): a user who may not approve records expenses up to the center's limit per
 * shift (the expenses auto-approved in that shift together); above it the expense is `pending` — its cash leaves the
 * drawer at once as the recorder's advance (Dr 1107 «عُهد وسلف», party = the recorder / Cr drawer); «اعتماد» (never by the
 * recorder) moves it to its category (Dr category / Cr 1107, dated the expense's date); rejected, it stays the recorder's
 * advance — unless the cash came back (`cashReturned`): then the advance entry is reversed into the drawer of the shift
 * that is open now (voidCashSide).
 * Users with neither cash:transfer nor expense:approve record only on their own open shift's drawer, dated today; a
 * back-office document never touches a drawer with an open shift other than the user's own (409 acc_drawer_in_shift).
 * POS cash in / out go between the user's drawer and «الخزينة الرئيسية» / «جاري المالك» only.
 * The same Idempotency-Key replays the recorded document — also when two requests with it race (the insert runs in a
 * savepoint: the loser re-reads the winner's row); another body under it is 409 acc_idempotency_mismatch.
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, cairoToday, renderableLogo, round2,
  type CashDocKind, type CashDocResponse, type CashDocState, type CashVoucherData, type ExpenseRequest, type IncomeRequest, type Lang,
  type TransferRequest, type VoidDocRequest,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { isUniqueViolation, loadCenter, one, toIso } from '../modules/billing/sql.js';
import { acct, assertOpen, cr, dr, entryOf, postEntry, postingContext, reverseEntry, voidCashSide, type PostingContext } from './post.js';
import { assertLive, type AccActor } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

export interface CashActor extends AccActor {
  userId: number;
  /** expense:approve: any amount posts at once */
  canApprove: boolean;
  /** cash:transfer: back-office transfers between any treasuries */
  canTransfer: boolean;
  /** the request came from the reception screen */
  atPos?: boolean;
}

/** May choose any treasury and date (an approver or a treasurer); a cashier works in their own shift, today. */
const free = (a: CashActor): boolean => a.canApprove || a.canTransfer;

interface AccountRow {
  id: number;
  type: string;
  isGroup: boolean;
  treasuryKind: string | null;
  category: string | null;
  active: boolean;
  systemKey: string | null;
}

async function account(conn: TenantConn, id: number): Promise<AccountRow> {
  const a = await one<AccountRow>(conn, sql`
    select id, type, is_group as "isGroup", treasury_kind as "treasuryKind", category, active, system_key as "systemKey" from acc_accounts where id = ${id}`);
  if (!a) throw err('acc_account_not_found', { accountId: id });
  return a;
}

async function treasuryAccount(conn: TenantConn, id: number): Promise<AccountRow> {
  const a = await account(conn, id);
  if (!a.treasuryKind) throw err('acc_not_treasury', { accountId: id });
  if (!a.active) throw err('acc_account_inactive', { accountId: id });
  return a;
}

async function categoryAccount(conn: TenantConn, id: number, category: 'expense' | 'income'): Promise<AccountRow> {
  const a = await account(conn, id);
  if (a.isGroup) throw err('acc_account_group', { accountId: id });
  if (a.category !== category) throw err('acc_not_category', { accountId: id });
  if (!a.active) throw err('acc_account_inactive', { accountId: id });
  return a;
}

/** The user's open shift: its id and drawer (FOR SHARE: a close waits for this document). */
async function openShiftOf(tx: TenantConn, userId: number): Promise<{ id: number; drawerId: number } | null> {
  return (await one<{ id: number; drawerId: number }>(tx, sql`
    select id, drawer_id as "drawerId" from cash_sessions where user_id = ${userId} and state = 'open' for share`)) ?? null;
}

/**
 * Where a document's cash comes from / goes to:
 *   - a cashier (neither expense:approve nor cash:transfer): their own open shift's drawer only (409 acc_no_shift without
 *     one; 403 acc_own_drawer_only for another treasury);
 *   - at the reception: the user's open shift's drawer, else (no shift) the main treasury — or 409 acc_shift_required when
 *     the center requires one;
 *   - in the back office: the given treasury (never a drawer with another user's open shift: 409 acc_drawer_in_shift; the
 *     user's own open drawer counts in their shift), else the main treasury.
 */
async function resolveTreasury(tx: TenantConn, pc: PostingContext, treasuryId: number | null | undefined, actor: CashActor): Promise<{ treasuryId: number; sessionId: number | null }> {
  const own = await openShiftOf(tx, actor.userId);
  if (!free(actor)) {
    if (!own) throw err('acc_no_shift');
    if (treasuryId && treasuryId !== own.drawerId) throw err('acc_own_drawer_only');
    return { treasuryId: own.drawerId, sessionId: own.id };
  }
  if (treasuryId) {
    const t = await treasuryAccount(tx, treasuryId);
    if (t.treasuryKind === 'drawer') {
      if (own?.drawerId === treasuryId) return { treasuryId, sessionId: own.id };
      // the shift lock first: a close counting this drawer waits for the document, or the document sees the shift
      const busy = await one(tx, sql`select 1 from cash_sessions where drawer_id = ${treasuryId} and state = 'open' for share`);
      if (busy) throw err('acc_drawer_in_shift');
    }
    return { treasuryId, sessionId: null };
  }
  if (actor.atPos) {
    if (own) return { treasuryId: own.drawerId, sessionId: own.id };
    const s = await one<{ requireShift: boolean }>(tx, sql`select require_shift as "requireShift" from acc_settings where id = 1`);
    if (s?.requireShift) throw err('acc_shift_required');
  }
  return { treasuryId: acct(pc, 'cash_main'), sessionId: null };
}

function docDate(date: string | null | undefined, pc: PostingContext, actor: CashActor): string {
  const today = cairoToday();
  const d = date ?? today;
  if (d > today) throw err('acc_date_future');
  if (!free(actor) && d !== today) throw err('acc_today_only');
  assertOpen(pc, d);
  return d;
}

function positive(amount: number): number {
  const a = round2(amount);
  if (!(a > 0)) throw err('acc_amount_positive');
  return a;
}

type DocTable = 'acc_expenses' | 'acc_other_income' | 'acc_cash_transfers';
const DOC = {
  acc_expenses: { no: 'expense_no', kind: 'expense' },
  acc_other_income: { no: 'income_no', kind: 'other_income' },
  acc_cash_transfers: { no: 'transfer_no', kind: 'cash_transfer' },
} as const;

/** A replay of the same key: the recorded document, or 409 when the request differs. */
async function replay(tx: TenantConn, table: DocTable, key: string | null, fp: Record<string, unknown>): Promise<CashDocResponse | null> {
  if (!key) return null;
  const { no, kind } = DOC[table];
  const prev = await one<{ id: number; no: string; state: CashDocState; amount: number; request: Record<string, unknown> | null }>(tx, sql`
    select d.id, d.${sql.raw(no)} as no, d.state, d.amount::float8 as amount,
      (select a.changes -> 'request' from audit_log a where a.model = ${kind} and a.record_id = d.id and a.action = 'create' order by a.id limit 1) as request
    from ${sql.raw(table)} d where d.idempotency_key = ${key}`);
  if (!prev) return null;
  const diff = Object.keys(fp).filter((k) => prev.request && JSON.stringify(prev.request[k] ?? null) !== JSON.stringify(fp[k] ?? null));
  if (diff.length) throw err('acc_idempotency_mismatch', { fields: diff, no: prev.no });
  const purpose = prev.state === 'pending' ? 'pending' : 'post';
  return { id: prev.id, no: prev.no, state: prev.state, amount: prev.amount, entryId: await entryOf(tx, { type: kind, id: prev.id, purpose }) };
}

/**
 * Insert a document row in a savepoint: a concurrent request with the same key that committed first makes this one a
 * replay of it (never a 409 for the same body).
 */
async function insertDoc(
  tx: TenantConn, table: DocTable, key: string | null, fp: Record<string, unknown>, insert: (sp: TenantConn) => Promise<number>,
): Promise<{ id: number } | { replay: CashDocResponse }> {
  try {
    return { id: await tx.transaction(async (sp) => insert(sp as unknown as TenantConn)) };
  } catch (e) {
    if (key && isUniqueViolation(e)) {
      const again = await replay(tx, table, key, fp);
      if (again) return { replay: again };
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ «مصروف» */

export async function createExpense(tx: TenantConn, req: ExpenseRequest, key: string | null, actor: CashActor): Promise<CashDocResponse> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { categoryId: req.categoryId, amount, date: req.date ?? null, treasuryId: req.treasuryId ?? null };
  const again = await replay(tx, 'acc_expenses', key, fp);
  if (again) return again;
  const date = docDate(req.date, pc, actor);
  await categoryAccount(tx, req.categoryId, 'expense');
  const { treasuryId, sessionId } = await resolveTreasury(tx, pc, req.treasuryId, actor);
  // the limit counts per shift: what this cashier's shift already auto-approved, plus this one
  const limit = (await one<{ limit: number }>(tx, sql`select expense_limit::float8 as limit from acc_settings where id = 1`))?.limit ?? 0;
  const spent = actor.canApprove || !sessionId ? 0 : (await one<{ v: number }>(tx, sql`
    select coalesce(sum(amount), 0)::float8 as v from acc_expenses where session_id = ${sessionId} and state = 'posted' and approved_by = created_by`))?.v ?? 0;
  const state: CashDocState = !actor.canApprove && round2(spent + amount) > limit ? 'pending' : 'posted';
  if (req.attachmentId) {
    const att = await one<{ by: number | null; used: boolean }>(tx, sql`
      select created_by as by, exists (select 1 from acc_expenses e where e.attachment_id = ${req.attachmentId}) as used from acc_attachments where id = ${req.attachmentId}`);
    if (!att) throw err('acc_doc_not_found', { attachmentId: req.attachmentId });
    if (att.by !== actor.userId || att.used) throw err('acc_attachment_not_yours');
  }
  const [no] = await nextSequence(tx, 'acc_expense');
  const ins = await insertDoc(tx, 'acc_expenses', key, fp, async (sp) => (await one<{ id: number }>(sp, sql`
    insert into acc_expenses (expense_no, category_id, treasury_id, payee, attachment_id, date, amount, state, note, session_id, idempotency_key,
      approved_by, approved_at, created_by, updated_by)
    values (${no!}, ${req.categoryId}, ${treasuryId}, ${req.payee?.trim() || null}, ${req.attachmentId ?? null}, ${date}, ${amount}, ${state},
      ${req.note?.trim() || null}, ${sessionId}, ${key}, ${state === 'posted' ? actor.userId : null}, ${state === 'posted' ? sql`now()` : null},
      ${actor.userId}, ${actor.userId})
    returning id`))!.id);
  if ('replay' in ins) return ins.replay;
  const id = ins.id;
  const entryId = state === 'posted' ? await postExpense(tx, pc, id, actor.userId) : await postPendingCash(tx, pc, id, actor.userId);
  await audit(tx, { userId: actor.userId, model: 'expense', recordId: id, action: 'create', ip: actor.ip, changes: { no, amount, state, treasuryId, sessionId, request: fp } });
  return { id, no: no!, state, amount, entryId };
}

interface ExpenseRow {
  no: string;
  date: string;
  amount: number;
  categoryId: number;
  treasuryId: number;
  sessionId: number | null;
  payee: string | null;
  createdBy: number | null;
}

async function expenseRow(tx: TenantConn, id: number): Promise<ExpenseRow> {
  return (await one<ExpenseRow>(tx, sql`
    select expense_no as no, date, amount::float8 as amount, category_id as "categoryId", treasury_id as "treasuryId", session_id as "sessionId", payee,
      created_by as "createdBy"
    from acc_expenses where id = ${id}`))!;
}

/** A pending expense's cash leaves the treasury now, as the recorder's advance (Dr 1107 / Cr treasury). */
async function postPendingCash(tx: TenantConn, pc: PostingContext, id: number, by: number | null): Promise<number | null> {
  const e = await expenseRow(tx, id);
  const party = e.createdBy ? { type: 'user' as const, id: e.createdBy } : null;
  return postEntry(tx, pc, {
    date: e.date, kind: 'auto', source: { type: 'expense', id, purpose: 'pending', ref: e.no }, createdBy: by, dating: 'clamp',
    memo: `مصروف في انتظار الاعتماد ${e.no} — عهدة على من سجّله`,
    lines: [dr(acct(pc, 'advances'), e.amount, { party }), cr(e.treasuryId, e.amount, { sessionId: e.sessionId })],
  });
}

/** A posted expense: Dr its category / Cr the treasury — or Cr 1107 when it was pending (its cash left then). */
async function postExpense(tx: TenantConn, pc: PostingContext, id: number, by: number | null): Promise<number | null> {
  const e = await expenseRow(tx, id);
  const pending = await entryOf(tx, { type: 'expense', id, purpose: 'pending' });
  const credit = pending
    ? cr(acct(pc, 'advances'), e.amount, { party: e.createdBy ? { type: 'user', id: e.createdBy } : null })
    : cr(e.treasuryId, e.amount, { sessionId: e.sessionId });
  return postEntry(tx, pc, {
    date: e.date, kind: 'auto', source: { type: 'expense', id, purpose: 'post', ref: e.no }, createdBy: by, dating: 'clamp',
    memo: `مصروف ${e.no}${e.payee ? ` — ${e.payee}` : ''}`,
    lines: [dr(e.categoryId, e.amount), credit],
  });
}

/** POST API.acc.approveExpense(id) (expense:approve, never one's own): the pending expense goes to its category, on its date. */
export async function approveExpense(tx: TenantConn, id: number, actor: CashActor): Promise<CashDocResponse> {
  await assertLive(tx);
  if (!actor.canApprove) throw err('acc_approve_forbidden');
  const e = await one<{ no: string; state: CashDocState; amount: number; createdBy: number | null }>(tx, sql`
    select expense_no as no, state, amount::float8 as amount, created_by as "createdBy" from acc_expenses where id = ${id} for update`);
  if (!e) throw err('acc_doc_not_found');
  if (e.state !== 'pending') throw err('acc_not_pending');
  if (e.createdBy === actor.userId) throw err('acc_self_approval');
  await tx.execute(sql`update acc_expenses set state = 'posted', approved_by = ${actor.userId}, approved_at = now(), updated_at = now(), updated_by = ${actor.userId} where id = ${id}`);
  const pc = await postingContext(tx);
  const entryId = await postExpense(tx, pc, id, actor.userId);
  await audit(tx, { userId: actor.userId, model: 'expense', recordId: id, action: 'approve', ip: actor.ip, changes: { state: ['pending', 'posted'] } });
  return { id, no: e.no, state: 'posted', amount: e.amount, entryId };
}

/* ------------------------------------------------------------------ «إيراد متنوع» */

export async function createIncome(tx: TenantConn, req: IncomeRequest, key: string | null, actor: CashActor): Promise<CashDocResponse> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { categoryId: req.categoryId, amount, date: req.date ?? null, treasuryId: req.treasuryId ?? null };
  const again = await replay(tx, 'acc_other_income', key, fp);
  if (again) return again;
  const date = docDate(req.date, pc, actor);
  await categoryAccount(tx, req.categoryId, 'income');
  const { treasuryId, sessionId } = await resolveTreasury(tx, pc, req.treasuryId, actor);
  const [no] = await nextSequence(tx, 'acc_income');
  const ins = await insertDoc(tx, 'acc_other_income', key, fp, async (sp) => (await one<{ id: number }>(sp, sql`
    insert into acc_other_income (income_no, category_id, treasury_id, payer, date, amount, note, session_id, idempotency_key, created_by, updated_by)
    values (${no!}, ${req.categoryId}, ${treasuryId}, ${req.payer?.trim() || null}, ${date}, ${amount}, ${req.note?.trim() || null}, ${sessionId}, ${key},
      ${actor.userId}, ${actor.userId})
    returning id`))!.id);
  if ('replay' in ins) return ins.replay;
  const id = ins.id;
  const entryId = await postEntry(tx, pc, {
    date, kind: 'auto', source: { type: 'other_income', id, purpose: 'post', ref: no }, createdBy: actor.userId, dating: 'clamp',
    memo: `إيراد متنوع ${no}${req.payer?.trim() ? ` — ${req.payer.trim()}` : ''}`,
    lines: [dr(treasuryId, amount, { sessionId }), cr(req.categoryId, amount)],
  });
  await audit(tx, { userId: actor.userId, model: 'other_income', recordId: id, action: 'create', ip: actor.ip, changes: { no, amount, treasuryId, sessionId, request: fp } });
  return { id, no: no!, state: 'posted', amount, entryId };
}

/* ------------------------------------------------------------------ «إيداع نقدية» / «سحب نقدية» / «تحويل» */

export async function createTransfer(tx: TenantConn, req: TransferRequest, key: string | null, actor: CashActor): Promise<CashDocResponse> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { kind: req.kind, amount, fromId: req.fromId ?? null, toId: req.toId ?? null, date: req.date ?? null };
  const again = await replay(tx, 'acc_cash_transfers', key, fp);
  if (again) return again;
  let fromId: number;
  let toId: number;
  let sessionId: number | null = null;
  let date: string;
  if (req.kind === 'transfer') {
    if (!actor.canTransfer) throw err('acc_approve_forbidden');
    if (!req.fromId || !req.toId) throw err('acc_not_treasury');
    date = docDate(req.date, pc, actor);
    fromId = req.fromId;
    toId = req.toId;
    for (const side of [fromId, toId]) {
      const a = await treasuryAccount(tx, side);
      if (a.treasuryKind === 'drawer') {
        // a drawer counted by an open shift is moved only from inside that shift (the cashier's «إيداع / سحب نقدية»)
        const busy = await one(tx, sql`select 1 from cash_sessions where drawer_id = ${side} and state = 'open' for share`);
        if (busy) throw err('acc_drawer_in_shift');
      }
    }
  } else {
    const own = await openShiftOf(tx, actor.userId);
    if (!own) throw err('acc_no_shift');
    date = docDate(req.date, pc, { ...actor, canApprove: false, canTransfer: false });
    sessionId = own.id;
    // the other side: «الخزينة الرئيسية» (default) or «جاري المالك» only
    const other = (req.kind === 'in' ? req.fromId : req.toId) ?? acct(pc, 'cash_main');
    if (other !== acct(pc, 'cash_main') && other !== acct(pc, 'owner_current')) throw err('acc_pos_side', { accountId: other });
    fromId = req.kind === 'in' ? other : own.drawerId;
    toId = req.kind === 'in' ? own.drawerId : other;
  }
  if (fromId === toId) throw err('acc_same_treasury');
  const [no] = await nextSequence(tx, 'acc_transfer');
  const ins = await insertDoc(tx, 'acc_cash_transfers', key, fp, async (sp) => (await one<{ id: number }>(sp, sql`
    insert into acc_cash_transfers (transfer_no, kind, from_id, to_id, date, amount, note, session_id, idempotency_key, created_by, updated_by)
    values (${no!}, ${req.kind}, ${fromId}, ${toId}, ${date}, ${amount}, ${req.note?.trim() || null}, ${sessionId}, ${key}, ${actor.userId}, ${actor.userId})
    returning id`))!.id);
  if ('replay' in ins) return ins.replay;
  const id = ins.id;
  const memo = req.kind === 'in' ? `إيداع نقدية ${no}` : req.kind === 'out' ? `سحب نقدية ${no}` : `تحويل بين الخزائن ${no}`;
  const entryId = await postEntry(tx, pc, {
    date, kind: 'auto', source: { type: 'cash_transfer', id, purpose: 'post', ref: no }, createdBy: actor.userId, dating: 'clamp',
    memo: req.note?.trim() ? `${memo} — ${req.note.trim()}` : memo,
    lines: [dr(toId, amount, { sessionId }), cr(fromId, amount, { sessionId })],
  });
  await audit(tx, { userId: actor.userId, model: 'cash_transfer', recordId: id, action: 'create', ip: actor.ip, changes: { no, amount, fromId, toId, sessionId, request: fp } });
  return { id, no: no!, state: 'posted', amount, entryId };
}

/* ------------------------------------------------------------------ voids */

const TABLE: Record<CashDocKind, { table: string; no: string; source: string }> = {
  expense: { table: 'acc_expenses', no: 'expense_no', source: 'expense' },
  income: { table: 'acc_other_income', no: 'income_no', source: 'other_income' },
  transfer: { table: 'acc_cash_transfers', no: 'transfer_no', source: 'cash_transfer' },
};

/**
 * Void a document. A posted one: its entries reversed on today's date, the cash side into the drawer of the same shift
 * when it is still open, else the voider's open shift at the reception, else the main treasury (voidCashSide). A pending
 * expense: nothing more (it stays the recorder's advance) — or, when the cash came back, its advance entry reversed.
 */
export async function voidCashDoc(tx: TenantConn, kind: CashDocKind, id: number, req: VoidDocRequest, actor: CashActor): Promise<CashDocResponse> {
  const t = TABLE[kind];
  const d = await one<{ no: string; state: CashDocState; amount: number }>(tx, sql`
    select ${sql.raw(t.no)} as no, state, amount::float8 as amount from ${sql.raw(t.table)} where id = ${id} for update`);
  if (!d) throw err('acc_doc_not_found');
  if (d.state === 'void') throw err('acc_doc_void');
  const reason = req.reason.trim();
  const pc = await postingContext(tx);
  const remap = voidCashSide(tx, pc, { userId: actor.userId, atPos: !!actor.atPos }, acct(pc, 'cash_main'));
  let entryId: number | null = null;
  // the entries to reverse: a posted document's own; a formerly pending expense's advance too (its cash comes back);
  // a pending one's advance only when the cash came back
  const purposes = d.state === 'posted' ? ['post', 'pending'] : req.cashReturned ? ['pending'] : [];
  for (const purpose of purposes) {
    const e = await entryOf(tx, { type: t.source, id, purpose });
    if (!e) continue;
    entryId = (await reverseEntry(tx, pc, e, {
      date: pc.today, source: { type: t.source, id, purpose: `void:${purpose}`, ref: d.no }, memo: `إلغاء ${d.no}: ${reason}`, createdBy: actor.userId, remap,
    })) ?? entryId;
  }
  await tx.execute(sql`
    update ${sql.raw(t.table)} set state = 'void', void_reason = ${reason}, voided_by = ${actor.userId}, voided_at = now(), updated_at = now(), updated_by = ${actor.userId}
    where id = ${id}`);
  await audit(tx, { userId: actor.userId, model: t.source, recordId: id, action: 'void', ip: actor.ip, changes: { state: [d.state, 'void'], reason, cashReturned: !!req.cashReturned } });
  return { id, no: d.no, state: 'void', amount: d.amount, entryId };
}

/** The recorder of a document (a secretary may print and see only her own). */
export async function docOwner(conn: TenantConn, kind: CashDocKind, id: number): Promise<number | null | undefined> {
  const r = await one<{ by: number | null }>(conn, sql`select created_by as by from ${sql.raw(TABLE[kind].table)} where id = ${id}`);
  return r ? r.by : undefined;
}

/* ------------------------------------------------------------------ vouchers */

export async function cashVoucher(conn: TenantConn, kind: CashDocKind, id: number, lang: Lang): Promise<CashVoucherData> {
  const nm = (alias: string) => sql.raw(lang === 'en' ? `coalesce(${alias}.name_en, ${alias}.name_ar)` : `${alias}.name_ar`);
  const row = kind === 'transfer'
    ? await one<Record<string, unknown>>(conn, sql`
        select t.transfer_no as no, t.kind as direction, t.date, t.created_at as "createdAt", t.amount::float8 as amount, t.state, null as category,
          ${nm('fa')} as "from", ${nm('ta')} as "to", null as party, t.note, u.name as by, null as "approvedBy", t.void_reason as "voidReason", s.shift_no as "shiftNo"
        from acc_cash_transfers t join acc_accounts fa on fa.id = t.from_id join acc_accounts ta on ta.id = t.to_id
        left join users u on u.id = t.created_by left join cash_sessions s on s.id = t.session_id where t.id = ${id}`)
    : kind === 'expense'
      ? await one<Record<string, unknown>>(conn, sql`
          select e.expense_no as no, null as direction, e.date, e.created_at as "createdAt", e.amount::float8 as amount, e.state, ${nm('c')} as category,
            ${nm('ta')} as "from", null as "to", e.payee as party, e.note, u.name as by, ap.name as "approvedBy", e.void_reason as "voidReason", s.shift_no as "shiftNo"
          from acc_expenses e join acc_accounts c on c.id = e.category_id join acc_accounts ta on ta.id = e.treasury_id
          left join users u on u.id = e.created_by left join users ap on ap.id = e.approved_by left join cash_sessions s on s.id = e.session_id where e.id = ${id}`)
      : await one<Record<string, unknown>>(conn, sql`
          select i.income_no as no, null as direction, i.date, i.created_at as "createdAt", i.amount::float8 as amount, i.state, ${nm('c')} as category,
            null as "from", ${nm('ta')} as "to", i.payer as party, i.note, u.name as by, null as "approvedBy", i.void_reason as "voidReason", s.shift_no as "shiftNo"
          from acc_other_income i join acc_accounts c on c.id = i.category_id join acc_accounts ta on ta.id = i.treasury_id
          left join users u on u.id = i.created_by left join cash_sessions s on s.id = i.session_id where i.id = ${id}`);
  if (!row) throw err('acc_doc_not_found');
  const center = await loadCenter(conn);
  return {
    center: { nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl), phone: center.phone, address: center.address, receiptPaper: center.receiptPaper },
    kind, direction: (row['direction'] as CashVoucherData['direction']) ?? null, no: row['no'] as string, date: row['date'] as string,
    createdAt: toIso(row['createdAt'])!, amount: row['amount'] as number, state: row['state'] as CashDocState,
    category: (row['category'] as string | null) ?? null, from: (row['from'] as string | null) ?? null, to: (row['to'] as string | null) ?? null,
    party: (row['party'] as string | null) ?? null, note: (row['note'] as string | null) ?? null, by: (row['by'] as string | null) ?? null,
    approvedBy: (row['approvedBy'] as string | null) ?? null, voidReason: (row['voidReason'] as string | null) ?? null, shiftNo: (row['shiftNo'] as string | null) ?? null,
  };
}
