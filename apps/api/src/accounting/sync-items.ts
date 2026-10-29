/**
 * syncItems (docs/ACCOUNTING.md §3.1, §7): the books' stock in the ledger. Under the stock rows' lock (the lock every
 * stock change takes, so an item's moves commit in id order), every move after acc_stock_state.last_move_id is posted at
 * round2(qty × unit_cost) against its counter-account:
 *   receive → Cr 2105 «حساب وسيط استلام بضاعة»; sale / ship → Dr 5101; handover → Dr 5102; return / ship_return → Cr 5101
 *   (5102 when the returned line was free); adjust / count / write_off → 5103.
 * The moves of one document and day make one entry (source: the receipt, order, return or count; a loose adjustment: the
 * item). Then the item's ledger value is brought to round2(on_hand × avg_cost) against 5101 (the moving average's
 * rounding, a negative stock re-costed by a receipt) — so 1106 always equals Σ the stock's value.
 */
import { sql } from 'drizzle-orm';
import { round2, type InvMoveKind } from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { pgArray, rows } from '../modules/billing/sql.js';
import { acct, postEntry, type Line, type PostingContext } from './post.js';
import type { SyncMode } from './sync-students.js';

interface MoveRow {
  id: number;
  itemId: number;
  locationId: number;
  kind: InvMoveKind;
  qty: number;
  unitCost: number | null;
  orderId: number | null;
  receiptId: number | null;
  countId: number | null;
  returnId: number | null;
  day: string;
  by: number | null;
  /** a return: whether the returned line(s) of this item were free copies only */
  freeReturn: boolean;
  docRef: string | null;
}

interface StockRow {
  itemId: number;
  locationId: number;
  onHand: number;
  avgCost: number;
  value: number | null;
  lastMoveId: number | null;
}

const MEMO: Partial<Record<InvMoveKind, string>> = {
  receive: 'استلام بضاعة', sale: 'تكلفة كتب مباعة', ship: 'تكلفة كتب مشحونة', handover: 'نسخ مجانية مسلَّمة', return: 'مرتجع كتب',
  ship_return: 'مرتجع شحن', adjust: 'تسوية مخزون', count: 'جرد مخزون', write_off: 'إعدام تالف',
};

/** Sync these items (every location). Returns the item ids synced (all of their locked rows). */
export async function syncItems(
  tx: TenantConn, pc: PostingContext, itemIds: readonly number[], opts: { asOf: string; mode: SyncMode; skipLocked?: boolean; lock?: boolean },
): Promise<number[]> {
  const ids = [...new Set(itemIds)].sort((a, b) => a - b);
  if (!ids.length) return [];
  const locked = await rows<StockRow>(tx, sql`
    select s.item_id as "itemId", s.location_id as "locationId", s.on_hand as "onHand", s.avg_cost::float8 as "avgCost",
      st.value::float8 as value, st.last_move_id as "lastMoveId"
    from inv_stock s left join acc_stock_state st on st.item_id = s.item_id and st.location_id = s.location_id
    where s.item_id = any(${pgArray(ids)}::int[])
    order by s.item_id, s.location_id
    ${opts.lock === false ? sql`` : sql`for update of s`} ${opts.skipLocked ? sql`skip locked` : sql``}`);
  // an item is done only when EVERY location of it was locked (a location another transaction holds keeps it queued)
  const lockedPer = new Map<number, number>();
  for (const s of locked) lockedPer.set(s.itemId, (lockedPer.get(s.itemId) ?? 0) + 1);
  const allPer = new Map((await rows<{ id: number; n: number }>(tx, sql`
    select item_id as id, count(*)::int as n from inv_stock where item_id = any(${pgArray(ids)}::int[]) group by item_id`)).map((r) => [r.id, r.n]));
  const done = ids.filter((id) => !allPer.has(id) || lockedPer.get(id) === allPer.get(id));
  if (!locked.length) return done;

  const moves = await rows<MoveRow>(tx, sql`
    select m.id, m.item_id as "itemId", m.location_id as "locationId", m.kind, m.qty, m.unit_cost::float8 as "unitCost",
      m.order_id as "orderId", m.receipt_id as "receiptId", m.count_id as "countId", m.return_id as "returnId",
      (m.created_at at time zone 'Africa/Cairo')::date::text as day, m.created_by as by,
      (m.return_id is not null and not exists (
        select 1 from inv_returns r, jsonb_to_recordset(r.lines) as x("lineId" int, qty int), inv_order_lines l
        where r.id = m.return_id and l.id = x."lineId" and l.item_id = m.item_id and not l.free)) as "freeReturn",
      coalesce(gr.receipt_no, o.order_no, case when m.count_id is not null then 'جرد #' || m.count_id end) as "docRef"
    from inv_moves m
    join unnest(${pgArray(locked.map((s) => s.itemId))}::int[], ${pgArray(locked.map((s) => s.locationId))}::int[], ${pgArray(locked.map((s) => s.lastMoveId ?? 0))}::bigint[])
      as k(item_id, location_id, last_id) on k.item_id = m.item_id and k.location_id = m.location_id and m.id > k.last_id
    left join inv_receipts gr on gr.id = m.receipt_id
    left join inv_orders o on o.id = m.order_id
    order by m.id`);

  const inv = acct(pc, 'inventory');
  const counter = (m: MoveRow): number => {
    switch (m.kind) {
      case 'receive': return acct(pc, 'grni');
      case 'sale': case 'ship': return acct(pc, 'cogs');
      case 'handover': return acct(pc, 'free_copies');
      case 'return': case 'ship_return': return m.freeReturn ? acct(pc, 'free_copies') : acct(pc, 'cogs');
      default: return acct(pc, 'shrinkage');
    }
  };
  const docOf = (m: MoveRow): { type: string; id: number } =>
    m.receiptId ? { type: 'inv_receipt', id: m.receiptId }
      : m.returnId ? { type: 'inv_return', id: m.returnId }
      : m.countId ? { type: 'inv_count', id: m.countId }
      : m.orderId ? { type: 'inv_order', id: m.orderId }
      : { type: 'inv_item', id: m.itemId };

  // one entry per document and day (in move order)
  const groups = new Map<string, { doc: { type: string; id: number }; day: string; first: number; lines: Line[]; kinds: Set<InvMoveKind>; ref: string | null; by: number | null }>();
  const posted = new Map<string, number>();
  for (const m of moves) {
    const value = round2(m.qty * (m.unitCost ?? 0));
    const key = `${m.itemId}|${m.locationId}`;
    posted.set(key, round2((posted.get(key) ?? 0) + value));
    if (value === 0) continue;
    const doc = docOf(m);
    const gk = `${doc.type}|${doc.id}|${m.day}`;
    const g = groups.get(gk) ?? { doc, day: m.day, first: m.id, lines: [], kinds: new Set(), ref: m.docRef, by: m.by };
    g.lines.push({ account: inv, amount: value, itemId: m.itemId }, { account: counter(m), amount: -value, itemId: m.itemId });
    g.kinds.add(m.kind);
    groups.set(gk, g);
  }
  for (const g of groups.values()) {
    await postEntry(tx, pc, {
      date: g.day, kind: 'auto', source: { type: g.doc.type, id: g.doc.id, purpose: `stock:${g.first}`, ref: g.ref },
      memo: [...g.kinds].map((k) => MEMO[k] ?? k).join('، '), createdBy: g.by, lines: g.lines, dating: 'clamp',
    });
  }

  // the item's ledger value → round2(on hand × average cost)
  const lastDay = new Map<string, string>();
  const lastId = new Map<string, number>();
  for (const m of moves) {
    lastDay.set(`${m.itemId}|${m.locationId}`, m.day);
    lastId.set(`${m.itemId}|${m.locationId}`, m.id);
  }
  const states: { itemId: number; locationId: number; value: number; lastMoveId: number }[] = [];
  for (const s of locked) {
    const key = `${s.itemId}|${s.locationId}`;
    const ledger = round2((s.value ?? 0) + (posted.get(key) ?? 0));
    const target = round2(s.onHand * s.avgCost);
    const diff = round2(target - ledger);
    if (diff !== 0) {
      const date = opts.mode === 'backfill' ? (lastDay.get(key) ?? opts.asOf) : opts.asOf;
      await postEntry(tx, pc, {
        date, kind: 'sync', source: { type: 'inv_item', id: s.itemId, purpose: 'sync' }, memo: 'فرق تقييم المخزون',
        lines: [{ account: inv, amount: diff, itemId: s.itemId }, { account: acct(pc, 'cogs'), amount: -diff, itemId: s.itemId }], dating: 'clamp',
      });
    }
    if (s.value === null || diff !== 0 || lastId.has(key)) {
      states.push({ itemId: s.itemId, locationId: s.locationId, value: target, lastMoveId: lastId.get(key) ?? s.lastMoveId ?? 0 });
    }
  }
  if (states.length) {
    await tx.execute(sql`
      insert into acc_stock_state (item_id, location_id, value, last_move_id, updated_at)
      select *, now() from unnest(${pgArray(states.map((s) => s.itemId))}::int[], ${pgArray(states.map((s) => s.locationId))}::int[],
        ${pgArray(states.map((s) => s.value))}::numeric[], ${pgArray(states.map((s) => s.lastMoveId))}::bigint[])
      on conflict (item_id, location_id) do update set value = excluded.value, last_move_id = excluded.last_move_id, updated_at = now()`);
  }
  return done;
}
