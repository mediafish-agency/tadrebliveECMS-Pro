/**
 * The console's ORDER detail and actions (cart payments, B4; docs/CART-PAYMENTS-PLAN.md §B.7; API.platform.billing.order
 * / orderAction). The list is the read-only engine model `saas-order`; `id` is the ENGINE id (billing_orders.id). The
 * detail is the order with its Odoo mirror, its payment attempts (from billing_events — never card data, a phone, a
 * QR, a deep link or a 3DS URL), the mirror invoice once paid, the payments, the events and the ops. Every action needs
 * a reason and is audited three times inside the transaction that decided it — platform_audit
 * (`billing.order.<action>`), the subscription's timeline (`admin_override`, `details.action`) and billing_events —, then
 * its Odoo call runs now (bounded; the worker keeps it going when Odoo is slow):
 *   resync              ops that gave up (`dead`) run again under their keys, then a pull (get_order)
 *   cancel              issuer.void(…, 'admin'): a draft locally, else cancel_order (Fawry first); paid → 409; a live
 *                       reference → 409 payment_in_progress (reset it first)
 *   reset-payment       reset_payment (the n-th of the order; Fawry cancels the live attempt first), run now
 *   apply-late-payment  money Odoo reported after ECMS voided the order (paid_after_void, mirrored and alerted, never
 *                       applied): an admin applies it — the order becomes `paid`, the mirror `fixed`, and the sink extends
 *                       the subscription (exactly once: its dedupe is the mirror invoice). Refused while a sibling order
 *                       (or an invoice-mode invoice) of the same period start is paid or live, for a founding center, or
 *                       when the mirrored money does not cover the expected total.
 * issueOrder() is «إصدار فاتورة» in cart mode: an initial / reactivation / manual ORDER offered through the order issuer
 * (the same refusals) and its create_order sent now.
 */
import { Injectable } from '@nestjs/common';
import {
  addDays, cairoToday, isSaasCartMethod, round2,
  type OdooEnvironment, type OdooOrderState, type SaasAdminIssueInvoiceRequest, type SaasAdminOrderAction, type SaasAdminOrderActionRequest,
  type SaasAdminOrderActionResponse, type SaasCartMethod, type SaasLateApplyBlock, type SaasOrderAdminDetail, type SaasOrderAdminDto,
  type SaasOrderAttemptEventDto,
} from '@ecms/shared';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { currentUser, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasPayments, saasPlanPrices, saasSubscriptions, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { consoleAudit } from '../../platform/admin-actions/console-audit.js';
import { saasError } from '../common/messages.js';
import { writeEvent } from '../subscriptions/subscriptions.service.js';
import { invoiceById, recordEvent } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import type { PaidInvoiceFacts } from './contracts.js';
import { currentBillingEnv } from './deployment.js';
import { eventDto, invoiceAdminDto, opDto, paymentDto, type EventRowLike } from './dto.js';
import { addonCatalog, documentLines, orderLineDoc, planAllowsAddon } from './lines.js';
import { addonStates } from '../subscriptions/plan-state.js';
import { planById } from '../plans/plans.service.js';
import { saasRenewalAddonQuantities } from '@ecms/shared';
import { billingError } from './errors.js';
import { IssueError } from './issuer.js';
import { ensureOp, enqueueOrderPull, rowOf } from './ops.js';
import { attemptDto } from './orders/order-dto.js';
import { SaasOrderIssuerService } from './orders/order-issuer.js';
import { resetPaymentOpKey } from './orders/order-keys.js';
import { attemptLive, lockOrder, orderById, orderPaymentInProgress, type OrderRow } from './orders/order-rows.js';
import { checkoutPlan, dueDateFor, saasPeriodEnd } from './period.js';
import { SinkResolver } from './sink.js';

const RUN_NOW_MS = 20_000;
/** reset_payment may take Fawry's cancel + a poll (75 s, SAAS_ORDER_LIMITS.resetTimeoutMs): the console waits less */
const RESET_NOW_MS = 25_000;

/** «فتح في mediafish»: the order in Odoo's back office (an Odoo login is needed; no token). */
export function odooOrderUrl(orderId: number | null): string | null {
  const api = env().ODOO_API_URL;
  if (!orderId || !api) return null;
  try {
    return `${new URL(api).origin}/odoo/mf.ecms.billing.order/${orderId}`;
  } catch {
    return null;
  }
}

export function orderAdminDto(o: OrderRow, tenant: { slug: string; name: string }, invoiceNumber: string | null, now: number = Date.now()): SaasOrderAdminDto {
  return {
    id: o.id, ref: o.ref, invoiceRef: o.invoiceRef, number: o.number, tenantId: o.tenantId, tenantSlug: tenant.slug, tenantName: tenant.name, subscriptionId: o.subscriptionId,
    environment: o.environment as OdooEnvironment, kind: o.kind, state: o.state, period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, dueDate: o.dueDate,
    amountGross: o.expectedGross, currency: 'EGP', cancelReason: o.cancelReason ?? null, method: o.method ?? null, attemptNo: o.attemptNo, attempt: attemptDto(o),
    paymentInProgress: (o.state === 'awaiting_payment' || o.state === 'pending') && (attemptLive(o.attempt, now) || orderPaymentInProgress(o, now)),
    odooOrderId: o.odooOrderId ?? null, odooState: (o.odooState as OdooOrderState | null) ?? null, amountTotal: o.amountTotal ?? null, amountUntaxed: o.amountUntaxed ?? null,
    amountTax: o.amountTax ?? null, invoiceId: o.invoiceId ?? null, invoiceNumber, expiresAt: o.expiresAt?.toISOString() ?? null, offeredAt: o.offeredAt?.toISOString() ?? null,
    payStartedAt: o.payStartedAt?.toISOString() ?? null, paidAt: o.paidAt?.toISOString() ?? null, lastPulledAt: o.lastPulledAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(), paidAfterVoid: o.paidAfterVoid, reconcileStatus: o.reconcileStatus ?? null,
    createdBy: o.createdBy, odooUrl: odooOrderUrl(o.odooOrderId ?? null),
  };
}

const METHOD_TYPE = /^init_payment:(card|pay_at_fawry|wallet|myfawry)(?::(.+))?$/;

/**
 * The payment attempts of an order from its billing_events (oldest first in, newest first out): the intent
 * (`init_payment:start`, outcome `<method>:<n>`), init_payment's answer (`init_payment:<method>:<status>`), an answer that
 * did not come (`init_payment:<method>` `checking:<why>` / `error:<code>`), and «البدء من جديد» (`reset_requested`). The
 * attempt number of a result is the one its intent started. Fixed codes only: events never hold an input value.
 */
export function attemptEvents(rows: readonly { id: number; type: string; outcome: string | null; receivedAt: Date }[]): SaasOrderAttemptEventDto[] {
  const out: SaasOrderAttemptEventDto[] = [];
  let n: number | null = null;
  const sorted = [...rows].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime() || a.id - b.id);
  for (const e of sorted) {
    const at = e.receivedAt.toISOString();
    if (e.type === 'init_payment:start') {
      const [m, k] = (e.outcome ?? '').split(':');
      n = Number.isInteger(Number(k)) && k !== undefined ? Number(k) : null;
      out.push({ id: e.id, at, step: 'start', n, method: isSaasCartMethod(m) ? m : null, status: null, outcome: null });
      continue;
    }
    if (e.type === 'reset_requested') {
      out.push({ id: e.id, at, step: 'reset', n, method: null, status: null, outcome: (e.outcome ?? '').split(':')[0] || null });
      continue;
    }
    const m = METHOD_TYPE.exec(e.type);
    if (!m) continue;
    const method = m[1] as SaasCartMethod;
    if (m[2]) {
      out.push({ id: e.id, at, step: 'result', n, method, status: m[2], outcome: e.outcome });
      continue;
    }
    const [kind, why] = (e.outcome ?? '').split(':');
    out.push({ id: e.id, at, step: kind === 'checking' ? 'checking' : 'result', n, method, status: why ?? kind ?? null, outcome: null });
  }
  return out.reverse();
}

/**
 * Why «تطبيق دفعة متأخرة» may not run on this order now (null = it may): only an order Odoo was paid for after ECMS voided
 * it (mirrored), the money covering the expected total, no founding center, and nothing else of the same period start
 * paid or live (a sibling order, an invoice-mode invoice).
 */
export async function lateApplyBlock(conn: PlatformConn, o: OrderRow): Promise<SaasLateApplyBlock | null> {
  if (!o.paidAfterVoid || (o.state !== 'cancelled' && o.state !== 'expired')) return 'not_paid_after_void';
  if (!o.invoiceId) return 'no_mirror';
  const inv = await invoiceById(conn, o.invoiceId);
  if (!inv) return 'no_mirror';
  const paid = await conn.execute(sql`select coalesce(sum(amount), 0)::float8 as received from billing_payments where invoice_id = ${inv.id}`);
  const received = round2(Number((paid.rows[0] as { received: number }).received));
  if (round2(inv.amountTotal ?? 0) !== round2(o.expectedGross) || received < round2(o.expectedGross)) return 'amount_mismatch';
  const [sub] = await conn.select({ billingMode: saasSubscriptions.billingMode }).from(saasSubscriptions).where(eq(saasSubscriptions.id, o.subscriptionId)).limit(1);
  if (!sub || sub.billingMode === 'free') return 'subscription_free';
  const sib = await conn.execute(sql`
    select state from billing_orders
     where environment = ${o.environment} and subscription_id = ${o.subscriptionId} and id <> ${o.id} and period_start = ${o.periodStart}::date
       and state in ('paid', 'draft', 'awaiting_payment', 'pending')
     order by case when state = 'paid' then 0 else 1 end limit 1`);
  const s = (sib.rows[0] as { state?: string } | undefined)?.state;
  if (s === 'paid') return 'sibling_paid';
  if (s) return 'sibling_live';
  const inv2 = await conn.execute(sql`
    select state from billing_invoices
     where environment = ${o.environment} and subscription_id = ${o.subscriptionId} and order_id is null and period_start = ${o.periodStart}::date
       and state in ('paid', 'pending', 'open')
     order by case when state = 'paid' then 0 else 1 end limit 1`);
  const si = (inv2.rows[0] as { state?: string } | undefined)?.state;
  if (si === 'paid') return 'invoice_paid';
  if (si) return 'sibling_live';
  return null;
}

/** The console admin of the request as a subscription actor. */
const consoleAdminActor = (): `admin:${number}` => `admin:${currentUser().id}`;

@Injectable()
export class ConsoleOrdersService {
  constructor(
    private readonly worker: BillingWorker,
    private readonly issuer: SaasOrderIssuerService,
    private readonly sinks: SinkResolver,
  ) {}

  async detail(id: number, conn: PlatformConn = platformDb()): Promise<SaasOrderAdminDetail> {
    const o = await orderById(conn, id);
    if (!o) throw billingError('order_not_found');
    const [t] = await conn.select({ slug: tenants.slug, nameAr: tenants.nameAr }).from(tenants).where(eq(tenants.id, o.tenantId)).limit(1);
    const tenant = { slug: t?.slug ?? '', name: t?.nameAr ?? '' };
    const mirror = o.invoiceId ? await invoiceById(conn, o.invoiceId) : null;
    const payments = await conn.select().from(saasPayments).where(eq(saasPayments.orderId, o.id)).orderBy(desc(saasPayments.paymentDate), desc(saasPayments.id));
    const ev = await conn.execute(sql`
      select id, source, type, event_id as "eventId", received_at as "receivedAt", processed_at as "processedAt", signature_ok as "signatureOk", outcome
        from billing_events where order_ref = ${o.ref} order by received_at desc, id desc limit 200`);
    const events = (ev.rows as unknown as EventRowLike[]).map((e) => ({
      ...e, id: Number(e.id), receivedAt: new Date(e.receivedAt), processedAt: e.processedAt ? new Date(e.processedAt) : null,
    }));
    const ops = await conn.execute(sql`select * from billing_ops where order_id = ${o.id} order by id desc limit 100`);
    // Phase 10: the order's lines (the mirror's are its order's)
    const lines = await documentLines(conn, orderLineDoc(o));
    const [pc] = (await conn.execute(sql`select code from plans where id = ${o.planId}`)).rows as { code: string }[];
    return {
      order: { ...orderAdminDto(o, tenant, mirror?.number ?? null), lines, ...(pc ? { planCode: pc.code } : {}) },
      attempts: attemptEvents(events).slice(0, 100),
      invoice: mirror ? { ...invoiceAdminDto(mirror, tenant, { id: o.id, number: o.number }), lines } : null,
      payments: payments.map(paymentDto),
      events: events.slice(0, 100).map(eventDto),
      ops: ops.rows.map(rowOf).map(opDto),
      lateApplyBlockedBy: await lateApplyBlock(conn, o),
    };
  }

  async action(id: number, action: SaasAdminOrderAction, body: SaasAdminOrderActionRequest, adminId: number): Promise<SaasAdminOrderActionResponse> {
    const reason = body.reason?.trim();
    if (!reason) throw billingError('billing_reason_required');
    const actor = `admin:${adminId}`;
    const o = await orderById(platformDb(), id);
    if (!o) throw billingError('order_not_found');
    let queued = false;
    switch (action) {
      case 'resync':
        queued = await this.resync(o, reason);
        break;
      case 'cancel':
        queued = await this.cancel(o, reason, actor);
        break;
      case 'reset-payment':
        queued = await this.resetPayment(o, reason, adminId);
        break;
      case 'apply-late-payment':
        await this.applyLate(o, reason);
        break;
    }
    return { ...(await this.detail(id)), queued };
  }

  /** platform_audit + the subscription's timeline + billing_events, in `tx`. */
  private async audited(tx: PlatformConn, o: OrderRow, action: string, reason: string, extra: Record<string, unknown> = {}): Promise<void> {
    await consoleAudit(tx, `billing.order.${action}`, { orderId: o.id, number: o.number, reason, ...extra }, o.tenantId);
    const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, o.subscriptionId)).limit(1);
    if (sub) {
      await writeEvent(tx, sub, {
        kind: 'admin_override', from: sub.state, to: sub.state, actor: consoleAdminActor(), reason, details: { action: `order.${action}`, orderId: o.id, number: o.number, ...extra },
      });
    }
    await recordEvent(tx, { source: 'admin', type: action, environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: 'requested' });
  }

  private async resync(o: OrderRow, reason: string): Promise<boolean> {
    const ids = await runInPlatformTx(async (tx) => {
      await this.audited(tx, o, 'resync', reason);
      const dead = await tx.execute(sql`
        update billing_ops set state = 'pending', attempts = 0, next_attempt_at = now(), lease_until = null, lock_token = null, updated_at = now()
         where order_id = ${o.id} and state = 'dead' and kind <> 'pull_order' and environment = ${currentBillingEnv()} returning id`);
      if (o.state !== 'draft' && o.state !== 'failed' && o.environment === currentBillingEnv()) {
        await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, source: 'admin' });
      }
      const pulls = await tx.execute(sql`select id from billing_ops where order_id = ${o.id} and kind = 'pull_order' and state = 'pending'`);
      return [...(dead.rows as { id: number }[]), ...(pulls.rows as { id: number }[])].map((r) => Number(r.id));
    }, platformDb());
    if (ids.length) await this.worker.runNow(ids, RUN_NOW_MS);
    return ids.length > 0;
  }

  private async cancel(o: OrderRow, reason: string, actor: string): Promise<boolean> {
    const v = await runInPlatformTx(async (tx) => {
      const r = await this.issuer.void(o.id, 'admin', actor, tx);
      if (r === 'queued') await this.audited(tx, o, 'cancel', reason);
      return r;
    }, platformDb());
    if (v === 'paid' || v === 'already_void') throw billingError('order_state_conflict', { state: v });
    if (v === 'payment_pending') throw billingError('payment_in_progress');
    const ids = await opIds(sql`order_id = ${o.id} and kind = 'cancel_order' and state in ('pending', 'in_doubt')`);
    if (ids.length) await this.worker.runNow(ids, RUN_NOW_MS);
    return ids.length > 0;
  }

  /** reset_payment of the live attempt (B2's reset, run from the console): the n-th of the order, run now. */
  private async resetPayment(o: OrderRow, reason: string, adminId: number): Promise<boolean> {
    if (o.environment !== currentBillingEnv() || (o.state !== 'awaiting_payment' && o.state !== 'pending')) throw billingError('order_state_conflict', { state: o.state });
    if (!o.attempt) throw billingError('order_state_conflict', { why: 'no_attempt' });
    const opId = await runInPlatformTx(async (tx) => {
      const locked = await lockOrder(tx, o.id);
      if (!locked || (locked.state !== 'awaiting_payment' && locked.state !== 'pending')) throw billingError('order_state_conflict');
      const r = await tx.execute(sql`select id, state from billing_ops where order_id = ${o.id} and kind = 'reset_payment' order by id desc`);
      const list = r.rows as { id: number; state: string }[];
      const unfinished = list.find((x) => x.state === 'pending' || x.state === 'in_flight' || x.state === 'in_doubt');
      await this.audited(tx, locked, 'reset-payment', reason);
      if (unfinished) return Number(unfinished.id);
      const key = resetPaymentOpKey(o.environment, o.ref, list.length + 1);
      const { row } = await ensureOp(tx, {
        kind: 'reset_payment', environment: o.environment, subjectRef: o.ref, opKey: key, tenantId: o.tenantId, orderId: o.id,
        params: { idempotency_key: key, ecms_order_ref: o.ref },
      });
      await recordEvent(tx, { source: 'admin', type: 'reset_requested', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `admin:${adminId}` });
      return row.id;
    }, platformDb());
    const [op] = await this.worker.runNow([opId], RESET_NOW_MS);
    if (op?.state === 'failed') throw saasError('billing_unavailable', { why: op.lastError === 'provider_error' ? 'provider_refused' : 'reset_failed' });
    return !op || op.state !== 'done';
  }

  /** «تطبيق دفعة متأخرة» (see the file comment): in one transaction under the subscription → order locks. */
  private async applyLate(o: OrderRow, reason: string): Promise<void> {
    await runInPlatformTx(async (tx) => {
      const locked = await lockOrder(tx, o.id);
      if (!locked) throw billingError('order_not_found');
      const block = await lateApplyBlock(tx, locked);
      if (block) throw billingError('order_state_conflict', { why: block });
      const mirror = (await invoiceById(tx, locked.invoiceId!))!;
      const now = new Date();
      const moved = await tx.execute(sql`
        update billing_orders set state = 'paid', paid_at = coalesce(paid_at, ${now}), reconcile_status = 'fixed', updated_at = now()
         where id = ${locked.id} and state in ('cancelled', 'expired') and paid_after_void returning id`);
      if (!moved.rowCount) throw billingError('order_state_conflict');
      await tx.execute(sql`update billing_invoices set reconcile_status = 'fixed', updated_at = now() where id = ${mirror.id}`);
      await this.audited(tx, locked, 'apply-late-payment', reason, { invoiceId: mirror.id, invoice: mirror.number, amount: mirror.amountTotal, cancelReason: locked.cancelReason });
      const facts: PaidInvoiceFacts = {
        invoiceId: mirror.id, ref: locked.invoiceRef, tenantId: locked.tenantId, subscriptionId: locked.subscriptionId, kind: locked.kind,
        environment: locked.environment as OdooEnvironment, priceId: locked.priceId, period: locked.period, periodStart: locked.periodStart, periodEnd: locked.periodEnd,
        amountTotal: mirror.amountTotal ?? locked.expectedGross, paidAt: mirror.paidAt ?? now, orderId: locked.id, orderRef: locked.ref,
      };
      await this.sinks.require().onInvoicePaid(facts, tx);
    }, platformDb());
  }

  /**
   * «إصدار فاتورة» in cart mode: an ORDER of `kind` offered (SaasOrderIssuer.offer: the same refusals) and its
   * create_order sent now — the order's detail answered.
   */
  async issueOrder(tenantId: number, body: SaasAdminIssueInvoiceRequest, adminId: number, now: Date = new Date()): Promise<SaasAdminOrderActionResponse> {
    const reason = body.reason?.trim();
    if (!reason) throw billingError('billing_reason_required');
    const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    if (!sub) throw saasError('subscription_not_found');
    if (sub.billingMode === 'free') throw billingError('checkout_blocked', { blockedBy: 'founding' });
    const [price] = await platformDb().select().from(saasPlanPrices).where(sql`${saasPlanPrices.planId} = ${sub.planId} and ${saasPlanPrices.period} = ${body.period} and ${saasPlanPrices.active}`).limit(1);
    if (!price) throw billingError('checkout_blocked', { blockedBy: 'price_not_set' });
    const today = cairoToday(now);
    const ruled = checkoutPlan(sub, today);
    const periodStart = body.periodStart ?? (body.kind === 'reactivation' ? today : ruled.periodStart);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || periodStart < addDays(today, -366)) throw billingError('checkout_blocked', { blockedBy: 'period_start' });
    const r = await runInPlatformTx(async (tx) => {
      // Phase 10: a manual period bills the packs of the renewal the plan allows (a new period — initial, reactivation: none)
      const addons: Record<string, number> = {};
      if (body.kind === 'manual') {
        const plan = await planById(sub.planId, tx);
        const catalog = await addonCatalog(tx);
        for (const [code, q] of Object.entries(saasRenewalAddonQuantities(await addonStates(tx, sub.id)))) {
          const e = catalog.get(code);
          if (plan && e && e.addon.active && q > 0 && planAllowsAddon(plan, e.addon) && e.prices.some((p) => p.period === body.period)) addons[code] = q;
        }
      }
      let res;
      try {
        res = await this.issuer.offer({
          subscriptionId: sub.id, kind: body.kind, priceId: price.id, periodStart, periodEnd: saasPeriodEnd(periodStart, body.period),
          dueDate: dueDateFor(body.kind, periodStart, today), actor: `admin:${adminId}`, addons,
        }, tx);
      } catch (e) {
        if (e instanceof IssueError) throw billingError(e.code === 'details_required' ? 'details_required' : 'checkout_blocked', { why: e.code });
        throw e;
      }
      if (!res.ok) return { res, ops: [] as number[] };
      const o = (await lockOrder(tx, res.orderId))!;
      await consoleAudit(tx, 'billing.order.issue', { orderId: o.id, number: o.number, kind: body.kind, period: body.period, periodStart, reason }, tenantId);
      const ops = await this.issuer.ensureCreateOp(tx, o);
      return { res, ops };
    }, platformDb());
    if (!r.res.ok) {
      const x = r.res;
      if (x.reason === 'exists') throw billingError('checkout_blocked', { blockedBy: x.invoiceId ? 'invoice_open' : 'order_open', orderId: x.orderId ?? null, invoiceId: x.invoiceId ?? null });
      throw billingError('checkout_blocked', { blockedBy: x.reason === 'free_plan' ? 'founding' : x.reason === 'not_test_tenant' ? 'test_tenant_only' : x.reason });
    }
    if (r.ops.length) await this.worker.runNow(r.ops, RUN_NOW_MS);
    return { ...(await this.detail(r.res.orderId)), queued: true };
  }
}

/** Unfinished ops of the current environment matching `where`. */
async function opIds(where: SQL): Promise<number[]> {
  const r = await platformDb().execute(sql`select id from billing_ops where environment = ${currentBillingEnv()} and (${where}) order by id`);
  return (r.rows as { id: number }[]).map((x) => Number(x.id));
}
