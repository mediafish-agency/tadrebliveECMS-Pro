/**
 * «استلام بضاعة», «تسوية» / «إعدام تالف», «الجرد» (stock:manage), the item's stock card and its labels. Each write is one
 * transaction (stock.ts: rows locked in item-id order, one append-only move per change).
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, INV_ERRORS, INV_LIMITS, cairoToday, round2,
  type CountCreateRequest, type CountLinesRequest, type GoodsReceiptRequest, type GoodsReceiptResponse, type InvCountDto, type InvCountLineDto,
  type InvMoveRow, type ItemStockCard, type LabelItem, type Lang, type StockAdjustRequest,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import type { Actor } from '../modules/billing/payments.js';
import { one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { fillAwaitingOrders, lockOrdersThenStock, requeueOverReserved } from './sales.js';
import { adjustStock, defaultLocation, receiveStock } from './stock.js';

const err = (code: keyof typeof INV_ERRORS, details?: Record<string, unknown>) => tableError(INV_ERRORS, code, details);

/** The items exist (404 inv_item_not_found {itemId}). */
async function assertItems(conn: TenantConn, itemIds: readonly number[]): Promise<void> {
  const ids = [...new Set(itemIds)];
  const found = new Set((await rows<{ id: number }>(conn, sql`select id from inv_items where id = any(${pgArray(ids)}::int[])`)).map((r) => r.id));
  const missing = ids.find((id) => !found.has(id));
  if (missing !== undefined) throw err('inv_item_not_found', { itemId: missing });
}

/* ------------------------------------------------------------------ «استلام بضاعة» */

/**
 * A goods receipt GR-…: the lines come in (the moving average re-weighted by each line's unit cost), then the
 * pre-orders waiting for these items are filled oldest first (ready: their stock reserved) and each one's guardians get
 * the portal push `book.ready` «طلبك جاهز للاستلام». Locks: the waiting orders, then every stock row of the receipt and
 * of those orders at once, in item-id order (sales.ts lockOrdersThenStock).
 */
export async function receiveGoods(tx: TenantConn, req: GoodsReceiptRequest, actor: Actor, rights: { anyTreasury?: boolean } = { anyTreasury: true }): Promise<GoodsReceiptResponse> {
  const date = req.receiptDate ?? cairoToday();
  if (date > cairoToday()) throw err('inv_date_future');
  if (!req.lines.length) throw err('inv_lines_empty');
  if (req.supplierId && !(await one(tx, sql`select 1 from inv_suppliers where id = ${req.supplierId}`))) throw err('inv_supplier_not_found');
  await assertItems(tx, req.lines.map((l) => l.itemId));
  // the waiting pre-orders first, then all the stock rows (order → stock: the lock order of «تسليم»)
  const location = await defaultLocation(tx);
  const waiting = await lockOrdersThenStock(tx, req.lines.map((l) => l.itemId), ['awaiting_stock'], location);
  const totalQty = req.lines.reduce((s, l) => s + l.qty, 0);
  const totalCost = round2(req.lines.reduce((s, l) => s + l.qty * (l.unitCost ?? 0), 0));
  // «الحسابات»: paid at once from a treasury (else on account until the vendor's bill)
  if (req.paidFromId) {
    const t = await one<{ key: string | null }>(tx, sql`select system_key as key from acc_accounts where id = ${req.paidFromId} and treasury_kind is not null and active`);
    if (!t) throw tableError(ACC_ERRORS, 'acc_not_treasury', { accountId: req.paidFromId });
    // a user without cash:transfer pays from the main treasury only (never a drawer or the bank)
    if (!rights.anyTreasury && t.key !== 'cash_main') throw tableError(ACC_ERRORS, 'acc_own_drawer_only', { accountId: req.paidFromId });
  }
  const [receiptNo] = await nextSequence(tx, 'inv_receipt');
  const r = await one<{ id: number }>(tx, sql`
    insert into inv_receipts (receipt_no, supplier_id, receipt_date, reference, note, total_qty, total_cost, created_by, updated_by, paid_account_id)
    values (${receiptNo}, ${req.supplierId ?? null}, ${date}, ${req.reference?.trim() || null}, ${req.note?.trim() || null}, ${totalQty}, ${totalCost},
      ${actor.userId}, ${actor.userId}, ${req.paidFromId ?? null})
    returning id`);
  const receiptId = r!.id;
  await receiveStock(tx, req.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCost: l.unitCost ?? null })), 'receive',
    { actorId: actor.userId, receiptId }, location);
  const ready = await fillAwaitingOrders(tx, waiting);
  await audit(tx, {
    userId: actor.userId, model: 'inv-receipt', recordId: receiptId, action: 'create', ip: actor.ip,
    changes: { receiptNo, supplierId: req.supplierId ?? null, lines: req.lines, readyOrders: ready.map((o) => o.orderNo) },
  });
  return { receiptId, receiptNo: receiptNo!, readyOrders: ready.map((o) => o.orderNo) };
}

/* ------------------------------------------------------------------ «تسوية» / «إعدام تالف» */

/**
 * «تسوية» (signed) / «إعدام تالف» (negative): never below zero nor below what ready orders hold (stock.ts adjustStock); a
 * positive one fills the pre-orders waiting for the item (locked first: order → stock).
 */
export async function adjust(tx: TenantConn, req: StockAdjustRequest, actor: Actor): Promise<void> {
  if (req.kind === 'write_off' && req.qty >= 0) throw err('inv_negative_stock', { itemId: req.itemId });
  await assertItems(tx, [req.itemId]);
  const location = await defaultLocation(tx);
  const waiting = req.qty > 0 ? await lockOrdersThenStock(tx, [req.itemId], ['awaiting_stock'], location) : [];
  await adjustStock(tx, req.itemId, req.qty, req.kind, { actorId: actor.userId, note: req.reason }, location);
  const ready = await fillAwaitingOrders(tx, waiting);
  await audit(tx, {
    userId: actor.userId, model: 'inv-item', recordId: req.itemId, action: req.kind, ip: actor.ip,
    changes: { qty: req.qty, reason: req.reason, ...(ready.length ? { readyOrders: ready.map((o) => o.orderNo) } : {}) },
  });
}

/* ------------------------------------------------------------------ «الجرد» */

/** Open a count: one line per item (the given ones, else every active item) with what is on hand now. */
export async function createCount(tx: TenantConn, req: CountCreateRequest, actor: Actor): Promise<number> {
  const location = await defaultLocation(tx);
  if (req.itemIds?.length) await assertItems(tx, req.itemIds);
  const c = await one<{ id: number }>(tx, sql`
    insert into inv_counts (note, created_by, updated_by) values (${req.note?.trim() || null}, ${actor.userId}, ${actor.userId}) returning id`);
  const inserted = await rows<{ id: number }>(tx, sql`
    insert into inv_count_lines (count_id, item_id, expected)
    select ${c!.id}::int, i.id, coalesce(s.on_hand, 0) from inv_items i
    left join inv_stock s on s.item_id = i.id and s.location_id = ${location}
    where ${req.itemIds?.length ? sql`i.id = any(${pgArray(req.itemIds)}::int[])` : sql`i.active`}
    order by i.name_ar, i.id
    limit ${INV_LIMITS.countLinesMax}
    returning id`);
  await audit(tx, { userId: actor.userId, model: 'inv-count', recordId: c!.id, action: 'create', ip: actor.ip, changes: { lines: inserted.length } });
  return c!.id;
}

async function lockCount(tx: TenantConn, countId: number): Promise<{ state: string }> {
  const c = await one<{ state: string }>(tx, sql`select state from inv_counts where id = ${countId} for update`);
  if (!c) throw err('inv_count_not_found');
  if (c.state !== 'draft') throw err('inv_count_closed');
  return c;
}

/** Fill counted quantities (null = not counted: left as it is). */
export async function saveCountLines(tx: TenantConn, countId: number, req: CountLinesRequest, actor: Actor): Promise<void> {
  await lockCount(tx, countId);
  if (!req.lines.length) return;
  await tx.execute(sql`
    update inv_count_lines l set counted = v.counted
    from unnest(${pgArray(req.lines.map((x) => x.lineId))}::int[], ${pgArray(req.lines.map((x) => x.counted))}::int[]) as v(id, counted)
    where l.id = v.id and l.count_id = ${countId}`);
  await tx.execute(sql`update inv_counts set updated_at = now(), updated_by = ${actor.userId} where id = ${countId}`);
}

/**
 * «ترحيل الجرد»: each counted line becomes a `count` move of counted − on hand NOW (moves since the count was opened are
 * kept: the shelf is the truth at posting), in item-id order; the count is closed. Then reserved ≤ on hand again: where
 * the count fell below what ready orders hold, the newest of them go back to «في انتظار المخزون» (returned as
 * `requeuedOrders`); where it rose, the waiting orders are filled oldest first. Locks: the count, the ready and waiting
 * orders of the counted items, then every stock row at once (order → stock).
 */
export async function postCount(tx: TenantConn, countId: number, actor: Actor): Promise<{ requeuedOrders: string[]; readyOrders: string[] }> {
  await lockCount(tx, countId);
  const lines = await rows<{ id: number; itemId: number; counted: number }>(tx, sql`
    select id, item_id as "itemId", counted from inv_count_lines where count_id = ${countId} and counted is not null order by item_id`);
  const location = await defaultLocation(tx);
  const itemIds = lines.map((l) => l.itemId);
  const open = await lockOrdersThenStock(tx, itemIds, ['ready', 'awaiting_stock'], location);
  const onHand = new Map((await rows<{ itemId: number; onHand: number }>(tx, sql`
    select item_id as "itemId", on_hand as "onHand" from inv_stock where item_id = any(${pgArray(itemIds.length ? itemIds : [0])}::int[]) and location_id = ${location}`))
    .map((r) => [r.itemId, r.onHand]));
  for (const l of lines) {
    const delta = l.counted - (onHand.get(l.itemId) ?? 0);
    await adjustStock(tx, l.itemId, delta, 'count', { actorId: actor.userId, countId }, location);
    await tx.execute(sql`update inv_count_lines set delta = ${delta} where id = ${l.id}`);
  }
  const requeued = await requeueOverReserved(tx, itemIds, open.filter((o) => o.status === 'ready'), actor, location);
  const ready = await fillAwaitingOrders(tx, open.filter((o) => o.status === 'awaiting_stock'));
  await tx.execute(sql`update inv_counts set state = 'posted', posted_at = now(), posted_by = ${actor.userId}, updated_at = now() where id = ${countId}`);
  const result = { requeuedOrders: requeued.map((o) => o.orderNo), readyOrders: ready.map((o) => o.orderNo) };
  await audit(tx, { userId: actor.userId, model: 'inv-count', recordId: countId, action: 'post', ip: actor.ip, changes: { lines: lines.length, ...result } });
  return result;
}

export async function cancelCount(tx: TenantConn, countId: number, actor: Actor): Promise<void> {
  await lockCount(tx, countId);
  await tx.execute(sql`update inv_counts set state = 'cancelled', updated_at = now(), updated_by = ${actor.userId} where id = ${countId}`);
  await audit(tx, { userId: actor.userId, model: 'inv-count', recordId: countId, action: 'cancel', ip: actor.ip, changes: {} });
}

export async function countDto(conn: TenantConn, countId: number, lang: Lang): Promise<InvCountDto> {
  const c = await one<{ id: number; state: InvCountDto['state']; note: string | null; createdAt: Date; createdBy: string | null; postedAt: Date | null }>(conn, sql`
    select c.id, c.state, c.note, c.created_at as "createdAt", u.name as "createdBy", c.posted_at as "postedAt"
    from inv_counts c left join users u on u.id = c.created_by where c.id = ${countId}`);
  if (!c) throw err('inv_count_not_found');
  const name = lang === 'en' ? sql`coalesce(i.name_en, i.name_ar)` : sql`i.name_ar`;
  const lines = await rows<InvCountLineDto>(conn, sql`
    select l.id, l.item_id as "itemId", ${name} as name, i.barcode, l.expected, l.counted, l.delta
    from inv_count_lines l join inv_items i on i.id = l.item_id where l.count_id = ${countId} order by i.name_ar, l.id`);
  return { id: c.id, state: c.state, note: c.note, createdAt: toIso(c.createdAt)!, createdBy: c.createdBy, postedAt: toIso(c.postedAt), lines };
}

/* ------------------------------------------------------------------ the item's card, its labels */

/** The moves as the card and the moves report show them (unit cost only with report:finance). */
export function moveRows(conn: TenantConn, where: ReturnType<typeof sql>, opts: { lang: Lang; costs: boolean; limit: number }): Promise<InvMoveRow[]> {
  const name = opts.lang === 'en' ? sql`coalesce(i.name_en, i.name_ar)` : sql`i.name_ar`;
  return rows<InvMoveRow>(conn, sql`
    select m.id::int as id, m.created_at as at, m.item_id as "itemId", ${name} as "itemName", m.kind, m.qty,
      ${opts.costs ? sql`m.unit_cost::float8` : sql`null::float8`} as "unitCost",
      coalesce(o.order_no, r.receipt_no, case when m.count_id is not null then '#' || m.count_id end) as ref,
      m.order_id as "orderId", u.name as by, m.note
    from inv_moves m join inv_items i on i.id = m.item_id
    left join inv_orders o on o.id = m.order_id left join inv_receipts r on r.id = m.receipt_id left join users u on u.id = m.created_by
    where ${where}
    order by m.created_at desc, m.id desc
    limit ${opts.limit}`).then((list) => list.map((m) => ({ ...m, at: toIso(m.at)! })));
}

export async function itemCard(conn: TenantConn, itemId: number, opts: { lang: Lang; costs: boolean }): Promise<ItemStockCard> {
  const s = await one<{ onHand: number; reserved: number; avgCost: number; reorderLevel: number; moves: number }>(conn, sql`
    select coalesce(sum(s.on_hand), 0)::int as "onHand", coalesce(sum(s.reserved), 0)::int as reserved,
      coalesce(max(s.avg_cost), 0)::float8 as "avgCost", i.reorder_level as "reorderLevel",
      (select coalesce(sum(m.qty), 0)::int from inv_moves m where m.item_id = i.id) as moves
    from inv_items i left join inv_stock s on s.item_id = i.id where i.id = ${itemId} group by i.id`);
  if (!s) throw err('inv_item_not_found', { itemId });
  const available = s.onHand - s.reserved;
  return {
    itemId, onHand: s.onHand, reserved: s.reserved, available, reorderLevel: s.reorderLevel, low: s.reorderLevel > 0 && available <= s.reorderLevel,
    avgCost: opts.costs ? s.avgCost : null, value: opts.costs ? round2(s.avgCost * Math.max(0, s.onHand)) : null,
    moves: await moveRows(conn, sql`m.item_id = ${itemId}`, { ...opts, limit: INV_LIMITS.cardMoves }),
    balanced: s.moves === s.onHand,
  };
}

/** The labels of these items (in the given order; unknown ids left out), each repeated `copies` times by the page. */
export async function labelItems(conn: TenantConn, ids: readonly number[], lang: Lang): Promise<LabelItem[]> {
  if (!ids.length) return [];
  const name = lang === 'en' ? sql`coalesce(i.name_en, i.name_ar)` : sql`i.name_ar`;
  const r = await rows<LabelItem>(conn, sql`
    select i.id, ${name} as name, i.price::float8 as price, i.barcode, i.barcode_type as "barcodeType"
    from inv_items i where i.id = any(${pgArray([...ids])}::int[])`);
  const byId = new Map(r.map((x) => [x.id, x]));
  return ids.map((id) => byId.get(id)).filter((x): x is LabelItem => !!x);
}

