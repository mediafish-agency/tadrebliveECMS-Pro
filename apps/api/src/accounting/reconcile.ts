/**
 * The reconciliation (docs/ACCOUNTING.md §9): each control account against its subledger, reported — never fixed by a
 * guess. Run by GET API.acc.report('reconciliation'), the daily pass and the backfill's last step.
 *   balanced        Σ debit = Σ credit over every line
 *   students_ar     1105 = Σ (net − paid) of live charges due on or before asOf
 *   student_credit  2103 = Σ unallocated_amount of posted payments + Σ allocations to live charges not due yet
 *   inventory       1106 = Σ round2(on_hand × avg_cost)
 *   ap_vendors      2101 (credit balance) = Σ (amount − paid_amount) of posted vendor bills − Σ unallocated_amount of posted
 *                   vendor payments (ACC-2: an over-payment is the vendor's advance, a debit inside 2101)
 *   grni            2105 (credit balance) = Σ the received value of goods receipts neither billed nor paid at receipt + the
 *                   residual of receipts paid at receipt before fix round 5 (received value − what their payment cleared);
 *                   a receipt billed or paid now holds 0 (docs/ACCOUNTING.md §7, §16)
 *   drawers         each open shift's drawer balance = its expected cash
 *   queue           nothing waiting
 * The ledger side counts every posted line (whatever its date): the subledgers are "now" too.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, round2, type AccCheck, type AccReconciliation } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { one, rows } from '../modules/billing/sql.js';
import { receivedValues } from './grni.js';
import { shiftCash } from './shifts.js';

const check = (key: AccCheck['key'], ledger: number, subledger: number, details: AccCheck['details'] = []): AccCheck => {
  const diff = round2(ledger - subledger);
  return { key, ok: diff === 0 && !details.length, ledger: round2(ledger), subledger: round2(subledger), diff, details: details.slice(0, 50) };
};

export async function reconcile(conn: TenantConn, asOf: string = cairoToday()): Promise<AccReconciliation> {
  const bal = (key: string) => sql`coalesce((select sum(l.debit - l.credit) from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = ${key}), 0)::float8`;
  const t = await one<{ d: number; c: number; ar: number; credit: number; inv: number; queue: number }>(conn, sql`
    select coalesce((select sum(debit) from acc_lines), 0)::float8 as d, coalesce((select sum(credit) from acc_lines), 0)::float8 as c,
      ${bal('students_ar')} as ar, -${bal('student_credit')} as credit, ${bal('inventory')} as inv,
      (select count(*) from acc_queue)::int as queue`);
  const ar = await one<{ v: number }>(conn, sql`
    select coalesce(sum(i.amount - i.discount_amount - coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)), 0)::float8 as v
    from installments i where i.state in ('open', 'paid') and i.due_date <= ${asOf}::date and i.amount - i.discount_amount > 0`);
  const credit = await one<{ v: number }>(conn, sql`
    select (coalesce((select sum(unallocated_amount) from payments where state = 'posted'), 0)
      + coalesce((select sum(pa.amount) from payment_allocations pa join installments i on i.id = pa.installment_id
          where i.state in ('open', 'paid') and i.due_date > ${asOf}::date), 0))::float8 as v`);
  const inv = await one<{ v: number }>(conn, sql`select coalesce(sum(round(on_hand * avg_cost, 2)), 0)::float8 as v from inv_stock`);
  const ap = await one<{ ledger: number; sub: number }>(conn, sql`
    select -${bal('ap_vendors')} as ledger,
      (coalesce((select sum(amount - paid_amount) from acc_vendor_bills where state = 'posted'), 0)
        - coalesce((select sum(unallocated_amount) from acc_vendor_payments where state = 'posted'), 0))::float8 as sub`);
  const vendors = await rows<{ id: number; name: string; ledger: number; subledger: number }>(conn, sql`
    with l as (
      select l.party_id as id, sum(l.credit - l.debit) as v from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key = 'ap_vendors' group by l.party_id
    ),
    s as (
      select x.id, sum(x.v) as v from (
        select vendor_id as id, amount - paid_amount as v from acc_vendor_bills where state = 'posted'
        union all select vendor_id, -unallocated_amount from acc_vendor_payments where state = 'posted'
      ) x group by x.id
    )
    select coalesce(l.id, s.id, 0) as id, coalesce(v.name, '—') as name, coalesce(l.v, 0)::float8 as ledger, coalesce(s.v, 0)::float8 as subledger
    from l full join s on s.id = l.id left join inv_suppliers v on v.id = coalesce(l.id, s.id)
    where coalesce(l.v, 0) <> coalesce(s.v, 0) order by 1 limit 50`);

  // the students / items behind a difference
  const arStudents = await rows<{ id: number; name: string; ledger: number; subledger: number }>(conn, sql`
    with l as (
      select l.party_id as id, sum(l.debit - l.credit) as v from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key = 'students_ar' and l.party_type = 'student' group by l.party_id
    ),
    s as (
      select i.student_id as id, sum(i.amount - i.discount_amount - coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0)) as v
      from installments i where i.state in ('open', 'paid') and i.due_date <= ${asOf}::date and i.amount - i.discount_amount > 0 group by i.student_id
    )
    select coalesce(l.id, s.id) as id, st.name_ar as name, coalesce(l.v, 0)::float8 as ledger, coalesce(s.v, 0)::float8 as subledger
    from l full join s on s.id = l.id left join students st on st.id = coalesce(l.id, s.id)
    where coalesce(l.v, 0) <> coalesce(s.v, 0) order by 1 limit 50`);
  const items = await rows<{ id: number; name: string; ledger: number; subledger: number }>(conn, sql`
    with l as (
      select l.item_id as id, sum(l.debit - l.credit) as v from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key = 'inventory' group by l.item_id
    ),
    s as (select item_id as id, sum(round(on_hand * avg_cost, 2)) as v from inv_stock group by item_id)
    select coalesce(l.id, s.id) as id, i.name_ar as name, coalesce(l.v, 0)::float8 as ledger, coalesce(s.v, 0)::float8 as subledger
    from l full join s on s.id = l.id left join inv_items i on i.id = coalesce(l.id, s.id)
    where coalesce(l.v, 0) <> coalesce(s.v, 0) order by 1 limit 50`);

  // 2105 per goods receipt: its own entries (the stock moves' credit, a payment at receipt's debit) less what live bills
  // cleared of it, against what it should hold (unbilled and unpaid: its received value; billed: 0; paid at receipt: the
  // residual of its payment — 0 since fix round 5)
  const grniLedger = await one<{ v: number }>(conn, sql`select -${bal('grni')} as v`);
  const receipts = await rows<{ id: number; no: string; paid: boolean; billed: boolean; billedGrni: number; own: number; paidDebit: number }>(conn, sql`
    select r.id, r.receipt_no as no, r.paid_account_id is not null as paid,
      exists (select 1 from acc_vendor_bill_receipts l where l.receipt_id = r.id and l.active) as billed,
      coalesce((select sum(l.grni) from acc_vendor_bill_receipts l where l.receipt_id = r.id and l.active), 0)::float8 as "billedGrni",
      coalesce((select sum(x.credit - x.debit) from acc_entries e join acc_lines x on x.entry_id = e.id join acc_accounts a on a.id = x.account_id
        where e.source_type = 'inv_receipt' and e.source_id = r.id and a.system_key = 'grni'), 0)::float8 as own,
      coalesce((select sum(x.debit) from acc_entries e join acc_lines x on x.entry_id = e.id join acc_accounts a on a.id = x.account_id
        where e.source_type = 'inv_receipt' and e.source_id = r.id and e.purpose = 'paid' and a.system_key = 'grni'), 0)::float8 as "paidDebit"
    from inv_receipts r order by r.id`);
  const received = await receivedValues(conn, null);
  let grniSub = 0;
  const grniDetails: AccCheck['details'] = [];
  for (const r of receipts) {
    const value = received.get(r.id) ?? 0;
    const expected = r.paid ? round2(value - r.paidDebit) : r.billed ? 0 : value;
    const ledger = round2(r.own - r.billedGrni);
    grniSub = round2(grniSub + expected);
    if (ledger !== expected) grniDetails.push({ id: r.id, name: r.no, ledger, subledger: expected });
  }

  // each open shift: the drawer's balance against its expected cash
  const open = await rows<{ id: number; shiftNo: string; drawerId: number; balance: number }>(conn, sql`
    select s.id, s.shift_no as "shiftNo", s.drawer_id as "drawerId",
      coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = s.drawer_id), 0)::float8 as balance
    from cash_sessions s where s.state = 'open' order by s.id`);
  const drawerDetails: AccCheck['details'] = [];
  let dl = 0;
  let ds = 0;
  for (const s of open) {
    const cash = await shiftCash(conn, s.id);
    dl += s.balance;
    ds += cash.expected;
    if (round2(s.balance) !== round2(cash.expected)) drawerDetails.push({ id: s.id, name: s.shiftNo, ledger: round2(s.balance), subledger: cash.expected });
  }

  const checks: AccCheck[] = [
    check('balanced', t!.d, t!.c),
    check('students_ar', t!.ar, ar?.v ?? 0, arStudents),
    check('student_credit', t!.credit, credit?.v ?? 0),
    check('inventory', t!.inv, inv?.v ?? 0, items),
    check('ap_vendors', ap?.ledger ?? 0, ap?.sub ?? 0, vendors),
    check('grni', grniLedger?.v ?? 0, grniSub, grniDetails),
    check('drawers', dl, ds, drawerDetails),
    check('queue', t!.queue, 0),
  ];
  return { asOf, ok: checks.every((c) => c.ok), checks };
}
