/**
 * The center owner's cart payments (API.saas.subscriptionOrders.*; docs/CART-PAYMENTS-PLAN.md §B.4). Synchronous:
 * init_payment / poll_payment / the reads are sent while the request waits (under OdooService.paymentSlot()), never
 * through the outbox; create_order and reset_payment are ops run now (the worker), so their keys survive a crash.
 * Nothing here holds a transaction across an Odoo call.
 *
 *  - create()   «الاستمرار إلى الدفع»: the checkout's checks (cart mode, billing usable, the center's blocks); the live
 *               order of the same period is reused, another period on an unpaid initial / reactivation order voids it
 *               (plan_change, Odoo first); then offer() + create_order run now (25 s) → the order and its methods;
 *  - pay()      one method: (1) checks — the order is this center's, cart mode, billing usable (the kill switch → 503),
 *               not paid / void / mismatched, no live attempt (409 payment_in_progress), the card limits (≤ 10 card
 *               attempts and ≤ 5 declines per tenant and hour → 429 too_many_attempts + ops_alert billing_card_abuse);
 *               a draft is created first; (2) the INTENT in a short transaction — attempt_no + 1, `attempt {key, n,
 *               method, state: 'starting'}`, pay_started_at, the event `init_payment:start` — with NO input data;
 *               (3) the call: init_payment under paymentSlot (90 s), its data built in the call and the input wiped
 *               after it; a network failure is retried once with the same key (Odoo replays); a timeout or 409
 *               request_in_progress → `checking` (the result page settles it); (4) the reply's order is applied
 *               (order-apply.ts) and the step answered — a 3DS URL only on an allowlisted Fawry host, a QR only as a
 *               `data:` image, a deep link only `myfawry://` / `fawry://`;
 *  - poll()     poll_payment + apply, at most one live call per order every 10 s (the stored state meanwhile);
 *  - reset()    «البدء من جديد»: reset_payment (the n-th of the order), run now;
 *  - addCard()  «إضافة بطاقة جديدة» (v1.3, docs/ODOO-ECMS-API.md §23): the same checks as pay() (a draft created first),
 *               the card offered, then Odoo's start_card_tokenization under paymentSlot (20 s) with the center's card
 *               page as its return URL → Fawry's plugin page (https on a FAWRY_REDIRECT_HOSTS host, the plugin's path:
 *               isFawryPluginUrl) for a top-level navigation; nothing of it is stored;
 *  - savedCards() / deleteSavedCard(): list_saved_cards / delete_saved_card of the center's customer.
 * Phase 10 (docs/CONTRACTS.md «Phase 10 — step 0» rules 3–4; plan-change.ts, lines.ts):
 *  - create() takes the plan (`planCode`, absent = the plan in force) and the packs (`addons`: the WHOLE quantities of the
 *    period; absent = none for a new period, the renewal's choices for a renewal) — the order's lines; packs need
 *    mediafish's lines (409 lines_unsupported) and fit get_config.cart.max_lines (review 2); a non-public add-on is never
 *    sold by code, only renewed up to the packs held (404 addon_not_found). The live order is reused only when its period,
 *    price AND packs match;
 *  - quote() — POST change/quote: the prorated SaasChangeQuote (stores nothing);
 *  - change() — POST change: the quote again, `expectedGross` must equal its total (409 change_quote_changed with the new
 *    quote), a live unpaid renewal / earlier change voided first (`plan_change`, mediafish confirms before the
 *    create_order: one open order per customer), then a `change` order (period [today, the period end], due today,
 *    expiring at the end of the Cairo day + 2) created in mediafish now → the usual pay routes.
 * PCI (docs/PCI.md): since v1.3 no card data ever reaches ECMS — a card is typed on Fawry's plugin page and paid by its
 * Odoo token id (no CVV). A wallet phone exists only in the WalletPhone of one request; nothing of it reaches
 * billing_ops, billing_calls, billing_events, subscription_events (only `{method, n}`), platform_audit or a log line;
 * every answer of these routes is no-store (pci.ts).
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  SAAS_PLAN_ERRORS, saasRenewalAddonQuantities, toPiastres, type SaasChangeQuote, type SaasChangeRequest, type SaasCreateOrderRequest,
} from '@ecms/shared';
import {
  MYFAWRY_DEEP_LINK_RE, SAAS_CART_METHODS, SAAS_ORDER_LIMITS, cairoToday, cardEntryOffersCard, isFawryPluginUrl, isFawryRedirectUrl,
  type Lang, type OdooEnvironment, type OdooInitPaymentData, type OdooPaymentAttemptError, type OdooPaymentMethodInfo, type SaasCardAddResponse, type SaasCartMethod,
  type SaasCartMethodOption, type SaasOrderAttempt, type SaasOrderView, type SaasPayDisplay, type SaasPayStep, type SaasPeriod, type SaasSavedCardsResponse,
} from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { env, isProd } from '../../../config/env.js';
import { runInPlatformTx } from '../../../core/tenancy/tenant-context.js';
import { platformDb } from '../../../db/platform-db.js';
import { tableError } from '../../../core/http/errors.js';
import { activePrice, planByCode, planById, type PlanRow, type PriceRow } from '../../plans/plans.service.js';
import { addonStates } from '../../subscriptions/plan-state.js';
import { addonCatalog, addonPriceFor, addonQuantitiesOf, documentLines, heldQuantities, orderLineDoc, planAllowsAddon, storedLines } from '../lines.js';
import { changeEnvOf, changeExpiresAt, computeQuote, liveOrderOf, voidableForChange } from '../plan-change.js';
import { saasPlanPrices, saasSubscriptions, tenants } from '../../../db/platform.schema.js';
import { raiseOpsAlert } from '../../../platform/ops-alerts.js';
import { saasError } from '../../common/messages.js';
import { OdooTransportError } from '../../odoo/odoo-client.js';
import { OdooService } from '../../odoo/odoo.service.js';
import { getSetting } from '../../settings/platform-settings.js';
import { writeEvent } from '../../subscriptions/subscriptions.service.js';
import { invoiceById, recordEvent } from '../apply.js';
import { BillingWorker } from '../billing-worker.js';
import { CenterBillingService } from '../center-billing.service.js';
import { customerOf } from '../customers.js';
import { currentBillingEnv } from '../deployment.js';
import { billingError } from '../errors.js';
import { IssueError } from '../issuer.js';
import { enqueueOrderPull, ensureOp } from '../ops.js';
import { checkoutPlan, dueDateFor, saasPeriodEnd } from '../period.js';
import { SinkResolver } from '../sink.js';
import type { WalletPhone } from './card-input.js';
import { applyOrderPulled } from './order-apply.js';
import { orderDto } from './order-dto.js';
import { SaasOrderIssuerService, cardReturnUrlFor } from './order-issuer.js';
import { deleteSavedCardKey, initPaymentKey, resetPaymentOpKey } from './order-keys.js';
import { attemptLive, attemptStale, lockOrder, orderById, orderByRef, type OrderRow } from './order-rows.js';

/** One method's input, as the controller parsed it (a wallet phone in its wrapper; a card is a saved card's token id). */
export type PayInput =
  | { method: 'card'; tokenId: number }
  | { method: 'wallet'; subtype: 'r2p'; phone: WalletPhone }
  | { method: 'wallet'; subtype: 'qr' }
  | { method: 'pay_at_fawry' }
  | { method: 'myfawry' };

const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const METHODS_TTL_MS = 60_000;

const wipe = (i: PayInput): void => {
  if ('phone' in i) i.phone.wipe();
};

@Injectable()
export class OrderPaymentService {
  private readonly log = new Logger('BillingPay');
  private readonly methodsCache = new Map<string, { at: number; methods: SaasCartMethodOption[] }>();

  constructor(
    private readonly odoo: OdooService,
    private readonly worker: BillingWorker,
    private readonly issuer: SaasOrderIssuerService,
    private readonly center: CenterBillingService,
    private readonly sinks: SinkResolver,
  ) {}

  /* ------------------------------------------------------------------ «الاستمرار إلى الدفع» */

  async create(tenantId: number, userId: number, period: SaasPeriod, now: Date = new Date(), choice: Pick<SaasCreateOrderRequest, 'planCode' | 'addons'> = {}): Promise<SaasOrderView> {
    const actor = `owner:${userId}`;
    await this.assertCartMode();
    let c = await this.center.cartContext(tenantId);
    if (c.cartBlockedBy && c.cartBlockedBy !== 'order_open') {
      throw billingError(c.cartBlockedBy === 'details_required' ? 'details_required' : 'checkout_blocked', { blockedBy: c.cartBlockedBy });
    }
    const today = cairoToday(now);
    const linesOk = await this.odoo.linesSupported();
    const sel = await this.selection(c.sub, period, choice, checkoutPlan(c.sub, today).kind, linesOk);
    const price = sel.price;
    if (c.live && attemptLive(c.live.attempt) && attemptStale(c.live.attempt)) {
      // an attempt whose init_payment never answered: Odoo settles it first
      await this.pullNow(c.live);
      c = await this.center.cartContext(tenantId);
    }
    if (c.live) {
      const sameLines = c.live.period === period && c.live.priceId === price.id && sameQuantities(addonQuantitiesOf(await storedLines(platformDb(), { orderId: c.live.id })), sel.addons);
      if (sameLines && c.live.kind !== 'change') return this.sendAndView(c.live, c.usable, now, linesOk);
      if (attemptLive(c.live.attempt)) throw billingError('payment_in_progress');
      if (c.live.kind === 'renewal') throw billingError('checkout_blocked', { blockedBy: 'order_open' });
      // another period / plan / packs before payment: the order is voided (plan_change), Odoo first, before the new one
      const liveId = c.live.id;
      const v = await runInPlatformTx((tx) => this.issuer.void(liveId, 'plan_change', actor, tx), platformDb());
      if (v === 'paid') throw billingError('order_state_conflict');
      if (v === 'payment_pending') throw billingError('payment_in_progress');
      const ids = await this.unfinishedOps(sql`kind = 'cancel_order' and order_id = ${liveId}`);
      if (ids.length) await this.worker.runNow(ids, SAAS_ORDER_LIMITS.createRunNowMs);
      const after = await orderById(platformDb(), liveId);
      if (after?.state === 'paid') throw billingError('order_state_conflict');
      if (after && (after.state === 'awaiting_payment' || after.state === 'pending' || after.state === 'draft')) throw saasError('billing_unavailable');
      c = await this.center.cartContext(tenantId);
    }
    const plan = checkoutPlan(c.sub, today);
    const r = await runInPlatformTx((tx) => this.issuer.offer({
      subscriptionId: c.sub.id, kind: plan.kind, priceId: price.id, periodStart: plan.periodStart, periodEnd: saasPeriodEnd(plan.periodStart, period),
      dueDate: dueDateFor(plan.kind, plan.periodStart, today), actor, addons: sel.addons,
    }, tx), platformDb()).catch((e: unknown) => {
      if (e instanceof IssueError && e.code === 'details_required') throw billingError('details_required');
      throw e;
    });
    if (!r.ok) {
      if (r.reason === 'exists' && r.orderId) {
        const o = await orderById(platformDb(), r.orderId);
        if (o && o.period === period && (o.state === 'draft' || o.state === 'awaiting_payment' || o.state === 'pending')) return this.sendAndView(o, c.usable, now, linesOk);
        throw billingError('checkout_blocked', { blockedBy: 'order_open' });
      }
      if (r.reason === 'exists') throw billingError('checkout_blocked', { blockedBy: 'invoice_open' });
      if (r.reason === 'addon_refused') {
        throw r.why === 'addon_needs_plan' ? tableError(SAAS_PLAN_ERRORS, 'addon_needs_learning_plan', { addon: r.addon })
          : r.why === 'addon_max' ? tableError(SAAS_PLAN_ERRORS, 'addon_quantity_invalid', { addon: r.addon }) : tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: r.addon });
      }
      const blockedBy = r.reason === 'free_plan' ? 'founding' : r.reason === 'billing_disabled' ? 'billing_disabled' : r.reason === 'not_test_tenant' ? 'test_tenant_only'
        : r.reason === 'renewal_paid' ? 'renewal_paid' : 'price_not_set';
      throw billingError('checkout_blocked', { blockedBy });
    }
    return this.sendAndView((await orderById(platformDb(), r.orderId))!, c.usable, now, linesOk);
  }

  /**
   * The checkout's choice (Phase 10): the plan (absent = the plan in force — for a RENEWAL the renewal's plan: next_price_id's,
   * else the pending period's / the price in force's, so a downgrade chosen with PUT renewal is what the page pays; another
   * one must be public, active and billable — 409 plan_not_available), its active price for the period (409
   * checkout_blocked price_not_set), the packs
   * (absent: none for a new period, the renewal's choices for a renewal; each known — 404 addon_not_found —, within its
   * max — 422 addon_quantity_invalid —, allowed by the plan — 409 addon_needs_learning_plan —, priced, and only when
   * mediafish takes lines — 409 lines_unsupported).
   */
  private async selection(
    sub: { id: number; planId: number; priceId: number | null; nextPriceId: number | null; pendingPlanId: number | null },
    period: SaasPeriod, choice: Pick<SaasCreateOrderRequest, 'planCode' | 'addons'>, kind: string, linesOk: boolean,
  ): Promise<{ plan: PlanRow; price: PriceRow; addons: Record<string, number> }> {
    const conn = platformDb();
    let currentId = sub.planId;
    if (kind === 'renewal') {
      const pid = sub.nextPriceId ?? sub.priceId;
      const [rp] = pid ? await conn.select({ planId: saasPlanPrices.planId }).from(saasPlanPrices).where(eq(saasPlanPrices.id, pid)).limit(1) : [];
      currentId = rp?.planId ?? sub.pendingPlanId ?? sub.planId;
    }
    const current = (await planById(currentId, conn))!;
    let plan = current;
    if (choice.planCode && choice.planCode !== current.code) {
      const p = await planByCode(choice.planCode, conn);
      if (!p || !p.active || !p.isPublic || !p.billable) throw tableError(SAAS_PLAN_ERRORS, 'plan_not_available', { planCode: choice.planCode });
      plan = p;
    }
    const price = await activePrice(plan.id, period, conn);
    if (!price) throw billingError('checkout_blocked', { blockedBy: 'price_not_set' });
    const catalog = await addonCatalog(conn);
    let wanted: Record<string, number>;
    if (choice.addons) wanted = { ...choice.addons };
    else if (kind === 'renewal') {
      wanted = saasRenewalAddonQuantities(await addonStates(conn, sub.id));
      for (const [code, e] of catalog) if (!planAllowsAddon(plan, e.addon)) delete wanted[code];
    } else wanted = {};
    const addons: Record<string, number> = {};
    let held: Record<string, number> | null = null;
    for (const [code, q] of Object.entries(wanted)) {
      const e = catalog.get(code);
      if (!e || !e.addon.active) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
      // review 2: a non-public add-on is never sold by code — the packs of it the center holds may renew, never more
      if (!e.addon.isPublic && q > ((held ??= heldQuantities(await addonStates(conn, sub.id)))[code] ?? 0)) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
      if (!Number.isInteger(q) || q < 0 || q > e.addon.maxQuantity) throw tableError(SAAS_PLAN_ERRORS, 'addon_quantity_invalid', { addon: code, max: e.addon.maxQuantity });
      if (q === 0) continue;
      if (!planAllowsAddon(plan, e.addon)) throw tableError(SAAS_PLAN_ERRORS, 'addon_needs_learning_plan', { requires: e.addon.requiresEntitlement });
      if (!addonPriceFor(e, period)) throw billingError('checkout_blocked', { blockedBy: 'price_not_set' });
      addons[code] = q;
    }
    // mediafish review: the plan line + one per pack, within the lines one mediafish order takes (get_config.cart.max_lines)
    if (Object.keys(addons).length && (!linesOk || 1 + Object.keys(addons).length > this.odoo.maxLines())) throw tableError(SAAS_PLAN_ERRORS, 'lines_unsupported');
    return { plan, price, addons };
  }

  /* ------------------------------------------------------------------ «ترقية الباقة / زيادة المساحة» (Phase 10) */

  /** POST change/quote: the prorated price of an upgrade / packs added now (nothing stored). */
  async quote(tenantId: number, req: SaasChangeRequest, now: Date = new Date()): Promise<SaasChangeQuote> {
    const linesOk = await this.odoo.linesSupported();
    const e = await changeEnvOf(platformDb(), this.odoo, linesOk, now);
    const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    if (!sub) throw saasError('subscription_not_found');
    return (await computeQuote(platformDb(), sub, req, e, cairoToday(now), now.getTime())).quote;
  }

  /** POST change: a `change` order for the quote the owner confirmed (see the file comment). */
  async change(tenantId: number, userId: number, req: SaasChangeRequest, now: Date = new Date()): Promise<SaasOrderView> {
    const actor = `owner:${userId}`;
    const today = cairoToday(now);
    const linesOk = await this.odoo.linesSupported();
    const e = await changeEnvOf(platformDb(), this.odoo, linesOk, now);
    const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
    if (!sub) throw saasError('subscription_not_found');
    const first = await computeQuote(platformDb(), sub, req, e, today, now.getTime());
    const confirm = (q: SaasChangeQuote): void => {
      // a v1.3 mediafish: the contract's own refusal (packs and changes wait for order lines)
      if (q.blockedBy === 'lines_unsupported') throw tableError(SAAS_PLAN_ERRORS, 'lines_unsupported');
      if (!q.available) throw tableError(SAAS_PLAN_ERRORS, 'plan_change_blocked', { why: q.blockedBy });
      if (typeof req.expectedGross !== 'number' || !Number.isFinite(req.expectedGross) || toPiastres(req.expectedGross) !== toPiastres(q.totalGross)) {
        throw tableError(SAAS_PLAN_ERRORS, 'change_quote_changed', { quote: q });
      }
    };
    confirm(first.quote);
    if (first.voids) {
      // mediafish keeps one open order per customer: the unpaid renewal (re-offered after) / earlier change goes first
      const liveId = first.voids.id;
      const v = await runInPlatformTx((tx) => this.issuer.void(liveId, 'plan_change', actor, tx), platformDb());
      if (v === 'paid') throw billingError('order_state_conflict');
      if (v === 'payment_pending') throw tableError(SAAS_PLAN_ERRORS, 'plan_change_blocked', { why: 'payment_in_progress' });
      const ids = await this.unfinishedOps(sql`kind = 'cancel_order' and order_id = ${liveId}`);
      if (ids.length) await this.worker.runNow(ids, SAAS_ORDER_LIMITS.createRunNowMs);
      const after = await orderById(platformDb(), liveId);
      if (after?.state === 'paid') throw billingError('order_state_conflict');
      if (after && (after.state === 'awaiting_payment' || after.state === 'pending' || after.state === 'draft')) throw saasError('billing_unavailable');
    }
    const r = await runInPlatformTx(async (tx) => {
      // under the subscription's lock: the quote again (the day, a price or the subscription may have moved meanwhile)
      const [locked] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, sub.id)).for('update');
      const q = await computeQuote(tx, locked!, req, e, today, now.getTime());
      confirm(q.quote);
      // the void above re-offers the renewal after its commit (a lifecycle kick): a renewal DRAFT offered meanwhile (never
      // sent to mediafish) is withdrawn here, locally, in this transaction — it is offered again once the change ends
      const raced = await liveOrderOf(tx, sub.id);
      if (raced && raced.kind === 'renewal' && raced.state === 'draft' && voidableForChange(raced, now.getTime())) await this.issuer.void(raced.id, 'plan_change', actor, tx);
      return this.issuer.offer({
        subscriptionId: sub.id, kind: 'change', priceId: q.planPrice!.id, periodStart: q.quote.periodStart!, periodEnd: q.quote.periodEnd!, dueDate: today,
        actor, lines: q.lines, expiresAt: changeExpiresAt(today),
      }, tx);
    }, platformDb()).catch((err: unknown) => {
      if (err instanceof IssueError && err.code === 'details_required') throw billingError('details_required');
      throw err;
    });
    if (!r.ok) {
      if (r.reason === 'exists') throw saasError('billing_unavailable');
      throw tableError(SAAS_PLAN_ERRORS, 'plan_change_blocked', { why: r.reason === 'no_price' ? 'price_not_set' : 'billing_unavailable' });
    }
    const c = await this.center.cartContext(tenantId);
    return this.sendAndView((await orderById(platformDb(), r.orderId))!, c.usable, now, linesOk);
  }

  /** A draft's create_order (and its upserts) sent now; the order then offered and answered with its methods. */
  private async sendAndView(o: OrderRow, usable: boolean, now: Date, linesOk?: boolean): Promise<SaasOrderView> {
    o = await this.ensureCreated(o, linesOk);
    await platformDb().execute(sql`update billing_orders set offered_at = coalesce(offered_at, ${now}), updated_at = now() where id = ${o.id}`);
    return this.viewOf((await orderById(platformDb(), o.id)) ?? o, usable);
  }

  /** create_order run now for a draft (503 billing_unavailable when Odoo could not answer in time; the worker goes on). */
  private async ensureCreated(o: OrderRow, linesOk?: boolean): Promise<OrderRow> {
    if (o.state !== 'draft') return o;
    if (env().BILLING_KILL_SWITCH) throw saasError('billing_unavailable');
    const lines = linesOk ?? (await this.odoo.linesSupported());
    const ids = await runInPlatformTx(async (tx) => {
      const locked = await lockOrder(tx, o.id);
      return locked && locked.state === 'draft' ? this.issuer.ensureCreateOp(tx, locked, { linesOk: lines }) : [];
    }, platformDb()).catch((e: unknown) => {
      if (e instanceof IssueError && e.code === 'details_required') throw billingError('details_required');
      if (e instanceof IssueError && e.code === 'lines_unsupported') throw tableError(SAAS_PLAN_ERRORS, 'lines_unsupported');
      throw e;
    });
    if (ids.length) await this.worker.runNow(ids, SAAS_ORDER_LIMITS.createRunNowMs);
    const after = (await orderById(platformDb(), o.id)) ?? o;
    if (after.state === 'draft') throw saasError('billing_unavailable');
    if (after.state === 'failed') throw billingError('order_not_payable');
    return after;
  }

  /* ------------------------------------------------------------------ reading */

  async view(tenantId: number, ref: string, now: Date = new Date()): Promise<SaasOrderView> {
    const o = await this.ownOrder(tenantId, ref);
    const c = await this.center.cartContext(tenantId);
    if (c.usable && o.state === 'awaiting_payment' && !o.offeredAt) {
      await platformDb().execute(sql`update billing_orders set offered_at = ${now} where id = ${o.id} and offered_at is null`);
    }
    return this.viewOf(o, c.usable);
  }

  private async viewOf(o: OrderRow, usable: boolean, display: SaasPayDisplay | null = null): Promise<SaasOrderView> {
    const mirror = o.invoiceId ? await invoiceById(platformDb(), o.invoiceId) : null;
    // Phase 10: the order's lines and plan (the mirror's lines are its order's)
    const lines = await documentLines(platformDb(), orderLineDoc(o));
    const plan = await planById(o.planId, platformDb());
    const dto = orderDto(o, usable, mirror);
    return {
      environment: o.environment as OdooEnvironment, order: { ...dto, lines, planCode: plan?.code, invoice: dto.invoice ? { ...dto.invoice, lines } : null },
      methods: await this.methods(o), display,
    };
  }

  /** The methods Odoo offers this order (list_payment_methods, 60 s per order; get_config.cart's when it cannot answer). */
  private async methods(o: OrderRow): Promise<SaasCartMethodOption[]> {
    if (o.state !== 'awaiting_payment' && o.state !== 'pending') return [];
    const hit = this.methodsCache.get(o.ref);
    if (hit && Date.now() - hit.at < METHODS_TTL_MS) return hit.methods;
    const fallback = (): SaasCartMethodOption[] => (this.odoo.cachedConfig()?.cart?.methods ?? []).map((code) => ({ code }));
    const client = await this.odoo.client();
    if (!client) return fallback();
    try {
      const r = await this.odoo.paymentSlot(() => client.cart('list_payment_methods', { ecms_order_ref: o.ref }));
      if (r.outcome.kind !== 'ok' || !r.data) return fallback();
      // v1.3: the card ONLY when Odoo's card entry is Fawry's plugin — not for a v1.2 Odoo (`native`: typed in ECMS),
      // an unknown value, or a get_config that could not be read
      const cart = (this.odoo.cachedConfig() ?? (await this.odoo.config()).data)?.cart ?? null;
      const card = cardEntryOffersCard(cart?.card_entry);
      const methods = optionsOf(r.data.methods).filter((m) => m.code !== 'card' || card);
      this.methodsCache.set(o.ref, { at: Date.now(), methods });
      return methods;
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      return fallback();
    }
  }

  async savedCards(tenantId: number, ref: string): Promise<SaasSavedCardsResponse> {
    await this.ownOrder(tenantId, ref);
    const customer = await customerOf(platformDb(), tenantId, currentBillingEnv());
    const client = await this.odoo.client();
    if (!customer || !client) return { savedCards: [] };
    try {
      const r = await this.odoo.paymentSlot(() => client.cart('list_saved_cards', { customer_ref: customer.ecmsRef }));
      if (r.outcome.kind !== 'ok' || !r.data) return { savedCards: [] };
      return { savedCards: r.data.saved_cards.map((c) => ({ tokenId: c.token_id, brand: c.brand, lastFour: c.last_four, label: c.label })) };
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      return { savedCards: [] };
    }
  }

  async deleteSavedCard(tenantId: number, tokenId: number): Promise<void> {
    await this.assertCartMode();
    const environment = currentBillingEnv();
    const customer = await customerOf(platformDb(), tenantId, environment);
    const client = await this.odoo.client();
    if (!customer) throw billingError('token_not_found');
    if (!client) throw saasError('billing_unavailable');
    let r;
    try {
      r = await this.odoo.paymentSlot(() => client.cart('delete_saved_card', { idempotency_key: deleteSavedCardKey(environment, tenantId, tokenId), customer_ref: customer.ecmsRef, token_id: tokenId }));
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      throw saasError('billing_unavailable');
    }
    if (r.outcome.kind === 'error') throw r.outcome.error === 'token_not_found' ? billingError('token_not_found') : saasError('billing_unavailable');
  }

  /* ------------------------------------------------------------------ paying */

  async pay(tenantId: number, userId: number, ref: string, input: PayInput, now: Date = new Date()): Promise<SaasPayStep> {
    try {
      return await this.payOnce(tenantId, userId, ref, input, now);
    } finally {
      wipe(input);
    }
  }

  private async payOnce(tenantId: number, userId: number, ref: string, input: PayInput, now: Date): Promise<SaasPayStep> {
    await this.assertCartMode();
    let o = await this.ownOrder(tenantId, ref);
    const c = await this.center.cartContext(tenantId);
    // the kill switch, billing off, the test allowlist: no payment starts (polls, resets and pulls go on)
    if (!c.usable) throw saasError('billing_unavailable');
    o = await this.assertPayable(o, now);
    if (input.method === 'card') await this.cardLimits(tenantId, now);
    const environment = o.environment as OdooEnvironment;

    // 2. the intent (no input data): the attempt number, its key, `starting`
    const intent = await runInPlatformTx(async (tx) => {
      const locked = await lockOrder(tx, o.id);
      if (!locked || (locked.state !== 'awaiting_payment' && locked.state !== 'pending')) throw billingError('order_state_conflict');
      if (attemptLive(locked.attempt, now.getTime())) throw billingError('payment_in_progress');
      const n = locked.attemptNo + 1;
      const key = initPaymentKey(environment, locked.ref, n);
      const attempt: SaasOrderAttempt = {
        key, n, method: input.method, state: 'starting', reference: null, expires_at: null, error: null,
        token_id: 'tokenId' in input ? input.tokenId : null, started_at: now.toISOString(),
      };
      await tx.execute(sql`
        update billing_orders set attempt_no = ${n}, attempt = ${JSON.stringify(attempt)}::jsonb, method = ${input.method}, pay_started_at = ${now},
          offered_at = coalesce(offered_at, ${now}), updated_at = now()
        where id = ${locked.id}`);
      await recordEvent(tx, { source: 'return', type: 'init_payment:start', environment, invoiceRef: locked.invoiceRef, orderRef: locked.ref, outcome: `${input.method}:${n}` });
      const [sub] = await tx.select().from(saasSubscriptions).where(eq(saasSubscriptions.id, locked.subscriptionId)).limit(1);
      if (sub) await writeEvent(tx, sub, { kind: 'note', from: sub.state, to: sub.state, actor: `owner:${userId}`, reason: 'payment_started', details: { method: input.method, n } });
      return { key, n, order: locked };
    }, platformDb());

    // 3. the call — its data built here, for this one request
    const client = await this.odoo.client();
    if (!client) {
      await this.settleAttempt(o.id, intent.key, 'provider_error');
      throw saasError('billing_unavailable');
    }
    const data = (): Record<string, unknown> => ({ idempotency_key: intent.key, ecms_order_ref: o.ref, method: input.method, ...methodData(input) });
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await this.odoo.paymentSlot(() => client.cart('init_payment', data()));
        break;
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        // Odoo never acts twice for one key: a connection that failed is tried once more; anything else is settled by the result page
        if (e.kind === 'network' && attempt === 0) continue;
        await this.recordStep(o, input.method, `checking:${e.kind}`);
        return { step: 'checking', order: orderDto((await orderById(platformDb(), o.id)) ?? o, true) };
      }
    }

    // 4. the reply
    if (res.outcome.kind === 'ok' && res.data) return this.applyInit(o.id, input.method, res.data);
    const error = res.outcome.kind === 'error' ? res.outcome.error : 'envelope';
    const details = res.outcome.kind === 'error' ? res.outcome.data : {};
    return this.initError(o, intent.key, input.method, error, details);
  }

  /** Paid / void / mismatched → refused; a draft is created first; a stale `starting` attempt is settled by a pull. */
  private async assertPayable(o: OrderRow, now: Date): Promise<OrderRow> {
    if (o.state === 'paid') throw billingError('order_state_conflict');
    if (o.state === 'cancelled' || o.state === 'expired' || o.state === 'failed' || o.reconcileStatus === 'mismatch') throw billingError('order_not_payable');
    // review #6: a change's proration counted its Cairo day — after it, no payment starts (a new quote; repricedSweep voids it)
    if (o.kind === 'change' && cairoToday(now) > o.dueDate) throw tableError(SAAS_PLAN_ERRORS, 'change_order_stale');
    if (o.state === 'draft') o = await this.ensureCreated(o);
    if (attemptLive(o.attempt) && attemptStale(o.attempt)) o = await this.pullNow(o);
    if (attemptLive(o.attempt)) throw billingError('payment_in_progress');
    if (o.state !== 'awaiting_payment' && o.state !== 'pending') throw billingError(o.state === 'paid' ? 'order_state_conflict' : 'order_not_payable');
    return o;
  }

  /** ≤ cardAttemptsPerHour card attempts and ≤ declinesPerHour declines per tenant and hour (the events of its orders). */
  private async cardLimits(tenantId: number, now: Date): Promise<void> {
    const since = new Date(now.getTime() - 3600_000);
    const r = await platformDb().execute(sql`
      select count(*) filter (where e.type = 'init_payment:start' and e.outcome like 'card:%')::int as attempts,
             count(*) filter (where e.type = 'init_payment:card:declined')::int as declines
        from billing_events e join billing_orders o on o.ref::text = e.order_ref
       where o.tenant_id = ${tenantId} and e.received_at > ${since}`);
    const row = r.rows[0] as { attempts: number; declines: number };
    const attempts = Number(row.attempts);
    const declines = Number(row.declines);
    if (attempts < SAAS_ORDER_LIMITS.cardAttemptsPerHour && declines < SAAS_ORDER_LIMITS.declinesPerHour) return;
    await raiseOpsAlert({ kind: 'billing_card_abuse', severity: 'critical', subject: `tenant:${tenantId}`, details: { attempts, declines, window: '1h' } });
    throw billingError('too_many_attempts', { retryAfterSec: 3600 });
  }

  /** The init_payment reply applied, as the page's next step. */
  private async applyInit(orderId: number, method: SaasCartMethod, d: OdooInitPaymentData): Promise<SaasPayStep> {
    const after = await runInPlatformTx(async (tx) => {
      const locked = await lockOrder(tx, orderId);
      if (!locked) throw billingError('order_not_found');
      const r = await applyOrderPulled(tx, locked, d.order, { sink: this.sinks }, { source: 'return', eventType: 'init_payment' });
      await recordEvent(tx, { source: 'return', type: `init_payment:${method}:${d.status}`, environment: locked.environment, invoiceRef: locked.invoiceRef, orderRef: locked.ref, outcome: r.outcome });
      return r.order;
    }, platformDb());
    const mirror = after.invoiceId ? await invoiceById(platformDb(), after.invoiceId) : null;
    const order = orderDto(after, true, mirror);
    switch (d.status) {
      case 'redirect_3ds':
        if (isFawryRedirectUrl(d.redirect_url, { allowLocal: !isProd() })) return { step: 'redirect_3ds', order, redirectUrl: d.redirect_url };
        // never sent elsewhere: the result page settles the attempt (the host only is worth a log line)
        this.log.warn({ msg: 'init_payment: 3DS redirect refused (not a Fawry host)' });
        return { step: 'checking', order };
      case 'paid':
        return { step: after.state === 'paid' ? 'paid' : 'checking', order };
      case 'awaiting_offline_payment':
        return { step: 'reference', order, reference: d.reference, expiresAt: d.expires_at, amount: d.amount };
      case 'awaiting_wallet_approval':
        return { step: 'wallet_approval', order };
      case 'awaiting_wallet_scan':
        return DATA_IMAGE_RE.test(d.wallet_qr) ? { step: 'wallet_scan', order, walletQr: d.wallet_qr, reference: d.reference } : { step: 'checking', order };
      case 'awaiting_myfawry':
        if (!MYFAWRY_DEEP_LINK_RE.test(d.deep_link)) return { step: 'checking', order };
        return { step: 'myfawry', order, deepLink: d.deep_link, qr: d.qr && DATA_IMAGE_RE.test(d.qr) ? d.qr : null, reference: d.reference };
    }
  }

  /** An init_payment error envelope: the payer's input / the bank's decision answered, the rest settled by a pull. */
  private async initError(o: OrderRow, key: string, method: SaasCartMethod, error: string, details: Record<string, string | number | boolean>): Promise<SaasPayStep> {
    await this.recordStep(o, method, `error:${error}`);
    switch (error) {
      case 'invalid_card':
        // since v1.3 only the wallet's phone (`field: wallet`); a card is a token id (a bad one is token_not_found)
        await this.settleAttempt(o.id, key, 'card_rejected');
        throw billingError(details['field'] === 'wallet' ? 'wallet_phone' : 'card_invalid');
      case 'payment_declined': {
        const reason = typeof details['reason'] === 'string' ? details['reason'] : 'declined';
        await this.settleAttempt(o.id, key, isAttemptError(reason) ? reason : 'declined');
        if (method === 'card') await this.recordStep(o, 'card', 'declined', 'init_payment:card:declined');
        await this.queuePull(o);
        throw billingError('payment_declined', { reason: isAttemptError(reason) ? reason : 'declined' });
      }
      case 'method_unavailable':
        await this.settleAttempt(o.id, key, 'unknown');
        this.methodsCache.delete(o.ref);
        throw billingError('method_unavailable');
      case 'token_not_found':
        await this.settleAttempt(o.id, key, 'unknown');
        throw billingError('token_not_found');
      case 'request_in_progress':
        return { step: 'checking', order: orderDto((await orderById(platformDb(), o.id)) ?? o, true) };
      case 'order_paid':
      case 'order_closed':
      case 'payment_in_progress':
      case 'order_not_found': {
        await this.settleAttempt(o.id, key, 'unknown');
        const after = await this.pullNow(o);
        if (after.state === 'paid') return { step: 'paid', order: orderDto(after, true, after.invoiceId ? await invoiceById(platformDb(), after.invoiceId) : null) };
        if (error === 'payment_in_progress') throw billingError('payment_in_progress');
        throw billingError(error === 'order_closed' ? 'order_not_payable' : 'order_state_conflict');
      }
      case 'provider_error': {
        // v1.3 (§23.3): Fawry may answer a token charge without PAID and without a 3DS page — Odoo keeps the attempt
        // PENDING (it asks Fawry again; the poll / the webhook settle it) and answers 502. What Odoo holds decides: a
        // pending (or paid) attempt of this key is `checking` (the result page polls it); anything else ended
        const after = await this.pullNow(o);
        if (after.state === 'paid') return { step: 'paid', order: orderDto(after, true, after.invoiceId ? await invoiceById(platformDb(), after.invoiceId) : null) };
        const a = after.attempt;
        if (a && a.key === key && (a.state === 'pending' || a.state === 'draft' || a.state === 'done')) return { step: 'checking', order: orderDto(after, true) };
        await this.settleAttempt(o.id, key, 'provider_error');
        throw saasError('billing_unavailable');
      }
      default:
        // environment_not_configured, internal_error, card_data_not_accepted (never sent by ECMS)…: nothing was charged
        // that ECMS can tell; Odoo's order says the rest (pulled)
        await this.settleAttempt(o.id, key, 'provider_error');
        await this.queuePull(o);
        throw saasError('billing_unavailable');
    }
  }

  /** The attempt of `key` ended without an Odoo answer to merge (only if it is still the current one). */
  private async settleAttempt(orderId: number, key: string, error: OdooPaymentAttemptError): Promise<void> {
    await platformDb().execute(sql`
      update billing_orders set attempt = attempt || jsonb_build_object('state', 'error', 'error', ${error}::text), updated_at = now()
      where id = ${orderId} and attempt->>'key' = ${key} and attempt->>'state' = 'starting'`);
  }

  private async recordStep(o: OrderRow, method: SaasCartMethod, outcome: string, type = `init_payment:${method}`): Promise<void> {
    await runInPlatformTx((tx) => recordEvent(tx, { source: 'return', type, environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome }), platformDb());
  }

  private async queuePull(o: OrderRow): Promise<void> {
    await runInPlatformTx(async (tx) => {
      await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, source: 'return' });
    }, platformDb());
    this.worker.wake();
  }

  /** A pull of the order now (get_order through the worker, bounded); the order as it is afterwards. */
  private async pullNow(o: OrderRow): Promise<OrderRow> {
    await runInPlatformTx(async (tx) => {
      await enqueueOrderPull(tx, { environment: o.environment, ref: o.ref, orderId: o.id, tenantId: o.tenantId, source: 'return' });
    }, platformDb());
    const ids = await this.unfinishedOps(sql`kind = 'pull_order' and order_id = ${o.id} and state = 'pending'`);
    if (ids.length) await this.worker.runNow(ids, 15_000);
    return (await orderById(platformDb(), o.id)) ?? o;
  }

  /* ------------------------------------------------------------------ «إضافة بطاقة جديدة» (v1.3) */

  /**
   * Fawry's plugin page for a new card of this order (docs/ODOO-ECMS-API.md §23.1, §23.6): the payment checks of pay()
   * (a draft is created in Odoo first; a live attempt → payment_in_progress — ECMS's own rule: Odoo would allow it, adding
   * a card charges nothing, but no payment could follow it), the card offered, then start_card_tokenization with the
   * center's card page as its return URL. The plugin URL is answered only as https on a FAWRY_REDIRECT_HOSTS host with
   * the plugin's path (the fake's loopback page outside production); nothing of the answer is stored or logged.
   */
  async addCard(tenantId: number, userId: number, ref: string, lang: Lang, now: Date = new Date()): Promise<SaasCardAddResponse> {
    await this.assertCartMode();
    let o = await this.ownOrder(tenantId, ref);
    const c = await this.center.cartContext(tenantId);
    if (!c.usable) throw saasError('billing_unavailable');
    o = await this.assertPayable(o, now);
    if (!(await this.methods(o)).some((m) => m.code === 'card')) throw billingError('method_unavailable');
    const [t] = await platformDb().select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const client = await this.odoo.client();
    if (!t || !client) throw saasError('billing_unavailable');
    let r;
    try {
      r = await this.odoo.paymentSlot(() => client.startCardTokenization({ ecms_order_ref: o.ref, return_url: cardReturnUrlFor(t.slug, o.ref), lang }));
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      await this.recordStep(o, 'card', `checking:${e.kind}`, 'card_add');
      throw saasError('billing_unavailable');
    }
    if (r.outcome.kind === 'ok' && r.data) {
      const d = r.data;
      if (!isFawryPluginUrl(d.plugin_url, { allowLocal: !isProd() }) || Number.isNaN(Date.parse(d.expires_at))) {
        // never sent elsewhere (and never logged: the URL carries the session)
        await raiseOpsAlert({ kind: 'billing_card_setup', severity: 'critical', subject: 'plugin_url', details: { order: o.number } });
        await this.recordStep(o, 'card', 'refused:plugin_url', 'card_add');
        throw saasError('billing_unavailable');
      }
      await runInPlatformTx(async (tx) => {
        await recordEvent(tx, { source: 'return', type: 'card_add:start', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `owner:${userId}` });
        await tx.execute(sql`update billing_orders set offered_at = coalesce(offered_at, ${now}), updated_at = now() where id = ${o.id}`);
      }, platformDb());
      return { pluginUrl: d.plugin_url, expiresAt: new Date(d.expires_at).toISOString() };
    }
    const error = r.outcome.kind === 'error' ? r.outcome.error : 'envelope';
    await this.recordStep(o, 'card', `error:${error}`, 'card_add');
    switch (error) {
      case 'method_unavailable':
        this.methodsCache.delete(o.ref);
        throw billingError('method_unavailable');
      case 'order_paid':
      case 'order_closed':
      case 'payment_in_progress':
      case 'order_not_found': {
        const after = await this.pullNow(o);
        if (error === 'payment_in_progress' && after.state !== 'paid') throw billingError('payment_in_progress');
        throw billingError(error === 'order_closed' ? 'order_not_payable' : 'order_state_conflict');
      }
      case 'invalid_return_url':
      case 'invalid_field':
        // the client's Return URL Pattern does not match the card page (a setup item): the owner cannot add a card
        await raiseOpsAlert({ kind: 'billing_card_setup', severity: 'critical', subject: 'return_url', details: { order: o.number, error } });
        throw saasError('billing_unavailable');
      default:
        // unknown_call_name (a v1.2 Odoo), provider_error, environment_not_configured…
        throw saasError('billing_unavailable');
    }
  }

  /* ------------------------------------------------------------------ the result page, «البدء من جديد» */

  async poll(tenantId: number, ref: string, display: boolean, now: Date = new Date()): Promise<SaasOrderView> {
    let o = await this.ownOrder(tenantId, ref);
    const c = await this.center.cartContext(tenantId);
    const fresh = !!o.lastPulledAt && now.getTime() - o.lastPulledAt.getTime() < SAAS_ORDER_LIMITS.pollLiveMinSec * 1000;
    // a stale `starting` attempt is always asked about (Odoo settles it: adopted, or never landed)
    if (o.state === 'draft' || o.state === 'failed' || (fresh && !display && !attemptStale(o.attempt, now.getTime()))) return this.viewOf(o, c.usable);
    const client = await this.odoo.client();
    if (!client) return this.viewOf(o, c.usable);
    let shown: SaasPayDisplay | null = null;
    try {
      const r = await this.odoo.paymentSlot(() => client.cart('poll_payment', { ecms_order_ref: o.ref, ...(display ? { display: true } : {}) }));
      if (r.outcome.kind === 'ok' && r.data) {
        const d = r.data;
        o = await runInPlatformTx(async (tx) => {
          const locked = await lockOrder(tx, o.id);
          if (!locked) return o;
          return (await applyOrderPulled(tx, locked, d.order, { sink: this.sinks }, { source: 'return', eventType: 'poll', now })).order;
        }, platformDb());
        if (display && d.display) {
          shown = {
            walletQr: d.display.wallet_qr && DATA_IMAGE_RE.test(d.display.wallet_qr) ? d.display.wallet_qr : null,
            deepLink: d.display.deep_link && MYFAWRY_DEEP_LINK_RE.test(d.display.deep_link) ? d.display.deep_link : null,
            qr: d.display.qr && DATA_IMAGE_RE.test(d.display.qr) ? d.display.qr : null,
          };
        }
      } else if (r.outcome.kind === 'error' && r.outcome.error === 'order_not_found') {
        await runInPlatformTx((tx) => recordEvent(tx, { source: 'return', type: 'poll', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: 'missing_in_odoo' }), platformDb());
      }
    } catch (e) {
      if (!(e instanceof OdooTransportError)) throw e;
      // the stored state is answered; the worker's pulls go on
    }
    return this.viewOf(o, c.usable, shown);
  }

  async reset(tenantId: number, userId: number, ref: string): Promise<SaasOrderView> {
    await this.assertCartMode();
    const o = await this.ownOrder(tenantId, ref);
    const c = await this.center.cartContext(tenantId);
    if (o.state !== 'awaiting_payment' && o.state !== 'pending') return this.viewOf(o, c.usable);
    const opId = await runInPlatformTx(async (tx) => {
      const r = await tx.execute(sql`select id, state from billing_ops where order_id = ${o.id} and kind = 'reset_payment' order by id desc`);
      const list = r.rows as { id: number; state: string }[];
      const unfinished = list.find((x) => x.state === 'pending' || x.state === 'in_flight' || x.state === 'in_doubt');
      if (unfinished) return Number(unfinished.id);
      const key = resetPaymentOpKey(o.environment, o.ref, list.length + 1);
      const { row } = await ensureOp(tx, {
        kind: 'reset_payment', environment: o.environment, subjectRef: o.ref, opKey: key, tenantId: o.tenantId, orderId: o.id,
        params: { idempotency_key: key, ecms_order_ref: o.ref },
      });
      await recordEvent(tx, { source: 'return', type: 'reset_requested', environment: o.environment, invoiceRef: o.invoiceRef, orderRef: o.ref, outcome: `owner:${userId}` });
      return row.id;
    }, platformDb());
    const [op] = await this.worker.runNow([opId], SAAS_ORDER_LIMITS.resetTimeoutMs + 5_000);
    if (op && (op.state === 'pending' || op.state === 'in_doubt' || op.state === 'in_flight')) throw saasError('billing_unavailable');
    if (op?.state === 'failed') throw saasError('billing_unavailable', { why: op.lastError === 'provider_error' ? 'provider_refused' : 'reset_failed' });
    return this.viewOf((await orderById(platformDb(), o.id)) ?? o, c.usable);
  }

  /* ------------------------------------------------------------------ helpers */

  private async assertCartMode(): Promise<void> {
    if ((await getSetting('billing', platformDb())).mode !== 'cart') throw billingError('cart_mode_off');
  }

  /** An order of this center in the current environment (404 otherwise: never another center's). */
  private async ownOrder(tenantId: number, ref: string): Promise<OrderRow> {
    const o = await orderByRef(platformDb(), ref);
    if (!o || o.tenantId !== tenantId || o.environment !== currentBillingEnv()) throw billingError('order_not_found');
    return o;
  }

  private async unfinishedOps(where: ReturnType<typeof sql>): Promise<number[]> {
    const r = await platformDb().execute(sql`
      select id from billing_ops where environment = ${currentBillingEnv()} and state in ('pending', 'in_flight', 'in_doubt') and (${where}) order by id`);
    return (r.rows as { id: number }[]).map((x) => Number(x.id));
  }
}

/** Two pack choices are the same (a missing code = 0). */
function sameQuantities(a: Record<string, number>, b: Record<string, number>): boolean {
  const codes = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...codes].every((c) => (a[c] ?? 0) === (b[c] ?? 0));
}

const isAttemptError = (s: string): s is OdooPaymentAttemptError =>
  ['declined', 'card_rejected', 'three_ds_failed', 'card_saved_needs_cvv', 'expired', 'cancelled', 'provider_error', 'unknown'].includes(s);

/** The method's part of init_payment's data (built inside the one call). A card is its saved token only (v1.3, §23.3). */
function methodData(i: PayInput): Record<string, unknown> {
  if (i.method === 'card') return { token_id: i.tokenId };
  if (i.method === 'wallet') return { wallet: i.subtype === 'r2p' ? { subtype: 'r2p', phone: i.phone.value() } : { subtype: 'qr' } };
  return {};
}

/** list_payment_methods → the checkout's options, in SAAS_CART_METHODS order. */
export function optionsOf(list: OdooPaymentMethodInfo[]): SaasCartMethodOption[] {
  const out: SaasCartMethodOption[] = [];
  for (const code of SAAS_CART_METHODS) {
    const m = list.find((x) => x.code === code);
    if (!m) continue;
    if (m.code === 'card') out.push({ code, savedCards: m.saved_cards });
    else if (m.code === 'pay_at_fawry') out.push({ code, referenceHours: m.reference_hours });
    else if (m.code === 'wallet') out.push({ code, walletSubtypes: m.subtypes });
    else out.push({ code });
  }
  return out;
}

