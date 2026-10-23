/**
 * apply.ts — the ONLY place an invoice's state changes from what Odoo said (docs/ODOO-ECMS-API.md v1.1 §15,
 * docs/SAAS-DESIGN.md §3.6 "apply.ts steps", §4.2 rule 2). Every function runs inside the caller's platform
 * transaction with the subscription row, then the invoice row, locked (lockInvoice: the lock order every billing
 * path uses, so a pull never deadlocks a renewal or a void), and never calls Odoo.
 *
 *  - applyCreated()  the create_invoice reply: pending → open with Odoo's number, totals and the pay link;
 *  - applyPulled()   a get_invoice / get_invoices object. Refused unless the invoice belongs to the CURRENT environment
 *                    (and, for `test` in a production deployment, the center is in billing.testTenantIds); the Odoo
 *                    mirror (move, states, amounts, payments, the pending reference, the PDF link) is refreshed; then the
 *                    ONE mapping saasInvoiceStateFromOdoo() decides:
 *                      paid      → `UPDATE … SET state = 'paid' WHERE id = $1 AND state = 'open' AND environment = $env`
 *                                  (exactly once), only when amount_total == expected_gross (else a critical
 *                                  billing_amount_mismatch alert and nothing is applied) and the MONEY received covers
 *                                  the total — Σ payments ≥ amount_total (R1-F7: Odoo also answers `paid` for an invoice
 *                                  settled partly by a credit note; that never grants a period by itself: a critical
 *                                  `odoo_paid_ecms_open` alert, reconcile_status `mismatch`, nothing applied) —, then the
 *                                  lifecycle through SubscriptionPaymentSink.onInvoicePaid in this transaction;
 *                      cancelled / credited → open → void (+ onInvoiceVoided); the reason is ours when we asked
 *                                  for it (cancel_invoice / credit_invoice), else `odoo` (the accountant);
 *                      open      → nothing moves. A state never goes backwards: ECMS paid but Odoo unpaid, or a payment
 *                                  on an invoice ECMS already voided, is a critical alert for a human;
 *  - applyVoided()   the cancel_invoice reply, the environment switch and a void of a never-sent invoice;
 *  - markFailed()    Odoo refused create_invoice for good (invoice_ref_conflict, invalid_return_url…).
 * Each one records a billing_events row (no personal data). Alerts are raised with `tx` (they commit with the change).
 */
import {
  round2, saasInvoiceStateFromOdoo,
  type OdooCreateInvoiceData, type OdooEnvironment, type OdooInvoice, type OdooPendingTransaction, type SaasBillingEventSource,
  type SaasInvoiceCancelReason,
} from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import { saasInvoices } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import type { PaidInvoiceFacts, VoidedInvoiceFacts } from './contracts.js';
import { currentBillingEnv, tenantAllowedIn } from './deployment.js';
import type { SinkResolver } from './sink.js';

export type InvoiceRow = typeof saasInvoices.$inferSelect;

export type ApplyOutcome =
  /** paid now (the sink ran) */
  | 'applied'
  /** voided now (cancelled / credited) */
  | 'voided'
  /** the Odoo mirror changed, the state did not */
  | 'updated'
  /** nothing new (a repeated doorbell, an already applied payment) */
  | 'duplicate'
  | 'env_mismatch'
  | 'not_test_tenant'
  | 'amount_mismatch'
  /** Odoo says paid, but the money received is less than the total (a credit note settled the rest): a human decides */
  | 'credit_settled'
  | 'ref_mismatch'
  /** Odoo has a payment on an invoice ECMS voided: a human decides (critical alert) */
  | 'paid_after_void'
  /** Odoo is behind ECMS (ECMS paid / void, Odoo open): never applied backwards (critical alert) */
  | 'regressed'
  /** a failed invoice is never pulled into another state */
  | 'failed_invoice'
  /** create_invoice answered for an invoice that is no longer pending (a replay after a local void) */
  | 'stale';

export interface ApplyResult {
  outcome: ApplyOutcome;
  invoice: InvoiceRow;
}

const invoiceCols = sql.raw(`id, ref, number, tenant_id as "tenantId", subscription_id as "subscriptionId", kind, plan_id as "planId",
  price_id as "priceId", period, period_start as "periodStart", period_end as "periodEnd", expected_gross::float8 as "expectedGross", currency,
  state, cancel_reason as "cancelReason", environment, invoice_date as "invoiceDate", due_date as "dueDate", odoo_move_id as "odooMoveId",
  odoo_name as "odooName", odoo_state as "odooState", odoo_payment_state as "odooPaymentState", amount_total::float8 as "amountTotal",
  amount_untaxed::float8 as "amountUntaxed", amount_tax::float8 as "amountTax", amount_residual::float8 as "amountResidual",
  overpaid_amount::float8 as "overpaidAmount", pay_url as "payUrl", pdf_url as "pdfUrl", pending_reference as "pendingReference",
  offered_at as "offeredAt", pay_clicked_at as "payClickedAt", paid_at as "paidAt", last_pulled_at as "lastPulledAt",
  reconcile_status as "reconcileStatus", created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt", order_id as "orderId"`);

/** A raw billing_invoices row (snake_case select with the aliases above) as the drizzle row type. */
function invoiceOf(raw: unknown): InvoiceRow {
  const r = raw as Record<string, unknown>;
  const d = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));
  const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return {
    ...(r as unknown as InvoiceRow),
    id: Number(r['id']), ref: String(r['ref']), tenantId: Number(r['tenantId']), subscriptionId: Number(r['subscriptionId']), planId: Number(r['planId']),
    priceId: Number(r['priceId']), periodStart: day(r['periodStart']), periodEnd: day(r['periodEnd']), invoiceDate: day(r['invoiceDate']),
    dueDate: day(r['dueDate']), expectedGross: Number(r['expectedGross']), odooMoveId: n(r['odooMoveId']), amountTotal: n(r['amountTotal']),
    amountUntaxed: n(r['amountUntaxed']), amountTax: n(r['amountTax']), amountResidual: n(r['amountResidual']), overpaidAmount: n(r['overpaidAmount']),
    offeredAt: d(r['offeredAt']), payClickedAt: d(r['payClickedAt']), paidAt: d(r['paidAt']), lastPulledAt: d(r['lastPulledAt']),
    createdAt: d(r['createdAt'])!, updatedAt: d(r['updatedAt'])!, orderId: n(r['orderId']),
  };
}

/** Read one invoice (no lock). */
export async function invoiceById(conn: PlatformConn, id: number): Promise<InvoiceRow | null> {
  const r = await conn.execute(sql`select ${invoiceCols} from billing_invoices where id = ${id}`);
  return r.rows[0] ? invoiceOf(r.rows[0]) : null;
}

/** Read one invoice by its uuid ref (no lock); null for anything that is not a lowercase uuid. */
export async function invoiceByRef(conn: PlatformConn, ref: string): Promise<InvoiceRow | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ref)) return null;
  const r = await conn.execute(sql`select ${invoiceCols} from billing_invoices where ref = ${ref}::uuid`);
  return r.rows[0] ? invoiceOf(r.rows[0]) : null;
}

/** Invoices matching a raw condition (reports, jobs), by id unless `order` says otherwise. */
export async function invoicesWhere(conn: PlatformConn, where: SQL, limit = 1000, order: SQL = sql`id`): Promise<InvoiceRow[]> {
  const r = await conn.execute(sql`select ${invoiceCols} from billing_invoices where ${where} order by ${order} limit ${limit}`);
  return r.rows.map(invoiceOf);
}

/**
 * Lock the invoice's subscription, then the invoice (FOR UPDATE, in this order — the order of every billing path and
 * of B3's lifecycle, which locks the subscription first), and return the invoice as locked.
 */
export async function lockInvoice(tx: PlatformConn, invoiceId: number): Promise<InvoiceRow | null> {
  const s = await tx.execute(sql`select subscription_id from billing_invoices where id = ${invoiceId}`);
  const sid = (s.rows[0] as { subscription_id?: number } | undefined)?.subscription_id;
  if (sid === undefined) return null;
  await tx.execute(sql`select id from subscriptions where id = ${sid} for update`);
  const r = await tx.execute(sql`select ${invoiceCols} from billing_invoices where id = ${invoiceId} for update`);
  return r.rows[0] ? invoiceOf(r.rows[0]) : null;
}

export interface EventInput {
  source: SaasBillingEventSource;
  type: string;
  environment: OdooEnvironment | null;
  invoiceRef: string | null;
  outcome: string | null;
  eventId?: string | null;
  occurredAt?: Date | null;
  signatureOk?: boolean | null;
  processed?: boolean;
  /** cart payments: the order of an order doorbell / pull (billing_events.order_ref) */
  orderRef?: string | null;
}

/** One billing_events row (no personal data). Returns false when `eventId` was already recorded (a duplicate doorbell). */
export async function recordEvent(tx: PlatformConn, e: EventInput): Promise<boolean> {
  const r = await tx.execute(sql`
    insert into billing_events (source, event_id, type, environment, invoice_ref, occurred_at, signature_ok, processed_at, outcome, order_ref)
    values (${e.source}, ${e.eventId ?? null}, ${e.type.slice(0, 64)}, ${e.environment}, ${e.invoiceRef}, ${e.occurredAt ?? null},
      ${e.signatureOk ?? null}, ${e.processed === false ? null : sql`now()`}, ${e.outcome ? e.outcome.slice(0, 120) : null}, ${e.orderRef ?? null})
    on conflict (event_id) do nothing`);
  return (r.rowCount ?? 0) > 0;
}

/** money equality at the currency precision */
const sameMoney = (a: number | null | undefined, b: number | null | undefined): boolean => a != null && b != null && round2(a) === round2(b);

/** The last pending transaction (the wire's {method, reference, expires_at}) or null. */
const pendingOf = (list: readonly OdooPendingTransaction[]): OdooPendingTransaction | null => {
  const last = list.at(-1);
  return last ? { method: last.method, reference: last.reference, expires_at: last.expires_at } : null;
};

export interface ApplyDeps {
  sink: Pick<SinkResolver, 'require' | 'optional'>;
}

export interface PulledOptions {
  source: SaasBillingEventSource;
  /** the reason ECMS asked for (a cancel / credit it requested); else `odoo` */
  reason?: SaasInvoiceCancelReason | null;
  /** the event type recorded (default `pull`) */
  eventType?: string;
  now?: Date;
}

/** Facts of the void for the sink. */
const voidedFacts = (inv: InvoiceRow, reason: SaasInvoiceCancelReason): VoidedInvoiceFacts => ({
  invoiceId: inv.id, ref: inv.ref, tenantId: inv.tenantId, subscriptionId: inv.subscriptionId, kind: inv.kind, reason,
});

/** Apply a pulled invoice object (see the file comment). `inv` must be locked (lockInvoice). */
export async function applyPulled(tx: PlatformConn, inv: InvoiceRow, odoo: OdooInvoice, deps: ApplyDeps, o: PulledOptions): Promise<ApplyResult> {
  const env = currentBillingEnv();
  const now = o.now ?? new Date();
  const done = async (outcome: ApplyOutcome, invoice: InvoiceRow = inv): Promise<ApplyResult> => {
    await recordEvent(tx, { source: o.source, type: o.eventType ?? 'pull', environment: inv.environment, invoiceRef: inv.ref, outcome });
    return { outcome, invoice };
  };

  // 1. isolation: the current environment only, Odoo's answer of the same environment and ref, the test allowlist
  if (inv.environment !== env) return done('env_mismatch');
  if (odoo.ecms_invoice_ref !== inv.ref) return done('ref_mismatch');
  if (odoo.environment !== inv.environment) {
    await raiseOpsAlert({ kind: 'billing_reconcile', severity: 'critical', subject: `environment_mismatch:${inv.number}`, details: { ecms: inv.environment, odoo: odoo.environment } }, tx);
    return done('env_mismatch');
  }
  if (!(await tenantAllowedIn(inv.environment, inv.tenantId, tx))) return done('not_test_tenant');
  if (inv.state === 'failed') return done('failed_invoice');
  // create_invoice is still unresolved (the worker defers pulls of a pending invoice): nothing to apply yet
  if (inv.state === 'pending') return done('stale');

  // 2. the Odoo mirror (never the state)
  const pending = pendingOf(odoo.pending_transactions);
  const before = JSON.stringify([inv.odooState, inv.odooPaymentState, inv.amountResidual, inv.pendingReference, inv.overpaidAmount]);
  await tx.execute(sql`
    update billing_invoices set
      odoo_move_id = ${odoo.move_id > 0 ? odoo.move_id : null}, odoo_name = ${odoo.name || null}, odoo_state = ${odoo.state},
      odoo_payment_state = ${odoo.payment_state}, amount_total = ${odoo.amount_total}, amount_untaxed = ${odoo.amount_untaxed},
      amount_tax = ${odoo.amount_tax}, amount_residual = ${odoo.amount_residual}, overpaid_amount = ${odoo.overpaid_amount},
      pdf_url = coalesce(${odoo.pdf_url}, pdf_url), pending_reference = ${pending ? JSON.stringify(pending) : null}::jsonb,
      last_pulled_at = ${now}, updated_at = now()
    where id = ${inv.id}`);
  await mirrorPayments(tx, inv.id, odoo);
  const mirrored: InvoiceRow = {
    ...inv, odooMoveId: odoo.move_id > 0 ? odoo.move_id : null, odooName: odoo.name || null, odooState: odoo.state, odooPaymentState: odoo.payment_state,
    amountTotal: odoo.amount_total, amountUntaxed: odoo.amount_untaxed, amountTax: odoo.amount_tax, amountResidual: odoo.amount_residual,
    overpaidAmount: odoo.overpaid_amount, pdfUrl: odoo.pdf_url ?? inv.pdfUrl, pendingReference: pending, lastPulledAt: now,
  };
  const changed = before !== JSON.stringify([odoo.state, odoo.payment_state, odoo.amount_residual, pending, odoo.overpaid_amount]);
  if (odoo.overpaid_amount > 0) {
    await raiseOpsAlert({ kind: 'billing_overpaid', severity: 'critical', subject: inv.number, details: { overpaid: odoo.overpaid_amount, environment: inv.environment } }, tx);
  }

  // 3. the one mapping
  const target = saasInvoiceStateFromOdoo(odoo);
  if (target === 'paid') {
    if (inv.state === 'paid') return done(changed ? 'updated' : 'duplicate', mirrored);
    if (inv.state === 'cancelled' || inv.state === 'credited') {
      await raiseOpsAlert({
        kind: 'billing_reconcile', severity: 'critical', subject: `odoo_paid_ecms_open:${inv.number}`,
        details: { ecmsState: inv.state, odooPaymentState: odoo.payment_state, fixed: false, why: 'paid_after_void' },
      }, tx);
      return done('paid_after_void', mirrored);
    }
    // inv.state === 'open'
    if (!sameMoney(odoo.amount_total, inv.expectedGross)) {
      await tx.execute(sql`update billing_invoices set reconcile_status = 'mismatch', updated_at = now() where id = ${inv.id}`);
      await raiseOpsAlert({
        kind: 'billing_amount_mismatch', severity: 'critical', subject: inv.number,
        details: { expectedGross: inv.expectedGross, amountTotal: odoo.amount_total, environment: inv.environment, at: 'paid' },
      }, tx);
      return done('amount_mismatch', { ...mirrored, reconcileStatus: 'mismatch' });
    }
    const received = round2(odoo.payments.reduce((sum, p) => sum + (Number.isFinite(p.amount) ? p.amount : 0), 0));
    if (received < round2(odoo.amount_total)) {
      // settled by money AND a credit note (e.g. a credit on a partly paid invoice): the period is not paid for
      await tx.execute(sql`update billing_invoices set reconcile_status = 'mismatch', updated_at = now() where id = ${inv.id}`);
      await raiseOpsAlert({
        kind: 'billing_reconcile', severity: 'critical', subject: `odoo_paid_ecms_open:${inv.number}`,
        details: {
          ecmsState: inv.state, odooPaymentState: odoo.payment_state, fixed: false, why: 'settled_by_credit_note', received, amountTotal: odoo.amount_total,
          credited: round2(odoo.credit_notes.filter((c) => c.state === 'posted').reduce((sum, c) => sum + c.amount_total, 0)), environment: inv.environment,
        },
      }, tx);
      return done('credit_settled', { ...mirrored, reconcileStatus: 'mismatch' });
    }
    const sink = deps.sink.require();
    const r = await tx.execute(sql`
      update billing_invoices set state = 'paid', paid_at = ${now}, pending_reference = null,
        reconcile_status = case when ${o.source} = 'reconcile' then 'fixed' else reconcile_status end, updated_at = now()
      where id = ${inv.id} and state = 'open' and environment = ${env}
      returning id`);
    if (!r.rowCount) return done('duplicate', mirrored);
    const facts: PaidInvoiceFacts = {
      invoiceId: inv.id, ref: inv.ref, tenantId: inv.tenantId, subscriptionId: inv.subscriptionId, kind: inv.kind, environment: inv.environment,
      priceId: inv.priceId, period: inv.period, periodStart: inv.periodStart, periodEnd: inv.periodEnd, amountTotal: odoo.amount_total, paidAt: now,
    };
    await sink.onInvoicePaid(facts, tx);
    return done('applied', { ...mirrored, state: 'paid', paidAt: now, pendingReference: null, reconcileStatus: o.source === 'reconcile' ? 'fixed' : inv.reconcileStatus });
  }

  if (target === 'cancelled' || target === 'credited') {
    if (inv.state === 'open') return applyVoidedLocked(tx, mirrored, target, o.reason ?? 'odoo', deps, { source: o.source, eventType: o.eventType });
    if (inv.state === target) return done(changed ? 'updated' : 'duplicate', mirrored);
    // paid in ECMS, reversed in Odoo: a refund (credit notes on a paid invoice stay a customer credit, refunds are manual)
    if (inv.state === 'paid') {
      await raiseOpsAlert({ kind: 'billing_refund_manual', severity: 'warning', subject: inv.number, details: { odooState: odoo.state, odooPaymentState: odoo.payment_state } }, tx);
    }
    return done(changed ? 'updated' : 'duplicate', mirrored);
  }

  // target open (not_paid / partial / blocked / draft)
  if (inv.state === 'paid') {
    await raiseOpsAlert({
      kind: 'billing_reconcile', severity: 'critical', subject: `ecms_paid_odoo_unpaid:${inv.number}`,
      details: { odooState: odoo.state, odooPaymentState: odoo.payment_state },
    }, tx);
    return done('regressed', mirrored);
  }
  if (inv.state === 'cancelled' || inv.state === 'credited') {
    // e.g. the accountant reset a cancelled invoice to draft: never re-opened by ECMS
    await raiseOpsAlert({
      kind: 'billing_reconcile', severity: 'critical', subject: `${inv.state === 'cancelled' ? 'cancelled_in_odoo' : 'credited_in_odoo'}:${inv.number}`,
      details: { ecmsState: inv.state, odooState: odoo.state, odooPaymentState: odoo.payment_state, why: 'open_in_odoo' },
    }, tx);
    return done('regressed', mirrored);
  }
  return done(changed ? 'updated' : 'duplicate', mirrored);
}

/**
 * The payments of a pulled invoice, mirrored (one row per (invoice, Odoo payment ref); gone in Odoo → gone here). Cart
 * payments pass the order (billing_payments.order_id) of a mirror invoice.
 */
export async function mirrorPayments(tx: PlatformConn, invoiceId: number, odoo: Pick<OdooInvoice, 'payments'>, orderId: number | null = null): Promise<void> {
  const refs: string[] = [];
  for (const p of odoo.payments) {
    if (!p.ref) continue;
    refs.push(p.ref);
    await tx.execute(sql`
      insert into billing_payments (invoice_id, odoo_payment_ref, amount, currency, method, provider_reference, payment_date, order_id)
      values (${invoiceId}, ${p.ref.slice(0, 128)}, ${p.amount}, 'EGP', ${p.method}, ${p.provider_reference}, ${p.date}::date, ${orderId})
      on conflict (invoice_id, odoo_payment_ref) do update set amount = excluded.amount, method = excluded.method,
        provider_reference = excluded.provider_reference, payment_date = excluded.payment_date, order_id = coalesce(excluded.order_id, billing_payments.order_id)`);
  }
  await tx.execute(sql`delete from billing_payments where invoice_id = ${invoiceId}
    and not (odoo_payment_ref = any(${sql.param(refs)}::text[]))`);
}

export interface CreatedOptions {
  dryRun: boolean;
}

/** The create_invoice reply (natural key or replay included). `inv` must be locked. */
export async function applyCreated(tx: PlatformConn, inv: InvoiceRow, d: OdooCreateInvoiceData, o: CreatedOptions): Promise<ApplyResult> {
  const env = currentBillingEnv();
  const record = (outcome: string) => recordEvent(tx, { source: 'admin', type: 'create_invoice', environment: inv.environment, invoiceRef: inv.ref, outcome });
  if (inv.environment !== env) {
    await record('env_mismatch');
    return { outcome: 'env_mismatch', invoice: inv };
  }
  if (d.ecms_invoice_ref !== inv.ref) {
    await record('ref_mismatch');
    return { outcome: 'ref_mismatch', invoice: inv };
  }
  // the link of a still-open invoice may be refreshed by a replay; anything else is a reply that came too late
  if (inv.state !== 'pending') {
    if (inv.state === 'open' && d.pay_url && !inv.payUrl) await tx.execute(sql`update billing_invoices set pay_url = ${d.pay_url}, updated_at = now() where id = ${inv.id}`);
    await record('stale');
    return { outcome: 'stale', invoice: inv };
  }
  const amountOk = sameMoney(d.amount_total, inv.expectedGross);
  const moveId = d.move_id > 0 ? d.move_id : null;
  await tx.execute(sql`
    update billing_invoices set state = 'open', odoo_move_id = ${moveId}, odoo_name = ${d.name || null}, odoo_state = ${d.state},
      odoo_payment_state = ${d.payment_state}, amount_total = ${d.amount_total}, amount_untaxed = ${d.amount_untaxed}, amount_tax = ${d.amount_tax},
      amount_residual = ${d.amount_residual}, pay_url = ${d.pay_url}, reconcile_status = ${amountOk ? null : 'mismatch'}, updated_at = now()
    where id = ${inv.id} and state = 'pending'`);
  if (!amountOk) {
    await raiseOpsAlert({
      kind: 'billing_amount_mismatch', severity: 'critical', subject: inv.number,
      details: { expectedGross: inv.expectedGross, amountTotal: d.amount_total, environment: inv.environment, at: 'create', dryRun: o.dryRun },
    }, tx);
  }
  await record(amountOk ? (d.created ? 'created' : 'existing') : 'amount_mismatch');
  return {
    outcome: amountOk ? 'updated' : 'amount_mismatch',
    invoice: {
      ...inv, state: 'open', odooMoveId: moveId, odooName: d.name || null, odooState: d.state, odooPaymentState: d.payment_state, amountTotal: d.amount_total,
      amountUntaxed: d.amount_untaxed, amountTax: d.amount_tax, amountResidual: d.amount_residual, payUrl: d.pay_url, reconcileStatus: amountOk ? null : 'mismatch',
    },
  };
}

export interface VoidOptions {
  source: SaasBillingEventSource;
  eventType?: string;
  /** a void that never reached Odoo (environment switch, a never-sent invoice): the environment check is skipped */
  local?: boolean;
}

/** Void an open (or, `local`, a pending) invoice. `inv` must be locked. */
export async function applyVoided(
  tx: PlatformConn, inv: InvoiceRow, target: 'cancelled' | 'credited', reason: SaasInvoiceCancelReason, deps: ApplyDeps, o: VoidOptions,
): Promise<ApplyResult> {
  if (!o.local && inv.environment !== currentBillingEnv()) {
    await recordEvent(tx, { source: o.source, type: o.eventType ?? 'void', environment: inv.environment, invoiceRef: inv.ref, outcome: 'env_mismatch' });
    return { outcome: 'env_mismatch', invoice: inv };
  }
  return applyVoidedLocked(tx, inv, target, reason, deps, o);
}

async function applyVoidedLocked(
  tx: PlatformConn, inv: InvoiceRow, target: 'cancelled' | 'credited', reason: SaasInvoiceCancelReason, deps: ApplyDeps, o: VoidOptions,
): Promise<ApplyResult> {
  const from = o.local ? sql`('open', 'pending')` : sql`('open')`;
  const r = await tx.execute(sql`
    update billing_invoices set state = ${target}, cancel_reason = ${reason}, pending_reference = null, updated_at = now()
    where id = ${inv.id} and state in ${from} returning id`);
  const outcome: ApplyOutcome = r.rowCount ? 'voided' : 'duplicate';
  await recordEvent(tx, { source: o.source, type: o.eventType ?? 'void', environment: inv.environment, invoiceRef: inv.ref, outcome: `${outcome}:${reason}` });
  if (!r.rowCount) return { outcome, invoice: inv };
  const sink = deps.sink.optional();
  if (sink) await sink.onInvoiceVoided(voidedFacts(inv, reason), tx);
  return { outcome, invoice: { ...inv, state: target, cancelReason: reason, pendingReference: null } };
}

/** Odoo refused create_invoice for good: the invoice is `failed` (never offered, never retried) + a critical alert. */
export async function markFailed(tx: PlatformConn, inv: InvoiceRow, error: string): Promise<void> {
  const r = await tx.execute(sql`update billing_invoices set state = 'failed', updated_at = now() where id = ${inv.id} and state = 'pending' returning id`);
  await recordEvent(tx, { source: 'admin', type: 'create_invoice', environment: inv.environment, invoiceRef: inv.ref, outcome: `failed:${error}` });
  if (r.rowCount) {
    await raiseOpsAlert({ kind: 'billing_invoice_failed', severity: 'critical', subject: inv.number, details: { error, environment: inv.environment } }, tx);
  }
}
