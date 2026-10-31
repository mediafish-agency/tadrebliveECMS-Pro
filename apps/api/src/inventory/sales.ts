/**
 * Sales, hand-overs, pre-orders and returns at the reception (docs/INVENTORY.md D1–D9). Each operation is ONE
 * transaction that first locks the student (lockStudents: every money movement of a student is serialized; a walk-in
 * sale locks its Idempotency-Key instead), then its order, then any waiting / ready orders it may fill or requeue (in id
 * order), then — once, in item-id order — every stock row it may touch (stock.ts): student → order → orders → stock,
 * so no two operations ever wait on each other in a circle. The whole operation runs on one date (`today`, given once:
 * the book charges' due date, the receipt's date and the month billing all use it).
 *
 * A paid line never stays open (D1/D2): in this order — lock the student → ensureMonthlyCharges (a month that started
 * since the daily run is billed now, and the student's credit pays IT, never the books) → insert one `extra` charge per
 * paid line («اسم الصنف × n», the receipt's line) → collectPayment with MANUAL allocations equal to those charges, for
 * exactly their total. So FIFO and applyCredit can never pay old dues with book money, nor book charges with credit.
 * A free copy (D6) is an inv_free_grants row (partial unique (item, student) WHERE given: a concurrent second hand-over
 * fails), no money. A walk-in sale (D9) is an inv_cash_sales row WS-… (no student, outside every balance).
 *
 * A return (D5): the lines come back to the stock (`return`, at their issue cost) — or are written off (damaged) — the
 * paid lines' charges are reduced or cancelled (their money becomes the student's credit, which pays their open dues
 * first, as everywhere; «استرداد» pays the rest out), a free copy's grant is voided; a walk-in gets the cash back at once
 * (a negative WS row; payment:refund). Book charges are never «استرداد» candidates (refunds.ts candidateSql).
 */
import { sql } from 'drizzle-orm';
import { happenedAt, maybeCtx } from '../core/tenancy/tenant-context.js';
import {
  INV_ERRORS, bookChargeNote, cairoToday, round2,
  type CheckoutLine, type CheckoutRequest, type CheckoutResponse, type DeliverRequest, type InvOrderStatus, type PreOrderRequest,
  type ReturnRequest, type ReturnResponse,
} from '@ecms/shared';
import { apiError, tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { installments } from '../db/tenant.schema.js';
import { applyCredit, audit, cancelCharges, lockStudents, reducePaid, studentBalance } from '../modules/billing/ledger.js';
import { collectPayment, type Actor } from '../modules/billing/payments.js';
import { ensureMonthlyCharges } from '../modules/billing/plans.js';
import { isUniqueViolation, one, pgArray, rows } from '../modules/billing/sql.js';
import { notifyBadges } from '../modules/notifications/bus.js';
import { portalPushEvent } from '../modules/push/hooks.js';
import { defaultLocation, issueStock, lockStock, receiveStock, reserveStock, unreserveStock, type IssueLine } from './stock.js';
import { cashShiftFor } from '../accounting/shifts.js';

/** installments.note of a book charge cancelled by a return (the account shows it cancelled). */
export const BOOK_RETURN_NOTE = 'book return';

const err = (code: keyof typeof INV_ERRORS, details?: Record<string, unknown>) => tableError(INV_ERRORS, code, details);
const studentNotFound = () => apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });

/** What the caller may do with money (the controller's permission checks, passed in so the core stays testable). */
export interface SaleRights {
  /** paid lines and walk-in sales: canSellPaidBooks (book:sell + payment:collect, never teacher-limited) */
  collect: boolean;
  /** a walk-in's cash back: payment:refund */
  refund?: boolean;
}

interface ItemRow {
  id: number;
  nameAr: string;
  price: number;
  active: boolean;
  freeForEnrolled: boolean;
}

/** The items of the lines (404 inv_item_not_found, 409 inv_item_inactive unless `allowInactive`). */
async function loadItems(tx: TenantConn, itemIds: readonly number[], opts: { allowInactive?: boolean } = {}): Promise<Map<number, ItemRow>> {
  const ids = [...new Set(itemIds)];
  const r = await rows<ItemRow>(tx, sql`
    select id, name_ar as "nameAr", price::float8 as price, active, free_for_enrolled as "freeForEnrolled"
    from inv_items where id = any(${pgArray(ids)}::int[])`);
  const byId = new Map(r.map((x) => [x.id, x]));
  for (const id of ids) {
    const it = byId.get(id);
    if (!it) throw err('inv_item_not_found', { itemId: id });
    if (!it.active && !opts.allowInactive) throw err('inv_item_inactive', { itemId: id });
  }
  return byId;
}

/** Lines are unique per (item, free); a free line is one copy. */
function checkLines(lines: readonly CheckoutLine[]): void {
  if (!lines.length) throw err('inv_lines_empty');
  const seen = new Set<string>();
  for (const l of lines) {
    const k = `${l.itemId}:${l.free}`;
    if (seen.has(k)) throw err('inv_line_duplicate', { itemId: l.itemId });
    seen.add(k);
    if (l.free && l.qty !== 1) throw err('inv_free_qty');
  }
}

/**
 * The student's eligibility for a free copy of the item (D6): an ACTIVE enrollment in a group matching every link of
 * the item (group, subject, grade, teacher; at least one). Returns that group's id (the lowest), null when not eligible.
 */
export async function eligibleGroup(conn: TenantConn, itemId: number, studentId: number): Promise<number | null> {
  const r = await one<{ id: number }>(conn, sql`
    select g.id from inv_items i
    join enrollments e on e.student_id = ${studentId} and e.state = 'active'
    join groups g on g.id = e.group_id
    where i.id = ${itemId} and i.free_for_enrolled
      and coalesce(i.group_id, i.subject_id, i.grade_id, i.teacher_id) is not null
      and (i.group_id is null or g.id = i.group_id) and (i.subject_id is null or g.subject_id = i.subject_id)
      and (i.grade_id is null or g.grade_id = i.grade_id) and (i.teacher_id is null or g.teacher_id = i.teacher_id)
    order by g.id limit 1`);
  return r?.id ?? null;
}

/** Free lines: eligible (422 inv_free_not_eligible) and none given yet nor waiting in an open pre-order (409 inv_free_given). */
async function checkFree(tx: TenantConn, studentId: number, lines: readonly CheckoutLine[], items: Map<number, ItemRow>, exceptOrderId: number | null): Promise<Map<number, number>> {
  const groups = new Map<number, number>();
  for (const l of lines.filter((x) => x.free)) {
    if (!items.get(l.itemId)!.freeForEnrolled) throw err('inv_free_not_eligible', { itemId: l.itemId });
    const g = await eligibleGroup(tx, l.itemId, studentId);
    if (g === null) throw err('inv_free_not_eligible', { itemId: l.itemId });
    const taken = await one(tx, sql`
      select 1 from inv_free_grants where item_id = ${l.itemId} and student_id = ${studentId} and state = 'given'
      union all
      select 1 from inv_order_lines ol join inv_orders o on o.id = ol.order_id
        where ol.item_id = ${l.itemId} and ol.free and o.student_id = ${studentId} and o.status in ('awaiting_stock', 'ready')
          and o.id is distinct from ${exceptOrderId}::int
      limit 1`);
    if (taken) throw err('inv_free_given', { itemId: l.itemId });
    groups.set(l.itemId, g);
  }
  return groups;
}

const lineTotal = (qty: number, price: number) => round2(qty * price);

/** The paid total of lines at these prices (free lines are 0). */
function totalOf(lines: readonly CheckoutLine[], price: (itemId: number) => number): number {
  return round2(lines.reduce((s, l) => s + (l.free ? 0 : lineTotal(l.qty, price(l.itemId))), 0));
}

/* ------------------------------------------------------------------ idempotency */

/** What a checkout records, normalized: a replay with the same Idempotency-Key must carry the same fingerprint. */
export interface CheckoutFingerprint {
  studentId: number | null;
  walkIn: boolean;
  lines: { itemId: number; qty: number; free: boolean }[];
  method: string | null;
  reference: string | null;
  expectedTotal: number;
}

export function checkoutFingerprint(req: CheckoutRequest): CheckoutFingerprint {
  return {
    studentId: req.studentId ?? null,
    walkIn: !req.studentId,
    lines: req.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, free: !!l.free }))
      .sort((a, b) => a.itemId - b.itemId || Number(a.free) - Number(b.free)),
    method: req.method ?? null,
    reference: req.reference?.trim() || null,
    expectedTotal: round2(req.expectedTotal),
  };
}

/** Fields that differ from the stored request ([] = the same request). */
export function checkoutFingerprintDiff(stored: Partial<CheckoutFingerprint>, req: CheckoutFingerprint): (keyof CheckoutFingerprint)[] {
  const out: (keyof CheckoutFingerprint)[] = [];
  for (const k of Object.keys(req) as (keyof CheckoutFingerprint)[]) {
    if (stored[k] === undefined) continue;
    // jsonb reorders an object's keys: compare the lines field by field
    const same = k === 'lines' ? stored.lines!.length === req.lines.length
      && stored.lines!.every((l, i) => l.itemId === req.lines[i]!.itemId && l.qty === req.lines[i]!.qty && l.free === req.lines[i]!.free)
      : k === 'expectedTotal' ? round2(stored.expectedTotal!) === req.expectedTotal : stored[k] === req[k];
    if (!same) out.push(k);
  }
  return out;
}

/** A JSON value with every object's keys sorted (jsonb reorders them): two fingerprints compare by this text. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x);

/** Fields of `req` that differ from the stored fingerprint (a field the stored one lacks is not compared). */
export function fingerprintDiff<T extends object>(stored: Partial<T>, req: T): (keyof T)[] {
  return (Object.keys(req) as (keyof T)[]).filter((k) => stored[k] !== undefined && canonical(stored[k]) !== canonical(req[k]));
}

/** What a «تسليم» records: a replay with the same Idempotency-Key must carry the same fingerprint. */
export interface DeliverFingerprint {
  method: string | null;
  reference: string | null;
  expectedTotal: number;
}

export function deliverFingerprint(req: DeliverRequest): DeliverFingerprint {
  return { method: req.method ?? null, reference: req.reference?.trim() || null, expectedTotal: round2(req.expectedTotal) };
}

/** What a return records (its lines by line id, restock or not, the walk-in's cash-back method). */
export interface ReturnFingerprint {
  lines: { lineId: number; qty: number }[];
  restock: boolean;
  method: string | null;
}

export function returnFingerprint(req: ReturnRequest): ReturnFingerprint {
  return {
    lines: req.lines.map((l) => ({ lineId: l.lineId, qty: l.qty })).sort((a, b) => a.lineId - b.lineId),
    restock: req.restock,
    method: req.method ?? null,
  };
}

/** The response of a recorded checkout or delivery (an idempotent replay). */
export async function saleResult(conn: TenantConn, orderId: number): Promise<CheckoutResponse> {
  const o = await one<{ orderNo: string; total: number; studentId: number | null; paymentId: number | null; receiptNo: string | null; cashSaleId: number | null; saleNo: string | null; handedOver: number }>(conn, sql`
    select o.order_no as "orderNo", o.total::float8 as total, o.student_id as "studentId", o.payment_id as "paymentId", p.receipt_no as "receiptNo",
      c.id as "cashSaleId", c.sale_no as "saleNo",
      (select count(*)::int from inv_order_lines l where l.order_id = o.id and l.free) as "handedOver"
    from inv_orders o left join payments p on p.id = o.payment_id
    left join inv_cash_sales c on c.order_id = o.id and c.kind = 'sale'
    where o.id = ${orderId}`);
  if (!o) throw err('inv_order_not_found');
  return {
    orderId, orderNo: o.orderNo, total: o.total, paymentId: o.paymentId, receiptNo: o.receiptNo, cashSaleId: o.cashSaleId, saleNo: o.saleNo,
    balance: o.studentId ? await studentBalance(conn, o.studentId) : null, handedOver: o.handedOver,
  };
}

/* ------------------------------------------------------------------ the money of paid lines (D1/D2) */

interface PaidLine {
  lineId: number;
  itemId: number;
  qty: number;
  price: number;
  nameAr: string;
}

/**
 * The paid lines' `extra` charges, paid at once by one receipt whose allocations are exactly those charges. The caller
 * locked the student and ran ensureMonthlyCharges first. Returns the payment (null when nothing costs money).
 */
async function chargeAndCollect(
  tx: TenantConn, studentId: number, lines: readonly PaidLine[], pay: { method: string; reference: string | null }, actor: Actor, today: string,
): Promise<{ paymentId: number; receiptNo: string } | null> {
  const charged = lines.filter((l) => lineTotal(l.qty, l.price) > 0);
  if (!charged.length) return null;
  const created: { lineId: number; installmentId: number; amount: number }[] = [];
  for (const l of charged) {
    const amount = lineTotal(l.qty, l.price);
    const [inst] = await tx.insert(installments).values({
      studentId, kind: 'extra', seqNo: 1, dueDate: today, amount, note: bookChargeNote(l.nameAr, l.qty),
    }).returning({ id: installments.id });
    created.push({ lineId: l.lineId, installmentId: inst!.id, amount });
    await tx.execute(sql`update inv_order_lines set installment_id = ${inst!.id} where id = ${l.lineId}`);
  }
  const total = round2(created.reduce((s, c) => s + c.amount, 0));
  // the operation's date: a receipt written after midnight must not bill the next month (its credit would pay the books)
  const r = await collectPayment(tx, {
    studentId, amount: total, method: pay.method, reference: pay.reference,
    allocations: created.map((c) => ({ installmentId: c.installmentId, amount: c.amount })),
  }, null, actor, { asOf: today });
  // the receipt pays exactly the book charges: nothing left over, nothing else touched
  if (r.unallocated !== 0 || r.allocations.length !== created.length) {
    throw new Error(`book payment ${r.receiptNo} does not match its charges: ${JSON.stringify(r.allocations)} / ${total}`);
  }
  return { paymentId: r.paymentId, receiptNo: r.receiptNo };
}

/* ------------------------------------------------------------------ checkout (POST API.inventory.checkout) */

/**
 * A sale / hand-over at the reception, or a walk-in sale. `tx` must be a transaction; `key` the Idempotency-Key (the
 * same key replays the recorded result; another body under it is 409 inv_idempotency_mismatch).
 */
export async function checkout(
  tx: TenantConn, req: CheckoutRequest, key: string, actor: Actor, rights: SaleRights,
  opts: { today?: string; /** an offline sale: the prices the PC charged, per item; the book already left at them */ paper?: ReadonlyMap<number, number> } = {},
): Promise<CheckoutResponse> {
  const today = opts.today ?? cairoToday();
  const studentId = req.studentId ?? null;
  const walkIn = !studentId;
  if (walkIn === !req.walkIn) throw err('inv_buyer_invalid');
  checkLines(req.lines);
  if (walkIn && req.lines.some((l) => l.free)) throw err('inv_walk_in_free');
  const moneyLines = walkIn || req.lines.some((l) => !l.free);
  if (moneyLines && !rights.collect) throw err('inv_paid_needs_collect');

  // 1. the lock: the student (every money movement of theirs), or the key (a walk-in has no student)
  if (studentId) {
    const [locked] = await lockStudents(tx, [studentId]);
    if (!locked) throw studentNotFound();
  } else {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inv-checkout:${key}`}))`);
  }

  // 2. the same Idempotency-Key: the recorded result, or 409 when the request differs
  const fingerprint = checkoutFingerprint(req);
  const prev = await one<{ id: number; orderNo: string; studentId: number | null; total: number }>(tx, sql`
    select id, order_no as "orderNo", student_id as "studentId", total::float8 as total from inv_orders where idempotency_key = ${key}`);
  if (prev) {
    const stored = await one<{ request: CheckoutFingerprint | null }>(tx, sql`
      select a.changes -> 'request' as request from audit_log a
      where a.model = 'inv-order' and a.record_id = ${prev.id} and a.action = 'create' order by a.id limit 1`);
    // without its audit row (never deleted by the app, but the order is the truth): at least the buyer and the total
    const diff = checkoutFingerprintDiff(stored?.request ?? { studentId: prev.studentId, walkIn: prev.studentId === null, expectedTotal: prev.total }, fingerprint);
    if (diff.length) throw err('inv_idempotency_mismatch', { fields: diff, ...(diff.includes('studentId') ? {} : { orderNo: prev.orderNo }) });
    return saleResult(tx, prev.id);
  }

  // 3. a month that started since the daily run is billed first (and paid by the student's credit): before the book charges
  if (studentId) await ensureMonthlyCharges(tx, { studentId, asOf: today });

  // 4. the items, the prices the screen showed, the free copies
  const items = await loadItems(tx, req.lines.map((l) => l.itemId));
  let repriced = false;
  for (const [id, price] of opts.paper ?? []) {
    const it = items.get(id);
    if (it && it.price !== price) {
      items.set(id, { ...it, price });
      repriced = true;
    }
  }
  const total = totalOf(req.lines, (id) => items.get(id)!.price);
  if (total !== round2(req.expectedTotal)) {
    throw err('inv_price_changed', { total, prices: [...items.values()].map((i) => ({ itemId: i.id, price: i.price })) });
  }
  if (repriced) maybeCtx()?.offline?.flags.push('price_changed');
  if (total > 0 && !req.method) throw err('inv_method_required');
  const freeGroups = studentId ? await checkFree(tx, studentId, req.lines, items, null) : new Map<number, number>();

  // 5. the order (delivered at once)
  const [orderNo] = await nextSequence(tx, 'inv_order');
  const payMode = walkIn || req.lines.some((l) => !l.free) ? 'prepaid' : 'free';
  let orderId: number;
  try {
    const o = await one<{ id: number }>(tx, sql`
      insert into inv_orders (order_no, student_id, walk_in_name, walk_in_phone, channel, pay_mode, status, total, idempotency_key,
        delivered_at, delivered_by, created_by, updated_by)
      values (${orderNo}, ${studentId}, ${req.walkIn?.name?.trim() || null}, ${req.walkIn?.phone?.trim() || null}, 'pickup', ${payMode}, 'delivered',
        ${total}, ${key}, now(), ${actor.userId}, ${actor.userId}, ${actor.userId})
      returning id`);
    orderId = o!.id;
  } catch (e) {
    if (isUniqueViolation(e)) throw err('inv_idempotency_mismatch', { fields: ['studentId'] });
    throw e;
  }

  // 6. the lines; the stock leaves (409 inv_insufficient_stock rolls everything back)
  const location = await defaultLocation(tx);
  const lineIds = await insertLines(tx, orderId, req.lines, (id) => items.get(id)!.price);
  const costs = await issueStock(tx, req.lines.map((l): IssueLine => ({ itemId: l.itemId, qty: l.qty, kind: l.free ? 'handover' : 'sale' })),
    { actorId: actor.userId, orderId }, { location });
  await setLineCosts(tx, orderId, costs);

  // 7. the free copies: one given grant per (item, student) — a concurrent second hand-over fails here
  if (studentId) await grantFree(tx, orderId, studentId, req.lines, lineIds, freeGroups, actor);

  // 8. the money
  let payment: { paymentId: number; receiptNo: string } | null = null;
  let sale: { id: number; saleNo: string } | null = null;
  if (studentId) {
    const paid = req.lines.map((l, i) => ({ l, lineId: lineIds[i]! })).filter((x) => !x.l.free)
      .map((x) => ({ lineId: x.lineId, itemId: x.l.itemId, qty: x.l.qty, price: items.get(x.l.itemId)!.price, nameAr: items.get(x.l.itemId)!.nameAr }));
    payment = await chargeAndCollect(tx, studentId, paid, { method: req.method!, reference: req.reference?.trim() || null }, actor, today);
    if (payment) await tx.execute(sql`update inv_orders set payment_id = ${payment.paymentId} where id = ${orderId}`);
  } else if (total > 0) {
    sale = await insertCashSale(tx, { orderId, kind: 'sale', amount: total, method: req.method!, reference: req.reference?.trim() || null,
      buyerName: req.walkIn?.name?.trim() || null, buyerPhone: req.walkIn?.phone?.trim() || null, returnOf: null, key, actor });
  }

  await audit(tx, {
    userId: actor.userId, model: 'inv-order', recordId: orderId, action: 'create', ip: actor.ip,
    changes: {
      orderNo, studentId, walkIn, total, lines: req.lines, paymentId: payment?.paymentId ?? null, receiptNo: payment?.receiptNo ?? null,
      saleNo: sale?.saleNo ?? null,
      // what the request asked for: an Idempotency-Key replay must match it (checkoutFingerprintDiff)
      request: fingerprint,
    },
  });
  if (payment) notifyBadges({ money: true });
  return {
    orderId, orderNo: orderNo!, total, paymentId: payment?.paymentId ?? null, receiptNo: payment?.receiptNo ?? null,
    cashSaleId: sale?.id ?? null, saleNo: sale?.saleNo ?? null, balance: studentId ? await studentBalance(tx, studentId) : null,
    handedOver: req.lines.filter((l) => l.free).length,
  };
}

/** Insert the order's lines (in the request's order); returns their ids. */
async function insertLines(tx: TenantConn, orderId: number, lines: readonly CheckoutLine[], price: (itemId: number) => number): Promise<number[]> {
  const ids: number[] = [];
  for (const l of lines) {
    const r = await one<{ id: number }>(tx, sql`
      insert into inv_order_lines (order_id, item_id, qty, unit_price, free)
      values (${orderId}, ${l.itemId}, ${l.qty}, ${l.free ? 0 : price(l.itemId)}, ${!!l.free}) returning id`);
    ids.push(r!.id);
  }
  return ids;
}

/** The issue cost of each line (the moving average when it left the stock). */
async function setLineCosts(tx: TenantConn, orderId: number, costs: Map<number, number>): Promise<void> {
  if (!costs.size) return;
  await tx.execute(sql`
    update inv_order_lines l set unit_cost = v.cost
    from unnest(${pgArray([...costs.keys()])}::int[], ${pgArray([...costs.values()])}::numeric[]) as v(item_id, cost)
    where l.order_id = ${orderId} and l.item_id = v.item_id`);
}

async function grantFree(
  tx: TenantConn, orderId: number, studentId: number, lines: readonly CheckoutLine[], lineIds: readonly number[], groups: Map<number, number>, actor: Actor,
): Promise<void> {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!l.free) continue;
    const g = await one<{ id: number }>(tx, sql`
      insert into inv_free_grants (item_id, student_id, group_id, order_id, given_by)
      values (${l.itemId}, ${studentId}, ${groups.get(l.itemId) ?? null}, ${orderId}, ${actor.userId})
      on conflict (item_id, student_id) where state = 'given' do nothing
      returning id`);
    if (!g) throw err('inv_free_given', { itemId: l.itemId });
    await tx.execute(sql`update inv_order_lines set grant_id = ${g.id} where id = ${lineIds[i]!}`);
  }
}

async function insertCashSale(tx: TenantConn, s: {
  orderId: number; kind: 'sale' | 'return'; amount: number; method: string; reference: string | null; buyerName: string | null; buyerPhone: string | null;
  returnOf: number | null; key: string | null; actor: Actor;
}): Promise<{ id: number; saleNo: string }> {
  // «الحسابات»: a cash walk-in sale / return goes through the user's open shift (409 acc_shift_required when required)
  const sessionId = await cashShiftFor(tx, s.actor.userId, s.method);
  const [saleNo] = await nextSequence(tx, 'inv_sale');
  const r = await one<{ id: number }>(tx, sql`
    insert into inv_cash_sales (sale_no, order_id, kind, amount, method, reference, buyer_name, buyer_phone, return_of, received_by, idempotency_key, created_by, session_id, drawer_id, created_at)
    values (${saleNo}, ${s.orderId}, ${s.kind}, ${s.amount}, ${s.method}, ${s.reference}, ${s.buyerName}, ${s.buyerPhone}, ${s.returnOf},
      ${s.actor.userId}, ${s.key}, ${s.actor.userId}, ${sessionId}, ${maybeCtx()?.offline?.drawerId ?? null}, ${happenedAt()})
    returning id`);
  await audit(tx, {
    userId: s.actor.userId, model: 'inv-cash-sale', recordId: r!.id, action: s.kind === 'sale' ? 'create' : 'return', ip: s.actor.ip,
    changes: { saleNo, orderId: s.orderId, kind: s.kind, amount: s.amount, method: s.method, returnOf: s.returnOf },
  });
  return { id: r!.id, saleNo: saleNo! };
}

/* ------------------------------------------------------------------ pre-orders (POST API.inventory.orders) */

/**
 * A pre-order for a student: its stock is reserved when there is enough (ready), else it waits (awaiting_stock; a goods
 * receipt fills it, oldest first). No money and no grant until «تسليم»; the free lines are checked now (and again then).
 * Returns the order id.
 */
export async function createPreOrder(tx: TenantConn, req: PreOrderRequest, actor: Actor): Promise<number> {
  if ((req.channel ?? 'pickup') !== 'pickup') throw err('inv_shipping_unavailable');
  checkLines(req.lines);
  const [locked] = await lockStudents(tx, [req.studentId]);
  if (!locked) throw studentNotFound();
  const items = await loadItems(tx, req.lines.map((l) => l.itemId));
  await checkFree(tx, req.studentId, req.lines, items, null);
  const total = totalOf(req.lines, (id) => items.get(id)!.price);
  const location = await defaultLocation(tx);
  const [orderNo] = await nextSequence(tx, 'inv_order');
  const o = await one<{ id: number }>(tx, sql`
    insert into inv_orders (order_no, student_id, channel, pay_mode, status, total, note, created_by, updated_by)
    values (${orderNo}, ${req.studentId}, 'pickup', ${req.lines.some((l) => !l.free) ? 'prepaid' : 'free'}, 'awaiting_stock', ${total},
      ${req.note?.trim() || null}, ${actor.userId}, ${actor.userId})
    returning id`);
  const orderId = o!.id;
  await insertLines(tx, orderId, req.lines, (id) => items.get(id)!.price);
  const ready = await reserveStock(tx, req.lines, location);
  if (ready) await tx.execute(sql`update inv_orders set status = 'ready', ready_at = now() where id = ${orderId}`);
  await audit(tx, {
    userId: actor.userId, model: 'inv-order', recordId: orderId, action: 'preorder', ip: actor.ip,
    changes: { orderNo, studentId: req.studentId, total, lines: req.lines, status: ready ? 'ready' : 'awaiting_stock' },
  });
  return orderId;
}

interface OrderHead {
  id: number;
  orderNo: string;
  studentId: number | null;
  status: InvOrderStatus;
  total: number;
  deliverKey: string | null;
}

async function lockOrder(tx: TenantConn, orderId: number): Promise<OrderHead> {
  // the student first (the money lock order), then the order row
  const head = await one<{ studentId: number | null }>(tx, sql`select student_id as "studentId" from inv_orders where id = ${orderId}`);
  if (!head) throw err('inv_order_not_found');
  if (head.studentId) await lockStudents(tx, [head.studentId]);
  const o = await one<OrderHead>(tx, sql`
    select id, order_no as "orderNo", student_id as "studentId", status, total::float8 as total, deliver_key as "deliverKey"
    from inv_orders where id = ${orderId} for update`);
  if (!o) throw err('inv_order_not_found');
  return o;
}

interface OrderLineRow {
  id: number;
  itemId: number;
  qty: number;
  unitPrice: number;
  free: boolean;
  unitCost: number | null;
  installmentId: number | null;
  grantId: number | null;
  returnedQty: number;
  nameAr: string;
}

function orderLines(tx: TenantConn, orderId: number): Promise<OrderLineRow[]> {
  return rows<OrderLineRow>(tx, sql`
    select l.id, l.item_id as "itemId", l.qty, l.unit_price::float8 as "unitPrice", l.free, l.unit_cost::float8 as "unitCost",
      l.installment_id as "installmentId", l.grant_id as "grantId", l.returned_qty as "returnedQty", i.name_ar as "nameAr"
    from inv_order_lines l join inv_items i on i.id = l.item_id
    where l.order_id = ${orderId} order by l.id`);
}

/**
 * «تسليم» a ready pre-order (POST API.inventory.deliver): the reservation leaves the stock (the copies must be on hand),
 * the free copies are granted (eligibility checked again), the paid lines are charged and paid at the order's prices
 * (D1/D2). Idempotent per key: the key belongs to this order and this body (409 inv_idempotency_mismatch otherwise).
 */
export async function deliverOrder(
  tx: TenantConn, orderId: number, req: DeliverRequest, key: string, actor: Actor, rights: SaleRights, opts: { today?: string } = {},
): Promise<CheckoutResponse> {
  const today = opts.today ?? cairoToday();
  const o = await lockOrder(tx, orderId);
  const fingerprint = deliverFingerprint(req);
  if (o.deliverKey === key) {
    // this order's recorded delivery: the same request replays it
    const stored = await one<{ request: DeliverFingerprint | null }>(tx, sql`
      select a.changes -> 'request' as request from audit_log a
      where a.model = 'inv-order' and a.record_id = ${orderId} and a.action = 'deliver' order by a.id limit 1`);
    const diff = fingerprintDiff(stored?.request ?? { expectedTotal: o.total }, fingerprint);
    if (diff.length) throw err('inv_idempotency_mismatch', { fields: diff, orderNo: o.orderNo });
    return saleResult(tx, orderId);
  }
  // a key already used for another order's delivery
  if (await one(tx, sql`select 1 from inv_orders where deliver_key = ${key} and id <> ${orderId}`)) throw err('inv_idempotency_mismatch', { fields: ['orderId'] });
  if (o.status !== 'ready' || !o.studentId) throw err('inv_order_state', { status: o.status });
  const lines = await orderLines(tx, orderId);
  if (lines.some((l) => !l.free) && !rights.collect) throw err('inv_paid_needs_collect');
  if (round2(req.expectedTotal) !== o.total) throw err('inv_price_changed', { total: o.total, prices: [] });
  if (o.total > 0 && !req.method) throw err('inv_method_required');

  await ensureMonthlyCharges(tx, { studentId: o.studentId, asOf: today });
  const reqLines: CheckoutLine[] = lines.map((l) => ({ itemId: l.itemId, qty: l.qty, free: l.free }));
  const items = await loadItems(tx, reqLines.map((l) => l.itemId), { allowInactive: true });
  const groups = await checkFree(tx, o.studentId, reqLines, items, orderId);
  const location = await defaultLocation(tx);
  const costs = await issueStock(tx, lines.map((l): IssueLine => ({ itemId: l.itemId, qty: l.qty, kind: l.free ? 'handover' : 'sale' })),
    { actorId: actor.userId, orderId }, { location, fromReserved: true });
  await setLineCosts(tx, orderId, costs);
  await grantFree(tx, orderId, o.studentId, reqLines, lines.map((l) => l.id), groups, actor);
  const payment = await chargeAndCollect(tx, o.studentId,
    lines.filter((l) => !l.free).map((l) => ({ lineId: l.id, itemId: l.itemId, qty: l.qty, price: l.unitPrice, nameAr: l.nameAr })),
    { method: req.method ?? 'cash', reference: req.reference?.trim() || null }, actor, today);
  try {
    await tx.execute(sql`
      update inv_orders set status = 'delivered', deliver_key = ${key}, delivered_at = now(), delivered_by = ${actor.userId},
        payment_id = ${payment?.paymentId ?? null}, updated_at = now(), updated_by = ${actor.userId}
      where id = ${orderId}`);
  } catch (e) {
    if (isUniqueViolation(e)) throw err('inv_idempotency_mismatch', { fields: ['orderId'] });
    throw e;
  }
  await audit(tx, {
    userId: actor.userId, model: 'inv-order', recordId: orderId, action: 'deliver', ip: actor.ip,
    changes: {
      status: ['ready', 'delivered'], paymentId: payment?.paymentId ?? null, receiptNo: payment?.receiptNo ?? null,
      // what the request asked for: an Idempotency-Key replay must match it
      request: fingerprint,
    },
  });
  if (payment) notifyBadges({ money: true });
  return saleResult(tx, orderId);
}

/** «إلغاء الطلب» (POST API.inventory.cancel): a pre-order not delivered yet; a ready one's reservation is released. */
export async function cancelOrder(tx: TenantConn, orderId: number, reason: string, actor: Actor): Promise<void> {
  const o = await lockOrder(tx, orderId);
  if (o.status !== 'awaiting_stock' && o.status !== 'ready') throw err('inv_order_state', { status: o.status });
  if (o.status === 'ready') {
    const lines = await orderLines(tx, orderId);
    await unreserveStock(tx, lines.map((l) => ({ itemId: l.itemId, qty: l.qty })), await defaultLocation(tx));
  }
  await tx.execute(sql`
    update inv_orders set status = 'cancelled', cancelled_at = now(), cancelled_by = ${actor.userId}, cancel_reason = ${reason},
      updated_at = now(), updated_by = ${actor.userId}
    where id = ${orderId}`);
  await audit(tx, { userId: actor.userId, model: 'inv-order', recordId: orderId, action: 'cancel', ip: actor.ip, changes: { status: [o.status, 'cancelled'], reason } });
}

export interface WaitingOrder {
  id: number;
  orderNo: string;
  studentId: number;
}

/**
 * The students' open pre-orders with a line of these items in these statuses (ready: holding stock; awaiting_stock:
 * waiting for it), locked in id order — then, once and in item-id order, the stock rows of these items and of every
 * item of those orders. Order → stock is the lock order of «تسليم» and «إلغاء الطلب», and taking every stock row at once
 * keeps a sale (which locks its rows in item-id order) from ever waiting in a circle with a receipt, a count, an
 * adjustment or a return that later reserves or releases another item of a locked order. Returns the orders, oldest
 * first.
 */
export async function lockOrdersThenStock(
  tx: TenantConn, itemIds: readonly number[], statuses: readonly ('awaiting_stock' | 'ready')[], location: number,
): Promise<(WaitingOrder & { status: InvOrderStatus })[]> {
  const ids = [...new Set(itemIds)];
  if (!ids.length) return [];
  const orders = await rows<WaitingOrder & { status: InvOrderStatus }>(tx, sql`
    select o.id, o.order_no as "orderNo", o.student_id as "studentId", o.status from inv_orders o
    where o.status = any(${pgArray([...statuses])}::text[]) and o.student_id is not null
      and exists (select 1 from inv_order_lines l where l.order_id = o.id and l.item_id = any(${pgArray(ids)}::int[]))
    order by o.id
    for update`);
  const theirs = orders.length
    ? (await rows<{ itemId: number }>(tx, sql`
        select distinct item_id as "itemId" from inv_order_lines where order_id = any(${pgArray(orders.map((o) => o.id))}::int[])`)).map((r) => r.itemId)
    : [];
  await lockStock(tx, [...ids, ...theirs], location);
  return orders;
}

/**
 * Of the locked waiting orders, oldest first, each one whose every line can now be reserved becomes ready, and its
 * guardians get the portal push `book.ready` «طلبك جاهز للاستلام». Returns those.
 */
export async function fillAwaitingOrders(tx: TenantConn, waiting: readonly WaitingOrder[]): Promise<WaitingOrder[]> {
  if (!waiting.length) return [];
  const location = await defaultLocation(tx);
  const ready: WaitingOrder[] = [];
  for (const o of waiting) {
    const lines = await orderLines(tx, o.id);
    if (await reserveStock(tx, lines.map((l) => ({ itemId: l.itemId, qty: l.qty })), location)) {
      await tx.execute(sql`update inv_orders set status = 'ready', ready_at = now(), updated_at = now() where id = ${o.id}`);
      // ready again after a count sent it back: a new event (the dedupe key counts the times it waited again)
      const again = await one<{ n: number }>(tx, sql`
        select count(*)::int as n from audit_log where model = 'inv-order' and record_id = ${o.id} and action = 'requeue'`);
      await portalPushEvent(tx, { kind: 'book.ready', studentIds: [o.studentId], params: { orderId: o.id }, key: again?.n ? `book.ready:${o.id}:${again.n}` : `book.ready:${o.id}` });
      ready.push(o);
    }
  }
  return ready;
}

/**
 * After a count took an item below what ready orders hold: the newest of those orders go back to «في انتظار المخزون»
 * (their whole reservation released: all lines or none) until the rest fit on hand. `ready` are the locked ready orders
 * (lockOrdersThenStock). Returns the orders sent back, newest first.
 */
export async function requeueOverReserved(
  tx: TenantConn, itemIds: readonly number[], ready: readonly WaitingOrder[], actor: Actor, location: number,
): Promise<WaitingOrder[]> {
  const out: WaitingOrder[] = [];
  const newestFirst = [...ready].sort((a, b) => b.id - a.id);
  for (const itemId of [...new Set(itemIds)].sort((a, b) => a - b)) {
    for (const o of newestFirst) {
      const s = await one<{ onHand: number; reserved: number; allowNegative: boolean }>(tx, sql`
        select s.on_hand as "onHand", s.reserved, i.allow_negative as "allowNegative"
        from inv_stock s join inv_items i on i.id = s.item_id where s.item_id = ${itemId} and s.location_id = ${location}`);
      if (!s || s.allowNegative || s.reserved <= s.onHand) break;
      if (out.includes(o)) continue;
      const lines = await orderLines(tx, o.id);
      if (!lines.some((l) => l.itemId === itemId)) continue;
      await unreserveStock(tx, lines.map((l) => ({ itemId: l.itemId, qty: l.qty })), location);
      await tx.execute(sql`
        update inv_orders set status = 'awaiting_stock', ready_at = null, updated_at = now(), updated_by = ${actor.userId} where id = ${o.id}`);
      await audit(tx, {
        userId: actor.userId, model: 'inv-order', recordId: o.id, action: 'requeue', ip: actor.ip,
        changes: { status: ['ready', 'awaiting_stock'], itemId, onHand: s.onHand, reserved: s.reserved },
      });
      out.push(o);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ returns (POST API.inventory.returnOrder) */

/**
 * «إرجاع» delivered lines (see the module comment). Idempotent per key: the key belongs to this order and this body (409
 * inv_idempotency_mismatch otherwise). Restocked copies fill the pre-orders waiting for them.
 */
export async function returnOrder(tx: TenantConn, orderId: number, req: ReturnRequest, key: string, actor: Actor, rights: SaleRights): Promise<ReturnResponse> {
  const o = await lockOrder(tx, orderId);
  const fingerprint = returnFingerprint(req);
  const prev = await one<{ id: number; orderId: number; released: number; cashSaleId: number | null; restock: boolean; lines: { lineId: number; qty: number }[] }>(tx, sql`
    select id, order_id as "orderId", released::float8 as released, cash_sale_id as "cashSaleId", restock, lines
    from inv_returns where idempotency_key = ${key}`);
  if (prev) {
    if (prev.orderId !== orderId) throw err('inv_idempotency_mismatch', { fields: ['orderId'] });
    const stored = await one<{ request: ReturnFingerprint | null }>(tx, sql`
      select a.changes -> 'request' as request from audit_log a
      where a.model = 'inv-order' and a.record_id = ${orderId} and a.action = 'return' and (a.changes ->> 'returnId')::int = ${prev.id}
      order by a.id limit 1`);
    const recorded = { lines: prev.lines.map((l) => ({ lineId: l.lineId, qty: l.qty })).sort((a, b) => a.lineId - b.lineId), restock: prev.restock };
    const diff = fingerprintDiff(stored?.request ?? recorded, fingerprint);
    if (diff.length) throw err('inv_idempotency_mismatch', { fields: diff, orderNo: o.orderNo });
    return returnResult(tx, orderId, prev.released, prev.cashSaleId);
  }
  if (o.status !== 'delivered') throw err('inv_order_state', { status: o.status });
  if (!o.studentId && !rights.refund) throw err('inv_return_needs_refund');

  const lines = new Map((await orderLines(tx, orderId)).map((l) => [l.id, l]));
  const back: { line: OrderLineRow; qty: number }[] = [];
  for (const r of req.lines) {
    const l = lines.get(r.lineId);
    if (!l || r.qty < 1 || r.qty > l.qty - l.returnedQty || back.some((b) => b.line.id === r.lineId)) throw err('inv_return_qty', { lineId: r.lineId });
    back.push({ line: l, qty: r.qty });
  }
  if (!back.length) throw err('inv_lines_empty');

  let returnId: number;
  try {
    const ret = await one<{ id: number }>(tx, sql`
      insert into inv_returns (order_id, restock, reason, lines, idempotency_key, created_by)
      values (${orderId}, ${req.restock}, ${req.reason}, ${JSON.stringify(req.lines)}::jsonb, ${key}, ${actor.userId})
      returning id`);
    returnId = ret!.id;
  } catch (e) {
    // the same key on another order's return at the same moment
    if (isUniqueViolation(e)) throw err('inv_idempotency_mismatch', { fields: ['orderId'] });
    throw e;
  }
  const location = await defaultLocation(tx);
  const ref = { actorId: actor.userId, orderId, returnId, note: req.reason };

  // restocked copies may fill waiting pre-orders: those orders, then every stock row, are locked first (order → stock)
  const waiting = req.restock ? await lockOrdersThenStock(tx, back.map((b) => b.line.itemId), ['awaiting_stock'], location) : [];
  // the stock: back at the issue cost; a damaged copy is recorded back and written off (the ledger keeps both) — whatever
  // other orders hold, since the copies only just came in
  await receiveStock(tx, back.map((b) => ({ itemId: b.line.itemId, qty: b.qty, unitCost: b.line.unitCost })), 'return', ref, location);
  if (!req.restock) {
    await issueStock(tx, back.map((b): IssueLine => ({ itemId: b.line.itemId, qty: b.qty, kind: 'write_off' })), ref, { location, justReturned: true });
  }
  for (const b of back) await tx.execute(sql`update inv_order_lines set returned_qty = returned_qty + ${b.qty}::int where id = ${b.line.id}`);
  const filled = await fillAwaitingOrders(tx, waiting);

  let released = 0;
  let cashSaleId: number | null = null;
  if (o.studentId) {
    // the money: each paid line's charge drops to what is still kept; the paid money beyond it becomes credit
    const creditBefore = (await studentBalance(tx, o.studentId)).credit;
    for (const b of back) {
      if (b.line.free) {
        if (b.line.grantId) {
          await tx.execute(sql`
            update inv_free_grants set state = 'void', voided_at = now(), voided_by = ${actor.userId}, void_reason = ${req.reason}
            where id = ${b.line.grantId} and state = 'given'`);
        }
        continue;
      }
      if (!b.line.installmentId) continue;
      const kept = b.line.qty - b.line.returnedQty - b.qty;
      if (kept <= 0) {
        await cancelCharges(tx, [b.line.installmentId], BOOK_RETURN_NOTE);
      } else {
        const amount = lineTotal(kept, b.line.unitPrice);
        await reducePaid(tx, b.line.installmentId, amount);
        await tx.execute(sql`
          update installments set amount = ${amount},
            state = case when ${amount}::numeric - discount_amount - paid_amount <= 0 then 'paid' else 'open' end
          where id = ${b.line.installmentId} and state in ('open', 'paid')`);
      }
    }
    released = round2((await studentBalance(tx, o.studentId)).credit - creditBefore);
    // the released money pays the student's open dues first (as a void or a refund does); the rest stays credit
    await applyCredit(tx, [o.studentId]);
    if (released > 0) notifyBadges({ money: true });
  } else {
    // a walk-in: the cash goes back at once (its own negative WS row)
    const sale = await one<{ id: number; method: string; buyerName: string | null; buyerPhone: string | null }>(tx, sql`
      select id, method, buyer_name as "buyerName", buyer_phone as "buyerPhone" from inv_cash_sales where order_id = ${orderId} and kind = 'sale'`);
    const amount = round2(back.reduce((s, b) => s + (b.line.free ? 0 : lineTotal(b.qty, b.line.unitPrice)), 0));
    if (sale && amount > 0) {
      const cs = await insertCashSale(tx, {
        orderId, kind: 'return', amount: -amount, method: req.method ?? sale.method, reference: null, buyerName: sale.buyerName, buyerPhone: sale.buyerPhone,
        returnOf: sale.id, key: null, actor,
      });
      cashSaleId = cs.id;
    }
  }
  const all = [...(await orderLines(tx, orderId))].every((l) => l.returnedQty >= l.qty);
  if (all) await tx.execute(sql`update inv_orders set status = 'returned', updated_at = now(), updated_by = ${actor.userId} where id = ${orderId}`);
  await tx.execute(sql`update inv_returns set released = ${released}, cash_sale_id = ${cashSaleId} where id = ${returnId}`);
  await audit(tx, {
    userId: actor.userId, model: 'inv-order', recordId: orderId, action: 'return', ip: actor.ip,
    changes: {
      returnId, restock: req.restock, lines: req.lines, released, cashSaleId, ...(all ? { status: ['delivered', 'returned'] } : {}),
      ...(filled.length ? { readyOrders: filled.map((x) => x.orderNo) } : {}),
      // what the request asked for: an Idempotency-Key replay must match it
      request: fingerprint,
    },
  });
  return returnResult(tx, orderId, released, cashSaleId);
}

async function returnResult(conn: TenantConn, orderId: number, released: number, cashSaleId: number | null): Promise<ReturnResponse> {
  const o = await one<{ status: InvOrderStatus; studentId: number | null }>(conn, sql`select status, student_id as "studentId" from inv_orders where id = ${orderId}`);
  const cs = cashSaleId ? await one<{ saleNo: string; amount: number }>(conn, sql`select sale_no as "saleNo", amount::float8 as amount from inv_cash_sales where id = ${cashSaleId}`) : null;
  return {
    orderId, status: o!.status, released, balance: o!.studentId ? await studentBalance(conn, o!.studentId) : null,
    refunded: cs ? -cs.amount : 0, cashSaleId, saleNo: cs?.saleNo ?? null,
  };
}
