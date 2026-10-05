/** Read side of billing: the student account (كشف حساب) and the printable receipt. */
import { sql } from 'drizzle-orm';
import type { InstallmentRow, Lang, ReceiptData, StudentAccount } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { studentBalance } from './ledger.js';
import { FUTURE_MONTH_NOTE, refreshMonthlyChargesQuietly } from './plans.js';
import { CREDIT_LINE, VOID_LINE, describeLine } from './receipt-text.js';
import { loadCenter, one, rows, toIso } from './sql.js';

/** Same rules (and order) as the registry SQL of installment.payStatus. */
const PAY_STATUS_SQL = sql`case
  when i.state in ('cancelled', 'waived') then 'cancelled'
  when i.residual <= 0 then 'paid'
  when i.due_date + coalesce((select c.grace_days from center_settings c where c.id = 1), 0) < current_date then 'overdue'
  when i.paid_amount > 0 then 'partial'
  when i.due_date <= current_date then 'due'
  else 'upcoming' end`;

export async function studentAccount(conn: TenantConn, studentId: number, lang: Lang): Promise<StudentAccount> {
  const exists = await one<{ id: number }>(conn, sql`select id from students where id = ${studentId}`);
  if (!exists) throw apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });
  await refreshMonthlyChargesQuietly(conn, { studentId });
  const planName = lang === 'en' ? sql`coalesce(pp.name_en, pp.name_ar)` : sql`pp.name_ar`;

  const [plans, installments, pays, balance] = await Promise.all([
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
    rows<InstallmentRow>(conn, sql`
      select i.id, i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate",
        i.amount::float8 as amount, i.discount_amount::float8 as "discountAmount", i.paid_amount::float8 as "paidAmount",
        i.residual::float8 as residual, i.state, i.student_plan_id as "studentPlanId", i.group_id as "groupId", g.name as "groupName",
        ${PAY_STATUS_SQL} as "payStatus"
      from installments i left join groups g on g.id = i.group_id
      where i.student_id = ${studentId}
        -- the future months cancelled when billing switched to "up to the current month" are noise in the account
        and not (i.state = 'cancelled' and i.note is not distinct from ${FUTURE_MONTH_NOTE})
      order by i.due_date, i.id`),
    rows<StudentAccount['payments'][number]>(conn, sql`
      select p.id, p.receipt_no as "receiptNo", p.amount::float8 as amount, p.method, p.payment_date as "paymentDate", p.state,
        p.reference, p.unallocated_amount::float8 as "unallocatedAmount", p.void_reason as "voidReason", p.notes,
        p.created_at as "createdAt", u.name as "receivedBy"
      from payments p left join users u on u.id = p.received_by
      where p.student_id = ${studentId}
      order by p.payment_date desc, p.id desc`),
    studentBalance(conn, studentId),
  ]);
  for (const p of pays) p['createdAt'] = toIso(p['createdAt']);
  return { studentId, plans, installments, payments: pays, balance };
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
  studentId: number;
  code: string;
  name: string;
  phone: string | null;
  receivedBy: string | null;
}

export async function receiptData(conn: TenantConn, paymentId: number, lang: Lang): Promise<ReceiptData> {
  const head = await one<ReceiptHead>(conn, sql`
    select p.id, p.receipt_no as "receiptNo", p.payment_date as "paymentDate", p.created_at as "createdAt", p.amount::float8 as amount,
      p.method, p.reference, p.state, p.notes, p.unallocated_amount::float8 as unallocated,
      s.id as "studentId", s.code, ${lang === 'en' ? sql`coalesce(s.name_en, s.name_ar)` : sql`s.name_ar`} as name,
      coalesce(s.phone, s.guardian_phone) as phone, u.name as "receivedBy"
    from payments p join students s on s.id = p.student_id left join users u on u.id = p.received_by
    where p.id = ${paymentId}`);
  if (!head) throw apiError(404, 'payment_not_found', { ar: 'هذا الإيصال غير موجود', en: 'Payment not found' });

  const [allocs, center, balanceAfter] = await Promise.all([
    rows<{ amount: number; kind: string; seqNo: number; periodMonth: string | null; dueDate: string; note: string | null; groupName: string | null }>(conn, sql`
      select pa.amount::float8 as amount, i.kind, i.seq_no as "seqNo", i.period_month as "periodMonth", i.due_date as "dueDate", i.note,
        g.name as "groupName"
      from payment_allocations pa join installments i on i.id = pa.installment_id left join groups g on g.id = i.group_id
      where pa.payment_id = ${paymentId}
      order by i.due_date, i.id`),
    loadCenter(conn),
    studentBalance(conn, head.studentId),
  ]);

  const lines: ReceiptData['lines'] = allocs.map((a) => ({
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

  return {
    center: {
      nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: center.logoUrl, phone: center.phone, address: center.address,
      receiptFooter: center.receiptFooter, receiptPaper: center.receiptPaper,
    },
    payment: {
      id: head.id, receiptNo: head.receiptNo, paymentDate: head.paymentDate, createdAt: toIso(head.createdAt)!, amount: head.amount,
      method: head.method, reference: head.reference, state: head.state, notes: head.notes,
    },
    student: { id: head.studentId, code: head.code, name: head.name, phone: head.phone },
    receivedBy: head.receivedBy,
    lines,
    balanceAfter,
  };
}
