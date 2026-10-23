/**
 * The `billing.mode` switch (cart payments, B4; docs/CART-PAYMENTS-PLAN.md §B.5, §F rollback), run by the `billing`
 * settings PUT (platform/settings/billing-rule.ts registerBillingModeSwitch; SaasBillingModule registers this at init —
 * without it a mode change is refused: fail closed). Two halves, never a transaction across an Odoo call:
 *
 *  precheck() — BEFORE the settings transaction (it calls Odoo):
 *    invoice → cart   the readiness checklist must have `cart_api` and `cart_methods` green (BillingReadinessService:
 *                     get_config.cart — B2 computes them); an open invoice with a live Pay-at-Fawry reference refuses it;
 *    cart → invoice   an order with a live payment attempt (a reference not expired, a recent starting / pending attempt,
 *                     the money in and its booking pending) refuses it — unless `force`; Phase 10: a subscription with
 *                     packs in force, pending or chosen for its renewal refuses it ALWAYS (`addons`, with the count):
 *                     invoice mode bills one plan line, so its renewal could not bill them.
 *  apply() — INSIDE the settings transaction (row-locked; it only stores rows and ops, the worker calls Odoo after the
 *  commit), every check again under the subscription → invoice / order locks:
 *    invoice → cart   every pending / open invoice of the current environment voided with `mode_switch`
 *                     (SaasInvoiceIssuer.void: one never sent is voided locally, else cancel_invoice — Odoo decides);
 *    cart → invoice   every live order voided with `mode_switch` (SaasOrderIssuer.void: a draft cancelled locally, a
 *                     created one through cancel_order — Fawry first; a payment that races it is still applied, a paid
 *                     answer is applied by order-apply.ts); `force` sends cancel_order for an order whose attempt is
 *                     live too (Odoo polls Fawry, cancels the reference, answers paid_not_cancelled when the money won).
 *  The sink forgets the voided offers (onInvoiceVoided) and re-offers a renewal in the new mode (kicks.renew). Audited
 *  in platform_audit `billing.mode_switch` with the summary (no personal data).
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SAAS_MODE_SWITCH_ERROR, type SaasBillingMode, type SaasModeSwitchRefusal, type SaasModeSwitchSummary } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { apiError } from '../../core/http/errors.js';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';
import { consoleAudit } from '../../platform/admin-actions/console-audit.js';
import { registerBillingModeSwitch } from '../../platform/settings/billing-rule.js';
import { invoicesWhere, recordEvent } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import { currentBillingEnv } from './deployment.js';
import { activePending } from './dto.js';
import { SaasInvoiceIssuerService } from './issuer.js';
import { ensureOp, requeueOp } from './ops.js';
import { SaasOrderIssuerService } from './orders/order-issuer.js';
import { cancelOrderOpKey } from './orders/order-keys.js';
import { lockOrder, orderPaymentInProgress, ordersWhere, type OrderRow } from './orders/order-rows.js';
import { BillingReadinessService } from './readiness.js';
import { afterCommit } from '../../modules/notifications/bus.js';

const REFUSAL_TEXT: Record<SaasModeSwitchRefusal, { ar: string; en: string }> = {
  cart_not_ready: {
    ar: 'لا يمكن تفعيل الدفع عبر سلة mediafish قبل جاهزية واجهة السلة وطرق الدفع في «جاهزية الفوترة»',
    en: 'Cart payments cannot be switched on before the cart API and its payment methods are ready',
  },
  reference_live: {
    ar: 'توجد أرقام مرجعية لفوري لم تنتهِ صلاحيتها على فواتير مفتوحة. انتظر سدادها أو انتهاءها ثم أعد المحاولة.',
    en: 'Open invoices still have live Fawry references. Wait until they are paid or expire, then try again.',
  },
  attempt_live: {
    ar: 'توجد عمليات دفع قيد التحقق على طلبات قائمة. انتظر نتيجتها، أو أكّد التبديل مع إلغاء هذه العمليات.',
    en: 'Payments are being checked on live orders. Wait for their result, or confirm the switch and cancel them.',
  },
  addons: {
    ar: 'لا يمكن التبديل إلى «الدفع بالفاتورة» الآن: لدى بعض المراكز مساحة تعلّم إضافية سارية أو مختارة للتجديد، والفاتورة لا تشمل إلا الباقة.',
    en: 'Switching to invoice payments is not possible now: some centers have extra learning storage in force or chosen for their renewal, and an invoice bills the plan only.',
  },
};

/** Subscriptions with packs in force, pending or chosen for the next renewal (cart → invoice is refused while any). */
async function subscriptionsWithPacks(conn: PlatformConn): Promise<number> {
  const r = await conn.execute(sql`select count(distinct subscription_id)::int as n from subscription_addons
    where quantity > 0 or coalesce(pending_quantity, 0) > 0 or coalesce(next_quantity, 0) > 0`);
  return Number((r.rows[0] as { n: number }).n);
}

/** 422 mode_switch_refused with `details.why` (+ `failed` readiness items, or a `count`). */
export const modeSwitchRefused = (why: SaasModeSwitchRefusal, extra: Record<string, unknown> = {}) =>
  apiError(422, SAAS_MODE_SWITCH_ERROR, REFUSAL_TEXT[why], { why, ...extra });

/** The open invoices whose Pay-at-Fawry reference has not expired (the current environment). */
async function liveReferences(conn: PlatformConn, now: number): Promise<number> {
  const open = await invoicesWhere(conn, sql`environment = ${currentBillingEnv()} and state = 'open' and pending_reference is not null`, 10_000);
  return open.filter((i) => activePending(i, now)).length;
}

/** The live orders of the current environment with a payment under way (the lifecycle's rule, order-rows.ts). */
async function liveAttempts(conn: PlatformConn, now: number): Promise<OrderRow[]> {
  const live = await ordersWhere(conn, sql`environment = ${currentBillingEnv()} and state in ('awaiting_payment', 'pending') and attempt is not null`, 10_000);
  return live.filter((o) => orderPaymentInProgress(o, now) || o.attempt?.state === 'starting');
}

@Injectable()
export class ModeSwitch implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('BillingModeSwitch');

  constructor(
    private readonly readiness: BillingReadinessService,
    private readonly invoices: SaasInvoiceIssuerService,
    private readonly orders: SaasOrderIssuerService,
    private readonly worker: BillingWorker,
  ) {}

  onModuleInit(): void {
    registerBillingModeSwitch(this);
  }

  onModuleDestroy(): void {
    registerBillingModeSwitch(null);
  }

  /** Before the settings transaction (see the file comment): throws 422 mode_switch_refused. */
  async precheck(from: SaasBillingMode, to: SaasBillingMode, o: { force: boolean }, now: Date = new Date()): Promise<void> {
    if (from === to) return;
    if (to === 'cart') {
      const r = await this.readiness.check(now);
      const failed = r.items.filter((i) => (i.key === 'cart_api' || i.key === 'cart_methods') && !i.ok).map((i) => i.key);
      if (failed.length) throw modeSwitchRefused('cart_not_ready', { failed });
      const refs = await liveReferences(platformDb(), now.getTime());
      if (refs) throw modeSwitchRefused('reference_live', { count: refs });
      return;
    }
    const packs = await subscriptionsWithPacks(platformDb());
    if (packs) throw modeSwitchRefused('addons', { count: packs });
    if (!o.force) {
      const live = await liveAttempts(platformDb(), now.getTime());
      if (live.length) throw modeSwitchRefused('attempt_live', { count: live.length });
    }
  }

  /** Inside the settings transaction (see the file comment): the voids, re-checked under their locks. */
  async apply(tx: PlatformConn, from: SaasBillingMode, to: SaasBillingMode, o: { force: boolean; actor: string }, now: Date = new Date()): Promise<SaasModeSwitchSummary> {
    const summary: SaasModeSwitchSummary = { from, to, invoicesVoided: 0, ordersCancelled: 0, ordersQueued: 0, forced: o.force && to === 'invoice' };
    if (from === to) return summary;
    const env = currentBillingEnv();
    if (to === 'cart') {
      const refs = await liveReferences(tx, now.getTime());
      if (refs) throw modeSwitchRefused('reference_live', { count: refs });
      const open = await tx.execute(sql`select id from billing_invoices where environment = ${env} and state in ('pending', 'open') order by subscription_id, id`);
      for (const row of open.rows as { id: number }[]) {
        const r = await this.invoices.void(Number(row.id), 'mode_switch', o.actor, tx);
        if (r === 'payment_pending') throw modeSwitchRefused('reference_live', { count: 1 });
        if (r === 'queued') summary.invoicesVoided++;
      }
    } else {
      const packs = await subscriptionsWithPacks(tx);
      if (packs) throw modeSwitchRefused('addons', { count: packs });
      const live = await tx.execute(sql`select id from billing_orders where environment = ${env} and state in ('draft', 'awaiting_payment', 'pending') order by subscription_id, id`);
      let refused = 0;
      for (const row of live.rows as { id: number }[]) {
        const id = Number(row.id);
        const before = await lockOrder(tx, id);
        if (!before) continue;
        const inProgress = orderPaymentInProgress(before, now.getTime()) || before.attempt?.state === 'starting';
        if (inProgress && !o.force) {
          refused++;
          continue;
        }
        const r = await this.orders.void(id, 'mode_switch', o.actor, tx);
        if (r === 'payment_pending') {
          if (!o.force) {
            refused++;
            continue;
          }
          // forced: Odoo cancels at Fawry first and answers paid_not_cancelled when the money won (applied then)
          await this.forceCancel(tx, before, o.actor);
          summary.ordersQueued++;
          continue;
        }
        if (r !== 'queued') continue;
        const after = await lockOrder(tx, id);
        if (after && (after.state === 'cancelled' || after.state === 'expired')) summary.ordersCancelled++;
        else summary.ordersQueued++;
      }
      if (refused) throw modeSwitchRefused('attempt_live', { count: refused });
    }
    await consoleAudit(tx, 'billing.mode_switch', { ...summary });
    await recordEvent(tx, {
      source: 'admin', type: 'mode_switch', environment: env, invoiceRef: null,
      outcome: `${from}->${to}:i${summary.invoicesVoided}:o${summary.ordersCancelled}+${summary.ordersQueued}${summary.forced ? ':forced' : ''}`,
    });
    afterCommit(() => this.worker.wake());
    this.log.warn({ msg: 'billing.mode switched', ...summary });
    return summary;
  }

  /**
   * cancel_order for an order whose attempt is live (the forced switch only): the same op SaasOrderIssuer.void queues
   * (its key and params), which refuses a live reference itself (`payment_pending`). A seam of B4's own: the order issuer
   * is B1's.
   */
  private async forceCancel(tx: PlatformConn, ord: OrderRow, actor: string): Promise<void> {
    const key = cancelOrderOpKey(ord.environment, ord.ref);
    const { row, created } = await ensureOp(tx, {
      kind: 'cancel_order', environment: ord.environment, subjectRef: ord.ref, opKey: key, tenantId: ord.tenantId, orderId: ord.id,
      params: { idempotency_key: key, ecms_order_ref: ord.ref, reason: 'mode_switch' },
    });
    if (!created && (row.state === 'failed' || row.state === 'dead')) await requeueOp(tx, row.id);
    await recordEvent(tx, { source: 'admin', type: 'void_requested', environment: ord.environment, invoiceRef: ord.invoiceRef, orderRef: ord.ref, outcome: `mode_switch:${actor.split(':')[0]}:forced` });
  }
}
