/**
 * «حساب وسيط استلام بضاعة» (2105, docs/ACCOUNTING.md §7, §16): the received value of goods receipts — exactly what
 * syncItems credits 2105 for them: Σ round2(qty × unit cost) of their `receive` moves (a line received without a cost
 * carries the moving average as its cost). A module of its own: documents.ts (a receipt paid at once), vendors.ts (a
 * bill) and reconcile.ts (the `grni` check) all read it, and documents.ts sits under the posting queue (no cycle).
 */
import { sql } from 'drizzle-orm';
import { round2 } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { pgArray, rows } from '../modules/billing/sql.js';

/** The received value of these goods receipts (every one of them, 0 when it has no move). `null` = every receipt. */
export async function receivedValues(conn: TenantConn, ids: readonly number[] | null): Promise<Map<number, number>> {
  const out = new Map<number, number>((ids ?? []).map((id) => [id, 0]));
  if (ids && !ids.length) return out;
  const moves = await rows<{ receiptId: number; qty: number; unitCost: number | null }>(conn, sql`
    select receipt_id as "receiptId", qty, unit_cost::float8 as "unitCost" from inv_moves
    where kind = 'receive' and receipt_id is not null ${ids ? sql`and receipt_id = any(${pgArray([...ids])}::int[])` : sql``} order by id`);
  for (const m of moves) out.set(m.receiptId, round2((out.get(m.receiptId) ?? 0) + round2(m.qty * (m.unitCost ?? 0))));
  return out;
}
