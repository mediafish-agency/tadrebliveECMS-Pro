/**
 * The cash documents (docs/ACCOUNTING.md §6): «مصروف» EX-…, «إيراد متنوع» OI-…, «إيداع نقدية» / «سحب نقدية» / «تحويل»
 * CT-…. Each is one transaction: the document, then its entry (posted at once, dated the document's date — refused in a
 * locked period). An expense over the center's limit recorded by a user who may not approve stays `pending` (no entry)
 * until «اعتماد». Voiding a posted document posts its reversal on the void date; voiding a pending expense posts nothing
 * — unless its money had left the treasury (`cashOut`): then Dr 1107 «عُهد وسلف» (the user who paid it) / Cr treasury.
 * The same Idempotency-Key replays the recorded document (409 acc_idempotency_mismatch when the request differs).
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
import { acct, assertOpen, cr, dr, entryOf, postEntry, postingContext, reverseEntry, type PostingContext } from './post.js';
import type { AccActor } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

export interface CashActor extends AccActor {
  userId: number;
  /** expense:approve: any amount posts at once */
  canApprove: boolean;
  /** cash:transfer: back-office transfers between any treasuries */
  canTransfer: boolean;
}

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

/** The open shift of a drawer (a back-office document on a drawer counts in that shift). */
async function shiftOfDrawer(tx: TenantConn, drawerId: number): Promise<number | null> {
  return (await one<{ id: number }>(tx, sql`select id from cash_sessions where drawer_id = ${drawerId} and state = 'open' for share`))?.id ?? null;
}

/**
 * Where a document's cash comes from / goes to: the given treasury (a drawer with an open shift counts in that shift),
 * else the user's open shift's drawer, else the main treasury — or 409 acc_shift_required when the center requires one.
 */
async function resolveTreasury(tx: TenantConn, pc: PostingContext, treasuryId: number | null | undefined, actor: CashActor): Promise<{ treasuryId: number; sessionId: number | null }> {
  if (treasuryId) {
    const t = await treasuryAccount(tx, treasuryId);
    return { treasuryId, sessionId: t.treasuryKind === 'drawer' ? await shiftOfDrawer(tx, treasuryId) : null };
  }
  const own = await openShiftOf(tx, actor.userId);
  if (own) return { treasuryId: own.drawerId, sessionId: own.id };
  const s = await one<{ requireShift: boolean }>(tx, sql`select require_shift as "requireShift" from acc_settings where id = 1`);
  if (s?.requireShift) throw err('acc_shift_required');
  return { treasuryId: acct(pc, 'cash_main'), sessionId: null };
}

function docDate(date: string | null | undefined, pc: PostingContext): string {
  const d = date ?? pc.today;
  if (d > cairoToday()) throw err('acc_date_future');
  assertOpen(pc, d);
  return d;
}

function positive(amount: number): number {
  const a = round2(amount);
  if (!(a > 0)) throw err('acc_amount_positive');
  return a;
}

/** A replay of the same key: the recorded document, or 409 when the request differs. */
async function replay(
  tx: TenantConn, table: 'acc_expenses' | 'acc_other_income' | 'acc_cash_transfers', key: string | null, fp: Record<string, unknown>,
): Promise<CashDocResponse | null> {
  if (!key) return null;
  const t = sql.raw(table);
  const no = sql.raw(table === 'acc_expenses' ? 'expense_no' : table === 'acc_other_income' ? 'income_no' : 'transfer_no');
  const kind = table === 'acc_expenses' ? 'expense' : table === 'acc_other_income' ? 'other_income' : 'cash_transfer';
  const prev = await one<{ id: number; no: string; state: CashDocState; amount: number; request: Record<string, unknown> | null }>(tx, sql`
    select d.id, d.${no} as no, d.state, d.amount::float8 as amount,
      (select a.changes -> 'request' from audit_log a where a.model = ${kind} and a.record_id = d.id and a.action = 'create' order by a.id limit 1) as request
    from ${t} d where d.idempotency_key = ${key}`);
  if (!prev) return null;
  const diff = Object.keys(fp).filter((k) => prev.request && JSON.stringify(prev.request[k] ?? null) !== JSON.stringify(fp[k] ?? null));
  if (diff.length) throw err('acc_idempotency_mismatch', { fields: diff, no: prev.no });
  return { id: prev.id, no: prev.no, state: prev.state, amount: prev.amount, entryId: await entryOf(tx, { type: kind, id: prev.id, purpose: 'post' }) };
}

/* ------------------------------------------------------------------ «مصروف» */

export async function createExpense(tx: TenantConn, req: ExpenseRequest, key: string | null, actor: CashActor): Promise<CashDocResponse> {
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { categoryId: req.categoryId, amount, date: req.date ?? null, treasuryId: req.treasuryId ?? null };
  const again = await replay(tx, 'acc_expenses', key, fp);
  if (again) return again;
  const date = docDate(req.date, pc);
  await categoryAccount(tx, req.categoryId, 'expense');
  const { treasuryId, sessionId } = await resolveTreasury(tx, pc, req.treasuryId, actor);
  const limit = (await one<{ limit: number }>(tx, sql`select expense_limit::float8 as limit from acc_settings where id = 1`))?.limit ?? 0;
  const state: CashDocState = !actor.canApprove && amount > limit ? 'pending' : 'posted';
  if (req.attachmentId && !(await one(tx, sql`select 1 from acc_attachments where id = ${req.attachmentId}`))) throw err('acc_doc_not_found', { attachmentId: req.attachmentId });
  const [no] = await nextSequence(tx, 'acc_expense');
  let id: number;
  try {
    id = (await one<{ id: number }>(tx, sql`
      insert into acc_expenses (expense_no, category_id, treasury_id, payee, attachment_id, date, amount, state, note, session_id, idempotency_key,
        approved_by, approved_at, created_by, updated_by)
      values (${no!}, ${req.categoryId}, ${treasuryId}, ${req.payee?.trim() || null}, ${req.attachmentId ?? null}, ${date}, ${amount}, ${state},
        ${req.note?.trim() || null}, ${sessionId}, ${key}, ${state === 'posted' ? actor.userId : null}, ${state === 'posted' ? sql`now()` : null},
        ${actor.userId}, ${actor.userId})
      returning id`))!.id;
  } catch (e) {
    if (isUniqueViolation(e) && key) throw err('acc_idempotency_mismatch', { fields: ['key'] });
    throw e;
  }
  const entryId = state === 'posted' ? await postExpense(tx, pc, id, actor.userId) : null;
  await audit(tx, { userId: actor.userId, model: 'expense', recordId: id, action: 'create', ip: actor.ip, changes: { no, amount, state, treasuryId, sessionId, request: fp } });
  return { id, no: no!, state, amount, entryId };
}

async function postExpense(tx: TenantConn, pc: PostingContext, id: number, by: number | null): Promise<number | null> {
  const e = await one<{ no: string; date: string; amount: number; categoryId: number; treasuryId: number; sessionId: number | null; payee: string | null }>(tx, sql`
    select expense_no as no, date, amount::float8 as amount, category_id as "categoryId", treasury_id as "treasuryId", session_id as "sessionId", payee
    from acc_expenses where id = ${id}`);
  return postEntry(tx, pc, {
    date: e!.date, kind: 'auto', source: { type: 'expense', id, purpose: 'post', ref: e!.no }, createdBy: by, dating: 'clamp',
    memo: `مصروف ${e!.no}${e!.payee ? ` — ${e!.payee}` : ''}`,
    lines: [dr(e!.categoryId, e!.amount), cr(e!.treasuryId, e!.amount, { sessionId: e!.sessionId })],
  });
}

/** POST API.acc.approveExpense(id) (expense:approve): a pending expense is posted on its own date. */
export async function approveExpense(tx: TenantConn, id: number, actor: CashActor): Promise<CashDocResponse> {
  if (!actor.canApprove) throw err('acc_approve_forbidden');
  const e = await one<{ no: string; state: CashDocState; amount: number }>(tx, sql`
    select expense_no as no, state, amount::float8 as amount from acc_expenses where id = ${id} for update`);
  if (!e) throw err('acc_doc_not_found');
  if (e.state !== 'pending') throw err('acc_not_pending');
  await tx.execute(sql`update acc_expenses set state = 'posted', approved_by = ${actor.userId}, approved_at = now(), updated_at = now(), updated_by = ${actor.userId} where id = ${id}`);
  const pc = await postingContext(tx);
  const entryId = await postExpense(tx, pc, id, actor.userId);
  await audit(tx, { userId: actor.userId, model: 'expense', recordId: id, action: 'approve', ip: actor.ip, changes: { state: ['pending', 'posted'] } });
  return { id, no: e.no, state: 'posted', amount: e.amount, entryId };
}

/* ------------------------------------------------------------------ «إيراد متنوع» */

export async function createIncome(tx: TenantConn, req: IncomeRequest, key: string | null, actor: CashActor): Promise<CashDocResponse> {
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { categoryId: req.categoryId, amount, date: req.date ?? null, treasuryId: req.treasuryId ?? null };
  const again = await replay(tx, 'acc_other_income', key, fp);
  if (again) return again;
  const date = docDate(req.date, pc);
  await categoryAccount(tx, req.categoryId, 'income');
  const { treasuryId, sessionId } = await resolveTreasury(tx, pc, req.treasuryId, actor);
  const [no] = await nextSequence(tx, 'acc_income');
  let id: number;
  try {
    id = (await one<{ id: number }>(tx, sql`
      insert into acc_other_income (income_no, category_id, treasury_id, payer, date, amount, note, session_id, idempotency_key, created_by, updated_by)
      values (${no!}, ${req.categoryId}, ${treasuryId}, ${req.payer?.trim() || null}, ${date}, ${amount}, ${req.note?.trim() || null}, ${sessionId}, ${key},
        ${actor.userId}, ${actor.userId})
      returning id`))!.id;
  } catch (e) {
    if (isUniqueViolation(e) && key) throw err('acc_idempotency_mismatch', { fields: ['key'] });
    throw e;
  }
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
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = { kind: req.kind, amount, fromId: req.fromId ?? null, toId: req.toId ?? null, date: req.date ?? null };
  const again = await replay(tx, 'acc_cash_transfers', key, fp);
  if (again) return again;
  const date = docDate(req.date, pc);
  let fromId: number;
  let toId: number;
  let sessionId: number | null = null;
  // the owner's current account «جاري المالك» may be the other side of a POS cash in / out
  const sideOk = async (id: number) => {
    const a = await account(tx, id);
    if (a.systemKey === 'owner_current') return;
    if (!a.treasuryKind) throw err('acc_not_treasury', { accountId: id });
    if (!a.active) throw err('acc_account_inactive', { accountId: id });
  };
  if (req.kind === 'transfer') {
    if (!actor.canTransfer) throw err('acc_approve_forbidden');
    if (!req.fromId || !req.toId) throw err('acc_not_treasury');
    fromId = req.fromId;
    toId = req.toId;
    await treasuryAccount(tx, fromId);
    await treasuryAccount(tx, toId);
    const fa = await account(tx, fromId);
    const ta = await account(tx, toId);
    sessionId = (fa.treasuryKind === 'drawer' ? await shiftOfDrawer(tx, fromId) : null) ?? (ta.treasuryKind === 'drawer' ? await shiftOfDrawer(tx, toId) : null);
  } else {
    const own = await openShiftOf(tx, actor.userId);
    if (!own) throw err('acc_no_shift');
    sessionId = own.id;
    const other = (req.kind === 'in' ? req.fromId : req.toId) ?? acct(pc, 'cash_main');
    await sideOk(other);
    fromId = req.kind === 'in' ? other : own.drawerId;
    toId = req.kind === 'in' ? own.drawerId : other;
  }
  if (fromId === toId) throw err('acc_same_treasury');
  const [no] = await nextSequence(tx, 'acc_transfer');
  let id: number;
  try {
    id = (await one<{ id: number }>(tx, sql`
      insert into acc_cash_transfers (transfer_no, kind, from_id, to_id, date, amount, note, session_id, idempotency_key, created_by, updated_by)
      values (${no!}, ${req.kind}, ${fromId}, ${toId}, ${date}, ${amount}, ${req.note?.trim() || null}, ${sessionId}, ${key}, ${actor.userId}, ${actor.userId})
      returning id`))!.id;
  } catch (e) {
    if (isUniqueViolation(e) && key) throw err('acc_idempotency_mismatch', { fields: ['key'] });
    throw e;
  }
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

/** Void a document: a posted one's reversal on today's date; a pending expense: nothing, or the custody entry. */
export async function voidCashDoc(tx: TenantConn, kind: CashDocKind, id: number, req: VoidDocRequest, actor: CashActor): Promise<CashDocResponse> {
  const t = TABLE[kind];
  const d = await one<{ no: string; state: CashDocState; amount: number; treasuryId: number | null; createdBy: number | null; sessionId: number | null }>(tx, sql`
    select ${sql.raw(t.no)} as no, state, amount::float8 as amount, ${kind === 'transfer' ? sql`from_id` : sql`treasury_id`} as "treasuryId",
      created_by as "createdBy", session_id as "sessionId"
    from ${sql.raw(t.table)} where id = ${id} for update`);
  if (!d) throw err('acc_doc_not_found');
  if (d.state === 'void') throw err('acc_doc_void');
  const reason = req.reason.trim();
  const pc = await postingContext(tx);
  let entryId: number | null = null;
  if (d.state === 'posted') {
    const posted = await entryOf(tx, { type: t.source, id, purpose: 'post' });
    if (posted) {
      entryId = await reverseEntry(tx, pc, posted, {
        date: pc.today, source: { type: t.source, id, purpose: 'void', ref: d.no }, memo: `إلغاء ${d.no}: ${reason}`, createdBy: actor.userId,
      });
    }
  } else if (kind === 'expense' && req.cashOut && d.treasuryId) {
    // a pending expense whose money had already left: the person who paid it owes it «عُهد وسلف»
    entryId = await postEntry(tx, pc, {
      date: pc.today, kind: 'auto', source: { type: 'expense', id, purpose: 'void_paid', ref: d.no }, createdBy: actor.userId, dating: 'clamp',
      memo: `مصروف مرفوض صُرف من الخزينة ${d.no}: ${reason}`,
      lines: [dr(acct(pc, 'advances'), d.amount, { party: d.createdBy ? { type: 'user', id: d.createdBy } : null }), cr(d.treasuryId, d.amount, { sessionId: d.sessionId })],
    });
  }
  await tx.execute(sql`
    update ${sql.raw(t.table)} set state = 'void', void_reason = ${reason}, voided_by = ${actor.userId}, voided_at = now(), updated_at = now(), updated_by = ${actor.userId}
    where id = ${id}`);
  await audit(tx, { userId: actor.userId, model: t.source, recordId: id, action: 'void', ip: actor.ip, changes: { state: [d.state, 'void'], reason, cashOut: !!req.cashOut } });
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
