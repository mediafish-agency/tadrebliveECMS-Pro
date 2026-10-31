/**
 * The document entries of the existing money operations (docs/ACCOUNTING.md §3.1, §11), posted from the queue (the
 * flusher, the sweep, the backfill): each is keyed by (source, id, purpose), so posting a document again writes nothing.
 *   receipt  RC-…  collect: Dr treasury (the shift's drawer, else the method's) / Cr 2103 student credit; void: the reversal,
 *                  its drawer cash where the voiding request put it (recordVoidTarget)
 *   refund   RF-…  refund:  Dr 2103 / Cr treasury; void: the reversal
 *   walk-in  WS-…  sale:    Dr treasury / Cr 4104 book sales (a return row: the opposite)
 *   goods receipt GR-… paid from a treasury: Dr 2105 its received value / Cr treasury its cost / ± 5104 the difference
 *                  (its stock moves are syncItems')
 * How a receipt's money meets the student's charges is syncStudents' (applications, accruals).
 */
import { sql } from 'drizzle-orm';
import { round2 } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { one } from '../modules/billing/sql.js';
import { receivedValues } from './grni.js';
import { acct, cairoDateOf, cr, dr, entryOf, methodTreasury, postEntry, postOrFind, reverseEntry, voidCashSide, type Line, type PostingContext } from './post.js';

/**
 * A void's cash side: where the voiding request put it (recordVoidTarget: the shift then open, or the method's treasury).
 * A void recorded before the accounting existed has none: its reversal mirrors the original lines.
 */
const voidRemap = (pc: PostingContext, sessionId: number | null, accountId: number | null): ((l: Line) => Line) | undefined =>
  accountId ? voidCashSide(pc, { sessionId, accountId }) : undefined;

/** A document's drawer: its shift's, or with no shift the one an offline operation left on it (payments.drawer_id, inv_cash_sales.drawer_id). */
async function drawerOf(conn: TenantConn, sessionId: number | null, drawerId: number | null = null): Promise<number | null> {
  if (!sessionId) return drawerId;
  const s = await one<{ drawerId: number }>(conn, sql`select drawer_id as "drawerId" from cash_sessions where id = ${sessionId}`);
  return s?.drawerId ?? null;
}

/** A receipt: its collect entry, and its void entry once it is void. */
export async function postPayment(tx: TenantConn, pc: PostingContext, paymentId: number): Promise<void> {
  const p = await one<{ id: number; no: string; studentId: number; date: string; amount: number; method: string; state: string; sessionId: number | null; drawerId: number | null; voidedAt: Date | null; by: number | null; voidedBy: number | null; voidSessionId: number | null; voidAccountId: number | null }>(tx, sql`
    select id, receipt_no as no, student_id as "studentId", payment_date as date, amount::float8 as amount, method, state,
      session_id as "sessionId", drawer_id as "drawerId", voided_at as "voidedAt", received_by as by, voided_by as "voidedBy",
      void_session_id as "voidSessionId", void_account_id as "voidAccountId"
    from payments where id = ${paymentId}`);
  if (!p) return;
  const source = { type: 'payment', id: p.id, ref: p.no };
  let collect = await entryOf(tx, { type: 'payment', id: p.id, purpose: 'collect' });
  if (!collect) {
    const treasury = (await drawerOf(tx, p.sessionId, p.drawerId)) ?? (await methodTreasury(tx, pc, p.method));
    const party = { type: 'student' as const, id: p.studentId };
    collect = await postOrFind(tx, pc, {
      date: p.date, kind: 'auto', source: { ...source, purpose: 'collect' }, memo: `إيصال تحصيل ${p.no}`, createdBy: p.by, dating: 'clamp',
      lines: [dr(treasury, p.amount, { party, sessionId: p.sessionId }), cr(acct(pc, 'student_credit'), p.amount, { party })],
    });
  }
  if (p.state === 'void' && collect) {
    await reverseEntry(tx, pc, collect, {
      date: p.voidedAt ? cairoDateOf(p.voidedAt) : pc.today, source: { ...source, purpose: 'void' }, memo: `إلغاء إيصال ${p.no}`, createdBy: p.voidedBy,
      remap: voidRemap(pc, p.voidSessionId, p.voidAccountId),
    });
  }
}

/** A refund: its entry, and its void entry once it is void. */
export async function postRefund(tx: TenantConn, pc: PostingContext, refundId: number): Promise<void> {
  const r = await one<{ id: number; no: string; studentId: number; date: string; amount: number; method: string; state: string; sessionId: number | null; voidedAt: Date | null; by: number | null; voidedBy: number | null; voidSessionId: number | null; voidAccountId: number | null }>(tx, sql`
    select id, refund_no as no, student_id as "studentId", refund_date as date, amount::float8 as amount, method, state,
      session_id as "sessionId", voided_at as "voidedAt", paid_by as by, voided_by as "voidedBy",
      void_session_id as "voidSessionId", void_account_id as "voidAccountId"
    from refunds where id = ${refundId}`);
  if (!r) return;
  const source = { type: 'refund', id: r.id, ref: r.no };
  let main = await entryOf(tx, { type: 'refund', id: r.id, purpose: 'refund' });
  if (!main) {
    const treasury = (await drawerOf(tx, r.sessionId)) ?? (await methodTreasury(tx, pc, r.method));
    const party = { type: 'student' as const, id: r.studentId };
    main = await postOrFind(tx, pc, {
      date: r.date, kind: 'auto', source: { ...source, purpose: 'refund' }, memo: `استرداد ${r.no}`, createdBy: r.by, dating: 'clamp',
      lines: [dr(acct(pc, 'student_credit'), r.amount, { party }), cr(treasury, r.amount, { party, sessionId: r.sessionId })],
    });
  }
  if (r.state === 'void' && main) {
    await reverseEntry(tx, pc, main, {
      date: r.voidedAt ? cairoDateOf(r.voidedAt) : pc.today, source: { ...source, purpose: 'void' }, memo: `إلغاء الاسترداد ${r.no}`, createdBy: r.voidedBy,
      remap: voidRemap(pc, r.voidSessionId, r.voidAccountId),
    });
  }
}

/** A walk-in sale «بيع سريع» or its return (a negative row): cash against 4104. */
export async function postCashSale(tx: TenantConn, pc: PostingContext, saleId: number): Promise<void> {
  const s = await one<{ id: number; no: string; kind: string; amount: number; method: string; sessionId: number | null; drawerId: number | null; createdAt: Date; by: number | null }>(tx, sql`
    select id, sale_no as no, kind, amount::float8 as amount, method, session_id as "sessionId", drawer_id as "drawerId", created_at as "createdAt", received_by as by
    from inv_cash_sales where id = ${saleId}`);
  if (!s) return;
  const treasury = (await drawerOf(tx, s.sessionId, s.drawerId)) ?? (await methodTreasury(tx, pc, s.method));
  // a sale is positive (cash in), a return negative (cash out): Dr treasury amount / Cr 4104 amount, signs included
  await postEntry(tx, pc, {
    date: cairoDateOf(s.createdAt), kind: 'auto', source: { type: 'cash_sale', id: s.id, purpose: 'sale', ref: s.no },
    memo: s.kind === 'sale' ? `بيع سريع ${s.no}` : `مرتجع بيع سريع ${s.no}`, createdBy: s.by, dating: 'clamp',
    lines: [{ account: treasury, amount: round2(s.amount), sessionId: s.sessionId }, { account: acct(pc, 'rev_books'), amount: round2(-s.amount) }],
  });
}

/**
 * A goods receipt paid from a treasury: 2105 is cleared by the receipt's RECEIVED value (what its stock moves credited it:
 * a line without a cost at the moving average), the treasury pays its cost, the difference goes to 5104 «فروق أسعار
 * المشتريات» — so no residual stays in 2105 (fix round 5; a receipt paid before keeps the residual of its first posting:
 * the entry is keyed and never posted again — docs/ACCOUNTING.md §7).
 */
export async function postReceiptPaid(tx: TenantConn, pc: PostingContext, receiptId: number): Promise<void> {
  const g = await one<{ id: number; no: string; date: string; total: number; paidAccountId: number | null; supplierId: number | null; by: number | null }>(tx, sql`
    select id, receipt_no as no, receipt_date as date, total_cost::float8 as total, paid_account_id as "paidAccountId",
      supplier_id as "supplierId", created_by as by
    from inv_receipts where id = ${receiptId}`);
  if (!g?.paidAccountId) return;
  const received = (await receivedValues(tx, [g.id])).get(g.id) ?? 0;
  if (!(g.total > 0) && !(received > 0)) return;
  const party = g.supplierId ? { type: 'vendor' as const, id: g.supplierId } : null;
  await postEntry(tx, pc, {
    date: g.date, kind: 'auto', source: { type: 'inv_receipt', id: g.id, purpose: 'paid', ref: g.no }, memo: `سداد قيمة إذن الاستلام ${g.no}`,
    createdBy: g.by, dating: 'clamp',
    lines: [
      dr(acct(pc, 'grni'), received, { party }), cr(g.paidAccountId, g.total, { party }),
      // what was paid beyond (+) or below (−) the received value
      dr(acct(pc, 'price_variance'), round2(g.total - received), { party }),
    ],
  });
}
