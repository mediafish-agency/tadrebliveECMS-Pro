/**
 * The read side of «الكتب والمذكرات»: the POS catalog and the student's «الكتب» card, the order page, the student page's
 * panel, the printed slip and the portal's «كتبي» (a whitelist: prices only with showMoney, never a phone or a staff name).
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  INV_ERRORS, INV_LIMITS, maskBuyerPhone, renderableLogo,
  type BookSlipData, type InvGrantRow, type InvOrderDto, type InvOrderLineDto, type InvOrderSummary, type Lang, type PortalBooksResponse,
  type PosBookItem, type PosBooksCard, type PosFreeCopy, type StudentBooks,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { loadCenter, one, pgArray, rows, toIso } from '../modules/billing/sql.js';

const err = (code: keyof typeof INV_ERRORS, details?: Record<string, unknown>) => tableError(INV_ERRORS, code, details);
const itemName = (lang: Lang, alias = 'i'): SQL => sql.raw(lang === 'en' ? `coalesce(${alias}.name_en, ${alias}.name_ar)` : `${alias}.name_ar`);

/** An active group of the student matches every link of the item `i` (at least one) — the free-copy rule, also «items for the student». */
const matchesStudent = (studentId: number): SQL => sql`coalesce(i.group_id, i.subject_id, i.grade_id, i.teacher_id) is not null and exists (
  select 1 from enrollments e join groups g on g.id = e.group_id
  where e.student_id = ${studentId} and e.state = 'active'
    and (i.group_id is null or g.id = i.group_id) and (i.subject_id is null or g.subject_id = i.subject_id)
    and (i.grade_id is null or g.grade_id = i.grade_id) and (i.teacher_id is null or g.teacher_id = i.teacher_id))`;

function itemSelect(lang: Lang): SQL {
  const subject = lang === 'en' ? sql`coalesce(su.name_en, su.name_ar)` : sql`su.name_ar`;
  const grade = lang === 'en' ? sql`coalesce(gr.name_en, gr.short_ar, gr.name_ar)` : sql`coalesce(gr.short_ar, gr.name_ar)`;
  return sql`
    select i.id, i.code, ${itemName(lang)} as name, i.name_ar as "nameAr", i.kind, i.barcode, i.barcode_type as "barcodeType", i.price::float8 as price,
      coalesce((select sum(s.on_hand - s.reserved) from inv_stock s where s.item_id = i.id), 0)::int as available,
      i.allow_negative as "allowNegative", i.free_for_enrolled as "freeForEnrolled",
      nullif(concat_ws(' — ', gp.name, ${subject}, ${grade}), '') as link
    from inv_items i
    left join groups gp on gp.id = i.group_id left join subjects su on su.id = i.subject_id left join grades gr on gr.id = i.grade_id`;
}

/** GET API.inventory.posCatalog: active items by barcode (exact) or by text (name, code, barcode; trigram search_text). */
export async function posCatalog(conn: TenantConn, q: { q?: string; barcode?: string }, lang: Lang): Promise<PosBookItem[]> {
  if (q.barcode) return rows<PosBookItem>(conn, sql`${itemSelect(lang)} where i.barcode = ${q.barcode} and i.active limit 1`);
  const text = q.q?.trim() ?? '';
  const filter = text ? sql`and i.search_text like '%' || ecms_norm(${text}) || '%'` : sql``;
  return rows<PosBookItem>(conn, sql`${itemSelect(lang)} where i.active ${filter} order by i.name_ar, i.id limit ${INV_LIMITS.catalogMax}`);
}

async function freeCopies(conn: TenantConn, studentId: number, lang: Lang): Promise<PosFreeCopy[]> {
  return rows<PosFreeCopy>(conn, sql`
    select i.id as "itemId", ${itemName(lang)} as name,
      (select g.name from enrollments e join groups g on g.id = e.group_id
        where e.student_id = ${studentId} and e.state = 'active'
          and (i.group_id is null or g.id = i.group_id) and (i.subject_id is null or g.subject_id = i.subject_id)
          and (i.grade_id is null or g.grade_id = i.grade_id) and (i.teacher_id is null or g.teacher_id = i.teacher_id)
        order by g.id limit 1) as "groupName",
      coalesce((select sum(s.on_hand - s.reserved) from inv_stock s where s.item_id = i.id), 0)::int as available
    from inv_items i
    where i.active and i.free_for_enrolled and ${matchesStudent(studentId)}
      and not exists (select 1 from inv_free_grants fg where fg.item_id = i.id and fg.student_id = ${studentId} and fg.state = 'given')
      and not exists (select 1 from inv_order_lines ol join inv_orders o on o.id = ol.order_id
        where ol.item_id = i.id and ol.free and o.student_id = ${studentId} and o.status in ('awaiting_stock', 'ready'))
    order by i.name_ar, i.id`);
}

async function givenCopies(conn: TenantConn, studentId: number, lang: Lang): Promise<InvGrantRow[]> {
  const list = await rows<InvGrantRow & { givenAt: Date }>(conn, sql`
    select fg.id, fg.item_id as "itemId", ${itemName(lang)} as name, g.name as "groupName", o.order_no as "orderNo", fg.given_at as "givenAt",
      u.name as "givenBy"
    from inv_free_grants fg join inv_items i on i.id = fg.item_id
    left join groups g on g.id = fg.group_id left join inv_orders o on o.id = fg.order_id left join users u on u.id = fg.given_by
    where fg.student_id = ${studentId} and fg.state = 'given'
    order by fg.given_at desc, fg.id desc`);
  return list.map((x) => ({ ...x, givenAt: toIso(x.givenAt)! }));
}

/** The lines of these orders, by order id. */
async function linesOf(conn: TenantConn, orderIds: readonly number[], lang: Lang): Promise<Map<number, InvOrderLineDto[]>> {
  const out = new Map<number, InvOrderLineDto[]>();
  if (!orderIds.length) return out;
  const list = await rows<InvOrderLineDto & { orderId: number }>(conn, sql`
    select l.order_id as "orderId", l.id, l.item_id as "itemId", ${itemName(lang)} as name, i.barcode, l.qty, l.unit_price::float8 as "unitPrice",
      l.free, case when l.free then 0 else round(l.qty * l.unit_price, 2)::float8 end as amount, l.returned_qty as "returnedQty"
    from inv_order_lines l join inv_items i on i.id = l.item_id
    where l.order_id = any(${pgArray([...orderIds])}::int[]) order by l.order_id, l.id`);
  for (const { orderId, ...l } of list) {
    const arr = out.get(orderId) ?? [];
    arr.push(l);
    out.set(orderId, arr);
  }
  return out;
}

async function orderSummaries(conn: TenantConn, where: SQL, lang: Lang, limit = 100): Promise<InvOrderSummary[]> {
  const list = await rows<Omit<InvOrderSummary, 'lines'> & { createdAt: Date }>(conn, sql`
    select o.id, o.order_no as "orderNo", o.status, o.channel, o.pay_mode as "payMode", o.total::float8 as total, o.created_at as "createdAt"
    from inv_orders o where ${where} order by o.id desc limit ${limit}`);
  const lines = await linesOf(conn, list.map((o) => o.id), lang);
  return list.map((o) => ({ ...o, createdAt: toIso(o.createdAt)!, lines: lines.get(o.id) ?? [] }));
}

/** GET API.inventory.posStudent(id): free copies to hand over, those given, the items of the student's groups, open orders. */
export async function posBooksCard(conn: TenantConn, studentId: number, lang: Lang): Promise<PosBooksCard> {
  const [free, given, items, orders] = await Promise.all([
    freeCopies(conn, studentId, lang),
    givenCopies(conn, studentId, lang),
    rows<PosBookItem>(conn, sql`${itemSelect(lang)} where i.active and ${matchesStudent(studentId)} order by i.name_ar, i.id limit ${INV_LIMITS.catalogMax}`),
    orderSummaries(conn, sql`o.student_id = ${studentId} and o.status in ('awaiting_stock', 'ready')`, lang),
  ]);
  return { studentId, free, given, items, orders };
}

/** GET API.inventory.studentBooks(id): every order of the student, the free copies given and those to hand over. */
export async function studentBooks(conn: TenantConn, studentId: number, lang: Lang): Promise<StudentBooks> {
  const [orders, given, free] = await Promise.all([
    orderSummaries(conn, sql`o.student_id = ${studentId}`, lang, 200),
    givenCopies(conn, studentId, lang),
    freeCopies(conn, studentId, lang),
  ]);
  return { orders, given, free };
}

/**
 * GET API.inventory.order(id): the order page. A walk-in buyer's phone is masked (maskBuyerPhone); `fullPhone` only for
 * the slip printed for that buyer (bookSlip).
 */
export async function orderDto(conn: TenantConn, orderId: number, lang: Lang, opts: { fullPhone?: boolean } = {}): Promise<InvOrderDto> {
  const studentName = lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`;
  const o = await one<Omit<InvOrderDto, 'lines' | 'cashSales' | 'returns' | 'student' | 'walkIn'> & {
    studentId: number | null; studentCode: string | null; studentName: string | null; walkInName: string | null; walkInPhone: string | null;
    createdAt: Date; readyAt: Date | null; deliveredAt: Date | null; cancelledAt: Date | null;
  }>(conn, sql`
    select o.id, o.order_no as "orderNo", o.status, o.channel, o.pay_mode as "payMode", o.total::float8 as total, o.created_at as "createdAt",
      o.student_id as "studentId", st.code as "studentCode", ${studentName} as "studentName", o.walk_in_name as "walkInName", o.walk_in_phone as "walkInPhone",
      o.payment_id as "paymentId", p.receipt_no as "receiptNo", p.state as "paymentState", o.note, u.name as "createdBy",
      o.ready_at as "readyAt", o.delivered_at as "deliveredAt", o.cancelled_at as "cancelledAt", o.cancel_reason as "cancelReason"
    from inv_orders o left join students st on st.id = o.student_id left join payments p on p.id = o.payment_id left join users u on u.id = o.created_by
    where o.id = ${orderId}`);
  if (!o) throw err('inv_order_not_found');
  const [lines, cash, returns] = await Promise.all([
    linesOf(conn, [orderId], lang),
    rows<InvOrderDto['cashSales'][number] & { createdAt: Date }>(conn, sql`
      select id, sale_no as "saleNo", kind, amount::float8 as amount, method, created_at as "createdAt" from inv_cash_sales where order_id = ${orderId} order by id`),
    rows<InvOrderDto['returns'][number] & { createdAt: Date }>(conn, sql`
      select r.id, r.restock, r.reason, r.released::float8 as released, r.created_at as "createdAt", u.name as by, r.lines
      from inv_returns r left join users u on u.id = r.created_by where r.order_id = ${orderId} order by r.id`),
  ]);
  const { studentId, studentCode, studentName: sName, walkInName, walkInPhone, ...head } = o;
  return {
    ...head,
    createdAt: toIso(o.createdAt)!, readyAt: toIso(o.readyAt), deliveredAt: toIso(o.deliveredAt), cancelledAt: toIso(o.cancelledAt),
    student: studentId ? { id: studentId, code: studentCode!, name: sName! } : null,
    walkIn: studentId ? null : { name: walkInName, phone: opts.fullPhone ? walkInPhone : maskBuyerPhone(walkInPhone) },
    lines: lines.get(orderId) ?? [],
    cashSales: cash.map((c) => ({ ...c, createdAt: toIso(c.createdAt)! })),
    returns: returns.map((r) => ({ ...r, createdAt: toIso(r.createdAt)! })),
  };
}

/**
 * GET API.inventory.slip(id): what the reception prints for an order without a student receipt — the hand-over slip
 * (free copies) or the walk-in sale (WS-…); `cashSaleId` a walk-in return.
 */
export async function bookSlip(conn: TenantConn, orderId: number, cashSaleId: number | null, lang: Lang): Promise<BookSlipData> {
  const order = await orderDto(conn, orderId, lang, { fullPhone: true });
  const center = await loadCenter(conn);
  const sale = cashSaleId ? order.cashSales.find((c) => c.id === cashSaleId) : order.cashSales.find((c) => c.kind === 'sale');
  if (cashSaleId && !sale) throw err('inv_order_not_found');
  const by = await one<{ name: string | null }>(conn, sql`
    select u.name from users u where u.id = coalesce(
      ${sale ? sql`(select c.received_by from inv_cash_sales c where c.id = ${sale.id})` : sql`null::int`},
      (select o.delivered_by from inv_orders o where o.id = ${orderId}), (select o.created_by from inv_orders o where o.id = ${orderId}))`);
  const kind: BookSlipData['kind'] = order.student ? 'handover' : sale?.kind === 'return' ? 'walk_in_return' : 'walk_in';
  const returnedLines = kind === 'walk_in_return' ? returnedOf(order, sale!.createdAt) : null;
  const lines = (returnedLines ?? order.lines.map((l) => ({ line: l, qty: l.qty }))).map(({ line, qty }) => ({
    name: line.name, qty, free: line.free, unitPrice: line.unitPrice, amount: line.free ? 0 : Math.round(qty * line.unitPrice * 100) / 100,
  }));
  return {
    kind,
    center: {
      nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl), phone: center.phone, address: center.address,
      footer: center.receiptFooter, paper: center.receiptPaper,
    },
    no: sale?.saleNo ?? order.orderNo, orderNo: order.orderNo, at: sale?.createdAt ?? order.deliveredAt ?? order.createdAt,
    student: order.student ? { code: order.student.code, name: order.student.name } : null,
    buyer: order.walkIn, lines, total: sale ? Math.abs(sale.amount) : lines.reduce((s, l) => s + l.amount, 0), method: sale?.method ?? null,
    by: by?.name ?? null,
  };
}

/** The lines of the walk-in return made at `at` (the matching inv_returns row). */
function returnedOf(order: InvOrderDto, at: string): { line: InvOrderLineDto; qty: number }[] {
  const r = [...order.returns].sort((a, b) => Math.abs(Date.parse(a.createdAt) - Date.parse(at)) - Math.abs(Date.parse(b.createdAt) - Date.parse(at)))[0];
  const byId = new Map(order.lines.map((l) => [l.id, l]));
  return (r?.lines ?? []).map((x) => ({ line: byId.get(x.lineId)!, qty: x.qty })).filter((x) => !!x.line);
}

/* ------------------------------------------------------------------ portal «كتبي» */

/**
 * GET API.portal.student(id).books: the student's orders (not cancelled) with names, quantities, free or not, the
 * status, and the free copies handed over. `price` / `amount` only while the center shows money; nothing else.
 */
export async function portalBooks(conn: TenantConn, studentId: number, lang: Lang, showMoney: boolean): Promise<PortalBooksResponse> {
  const orders = await orderSummaries(conn, sql`o.student_id = ${studentId} and o.status <> 'cancelled'`, lang, 100);
  const given = await rows<{ name: string; date: string }>(conn, sql`
    select ${itemName(lang)} as name, to_char(fg.given_at at time zone 'Africa/Cairo', 'YYYY-MM-DD') as date
    from inv_free_grants fg join inv_items i on i.id = fg.item_id
    where fg.student_id = ${studentId} and fg.state = 'given' order by fg.given_at desc, fg.id desc limit 100`);
  return {
    orders: orders.map((o) => ({
      orderNo: o.orderNo,
      date: toCairoDate(o.createdAt),
      status: o.status,
      lines: o.lines.map((l) => ({ name: l.name, qty: l.qty - l.returnedQty, free: l.free, ...(showMoney ? { price: l.unitPrice } : {}) })).filter((l) => l.qty > 0),
      // what the family paid for what it kept: net of returns
      ...(showMoney ? { amount: Math.round(o.lines.reduce((sum, l) => sum + (l.free ? 0 : (l.qty - l.returnedQty) * l.unitPrice), 0) * 100) / 100 } : {}),
    })),
    given,
  };
}

const toCairoDate = (iso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(iso));
