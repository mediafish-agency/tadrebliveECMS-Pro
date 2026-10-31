/**
 * Stock movements (D7, docs/INVENTORY.md): every change of `inv_stock.on_hand` writes exactly one `inv_moves` row with
 * the same signed quantity (the ledger is append-only: on_hand = Σ moves). Reservations (ready pre-orders) change
 * `reserved` only and write no move. Each operation first locks the stock rows of its items in item-id order (SELECT …
 * FOR UPDATE: two sales of the same items never deadlock), then checks, then writes:
 *   issue    sale / handover (/ phase 2's ship): on_hand − q, guarded `on_hand − reserved ≥ q OR allow_negative` (from a
 *            reservation: `reserved ≥ q AND (on_hand ≥ q OR allow_negative)`, and reserved − q too; copies a return
 *            brought back in the same transaction — a damaged one written off — leave unguarded); the move carries the
 *            moving-average cost;
 *   reserve  reserved + q, all lines or none (same guard); unreserve: reserved − q;
 *   receive  on_hand + q, the moving average re-weighted with the unit cost (a receipt without a cost keeps it);
 *   return   on_hand + q at the line's issue cost (re-weighted the same way);
 *   adjust   adjust / write_off, signed: never below zero (409 inv_negative_stock) nor below what ready orders hold
 *            (409 inv_stock_reserved) unless the item allows negative stock; count: to the counted quantity, whatever
 *            is reserved (stock-ops.ts postCount then sends the newest ready orders that no longer fit back to waiting).
 * So reserved ≤ on hand holds for every item that does not allow negative stock.
 * After a change the low-stock rule runs (lowStockAfter): `stock.low` once when available falls to the reorder level
 * (> 0), cleared when it rises above it — delivered after the commit (notify() queues inside a transaction).
 */
import { sql } from 'drizzle-orm';
import { happenedAt, maybeCtx } from '../core/tenancy/tenant-context.js';
import { INV_ERRORS, type InvMoveKind } from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { one, pgArray, rows } from '../modules/billing/sql.js';
import { notify } from '../modules/notifications/bus.js';
import { stockLow } from '../modules/notifications/events.js';

/** What a stock change is about (each id names the document the move belongs to). */
export interface MoveRef {
  actorId: number | null;
  orderId?: number | null;
  receiptId?: number | null;
  countId?: number | null;
  returnId?: number | null;
  note?: string | null;
}

export interface StockQty {
  itemId: number;
  qty: number;
}

interface LockedStock {
  itemId: number;
  onHand: number;
  reserved: number;
  avgCost: number;
  allowNegative: boolean;
  reorderLevel: number;
}

/** The default location (one location now; every row and move names it, so branches can come later). */
export async function defaultLocation(conn: TenantConn): Promise<number> {
  const r = await one<{ id: number }>(conn, sql`select id from inv_locations where is_default limit 1`);
  if (!r) throw new Error('inventory: no default location (tenant migration 0022 inserts it)');
  return r.id;
}

/** Per item, summed, in item-id order (the lock order). */
export function byItem(lines: readonly StockQty[]): StockQty[] {
  const m = new Map<number, number>();
  for (const l of lines) m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.qty);
  return [...m.entries()].map(([itemId, qty]) => ({ itemId, qty })).sort((a, b) => a.itemId - b.itemId);
}

/**
 * Lock the stock rows of these items at the location (created first when missing: an item created before its first
 * move), in item-id order. Returns them by item id.
 */
export async function lockStock(tx: TenantConn, itemIds: readonly number[], location: number): Promise<Map<number, LockedStock>> {
  const ids = [...new Set(itemIds)].sort((a, b) => a - b);
  if (!ids.length) return new Map();
  await tx.execute(sql`
    insert into inv_stock (item_id, location_id) select x, ${location}::int from unnest(${pgArray(ids)}::int[]) as x
    on conflict (item_id, location_id) do nothing`);
  const r = await rows<LockedStock>(tx, sql`
    select s.item_id as "itemId", s.on_hand as "onHand", s.reserved, s.avg_cost::float8 as "avgCost", i.allow_negative as "allowNegative",
      i.reorder_level as "reorderLevel"
    from inv_stock s join inv_items i on i.id = s.item_id
    where s.item_id = any(${pgArray(ids)}::int[]) and s.location_id = ${location}
    order by s.item_id
    for update of s`);
  return new Map(r.map((x) => [x.itemId, x]));
}

async function insertMove(tx: TenantConn, m: { itemId: number; location: number; kind: InvMoveKind; qty: number; unitCost: number | null }, ref: MoveRef): Promise<void> {
  await tx.execute(sql`
    insert into inv_moves (item_id, location_id, kind, qty, unit_cost, order_id, receipt_id, count_id, return_id, note, created_by, created_at)
    values (${m.itemId}, ${m.location}, ${m.kind}, ${m.qty}, ${m.unitCost}, ${ref.orderId ?? null}, ${ref.receiptId ?? null},
      ${ref.countId ?? null}, ${ref.returnId ?? null}, ${ref.note ?? null}, ${ref.actorId}, ${happenedAt()})`);
}

const insufficient = (s: LockedStock | undefined, itemId: number) =>
  tableError(INV_ERRORS, 'inv_insufficient_stock', { itemId, available: s ? s.onHand - s.reserved : 0 });

/** A line leaving the stock: its kind (sale / handover) and quantity. */
export interface IssueLine extends StockQty {
  kind: Extract<InvMoveKind, 'sale' | 'handover' | 'ship' | 'write_off'>;
}

/**
 * Take lines out of the stock (409 inv_insufficient_stock {itemId, available} when an item has not enough and does not
 * allow negative stock). `fromReserved`: the quantities were reserved by a ready pre-order (released as they leave) —
 * and must still be on hand. `justReturned`: the copies came back in this same transaction (a damaged return's
 * write-off): they leave whatever other orders hold.
 * Returns each item's moving-average unit cost at issue (the order line's cost snapshot).
 */
export async function issueStock(
  tx: TenantConn, lines: readonly IssueLine[], ref: MoveRef, opts: { location: number; fromReserved?: boolean; justReturned?: boolean },
): Promise<Map<number, number>> {
  const totals = byItem(lines);
  const locked = await lockStock(tx, totals.map((t) => t.itemId), opts.location);
  for (const t of totals) {
    const s = locked.get(t.itemId);
    const ok = !s ? false
      : opts.justReturned ? true
      : opts.fromReserved ? s.reserved >= t.qty && (s.onHand >= t.qty || s.allowNegative)
      : s.onHand - s.reserved >= t.qty || s.allowNegative;
    if (!ok) {
      // the book already left the desk, with no connection to ask: the sale stands, the stock goes short, and a manager is told
      const off = maybeCtx()?.offline;
      if (!off || !s || (opts.fromReserved && s.reserved < t.qty)) throw insufficient(s, t.itemId);
      off.flags.push('stock_short');
    }
  }
  const costs = new Map<number, number>();
  for (const t of totals) {
    const s = locked.get(t.itemId)!;
    await tx.execute(sql`
      update inv_stock set on_hand = on_hand - ${t.qty}::int, reserved = reserved - ${opts.fromReserved ? t.qty : 0}::int, updated_at = now()
      where item_id = ${t.itemId} and location_id = ${opts.location}`);
    costs.set(t.itemId, s.avgCost);
  }
  for (const l of [...lines].sort((a, b) => a.itemId - b.itemId)) {
    await insertMove(tx, { itemId: l.itemId, location: opts.location, kind: l.kind, qty: -l.qty, unitCost: costs.get(l.itemId) ?? null }, ref);
  }
  await lowStockAfter(tx, totals.map((t) => t.itemId), opts.location);
  return costs;
}

/**
 * Reserve every line or none (a ready pre-order holds its stock): true when reserved, false when an item has not enough
 * available (the order then waits as awaiting_stock). An item that allows negative stock is always reservable.
 */
export async function reserveStock(tx: TenantConn, lines: readonly StockQty[], location: number): Promise<boolean> {
  const totals = byItem(lines);
  const locked = await lockStock(tx, totals.map((t) => t.itemId), location);
  if (!totals.every((t) => { const s = locked.get(t.itemId); return !!s && (s.onHand - s.reserved >= t.qty || s.allowNegative); })) return false;
  for (const t of totals) {
    await tx.execute(sql`update inv_stock set reserved = reserved + ${t.qty}::int, updated_at = now() where item_id = ${t.itemId} and location_id = ${location}`);
  }
  await lowStockAfter(tx, totals.map((t) => t.itemId), location);
  return true;
}

/** Release a reservation (a cancelled ready order). */
export async function unreserveStock(tx: TenantConn, lines: readonly StockQty[], location: number): Promise<void> {
  const totals = byItem(lines);
  const locked = await lockStock(tx, totals.map((t) => t.itemId), location);
  for (const t of totals) {
    const s = locked.get(t.itemId);
    if (!s || s.reserved < t.qty) throw new Error(`inventory: item ${t.itemId} has ${s?.reserved ?? 0} reserved, cannot release ${t.qty}`);
    await tx.execute(sql`update inv_stock set reserved = reserved - ${t.qty}::int, updated_at = now() where item_id = ${t.itemId} and location_id = ${location}`);
  }
  await lowStockAfter(tx, totals.map((t) => t.itemId), location);
}

/** A line coming in: its quantity and unit cost (null = unknown: the average stays). */
export interface InLine extends StockQty {
  unitCost: number | null;
}

/** The moving average after `q` units at `cost` join `onHand` units at `avg` (a negative or empty stock takes the new cost). */
export function movingAverage(onHand: number, avg: number, q: number, cost: number | null): number {
  if (cost === null) return avg;
  if (onHand <= 0) return cost;
  return Math.round(((onHand * avg + q * cost) / (onHand + q)) * 10_000) / 10_000;
}

/**
 * Bring lines into the stock: `receive` (a goods receipt) or `return` (a delivered line back, at its issue cost). The
 * moving-average cost is re-weighted per line.
 */
export async function receiveStock(tx: TenantConn, lines: readonly InLine[], kind: Extract<InvMoveKind, 'receive' | 'return' | 'ship_return'>, ref: MoveRef, location: number): Promise<void> {
  const locked = await lockStock(tx, lines.map((l) => l.itemId), location);
  for (const l of [...lines].sort((a, b) => a.itemId - b.itemId)) {
    const s = locked.get(l.itemId)!;
    const avg = movingAverage(s.onHand, s.avgCost, l.qty, l.unitCost);
    await tx.execute(sql`
      update inv_stock set on_hand = on_hand + ${l.qty}::int, avg_cost = ${avg}, updated_at = now()
      where item_id = ${l.itemId} and location_id = ${location}`);
    await insertMove(tx, { itemId: l.itemId, location, kind, qty: l.qty, unitCost: l.unitCost ?? s.avgCost }, ref);
    s.onHand += l.qty;
    s.avgCost = avg;
  }
  await lowStockAfter(tx, lines.map((l) => l.itemId), location);
}

/**
 * A signed correction of one item: `adjust` («تسوية»), `write_off` («إعدام تالف»: negative) or `count` (to the counted
 * quantity). An adjustment or a write-off never takes the stock below zero (409 inv_negative_stock {itemId, onHand})
 * nor below what ready orders hold (409 inv_stock_reserved {itemId, onHand, reserved}) unless the item allows negative
 * stock; a count is the shelf's truth (the caller requeues the orders that no longer fit). Returns the new on hand.
 */
export async function adjustStock(tx: TenantConn, itemId: number, delta: number, kind: Extract<InvMoveKind, 'adjust' | 'count' | 'write_off'>, ref: MoveRef, location: number): Promise<number> {
  const s = (await lockStock(tx, [itemId], location)).get(itemId);
  if (!s) throw tableError(INV_ERRORS, 'inv_item_not_found', { itemId });
  if (delta === 0) return s.onHand;
  if (kind !== 'count' && !s.allowNegative && delta < 0) {
    if (s.onHand + delta < 0) throw tableError(INV_ERRORS, 'inv_negative_stock', { itemId, onHand: s.onHand });
    if (s.onHand + delta < s.reserved) throw tableError(INV_ERRORS, 'inv_stock_reserved', { itemId, onHand: s.onHand, reserved: s.reserved });
  }
  await tx.execute(sql`update inv_stock set on_hand = on_hand + ${delta}::int, updated_at = now() where item_id = ${itemId} and location_id = ${location}`);
  await insertMove(tx, { itemId, location, kind, qty: delta, unitCost: s.avgCost }, ref);
  await lowStockAfter(tx, [itemId], location);
  return s.onHand + delta;
}

/**
 * The low-stock rule after a change: an item whose available stock (on hand − reserved) is at or below its reorder
 * level (> 0) and not flagged yet is flagged and `stock.low` goes to the stock:manage holders (after the commit); one
 * above its level again is unflagged (the next fall tells again).
 */
export async function lowStockAfter(tx: TenantConn, itemIds: readonly number[], location: number): Promise<void> {
  const ids = [...new Set(itemIds)];
  if (!ids.length) return;
  await tx.execute(sql`
    update inv_stock s set low_notified_at = null
    from inv_items i where i.id = s.item_id and s.item_id = any(${pgArray(ids)}::int[]) and s.location_id = ${location}
      and s.low_notified_at is not null and s.on_hand - s.reserved > i.reorder_level`);
  const low = await rows<{ itemId: number; itemName: string; available: number; reorderLevel: number }>(tx, sql`
    update inv_stock s set low_notified_at = now()
    from inv_items i where i.id = s.item_id and s.item_id = any(${pgArray(ids)}::int[]) and s.location_id = ${location}
      and s.low_notified_at is null and i.reorder_level > 0 and i.active and s.on_hand - s.reserved <= i.reorder_level
    returning i.id as "itemId", i.name_ar as "itemName", (s.on_hand - s.reserved) as available, i.reorder_level as "reorderLevel"`);
  for (const l of low) await notify(stockLow(l));
}

/** Σ moves and on hand of these items (the ledger invariant; tests and the item card). */
export async function ledgerCheck(conn: TenantConn, itemIds: readonly number[]): Promise<{ itemId: number; onHand: number; moves: number }[]> {
  if (!itemIds.length) return [];
  return rows(conn, sql`
    select i.id as "itemId", coalesce((select sum(s.on_hand) from inv_stock s where s.item_id = i.id), 0)::int as "onHand",
      coalesce((select sum(m.qty) from inv_moves m where m.item_id = i.id), 0)::int as moves
    from inv_items i where i.id = any(${pgArray([...itemIds])}::int[]) order by i.id`);
}

