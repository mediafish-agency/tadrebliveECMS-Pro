/**
 * GET /api/pos/summary?date= — «ملخص اليوم»: the signed-in user's day at the desk (pos.ts CashierSummary). Their payments
 * (received_by), refunds (paid_by) and walk-in book sales «بيع سريع» (inv_cash_sales.received_by; a return's cash back is
 * its own negative row, counted like a refund) whose created_at falls on the Cairo day: what places a line on the day is
 * when it was recorded, so a receipt entered today for an earlier date counts today (flagged `backdated`). A line voided
 * since is listed and not counted. Totals per method, net = collected − refunded; the first and last receipt numbers of
 * the day (voided ones too: they used the numbers); the free copies the user handed over (copies, no money). No float,
 * no counting of the drawer.
 */
import { sql } from 'drizzle-orm';
import {
  PAYMENT_METHODS, round2,
  type CashierLine, type CashierMethodTotal, type CashierSummary, type Lang,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows, toIso } from '../billing/sql.js';

type LineRow = Omit<CashierLine, 'createdAt' | 'backdated' | 'counted'> & { createdAt: Date | string };

export async function cashierSummary(conn: TenantConn, cashier: { id: number; name: string }, date: string, lang: Lang, now: Date = new Date()): Promise<CashierSummary> {
  const name = lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`;
  // the Cairo day as instants: [date 00:00, date + 1 00:00) in Africa/Cairo
  const from = sql`(${date}::date::timestamp at time zone 'Africa/Cairo')`;
  const to = sql`((${date}::date + 1)::timestamp at time zone 'Africa/Cairo')`;
  const list = await rows<LineRow>(conn, sql`
    select * from (
      select 'payment' as kind, p.id, p.receipt_no as no, p.student_id as "studentId", st.code as "studentCode", ${name} as "studentName",
        p.amount::float8 as amount, p.method, p.payment_date as date, p.created_at as "createdAt", p.state
      from payments p join students st on st.id = p.student_id
      where p.received_by = ${cashier.id} and p.created_at >= ${from} and p.created_at < ${to}
      union all
      select 'refund', r.id, r.refund_no, r.student_id, st.code, ${name},
        r.amount::float8, r.method, r.refund_date, r.created_at, r.state
      from refunds r join students st on st.id = r.student_id
      where r.paid_by = ${cashier.id} and r.created_at >= ${from} and r.created_at < ${to}
      union all
      -- walk-in book sales and their returns (no student; the buyer's name when given)
      select case c.kind when 'sale' then 'walk_in' else 'walk_in_return' end, c.id, c.sale_no, null::int, null::text, c.buyer_name,
        abs(c.amount)::float8, c.method, (c.created_at at time zone 'Africa/Cairo')::date, c.created_at, 'posted'
      from inv_cash_sales c
      where c.received_by = ${cashier.id} and c.created_at >= ${from} and c.created_at < ${to}
    ) x
    order by "createdAt", kind, id`);
  // the order of each walk-in line (the order page and the slip)
  const walkIns = list.filter((l) => l.kind === 'walk_in' || l.kind === 'walk_in_return').map((l) => l.id);
  const orderOf = new Map((walkIns.length ? await rows<{ id: number; orderId: number }>(conn, sql`
    select id, order_id as "orderId" from inv_cash_sales where id = any(${pgArray(walkIns)}::int[])`) : []).map((r) => [r.id, r.orderId]));
  const handed = await one<{ n: number }>(conn, sql`
    select count(*)::int as n from inv_free_grants where given_by = ${cashier.id} and given_at >= ${from} and given_at < ${to}`);

  const lines: CashierLine[] = list.map((l) => ({
    ...l, createdAt: toIso(l.createdAt)!, backdated: l.date < date, counted: l.state === 'posted',
    ...(l.kind === 'walk_in' || l.kind === 'walk_in_return' ? { orderId: orderOf.get(l.id) ?? null } : {}),
  }));
  const counted = lines.filter((l) => l.counted);
  const byMethod = new Map<string, CashierMethodTotal>();
  for (const l of counted) {
    const m = byMethod.get(l.method) ?? { method: l.method, collected: 0, refunded: 0, net: 0, payments: 0, refunds: 0 };
    if (l.kind === 'payment' || l.kind === 'walk_in') {
      m.collected = round2(m.collected + l.amount);
      m.payments++;
    } else {
      m.refunded = round2(m.refunded + l.amount);
      m.refunds++;
    }
    m.net = round2(m.collected - m.refunded);
    byMethod.set(l.method, m);
  }
  const order = PAYMENT_METHODS.map((m) => m.value as string);
  const rank = (method: string) => (order.includes(method) ? order.indexOf(method) : order.length);
  const methods = [...byMethod.values()].sort((a, b) => rank(a.method) - rank(b.method) || a.method.localeCompare(b.method));
  const sum = (xs: readonly CashierLine[]) => round2(xs.reduce((s, l) => s + l.amount, 0));
  const collected = sum(counted.filter((l) => l.kind === 'payment' || l.kind === 'walk_in'));
  const refunded = sum(counted.filter((l) => l.kind === 'refund' || l.kind === 'walk_in_return'));
  const walkIn = counted.filter((l) => l.kind === 'walk_in');
  const voided = lines.filter((l) => !l.counted);
  const receipts = lines.filter((l) => l.kind === 'payment');
  return {
    date, cashier, generatedAt: now.toISOString(), methods,
    collected, refunded, net: round2(collected - refunded),
    payments: counted.filter((l) => l.kind === 'payment' || l.kind === 'walk_in').length,
    refunds: counted.filter((l) => l.kind === 'refund' || l.kind === 'walk_in_return').length,
    voided: voided.length, voidedAmount: sum(voided),
    backdated: counted.filter((l) => l.backdated).length,
    firstReceiptNo: receipts[0]?.no ?? null, lastReceiptNo: receipts.at(-1)?.no ?? null,
    handovers: handed?.n ?? 0, walkIns: walkIn.length,
    walkInNet: round2(sum(walkIn) - sum(counted.filter((l) => l.kind === 'walk_in_return'))),
    lines,
  };
}
