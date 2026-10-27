/**
 * «التقارير» of «الكتب والمذكرات» (GET API.inventory.report(kind)): stock and valuation, sales in a period (student sales
 * and walk-ins, less returns), free copies per group, low stock, the moves. The cost columns (average cost, value, cost
 * of sales, margin) only for report:finance; every report is capped at INV_LIMITS.reportRowsMax rows.
 */
import { sql } from 'drizzle-orm';
import {
  INV_LIMITS, round2,
  type InvFreeRow, type InvReport, type InvReportKind, type InvSalesRow, type InvStockRow, type Lang,
} from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { rows } from '../modules/billing/sql.js';
import { moveRows } from './stock-ops.js';

export interface ReportQuery {
  from: string | null;
  to: string | null;
  lang: Lang;
  /** report:finance */
  costs: boolean;
}

const MAX = INV_LIMITS.reportRowsMax;

/** created_at within [from, to] as Cairo days (either end optional). */
function period(col: string, q: ReportQuery) {
  const c = sql.raw(col);
  return sql`${q.from ? sql`${c} >= (${q.from}::date::timestamp at time zone 'Africa/Cairo')` : sql`true`}
    and ${q.to ? sql`${c} < ((${q.to}::date + 1)::timestamp at time zone 'Africa/Cairo')` : sql`true`}`;
}

export async function inventoryReport(conn: TenantConn, kind: InvReportKind, q: ReportQuery): Promise<InvReport> {
  const name = q.lang === 'en' ? sql`coalesce(i.name_en, i.name_ar)` : sql`i.name_ar`;
  let list: InvReport['rows'];
  switch (kind) {
    case 'stock':
    case 'low': {
      const r = await rows<InvStockRow>(conn, sql`
        select i.id as "itemId", i.code, ${name} as name, i.kind, i.barcode,
          coalesce(s.on_hand, 0)::int as "onHand", coalesce(s.reserved, 0)::int as reserved, (coalesce(s.on_hand, 0) - coalesce(s.reserved, 0))::int as available,
          i.reorder_level as "reorderLevel", i.price::float8 as price,
          ${q.costs ? sql`coalesce(s.avg_cost, 0)::float8` : sql`null::float8`} as "avgCost",
          ${q.costs ? sql`round(coalesce(s.avg_cost, 0) * greatest(coalesce(s.on_hand, 0), 0), 2)::float8` : sql`null::float8`} as value
        from inv_items i
        left join (select item_id, sum(on_hand) as on_hand, sum(reserved) as reserved, max(avg_cost) as avg_cost from inv_stock group by item_id) s on s.item_id = i.id
        where i.active ${kind === 'low' ? sql`and i.reorder_level > 0 and coalesce(s.on_hand, 0) - coalesce(s.reserved, 0) <= i.reorder_level` : sql``}
        order by ${kind === 'low' ? sql`(coalesce(s.on_hand, 0) - coalesce(s.reserved, 0) - i.reorder_level), ` : sql``} i.name_ar, i.id
        limit ${MAX + 1}`);
      list = r;
      break;
    }
    case 'sales': {
      // per item: delivered lines of the period's orders (created in it), returns subtracted; walk-in revenue apart
      const r = await rows<InvSalesRow & { costRaw: number }>(conn, sql`
        select i.id as "itemId", i.code, ${name} as name,
          coalesce(sum(l.qty) filter (where not l.free), 0)::int as "soldQty",
          coalesce(sum(l.qty) filter (where l.free), 0)::int as "freeQty",
          coalesce(sum(l.returned_qty), 0)::int as "returnedQty",
          coalesce(sum((l.qty - l.returned_qty) * l.unit_price) filter (where not l.free), 0)::float8 as revenue,
          coalesce(sum((l.qty - l.returned_qty) * l.unit_price) filter (where not l.free and o.student_id is null), 0)::float8 as "walkInRevenue",
          coalesce(sum((l.qty - l.returned_qty) * coalesce(l.unit_cost, 0)), 0)::float8 as "costRaw"
        from inv_order_lines l join inv_orders o on o.id = l.order_id join inv_items i on i.id = l.item_id
        where o.status in ('delivered', 'returned') and ${period('o.delivered_at', q)}
        group by i.id order by revenue desc, i.name_ar
        limit ${MAX + 1}`);
      list = r.map(({ costRaw, ...x }) => ({
        ...x, revenue: round2(x.revenue), walkInRevenue: round2(x.walkInRevenue),
        cost: q.costs ? round2(costRaw) : null, margin: q.costs ? round2(x.revenue - costRaw) : null,
      }));
      break;
    }
    case 'free': {
      list = await rows<InvFreeRow>(conn, sql`
        select fg.group_id as "groupId", g.name as "groupName", i.id as "itemId", ${name} as name, count(*)::int as given,
          coalesce((select count(*) from enrollments e where e.group_id = fg.group_id and e.state = 'active'), 0)::int as members
        from inv_free_grants fg join inv_items i on i.id = fg.item_id left join groups g on g.id = fg.group_id
        where fg.state = 'given' and ${period('fg.given_at', q)}
        group by fg.group_id, g.name, i.id order by g.name nulls last, i.name_ar
        limit ${MAX + 1}`);
      break;
    }
    case 'moves':
      list = await moveRows(conn, period('m.created_at', q), { lang: q.lang, costs: q.costs, limit: MAX + 1 });
      break;
  }
  const truncated = list.length > MAX;
  return { kind, from: q.from, to: q.to, costs: q.costs, rows: (truncated ? list.slice(0, MAX) : list) as InvReport['rows'], truncated };
}
