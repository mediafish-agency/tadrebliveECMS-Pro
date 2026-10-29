/**
 * «الموردون وفواتيرهم» and «سداد الموردين» (ACC-2; docs/ACCOUNTING.md §16–§17). The vendors are `inv_suppliers` (grown
 * into general vendors). Each document is one transaction — the document, then its entry, dated the document's date
 * (refused in a locked period) — and nothing before the go-live step (422 acc_not_live):
 *   bill, receipt kind  VB-…  Dr 2105 the receipts' received value / Dr (Cr) 5104 the difference / Cr 2101 the amount (vendor)
 *   bill, expense kind  VB-…  Dr each line's account / Cr 2101 (vendor)
 *   bill, opening kind  VB-…  Dr 3104 / Cr 2101 (vendor) — written by «الأرصدة الافتتاحية» (opening.ts)
 *   payment             VP-…  Dr 2101 (vendor) / Cr the treasury (the user's open shift's drawer, as a cash document)
 *   a void              the reversal of the document's entry, dated today (its drawer cash as a cash document's void)
 * Allocation is the subledger's, never the ledger's: a payment's money meets a bill without any posting (both sit on 2101
 * with the vendor as the party). `bills.paid_amount` = Σ its allocations and `payments.unallocated_amount` = amount − Σ
 * its allocations; every change of one vendor's bills, payments and allocations takes the vendor's advisory lock first
 * (`acc-vendor`, held to the commit), so two payments on one bill run one after the other — the second sees what the first
 * left open — and the voids never deadlock with them. The database checks paid ≤ amount and 0 ≤ unallocated ≤ amount.
 * A goods receipt is billed once: a partial unique index keeps one LIVE link per receipt (a voided bill's go inactive).
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, cairoToday, round2,
  type AccSourceRef, type Lang, type UnbilledReceipt, type VendorBillDto, type VendorBillKind, type VendorBillRequest, type VendorDocResponse,
  type VendorDocState, type VendorOpenBill, type VendorOpenItems, type VendorPaymentDto, type VendorPaymentRequest, type VendorStatement,
  type VendorSummary,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { isUniqueViolation, one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { docDate, positive, resolveTreasury, type CashActor } from './cash-docs.js';
import { receivedValues } from './grni.js';
import { sourceRef } from './journals.js';
import {
  acct, assertOpen, cr, dr, entryOf, postEntry, postingContext, reverseEntry, voidCashSide, voidTargetNow, type Line, type PostingContext,
} from './post.js';
import { assertLive } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/* ------------------------------------------------------------------ shared bits */

/** Every AP subledger change of one vendor runs under this lock (held to the commit). */
export async function lockVendor(tx: TenantConn, vendorId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acc-vendor'), ${vendorId}::int)`);
}

interface VendorRow {
  id: number;
  name: string;
  phone: string | null;
  taxId: string | null;
  active: boolean;
}

export async function vendorRow(conn: TenantConn, id: number): Promise<VendorRow> {
  const v = await one<VendorRow>(conn, sql`select id, name, phone, tax_id as "taxId", active from inv_suppliers where id = ${id}`);
  if (!v) throw err('acc_vendor_not_found', { vendorId: id });
  return v;
}

/** Key lock + replay for the vendor documents (the pattern of cash-docs.ts: only the request that writes takes a number). */
type VendorTable = 'acc_vendor_bills' | 'acc_vendor_payments';
const DOC: Record<VendorTable, { no: string; model: string }> = {
  acc_vendor_bills: { no: 'bill_no', model: 'vendor-bill' },
  acc_vendor_payments: { no: 'payment_no', model: 'vendor-payment' },
};

async function begin(tx: TenantConn, table: VendorTable, key: string | null, fp: Record<string, unknown>): Promise<VendorDocResponse | null> {
  if (!key) return null;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acc-doc-key'), hashtext(${`${table}:${key}`}))`);
  const { no, model } = DOC[table];
  const prev = await one<{ id: number; no: string; state: VendorDocState; amount: number; request: Record<string, unknown> | null }>(tx, sql`
    select d.id, d.${sql.raw(no)} as no, d.state, d.amount::float8 as amount,
      (select a.changes -> 'request' from audit_log a where a.model = ${model} and a.record_id = d.id and a.action = 'create' order by a.id limit 1) as request
    from ${sql.raw(table)} d where d.idempotency_key = ${key}`);
  if (!prev) return null;
  const diff = Object.keys(fp).filter((k) => prev.request && JSON.stringify(prev.request[k] ?? null) !== JSON.stringify(fp[k] ?? null));
  if (diff.length) throw err('acc_idempotency_mismatch', { fields: diff, no: prev.no });
  const type = table === 'acc_vendor_bills' ? 'vendor_bill' : 'vendor_payment';
  return { id: prev.id, no: prev.no, state: prev.state, amount: prev.amount, entryId: await entryOf(tx, { type, id: prev.id, purpose: 'post' }) };
}

/** A document's date: never after today, never in a locked period (the cashier rule of cash documents applies to payments). */
function billDate(date: string | null | undefined, pc: PostingContext): string {
  const today = cairoToday();
  const d = date ?? today;
  if (d > today) throw err('acc_date_future');
  assertOpen(pc, d);
  return d;
}

/** One allocation: the payment's part on the bill (paid_amount / unallocated_amount move with it; the caller holds the vendor's lock). */
async function allocate(tx: TenantConn, paymentId: number, billId: number, amount: number, by: number | null): Promise<void> {
  const a = round2(amount);
  if (!(a > 0)) return;
  await tx.execute(sql`
    insert into acc_vendor_allocations (payment_id, bill_id, amount, created_by) values (${paymentId}, ${billId}, ${a}, ${by})
    on conflict (payment_id, bill_id) do update set amount = acc_vendor_allocations.amount + excluded.amount`);
  await tx.execute(sql`update acc_vendor_bills set paid_amount = paid_amount + ${a}, updated_at = now() where id = ${billId}`);
  await tx.execute(sql`update acc_vendor_payments set unallocated_amount = unallocated_amount - ${a}, updated_at = now() where id = ${paymentId}`);
}

/** The vendor's open bills, oldest first (due date, date, id), locked. The caller holds the vendor's lock. */
async function openBillsForUpdate(tx: TenantConn, vendorId: number): Promise<{ id: number; open: number }[]> {
  return rows<{ id: number; open: number }>(tx, sql`
    select id, (amount - paid_amount)::float8 as open from acc_vendor_bills
    where vendor_id = ${vendorId} and state = 'posted' and paid_amount < amount
    order by due_date, date, id for update`);
}

/**
 * Apply the vendor's unallocated payments (advances) to its open bills, oldest payment to oldest bill. Returns the amount
 * applied. The caller holds the vendor's lock.
 */
export async function applyAdvances(tx: TenantConn, vendorId: number, by: number | null): Promise<number> {
  const pays = await rows<{ id: number; left: number }>(tx, sql`
    select id, unallocated_amount::float8 as left from acc_vendor_payments
    where vendor_id = ${vendorId} and state = 'posted' and unallocated_amount > 0 order by date, id for update`);
  if (!pays.length) return 0;
  const bills = await openBillsForUpdate(tx, vendorId);
  let applied = 0;
  let b = 0;
  for (const p of pays) {
    let left = round2(p.left);
    while (left > 0 && b < bills.length) {
      const bill = bills[b]!;
      const take = round2(Math.min(left, bill.open));
      if (take > 0) {
        await allocate(tx, p.id, bill.id, take, by);
        applied = round2(applied + take);
        left = round2(left - take);
        bill.open = round2(bill.open - take);
      }
      if (bill.open <= 0) b++;
    }
    if (b >= bills.length) break;
  }
  return applied;
}

/* ------------------------------------------------------------------ «فاتورة مورد» */

/** May a bill line post to this account: an expense account, or an asset that is neither a treasury nor a system account. */
async function lineAccounts(tx: TenantConn, ids: readonly number[]): Promise<void> {
  const list = await rows<{ id: number; type: string; isGroup: boolean; active: boolean; treasury: string | null; key: string | null }>(tx, sql`
    select id, type, is_group as "isGroup", active, treasury_kind as treasury, system_key as key from acc_accounts where id = any(${pgArray([...ids])}::int[])`);
  for (const id of ids) {
    const a = list.find((x) => x.id === id);
    if (!a) throw err('acc_account_not_found', { accountId: id });
    if (a.isGroup) throw err('acc_account_group', { accountId: id });
    if (!a.active) throw err('acc_account_inactive', { accountId: id });
    const ok = a.type === 'expense' || (a.type === 'asset' && !a.treasury && !a.key);
    if (!ok) throw err('acc_bill_account', { accountId: id });
  }
}

/** An attachment the actor uploaded and no expense or bill holds yet (FOR KEY SHARE: the orphan cleanup waits). */
export async function checkAttachment(tx: TenantConn, attachmentId: number, userId: number): Promise<void> {
  const att = await one<{ by: number | null; used: boolean }>(tx, sql`
    select created_by as by,
      (exists (select 1 from acc_expenses e where e.attachment_id = ${attachmentId}) or exists (select 1 from acc_vendor_bills b where b.attachment_id = ${attachmentId})) as used
    from acc_attachments where id = ${attachmentId} for key share`);
  if (!att) throw err('acc_doc_not_found', { attachmentId });
  if (att.by !== userId || att.used) throw err('acc_attachment_not_yours');
}

export interface BillWrite {
  vendor: VendorRow;
  kind: VendorBillKind;
  date: string;
  dueDate: string;
  amount: number;
  grni: number;
  reference: string | null;
  note: string | null;
  attachmentId: number | null;
  openingId: number | null;
  key: string | null;
  lines: { accountId: number; amount: number; memo: string | null }[];
  receipts: { id: number; grni: number }[];
  /** the opening bill's counter account (3104) */
  counter?: number;
}

/** Insert a bill and post its entry (the caller validated it and holds the vendor's lock). */
export async function writeBill(tx: TenantConn, pc: PostingContext, w: BillWrite, actor: { userId: number | null }): Promise<{ id: number; no: string; entryId: number | null }> {
  const [no] = await nextSequence(tx, 'acc_vendor_bill');
  const id = (await one<{ id: number }>(tx, sql`
    insert into acc_vendor_bills (bill_no, vendor_id, kind, date, due_date, reference, note, amount, grni, attachment_id, opening_id, idempotency_key,
      created_by, updated_by)
    values (${no!}, ${w.vendor.id}, ${w.kind}, ${w.date}, ${w.dueDate}, ${w.reference}, ${w.note}, ${w.amount}, ${w.grni}, ${w.attachmentId},
      ${w.openingId}, ${w.key}, ${actor.userId}, ${actor.userId})
    returning id`))!.id;
  for (const l of w.lines) {
    await tx.execute(sql`insert into acc_vendor_bill_lines (bill_id, account_id, amount, memo) values (${id}, ${l.accountId}, ${l.amount}, ${l.memo})`);
  }
  for (const r of w.receipts) {
    try {
      await tx.execute(sql`insert into acc_vendor_bill_receipts (bill_id, receipt_id, grni) values (${id}, ${r.id}, ${r.grni})`);
    } catch (e) {
      if (isUniqueViolation(e, 'acc_vendor_bill_receipts_active_uq')) throw err('acc_receipt_billed', { receiptId: r.id });
      throw e;
    }
  }
  const party = { type: 'vendor' as const, id: w.vendor.id };
  const lines: Line[] = [cr(acct(pc, 'ap_vendors'), w.amount, { party })];
  if (w.kind === 'receipt') {
    lines.push(dr(acct(pc, 'grni'), w.grni, { party }));
    const variance = round2(w.amount - w.grni);
    if (variance !== 0) lines.push(dr(acct(pc, 'price_variance'), variance, { party }));
  } else if (w.kind === 'expense') {
    for (const l of w.lines) lines.push(dr(l.accountId, l.amount, { party, memo: l.memo }));
  } else {
    lines.push(dr(w.counter ?? acct(pc, 'opening_balances'), w.amount, { party }));
  }
  const memo = w.kind === 'opening'
    ? `رصيد افتتاحي للمورد ${w.vendor.name} — ${no}`
    : `فاتورة مورد ${no} — ${w.vendor.name}${w.reference ? ` (${w.reference})` : ''}`;
  const entryId = await postEntry(tx, pc, {
    date: w.date, kind: 'auto', source: { type: 'vendor_bill', id, purpose: 'post', ref: no }, memo, createdBy: actor.userId, lines, dating: 'strict',
  });
  return { id, no: no!, entryId };
}

/** The fields of a bill request its Idempotency-Key replays (another body under the key is 409). */
function billFingerprint(req: VendorBillRequest): Record<string, unknown> {
  return {
    vendorId: req.vendorId, kind: req.kind, receiptIds: [...(req.receiptIds ?? [])].sort((a, b) => a - b), amount: req.amount ?? null,
    lines: (req.lines ?? []).map((l) => [l.accountId, round2(l.amount)]), date: req.date ?? null, dueDate: req.dueDate ?? null,
    reference: req.reference?.trim() || null,
  };
}

/** POST API.acc.vendorBills (vendor-bill:create). */
export async function createVendorBill(tx: TenantConn, req: VendorBillRequest, key: string | null, actor: CashActor): Promise<VendorDocResponse> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const fp = billFingerprint(req);
  const again = await begin(tx, 'acc_vendor_bills', key, fp);
  if (again) return again;
  const vendor = await vendorRow(tx, req.vendorId);
  if (!vendor.active) throw err('acc_vendor_inactive', { vendorId: vendor.id });
  await lockVendor(tx, vendor.id);
  const date = billDate(req.date, pc);
  const dueDate = req.dueDate ?? date;
  if (dueDate < date) throw err('acc_due_before_date');
  // one live bill per vendor invoice number (under the vendor's lock; a voided bill does not count)
  const reference = req.reference?.trim() || null;
  if (reference) {
    const dup = await one<{ no: string }>(tx, sql`
      select bill_no as no from acc_vendor_bills
      where vendor_id = ${vendor.id} and state = 'posted' and kind <> 'opening' and lower(btrim(reference)) = lower(${reference}) limit 1`);
    if (dup) throw err('acc_vendor_ref_duplicate', { billNo: dup.no, reference });
  }
  const w: BillWrite = {
    vendor, kind: req.kind, date, dueDate, amount: 0, grni: 0, reference: req.reference?.trim() || null, note: req.note?.trim() || null,
    attachmentId: req.attachmentId ?? null, openingId: null, key, lines: [], receipts: [],
  };
  if (req.kind === 'receipt') {
    const ids = [...new Set(req.receiptIds ?? [])].sort((a, b) => a - b);
    if (!ids.length || ids.length > ACC_LIMITS.billReceiptsMax) throw err('acc_bill_receipts');
    // the receipts' rows locked (two bills of one receipt: the second sees the first's link)
    const found = await rows<{ id: number; no: string; supplierId: number | null; paidAccountId: number | null; billNo: string | null }>(tx, sql`
      select r.id, r.receipt_no as no, r.supplier_id as "supplierId", r.paid_account_id as "paidAccountId",
        (select b.bill_no from acc_vendor_bill_receipts l join acc_vendor_bills b on b.id = l.bill_id where l.receipt_id = r.id and l.active) as "billNo"
      from inv_receipts r where r.id = any(${pgArray(ids)}::int[]) order by r.id for update of r`);
    for (const id of ids) {
      const r = found.find((x) => x.id === id);
      if (!r) throw err('acc_receipt_not_found', { receiptId: id });
      if (r.supplierId !== null && r.supplierId !== vendor.id) throw err('acc_receipt_vendor', { receiptId: id, no: r.no });
      if (r.paidAccountId !== null) throw err('acc_receipt_paid', { receiptId: id, no: r.no });
      if (r.billNo) throw err('acc_receipt_billed', { receiptId: id, no: r.no, billNo: r.billNo });
    }
    const values = await receivedValues(tx, ids);
    w.receipts = ids.map((id) => ({ id, grni: values.get(id) ?? 0 }));
    w.grni = round2(w.receipts.reduce((s, r) => s + r.grni, 0));
    w.amount = req.amount == null ? w.grni : round2(req.amount);
    if (!(w.amount > 0)) throw err('acc_amount_positive');
  } else {
    const lines = (req.lines ?? []).map((l) => ({ accountId: l.accountId, amount: round2(l.amount), memo: l.memo?.trim() || null }));
    if (!lines.length || lines.length > ACC_LIMITS.billLinesMax || lines.some((l) => !(l.amount > 0))) throw err('acc_bill_lines');
    await lineAccounts(tx, lines.map((l) => l.accountId));
    w.lines = lines;
    w.amount = round2(lines.reduce((s, l) => s + l.amount, 0));
  }
  if (w.amount > ACC_LIMITS.amountMax) throw err('acc_amount_positive');
  if (w.attachmentId && actor.userId) await checkAttachment(tx, w.attachmentId, actor.userId);
  const { id, no, entryId } = await writeBill(tx, pc, w, actor);
  const applied = req.applyAdvances === false ? 0 : await applyAdvances(tx, vendor.id, actor.userId);
  await audit(tx, {
    userId: actor.userId, model: 'vendor-bill', recordId: id, action: 'create', ip: actor.ip,
    changes: { no, vendorId: vendor.id, kind: req.kind, amount: w.amount, grni: w.grni, receipts: w.receipts, applied, request: fp },
  });
  return { id, no, state: 'posted', amount: w.amount, entryId };
}

/**
 * POST API.acc.voidVendorBill(id) (vendor-bill:delete): its entry reversed today (moved past the lock date); what payments
 * had paid of it goes back to them, then to the vendor's other open bills, oldest first (what is left is the vendor's
 * advance); its goods receipts can be billed again.
 */
export async function voidVendorBill(tx: TenantConn, id: number, reason: string, actor: CashActor): Promise<VendorDocResponse> {
  const head = await one<{ vendorId: number }>(tx, sql`select vendor_id as "vendorId" from acc_vendor_bills where id = ${id}`);
  if (!head) throw err('acc_doc_not_found');
  await lockVendor(tx, head.vendorId);
  const b = await one<{ no: string; state: VendorDocState; amount: number }>(tx, sql`
    select bill_no as no, state, amount::float8 as amount from acc_vendor_bills where id = ${id} for update`);
  if (!b) throw err('acc_doc_not_found');
  if (b.state === 'void') throw err('acc_doc_void');
  const why = reason.trim();
  const pc = await postingContext(tx);
  const released = await rows<{ paymentId: number; amount: number }>(tx, sql`
    select payment_id as "paymentId", amount::float8 as amount from acc_vendor_allocations where bill_id = ${id} order by payment_id`);
  for (const a of released) {
    await tx.execute(sql`update acc_vendor_payments set unallocated_amount = unallocated_amount + ${a.amount}, updated_at = now() where id = ${a.paymentId}`);
  }
  await tx.execute(sql`delete from acc_vendor_allocations where bill_id = ${id}`);
  await tx.execute(sql`update acc_vendor_bill_receipts set active = false where bill_id = ${id}`);
  const e = await entryOf(tx, { type: 'vendor_bill', id, purpose: 'post' });
  const entryId = e ? await reverseEntry(tx, pc, e, {
    date: pc.today, source: { type: 'vendor_bill', id, purpose: 'void', ref: b.no }, memo: `إلغاء فاتورة المورد ${b.no}: ${why}`, createdBy: actor.userId,
  }) : null;
  await tx.execute(sql`
    update acc_vendor_bills set state = 'void', paid_amount = 0, void_reason = ${why}, voided_by = ${actor.userId}, voided_at = now(), updated_at = now(),
      updated_by = ${actor.userId}
    where id = ${id}`);
  // what the void freed goes to the vendor's other open bills at once, oldest first — the rule a new bill follows (fix 7);
  // after the state change, so the voided bill is never among them
  const applied = released.length ? await applyAdvances(tx, head.vendorId, actor.userId) : 0;
  await audit(tx, { userId: actor.userId, model: 'vendor-bill', recordId: id, action: 'void', ip: actor.ip, changes: { state: ['posted', 'void'], reason: why, released, applied } });
  return { id, no: b.no, state: 'void', amount: b.amount, entryId };
}

/* ------------------------------------------------------------------ «سداد مورد» */

function paymentFingerprint(req: VendorPaymentRequest, amount: number): Record<string, unknown> {
  return {
    vendorId: req.vendorId, amount, treasuryId: req.treasuryId ?? null, date: req.date ?? null,
    allocations: req.allocations == null ? null : req.allocations.map((a) => [a.billId, round2(a.amount)]),
  };
}

/** POST API.acc.vendorPayments (vendor-payment:create). */
export async function createVendorPayment(tx: TenantConn, req: VendorPaymentRequest, key: string | null, actor: CashActor): Promise<VendorDocResponse> {
  await assertLive(tx);
  const pc = await postingContext(tx);
  const amount = positive(req.amount);
  const fp = paymentFingerprint(req, amount);
  const again = await begin(tx, 'acc_vendor_payments', key, fp);
  if (again) return again;
  const vendor = await vendorRow(tx, req.vendorId);
  if (!vendor.active) throw err('acc_vendor_inactive', { vendorId: vendor.id });
  if (req.allocations && req.allocations.length > ACC_LIMITS.allocationsMax) throw err('acc_allocation_total');
  // where the money comes from: «جاري المالك» (the owner paid it himself) for an approver or the owner; otherwise a treasury
  // by the cash documents' rules (a cashier: their own open shift's drawer, today)
  let treasuryId: number;
  let sessionId: number | null = null;
  let date: string;
  if (req.treasuryId && req.treasuryId === acct(pc, 'owner_current')) {
    if (!actor.canApprove) throw err('acc_owner_side');
    treasuryId = req.treasuryId;
    date = docDate(req.date, pc, actor);
  } else {
    date = docDate(req.date, pc, actor);
    ({ treasuryId, sessionId } = await resolveTreasury(tx, pc, req.treasuryId, actor));
  }
  await lockVendor(tx, vendor.id);
  const [no] = await nextSequence(tx, 'acc_vendor_payment');
  const id = (await one<{ id: number }>(tx, sql`
    insert into acc_vendor_payments (payment_no, vendor_id, treasury_id, session_id, date, amount, unallocated_amount, reference, note, idempotency_key,
      created_by, updated_by)
    values (${no!}, ${vendor.id}, ${treasuryId}, ${sessionId}, ${date}, ${amount}, ${amount}, ${req.reference?.trim() || null}, ${req.note?.trim() || null},
      ${key}, ${actor.userId}, ${actor.userId})
    returning id`))!.id;
  const party = { type: 'vendor' as const, id: vendor.id };
  const entryId = await postEntry(tx, pc, {
    date, kind: 'auto', source: { type: 'vendor_payment', id, purpose: 'post', ref: no }, createdBy: actor.userId, dating: 'strict',
    memo: `سداد مورد ${no} — ${vendor.name}${req.reference?.trim() ? ` (${req.reference.trim()})` : ''}`,
    lines: [dr(acct(pc, 'ap_vendors'), amount, { party }), cr(treasuryId, amount, { party, sessionId })],
  });
  // the allocation: as given, or oldest first over the vendor's open bills; what is left is the vendor's advance
  const bills = await openBillsForUpdate(tx, vendor.id);
  const given: { billId: number; amount: number }[] = [];
  if (req.allocations) {
    let total = 0;
    for (const a of req.allocations) {
      const amt = round2(a.amount);
      if (!(amt > 0)) continue;
      const bill = bills.find((b) => b.id === a.billId);
      if (!bill) throw err('acc_allocation_bill', { billId: a.billId });
      if (amt > bill.open) throw err('acc_allocation_exceeds', { billId: a.billId, open: bill.open });
      bill.open = round2(bill.open - amt);
      total = round2(total + amt);
      given.push({ billId: a.billId, amount: amt });
    }
    if (total > amount) throw err('acc_allocation_total');
  } else {
    let left = amount;
    for (const b of bills) {
      if (left <= 0) break;
      const take = round2(Math.min(left, b.open));
      if (take > 0) given.push({ billId: b.id, amount: take });
      left = round2(left - take);
    }
  }
  for (const a of given) await allocate(tx, id, a.billId, a.amount, actor.userId);
  await audit(tx, {
    userId: actor.userId, model: 'vendor-payment', recordId: id, action: 'create', ip: actor.ip,
    changes: { no, vendorId: vendor.id, amount, treasuryId, sessionId, allocations: given, request: fp },
  });
  return { id, no: no!, state: 'posted', amount, entryId };
}

/**
 * POST API.acc.voidVendorPayment(id) (vendor-payment:delete): its entry reversed today — the drawer cash into the same
 * shift while it is open, else the voider's open shift, else the main treasury (a cash document's void) — and the bills it
 * paid reopen.
 */
export async function voidVendorPayment(tx: TenantConn, id: number, reason: string, actor: CashActor): Promise<VendorDocResponse> {
  const head = await one<{ vendorId: number }>(tx, sql`select vendor_id as "vendorId" from acc_vendor_payments where id = ${id}`);
  if (!head) throw err('acc_doc_not_found');
  await lockVendor(tx, head.vendorId);
  const p = await one<{ no: string; state: VendorDocState; amount: number; sessionId: number | null }>(tx, sql`
    select payment_no as no, state, amount::float8 as amount, session_id as "sessionId" from acc_vendor_payments where id = ${id} for update`);
  if (!p) throw err('acc_doc_not_found');
  if (p.state === 'void') throw err('acc_doc_void');
  const why = reason.trim();
  const pc = await postingContext(tx);
  const remap = voidCashSide(pc, await voidTargetNow(tx, p.sessionId, actor.userId, () => acct(pc, 'cash_main')));
  const released = await rows<{ billId: number; amount: number }>(tx, sql`
    select bill_id as "billId", amount::float8 as amount from acc_vendor_allocations where payment_id = ${id} order by bill_id`);
  for (const a of released) {
    await tx.execute(sql`update acc_vendor_bills set paid_amount = paid_amount - ${a.amount}, updated_at = now() where id = ${a.billId}`);
  }
  await tx.execute(sql`delete from acc_vendor_allocations where payment_id = ${id}`);
  const e = await entryOf(tx, { type: 'vendor_payment', id, purpose: 'post' });
  const entryId = e ? await reverseEntry(tx, pc, e, {
    date: pc.today, source: { type: 'vendor_payment', id, purpose: 'void', ref: p.no }, memo: `إلغاء سداد المورد ${p.no}: ${why}`, createdBy: actor.userId,
    remap,
  }) : null;
  await tx.execute(sql`
    update acc_vendor_payments set state = 'void', unallocated_amount = amount, void_reason = ${why}, voided_by = ${actor.userId}, voided_at = now(),
      updated_at = now(), updated_by = ${actor.userId}
    where id = ${id}`);
  await audit(tx, { userId: actor.userId, model: 'vendor-payment', recordId: id, action: 'void', ip: actor.ip, changes: { state: ['posted', 'void'], reason: why, released } });
  return { id, no: p.no, state: 'void', amount: p.amount, entryId };
}

/** POST API.acc.vendorAllocate(id) (vendor-payment:create): the vendor's advances to its open bills, oldest first. */
export async function allocateVendor(tx: TenantConn, vendorId: number, actor: CashActor): Promise<number> {
  await vendorRow(tx, vendorId);
  await lockVendor(tx, vendorId);
  const applied = await applyAdvances(tx, vendorId, actor.userId);
  if (applied > 0) await audit(tx, { userId: actor.userId, model: 'inv-supplier', recordId: vendorId, action: 'apply_advances', ip: actor.ip, changes: { applied } });
  return applied;
}

/* ------------------------------------------------------------------ reads */

/**
 * The goods receipts' costs (what the center paid for the books: their written cost, their received value, a bill's
 * variance) only for report:finance (canSeeCosts, like every cost elsewhere — review fix 8); the bills' and payments'
 * amounts are the vendor's balance, not costs.
 */
export const hideReceiptCosts = {
  open: (o: VendorOpenItems): VendorOpenItems => ({ ...o, receipts: o.receipts.map((r) => ({ ...r, totalCost: null, grni: null })) }),
  summaries: (list: VendorSummary[]): VendorSummary[] => list.map((v) => ({ ...v, unbilled: null })),
  bill: (b: VendorBillDto): VendorBillDto => ({ ...b, grni: b.kind === 'receipt' ? null : b.grni, variance: b.kind === 'receipt' ? null : b.variance, receipts: b.receipts.map((r) => ({ ...r, grni: null })) }),
};

const apBalance = (vendor: ReturnType<typeof sql>) => sql`coalesce((select sum(l.credit - l.debit) from acc_lines l join acc_accounts a on a.id = l.account_id
  where a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = ${vendor}), 0)::float8`;

/** The open bills of a vendor, oldest first. */
export async function openBills(conn: TenantConn, vendorId: number): Promise<VendorOpenBill[]> {
  return (await rows<VendorOpenBill>(conn, sql`
    select id, bill_no as no, kind, date, due_date as "dueDate", reference, amount::float8 as amount, paid_amount::float8 as paid,
      (amount - paid_amount)::float8 as open
    from acc_vendor_bills where vendor_id = ${vendorId} and state = 'posted' and paid_amount < amount order by due_date, date, id`));
}

/** Goods receipts not paid when received and not billed (or whose bill was voided): of this vendor, and those without one. */
export async function unbilledReceipts(conn: TenantConn, vendorId: number | null): Promise<UnbilledReceipt[]> {
  const list = await rows<Omit<UnbilledReceipt, 'grni'>>(conn, sql`
    select r.id, r.receipt_no as no, r.receipt_date as date, r.reference, r.supplier_id as "vendorId", r.total_qty as "totalQty", r.total_cost::float8 as "totalCost"
    from inv_receipts r
    where r.paid_account_id is null and not exists (select 1 from acc_vendor_bill_receipts l where l.receipt_id = r.id and l.active)
      ${vendorId ? sql`and (r.supplier_id = ${vendorId} or r.supplier_id is null)` : sql``}
    order by r.receipt_date, r.id limit ${ACC_LIMITS.reportRowsMax}`);
  const values = await receivedValues(conn, list.map((r) => r.id));
  return list.map((r) => ({ ...r, grni: values.get(r.id) ?? 0 }));
}

/** GET API.acc.vendorOpen(id). */
export async function vendorOpen(conn: TenantConn, vendorId: number): Promise<VendorOpenItems> {
  const v = await vendorRow(conn, vendorId);
  const b = await one<{ v: number }>(conn, sql`select ${apBalance(sql`${vendorId}`)} as v`);
  const advances = await rows<VendorOpenItems['advances'][number]>(conn, sql`
    select id, payment_no as no, date, amount::float8 as amount, unallocated_amount::float8 as unallocated from acc_vendor_payments
    where vendor_id = ${vendorId} and state = 'posted' and unallocated_amount > 0 order by date, id`);
  return { vendor: v, balance: round2(b?.v ?? 0), bills: await openBills(conn, vendorId), advances, receipts: await unbilledReceipts(conn, vendorId) };
}

/** GET API.acc.vendors: every vendor with its balance and open items. */
export async function vendorSummaries(conn: TenantConn, today: string = cairoToday()): Promise<VendorSummary[]> {
  const list = await rows<Omit<VendorSummary, 'unbilled'>>(conn, sql`
    select v.id, v.name, v.phone, v.tax_id as "taxId", v.active,
      ${apBalance(sql`v.id`)} as balance,
      (select count(*)::int from acc_vendor_bills b where b.vendor_id = v.id and b.state = 'posted' and b.paid_amount < b.amount) as "openBills",
      coalesce((select sum(b.amount - b.paid_amount) from acc_vendor_bills b where b.vendor_id = v.id and b.state = 'posted'), 0)::float8 as "openAmount",
      coalesce((select sum(b.amount - b.paid_amount) from acc_vendor_bills b where b.vendor_id = v.id and b.state = 'posted' and b.due_date <= ${today}::date), 0)::float8 as due,
      coalesce((select sum(b.amount - b.paid_amount) from acc_vendor_bills b where b.vendor_id = v.id and b.state = 'posted' and b.due_date < ${today}::date), 0)::float8 as overdue,
      coalesce((select sum(p.unallocated_amount) from acc_vendor_payments p where p.vendor_id = v.id and p.state = 'posted'), 0)::float8 as advance
    from inv_suppliers v order by v.active desc, v.name, v.id`);
  const receipts = await unbilledReceipts(conn, null);
  const unbilled = new Map<number, number>();
  for (const r of receipts) if (r.vendorId) unbilled.set(r.vendorId, round2((unbilled.get(r.vendorId) ?? 0) + (r.grni ?? 0)));
  return list.map((v) => ({
    ...v, balance: round2(v.balance), openAmount: round2(v.openAmount), due: round2(v.due), overdue: round2(v.overdue), advance: round2(v.advance),
    unbilled: unbilled.get(v.id) ?? 0,
  }));
}

/** GET API.acc.vendorBill(id). */
export async function vendorBillDto(conn: TenantConn, id: number, lang: Lang): Promise<VendorBillDto> {
  const b = await one<Omit<VendorBillDto, 'lines' | 'receipts' | 'allocations' | 'entryId' | 'variance' | 'open' | 'createdAt'> & { createdAt: Date }>(conn, sql`
    select b.id, b.bill_no as no, b.kind, b.vendor_id as "vendorId", v.name as "vendorName", b.date, b.due_date as "dueDate", b.reference, b.note,
      b.amount::float8 as amount, b.grni::float8 as grni, b.paid_amount::float8 as paid, b.state, b.attachment_id as "attachmentId",
      b.void_reason as "voidReason", u.name as "createdBy", b.created_at as "createdAt"
    from acc_vendor_bills b join inv_suppliers v on v.id = b.vendor_id left join users u on u.id = b.created_by where b.id = ${id}`);
  if (!b) throw err('acc_doc_not_found');
  const nm = lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`;
  const lines = await rows<VendorBillDto['lines'][number]>(conn, sql`
    select l.account_id as "accountId", a.code, ${nm} as name, l.amount::float8 as amount, l.memo
    from acc_vendor_bill_lines l join acc_accounts a on a.id = l.account_id where l.bill_id = ${id} order by l.id`);
  const receipts = await rows<VendorBillDto['receipts'][number]>(conn, sql`
    select r.id, r.receipt_no as no, r.receipt_date as date, l.grni::float8 as grni
    from acc_vendor_bill_receipts l join inv_receipts r on r.id = l.receipt_id where l.bill_id = ${id} order by r.id`);
  const allocations = await rows<VendorBillDto['allocations'][number]>(conn, sql`
    select p.id as "paymentId", p.payment_no as "paymentNo", p.date, a.amount::float8 as amount
    from acc_vendor_allocations a join acc_vendor_payments p on p.id = a.payment_id where a.bill_id = ${id} order by p.date, p.id`);
  return {
    ...b, createdAt: toIso(b.createdAt)!, variance: b.kind === 'receipt' ? round2(b.amount - (b.grni ?? 0)) : 0,
    open: b.state === 'posted' ? round2(b.amount - b.paid) : 0, lines, receipts, allocations,
    entryId: await entryOf(conn, { type: 'vendor_bill', id, purpose: 'post' }),
  };
}

/** GET API.acc.vendorPayment(id). */
export async function vendorPaymentDto(conn: TenantConn, id: number, lang: Lang): Promise<VendorPaymentDto> {
  const nm = lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`;
  const p = await one<Omit<VendorPaymentDto, 'allocations' | 'entryId' | 'createdAt'> & { createdAt: Date }>(conn, sql`
    select p.id, p.payment_no as no, p.vendor_id as "vendorId", v.name as "vendorName", p.date, p.amount::float8 as amount,
      p.unallocated_amount::float8 as unallocated, p.treasury_id as "treasuryId", ${nm} as "treasuryName", p.session_id as "sessionId",
      s.shift_no as "shiftNo", p.reference, p.note, p.state, p.void_reason as "voidReason", u.name as "createdBy", p.created_at as "createdAt",
    coalesce(a.system_key = 'owner_current', false) as "ownerSide"
    from acc_vendor_payments p join inv_suppliers v on v.id = p.vendor_id join acc_accounts a on a.id = p.treasury_id
    left join cash_sessions s on s.id = p.session_id left join users u on u.id = p.created_by where p.id = ${id}`);
  if (!p) throw err('acc_doc_not_found');
  const allocations = await rows<VendorPaymentDto['allocations'][number]>(conn, sql`
    select b.id as "billId", b.bill_no as "billNo", b.due_date as "dueDate", a.amount::float8 as amount
    from acc_vendor_allocations a join acc_vendor_bills b on b.id = a.bill_id where a.payment_id = ${id} order by b.due_date, b.id`);
  return { ...p, createdAt: toIso(p.createdAt)!, allocations, entryId: await entryOf(conn, { type: 'vendor_payment', id, purpose: 'post' }) };
}

/**
 * report('vendor-statement') ?vendorId&from&to: the vendor's lines of 2101, credit-normal (the balance is what the center
 * owes; negative = the vendor holds an advance), with the open bills and the advance now.
 */
export async function vendorStatement(conn: TenantConn, vendorId: number, p: { from: string; to: string }): Promise<VendorStatement> {
  const v = await vendorRow(conn, vendorId);
  const party = sql`a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = ${vendorId}`;
  const o = await one<{ v: number }>(conn, sql`
    select coalesce(sum(l.credit - l.debit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id where ${party} and l.entry_date < ${p.from}::date`);
  const list = await rows<{ lineId: number; entryId: number; date: string; memo: string | null; type: string; sourceId: number; ref: string | null; debit: number; credit: number }>(conn, sql`
    select l.id as "lineId", l.entry_id as "entryId", l.entry_date as date, coalesce(l.memo, e.memo) as memo, e.source_type as type, e.source_id as "sourceId",
      e.source_ref as ref, l.debit::float8 as debit, l.credit::float8 as credit
    from acc_lines l join acc_accounts a on a.id = l.account_id join acc_entries e on e.id = l.entry_id
    where ${party} and l.entry_date between ${p.from}::date and ${p.to}::date
    order by l.entry_date, l.entry_id, l.id limit ${ACC_LIMITS.reportRowsMax + 1}`);
  const truncated = list.length > ACC_LIMITS.reportRowsMax;
  const opening = round2(o?.v ?? 0);
  let bal = opening;
  const out = list.slice(0, ACC_LIMITS.reportRowsMax).map((l) => {
    bal = round2(bal + l.credit - l.debit);
    const source: AccSourceRef = sourceRef(l.type, l.sourceId, l.ref);
    return { lineId: l.lineId, entryId: l.entryId, date: l.date, memo: l.memo, source, debit: l.debit, credit: l.credit, balance: bal };
  });
  const adv = await one<{ v: number }>(conn, sql`
    select coalesce(sum(unallocated_amount), 0)::float8 as v from acc_vendor_payments where vendor_id = ${vendorId} and state = 'posted'`);
  return {
    vendor: v, ...p, opening, rows: out, closing: bal,
    totalDebit: round2(out.reduce((s, r) => s + r.debit, 0)), totalCredit: round2(out.reduce((s, r) => s + r.credit, 0)), truncated,
    bills: await openBills(conn, vendorId), advance: round2(adv?.v ?? 0),
  };
}
