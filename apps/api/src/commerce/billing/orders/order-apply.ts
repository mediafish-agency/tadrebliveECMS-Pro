/**
 * order-apply.ts — the ONLY place an order's state changes from what Odoo said (docs/ODOO-ECMS-API.md §22.4;
 * docs/CART-PAYMENTS-PLAN.md §B.3). Every function runs inside the caller's platform transaction with the subscription
 * row, then the order row, locked (lockOrder), and never calls Odoo. Its input is an `OdooOrder` — of a create_order /
 * init_payment / poll_payment / reset_payment / cancel_order reply, or of a pull (get_order / get_orders).
 *
 *  - applyOrderPulled()  refused unless the order belongs to the CURRENT environment (and, for `test` in a production
 *                        deployment, the center is in billing.testTenantIds). The Odoo mirror (id, state, amounts, the
 *                        current attempt — never card data, a phone or a display) is refreshed, then Odoo's state decides:
 *      paid, its invoice paid / in payment, booked → exactly once: the MIRROR billing_invoices row (ref = the order's
 *                        invoice ref, a fresh SUB- number taken now, Odoo's amounts and dates, `order_id`), its payments,
 *                        `UPDATE billing_orders SET state = 'paid' … WHERE state IN (draft, awaiting_payment, pending)`,
 *                        after asserting Odoo's invoice total == expected_gross (else billing_amount_mismatch, nothing
 *                        applied) and Σ payments ≥ total (a credit note never pays a period) — then
 *                        SubscriptionPaymentSink.onInvoicePaid({invoiceId: <mirror>, orderId, …}) in this transaction;
 *      paid after an ECMS void → the invoice is mirrored (reconcile `mismatch`), `paid_after_void`, a critical
 *                        `billing_reconcile paid_after_void:<number>` — never applied (a human decides);
 *      paid but its invoice missing / unpaid / not booked → `unbooked`: pulled again in 60 s, alerted after 30 min —
 *                        also an order Odoo still shows pending whose attempt is `done` with `booked: false` (O2: the
 *                        money is in, the booking failed or runs late; Odoo refuses another payment meanwhile);
 *      open / pending → awaiting_payment / pending (a draft becomes created here: the amount is checked);
 *      cancelled / expired → voided (onInvoiceVoided({invoiceId: null, orderId})), the reason ours when we asked;
 *      a state never goes backwards: ECMS paid while Odoo is not → a critical alert for a human.
 *  - applyOrderVoided()  a local void: a draft never sent, the ODOO_ENV switch, the mode switch.
 *  - markOrderFailed()   Odoo refused create_order for good.
 * Each records a billing_events row (order_ref + invoice_ref; no personal data). Alerts are raised with `tx`.
 *
 * Phase 10 (docs/ODOO-ECMS-API.md v1.4 §24.5): besides the totals, when Odoo's invoice carries `lines` the amount PER
 * PRODUCT must equal the order's lines of that product (an order of an earlier release: its one plan line) — else
 * `billing_amount_mismatch` (`at: lines`), never applied. The sink gets the order's stored lines (PaidInvoiceFacts.lines).
 * Review 2 (the mediafish review): the order's and the invoice's currency must be EGP (`at: currency`, never applied nor
 * offered); create_order's echoed lines must be ECMS's (product, quantity, unit) before the payment is offered (`at:
 * create`, the order marked and never payable); an order SENT with lines[] whose invoice comes back without lines is
 * never applied (`at: lines`, `missing`).
 */
import {
  ODOO_PAID_PAYMENT_STATES, SAAS_CURRENCY, SAAS_ORDER_LIMITS, round2, saasInvoiceNumber, toPiastres,
  type OdooInvoice, type OdooOrder, type OdooOrderAttempt, type SaasBillingEventSource, type SaasOrderAttempt, type SaasOrderCancelReason,
  type SaasOrderState,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { PlatformConn } from '../../../db/types.js';
import { raiseOpsAlert } from '../../../platform/ops-alerts.js';
import { mirrorPayments, recordEvent, type ApplyDeps } from '../apply.js';
import type { PaidInvoiceFacts, VoidedInvoiceFacts } from '../contracts.js';
import { currentBillingEnv, tenantAllowedIn } from '../deployment.js';
import { documentLines, storedLines, totalsByProduct } from '../lines.js';
import { enqueueOrderPull } from '../ops.js';
import { yearOf } from '../period.js';
import { attemptNoOfKey, attemptStale, orderById, type OrderRow } from './order-rows.js';

export type OrderApplyOutcome =
  /** paid now (the mirror written, the sink ran) */
  | 'applied'
  /** voided now (cancelled / expired) */
  | 'voided'
  /** the Odoo mirror or the live state changed */
  | 'updated'
  /** nothing new */
  | 'duplicate'
  | 'env_mismatch'
  | 'not_test_tenant'
  | 'ref_mismatch'
  | 'amount_mismatch'
  /** Odoo says paid, the money received is less than the total (a credit note settled the rest) */
  | 'credit_settled'
  /** Odoo has the money of an order ECMS voided: mirrored, never applied */
  | 'paid_after_void'
  /** Odoo says paid, its invoice is not (yet) booked / paid */
  | 'unbooked'
  /** Odoo is behind ECMS (ECMS paid / void, Odoo live): never applied backwards */
  | 'regressed'
  /**
   * an Odoo snapshot older than ECMS's final state (paid / voided in the last STALE_SNAPSHOT_MS): the result page's
   * poll_payment answered before the payment's pull and applied after it — ignored, the order pulled again later
   */
  | 'stale'
  /** a failed order is never pulled into another state */
  | 'failed_order';

export interface OrderApplyResult {
  outcome: OrderApplyOutcome;
  order: OrderRow;
}

export interface OrderApplyOptions {
  source: SaasBillingEventSource;
  /** the reason ECMS asked for (its cancel_order); else `odoo` / `expired` */
  reason?: SaasOrderCancelReason | null;
  /** the event type recorded (default `pull`) */
  eventType?: string;
  now?: Date;
}

const LIVE: readonly SaasOrderState[] = ['draft', 'awaiting_payment', 'pending'];
/**
 * How recent ECMS's final state (paid / voided) must be for a NON-final Odoo snapshot to be taken as older than it: two
 * readers of one order (the owner's poll and the doorbell's pull, the cancel's reply…) wait for the same order lock, so
 * the one answered first may be applied last. Past this window a non-final Odoo state is a real regression (alerted).
 */
export const STALE_SNAPSHOT_MS = 120_000;
const isLive = (s: SaasOrderState): boolean => LIVE.includes(s);
const isVoid = (s: SaasOrderState): boolean => s === 'cancelled' || s === 'expired' || s === 'failed';
const sameMoney = (a: number | null | undefined, b: number | null | undefined): boolean => a != null && b != null && round2(a) === round2(b);

/**
 * Odoo's current attempt merged into ECMS's: the same key → Odoo's state (ECMS keeps its own number and start); an
 * older Odoo attempt while ECMS started a newer one → ECMS's stays while it is `starting` and fresh (Odoo has not seen
 * it yet). Once ECMS's newer attempt ended without Odoo (settled locally: refused before Odoo claimed its key — 409
 * payment_in_progress —, or a stale `starting` whose init_payment never landed) Odoo's current attempt wins when it is
 * still running or its money is in (draft / pending / done): that is the one Fawry may still be paid on, and hiding it
 * would let the owner start attempt after attempt that Odoo refuses. Otherwise ECMS's stays (a stale `starting` one
 * settled `error: unknown`). Only the allowlisted keys — never card data, a phone or a display (CHECK
 * billing_orders_attempt_chk).
 */
export function mergeAttempt(ours: SaasOrderAttempt | null, theirs: OdooOrderAttempt | null, now: number): SaasOrderAttempt | null {
  const settledStale = (a: SaasOrderAttempt): SaasOrderAttempt => (attemptStale(a, now) ? { ...a, state: 'error', error: 'unknown' } : a);
  if (!theirs) return ours ? settledStale(ours) : null;
  const n = attemptNoOfKey(theirs.attempt_key);
  const mapped: SaasOrderAttempt = {
    key: theirs.attempt_key, n: n ?? ours?.n ?? 0, method: theirs.method, state: theirs.state, reference: theirs.reference, expires_at: theirs.expires_at,
    error: theirs.error, token_id: theirs.token_id,
    started_at: ours && ours.key === theirs.attempt_key ? ours.started_at : theirs.started_at,
  };
  if (!ours || ours.key === theirs.attempt_key) return mapped;
  if (n !== null && ours.n > n) {
    const inFlight = ours.state === 'starting' && !attemptStale(ours, now);
    const odooRunning = theirs.state === 'draft' || theirs.state === 'pending' || theirs.state === 'done';
    return !inFlight && odooRunning ? mapped : settledStale(ours);
  }
  return mapped;
}

/** The facts of a voided order for the sink. */
const voidedFacts = (o: OrderRow, reason: SaasOrderCancelReason): VoidedInvoiceFacts => ({
  invoiceId: null, ref: o.ref, tenantId: o.tenantId, subscriptionId: o.subscriptionId, kind: o.kind, reason, orderId: o.id,
});

/**
 * The mirror `billing_invoices` row of a paid order (written once: unique per order; ref = the order's invoice ref, a
 * fresh SUB- number of the invoice's year, directly `paid`, Odoo's amounts and dates). An existing mirror is refreshed.
 */
async function mirrorInvoice(tx: PlatformConn, o: OrderRow, inv: OdooInvoice, reconcile: 'ok' | 'fixed' | 'mismatch' | null, now: Date): Promise<{ id: number; number: string; created: boolean }> {
  const found = await tx.execute(sql`select id, number from billing_invoices where order_id = ${o.id} or ref = ${o.invoiceRef}::uuid order by id limit 1`);
  const row = found.rows[0] as { id: number; number: string } | undefined;
  const dueDate = inv.due_date < inv.invoice_date ? inv.invoice_date : inv.due_date;
  if (row) {
    await tx.execute(sql`
      update billing_invoices set odoo_move_id = ${inv.move_id > 0 ? inv.move_id : null}, odoo_name = ${inv.name || null}, odoo_state = ${inv.state},
        odoo_payment_state = ${inv.payment_state}, amount_total = ${inv.amount_total}, amount_untaxed = ${inv.amount_untaxed}, amount_tax = ${inv.amount_tax},
        amount_residual = ${inv.amount_residual}, overpaid_amount = ${inv.overpaid_amount}, pdf_url = coalesce(${inv.pdf_url}, pdf_url), last_pulled_at = ${now},
        order_id = coalesce(order_id, ${o.id}), updated_at = now()
      where id = ${row.id}`);
    return { id: Number(row.id), number: row.number, created: false };
  }
  const seq = await tx.execute(sql`select nextval('billing_invoice_no_seq')::int as n`);
  const number = saasInvoiceNumber(yearOf(inv.invoice_date), Number((seq.rows[0] as { n: number }).n));
  const ins = await tx.execute(sql`
    insert into billing_invoices (ref, number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross, currency,
      state, environment, invoice_date, due_date, odoo_move_id, odoo_name, odoo_state, odoo_payment_state, amount_total, amount_untaxed, amount_tax,
      amount_residual, overpaid_amount, pdf_url, paid_at, last_pulled_at, reconcile_status, created_by, order_id)
    values (${o.invoiceRef}::uuid, ${number}, ${o.tenantId}, ${o.subscriptionId}, ${o.kind}, ${o.planId}, ${o.priceId}, ${o.period}, ${o.periodStart}::date,
      ${o.periodEnd}::date, ${o.expectedGross}, 'EGP', 'paid', ${o.environment}, ${inv.invoice_date}::date, ${dueDate}::date, ${inv.move_id > 0 ? inv.move_id : null},
      ${inv.name || null}, ${inv.state}, ${inv.payment_state}, ${inv.amount_total}, ${inv.amount_untaxed}, ${inv.amount_tax}, ${inv.amount_residual},
      ${inv.overpaid_amount}, ${inv.pdf_url}, ${now}, ${now}, ${reconcile}, ${o.createdBy}, ${o.id})
    returning id`);
  return { id: Number((ins.rows[0] as { id: number }).id), number, created: true };
}

/** Apply an Odoo order object (see the file comment). `o` must be locked (lockOrder). */
export async function applyOrderPulled(tx: PlatformConn, o: OrderRow, odoo: OdooOrder, deps: ApplyDeps, opt: OrderApplyOptions): Promise<OrderApplyResult> {
  const env = currentBillingEnv();
  const now = opt.now ?? new Date();
  const done = async (outcome: OrderApplyOutcome): Promise<OrderApplyResult> => {
    await recordEvent(tx, { source: opt.source, type: opt.eventType ?? 'pull', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome });
    return { outcome, order: (await orderById(tx, o.id)) ?? o };
  };

  // 1. isolation
  if (o.environment !== env) return done('env_mismatch');
  if (odoo.ecms_order_ref !== o.ref || odoo.ecms_invoice_ref !== o.invoiceRef) return done('ref_mismatch');
  if (odoo.environment !== o.environment) {
    await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `environment_mismatch:${o.number}`, details: { ecms: o.environment, odoo: odoo.environment } }, tx);
    return done('env_mismatch');
  }
  if (!(await tenantAllowedIn(o.environment, o.tenantId, tx))) return done('not_test_tenant');
  if (o.state === 'failed') return done('failed_order');

  // 1b. a snapshot older than ECMS's final state: Odoo's paid / cancelled / expired are final (and always applied), so
  //     only a live Odoo state can predate a final ECMS one — ignored (nothing of it written), the order pulled again;
  //     the nightly reconciliation compares fresh answers only, and a later pull past the window alerts a real regression
  const odooFinal = odoo.state === 'paid' || odoo.state === 'cancelled' || odoo.state === 'expired';
  const finalAt = o.state === 'paid' ? o.paidAt : o.state === 'cancelled' || o.state === 'expired' ? o.updatedAt : null;
  if (!odooFinal && finalAt && opt.source !== 'reconcile' && now.getTime() - finalAt.getTime() < STALE_SNAPSHOT_MS) {
    await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, delaySec: Math.ceil(STALE_SNAPSHOT_MS / 1000), source: 'poll' });
    return done('stale');
  }

  // 2. the mirror (never the state): Odoo's id, state, amounts and the merged attempt
  const attempt = mergeAttempt(o.attempt, odoo.attempt, now.getTime());
  const before = JSON.stringify([o.odooState, o.attempt]);
  await tx.execute(sql`
    update billing_orders set odoo_order_id = ${odoo.order_id > 0 ? odoo.order_id : null}, odoo_state = ${odoo.state}, amount_total = ${odoo.price_gross},
      amount_untaxed = ${odoo.amount_untaxed}, amount_tax = ${odoo.amount_tax}, method = coalesce(${attempt?.method ?? odoo.method}, method),
      attempt = ${attempt ? JSON.stringify(attempt) : null}::jsonb, attempt_no = greatest(attempt_no, ${attempt?.n ?? 0}), last_pulled_at = ${now}, updated_at = now()
    where id = ${o.id}`);
  const changed = before !== JSON.stringify([odoo.state, attempt]);
  const updated = (): Promise<OrderApplyResult> => done(changed ? 'updated' : 'duplicate');

  // the order's own amounts (Odoo refuses a total its tax computes differently; ECMS asserts it again)
  const amountOk = sameMoney(odoo.price_gross, o.expectedGross) && sameMoney(round2(odoo.amount_untaxed + odoo.amount_tax), o.expectedGross);
  const mismatch = async (at: string, extra: Record<string, unknown> = {}): Promise<OrderApplyResult> => {
    await tx.execute(sql`update billing_orders set reconcile_status = 'mismatch', updated_at = now() where id = ${o.id}`);
    await raiseOpsAlert({
      kind: 'billing_amount_mismatch', severity: 'critical', subject: o.number,
      details: { expectedGross: o.expectedGross, priceGross: odoo.price_gross, environment: o.environment, at, ...extra },
    }, tx);
    return done('amount_mismatch');
  };

  // 3. Odoo's state decides
  if (odoo.state === 'paid') {
    const inv = odoo.invoice;
    const booked = !!inv && (ODOO_PAID_PAYMENT_STATES as readonly string[]).includes(inv.payment_state) && odoo.attempt?.booked !== false;
    if (o.state === 'paid') {
      if (inv && o.invoiceId) {
        await mirrorInvoice(tx, o, inv, null, now);
        await mirrorPayments(tx, o.invoiceId, inv, o.id);
        if (inv.overpaid_amount > 0) {
          await raiseOpsAlert({ kind: 'billing_overpaid', severity: 'critical', subject: o.number, details: { overpaid: inv.overpaid_amount, environment: o.environment } }, tx);
        }
      }
      return updated();
    }
    // mediafish review: money booked in another currency than EGP is never applied, whatever the figures say
    if (isLive(o.state) && (odoo.currency !== SAAS_CURRENCY || (inv && inv.currency !== SAAS_CURRENCY))) {
      return mismatch('currency', { currency: inv && inv.currency !== SAAS_CURRENCY ? inv.currency : odoo.currency });
    }
    // a booking whose total drifted (Odoo books it anyway, booking_error): never applied, whatever its payment state
    if (isLive(o.state) && (odoo.booking_error === 'amount_mismatch' || (inv && !sameMoney(inv.amount_total, o.expectedGross)))) {
      return mismatch('paid', { invoiceTotal: inv?.amount_total ?? null, bookingError: odoo.booking_error });
    }
    if (!booked || !inv) {
      // Odoo has the money but has not booked it yet (F9: its post-processing runs late; the cron retries): look again
      if (isLive(o.state) || isVoid(o.state)) {
        await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, delaySec: SAAS_ORDER_LIMITS.unbookedRetrySec, source: 'poll' });
        const since = odoo.paid_at ? Date.parse(odoo.paid_at) : o.payStartedAt?.getTime() ?? now.getTime();
        if (now.getTime() - since > SAAS_ORDER_LIMITS.unbookedAlertMin * 60_000) {
          await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `unbooked:${o.number}`, details: { odooState: odoo.state, paymentState: inv?.payment_state ?? null, booked: odoo.attempt?.booked ?? null } }, tx);
        }
      }
      return done('unbooked');
    }
    if (odoo.paid_after_cancel && isLive(o.state)) {
      // Odoo cancelled / expired the order (the accountant, its expiry cron) and the money came afterwards — while ECMS,
      // which never heard of the close, still has it live: like a payment after an ECMS void it is never applied (v1.2
      // §16.2: a human decides). The order is voided here first, then mirrored below.
      const v = await voidLocked(tx, o, 'cancelled', 'odoo', deps, { source: opt.source, eventType: opt.eventType });
      o = v.order;
    }
    if (isVoid(o.state)) {
      // money for an order ECMS voided: mirrored for the books, never applied — a human decides (refund it, or apply it from the console)
      const m = await mirrorInvoice(tx, o, inv, 'mismatch', now);
      await mirrorPayments(tx, m.id, inv, o.id);
      await tx.execute(sql`update billing_orders set paid_after_void = true, invoice_id = coalesce(invoice_id, ${m.id}), reconcile_status = 'mismatch', updated_at = now() where id = ${o.id}`);
      await raiseOpsAlert({
        kind: 'billing_reconcile', severity: 'critical', subject: `paid_after_void:${o.number}`,
        details: { ecmsState: o.state, cancelReason: o.cancelReason, invoice: m.number, amount: inv.amount_total, paidAfterCancel: odoo.paid_after_cancel, environment: o.environment },
      }, tx);
      return done('paid_after_void');
    }
    // live: the amount and the money, then exactly once
    if (odoo.booking_error === 'amount_mismatch' || !amountOk || !sameMoney(inv.amount_total, o.expectedGross)) {
      return mismatch('paid', { invoiceTotal: inv.amount_total, bookingError: odoo.booking_error });
    }
    const lines = await invoiceLinesMismatch(tx, o, inv);
    if (lines) return mismatch('lines', { invoiceTotal: inv.amount_total, ...lines });
    const received = round2(inv.payments.reduce((sum, p) => sum + (Number.isFinite(p.amount) ? p.amount : 0), 0));
    if (received < round2(inv.amount_total)) {
      await tx.execute(sql`update billing_orders set reconcile_status = 'mismatch', updated_at = now() where id = ${o.id}`);
      await raiseOpsAlert({
        kind: 'billing_reconcile', severity: 'critical', subject: `order_paid_ecms_open:${o.number}`,
        details: { why: 'settled_by_credit_note', received, amountTotal: inv.amount_total, environment: o.environment },
      }, tx);
      return done('credit_settled');
    }
    const sink = deps.sink.require();
    const m = await mirrorInvoice(tx, o, inv, opt.source === 'reconcile' ? 'fixed' : null, now);
    await mirrorPayments(tx, m.id, inv, o.id);
    const r = await tx.execute(sql`
      update billing_orders set state = 'paid', invoice_id = ${m.id}, paid_at = ${now},
        reconcile_status = case when ${opt.source} = 'reconcile' then 'fixed' else reconcile_status end, updated_at = now()
      where id = ${o.id} and state in ('draft', 'awaiting_payment', 'pending') and environment = ${env}
      returning id`);
    // the order is locked: another writer cannot have moved it — a miss here is a bug, never a second payment
    if (!r.rowCount) throw new Error(`order ${o.id}: the paid update matched no row`);
    if (inv.overpaid_amount > 0) {
      await raiseOpsAlert({ kind: 'billing_overpaid', severity: 'critical', subject: o.number, details: { overpaid: inv.overpaid_amount, environment: o.environment } }, tx);
    }
    const facts: PaidInvoiceFacts = {
      invoiceId: m.id, ref: o.invoiceRef, tenantId: o.tenantId, subscriptionId: o.subscriptionId, kind: o.kind, environment: o.environment, priceId: o.priceId,
      period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, amountTotal: inv.amount_total, paidAt: now, orderId: o.id, orderRef: o.ref,
      lines: await storedLines(tx, { orderId: o.id }),
    };
    await sink.onInvoicePaid(facts, tx);
    return done('applied');
  }

  if (odoo.state === 'cancelled' || odoo.state === 'expired') {
    if (isLive(o.state)) {
      const target: 'cancelled' | 'expired' = odoo.state === 'expired' ? 'expired' : 'cancelled';
      const reason: SaasOrderCancelReason = opt.reason ?? (target === 'expired' ? 'expired' : 'odoo');
      return voidLocked(tx, o, target, reason, deps, { source: opt.source, eventType: opt.eventType });
    }
    if (o.state === 'paid') {
      await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `ecms_paid_odoo_unpaid:${o.number}`, details: { odooState: odoo.state } }, tx);
      return done('regressed');
    }
    return updated();
  }

  // open / pending — the money of the current attempt may be in already, its booking pending (O2): «paid, booking pending»
  if (odoo.attempt?.state === 'done' && odoo.attempt.booked === false && (isLive(o.state) || isVoid(o.state))) {
    if (isLive(o.state)) {
      await tx.execute(sql`update billing_orders set state = 'pending', updated_at = now() where id = ${o.id} and state in ('draft', 'awaiting_payment')`);
    }
    await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, delaySec: SAAS_ORDER_LIMITS.unbookedRetrySec, source: 'poll' });
    const since = o.payStartedAt?.getTime() ?? Date.parse(odoo.attempt.started_at);
    if (Number.isFinite(since) && now.getTime() - since > SAAS_ORDER_LIMITS.unbookedAlertMin * 60_000) {
      await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `unbooked:${o.number}`, details: { odooState: odoo.state, booked: false } }, tx);
    }
    return done('unbooked');
  }
  if (o.state === 'paid') {
    await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `ecms_paid_odoo_unpaid:${o.number}`, details: { odooState: odoo.state } }, tx);
    return done('regressed');
  }
  if (isVoid(o.state)) {
    // ECMS voided it (locally) while Odoo keeps it payable: never re-opened by ECMS; the void sweep / a human cancels it in Odoo
    await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'warning', subject: `odoo_open_ecms_void:${o.number}`, details: { ecmsState: o.state, odooState: odoo.state } }, tx);
    return done('regressed');
  }
  if (o.state === 'draft') {
    // created in Odoo with another total, in another currency than EGP, or with other lines than ECMS sent (mediafish
    // review: the echo of create_order is checked BEFORE the payment is offered): never payable — marked and alerted
    const echo = amountOk && odoo.currency === SAAS_CURRENCY ? await echoedLinesMismatch(tx, o, odoo) : null;
    if (!amountOk || odoo.currency !== SAAS_CURRENCY || echo) {
      await tx.execute(sql`update billing_orders set state = 'awaiting_payment', updated_at = now() where id = ${o.id} and state = 'draft'`);
      if (odoo.currency !== SAAS_CURRENCY) return mismatch('currency', { currency: odoo.currency });
      return mismatch('create', echo ?? {});
    }
  }
  const target: SaasOrderState = odoo.state === 'open' ? 'awaiting_payment' : 'pending';
  const moved = await tx.execute(sql`update billing_orders set state = ${target}, updated_at = now()
    where id = ${o.id} and state in ('draft', 'awaiting_payment', 'pending') and state <> ${target} returning id`);
  return moved.rowCount ? done('updated') : updated();
}

/** The order's create_order went out with `lines[]` (v1.4): its op's params say so (a v1.3 one carries `product_code`). */
async function sentWithLines(tx: PlatformConn, orderId: number): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from billing_ops where order_id = ${orderId} and kind = 'create_order' and jsonb_typeof(params->'lines') = 'array' limit 1`);
  return r.rows.length > 0;
}

/** The lines ECMS decided for an order (stored; an order of an earlier release: its one legacy plan line). */
const ordersLines = (tx: PlatformConn, o: OrderRow) => documentLines(tx, {
  orderId: o.id, planId: o.planId, priceId: o.priceId, period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, expectedGross: o.expectedGross,
});

/**
 * §24.5's per-product check of a paid order's invoice (null = it fits; else the details of `billing_amount_mismatch`
 * at `lines`): the money per ECMS product code (the invoice line's own `product_code`, never Odoo's product — production
 * books every line on the environment's one «Invoice Product») equals the order's lines of that product — an accountant's
 * extra line, a drifted pack line… never applied. Review #8: lines sent but unreadable are never «no lines». Review 2: an
 * order SENT with lines[] whose invoice comes back without lines cannot be checked → refused too (`missing`). An order of
 * an earlier release (no lines of its own) booked on a product without its ECMS code (`product_code` "") is checked on
 * its total only. Shared by the pull (applyOrderPulled) and the console's «تطبيق دفعة متأخرة».
 */
export async function invoiceLinesMismatch(tx: PlatformConn, o: OrderRow, inv: OdooInvoice): Promise<Record<string, unknown> | null> {
  if (inv.lines_malformed) return { malformed: true };
  if (!inv.lines) return (await sentWithLines(tx, o.id)) ? { missing: true } : null;
  if (inv.lines.every((l) => l.product_code === '') && !(await storedLines(tx, { orderId: o.id })).length) return null;
  const want = totalsByProduct(await ordersLines(tx, o));
  const got = new Map<string, number>();
  for (const l of inv.lines) got.set(l.product_code, (got.get(l.product_code) ?? 0) + toPiastres(l.amount_total));
  const same = want.size === got.size && [...want].every(([code, p]) => got.get(code) === p);
  if (same) return null;
  return { products: [...new Set([...want.keys(), ...got.keys()])].map((code) => ({ code, expected: (want.get(code) ?? 0) / 100, invoiced: (got.get(code) ?? 0) / 100 })) };
}

/**
 * mediafish review: the order's lines as create_order's answer echoes them (v1.4 §24.3) against ECMS's own — per
 * product, the quantity and the unit price of each line (null = the same). An order sent with lines[] whose answer has
 * none cannot be checked → a mismatch too; a v1.3 answer of a v1.3 request has none and is checked on its total only.
 */
async function echoedLinesMismatch(tx: PlatformConn, o: OrderRow, odoo: OdooOrder): Promise<Record<string, unknown> | null> {
  if (!odoo.lines) return (await sentWithLines(tx, o.id)) ? { lines: 'missing' } : null;
  const ours = await ordersLines(tx, o);
  const key = (quantity: number, unit: number) => `${quantity}×${toPiastres(unit)}`;
  const group = (rows: { code: string; quantity: number; unit: number }[]) => {
    const m = new Map<string, string[]>();
    for (const r of rows) m.set(r.code, [...(m.get(r.code) ?? []), key(r.quantity, r.unit)].sort());
    return m;
  };
  const want = group(ours.map((l) => ({ code: l.productCode, quantity: l.quantity, unit: l.unitGross })));
  const got = group(odoo.lines.map((l) => ({ code: l.product_code, quantity: l.quantity, unit: l.price_unit_gross })));
  const codes = [...new Set([...want.keys(), ...got.keys()])];
  const off = codes.filter((c) => (want.get(c) ?? []).join(',') !== (got.get(c) ?? []).join(','));
  if (!off.length) return null;
  return { lines: off.map((c) => ({ product_code: c, expected: want.get(c) ?? [], echoed: got.get(c) ?? [] })) };
}

export interface OrderVoidOptions {
  source: SaasBillingEventSource;
  eventType?: string;
  /** a void that never reached Odoo (a draft, the environment switch): the environment check is skipped */
  local?: boolean;
}

/** Void a live order (cancelled / expired). `o` must be locked. */
export async function applyOrderVoided(
  tx: PlatformConn, o: OrderRow, target: 'cancelled' | 'expired', reason: SaasOrderCancelReason, deps: ApplyDeps, opt: OrderVoidOptions,
): Promise<OrderApplyResult> {
  if (!opt.local && o.environment !== currentBillingEnv()) {
    await recordEvent(tx, { source: opt.source, type: opt.eventType ?? 'void', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: 'env_mismatch' });
    return { outcome: 'env_mismatch', order: o };
  }
  return voidLocked(tx, o, target, reason, deps, opt);
}

async function voidLocked(
  tx: PlatformConn, o: OrderRow, target: 'cancelled' | 'expired', reason: SaasOrderCancelReason, deps: ApplyDeps, opt: OrderVoidOptions,
): Promise<OrderApplyResult> {
  const r = await tx.execute(sql`
    update billing_orders set state = ${target}, cancel_reason = ${reason}, updated_at = now()
    where id = ${o.id} and state in ('draft', 'awaiting_payment', 'pending') returning id`);
  const outcome: OrderApplyOutcome = r.rowCount ? 'voided' : 'duplicate';
  await recordEvent(tx, { source: opt.source, type: opt.eventType ?? 'void', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `${outcome}:${reason}` });
  const after = (await orderById(tx, o.id)) ?? o;
  if (!r.rowCount) return { outcome, order: after };
  const sink = deps.sink.optional();
  if (sink) await sink.onInvoiceVoided(voidedFacts(o, reason), tx);
  return { outcome, order: after };
}

/** Odoo refused create_order for good: the order is `failed` (never offered, never retried) + a critical alert. */
export async function markOrderFailed(tx: PlatformConn, o: OrderRow, error: string): Promise<void> {
  const r = await tx.execute(sql`update billing_orders set state = 'failed', updated_at = now() where id = ${o.id} and state = 'draft' returning id`);
  await recordEvent(tx, { source: 'admin', type: 'create_order', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `failed:${error}` });
  if (r.rowCount) {
    await raiseOpsAlert({ kind: 'billing_invoice_failed', severity: 'critical', subject: o.number, details: { error, environment: o.environment, order: true } }, tx);
  }
}
