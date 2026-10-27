/**
 * SaasInvoiceIssuer (commerce/billing/contracts.ts; B3 and the console reach it through SAAS_INVOICE_ISSUER) — every
 * invoice of ECMS is stored here, in the CALLER's platform transaction, together with the ops that will create it in
 * Odoo; the worker sends them after the commit (no transaction across HTTP, docs/SAAS-DESIGN.md §3.6, §4.2).
 *
 * issue() refuses what the checkout refuses (§4.2 rule 5, §3.6 "checkout guard"):
 *   free_plan        a free (founding) subscription or a non-billable plan — NEVER invoiced;
 *   billing_disabled billing off in platform_settings, or BILLING_KILL_SWITCH;
 *   not_test_tenant  ODOO_ENV=test in a production deployment outside billing.testTenantIds;
 *   no_price         the price is unknown or not of the subscription's plan;
 *   exists           another pending / open invoice of the subscription in this environment, or a live one for the
 *                    same period start (the partial unique indexes; `invoiceId` names it).
 * The subscription row is locked first (FOR UPDATE; B3 already holds it — the same transaction), so two issues of one
 * subscription are serialized and the pre-checks are exact; the insert also runs in a savepoint (a unique violation
 * answers `exists` without aborting the caller's transaction).
 *
 * void() — cancel (Odoo decides: cancel, or a credit note on a hash-locked / ETA journal) an unpaid invoice. The local
 * state changes only once Odoo confirmed (the cancel_invoice reply / a pull, apply.ts): a payment racing the cancel can
 * never be lost. `paid` → apply it instead; a pending payment (Pay-at-Fawry reference not expired) → `payment_pending`
 * (B3 tries again after it expires or is cancelled); an invoice whose create_invoice was never sent is voided locally.
 *
 * queueNotification() — a send_notification op (Phase 2b): false when the OTP bridge is not installed on Odoo, the
 * template is known to be missing, the phone is unusable or the center may not use this environment.
 *
 * Phase 10: an invoice-mode invoice is ONE plan line (create_invoice stays v1.1 — packs and mid-period changes are cart
 * mode only): its billing_lines row is stored with it; the price may be another plan's (the renewal bills its next
 * price's plan; the invoice's plan_id is the price's).
 */
import { Injectable } from '@nestjs/common';
import { normalizeEgMobile, saasInvoiceNumber, type SaasInvoiceCancelReason, type SubscriptionActor } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { env, isProd } from '../../config/env.js';
import { primaryDomainFor, publicUrl } from '../../core/tenancy/host.js';
import { saasPlanPrices, saasSubscriptions, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { findPgError } from '../../core/http/error-mapping.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { OdooService } from '../odoo/odoo.service.js';
import { planById } from '../plans/plans.service.js';
import { billingEnabled, writeEvent } from '../subscriptions/subscriptions.service.js';
import { applyVoided, lockInvoice, recordEvent } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import type { IssueInvoiceRequest, IssueInvoiceResult, QueueNotificationRequest, SaasInvoiceIssuer, VoidInvoiceResult } from './contracts.js';
import { customerForIssue } from './customers.js';
import { currentBillingEnv, tenantAllowedIn } from './deployment.js';
import { cancelInvoiceOpKey, createInvoiceOpKey, notificationOpKey } from './keys.js';
import { ensureOp, requeueOp } from './ops.js';
import { yearOf } from './period.js';
import { insertLines, planLine } from './lines.js';
import { ensureProductOp } from './products.js';
import { SinkResolver } from './sink.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `system` | `odoo` | `admin:<id>` | `owner:<userId>` (anything else is recorded as `system`). */
export const actorOf = (a: string): SubscriptionActor => (/^(admin|owner):\d+$/.test(a) || a === 'odoo' ? (a as SubscriptionActor) : 'system');

/** Thrown when an issue cannot even be attempted (bad dates, no customer data): B3 / the console log and retry. */
export class IssueError extends Error {
  /** `lines_unsupported` (Phase 10): an order of several lines (packs, a change) while mediafish takes no lines (v1.3) */
  constructor(readonly code: 'invalid_dates' | 'details_required' | 'subscription_not_found' | 'lines_unsupported') {
    super(`invoice not issued: ${code}`);
    this.name = 'IssueError';
  }
}

/** The page the payer comes back to: `https://<slug>.<base>/admin/subscription?inv=<ref>` (dev: the web port). */
export function returnUrlFor(slug: string, ref: string): string {
  return `${publicUrl(primaryDomainFor(slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT)}/admin/subscription?inv=${ref}`;
}

/** The invoice line (≤ 512 each). */
export const invoiceDescription = (start: string, end: string) => ({
  ar: `اشتراك ECMS Pro من ${start} إلى ${end}`,
  en: `ECMS Pro subscription ${start} to ${end}`,
});

/**
 * A live Pay-at-Fawry reference that may still be paid (no expiry, or not expired yet): a void is refused
 * (`payment_pending`). Also the delete preflight's rule (platform/wipe/wipe-billing.ts: 409 center_payment_pending).
 */
export function invoicePaymentPending(inv: { pendingReference: { expires_at?: string | null } | null }, now: number = Date.now()): boolean {
  const pending = inv.pendingReference;
  return !!pending && (!pending.expires_at || Date.parse(pending.expires_at) > now);
}

@Injectable()
export class SaasInvoiceIssuerService implements SaasInvoiceIssuer {
  constructor(
    private readonly worker: BillingWorker,
    private readonly sinks: SinkResolver,
    private readonly odoo: OdooService,
  ) {}

  async issue(r: IssueInvoiceRequest, tx: PlatformConn): Promise<IssueInvoiceResult> {
    if (![r.periodStart, r.periodEnd, r.invoiceDate, r.dueDate].every((d) => DATE_RE.test(d)) || r.periodEnd < r.periodStart || r.dueDate < r.invoiceDate) {
      throw new IssueError('invalid_dates');
    }
    const environment = currentBillingEnv();
    const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, r.subscriptionId)).for('update');
    if (!sub) throw new IssueError('subscription_not_found');
    const current = await planById(sub.planId, tx);
    // §4.2 rule 5: a free (founding) subscription is never invoiced, whatever asked
    if (!current || sub.billingMode === 'free') return { ok: false, reason: 'free_plan' };
    if (!(await billingEnabled(tx))) return { ok: false, reason: 'billing_disabled' };
    if (!(await tenantAllowedIn(environment, sub.tenantId, tx))) return { ok: false, reason: 'not_test_tenant' };
    // Phase 10 review #1: the next period is already paid (pending from its first day) — no period after it until then
    if (sub.pendingFrom && r.periodStart > sub.pendingFrom) return { ok: false, reason: 'renewal_paid' };
    const [price] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, r.priceId)).limit(1);
    // Phase 10: the price's plan is the invoice's plan (any billable plan: a renewal of another plan's next price)
    const plan = price ? (price.planId === current.id ? current : await planById(price.planId, tx)) : null;
    if (!plan || !plan.billable) return { ok: false, reason: price ? 'free_plan' : 'no_price' };
    if (!price || !(price.amountGross > 0)) return { ok: false, reason: 'no_price' };
    if (r.kind === 'change') throw new IssueError('lines_unsupported');

    const ex = await tx.execute(sql`
      select id from billing_invoices
       where environment = ${environment} and subscription_id = ${sub.id}
         and (state in ('pending', 'open') or (period_start = ${r.periodStart}::date and state not in ('cancelled', 'credited', 'failed')))
       order by id limit 1`);
    const existing = (ex.rows[0] as { id?: number } | undefined)?.id;
    if (existing) return { ok: false, reason: 'exists', invoiceId: Number(existing) };
    // cart payments: a live order of the subscription, or a non-void one for that period, holds it too (no order exists
    // in invoice mode, so nothing changes there)
    const ord = await tx.execute(sql`
      select 1 from billing_orders
       where environment = ${environment} and subscription_id = ${sub.id}
         and (state in ('draft', 'awaiting_payment', 'pending') or (period_start = ${r.periodStart}::date and state not in ('cancelled', 'expired', 'failed')))
       limit 1`);
    if (ord.rows.length) return { ok: false, reason: 'exists' };

    const customer = await customerForIssue(tx, sub.tenantId, environment);
    if (!customer) throw new IssueError('details_required');
    const productCode = await ensureProductOp(tx, environment, plan, price);
    const [tenant] = await tx.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, sub.tenantId)).limit(1);

    // the invoice + its create_invoice op, in a savepoint: a concurrent twin (unique index) answers `exists`
    let inserted: { id: number; ref: string } | null;
    try {
      inserted = await tx.transaction(async (sp) => {
        const seq = await sp.execute(sql`select nextval('billing_invoice_no_seq')::int as n`);
        const number = saasInvoiceNumber(yearOf(r.invoiceDate), Number((seq.rows[0] as { n: number }).n));
        const ins = await sp.execute(sql`
          insert into billing_invoices (number, tenant_id, subscription_id, kind, plan_id, price_id, period, period_start, period_end, expected_gross,
            currency, state, environment, invoice_date, due_date, created_by)
          values (${number}, ${sub.tenantId}, ${sub.id}, ${r.kind}, ${plan.id}, ${price.id}, ${price.period}, ${r.periodStart}::date, ${r.periodEnd}::date,
            ${price.amountGross}, 'EGP', 'pending', ${environment}, ${r.invoiceDate}::date, ${r.dueDate}::date, ${r.actor.slice(0, 64)})
          returning id, ref::text as ref`);
        const row = ins.rows[0] as { id: number; ref: string };
        await insertLines(sp as unknown as PlatformConn, { invoiceId: Number(row.id) }, [planLine(plan, price, r.periodStart, r.periodEnd)]);
        const key = createInvoiceOpKey(environment, row.ref);
        await ensureOp(sp as unknown as PlatformConn, {
          kind: 'create_invoice', environment, subjectRef: row.ref, opKey: key, tenantId: sub.tenantId, invoiceId: Number(row.id),
          params: {
            idempotency_key: key, ecms_invoice_ref: row.ref, customer_ref: customer.ecmsRef, product_code: productCode,
            description: invoiceDescription(r.periodStart, r.periodEnd), price_gross: price.amountGross, period_start: r.periodStart,
            period_end: r.periodEnd, invoice_date: r.invoiceDate, due_date: r.dueDate, return_url: returnUrlFor(tenant!.slug, row.ref),
            lang: customer.lang, send_email: false,
          },
        });
        await recordEvent(sp as unknown as PlatformConn, { source: 'admin', type: 'issue', environment, invoiceRef: row.ref, outcome: `${r.kind}:${r.actor.split(':')[0]}` });
        await writeEvent(sp as unknown as PlatformConn, sub, {
          kind: 'invoice_issued', from: sub.state, to: sub.state, actor: actorOf(r.actor), reason: r.kind,
          details: { invoiceId: Number(row.id), number, kind: r.kind, period: price.period, periodStart: r.periodStart, periodEnd: r.periodEnd, amountGross: price.amountGross, environment },
        });
        return { id: Number(row.id), ref: row.ref };
      });
    } catch (e) {
      if (findPgError(e)?.code !== '23505') throw e;
      inserted = null;
    }
    if (!inserted) {
      const again = await tx.execute(sql`select id from billing_invoices where environment = ${environment} and subscription_id = ${sub.id}
        and state in ('pending', 'open') order by id limit 1`);
      return { ok: false, reason: 'exists', invoiceId: Number((again.rows[0] as { id?: number } | undefined)?.id ?? 0) || undefined };
    }
    afterCommit(() => this.worker.wake());
    return { ok: true, invoiceId: inserted.id, ref: inserted.ref };
  }

  async void(invoiceId: number, reason: SaasInvoiceCancelReason, actor: string, tx: PlatformConn): Promise<VoidInvoiceResult> {
    const inv = await lockInvoice(tx, invoiceId);
    if (!inv) throw new Error(`invoice ${invoiceId} not found`);
    if (inv.state === 'paid') return 'paid';
    if (inv.state === 'cancelled' || inv.state === 'credited' || inv.state === 'failed') return 'already_void';
    const deps = { sink: this.sinks };
    // an invoice of an environment this deployment no longer talks to (the switch normally voided it at boot)
    if (inv.environment !== currentBillingEnv()) {
      await applyVoided(tx, inv, 'cancelled', reason, deps, { source: 'admin', eventType: 'void', local: true });
      return 'queued';
    }
    if (invoicePaymentPending(inv)) return 'payment_pending';
    if (inv.state === 'pending') {
      // never sent to Odoo yet: nothing exists there, so the void is local (the op is withdrawn before any attempt).
      // `attempts = 0` alone is not proof: «مزامنة» / requeueOp() reset the attempts of a dead op that may have reached
      // Odoo (in doubt) — an attempt that got no answer always leaves `last_error`, a deferral before sending never does
      const w = await tx.execute(sql`
        update billing_ops set state = 'failed', last_error = 'voided_before_send', updated_at = now()
         where invoice_id = ${inv.id} and kind = 'create_invoice' and state = 'pending' and attempts = 0 and last_error is null returning id`);
      if (w.rowCount) {
        await applyVoided(tx, inv, 'cancelled', reason, deps, { source: 'admin', eventType: 'void', local: true });
        return 'queued';
      }
    }
    const key = cancelInvoiceOpKey(inv.environment, inv.ref);
    const { row, created } = await ensureOp(tx, {
      kind: 'cancel_invoice', environment: inv.environment, subjectRef: inv.ref, opKey: key, tenantId: inv.tenantId, invoiceId: inv.id,
      params: { idempotency_key: key, ecms_invoice_ref: inv.ref, reason },
    });
    // a cancel Odoo refused earlier (payment pending then) runs again under its key and first reason (same params)
    if (!created && (row.state === 'failed' || row.state === 'dead')) await requeueOp(tx, row.id);
    await recordEvent(tx, { source: 'admin', type: 'void_requested', environment: inv.environment, invoiceRef: inv.ref, outcome: `${reason}:${actor.split(':')[0]}` });
    afterCommit(() => this.worker.wake());
    return 'queued';
  }

  async queueNotification(r: QueueNotificationRequest, tx: PlatformConn): Promise<boolean> {
    const environment = currentBillingEnv();
    if (!env().ODOO_API_URL || !(await tenantAllowedIn(environment, r.tenantId, tx))) return false;
    const phone = normalizeEgMobile(r.phone) ?? (/^\+[1-9][0-9]{7,14}$/.test(r.phone) ? r.phone : null);
    if (!phone || !/^[a-z][a-z0-9_]{0,63}$/.test(r.templateCode)) return false;
    const ping = await this.odoo.lastPing(tx);
    if (!ping?.ok || !ping.otp.installed || ping.environment !== environment) return false;
    // a template Odoo said it does not have (in the last day) stays in-app only
    const missing = await tx.execute(sql`select 1 from billing_ops where kind = 'send_notification' and environment = ${environment}
      and state = 'failed' and last_error in ('template_not_found', 'otp_not_installed') and params->>'template_code' = ${r.templateCode}
      and updated_at > now() - interval '1 day' limit 1`);
    if (missing.rows.length) return false;
    const params: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(r.params).slice(0, 20)) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(k)) continue;
      const s = typeof v === 'number' ? v : String(v).slice(0, 200);
      if (s !== '') params[k] = s;
    }
    const subject = r.dedupeKey.replace(/[^A-Za-z0-9._:-]/g, '.').slice(0, 80);
    const key = notificationOpKey(environment, subject);
    await ensureOp(tx, {
      kind: 'send_notification', environment, subjectRef: subject, opKey: key, tenantId: r.tenantId,
      params: { idempotency_key: key, phone_e164: phone, template_code: r.templateCode, lang: r.lang, params, prefer: 'whatsapp_first' },
    });
    afterCommit(() => this.worker.wake());
    return true;
  }
}
