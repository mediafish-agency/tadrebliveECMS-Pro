import { sql } from 'drizzle-orm';
import type { TenantConn } from './types.js';

/**
 * Reserve `n` consecutive numbers from the gapless counter `code` ('student' | 'group' | 'receipt' | 'refund')
 * and return them formatted. Call inside the business transaction.
 *   student → ST00001   group → G0001   receipt (yearly reset) → RC-2026-000001   refund (yearly) → RF-2026-000001
 *   «الكتب والمذكرات»: inv_item → IT00001   inv_order / inv_receipt / inv_sale (yearly) → BO- / GR- / WS-2026-000001
 *   inv_barcode → 290000000001 (twelve digits: inventory/barcodes.ts adds the EAN-13 check digit)
 */
export async function nextSequence(tx: TenantConn, code: string, n = 1): Promise<string[]> {
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date()));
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
