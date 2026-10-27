/**
 * SaasOrderIssuer (commerce/billing/contracts.ts; SAAS_ORDER_ISSUER) — every ORDER of cart mode is stored here, in the
 * CALLER's platform transaction (docs/CART-PAYMENTS-PLAN.md §B.3):
 *
 * offer() refuses what the invoice checkout refuses (issuer.ts): free_plan, billing_disabled (billing off or the kill
 * switch), not_test_tenant, no_price, exists (another live order of the subscription in this environment, a non-void
 * one for that period start, or an invoice-mode invoice open — or paid — for it: `orderId` / `invoiceId` name it). It
 * inserts a DRAFT (its number from billing_order_no_seq, its ref and the invoice ref Odoo will use at payment) and
 * NOTHING else: a renewal makes no Odoo call. `create_order` is queued by ensureCreateOp() when the owner opens the
 * checkout (B2) or a console offer wants it sent (B4); the worker sends it after the customer / product upserts.
 *
 * void() — an unpaid order: a draft whose create_order was never sent is cancelled locally (the op withdrawn); a live
 * attempt still starting, or with an unexpired reference → `payment_pending` (the void sweep tries again); otherwise a
 * cancel_order op (Odoo cancels at Fawry first; the local state follows its reply / a pull). `paid` → apply it instead.
 *
 * Phase 10 (docs/ODOO-ECMS-API.md v1.4 §24; lines.ts): every order offered has its LINES (billing_lines, stored with the
 * order in the same savepoint): the plan line of `priceId` — ANY billable plan's price (the issuer no longer refuses
 * another plan's: a renewal bills its next price's plan, a checkout the chosen plan) — plus the add-ons of `addons`, or
 * the prorated `lines` of a `change`; expected_gross = Σ lines. A `change` order is outside the per-period uniqueness
 * (several may start on one day) but never beside another live order. ensureCreateOp() sends create_order WITH `lines`
 * (always, also for one line) when mediafish takes them (get_config.cart.lines), else the v1.3 one-product request —
 * possible only for an order of one full-period plan line (else IssueError `lines_unsupported`); one upsert_product per
 * distinct product of the lines.
 */
import { Injectable } from '@nestjs/common';
import { SAAS_ORDER_LIMITS, addDays, cairoToday, saasOrderNumber, type OdooEnvironment, type SaasOrderCancelReason } from '@ecms/shared';
import { OdooService } from '../../odoo/odoo.service.js';
import { eq, sql } from 'drizzle-orm';
import { env, isProd } from '../../../config/env.js';
import { findPgError } from '../../../core/http/error-mapping.js';
import { primaryDomainFor, publicUrl } from '../../../core/tenancy/host.js';
import { saasPlanPrices, saasSubscriptions, tenants } from '../../../db/platform.schema.js';
import type { PlatformConn } from '../../../db/types.js';
import { afterCommit } from '../../../modules/notifications/bus.js';
import { planById } from '../../plans/plans.service.js';
import { addonCatalog, documentLines, heldQuantities, insertLines, linesTotal, periodLines, storedLines, type LineDraft, type StoredLine } from '../lines.js';
import { addonStates } from '../../subscriptions/plan-state.js';
import { billingEnabled, writeEvent } from '../../subscriptions/subscriptions.service.js';
import { recordEvent } from '../apply.js';
import { BillingWorker } from '../billing-worker.js';
import type { OfferOrderRequest, OfferOrderResult, SaasOrderIssuer, VoidOrderResult } from '../contracts.js';
import { customerForIssue } from '../customers.js';
import { currentBillingEnv, tenantAllowedIn } from '../deployment.js';
import { IssueError, actorOf, invoiceDescription } from '../issuer.js';
import { ensureOp, requeueOp } from '../ops.js';
import { yearOf } from '../period.js';
import { ensureAddonProductOp, ensureProductOp } from '../products.js';
import { SinkResolver } from '../sink.js';
import { applyOrderVoided } from './order-apply.js';
import { cancelOrderOpKey, createOrderOpKey } from './order-keys.js';
import { lockOrder, type OrderRow } from './order-rows.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The page the payer comes back to after a Fawry 3DS page: `https://<slug>.<base>/admin/subscription/result/<order ref>`. */
export function orderReturnUrlFor(slug: string, ref: string): string {
  return `${publicUrl(primaryDomainFor(slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT)}/admin/subscription/result/${ref}`;
}

/**
 * The center's card page of the order, where Odoo's card return controller sends the browser back after Fawry's
 * plugin (docs/ODOO-ECMS-API.md §23.1): `https://<slug>.<base>/admin/subscription/pay/<order ref>/card` — the result
 * page's host, so the client's Return URL Pattern matches it too.
 */
export function cardReturnUrlFor(slug: string, ref: string): string {
  return `${publicUrl(primaryDomainFor(slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT)}/admin/subscription/pay/${ref}/card`;
}

/** 23:59:59 Cairo of `date` as an ISO 8601 UTC instant (Egypt's offset of that day, summer time included). */
export function cairoEndOfDayIso(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const noon = new Date(Date.UTC(y, m - 1, d, 12));
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'shortOffset' }).formatToParts(noon).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+2';
  const off = /GMT([+-]\d{1,2})(?::(\d{2}))?/.exec(name);
  const offsetMin = off ? Number(off[1]) * 60 + Math.sign(Number(off[1])) * Number(off[2] ?? 0) : 120;
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59) - offsetMin * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The backstop Odoo expires an order at: the end of the Cairo day `due + 90 days` (SAAS_ORDER_LIMITS.orderExpiryDays). */
export const orderExpiresAt = (dueDate: string): string => cairoEndOfDayIso(addDays(dueDate, SAAS_ORDER_LIMITS.orderExpiryDays));

/**
 * The order's attempt may still bring money: starting (in flight), the money in but not booked yet (O2), or a reference
 * that may still be paid — a void is refused (`payment_pending`). Also the delete preflight's rule
 * (platform/wipe/wipe-billing.ts: 409 center_payment_pending).
 */
export function orderPaymentPending(o: Pick<OrderRow, 'attempt'>, now: number = Date.now()): boolean {
  const a = o.attempt;
  return !!a && (a.state === 'starting' || a.state === 'done' || ((a.state === 'pending' || a.state === 'draft') && !!a.reference && !!a.expires_at && Date.parse(a.expires_at) > now));
}

@Injectable()
export class SaasOrderIssuerService implements SaasOrderIssuer {
  constructor(
    private readonly worker: BillingWorker,
    private readonly sinks: SinkResolver,
    private readonly odoo: OdooService,
  ) {}

  async offer(r: OfferOrderRequest, tx: PlatformConn): Promise<OfferOrderResult> {
    if (![r.periodStart, r.periodEnd, r.dueDate].every((d) => DATE_RE.test(d)) || r.periodEnd < r.periodStart) throw new IssueError('invalid_dates');
    const environment = currentBillingEnv();
    const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, r.subscriptionId)).for('update');
    if (!sub) throw new IssueError('subscription_not_found');
    const current = await planById(sub.planId, tx);
    // a free (founding) subscription is never offered a payment, whatever asked
    if (!current || sub.billingMode === 'free') return { ok: false, reason: 'free_plan' };
    if (!(await billingEnabled(tx))) return { ok: false, reason: 'billing_disabled' };
    if (!(await tenantAllowedIn(environment, sub.tenantId, tx))) return { ok: false, reason: 'not_test_tenant' };
    // Phase 10 review #1: the next period is already paid (pending from its first day) — no period after it until then
    if (r.kind !== 'change' && sub.pendingFrom && r.periodStart > sub.pendingFrom) return { ok: false, reason: 'renewal_paid' };
    const [price] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, r.priceId)).limit(1);
    // Phase 10: the price's plan is the order's plan (a renewal's next price, the checkout's choice) — any billable one
    const plan = price ? (price.planId === current.id ? current : await planById(price.planId, tx)) : null;
    if (!plan || !plan.billable) return { ok: false, reason: price ? 'free_plan' : 'no_price' };
    if (!price || !(price.amountGross > 0)) return { ok: false, reason: 'no_price' };
    const change = r.kind === 'change';
    if (change !== !!r.lines) throw new Error('offer: a change order takes its prorated lines (and only it does)');

    // the live order of the subscription, a non-void one for that period, or an invoice-mode invoice open / paid for it
    // (a `change` covers days of the paid period: only another live order holds it)
    const ex = await tx.execute(sql`
      select id from billing_orders
       where environment = ${environment} and subscription_id = ${sub.id}
         and (state in ('draft', 'awaiting_payment', 'pending')
           or (${!change} and kind <> 'change' and period_start = ${r.periodStart}::date and state not in ('cancelled', 'expired', 'failed')))
       order by id limit 1`);
    const existing = (ex.rows[0] as { id?: number } | undefined)?.id;
    if (existing) return { ok: false, reason: 'exists', orderId: Number(existing) };
    const inv = await tx.execute(sql`
      select id from billing_invoices
       where environment = ${environment} and subscription_id = ${sub.id} and order_id is null
         and (state in ('pending', 'open') or (${!change} and period_start = ${r.periodStart}::date and state = 'paid'))
       order by id limit 1`);
    const invoiceId = (inv.rows[0] as { id?: number } | undefined)?.id;
    if (invoiceId) return { ok: false, reason: 'exists', invoiceId: Number(invoiceId) };

    // the lines: the plan line + the add-ons of the period, or the change's prorated lines
    let lines: readonly LineDraft[];
    if (r.lines) lines = r.lines;
    else {
      // review 2: an owner's order never sells a non-public add-on by code (only the packs held renew)
      const held = r.actor.startsWith('owner:') ? heldQuantities(await addonStates(tx, sub.id)) : undefined;
      const built = periodLines(await addonCatalog(tx), plan, price, r.addons ?? {}, r.periodStart, r.periodEnd, { held });
      if (!Array.isArray(built)) {
        if (built.refused === 'price_not_set') return { ok: false, reason: 'no_price' };
        return { ok: false, reason: 'addon_refused', why: built.refused, addon: built.code };
      }
      lines = built;
    }
    if (!lines.length) throw new Error('offer: an order has at least one line');
    // mediafish review: never more lines than one mediafish order takes (get_config.cart.max_lines, at most ECMS's 10)
    if (lines.length > this.odoo.maxLines()) return { ok: false, reason: 'addon_refused', why: 'addon_max', addon: [...lines].reverse().find((l) => l.kind === 'addon')?.code ?? '' };
    const expectedGross = linesTotal(lines);
    if (!(expectedGross > 0)) return { ok: false, reason: 'no_price' };

    // the customer must be usable before anything is offered (its upsert is queued with the create, not now)
    const customer = await customerForIssue(tx, sub.tenantId, environment);
    if (!customer) throw new IssueError('details_required');

    let inserted: { id: number; ref: string } | null;
    try {
      inserted = await tx.transaction(async (sp) => {
        const seq = await sp.execute(sql`select nextval('billing_order_no_seq')::int as n`);
        // the year of the offer (Cairo)
        const number = saasOrderNumber(yearOf(cairoToday()), Number((seq.rows[0] as { n: number }).n));
        const ins = await sp.execute(sql`
          insert into billing_orders (number, tenant_id, subscription_id, environment, kind, plan_id, price_id, period, period_start, period_end, due_date,
            expected_gross, currency, state, expires_at, created_by)
          values (${number}, ${sub.tenantId}, ${sub.id}, ${environment}, ${r.kind}, ${plan.id}, ${price.id}, ${price.period}, ${r.periodStart}::date,
            ${r.periodEnd}::date, ${r.dueDate}::date, ${expectedGross}, 'EGP', 'draft', ${r.expiresAt ?? orderExpiresAt(r.dueDate)}, ${r.actor.slice(0, 64)})
          returning id, ref::text as ref`);
        const row = ins.rows[0] as { id: number; ref: string };
        await insertLines(sp as unknown as PlatformConn, { orderId: Number(row.id) }, lines);
        await recordEvent(sp as unknown as PlatformConn, { source: 'admin', type: 'offer', environment, invoiceRef: null, orderRef: row.ref, outcome: `${r.kind}:${r.actor.split(':')[0]}` });
        await writeEvent(sp as unknown as PlatformConn, sub, {
          kind: 'note', from: sub.state, to: sub.state, actor: actorOf(r.actor), reason: 'order_offered',
          details: {
            orderId: Number(row.id), number, kind: r.kind, plan: plan.code, period: price.period, periodStart: r.periodStart, periodEnd: r.periodEnd, amountGross: expectedGross,
            lines: lines.map((l) => ({ kind: l.kind, code: l.code, quantity: l.quantity, amountGross: l.amountGross })), environment,
          },
        });
        return { id: Number(row.id), ref: row.ref };
      });
    } catch (e) {
      if (findPgError(e)?.code !== '23505') throw e;
      inserted = null;
    }
    if (!inserted) {
      const again = await tx.execute(sql`select id from billing_orders where environment = ${environment} and subscription_id = ${sub.id}
        and state in ('draft', 'awaiting_payment', 'pending') order by id limit 1`);
      return { ok: false, reason: 'exists', orderId: Number((again.rows[0] as { id?: number } | undefined)?.id ?? 0) || undefined };
    }
    return { ok: true, orderId: inserted.id, ref: inserted.ref };
  }

  /**
   * Queue the create_order of a draft (and the customer / product upserts it needs) — idempotent: the same key every
   * time (`create_order-<ref>-1`; an existing op keeps its first params, so an in-doubt resend matches). Returns the op
   * ids in the order they must run (customer, products, create). `linesOk`: mediafish takes `lines[]` (the caller read
   * OdooService.linesSupported() BEFORE its transaction; default: the cached get_config).
   */
  async ensureCreateOp(tx: PlatformConn, o: OrderRow, opts: { linesOk?: boolean } = {}): Promise<number[]> {
    const environment = o.environment as OdooEnvironment;
    const customer = await customerForIssue(tx, o.tenantId, environment);
    if (!customer) throw new IssueError('details_required');
    const key = createOrderOpKey(environment, o.ref);
    const prior = await tx.execute(sql`select params from billing_ops where op_key = ${key} limit 1`);
    const priorParams = (prior.rows[0] as { params?: Record<string, unknown> } | undefined)?.params ?? null;
    // the shape is decided once: a create already queued keeps its own (its key's data never changes)
    const linesOk = priorParams ? Array.isArray(priorParams['lines']) : (opts.linesOk ?? this.odoo.cachedLinesSupported());
    const stored = await storedLines(tx, { orderId: o.id });
    const lines: StoredLine[] = stored.length ? stored : (await documentLines(tx, { orderId: o.id, planId: o.planId, priceId: o.priceId, period: o.period, periodStart: o.periodStart, periodEnd: o.periodEnd, expectedGross: o.expectedGross })).map((l) => ({ ...l, planId: o.planId, priceId: o.priceId, addonId: null, addonPriceId: null }));
    const onePlanLine = lines.length === 1 && lines[0]!.kind === 'plan' && !lines[0]!.prorated;
    if (!linesOk && !onePlanLine) throw new IssueError('lines_unsupported');
    // mediafish review: a new create never carries more lines than mediafish takes (a create already queued keeps its own)
    if (!priorParams && linesOk && lines.length > this.odoo.maxLines()) throw new IssueError('lines_unsupported');
    // one upsert_product per distinct product of the lines (a plan price's, an add-on price's)
    const codes: string[] = [];
    for (const l of lines) {
      if (codes.includes(l.productCode)) continue;
      if (l.kind === 'plan') {
        const plan = (await planById(l.planId ?? o.planId, tx))!;
        const [price] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, l.priceId ?? o.priceId)).limit(1);
        codes.push(await ensureProductOp(tx, environment, plan, price!));
      } else {
        const a = await tx.execute(sql`select a.code, a.name, ap.odoo_product_code as "odooProductCode", ap.period from addons a join addon_prices ap on ap.addon_id = a.id
          where ap.id = ${l.addonPriceId}`);
        const x = a.rows[0] as { code: string; name: { ar: string; en: string }; odooProductCode: string; period: 'month' | 'year' };
        codes.push(await ensureAddonProductOp(tx, environment, x, x));
      }
    }
    const [tenant] = await tx.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, o.tenantId)).limit(1);
    const wireLines = linesOk ? { lines: lines.map((l) => ({ product_code: l.productCode, description: l.description, quantity: l.quantity, price_unit_gross: l.unitGross })) } : { product_code: codes[0]! };
    const { row } = await ensureOp(tx, {
      kind: 'create_order', environment, subjectRef: o.ref, opKey: key, tenantId: o.tenantId, orderId: o.id,
      params: {
        idempotency_key: key, ecms_order_ref: o.ref, ecms_invoice_ref: o.invoiceRef, order_name: o.number, customer_ref: customer.ecmsRef, ...wireLines,
        description: invoiceDescription(o.periodStart, o.periodEnd), price_gross: o.expectedGross, period: o.period, period_start: o.periodStart,
        period_end: o.periodEnd, due_date: o.dueDate, expires_at: o.expiresAt ? o.expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z') : orderExpiresAt(o.dueDate),
        return_url: orderReturnUrlFor(tenant!.slug, o.ref), lang: customer.lang,
      },
    });
    const deps = await tx.execute(sql`
      select id from billing_ops where environment = ${environment} and state in ('pending', 'in_flight', 'in_doubt')
        and ((kind = 'upsert_customer' and tenant_id = ${o.tenantId}) or (kind = 'upsert_product' and subject_ref = any(${sql.param(codes)}::text[])))
      order by case kind when 'upsert_customer' then 0 else 1 end, id`);
    afterCommit(() => this.worker.wake());
    return [...(deps.rows as { id: number }[]).map((x) => Number(x.id)), row.id];
  }

  async void(orderId: number, reason: SaasOrderCancelReason, actor: string, tx: PlatformConn): Promise<VoidOrderResult> {
    const o = await lockOrder(tx, orderId);
    if (!o) throw new Error(`order ${orderId} not found`);
    if (o.state === 'paid') return 'paid';
    if (o.state === 'cancelled' || o.state === 'expired' || o.state === 'failed') return 'already_void';
    const deps = { sink: this.sinks };
    // an order of an environment this deployment no longer talks to (the switch normally voided it at boot)
    if (o.environment !== currentBillingEnv()) {
      await applyOrderVoided(tx, o, 'cancelled', reason, deps, { source: 'admin', eventType: 'void', local: true });
      return 'queued';
    }
    if (orderPaymentPending(o)) return 'payment_pending';
    if (o.state === 'draft') {
      // never sent to Odoo yet: nothing exists there, so the void is local (the create withdrawn before any attempt). An
      // attempt that got no answer always leaves `last_error`; a deferral before sending never does
      const create = await tx.execute(sql`select id, state, attempts, last_error from billing_ops where order_id = ${o.id} and kind = 'create_order' order by id desc limit 1`);
      const c = create.rows[0] as { id: number; state: string; attempts: number; last_error: string | null } | undefined;
      let neverSent = !c || (c.state === 'pending' && Number(c.attempts) === 0 && c.last_error === null) || c.state === 'failed';
      if (neverSent && c?.state === 'pending') {
        // withdrawn only while still unclaimed: the worker claims without the order lock (state in_flight, attempts + 1),
        // so a create it took meanwhile may be on its way to Odoo — then the order is cancelled there instead (below)
        const w = await tx.execute(sql`update billing_ops set state = 'failed', last_error = 'voided_before_send', updated_at = now()
          where id = ${c.id} and state = 'pending' and attempts = 0 and last_error is null returning id`);
        neverSent = !!w.rowCount;
      }
      if (neverSent) {
        await applyOrderVoided(tx, o, 'cancelled', reason, deps, { source: 'admin', eventType: 'void', local: true });
        return 'queued';
      }
    }
    const key = cancelOrderOpKey(o.environment, o.ref);
    const { row, created } = await ensureOp(tx, {
      kind: 'cancel_order', environment: o.environment, subjectRef: o.ref, opKey: key, tenantId: o.tenantId, orderId: o.id,
      params: { idempotency_key: key, ecms_order_ref: o.ref, reason },
    });
    // a cancel Odoo refused earlier (Fawry refused then) runs again under its key and first reason (same params)
    if (!created && (row.state === 'failed' || row.state === 'dead')) await requeueOp(tx, row.id);
    await recordEvent(tx, { source: 'admin', type: 'void_requested', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `${reason}:${actor.split(':')[0]}` });
    afterCommit(() => this.worker.wake());
    return 'queued';
  }
}
