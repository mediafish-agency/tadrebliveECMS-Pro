/**
 * `billing_orders` rows (cart payments, docs/CART-PAYMENTS-PLAN.md §B.3; platform migration 0012): reading, the lock
 * order every billing path uses (the subscription row, then the order — like lockInvoice, so a pull never deadlocks a
 * renewal or a void), and the pure helpers on a row's attempt that the lifecycle (B3) and the endpoints (B2) share.
 */
import { SAAS_ORDER_LIMITS, SAAS_INVOICE_REF_RE, type SaasOrderAttempt } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { saasOrders } from '../../../db/platform.schema.js';
import type { PlatformConn } from '../../../db/types.js';

export type OrderRow = typeof saasOrders.$inferSelect;

const orderCols = sql.raw(`id, ref::text as ref, invoice_ref::text as "invoiceRef", number, tenant_id as "tenantId", subscription_id as "subscriptionId",
  environment, kind, plan_id as "planId", price_id as "priceId", period, period_start as "periodStart", period_end as "periodEnd", due_date as "dueDate",
  expected_gross::float8 as "expectedGross", currency, state, cancel_reason as "cancelReason", method, attempt_no as "attemptNo", attempt,
  odoo_order_id as "odooOrderId", odoo_state as "odooState", amount_total::float8 as "amountTotal", amount_untaxed::float8 as "amountUntaxed",
  amount_tax::float8 as "amountTax", invoice_id as "invoiceId", expires_at as "expiresAt", offered_at as "offeredAt", pay_started_at as "payStartedAt",
  paid_at as "paidAt", last_pulled_at as "lastPulledAt", paid_after_void as "paidAfterVoid", reconcile_status as "reconcileStatus",
  created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"`);

/** A raw billing_orders row (the aliased select above) as the drizzle row type. */
export function orderOf(raw: unknown): OrderRow {
  const r = raw as Record<string, unknown>;
  const d = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));
  const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return {
    ...(r as unknown as OrderRow),
    id: Number(r['id']), ref: String(r['ref']), invoiceRef: String(r['invoiceRef']), tenantId: Number(r['tenantId']), subscriptionId: Number(r['subscriptionId']),
    planId: Number(r['planId']), priceId: Number(r['priceId']), periodStart: day(r['periodStart']), periodEnd: day(r['periodEnd']), dueDate: day(r['dueDate']),
    expectedGross: Number(r['expectedGross']), attemptNo: Number(r['attemptNo']), attempt: (r['attempt'] as SaasOrderAttempt | null) ?? null,
    odooOrderId: n(r['odooOrderId']), amountTotal: n(r['amountTotal']), amountUntaxed: n(r['amountUntaxed']), amountTax: n(r['amountTax']),
    invoiceId: n(r['invoiceId']), expiresAt: d(r['expiresAt']), offeredAt: d(r['offeredAt']), payStartedAt: d(r['payStartedAt']), paidAt: d(r['paidAt']),
    lastPulledAt: d(r['lastPulledAt']), paidAfterVoid: r['paidAfterVoid'] === true, createdAt: d(r['createdAt'])!, updatedAt: d(r['updatedAt'])!,
  };
}

const isRef = (s: string): boolean => SAAS_INVOICE_REF_RE.test(s);

/** One order (no lock). */
export async function orderById(conn: PlatformConn, id: number): Promise<OrderRow | null> {
  const r = await conn.execute(sql`select ${orderCols} from billing_orders where id = ${id}`);
  return r.rows[0] ? orderOf(r.rows[0]) : null;
}

/** One order by its uuid ref (no lock); null for anything that is not a lowercase uuid. */
export async function orderByRef(conn: PlatformConn, ref: string): Promise<OrderRow | null> {
  if (!isRef(ref)) return null;
  const r = await conn.execute(sql`select ${orderCols} from billing_orders where ref = ${ref}::uuid`);
  return r.rows[0] ? orderOf(r.rows[0]) : null;
}

/** The order whose PRE-CHOSEN invoice ref this is (an invoice event of a cart payment maps back to its order, F6). */
export async function orderByInvoiceRef(conn: PlatformConn, invoiceRef: string): Promise<OrderRow | null> {
  if (!isRef(invoiceRef)) return null;
  const r = await conn.execute(sql`select ${orderCols} from billing_orders where invoice_ref = ${invoiceRef}::uuid`);
  return r.rows[0] ? orderOf(r.rows[0]) : null;
}

/** Orders matching a raw condition (jobs, reports), by id unless `order` says otherwise. */
export async function ordersWhere(conn: PlatformConn, where: SQL, limit = 1000, order: SQL = sql`id`): Promise<OrderRow[]> {
  const r = await conn.execute(sql`select ${orderCols} from billing_orders where ${where} order by ${order} limit ${limit}`);
  return r.rows.map(orderOf);
}

/**
 * Lock the order's subscription, then the order (FOR UPDATE, in this order — the order of every billing path and of
 * B3's lifecycle), and return the order as locked.
 */
export async function lockOrder(tx: PlatformConn, orderId: number): Promise<OrderRow | null> {
  const s = await tx.execute(sql`select subscription_id from billing_orders where id = ${orderId}`);
  const sid = (s.rows[0] as { subscription_id?: number } | undefined)?.subscription_id;
  if (sid === undefined) return null;
  await tx.execute(sql`select id from subscriptions where id = ${sid} for update`);
  const r = await tx.execute(sql`select ${orderCols} from billing_orders where id = ${orderId} for update`);
  return r.rows[0] ? orderOf(r.rows[0]) : null;
}

/* ------------------------------------------------------------------ the attempt (pure) */

/** The order is live (draft, awaiting payment, or a payment pending). */
export const orderLive = (o: Pick<OrderRow, 'state'>): boolean => o.state === 'draft' || o.state === 'awaiting_payment' || o.state === 'pending';

/**
 * The current attempt still blocks a new one: ECMS is starting it (its init_payment has not been settled yet); its money
 * arrived and Odoo has not booked it yet (`done` on an order that is not paid: «paid, booking pending» — Odoo answers a
 * new init_payment 409 order_paid); or Odoo has it draft / pending and its reference (when it has one) has not expired.
 */
export function attemptLive(a: SaasOrderAttempt | null, now: number = Date.now()): boolean {
  if (!a) return false;
  if (a.state === 'starting' || a.state === 'done') return true;
  if (a.state !== 'draft' && a.state !== 'pending') return false;
  return !a.expires_at || Date.parse(a.expires_at) > now;
}

/** An attempt ECMS started whose answer never came and which Odoo still does not show (startingStaleSec). */
export function attemptStale(a: SaasOrderAttempt | null, now: number = Date.now()): boolean {
  return !!a && a.state === 'starting' && now - Date.parse(a.started_at) > SAAS_ORDER_LIMITS.startingStaleSec * 1000;
}

/**
 * docs/CART-PAYMENTS-PLAN.md §B.6 (B3's RESTRICT_OK reads it): a payment is in progress on the order — a pending
 * attempt whose reference has not expired, or a starting / pending attempt started less than 2 hours ago.
 */
export function orderPaymentInProgress(o: Pick<OrderRow, 'state' | 'attempt' | 'payStartedAt'>, now: number = Date.now()): boolean {
  if (o.state !== 'pending' && o.state !== 'awaiting_payment') return false;
  const a = o.attempt;
  if (!a) return false;
  // the money is in, its booking pending
  if (a.state === 'done') return true;
  if (a.state === 'pending' && a.expires_at && Date.parse(a.expires_at) > now) return true;
  const recent = !!o.payStartedAt && now - o.payStartedAt.getTime() < SAAS_ORDER_LIMITS.watchStartedHours * 3600_000;
  return (a.state === 'starting' || a.state === 'pending' || a.state === 'draft') && recent;
}

/** The attempt number in an init_payment key `ecms-<env>-init_payment-<ref>-<n>` (null when it is not one of ours). */
export function attemptNoOfKey(key: string): number | null {
  const m = /-init_payment-[0-9a-f-]{36}-(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}
