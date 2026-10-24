/**
 * The center owner's billing (API.saas.subscriptionBilling.*, every route @BillingAccess() and owner-only;
 * docs/SAAS-DESIGN.md §3.6, §4.1, §9 W4 page). Nothing here holds a transaction across an Odoo call: decisions are
 * written in short platform transactions, then the worker sends the ops at once (runNow) while the request waits a
 * bounded time.
 *
 *  - view()           what the page shows: whether «الاشتراك الآن» is offered (the first block of SAAS_CHECKOUT_BLOCKS:
 *                     billing off, the kill switch, no healthy Odoo ping within 24 h, the test allowlist, founding,
 *                     a non-billable plan, no price, no billing details, a renewal or a pending payment on the open
 *                     invoice), the prices, the first day a checkout covers, the details, the open invoice (shown = an
 *                     offer: `offered_at`), the last 24 invoices and Odoo's pay methods;
 *  - saveDetails()    «بيانات الفاتورة» → billing_customers + upsert_customer (customers.ts);
 *  - checkout()       «الاشتراك الآن»: the same period again → the existing invoice; another period on an unpaid
 *                     initial / reactivation invoice → it is voided (`plan_change`, confirmed by Odoo) and a new one
 *                     issued; then customer → product → create_invoice are sent now and the pay link is answered. Odoo
 *                     down → 503 billing_unavailable «خدمة الدفع غير متاحة الآن…» (the invoice stays queued; the worker
 *                     keeps trying with the same keys, and a retried checkout picks it up);
 *  - pay()            «الدفع الآن»: refresh_pay_link (the same link; the stored one when Odoo is unreachable), records the
 *                     click (pulled every 60 s for 2 h);
 *  - refresh()        «تحديث حالة الدفع» / the return page `?inv=`: a pull now (at most once per 10 s per invoice), then
 *                     the invoice and the subscription as they are;
 *  - cancelReference() «إلغاء الرقم المرجعي»: cancel_pending_reference (the n-th of the invoice), sent now.
 *
 * Cart payments (billing.mode = cart; B2): view() also answers `mode`, the live ORDER (`openOrder`, shown = an offer:
 * `offered_at`) and `cart` (whether «الاستمرار إلى الدفع» is offered: the checkout's blocks, then `invoice_open` for an
 * invoice-mode invoice still open and `order_open` for a renewal order or a payment in progress; get_config.cart's
 * methods). In invoice mode those are `'invoice'`, null, null and NOTHING else changes (no order is even read).
 * cartContext() is what the order endpoints (orders/order-payment.service.ts) check against.
 *
 * Phase 10: the view adds the plans the owner may choose (`checkout.plans`: public, active, billable, priced — the plan in
 * force `current`, `preferred`: the signup's choice while the center never had a paid period, else the renewal's plan),
 * the add-ons for sale (`checkout.addons`, with the quantity in force)
 * and `checkout.linesSupported` (cart mode and mediafish takes lines: packs and changes are offered only then); every
 * invoice / order DTO carries its lines (lines.ts; a document of an earlier release: its one plan line). The invoice-mode
 * checkout takes `planCode` (packs are cart mode only).
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_BILLING_LIMITS, SAAS_PAYMENT_METHODS, cairoToday,
  type SaasBillingDetails, type SaasCancelReferenceResponse, type SaasCenterBillingView, type SaasCheckoutBlock, type SaasCheckoutResponse,
  type SaasInvoiceRefreshResponse, type SaasPayResponse, type SaasPaymentMethod, type SaasPeriod, type SaasBillingMode,
} from '@ecms/shared';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasPlanPrices, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { saasError } from '../common/messages.js';
import { OdooTransportError } from '../odoo/odoo-client.js';
import { OdooService } from '../odoo/odoo.service.js';
import { planById, type PlanRow } from '../plans/plans.service.js';
import { getSetting } from '../settings/platform-settings.js';
import { SubscriptionsService, type SubscriptionRow } from '../subscriptions/subscriptions.service.js';
import { invoiceById, invoiceByRef, invoicesWhere, recordEvent, type InvoiceRow } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import { customerOf, detailsDto, saveCustomer, type CustomerInput } from './customers.js';
import { currentBillingEnv, tenantAllowedIn } from './deployment.js';
import { ringDoorbell } from './doorbell.js';
import { activePending, invoiceDto } from './dto.js';
import { orderDto } from './orders/order-dto.js';
import { attemptLive, orderPaymentInProgress, ordersWhere, type OrderRow } from './orders/order-rows.js';
import { billingError } from './errors.js';
import { SaasInvoiceIssuerService } from './issuer.js';
import { cancelReferenceOpKey } from './keys.js';
import { ensureOp } from './ops.js';
import { checkoutPlan, dueDateFor, saasPeriodEnd } from './period.js';
import { productCodeOf } from './products.js';
import { addonCatalog, documentLines, documentsLines, invoiceLineDoc, orderLineDoc } from './lines.js';
import { addonStates, includedStorageBytes } from '../subscriptions/plan-state.js';
import {
  SAAS_PLAN_ERRORS, readPlanEntitlements, type SaasCheckoutAddonOption, type SaasCheckoutPlanOption,
} from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { activePrice, planByCode } from '../plans/plans.service.js';
import { saasPlans, signups, tenants } from '../../db/platform.schema.js';

/** A plan's code by id (the order DTO's planCode). */
async function planCodeOf(planId: number): Promise<string | undefined> {
  const [p] = await platformDb().select({ code: saasPlans.code }).from(saasPlans).where(eq(saasPlans.id, planId)).limit(1);
  return p?.code;
}

/** How long a request waits for its ops (customer, product, invoice) before answering billing_unavailable. */
const RUN_NOW_MS = 25_000;
const INVOICES_SHOWN = 24;

interface Context {
  sub: SubscriptionRow;
  plan: PlanRow;
  prices: (typeof saasPlanPrices.$inferSelect)[];
  blockedBy: SaasCheckoutBlock | null;
  /** an existing invoice may be paid (billing on, no kill switch, the test allowlist): «الدفع الآن» may be offered */
  usable: boolean;
  open: InvoiceRow | null;
  /** `platform_settings.billing.mode` */
  mode: SaasBillingMode;
}

/** The cart's view of a center (cart mode): the checkout's blocks, then the open invoice / the live order. */
export interface CartContext extends Context {
  /** the first reason «الاستمرار إلى الدفع» is not offered, null when it is */
  cartBlockedBy: SaasCheckoutBlock | null;
  /** the live order (draft / awaiting payment / pending) of this environment, if any */
  live: OrderRow | null;
}

@Injectable()
export class CenterBillingService {
  constructor(
    private readonly odoo: OdooService,
    private readonly worker: BillingWorker,
    private readonly issuer: SaasInvoiceIssuerService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /* ------------------------------------------------------------------ the page */

  async view(tenantId: number, now: Date = new Date()): Promise<SaasCenterBillingView> {
    const env = currentBillingEnv();
    const c = await this.context(tenantId);
    if (c.open && c.usable && c.open.state === 'open' && !c.open.offeredAt) {
      // the owner sees the open invoice with «الدفع الآن»: a way to pay was offered (RESTRICT_OK, B3)
      await platformDb().execute(sql`update billing_invoices set offered_at = ${now} where id = ${c.open.id} and offered_at is null`);
    }
    const details = (await customerOf(platformDb(), tenantId, env)) ?? (await customerOf(platformDb(), tenantId, env === 'test' ? 'production' : 'test'));
    const invoices = await invoicesWhere(platformDb(), sql`tenant_id = ${tenantId} and environment = ${env}`, INVOICES_SHOWN, sql`created_at desc, id desc`);
    const free = c.sub.billingMode === 'free' || !c.plan.billable;
    const lines = await documentsLines(platformDb(), invoices.map(invoiceLineDoc));
    return {
      environment: env,
      checkout: {
        available: c.blockedBy === null, blockedBy: c.blockedBy,
        periods: c.prices.map((p) => ({ period: p.period, amountGross: p.amountGross, currency: 'EGP' as const })),
        periodStart: free ? null : checkoutPlan(c.sub, cairoToday(now)).periodStart,
        ...(await this.planOptions(c)),
      },
      details: details ? detailsDto(details) : null,
      openInvoice: c.open ? { ...invoiceDto(c.open, c.usable), lines: await documentLines(platformDb(), invoiceLineDoc(c.open)) } : null,
      invoices: invoices.map((i, k) => ({ ...invoiceDto(i, c.usable), lines: lines[k] })),
      payMethods: this.payMethods(),
      // cart payments: invoice mode answers exactly what it did, plus these three
      ...(c.mode === 'cart' ? await this.cartPart(tenantId, now) : { mode: 'invoice' as const, openOrder: null, cart: null }),
    };
  }

  /** The view's cart part (cart mode): the live order (shown = offered) and whether a new payment may start. */
  private async cartPart(tenantId: number, now: Date): Promise<Pick<SaasCenterBillingView, 'mode' | 'openOrder' | 'cart'>> {
    const c = await this.cartContext(tenantId);
    if (c.live && c.usable && c.live.state === 'awaiting_payment' && !c.live.offeredAt) {
      // the owner sees the order with «متابعة»: a way to pay was offered (RESTRICT_OK, B3)
      await platformDb().execute(sql`update billing_orders set offered_at = ${now} where id = ${c.live.id} and offered_at is null`);
    }
    const cartCfg = this.odoo.cachedConfig()?.cart ?? null;
    // the card is in `methods` only when Odoo's card entry is Fawry's plugin (odoo-client.ts); `cardEntry` says why not
    const methods = cartCfg?.methods ?? [];
    return {
      mode: 'cart',
      openOrder: c.live ? { ...orderDto(c.live, c.usable, null, now.getTime()), lines: await documentLines(platformDb(), orderLineDoc(c.live)), planCode: await planCodeOf(c.live.planId) } : null,
      cart: { available: c.cartBlockedBy === null, blockedBy: c.cartBlockedBy, methods, cardEntry: cartCfg?.card_entry ?? null },
    };
  }

  /**
   * Phase 10: the plans the owner may choose (public, active, billable, with an active price; the plan in force too when
   * it is billable), the add-ons for sale (public, active, priced) with the quantity in force, and whether mediafish takes
   * lines (cart mode; the cached get_config — no call on a page view).
   */
  private async planOptions(c: Context): Promise<Pick<SaasCenterBillingView['checkout'], 'plans' | 'addons' | 'linesSupported'>> {
    const conn = platformDb();
    const rows = await conn.select().from(saasPlans).where(sql`${saasPlans.active} and ${saasPlans.billable} and (${saasPlans.isPublic} or ${saasPlans.id} = ${c.sub.planId})`)
      .orderBy(saasPlans.sort, saasPlans.id);
    const prices = await conn.select().from(saasPlanPrices).where(eq(saasPlanPrices.active, true));
    // review 2: the signup's choice only while the center never had a paid period; afterwards the renewal's plan (the next
    // price's, else the price in force's, else the pending one — what renew() and the owner's renewal bill), else the plan
    // in force
    let preferred = c.plan.code;
    if (!c.sub.currentPeriodEnd) {
      const [pref] = await conn.select({ code: signups.planCode }).from(tenants).innerJoin(signups, eq(signups.id, tenants.signupId)).where(eq(tenants.id, c.sub.tenantId)).limit(1);
      if (pref?.code && rows.some((p) => p.code === pref.code && p.isPublic)) preferred = pref.code;
    } else {
      const pid = c.sub.nextPriceId ?? c.sub.priceId;
      const [rp] = pid ? await conn.select({ planId: saasPlanPrices.planId }).from(saasPlanPrices).where(eq(saasPlanPrices.id, pid)).limit(1) : [];
      const renewalPlan = rows.find((p) => p.id === (rp?.planId ?? c.sub.pendingPlanId ?? c.sub.planId));
      if (renewalPlan) preferred = renewalPlan.code;
    }
    const order = { month: 0, year: 1 } as const;
    const plans: SaasCheckoutPlanOption[] = rows.map((p) => ({
      code: p.code, name: p.name, tagline: p.tagline, entitlements: readPlanEntitlements(p.entitlements), includedStorageBytes: includedStorageBytes(p),
      prices: prices.filter((x) => x.planId === p.id).sort((a, b) => order[a.period] - order[b.period]).map((x) => ({ period: x.period, amountGross: x.amountGross })),
      current: p.id === c.sub.planId, preferred: p.code === preferred,
    })).filter((p) => p.prices.length > 0);
    const inForce = Object.fromEntries((await addonStates(conn, c.sub.id)).map((r) => [r.code, r.quantity]));
    const addons: SaasCheckoutAddonOption[] = [...(await addonCatalog(conn)).values()]
      .filter((e) => e.addon.active && e.addon.isPublic && e.prices.length > 0)
      .map((e) => ({
        code: e.addon.code, name: e.addon.name, description: e.addon.description, limitKey: e.addon.limitKey, unitValue: e.addon.unitValue,
        requires: (e.addon.requiresEntitlement as SaasCheckoutAddonOption['requires']) ?? null, maxQuantity: e.addon.maxQuantity,
        prices: e.prices.map((p) => ({ period: p.period, amountGross: p.amountGross, currency: 'EGP' as const })), quantity: inForce[e.addon.code] ?? 0,
      }));
    return { plans, addons, linesSupported: c.mode === 'cart' && this.odoo.cachedLinesSupported() };
  }

  /** The center's cart context (see CartContext): the order endpoints check against it. */
  async cartContext(tenantId: number, conn: PlatformConn = platformDb()): Promise<CartContext> {
    const c = await this.context(tenantId, conn);
    const [live] = await ordersWhere(conn, sql`tenant_id = ${tenantId} and environment = ${currentBillingEnv()} and state in ('draft', 'awaiting_payment', 'pending')`, 1);
    const checks: [SaasCheckoutBlock, boolean][] = [
      ['invoice_open', !!c.open],
      ['order_open', !!live && (live.kind === 'renewal' || attemptLive(live.attempt) || orderPaymentInProgress(live))],
    ];
    // the checkout's own blocks first (billing off … details), never its invoice_open: an open invoice is ours to name
    const base = c.blockedBy === 'invoice_open' ? null : c.blockedBy;
    return { ...c, live: live ?? null, cartBlockedBy: base ?? checks.find(([, b]) => b)?.[0] ?? null };
  }

  /** The methods Odoo offers in this environment (get_config, cached; empty while unknown). */
  private payMethods(): SaasPaymentMethod[] {
    const cfg = this.odoo.cachedConfig();
    const seen = new Set((cfg?.payment_methods ?? []).map((m) => m.code));
    return SAAS_PAYMENT_METHODS.filter((m) => seen.has(m));
  }

  /** The subscription, its plan and prices, the open invoice and the first checkout block. */
  private async context(tenantId: number, conn: PlatformConn = platformDb()): Promise<Context> {
    const env = currentBillingEnv();
    const [sub] = await conn.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    if (!sub) throw saasError('subscription_not_found');
    const plan = (await planById(sub.planId, conn))!;
    const prices = (await conn.select().from(saasPlanPrices).where(and(eq(saasPlanPrices.planId, plan.id), eq(saasPlanPrices.active, true))))
      .sort((a, b) => (a.period === b.period ? 0 : a.period === 'month' ? -1 : 1));
    const [open] = await invoicesWhere(conn, sql`tenant_id = ${tenantId} and environment = ${env} and state in ('pending', 'open')`, 1);
    const billing = await getSetting('billing', conn);
    const ready = await this.odoo.pingReady(conn, new Date(), billing.mode);
    const allowed = await tenantAllowedIn(env, tenantId, conn);
    const hasDetails = !!(await customerOf(conn, tenantId, env)) || !!(await customerOf(conn, tenantId, env === 'test' ? 'production' : 'test'));
    const checks: [SaasCheckoutBlock, boolean][] = [
      ['billing_disabled', !billing.enabled],
      ['kill_switch', env_kill()],
      ['billing_not_ready', !ready],
      ['test_tenant_only', !allowed],
      ['founding', sub.billingMode === 'free'],
      ['plan_not_billable', !plan.billable],
      ['price_not_set', !prices.length],
      ['details_required', !hasDetails],
      // Phase 10 review #1: the next period is paid — nothing more until it starts (the issuers refuse it too)
      ['renewal_paid', !!sub.pendingFrom],
      ['invoice_open', !!open && (open.kind === 'renewal' || open.state === 'pending' || !!activePending(open))],
    ];
    const blockedBy = checks.find(([, b]) => b)?.[0] ?? null;
    // paying an invoice that already exists needs billing on and the allowlist — not a fresh ping (that gates new ones)
    const usable = billing.enabled && !env_kill() && allowed;
    return { sub, plan, prices, blockedBy, usable, open: open ?? null, mode: billing.mode };
  }

  /* ------------------------------------------------------------------ «بيانات الفاتورة» */

  async saveDetails(tenantId: number, userId: number, i: CustomerInput): Promise<SaasBillingDetails> {
    const env = currentBillingEnv();
    const row = await runInPlatformTx((tx) => saveCustomer(tx, tenantId, env, i, `owner:${userId}`), platformDb());
    this.worker.wake();
    return detailsDto(row);
  }

  /* ------------------------------------------------------------------ «الاشتراك الآن» */

  async checkout(tenantId: number, userId: number, period: SaasPeriod, now: Date = new Date(), planCode?: string): Promise<SaasCheckoutResponse> {
    const actor = `owner:${userId}`;
    let c = await this.context(tenantId);
    // cart mode: the owner pays through an order (POST API.saas.subscriptionOrders.create), never a new invoice
    if (c.mode === 'cart') throw billingError('checkout_blocked', { mode: 'cart' });
    if (c.blockedBy && c.blockedBy !== 'invoice_open') throw billingError(c.blockedBy === 'details_required' ? 'details_required' : 'checkout_blocked', { blockedBy: c.blockedBy });
    // Phase 10: another public plan may be chosen (the invoice is its one plan line)
    let price = c.prices.find((p) => p.period === period) ?? null;
    if (planCode && planCode !== c.plan.code) {
      const p = await planByCode(planCode, platformDb());
      if (!p || !p.active || !p.isPublic || !p.billable) throw tableError(SAAS_PLAN_ERRORS, 'plan_not_available', { planCode });
      price = await activePrice(p.id, period, platformDb());
    }
    if (!price) throw billingError('checkout_blocked', { blockedBy: 'price_not_set' });

    if (c.open) {
      if (c.open.period === period && c.open.priceId === price.id) return this.finish(c.open, now);
      if (activePending(c.open)) throw billingError('payment_pending');
      if (c.open.kind === 'renewal' || c.open.state === 'pending') throw billingError('checkout_blocked', { blockedBy: 'invoice_open' });
      // another period before payment: the open invoice is voided (plan_change), confirmed by Odoo before the new one
      const v = await runInPlatformTx((tx) => this.issuer.void(c.open!.id, 'plan_change', actor, tx), platformDb());
      if (v === 'paid') throw billingError('invoice_state_conflict');
      if (v === 'payment_pending') throw billingError('payment_pending');
      if (v === 'queued') {
        const ids = await this.unfinishedOps(sql`kind = 'cancel_invoice' and invoice_id = ${c.open.id}`);
        const [op] = await this.worker.runNow(ids, RUN_NOW_MS);
        const after = await invoiceById(platformDb(), c.open.id);
        if (after?.state === 'paid') throw billingError('invoice_state_conflict');
        if (after && (after.state === 'open' || after.state === 'pending')) {
          // Odoo refused the cancel: it knows of a payment ECMS did not see yet (the pull it queued will tell)
          if (op?.state === 'failed' && op.lastError === 'payment_pending') throw billingError('payment_pending');
          if (op?.state === 'failed' && op.lastError === 'invoice_paid') throw billingError('invoice_state_conflict');
          throw saasError('billing_unavailable');
        }
      }
      c = await this.context(tenantId);
    }

    const today = cairoToday(now);
    const plan = checkoutPlan(c.sub, today);
    const periodEnd = saasPeriodEnd(plan.periodStart, period);
    const r = await runInPlatformTx((tx) => this.issuer.issue({
      subscriptionId: c.sub.id, kind: plan.kind, priceId: price.id, periodStart: plan.periodStart, periodEnd, invoiceDate: today,
      dueDate: dueDateFor(plan.kind, plan.periodStart, today), actor,
    }, tx), platformDb());
    if (!r.ok) {
      if (r.reason === 'exists' && r.invoiceId) {
        const inv = await invoiceById(platformDb(), r.invoiceId);
        if (inv && inv.period === period && (inv.state === 'pending' || inv.state === 'open')) return this.finish(inv, now);
        throw billingError('checkout_blocked', { blockedBy: 'invoice_open' });
      }
      const blockedBy: SaasCheckoutBlock = r.reason === 'free_plan' ? 'founding' : r.reason === 'billing_disabled' ? 'billing_disabled'
        : r.reason === 'not_test_tenant' ? 'test_tenant_only' : r.reason === 'renewal_paid' ? 'renewal_paid' : 'price_not_set';
      throw billingError('checkout_blocked', { blockedBy });
    }
    return this.finish((await invoiceById(platformDb(), r.invoiceId))!, now);
  }

  /** Send a pending invoice's ops now, then answer the invoice and its pay link (the checkout counts as a pay click). */
  private async finish(inv: InvoiceRow, now: Date): Promise<SaasCheckoutResponse> {
    if (inv.state === 'pending') {
      const code = await this.productCodeOfInvoice(inv);
      const ids = await this.unfinishedOps(sql`(kind = 'upsert_customer' and tenant_id = ${inv.tenantId})
        or (kind = 'upsert_product' and subject_ref = ${code}) or (kind = 'create_invoice' and invoice_id = ${inv.id})`);
      await this.worker.runNow(ids, RUN_NOW_MS);
      inv = (await invoiceById(platformDb(), inv.id))!;
      if (inv.state === 'pending') throw saasError('billing_unavailable');
    }
    if (inv.state === 'failed') throw billingError('invoice_not_payable');
    if (inv.state !== 'open') throw billingError('invoice_state_conflict');
    if (inv.reconcileStatus === 'mismatch') throw billingError('invoice_not_payable');
    await platformDb().execute(sql`update billing_invoices set pay_clicked_at = ${now}, offered_at = coalesce(offered_at, ${now}), updated_at = now() where id = ${inv.id}`);
    inv = { ...inv, payClickedAt: now, offeredAt: inv.offeredAt ?? now };
    return { invoice: invoiceDto(inv, true), payUrl: inv.payUrl ?? null };
  }

  /* ------------------------------------------------------------------ «الدفع الآن» */

  async pay(tenantId: number, ref: string, now: Date = new Date()): Promise<SaasPayResponse> {
    const inv = await this.ownInvoice(tenantId, ref);
    const c = await this.context(tenantId);
    if (!c.usable) throw billingError('invoice_not_payable', { blockedBy: c.blockedBy });
    if (inv.state === 'paid' || inv.state === 'cancelled' || inv.state === 'credited') throw billingError('invoice_state_conflict');
    if (inv.state !== 'open') throw billingError('invoice_not_payable');
    if (activePending(inv)) throw billingError('payment_pending');
    if (inv.reconcileStatus === 'mismatch') throw billingError('invoice_not_payable');
    let url = inv.payUrl;
    const client = await this.odoo.client(platformDb());
    if (client) {
      try {
        const r = await this.odoo.billingSlot(() => client.refreshPayLink(inv.ref));
        if (r.outcome.kind === 'ok' && r.data) url = r.data.pay_url;
        else if (r.outcome.kind === 'error' && (r.outcome.error === 'invoice_paid' || r.outcome.error === 'invoice_cancelled')) {
          // Odoo knows more than ECMS: learn it now and tell the owner
          await this.pullNow(inv, 'admin');
          throw billingError('invoice_state_conflict');
        }
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        // the link is stable (Odoo keeps the token): the stored one still opens the pay page
      }
    }
    if (!url) throw saasError('billing_unavailable');
    await platformDb().execute(sql`update billing_invoices set pay_url = ${url}, pay_clicked_at = ${now}, offered_at = coalesce(offered_at, ${now}), updated_at = now()
      where id = ${inv.id} and state = 'open'`);
    return { payUrl: url };
  }

  /* ------------------------------------------------------------------ «تحديث حالة الدفع» */

  async refresh(tenantId: number, ref: string, now: Date = new Date()): Promise<SaasInvoiceRefreshResponse> {
    let inv = await this.ownInvoice(tenantId, ref);
    const fresh = inv.lastPulledAt && now.getTime() - inv.lastPulledAt.getTime() < SAAS_BILLING_LIMITS.refreshMinSec * 1000;
    if (!fresh && inv.state !== 'pending' && inv.state !== 'failed') inv = await this.pullNow(inv, 'return');
    const c = await this.context(tenantId);
    return { invoice: invoiceDto(inv, c.usable), subscription: await this.subscriptions.centerView(tenantId) };
  }

  /** Ring the doorbell for one invoice and run its pull now (bounded); the invoice as it is afterwards. */
  private async pullNow(inv: InvoiceRow, source: 'return' | 'admin'): Promise<InvoiceRow> {
    await runInPlatformTx(async (tx) => {
      await ringDoorbell(tx, { source, eventId: null, type: source === 'return' ? 'return' : 'refresh', environment: inv.environment, invoiceRef: inv.ref });
    }, platformDb());
    const ids = await this.unfinishedOps(sql`kind = 'pull_invoice' and invoice_id = ${inv.id} and state = 'pending'`);
    await this.worker.runNow(ids, 15_000);
    return (await invoiceById(platformDb(), inv.id)) ?? inv;
  }

  /* ------------------------------------------------------------------ «إلغاء الرقم المرجعي» */

  async cancelReference(tenantId: number, ref: string, actor: string): Promise<SaasCancelReferenceResponse> {
    const inv = await this.ownInvoice(tenantId, ref);
    const c = await this.context(tenantId);
    return { invoice: invoiceDto(await cancelPendingReference(this.worker, inv, actor), c.usable) };
  }

  /* ------------------------------------------------------------------ helpers */

  /** An invoice of this center in the current environment (404 otherwise: never another center's). */
  private async ownInvoice(tenantId: number, ref: string): Promise<InvoiceRow> {
    const inv = await invoiceByRef(platformDb(), ref);
    if (!inv || inv.tenantId !== tenantId || inv.environment !== currentBillingEnv()) throw billingError('invoice_not_found');
    return inv;
  }

  private async productCodeOfInvoice(inv: InvoiceRow): Promise<string> {
    const [price] = await platformDb().select().from(saasPlanPrices).where(eq(saasPlanPrices.id, inv.priceId)).limit(1);
    return price ? productCodeOf(price) : '';
  }

  /** Unfinished ops of the current environment matching `where`, in the order they must run. */
  private async unfinishedOps(where: SQL): Promise<number[]> {
    const r = await platformDb().execute(sql`
      select id from billing_ops where environment = ${currentBillingEnv()} and state in ('pending', 'in_flight', 'in_doubt') and (${where})
       order by case kind when 'upsert_customer' then 0 when 'upsert_product' then 1 else 2 end, id`);
    return (r.rows as { id: number }[]).map((x) => Number(x.id));
  }
}

const env_kill = (): boolean => env().BILLING_KILL_SWITCH;

/**
 * cancel_pending_reference (§10.8) for the owner or a console action: the unfinished one of the invoice is reused, else
 * the n-th of the invoice is queued (a reference issued after a cancellation needs a new key); sent now. 409
 * no_pending_reference when there is none; 503 billing_unavailable when Odoo could not answer in time (it is retried).
 */
export async function cancelPendingReference(worker: BillingWorker, inv: InvoiceRow, actor: string): Promise<InvoiceRow> {
  if (inv.state !== 'open') throw billingError(inv.state === 'paid' ? 'invoice_state_conflict' : 'invoice_not_payable');
  if (!inv.pendingReference) throw billingError('no_pending_reference');
  const opId = await runInPlatformTx(async (tx) => {
    const r = await tx.execute(sql`select id, state from billing_ops where invoice_id = ${inv.id} and kind = 'cancel_pending_reference' order by id desc`);
    const list = r.rows as { id: number; state: string }[];
    const unfinished = list.find((x) => x.state === 'pending' || x.state === 'in_flight' || x.state === 'in_doubt');
    if (unfinished) return Number(unfinished.id);
    const key = cancelReferenceOpKey(inv.environment, inv.ref, list.length + 1);
    const { row } = await ensureOp(tx, {
      kind: 'cancel_pending_reference', environment: inv.environment, subjectRef: inv.ref, opKey: key, tenantId: inv.tenantId, invoiceId: inv.id,
      params: { idempotency_key: key, ecms_invoice_ref: inv.ref },
    });
    await recordEvent(tx, { source: 'admin', type: 'cancel_reference', environment: inv.environment, invoiceRef: inv.ref, outcome: `requested:${actor.split(':')[0]}` });
    return row.id;
  }, platformDb());
  const [op] = await worker.runNow([opId], RUN_NOW_MS);
  if (op && (op.state === 'pending' || op.state === 'in_doubt' || op.state === 'in_flight')) throw saasError('billing_unavailable');
  if (op?.state === 'failed' && op.lastError === 'invoice_not_found') throw billingError('invoice_not_found');
  const after = (await invoiceById(platformDb(), inv.id)) ?? inv;
  if (op?.result && (op.result as { error?: string }).error === 'no_pending_reference') throw billingError('no_pending_reference');
  return after;
}
