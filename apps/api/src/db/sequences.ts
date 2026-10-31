import { sql } from 'drizzle-orm';
import { apiError } from '../core/http/errors.js';
import { maybeCtx } from '../core/tenancy/tenant-context.js';
import type { TenantConn } from './types.js';

/** The yearly counters an offline operation can reach, and where their numbers live (a late year's next number is read from there). */
const YEARLY_NUMBERS: Readonly<Record<string, { table: string; column: string }>> = {
  receipt: { table: 'payments', column: 'receipt_no' },
  inv_order: { table: 'inv_orders', column: 'order_no' },
  inv_sale: { table: 'inv_cash_sales', column: 'sale_no' },
  acc_shift: { table: 'cash_sessions', column: 'shift_no' },
  acc_expense: { table: 'acc_expenses', column: 'expense_no' },
  acc_income: { table: 'acc_other_income', column: 'income_no' },
  acc_transfer: { table: 'acc_cash_transfers', column: 'transfer_no' },
};

/**
 * Reserve `n` consecutive numbers from the gapless counter `code` ('student' | 'group' | 'receipt' | 'refund')
 * and return them formatted. Call inside the business transaction.
 *   student → ST00001   group → G0001   receipt (yearly reset) → RC-2026-000001   refund (yearly) → RF-2026-000001
 *   «الكتب والمذكرات»: inv_item → IT00001   inv_order / inv_receipt / inv_sale (yearly) → BO- / GR- / WS-2026-000001
 *   inv_barcode → 290000000001 (twelve digits: inventory/barcodes.ts adds the EAN-13 check digit)
 * An offline operation (ReqCtx.offline) takes a number of the year it HAPPENED: the counter holds only its current year, so a number of a
 * year it has left comes after the highest of that year's numbers on record, under the counter's row lock. That year's series stays
 * without gaps, and today's counter does not move. A yearly counter with no table named above fails: the plain path would rewind it, and every
 * later document of the new year would then collide.
 */
export async function nextSequence(tx: TenantConn, code: string, n = 1): Promise<string[]> {
  const offlineDate = maybeCtx()?.offline?.date;
  const year = offlineDate ? Number(offlineDate.slice(0, 4)) : Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date()));
  if (offlineDate) {
    const numbers = YEARLY_NUMBERS[code];
    const late = await tx.execute(sql`select prefix, padding, reset, year from sequences where code = ${code} for update`);
    const c = late.rows[0] as { prefix: string; padding: number; reset: string; year: number | null } | undefined;
    if (c?.reset === 'yearly' && c.year !== null && year < c.year) {
      if (!numbers) throw apiError(409, 'offline_number_year', { ar: 'لا يمكن إصدار رقم لعام مضى لهذا المستند.', en: 'This document cannot take a number of a past year.' });
      const head = `${c.prefix}-${year}-`;
      const top = await tx.execute(sql`
        select coalesce(max(substr(${sql.raw(numbers.column)}, ${head.length + 1})::int), 0) as top from ${sql.raw(numbers.table)}
        where ${sql.raw(numbers.column)} like ${`${head}%`} and substr(${sql.raw(numbers.column)}, ${head.length + 1}) ~ '^[0-9]+$'`);
      const first = Number((top.rows[0] as { top: number }).top) + 1;
      return Array.from({ length: n }, (_, i) => `${head}${String(first + i).padStart(c.padding, '0')}`);
    }
  }
  const res = await tx.execute(sql`
    update sequences set
      next_value = case when reset = 'yearly' and year is distinct from ${year} then 1 + ${n}::int else next_value + ${n}::int end,
      year = case when reset = 'yearly' then ${year}::smallint else year end
    where code = ${code}
    returning next_value - ${n}::int as first, prefix, padding, reset, year`);
  const row = res.rows[0] as { first: number; prefix: string; padding: number; reset: string; year: number | null } | undefined;
  if (!row) throw new Error(`sequence '${code}' not found`);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const num = String(Number(row.first) + i).padStart(row.padding, '0');
    out.push(row.reset === 'yearly' ? `${row.prefix}-${row.year}-${num}` : `${row.prefix}${num}`);
  }
  return out;
}
