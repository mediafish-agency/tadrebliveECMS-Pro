/**
 * The lifecycle's billing side (B3; docs/SAAS-DESIGN.md §4.1–§4.4 with billing ON). It reaches B1 only through
 * commerce/billing/contracts.ts: SaasInvoiceIssuer and — cart payments (docs/CART-PAYMENTS-PLAN.md §B.6) —
 * SaasOrderIssuer, both resolved lazily (CommerceModule never imports SaasBillingModule), for renewals and voids, and
 * READS B1's `billing_invoices` / `billing_orders` (apply.ts invoicesWhere, orders/order-rows.ts ordersWhere) for the
 * facts a restriction needs. Its one write there is `offered_at` of the invoice / order a DELIVERED reminder offered
 * (reminders.ts; CONTRACTS B3 row) and forgetting it while the center cannot pay.
 *
 * `platform_settings.billing.mode` decides what a renewal is: `invoice` (Phase 2, unchanged) issues an invoice through
 * SaasInvoiceIssuer; `cart` offers an ORDER through SaasOrderIssuer — a local draft, no Odoo call (create_order is sent
 * when the owner opens its checkout). The live offer of a subscription (liveOffer) is its pending / open invoice or its
 * live order (draft / awaiting payment / pending) — the mode's kind first: after a mode switch the other kind may still
 * be live while its void is confirmed.
 *
 *  - restrictFacts()   RESTRICT_OK for one center (DueStepHooks): billing ready for it (the tick's billingReady and the
 *                      test allowlist of a production deployment on ODOO_ENV=test), a way to pay offered offeredMinDays
 *                      earlier (lifecycle.ts offeredSince), no payment under way (paymentInProgress: an invoice's live
 *                      reference or recent click; an order's live attempt — a done-but-unbooked one included);
 *  - afterMove()       at the lock (and at `ended`) the unpaid initial / renewal invoice or order is voided (`lock`:
 *                      Odoo cancels or credits the invoice; an order draft is cancelled locally, a created one through
 *                      cancel_order — Fawry first); at a cancellation the open renewal (`owner`). A pending payment
 *                      refuses the void (`payment_pending`): voidSweep() tries again later;
 *  - renew()           the renewal of one subscription: [current_period_end + 1, + one period of the next price] issued /
 *                      offered T-7 (monthly) / T-14 (yearly), dated today, due on its first day; next_price_id applied;
 *                      no proration. Never re-issued over an invoice / order the accountant / an admin voided (an admin's
 *                      «إغلاق محليًا» of an invoice Odoo lost, `missing_in_odoo`, included), or one Odoo refused
 *                      (`failed`), or an order Odoo expired: only `plan_change`, `owner`, `env_switch`, `lock`,
 *                      `mode_switch` voids let a new one through;
 *  - overrideHooks()   the console overrides with billing ON: founding → its open invoices / orders voided (`admin`); a
 *                      plan or price change now → voided (`plan_change`); next price at renewal → an open renewal of
 *                      another price voided (`plan_change`) and re-offered once the void lands (onInvoiceVoided); a forced
 *                      lock / end → `lock`; a forced cancellation → `admin`. A pending payment refuses the override;
 *  - cancelHooks()     the owner's cancellation: the open renewal voided (`owner`);
 *  - checkoutPossible() a checkout would be offered now (billing ready for the center, a billable plan with a price);
 *  - forgetUnusableOffers() an offer never ages while the center cannot pay (R1-F9; the tick's first step).
 * Everything runs in the caller's runInPlatformTx() under the subscription's row lock (the lock order of every billing
 * path: subscription, then invoice / order); the issuers only store rows and ops, B1's worker calls Odoo after the commit.
 *
 * Phase 10 (docs/CONTRACTS.md «Phase 10 — step 0» rules 2–5):
 *  - renew() bills the next price's PLAN (another plan's price allowed) and the packs of the renewal
 *    (saasRenewalAddonQuantities: next ?? pending ?? in force) that plan allows — as order lines (cart mode); an
 *    invoice-mode renewal is one plan line (packs never exist there: the mode switch refuses it);
 *  - renewalHooks(): the owner's renewal choice voids a live renewal of other lines (`plan_change`, re-offered);
 *  - changeState(): `planState.change` of the owner's page (billing/plan-change.ts changeBlock, the cached get_config);
 *  - repricedSweep(): an unpaid `change` order whose Cairo day is over is voided (`repriced`; a live attempt waits).
 * Review 2 (F1): a live `change` order is voided with the rest by the overrides (founding, a plan / price change, a forced
 * lock / end / cancellation; the re-review: a forced past_due / read_only too), the lock and the cancellation (and the
 * void sweep after them); a refused renewal raises `billing_renewal_refused` (once per center and day; `details_required`
 * once per subscription as a warning; a center outside the test allowlist is a skip) besides the tick's log line.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  readPlanEntitlements, saasRenewalAddonQuantities, type SaasCenterPlanState,
  cairoToday, type LifecycleTimers, type SaasBillingMode, type SaasInvoiceCancelReason, type SaasOrderCancelReason, type SubscriptionActor,
  type SubscriptionState,
} from '@ecms/shared';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { saasPlanPrices, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { invoicesWhere, type InvoiceRow } from '../billing/apply.js';
import {
  SAAS_INVOICE_ISSUER, SAAS_ORDER_ISSUER, type IssueInvoiceResult, type OfferOrderResult, type SaasInvoiceIssuer, type SaasOrderIssuer, type VoidInvoiceResult,
  type VoidOrderResult,
} from '../billing/contracts.js';
import { currentBillingEnv, tenantAllowedIn, testAllowlistApplies } from '../billing/deployment.js';
import { ordersWhere, type OrderRow } from '../billing/orders/order-rows.js';
import { dueDateFor, saasPeriodEnd } from '../billing/period.js';
import { OdooService } from '../odoo/odoo.service.js';
import { activePrice, planById } from '../plans/plans.service.js';
import { planAllowsAddon, addonCatalog, addonQuantitiesOf, storedLines } from '../billing/lines.js';
import { changeBlock, changeEnvOf, segmentPrice } from '../billing/plan-change.js';
import { addonStates } from '../subscriptions/plan-state.js';
import { getSetting } from '../settings/platform-settings.js';
import {
  billingEnabled, type CancelHooks, type DueStepHooks, type OverrideHooks, type RenewalHooks, type SubscriptionRow,
} from '../subscriptions/subscriptions.service.js';
import { invoiceOffer, offeredSince, orderOffer, payOffered, paymentInProgress, renewalStart, type OfferFacts } from './lifecycle.js';

/** B1's SaasInvoiceIssuer, found lazily (null when SaasBillingModule is not loaded, e.g. commerce-only test apps). */
@Injectable()
export class InvoiceIssuerRef {
  private cached: SaasInvoiceIssuer | null = null;
  /** tests: an explicit issuer (or null = none) instead of the one in the app */
  override: SaasInvoiceIssuer | null | undefined = undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  get(): SaasInvoiceIssuer | null {
    if (this.override !== undefined) return this.override;
    if (this.cached) return this.cached;
    try {
      this.cached = this.moduleRef.get<SaasInvoiceIssuer>(SAAS_INVOICE_ISSUER, { strict: false });
    } catch {
      return null;
    }
    return this.cached;
  }
}

/** B1's SaasOrderIssuer (cart payments), found lazily like InvoiceIssuerRef. */
@Injectable()
export class OrderIssuerRef {
  private cached: SaasOrderIssuer | null = null;
  /** tests: an explicit issuer (or null = none) instead of the one in the app */
  override: SaasOrderIssuer | null | undefined = undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  get(): SaasOrderIssuer | null {
    if (this.override !== undefined) return this.override;
    if (this.cached) return this.cached;
    try {
      this.cached = this.moduleRef.get<SaasOrderIssuer>(SAAS_ORDER_ISSUER, { strict: false });
    } catch {
      return null;
    }
    return this.cached;
  }
}

/** Invoices whose void lets a renewal for the same period be issued again (the others need a human). */
const REISSUABLE_VOIDS: readonly SaasInvoiceCancelReason[] = ['plan_change', 'owner', 'env_switch', 'lock', 'mode_switch'];
/** Orders whose void lets a renewal for the same period be offered again (`admin`, `odoo`, `expired`, `failed` need a human). */
const REISSUABLE_ORDER_VOIDS: readonly SaasOrderCancelReason[] = ['plan_change', 'owner', 'env_switch', 'lock', 'mode_switch'];
/** A reason the lifecycle voids an invoice AND an order with (`missing_in_odoo` is the console's «إغلاق محليًا» only). */
type LiveVoidReason = Extract<SaasInvoiceCancelReason, SaasOrderCancelReason>;

export type RenewOutcome =
  | { kind: 'issued'; invoiceId: number; periodStart: string; periodEnd: string; priceId: number }
  /** cart mode: the renewal ORDER offered as a local draft (no Odoo call) */
  | { kind: 'offered'; orderId: number; periodStart: string; periodEnd: string; priceId: number }
  /** not due / not applicable now */
  | { kind: 'skip'; why: string }
  /** the issuer refused (IssueInvoiceResult / OfferOrderResult) or could not try (IssueError) */
  | { kind: 'refused'; why: string };

export type VoidOutcome =
  | { invoiceId: number; orderId?: undefined; number: string; kind: string; result: VoidInvoiceResult }
  | { orderId: number; invoiceId?: undefined; number: string; kind: string; result: VoidOrderResult };

/** The live offer of a subscription (see the file comment). */
export type LiveOffer =
  | { source: 'invoice'; id: number; number: string; kind: string; priceId: number; facts: OfferFacts; invoice: InvoiceRow; order?: undefined }
  | { source: 'order'; id: number; number: string; kind: string; priceId: number; facts: OfferFacts; order: OrderRow; invoice?: undefined };

const offerOfInvoice = (i: InvoiceRow): LiveOffer => ({ source: 'invoice', id: i.id, number: i.number, kind: i.kind, priceId: i.priceId, facts: invoiceOffer(i), invoice: i });
const offerOfOrder = (o: OrderRow): LiveOffer => ({ source: 'order', id: o.id, number: o.number, kind: o.kind, priceId: o.priceId, facts: orderOffer(o), order: o });

/** `platform_settings.billing.mode` (invoice | cart). */
export async function billingModeOf(conn: PlatformConn): Promise<SaasBillingMode> {
  return (await getSetting('billing', conn)).mode;
}

@Injectable()
export class SubscriptionBilling {
  private readonly log = new Logger('Lifecycle');

  constructor(private readonly odoo: OdooService, private readonly issuers: InvoiceIssuerRef, private readonly orderIssuers: OrderIssuerRef) {}

  issuer(): SaasInvoiceIssuer | null {
    return this.issuers.get();
  }

  orderIssuer(): SaasOrderIssuer | null {
    return this.orderIssuers.get();
  }

  /** The pending / open invoice of the subscription in the current environment (at most one: the partial unique index). */
  async liveInvoice(conn: PlatformConn, subscriptionId: number): Promise<InvoiceRow | null> {
    const env = currentBillingEnv();
    const [inv] = await invoicesWhere(conn, sql`subscription_id = ${subscriptionId} and environment = ${env} and state in ('pending', 'open')`, 1, sql`id desc`);
    return inv ?? null;
  }

  /** The live order (draft / awaiting payment / pending) of the subscription in the current environment (at most one). */
  async liveOrder(conn: PlatformConn, subscriptionId: number): Promise<OrderRow | null> {
    const env = currentBillingEnv();
    const [o] = await ordersWhere(conn, sql`subscription_id = ${subscriptionId} and environment = ${env} and state in ('draft', 'awaiting_payment', 'pending')`, 1, sql`id desc`);
    return o ?? null;
  }

  /**
   * The subscription's live offer: in invoice mode its live invoice, else a live order (one left from cart mode while
   * its cancel_order runs); in cart mode its live order, else a live invoice (one left from invoice mode while its void
   * runs). `mode` is read when not given.
   */
  async liveOffer(conn: PlatformConn, subscriptionId: number, mode?: SaasBillingMode): Promise<LiveOffer | null> {
    const m = mode ?? (await billingModeOf(conn));
    if (m === 'cart') {
      const o = await this.liveOrder(conn, subscriptionId);
      if (o) return offerOfOrder(o);
      const i = await this.liveInvoice(conn, subscriptionId);
      return i ? offerOfInvoice(i) : null;
    }
    const i = await this.liveInvoice(conn, subscriptionId);
    if (i) return offerOfInvoice(i);
    const o = await this.liveOrder(conn, subscriptionId);
    return o ? offerOfOrder(o) : null;
  }

  /** A checkout would be offered now: billing ready (incl. a fresh ping), the center may use this environment, a billable plan with an active price. */
  async checkoutPossible(conn: PlatformConn, s: Pick<SubscriptionRow, 'tenantId' | 'planId' | 'billingMode'>, now: Date = new Date(), ready?: boolean): Promise<boolean> {
    if (s.billingMode !== 'invoice') return false;
    if (!(ready ?? (await this.odoo.billingReady(conn, now)))) return false;
    if (!(await tenantAllowedIn(currentBillingEnv(), s.tenantId, conn))) return false;
    const plan = await planById(s.planId, conn);
    if (!plan?.billable) return false;
    const [p] = await conn.select({ id: saasPlanPrices.id }).from(saasPlanPrices)
      .where(and(eq(saasPlanPrices.planId, plan.id), eq(saasPlanPrices.active, true))).limit(1);
    return !!p;
  }

  /**
   * R1-F9: an offer never ages while the center cannot pay — billing switched off, the kill switch, or (a production
   * deployment on ODOO_ENV=test) a center outside billing.testTenantIds: «الدفع الآن» is not offered then, yet RESTRICT_OK
   * counts from `offered_at` / `pay_offered_at`. Every tick meanwhile forgets the live invoices' and live orders'
   * `offered_at` and the trials' `pay_offered_at` of those centers, so once billing is usable again the offeredMinDays
   * wait starts over from the next delivered reminder or page view. With billing off nothing was ever offered (Phase 1):
   * nothing matches. Single-table statements outside any row lock (never a lock-order conflict with the per-subscription
   * steps).
   */
  async forgetUnusableOffers(billingOn: boolean, conn: PlatformConn = platformDb()): Promise<number> {
    let scope: SQL;
    if (!billingOn) scope = sql`true`;
    else if (testAllowlistApplies(currentBillingEnv())) {
      const { testTenantIds } = await getSetting('billing', conn);
      scope = sql`not (tenant_id = any(${sql.param(testTenantIds)}::int[]))`;
    } else return 0;
    const inv = await conn.execute(sql`update billing_invoices set offered_at = null
      where state in ('pending', 'open') and offered_at is not null and ${scope}`);
    const ord = await conn.execute(sql`update billing_orders set offered_at = null, updated_at = now()
      where state in ('draft', 'awaiting_payment', 'pending') and offered_at is not null and ${scope}`);
    const subs = await conn.execute(sql`update subscriptions set pay_offered_at = null, version = version + 1, updated_at = now()
      where pay_offered_at is not null and state in ('trialing', 'past_due') and ${scope}`);
    const n = (inv.rowCount ?? 0) + (ord.rowCount ?? 0) + (subs.rowCount ?? 0);
    if (n) this.log.log({ msg: 'offers forgotten while billing is unusable', invoices: inv.rowCount ?? 0, orders: ord.rowCount ?? 0, trials: subs.rowCount ?? 0, billingOn });
    return n;
  }

  /** The DueStepHooks of a tick with billing ON (`billingReady` = the tick's global readiness). */
  dueHooks(lc: LifecycleTimers, billingReady: boolean): DueStepHooks {
    return {
      restrictFacts: async (tx, s, now) => {
        const allowed = billingReady && (await tenantAllowedIn(currentBillingEnv(), s.tenantId, tx));
        const live = await this.liveOffer(tx, s.id);
        const checkout = !live && !s.currentPeriodEnd ? await this.checkoutPossible(tx, s, now, allowed) : false;
        return {
          billingReady: allowed,
          payOffered: payOffered(offeredSince(s, live?.facts ?? null, checkout), now, lc),
          paymentPending: paymentInProgress(live?.facts ?? null, now),
        };
      },
      afterMove: async (tx, s, _from, to) => {
        // review 2: a live `change` order goes too — it upgrades a running paid period, which a lock / cancellation ends
        if (to === 'locked' || to === 'ended') return this.voidsDetails(await this.voidLive(tx, s, 'lock', 'system', ['initial', 'renewal', 'change']));
        if (to === 'cancelled') return this.voidsDetails(await this.voidLive(tx, s, 'owner', 'system', ['renewal', 'change']));
        return null;
      },
    };
  }

  private voidsDetails(v: VoidOutcome[]): Record<string, unknown> | null {
    return v.length
      ? { voids: v.map((x) => (x.orderId !== undefined ? { orderId: x.orderId, number: x.number, kind: x.kind, result: x.result } : { invoiceId: x.invoiceId, number: x.number, kind: x.kind, result: x.result })) }
      : null;
  }

  /**
   * Void the live invoice and / or the live order of these kinds (current environment) through their issuers. Inside
   * the caller's transaction, with the subscription locked. A missing issuer (billing module absent) → nothing (logged).
   */
  async voidLive(tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, reason: LiveVoidReason, actor: string, kinds: readonly string[]): Promise<VoidOutcome[]> {
    const out: VoidOutcome[] = [];
    const inv = await this.liveInvoice(tx, s.id);
    if (inv && kinds.includes(inv.kind)) {
      const issuer = this.issuer();
      if (!issuer) this.log.warn({ msg: 'invoice issuer missing: void skipped', subscriptionId: s.id, invoiceId: inv.id, reason });
      else out.push({ invoiceId: inv.id, number: inv.number, kind: inv.kind, result: await issuer.void(inv.id, reason, actor, tx) });
    }
    const o = await this.liveOrder(tx, s.id);
    if (o && kinds.includes(o.kind)) {
      const issuer = this.orderIssuer();
      if (!issuer) this.log.warn({ msg: 'order issuer missing: void skipped', subscriptionId: s.id, orderId: o.id, reason });
      else out.push({ orderId: o.id, number: o.number, kind: o.kind, result: await issuer.void(o.id, reason, actor, tx) });
    }
    return out;
  }

  /**
   * Issue (invoice mode) or offer (cart mode) the renewal of one subscription when it is due (see the file comment).
   * Its own short transaction: the subscription locked, re-checked, then the issuer (which locks it again in the same
   * transaction). A cart renewal is a local draft: zero Odoo calls.
   */
  async renew(subscriptionId: number, now: Date = new Date(), lc?: LifecycleTimers): Promise<RenewOutcome> {
    const today = cairoToday(now);
    if (!this.issuer() && !this.orderIssuer()) return { kind: 'skip', why: 'no_issuer' };
    return runInPlatformTx(async (tx): Promise<RenewOutcome> => {
      if (!(await billingEnabled(tx))) return { kind: 'skip', why: 'billing_disabled' };
      const mode = await billingModeOf(tx);
      const invoiceIssuer = mode === 'invoice' ? this.issuer() : null;
      const orderIssuer = mode === 'cart' ? this.orderIssuer() : null;
      if (!invoiceIssuer && !orderIssuer) return { kind: 'skip', why: 'no_issuer' };
      const timers = lc ?? (await getSetting('lifecycle', tx));
      const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, subscriptionId)).for('update');
      if (!s) return { kind: 'skip', why: 'not_found' };
      // review 2: a renewal that cannot be issued is a center that will lapse without a way to pay — an ops alert
      const refused = async (why: string): Promise<RenewOutcome> => {
        await this.renewalRefused(tx, s, why, today);
        return { kind: 'refused', why };
      };
      const start = renewalStart(s, today, timers);
      if (!start) return { kind: 'skip', why: 'not_due' };
      // Phase 10 review #1: the next period is paid already (pending from its first day): the one after it waits until
      // that day (a 28-day lead reaches past a prepaid 28-day period; its payment would overwrite the pending period)
      if (s.pendingFrom && start > s.pendingFrom) return { kind: 'skip', why: 'renewal_paid' };
      const env = currentBillingEnv();
      // anything for this period start that is live, paid, refused, or voided by a human blocks an automatic one —
      // invoices and orders alike (a mode switch may have left one of the other kind)
      const ex = await tx.execute(sql`
        select id, state, cancel_reason from billing_invoices
         where environment = ${env} and subscription_id = ${s.id}
           and (state in ('pending', 'open') or (period_start = ${start}::date and not (state in ('cancelled', 'credited')
             and cancel_reason = any(${sql.param([...REISSUABLE_VOIDS])}::text[]))))
         limit 1`);
      if (ex.rows.length) return { kind: 'skip', why: 'exists' };
      const exo = await tx.execute(sql`
        select id from billing_orders
         where environment = ${env} and subscription_id = ${s.id}
           and (state in ('draft', 'awaiting_payment', 'pending') or (period_start = ${start}::date and not (state in ('cancelled', 'expired')
             and cancel_reason = any(${sql.param([...REISSUABLE_ORDER_VOIDS])}::text[]))))
         limit 1`);
      if (exo.rows.length) return { kind: 'skip', why: 'exists' };
      const priceId = s.nextPriceId ?? s.priceId ?? (s.period ? (await activePrice(s.planId, s.period, tx))?.id ?? null : null);
      if (!priceId) return refused('no_price');
      const [price] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, priceId)).limit(1);
      if (!price) return refused('no_price');
      const periodEnd = saasPeriodEnd(start, price.period);
      const dueDate = dueDateFor('renewal', start, today);
      // Phase 10: the renewal bills the price's plan and the packs of the renewal that plan allows (cart mode: lines)
      const plan = await planById(price.planId, tx);
      const addons: Record<string, number> = {};
      if (orderIssuer && plan) {
        const catalog = await addonCatalog(tx);
        for (const [code, q] of Object.entries(saasRenewalAddonQuantities(await addonStates(tx, s.id)))) {
          const e = catalog.get(code);
          if (q > 0 && e && e.addon.active && planAllowsAddon(plan, e.addon)) addons[code] = q;
        }
      }
      let r: IssueInvoiceResult | OfferOrderResult;
      try {
        r = orderIssuer
          ? await orderIssuer.offer({ subscriptionId: s.id, kind: 'renewal', priceId: price.id, periodStart: start, periodEnd, dueDate, actor: 'system', addons }, tx)
          : await invoiceIssuer!.issue({
            subscriptionId: s.id, kind: 'renewal', priceId: price.id, periodStart: start, periodEnd, invoiceDate: today, dueDate, actor: 'system',
          }, tx);
      } catch (e) {
        // IssueError (details_required…): nothing stored; the next tick tries again
        const why = (e as { code?: string }).code ?? (e instanceof Error ? e.message : String(e));
        if (!(e instanceof Error) || e.name !== 'IssueError') throw e;
        return refused(why);
      }
      if (!r.ok) {
        // re-review N3: a center outside the test allowlist (a production deployment on the test environment) is never
        // renewed there by design — a skip, not an alert
        if (r.reason === 'exists' || r.reason === 'not_test_tenant') return { kind: 'skip', why: r.reason };
        return refused(r.reason === 'addon_refused' ? `${r.reason}:${r.why}:${r.addon}` : r.reason);
      }
      if ('orderId' in r) return { kind: 'offered', orderId: r.orderId, periodStart: start, periodEnd, priceId: price.id };
      return { kind: 'issued', invoiceId: r.invoiceId, periodStart: start, periodEnd, priceId: price.id };
    });
  }

  /**
   * Review 2: the ops alert of a renewal the issuer refused (`billing_renewal_refused`, subject `t:<tenant id>` — «المركز
   * رقم …»), ONCE per subscription and Cairo day: the tick asks every 15 minutes, a repeat the same day changes nothing
   * (the next day bumps the open alert's count). In renew()'s transaction.
   */
  private async renewalRefused(tx: PlatformConn, s: Pick<SubscriptionRow, 'id' | 'tenantId'>, why: string, today: string): Promise<void> {
    const subject = `t:${s.tenantId}`;
    // re-review N3: no billing details (a center that never gave them, or after an environment switch) is the owner's to
    // fill in at the checkout — a warning, raised ONCE per subscription (never while another alert of it is open)
    const details = why === 'details_required';
    const seen = details
      ? await tx.execute(sql`select 1 from ops_alerts where kind = 'billing_renewal_refused' and subject = ${subject}
          and (acked_at is null or details->>'why' = 'details_required') limit 1`)
      : await tx.execute(sql`select 1 from ops_alerts where kind = 'billing_renewal_refused' and subject = ${subject}
          and (last_at at time zone 'Africa/Cairo')::date = ${today}::date limit 1`);
    if (seen.rows.length) return;
    this.log.warn({ msg: 'renewal refused', subscriptionId: s.id, why });
    await raiseOpsAlert({ kind: 'billing_renewal_refused', severity: details ? 'warning' : 'critical', subject, details: { why } }, tx);
  }

  /** Subscriptions whose renewal may be due today (renew() decides; a cheap pre-filter for the tick). */
  async renewalCandidates(conn: PlatformConn, today: string, lc: LifecycleTimers): Promise<number[]> {
    const env = currentBillingEnv();
    const r = await conn.execute(sql`
      select id from subscriptions
       where billing_mode = 'invoice' and state in ('active', 'past_due', 'read_only') and current_period_end is not null
         and not cancel_at_period_end and pending_from is null
         and current_period_end <= ${today}::date + (case when period = 'year' then ${lc.renewalLeadDaysYearly} else ${lc.renewalLeadDaysMonthly} end)::int
         and not exists (select 1 from billing_invoices i where i.subscription_id = subscriptions.id and i.environment = ${env}
           and (i.state in ('pending', 'open', 'paid', 'failed') or i.cancel_reason in ('admin', 'odoo', 'missing_in_odoo'))
           and i.period_start = subscriptions.current_period_end + 1)
         and not exists (select 1 from billing_orders o where o.subscription_id = subscriptions.id and o.environment = ${env}
           and (o.state in ('draft', 'awaiting_payment', 'pending', 'paid', 'failed') or o.cancel_reason in ('admin', 'odoo', 'expired'))
           and o.period_start = subscriptions.current_period_end + 1)
       order by id`);
    return (r.rows as { id: number }[]).map((x) => Number(x.id));
  }

  /**
   * The voids the lock / cancellation could not do (a payment was pending then): locked / ended subscriptions with a
   * live initial / renewal invoice or order, cancelled or cancelling (active, cancel_at_period_end) ones with a live
   * renewal — once no payment is under way. Each in its own transaction under the row lock. An order whose reference is
   * still live answers `payment_pending` from its issuer too: it is tried again at the next sweep.
   */
  async voidSweep(now: Date = new Date()): Promise<{ checked: number; queued: number; pending: number }> {
    const out = { checked: 0, queued: 0, pending: 0 };
    if (!this.issuer() && !this.orderIssuer()) return out;
    const env = currentBillingEnv();
    const due = (alias: string, live: SQL) => sql`exists (select 1 from ${sql.raw(alias === 'i' ? 'billing_invoices' : 'billing_orders')} ${sql.raw(alias)}
      where ${sql.raw(alias)}.subscription_id = s.id and ${sql.raw(alias)}.environment = ${env} and ${live}
        and ((s.state in ('locked', 'ended') and ${sql.raw(alias)}.kind in ('initial', 'renewal', 'change'))
          or (s.state = 'cancelled' and ${sql.raw(alias)}.kind in ('renewal', 'change'))
          or (s.state = 'active' and s.cancel_at_period_end and ${sql.raw(alias)}.kind = 'renewal')))`;
    const r = await runInPlatformTx((tx) => tx.execute(sql`
      select s.id from subscriptions s
       where s.billing_mode = 'invoice'
         and (${due('i', sql`i.state in ('pending', 'open')`)} or ${due('o', sql`o.state in ('draft', 'awaiting_payment', 'pending')`)})
       order by s.id`));
    for (const row of r.rows as { id: number }[]) {
      out.checked++;
      await runInPlatformTx(async (tx) => {
        const [s] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, Number(row.id))).for('update');
        if (!s) return;
        const inv = await this.liveInvoice(tx, s.id);
        const ord = await this.liveOrder(tx, s.id);
        const facts = [inv ? offerOfInvoice(inv).facts : null, ord ? offerOfOrder(ord).facts : null].filter((f): f is OfferFacts => f !== null);
        if (!facts.length) return;
        if (facts.some((f) => paymentInProgress(f, now))) {
          out.pending++;
          return;
        }
        // re-checked under the lock: a payment or «الإبقاء على الاشتراك» may have come in since the select
        const cancelling = s.state === 'cancelled' || (s.state === 'active' && s.cancelAtPeriodEnd);
        const locked = s.state === 'locked' || s.state === 'ended';
        if (!locked && !cancelling) return;
        const kinds = locked ? ['initial', 'renewal', 'change'] : s.state === 'cancelled' ? ['renewal', 'change'] : ['renewal'];
        const v = await this.voidLive(tx, s, locked ? 'lock' : 'owner', 'system', kinds);
        for (const x of v) if (x.result === 'queued') out.queued++;
        else if (x.result === 'payment_pending') out.pending++;
      });
    }
    return out;
  }

  /**
   * Phase 10: the owner's renewal choice's billing side (billing ON): packs are renewable in cart mode with mediafish
   * taking lines (read now, before the choice's transaction), and a live renewal billing other lines is voided.
   */
  async renewalHooks(): Promise<RenewalHooks | undefined> {
    if (!(await billingEnabled(platformDb()))) return { packsSellable: false, voidStaleRenewal: async () => null };
    const mode = await billingModeOf(platformDb());
    const packsSellable = mode === 'cart' && (await this.odoo.linesSupported());
    return {
      packsSellable,
      voidStaleRenewal: async (tx, s, expected, actor) => {
        const live = await this.liveOffer(tx, s.id, mode);
        if (!live || live.kind !== 'renewal') return null;
        const lines = await storedLines(tx, live.source === 'order' ? { orderId: live.id } : { invoiceId: live.id });
        const have = addonQuantitiesOf(lines);
        const same = live.priceId === expected.priceId
          && [...new Set([...Object.keys(have), ...Object.keys(expected.addons)])].every((c) => (have[c] ?? 0) === (expected.addons[c] ?? 0));
        if (same) return null;
        if (paymentInProgress(live.facts, new Date())) throw Object.assign(new Error('payment_in_progress'), { why: 'payment_in_progress' });
        const v = await this.voidLive(tx, s, 'plan_change', actor, ['renewal']);
        if (v.some((x) => x.result === 'payment_pending')) throw Object.assign(new Error('payment_in_progress'), { why: 'payment_in_progress' });
        return this.voidsDetails(v);
      },
    };
  }

  /** Phase 10: whether «ترقية الباقة / زيادة المساحة» may be offered on the owner's page now (no Odoo call). */
  async changeState(conn: PlatformConn, s: SubscriptionRow, now: Date = new Date()): Promise<SaasCenterPlanState['change']> {
    const e = await changeEnvOf(conn, this.odoo, this.odoo.cachedLinesSupported(), now);
    const blockedBy = (await changeBlock(conn, s, e, cairoToday(now), now.getTime()))
      ?? ((await segmentPrice(conn, s)).mismatch ? 'period_mismatch' : null) ?? (await this.nothingToBuy(conn, s));
    return { available: blockedBy === null, blockedBy };
  }

  /**
   * Nothing left to buy mid-period: no pricier public plan for the period AND every pack the plan allows at its maximum
   * → `addon_max` (the 20-pack ceiling), else `nothing_to_change`; null while something can be bought.
   */
  private async nothingToBuy(conn: PlatformConn, s: SubscriptionRow): Promise<'addon_max' | 'nothing_to_change' | null> {
    const [cur] = s.priceId ? await conn.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, s.priceId)).limit(1) : [];
    if (!cur) return null;
    const plan = await planById(s.planId, conn);
    if (!plan) return null;
    // a pricier plan that keeps what this one includes (review #7: a change never takes an entitlement away)
    const up = await conn.execute(sql`select p.entitlements from plan_prices pp join plans p on p.id = pp.plan_id
      where pp.active and pp.period = ${cur.period} and pp.amount_gross > ${cur.amountGross} and p.active and p.is_public and p.billable and p.id <> ${s.planId}`);
    const had = readPlanEntitlements(plan.entitlements);
    if ((up.rows as { entitlements: unknown }[]).some((r) => {
      const gets = readPlanEntitlements(r.entitlements);
      return !(Object.keys(had) as (keyof typeof had)[]).some((k) => had[k] && !gets[k]);
    })) return null;
    const rows = await addonStates(conn, s.id);
    let atMax = false;
    for (const [code, e] of await addonCatalog(conn)) {
      if (!e.addon.active || !planAllowsAddon(plan, e.addon) || !e.prices.some((p) => p.period === cur.period)) continue;
      const q = rows.find((r) => r.code === code)?.quantity ?? 0;
      if (q < e.addon.maxQuantity) return null;
      atMax = true;
    }
    return atMax ? 'addon_max' : 'nothing_to_change';
  }

  /**
   * Phase 10 (rule 4): an unpaid `change` order is valid for its Cairo day (its proration counted that day) — voided
   * after it (`repriced`: cancel_order, mediafish first; a live attempt answers payment_pending and waits for the next
   * sweep). Each in its own transaction under the subscription's lock.
   */
  async repricedSweep(now: Date = new Date()): Promise<number> {
    const issuer = this.orderIssuer();
    if (!issuer) return 0;
    const today = cairoToday(now);
    const r = await platformDb().execute(sql`select id, subscription_id from billing_orders where environment = ${currentBillingEnv()} and kind = 'change'
      and state in ('draft', 'awaiting_payment', 'pending') and due_date < ${today}::date order by id limit 500`);
    let queued = 0;
    for (const row of r.rows as { id: number; subscription_id: number }[]) {
      await runInPlatformTx(async (tx) => {
        await tx.execute(sql`select id from subscriptions where id = ${Number(row.subscription_id)} for update`);
        const v = await issuer.void(Number(row.id), 'repriced', 'system', tx);
        if (v === 'queued') queued++;
      });
    }
    return queued;
  }

  /** The owner's cancellation: the open renewal is voided (`owner`); a pending payment leaves it (paying it keeps the subscription). */
  cancelHooks(): CancelHooks {
    return {
      voidRenewal: async (tx, s, actor) => this.voidsDetails(await this.voidLive(tx, s, 'owner', actor, ['renewal'])),
    };
  }

  /** The console overrides with billing ON (see the file comment). */
  overrideHooks(refuse: (why: string) => Error): OverrideHooks {
    const voidOrRefuse = async (tx: PlatformConn, s: SubscriptionRow, reason: LiveVoidReason, actor: SubscriptionActor, kinds: readonly string[]) => {
      const v = await this.voidLive(tx, s, reason, actor, kinds);
      if (v.some((x) => x.result === 'payment_pending')) throw refuse('payment_pending');
      return this.voidsDetails(v);
    };
    // review 2: a live `change` order too — it prorated the plan / packs and the period the override replaces
    const ALL = ['initial', 'renewal', 'reactivation', 'manual', 'change'];
    return {
      onOverride: async (tx, s, action, patch, actor) => {
        switch (action) {
          case 'set-founding':
            // founding is never invoiced: nothing it could still pay may stay open
            return patch.billingMode === 'free' ? voidOrRefuse(tx, s, 'admin', actor, ALL) : null;
          case 'set-plan': {
            if (patch.billingMode === 'free') return voidOrRefuse(tx, s, 'admin', actor, ALL);
            if (patch.nextPriceId !== undefined && patch.planId === undefined) {
              // the next price at renewal: an open renewal of another price is voided, then re-offered (onInvoiceVoided)
              const live = await this.liveOffer(tx, s.id);
              if (live && live.kind === 'renewal' && live.priceId !== patch.nextPriceId) return voidOrRefuse(tx, s, 'plan_change', actor, ['renewal']);
              return null;
            }
            const planChanges = patch.planId !== undefined && patch.planId !== s.planId;
            const priceChanges = patch.priceId !== undefined && patch.priceId !== s.priceId;
            return planChanges || priceChanges ? voidOrRefuse(tx, s, 'plan_change', actor, ALL) : null;
          }
          case 'force-state': {
            const to = patch.state as SubscriptionState | undefined;
            if (to === 'locked' || to === 'ended') return voidOrRefuse(tx, s, 'lock', actor, ['initial', 'renewal', 'change']);
            if (to === 'cancelled') return voidOrRefuse(tx, s, 'admin', actor, ['renewal', 'change']);
            // re-review N6: a change upgrades a RUNNING paid period — past due / read-only it no longer runs
            if (to === 'past_due' || to === 'read_only') return voidOrRefuse(tx, s, 'admin', actor, ['change']);
            return null;
          }
          default:
            return null;
        }
      },
    };
  }
}
