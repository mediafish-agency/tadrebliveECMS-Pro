/**
 * The console's invoice detail and actions (API.platform.billing.invoice / invoiceAction / issue; docs/SAAS-DESIGN.md
 * §4.6, §5.6). Lists are the read-only engine models `saas-invoice` / `saas-payment`; `id` is the ENGINE id. Every
 * action needs a reason and is audited twice — platform_audit (`billing.invoice.<action>`, inside the transaction
 * that queued it) and the subscription's timeline (`admin_override`, `details.action`) — then its Odoo call runs now
 * (bounded; it keeps running in the worker when Odoo is slow):
 *   resync            «مزامنة»: ops that gave up (`dead`) run again under their keys, then a pull — never a failed op
 *                     (a definitive refusal) and never a new key;
 *   cancel            issuer.void(…, 'admin'): paid → 409, a pending payment → 409 payment_pending;
 *   credit            credit_invoice (the n-th of the invoice; `amount` gross ≤ 2 decimals ≤ the total, default all that
 *                     is not credited yet); on an OPEN invoice with money received (billing_payments) at most the
 *                     residual, and the residual by default (R1-F7: more would settle it with the money and the credit
 *                     note together — apply.ts never extends for that either); on a paid invoice the refund stays
 *                     manual (billing_refund_manual);
 *   refresh-link      refresh_pay_link → stored, never answered (the console never sees a token);
 *   cancel-reference  cancel_pending_reference;
 *   close-missing     «إغلاق محليًا»: a live invoice (pending / open) of the CURRENT environment that Odoo no longer has
 *                     (deleted by hand there) is closed in ECMS only — never one Odoo may still have. First a
 *                     get_invoice made NOW (outside any transaction) must answer exactly `404 invoice_not_found`, from
 *                     the invoice's environment, not a dry run, while none of the invoice's writes is in flight; anything
 *                     else (Odoo has it, Odoo unreachable or not configured, another error, a non-live invoice) is
 *                     refused with 409 invoice_close_refused (`details.why`, SAAS_CLOSE_MISSING_REFUSALS) and nothing
 *                     changes. Then ONE transaction, under the subscription → invoice lock and the invoice's op rows
 *                     locked (the worker claims with SKIP LOCKED, so nothing of it can be sent meanwhile), re-checks that
 *                     neither the invoice nor its writes moved since Odoo was asked (else `changed` / `busy`), withdraws
 *                     every unfinished op of the invoice (pending / in doubt / failed / dead → failed, last_error
 *                     `missing_in_odoo`, the old state and error kept in `result`: no worker, «مزامنة» or void sweep ever
 *                     sends them again), voids it through apply.ts applyVoided (the confirmed-void path: cancelled,
 *                     cancel_reason `missing_in_odoo`, the billing event `close_missing`, onInvoiceVoided — the
 *                     lifecycle forgets its offer exactly as after a void), resolves the open `billing_reconcile` alert
 *                     `missing_in_odoo:<number>` (acked by the admin) and writes platform_audit
 *                     `billing.invoice_close_missing` (the reason, the admin, the withdrawn ops and resolved alerts) and the
 *                     subscription's timeline. Nothing is sent to Odoo. A repeat on an invoice already closed this way
 *                     (a double click) answers its detail and writes nothing.
 * issue: an admin issues an invoice (founding → paid after set-founding false, a reactivation, a manual one) through
 * the same issuer (and the same refusals: free plan, test allowlist, billing off).
 *
 * Cart payments (B4; docs/CART-PAYMENTS-PLAN.md §B.7): in cart mode `issue` offers an ORDER instead
 * (console-orders.service.ts issueOrder — no invoice exists before the payment). A MIRROR invoice (written paid when an
 * order was paid; `order_id` set) has no pay link and no reference of its own: refresh-link and cancel-reference are
 * refused for it (`invoice_state_conflict`, why `order_mirror`) and the detail names its order.
 */
import { Injectable } from '@nestjs/common';
import {
  addDays, cairoToday, round2,
  type OdooEnvironment, type SaasAdminInvoiceAction, type SaasAdminInvoiceActionRequest, type SaasAdminInvoiceActionResponse, type SaasAdminIssueInvoiceRequest,
  type SaasCloseMissingRefusal, type SaasInvoiceAdminDetail,
} from '@ecms/shared';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import { currentUser, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasPayments, saasSubscriptions, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { consoleAudit } from '../../platform/admin-actions/console-audit.js';
import { saasError } from '../common/messages.js';
import { OdooTransportError, type OdooCallResult } from '../odoo/odoo-client.js';
import { OdooService } from '../odoo/odoo.service.js';
import { writeEvent } from '../subscriptions/subscriptions.service.js';
import { applyVoided, invoiceById, lockInvoice, recordEvent, type InvoiceRow } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import { cancelPendingReference } from './center-billing.service.js';
import { ConsoleOrdersService, consoleBlock, consoleIssueChoice, consoleIssueFits } from './console-orders.service.js';
import { currentBillingEnv } from './deployment.js';
import { eventDto, invoiceAdminDto, opDto, paymentDto, type EventRowLike } from './dto.js';
import { documentLines, invoiceLineDoc } from './lines.js';
import { billingError } from './errors.js';
import { IssueError, SaasInvoiceIssuerService } from './issuer.js';
import { creditInvoiceOpKey } from './keys.js';
import { ensureOp, enqueuePull, rowOf } from './ops.js';
import { checkoutPlan, dueDateFor, saasPeriodEnd } from './period.js';
import { productCodeOf } from './products.js';
import { SinkResolver } from './sink.js';
import { getSetting } from '../settings/platform-settings.js';
import type { SaasAdminIssueResponse } from '@ecms/shared';

const RUN_NOW_MS = 20_000;
const PULL_NOW_MS = 8_000;

@Injectable()
export class ConsoleBillingService {
  constructor(
    private readonly worker: BillingWorker,
    private readonly issuer: SaasInvoiceIssuerService,
    private readonly odoo: OdooService,
    private readonly orders: ConsoleOrdersService,
    private readonly sinks: SinkResolver,
  ) {}

  async detail(id: number, conn: PlatformConn = platformDb()): Promise<SaasInvoiceAdminDetail> {
    const inv = await invoiceById(conn, id);
    if (!inv) throw billingError('invoice_not_found');
    const [t] = await conn.select({ slug: tenants.slug, nameAr: tenants.nameAr }).from(tenants).where(eq(tenants.id, inv.tenantId)).limit(1);
    const payments = await conn.select().from(saasPayments).where(eq(saasPayments.invoiceId, inv.id)).orderBy(desc(saasPayments.paymentDate), desc(saasPayments.id));
    const ev = await conn.execute(sql`
      select id, source, type, event_id as "eventId", received_at as "receivedAt", processed_at as "processedAt", signature_ok as "signatureOk", outcome
        from billing_events where invoice_ref = ${inv.ref} order by received_at desc, id desc limit 100`);
    const ops = await conn.execute(sql`select * from billing_ops where invoice_id = ${inv.id} order by id desc limit 100`);
    return {
      // Phase 10: its lines (a mirror: its order's; an invoice of an earlier release: its one plan line)
      invoice: { ...invoiceAdminDto(inv, { slug: t?.slug ?? '', name: t?.nameAr ?? '' }, await mirrorOrderOf(conn, inv.id)), lines: await documentLines(conn, invoiceLineDoc(inv)) },
      payments: payments.map(paymentDto),
      events: (ev.rows as unknown as EventRowLike[]).map((e) => eventDto({
        ...e, id: Number(e.id), receivedAt: new Date(e.receivedAt), processedAt: e.processedAt ? new Date(e.processedAt) : null,
      })),
      ops: ops.rows.map(rowOf).map(opDto),
    };
  }

  async action(id: number, action: SaasAdminInvoiceAction, body: SaasAdminInvoiceActionRequest, adminId: number): Promise<SaasAdminInvoiceActionResponse> {
    const reason = body.reason?.trim();
    if (!reason) throw billingError('billing_reason_required');
    const actor = `admin:${adminId}`;
    const inv = await invoiceById(platformDb(), id);
    if (!inv) throw billingError('invoice_not_found');
    // a mirror of a paid order: no pay link and no reference of its own (cart payments)
    if ((action === 'refresh-link' || action === 'cancel-reference') && (await mirrorOrderOf(platformDb(), inv.id))) {
      throw billingError('invoice_state_conflict', { why: 'order_mirror' });
    }
    let queued = false;
    switch (action) {
      case 'resync':
        queued = await this.resync(inv, reason);
        break;
      case 'cancel':
        queued = await this.cancel(inv, reason, actor);
        break;
      case 'credit':
        queued = await this.credit(inv, reason, body.amount ?? null);
        break;
      case 'refresh-link':
        await this.audited(inv, action, reason);
        await this.refreshLink(inv);
        break;
      case 'cancel-reference':
        await this.audited(inv, action, reason);
        await cancelPendingReference(this.worker, inv, actor);
        queued = true;
        break;
      case 'close-missing':
        await this.closeMissing(inv, reason, adminId);
        break;
    }
    return { ...(await this.detail(id)), queued };
  }

  /** platform_audit + the subscription's timeline, in `tx` (or its own transaction). */
  private async audited(inv: InvoiceRow, action: string, reason: string, extra: Record<string, unknown> = {}, tx?: PlatformConn): Promise<void> {
    const run = async (t: PlatformConn) => {
      await consoleAudit(t, `billing.invoice.${action}`, { invoiceId: inv.id, number: inv.number, reason, ...extra }, inv.tenantId);
      const [sub] = await t.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, inv.subscriptionId)).limit(1);
      if (sub) {
        const admin = consoleAdminActor();
        await writeEvent(t, sub, { kind: 'admin_override', from: sub.state, to: sub.state, actor: admin, reason, details: { action: `invoice.${action}`, invoiceId: inv.id, number: inv.number, ...extra } });
      }
      await recordEvent(t, { source: 'admin', type: action, environment: inv.environment, invoiceRef: inv.ref, outcome: 'requested' });
    };
    if (tx) await run(tx);
    else await runInPlatformTx(run, platformDb());
  }

  private async resync(inv: InvoiceRow, reason: string): Promise<boolean> {
    const ids = await runInPlatformTx(async (tx) => {
      await this.audited(inv, 'resync', reason, {}, tx);
      const dead = await tx.execute(sql`
        update billing_ops set state = 'pending', attempts = 0, next_attempt_at = now(), lease_until = null, lock_token = null, updated_at = now()
         where invoice_id = ${inv.id} and state = 'dead' and kind <> 'pull_invoice' and environment = ${currentBillingEnv()} returning id`);
      if (inv.state !== 'pending' && inv.state !== 'failed' && inv.environment === currentBillingEnv()) {
        await enqueuePull(tx, { environment: inv.environment, ref: inv.ref, invoiceId: inv.id, tenantId: inv.tenantId, source: 'admin' });
      }
      const pulls = await tx.execute(sql`select id from billing_ops where invoice_id = ${inv.id} and kind = 'pull_invoice' and state = 'pending'`);
      return [...(dead.rows as { id: number }[]), ...(pulls.rows as { id: number }[])].map((r) => Number(r.id));
    }, platformDb());
    if (ids.length) await this.worker.runNow(ids, RUN_NOW_MS);
    return ids.length > 0;
  }

  private async cancel(inv: InvoiceRow, reason: string, actor: string): Promise<boolean> {
    const v = await runInPlatformTx(async (tx) => {
      const r = await this.issuer.void(inv.id, 'admin', actor, tx);
      if (r === 'queued') await this.audited(inv, 'cancel', reason, {}, tx);
      return r;
    }, platformDb());
    if (v === 'paid' || v === 'already_void') throw billingError('invoice_state_conflict', { state: v });
    if (v === 'payment_pending') throw billingError('payment_pending');
    const ids = await opIds(sql`invoice_id = ${inv.id} and kind = 'cancel_invoice' and state in ('pending', 'in_doubt')`);
    if (ids.length) await this.worker.runNow(ids, RUN_NOW_MS);
    return true;
  }

  private async credit(inv: InvoiceRow, reason: string, amount: number | null): Promise<boolean> {
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6 || amount > inv.expectedGross)) {
      throw billingError('credit_amount_invalid');
    }
    if (inv.environment !== currentBillingEnv() || (inv.state !== 'open' && inv.state !== 'paid')) throw billingError('invoice_state_conflict', { state: inv.state });
    // the cap needs Odoo's latest payments (a partial payment rings no doorbell): pull the open invoice first, bounded
    // (Odoo down → the mirror as it is; apply.ts's money check stays the safety net)
    if (inv.state === 'open') await this.pullNow(inv);
    const opId = await runInPlatformTx(async (tx) => {
      const locked = await lockInvoice(tx, inv.id);
      if (!locked || (locked.state !== 'open' && locked.state !== 'paid')) throw billingError('invoice_state_conflict');
      const cap = locked.state === 'open' ? await creditCap(tx, locked) : null;
      if (cap !== null) {
        if (cap <= 0 || (amount !== null && amount > cap)) throw billingError('credit_amount_invalid', { max: Math.max(0, cap), why: 'money_received' });
        amount ??= cap;
      }
      const n = await tx.execute(sql`select count(*)::int as n from billing_ops where invoice_id = ${inv.id} and kind = 'credit_invoice'`);
      const key = creditInvoiceOpKey(inv.environment, inv.ref, Number((n.rows[0] as { n: number }).n) + 1);
      const { row } = await ensureOp(tx, {
        kind: 'credit_invoice', environment: inv.environment, subjectRef: inv.ref, opKey: key, tenantId: inv.tenantId, invoiceId: inv.id,
        params: { idempotency_key: key, ecms_invoice_ref: inv.ref, ...(amount !== null ? { amount } : {}), reason: reason.slice(0, 128) },
      });
      await this.audited(locked, 'credit', reason, { amount }, tx);
      return row.id;
    }, platformDb());
    await this.worker.runNow([opId], RUN_NOW_MS);
    return true;
  }

  /** «إغلاق محليًا» (see the file comment). Nothing is sent to Odoo but the one get_invoice that proves it is gone. */
  private async closeMissing(inv: InvoiceRow, reason: string, adminId: number): Promise<void> {
    if (closedAsMissing(inv)) return; // a repeat: the detail as it is
    if (inv.state !== 'pending' && inv.state !== 'open') throw closeRefused('not_live', { state: inv.state });
    if (inv.environment !== currentBillingEnv()) throw closeRefused('environment');
    const seen = await writesOf(platformDb(), inv.id);
    if (seen.busy) throw closeRefused('busy');
    const client = await this.odoo.client(platformDb());
    if (!client) throw closeRefused('unreachable');
    if (client.environment !== inv.environment) throw closeRefused('environment');
    let res: OdooCallResult<unknown>;
    try {
      res = await this.odoo.billingSlot(() => client.getInvoice(inv.ref));
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      throw closeRefused('unreachable');
    }
    const verdict = closeMissingVerdict(res, inv.environment);
    if (verdict !== 'missing') throw closeRefused(verdict);

    await runInPlatformTx(async (tx) => {
      const locked = await lockInvoice(tx, inv.id);
      if (!locked) throw billingError('invoice_not_found');
      if (closedAsMissing(locked)) return; // the twin request (a double click) closed it meanwhile
      if (locked.state !== 'pending' && locked.state !== 'open') throw closeRefused('changed', { state: locked.state });
      // the op rows locked: the worker claims with SKIP LOCKED, so none of them can be sent until this commits
      const now = await writesOf(tx, inv.id, true);
      if (now.busy) throw closeRefused('busy');
      if (now.key !== seen.key) throw closeRefused('changed');
      const w = await tx.execute(sql`
        update billing_ops set state = 'failed', last_error = 'missing_in_odoo',
          result = coalesce(result, '{}'::jsonb) || jsonb_build_object('withdrawn', 'missing_in_odoo', 'state', state, 'error', last_error),
          lease_until = null, lock_token = null, updated_at = now()
         where invoice_id = ${inv.id} and state in ('pending', 'in_doubt', 'failed', 'dead')
         returning id, kind`);
      const withdrawn = (w.rows as { id: number; kind: string }[]).map((r) => ({ id: Number(r.id), kind: r.kind })).sort((a, b) => a.id - b.id);
      const v = await applyVoided(tx, locked, 'cancelled', 'missing_in_odoo', { sink: this.sinks }, { source: 'admin', eventType: 'close_missing', local: true });
      if (v.outcome !== 'voided') throw closeRefused('changed');
      const a = await tx.execute(sql`
        update ops_alerts set acked_at = now(), acked_by = ${adminId}
         where kind = 'billing_reconcile' and subject = ${`missing_in_odoo:${inv.number}`} and acked_at is null returning id`);
      const resolvedAlerts = (a.rows as { id: number }[]).map((r) => Number(r.id));
      const extra = { from: locked.state, odoo: { code: 404, error: 'invoice_not_found' }, withdrawnOps: withdrawn, resolvedAlerts };
      await consoleAudit(tx, 'billing.invoice_close_missing', { invoiceId: inv.id, number: inv.number, reason, ...extra }, inv.tenantId);
      const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, inv.subscriptionId)).limit(1);
      if (sub) {
        await writeEvent(tx, sub, {
          kind: 'admin_override', from: sub.state, to: sub.state, actor: consoleAdminActor(), reason,
          details: { action: 'invoice.close_missing', invoiceId: inv.id, number: inv.number, ...extra },
        });
      }
    }, platformDb());
  }

  /** A pull of the invoice now (queued, then run within PULL_NOW_MS). */
  private async pullNow(inv: InvoiceRow): Promise<void> {
    const ids = await runInPlatformTx(async (tx) => {
      await enqueuePull(tx, { environment: inv.environment, ref: inv.ref, invoiceId: inv.id, tenantId: inv.tenantId, source: 'admin' });
      const r = await tx.execute(sql`select id from billing_ops where invoice_id = ${inv.id} and kind = 'pull_invoice' and state = 'pending'`);
      return (r.rows as { id: number }[]).map((x) => Number(x.id));
    }, platformDb());
    if (ids.length) await this.worker.runNow(ids, PULL_NOW_MS);
  }

  private async refreshLink(inv: InvoiceRow): Promise<void> {
    if (inv.state !== 'open' || inv.environment !== currentBillingEnv()) throw billingError('invoice_state_conflict', { state: inv.state });
    const client = await this.odoo.client(platformDb());
    if (!client) throw saasError('billing_unavailable');
    let r;
    try {
      r = await this.odoo.billingSlot(() => client.refreshPayLink(inv.ref));
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      throw saasError('billing_unavailable');
    }
    if (r.outcome.kind === 'error') {
      await runInPlatformTx((tx) => enqueuePull(tx, { environment: inv.environment, ref: inv.ref, invoiceId: inv.id, tenantId: inv.tenantId, source: 'admin' }), platformDb());
      this.worker.wake();
      throw billingError('invoice_state_conflict', { odoo: r.outcome.error });
    }
    await platformDb().execute(sql`update billing_invoices set pay_url = ${r.data!.pay_url}, updated_at = now() where id = ${inv.id} and state = 'open'`);
  }

  /** POST API.platform.billing.issue(tenantId): an invoice in invoice mode, an ORDER in cart mode (SaasAdminIssueResponse). */
  async issue(tenantId: number, body: SaasAdminIssueInvoiceRequest, adminId: number, now: Date = new Date()): Promise<SaasAdminIssueResponse> {
    const reason = body.reason?.trim();
    if (!reason) throw billingError('billing_reason_required');
    if ((await getSetting('billing', platformDb())).mode === 'cart') return this.orders.issueOrder(tenantId, body, adminId, now);
    const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    if (!sub) throw saasError('subscription_not_found');
    // §4.2 rule 5: never invoiced (the issuer refuses it too; said first so the console shows why)
    if (sub.billingMode === 'free') throw billingError('checkout_blocked', { blockedBy: 'founding' });
    // review 2: the renewal's plan, as the cart mode's issue takes it (invoice mode bills no pack: one plan line)
    const { price } = await consoleIssueChoice(platformDb(), sub, body.period);
    const today = cairoToday(now);
    const ruled = checkoutPlan(sub, today);
    const periodStart = body.periodStart ?? (body.kind === 'reactivation' ? today : ruled.periodStart);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || periodStart < addDays(today, -366)) throw billingError('checkout_blocked', { blockedBy: 'period_start' });
    consoleIssueFits(sub, saasPeriodEnd(periodStart, body.period));
    const r = await runInPlatformTx(async (tx) => {
      let res;
      try {
        res = await this.issuer.issue({
          subscriptionId: sub.id, kind: body.kind, priceId: price.id, periodStart, periodEnd: saasPeriodEnd(periodStart, body.period), invoiceDate: today,
          dueDate: dueDateFor(body.kind, periodStart, today), actor: `admin:${adminId}`,
        }, tx);
      } catch (e) {
        if (e instanceof IssueError) throw billingError(e.code === 'details_required' ? 'details_required' : 'checkout_blocked', { why: e.code });
        throw e;
      }
      if (res.ok) {
        const inv = (await invoiceById(tx, res.invoiceId))!;
        await consoleAudit(tx, 'billing.invoice.issue', { invoiceId: inv.id, number: inv.number, kind: body.kind, period: body.period, periodStart, reason }, tenantId);
      }
      return res;
    }, platformDb());
    if (!r.ok) {
      if (r.reason === 'exists') throw billingError('checkout_blocked', { blockedBy: 'invoice_open', invoiceId: r.invoiceId ?? null });
      // re-review N4: the issuer's reasons in the console's words (SAAS_CHECKOUT_BLOCKS; `addon_refused` has its own label)
      throw billingError('checkout_blocked', { blockedBy: consoleBlock(r.reason) });
    }
    const ids = await opIds(sql`state in ('pending', 'in_doubt') and ((kind = 'upsert_customer' and tenant_id = ${tenantId})
      or (kind = 'upsert_product' and subject_ref = ${productCodeOf(price)}) or (kind = 'create_invoice' and invoice_id = ${r.invoiceId}))`);
    await this.worker.runNow(ids, RUN_NOW_MS);
    return { ...(await this.detail(r.invoiceId)), queued: true };
  }
}

/**
 * The most a credit note may take on an OPEN invoice, or null when nothing caps it below Odoo's own rule: once money was
 * received (the mirrored payments), the residual (Odoo's mirror, else the total less the money) — R1-F7.
 */
export async function creditCap(conn: PlatformConn, inv: InvoiceRow): Promise<number | null> {
  const r = await conn.execute(sql`select coalesce(sum(amount), 0)::float8 as received from billing_payments where invoice_id = ${inv.id}`);
  const received = round2(Number((r.rows[0] as { received: number }).received));
  if (received <= 0) return null;
  return round2(inv.amountResidual ?? Math.max(0, (inv.amountTotal ?? inv.expectedGross) - received));
}

/** The order a MIRROR invoice was written for (cart payments), or null for an invoice-mode invoice. */
export async function mirrorOrderOf(conn: PlatformConn, invoiceId: number): Promise<{ id: number; number: string } | null> {
  const r = await conn.execute(sql`select o.id, o.number from billing_invoices i join billing_orders o on o.id = i.order_id where i.id = ${invoiceId}`);
  const row = r.rows[0] as { id: number; number: string } | undefined;
  return row ? { id: Number(row.id), number: row.number } : null;
}

/** Closed by «إغلاق محليًا» already (a repeat answers the detail and writes nothing). */
const closedAsMissing = (inv: Pick<InvoiceRow, 'state' | 'cancelReason'>): boolean => inv.state === 'cancelled' && inv.cancelReason === 'missing_in_odoo';

/** 409 invoice_close_refused: one fixed text, `why` (SAAS_CLOSE_MISSING_REFUSALS); nothing changed. */
const closeRefused = (why: SaasCloseMissingRefusal, extra: Record<string, unknown> = {}) => billingError('invoice_close_refused', { why, ...extra });

/**
 * What a get_invoice answer proves for «إغلاق محليًا» (pure; exported for the unit specs): `missing` only for exactly
 * `404 invoice_not_found` from the invoice's environment and not a dry run (a dry run answers 404 for everything);
 * otherwise why it proves nothing.
 */
export function closeMissingVerdict(
  r: Pick<OdooCallResult<unknown>, 'outcome' | 'dryRun' | 'environment'>, environment: OdooEnvironment,
): 'missing' | Extract<SaasCloseMissingRefusal, 'dry_run' | 'environment' | 'in_odoo' | 'odoo_error'> {
  if (r.dryRun) return 'dry_run';
  if (r.environment !== environment) return 'environment';
  if (r.outcome.kind === 'ok') return 'in_odoo';
  return r.outcome.code === 404 && r.outcome.error === 'invoice_not_found' ? 'missing' : 'odoo_error';
}

/**
 * The invoice's state and its WRITE ops (every kind but pull_invoice: only a write may create, cancel or credit it in
 * Odoo) as one comparable key, and whether one of them is being sent right now (`in_flight`). `lock`: FOR UPDATE on the
 * invoice's op rows (pulls included) — inside the closing transaction.
 */
async function writesOf(conn: PlatformConn, invoiceId: number, lock = false): Promise<{ key: string; busy: boolean }> {
  const inv = await conn.execute(sql`select state, updated_at::text as at from billing_invoices where id = ${invoiceId}`);
  const ops = await conn.execute(sql`select id, kind, state, attempts, updated_at::text as at from billing_ops
    where invoice_id = ${invoiceId} order by id ${lock ? sql`for update` : sql``}`);
  const writes = (ops.rows as { id: number; kind: string; state: string; attempts: number; at: string }[]).filter((o) => o.kind !== 'pull_invoice');
  return {
    key: JSON.stringify([inv.rows[0] ?? null, writes.map((o) => [Number(o.id), o.kind, o.state, Number(o.attempts), o.at])]),
    busy: writes.some((o) => o.state === 'in_flight'),
  };
}

/** The console admin of the request as a subscription actor. */
const consoleAdminActor = (): `admin:${number}` => `admin:${currentUser().id}`;

/** Unfinished ops of the current environment matching `where`, customer → product → the rest. */
async function opIds(where: SQL): Promise<number[]> {
  const r = await platformDb().execute(sql`
    select id from billing_ops where environment = ${currentBillingEnv()} and (${where})
     order by case kind when 'upsert_customer' then 0 when 'upsert_product' then 1 else 2 end, id`);
  return (r.rows as { id: number }[]).map((x) => Number(x.id));
}
