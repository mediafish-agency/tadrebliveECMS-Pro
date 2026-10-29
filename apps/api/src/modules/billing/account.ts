/** Read side of billing: the student account (كشف حساب) and the printable receipt. */
import { sql } from 'drizzle-orm';
import {
  renderableLogo, type InstallmentRow, type Lang, type PublicReceiptData, type ReceiptData, type ReceiptLine, type RefundRow, type StudentAccount,
  type StudentBalance,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { currentTenant } from '../../core/tenancy/tenant-context.js';
import { studentBalance } from './ledger.js';
import { FUTURE_MONTH_NOTE, refreshMonthlyChargesQuietly } from './plans.js';
import { receiptPublicUrl } from './receipt-link.js';
import { CREDIT_LINE, REFUNDED_LINE, VOID_LINE, describeLine } from './receipt-text.js';
import { loadCenter, one, rows, toIso } from './sql.js';

/** Same rules (and order) as the registry SQL of installment.payStatus. */
const PAY_STATUS_SQL = sql`case
  when i.state in ('cancelled', 'waived') then 'cancelled'
  when i.residual <= 0 then 'paid'
  when i.due_date + coalesce((select c.grace_days from center_settings c where c.id = 1), 0) < current_date then 'overdue'
  when i.paid_amount > 0 then 'partial'
  when i.due_date <= current_date then 'due'
  else 'upcoming' end`;

/**
 * A student's charges as the account lists them (due date order), with their pay status. `openOnly`: only those still
 * taking money (residual > 0, not cancelled / waived) — the reception screen's FIFO preview.
 */
export function studentInstallments(conn: TenantConn, studentId: number, opts: { openOnly?: boolean } = {}): Promise<InstallmentRow[]> {
  return rows<InstallmentRow>(conn, sql`
    select i.id, i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate",
      i.amount::float8 as amount, i.discount_amount::float8 as "discountAmount", i.paid_amount::float8 as "paidAmount",
      i.residual::float8 as residual, i.state, i.student_plan_id as "studentPlanId", i.group_id as "groupId", g.name as "groupName",
      case when i.kind = 'extra' then i.note end as note,
      ${PAY_STATUS_SQL} as "payStatus",
      -- a book line's charge (D5: never a «استرداد» candidate; the order's «إرجاع» returns it)
      (select l.order_id from inv_order_lines l where l.installment_id = i.id) as "bookOrderId"
    from installments i left join groups g on g.id = i.group_id
    where i.student_id = ${studentId}
      -- the future months cancelled when billing switched to "up to the current month" are noise in the account
      and not (i.state = 'cancelled' and i.note is not distinct from ${FUTURE_MONTH_NOTE})
      ${opts.openOnly ? sql`and i.residual > 0 and i.state not in ('cancelled', 'waived')` : sql``}
    order by i.due_date, i.id`);
}

/**
 * The student account. `refunds` only when the user may read refunds (refund:read or payment:refund, as /m/refund and
 * the voucher): otherwise an empty list.
 */
export async function studentAccount(conn: TenantConn, studentId: number, lang: Lang, opts: { refunds?: boolean } = {}): Promise<StudentAccount> {
  const exists = await one<{ id: number }>(conn, sql`select id from students where id = ${studentId}`);
  if (!exists) throw apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });
  await refreshMonthlyChargesQuietly(conn, { studentId });
  const planName = lang === 'en' ? sql`coalesce(pp.name_en, pp.name_ar)` : sql`pp.name_ar`;

  const [plans, installments, pays, refunds, balance] = await Promise.all([
    rows<StudentAccount['plans'][number]>(conn, sql`
      select sp.id, sp.type, sp.amount::float8 as amount, sp.installments_count as "installmentsCount", sp.interval_months as "intervalMonths",
        sp.due_day as "dueDay", sp.registration_fee::float8 as "registrationFee", sp.start_date as "startDate", sp.end_date as "endDate",
        sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", sp.discount_reason as "discountReason",
        sp.discount_note as "discountNote", sp.state, sp.enrollment_id as "enrollmentId",
        case when pp.id is null then null else json_build_object('id', pp.id, 'display', ${planName}) end as plan,
        case when g.id is null then null else json_build_object('id', g.id, 'display', g.name) end as "group"
      from student_plans sp
      left join payment_plans pp on pp.id = sp.plan_id
      left join enrollments e on e.id = sp.enrollment_id
      left join groups g on g.id = e.group_id
      where sp.student_id = ${studentId}
      order by (sp.state = 'active') desc, sp.start_date desc, sp.id desc`),
    studentInstallments(conn, studentId),
    rows<StudentAccount['payments'][number]>(conn, sql`
      select p.id, p.receipt_no as "receiptNo", p.amount::float8 as amount, p.method, p.payment_date as "paymentDate", p.state,
        p.reference, p.unallocated_amount::float8 as "unallocatedAmount", p.refunded_amount::float8 as "refundedAmount",
        p.void_reason as "voidReason", p.notes, p.created_at as "createdAt", u.name as "receivedBy"
      from payments p left join users u on u.id = p.received_by
      where p.student_id = ${studentId}
      order by p.payment_date desc, p.id desc`),
    !(opts.refunds ?? true) ? Promise.resolve([] as RefundRow[]) : rows<RefundRow>(conn, sql`
      select r.id, r.refund_no as "refundNo", r.refund_date as "refundDate", r.amount::float8 as amount, r.deduction_amount::float8 as deduction,
        r.method, r.reference, r.state, r.reason, r.void_reason as "voidReason", r.deactivated,
        r.deduction_installment_id as "deductionInstallmentId", u.name as "paidBy", r.created_at as "createdAt"
      from refunds r left join users u on u.id = r.paid_by
      where r.student_id = ${studentId}
      order by r.refund_date desc, r.id desc`),
    studentBalance(conn, studentId),
  ]);
  for (const p of pays) p['createdAt'] = toIso(p['createdAt']);
  for (const r of refunds) r.createdAt = toIso(r.createdAt)!;
  return { studentId, plans, installments, payments: pays, refunds, balance };
}

interface ReceiptHead {
  id: number;
  receiptNo: string;
  paymentDate: string;
  createdAt: Date;
  amount: number;
  method: string;
  reference: string | null;
  state: string;
  notes: string | null;
  unallocated: number;
  refunded: number;
  publicToken: string;
  balanceSnapshot: StudentBalance | null;
  studentId: number;
  code: string;
  name: string;
  phone: string | null;
  receivedBy: string | null;
}

/** What both receipts (staff and public) are built from: one payment, by id or by its public token. */
interface LoadedReceipt {
  head: ReceiptHead;
  center: Awaited<ReturnType<typeof loadCenter>>;
  lines: ReceiptLine[];
  balanceAfter: StudentBalance;
  balanceAt: 'payment' | 'now';
}

const notFound = () => apiError(404, 'payment_not_found', { ar: 'هذا الإيصال غير موجود', en: 'Payment not found' });

async function loadReceipt(conn: TenantConn, by: { id: number } | { token: string }, lang: Lang): Promise<LoadedReceipt | null> {
  const where = 'id' in by ? sql`p.id = ${by.id}` : sql`p.public_token = ${by.token}`;
  const head = await one<ReceiptHead>(conn, sql`
    select p.id, p.receipt_no as "receiptNo", p.payment_date as "paymentDate", p.created_at as "createdAt", p.amount::float8 as amount,
      p.method, p.reference, p.state, p.notes, p.unallocated_amount::float8 as unallocated, p.refunded_amount::float8 as refunded,
      p.public_token as "publicToken",
      p.balance_snapshot as "balanceSnapshot",
      s.id as "studentId", s.code, ${lang === 'en' ? sql`coalesce(s.name_en, s.name_ar)` : sql`s.name_ar`} as name,
      coalesce(s.phone, s.guardian_phone) as phone, u.name as "receivedBy"
    from payments p join students s on s.id = p.student_id left join users u on u.id = p.received_by
    where ${where}`);
  if (!head) return null;

  // the balance printed at collect time; a voided payment (or one recorded before the snapshot existed) shows today's
  const snapshot = head.state !== 'void' ? head.balanceSnapshot : null;
  const [allocs, center, balanceAfter] = await Promise.all([
    rows<{ amount: number; kind: string; seqNo: number; periodMonth: string | null; dueDate: string; note: string | null; groupName: string | null }>(conn, sql`
      select pa.amount::float8 as amount, i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate", i.note,
        g.name as "groupName"
      from payment_allocations pa join installments i on i.id = pa.installment_id left join groups g on g.id = i.group_id
      where pa.payment_id = ${head.id}
      order by i.due_date, i.id`),
    loadCenter(conn),
    snapshot ? Promise.resolve(snapshot) : studentBalance(conn, head.studentId),
  ]);

  const lines: ReceiptLine[] = allocs.map((a) => ({
    description: describeLine(a, lang),
    groupName: a.groupName,
    periodMonth: a.periodMonth,
    amount: a.amount,
  }));
  if (head.state === 'void' && !lines.length) {
    lines.push({ description: VOID_LINE[lang], groupName: null, periodMonth: null, amount: head.amount });
  } else if (head.unallocated > 0) {
    lines.push({ description: CREDIT_LINE[lang], groupName: null, periodMonth: null, amount: head.unallocated });
  }
  // money a refund paid back out of this payment's credit: the lines still add up to the amount
  if (head.refunded > 0) lines.push({ description: REFUNDED_LINE[lang], groupName: null, periodMonth: null, amount: head.refunded });
  return { head, center, lines, balanceAfter, balanceAt: snapshot ? 'payment' : 'now' };
}

/** The whitelisted receipt (PublicReceiptData): what anyone holding the link may see. */
function publicPart(r: LoadedReceipt, tenant: Pick<TenantRecord, 'slug'>): PublicReceiptData {
  const { head, center } = r;
  return {
    center: {
      nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl), phone: center.phone, address: center.address,
      receiptFooter: center.receiptFooter, receiptPaper: center.receiptPaper,
    },
    payment: {
      receiptNo: head.receiptNo, paymentDate: head.paymentDate, createdAt: toIso(head.createdAt)!, amount: head.amount,
      method: head.method, reference: head.reference, state: head.state, notes: head.notes,
    },
    student: { code: head.code, name: head.name },
    lines: r.lines,
    balanceAfter: r.balanceAfter,
    balanceAt: r.balanceAt,
    publicUrl: receiptPublicUrl(tenant, head.publicToken),
  };
}

/** GET /api/payments/:id/receipt (staff): the public receipt plus ids, the student's phone and the cashier. */
export async function receiptData(conn: TenantConn, paymentId: number, lang: Lang, tenant: Pick<TenantRecord, 'slug'> = currentTenant()): Promise<ReceiptData> {
  const r = await loadReceipt(conn, { id: paymentId }, lang);
  if (!r) throw notFound();
  const pub = publicPart(r, tenant);
  return {
    ...pub,
    payment: { id: r.head.id, ...pub.payment },
    student: { id: r.head.studentId, ...pub.student, phone: r.head.phone },
    receivedBy: r.head.receivedBy,
  };
}

/** GET /api/public/receipts/:token: the whitelisted receipt, or null for an unknown token. */
export async function publicReceiptData(conn: TenantConn, token: string, lang: Lang, tenant: Pick<TenantRecord, 'slug'>): Promise<PublicReceiptData | null> {
  const r = await loadReceipt(conn, { token }, lang);
  return r && publicPart(r, tenant);
}
