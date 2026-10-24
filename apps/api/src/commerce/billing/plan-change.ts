/**
 * Phase 10 — a mid-period change «ترقية الباقة / زيادة المساحة» (docs/CONTRACTS.md «Phase 10 — step 0» rule 4;
 * docs/PHASE10-PLANS-PLAN.md §3.6 flows 3–4, §3.7; @ecms/shared saasProrate). Plain functions over a connection (no
 * DI), shared by the owner's endpoints (orders/order-payment.service.ts change / quote) and the subscription page's
 * `planState.change` (lifecycle/subscription-billing.ts).
 *
 * A change is possible when the subscription is invoiced, `active`, its paid period running (current_period_start ≤
 * today ≤ current_period_end), nothing pending (pending_from null — else `renewal_paid`: the next period is paid, the
 * change can be made from its first day), not cancelling, cart mode with mediafish taking lines, billing usable for the
 * center, and no payment under way. ONE segment = [current_period_start, current_period_end], its period type, the
 * `price_id` row's amount, the packs in force; saasProrate(today, [segment], target) → the lines. A lower price or fewer
 * packs is a renewal choice (`downgrade`). The segment must be ONE period of its price's type (saasPeriodEnd(start,
 * price.period) = current_period_end), else `period_mismatch` (review #4: a yearly price over a monthly segment would
 * charge ten times the difference; the period type changes at the renewal only). Review 2: a non-public add-on is never
 * added by code (404 addon_not_found; the packs of it held may stay); the lines stay within get_config.cart.max_lines
 * (ChangeEnv.maxLines, else `addon_max`).
 */
import {
  SAAS_ADDON_LIMITS, SAAS_PLAN_ERRORS, addDays, readPlanEntitlements, resolveLimitValue, saasProrate,
  type SaasChangeBlock, type SaasChangeQuote, type SaasChangeRequest, type SaasLineDto, type SaasPeriod,
} from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { tableError } from '../../core/http/errors.js';
import { saasPlanPrices, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { activePrice, planByCode, planById, type PlanRow, type PriceRow } from '../plans/plans.service.js';
import { getSetting } from '../settings/platform-settings.js';
import { addonStates, quantitiesInForce } from '../subscriptions/plan-state.js';
import type { SubscriptionRow } from '../subscriptions/subscriptions.service.js';
import { currentBillingEnv, tenantAllowedIn } from './deployment.js';
import { cairoEndOfDayIso } from './orders/order-issuer.js';
import { attemptLive, orderPaymentInProgress, ordersWhere, type OrderRow } from './orders/order-rows.js';
import { saasPeriodEnd } from './period.js';
import { addonCatalog, changeLines, planAllowsAddon, type AddonEntry, type LineDraft } from './lines.js';

/** What the deployment says about paying now (read by the caller; the Odoo parts outside any transaction). */
export interface ChangeEnv {
  /** platform_settings.billing.mode */
  mode: 'invoice' | 'cart';
  /** billing enabled, no kill switch, a fresh healthy ping for the current mode */
  billingReady: boolean;
  /** get_config.cart.lines (OdooService.linesSupported / cachedLinesSupported) */
  linesOk: boolean;
  /** the most lines one order takes: min(get_config.cart.max_lines, SAAS_ADDON_LIMITS.maxLines) — mediafish review */
  maxLines?: number;
}

/** The live order of the subscription (current environment), if any. */
export async function liveOrderOf(conn: PlatformConn, subscriptionId: number): Promise<OrderRow | null> {
  const [o] = await ordersWhere(conn, sql`subscription_id = ${subscriptionId} and environment = ${currentBillingEnv()} and state in ('draft', 'awaiting_payment', 'pending')`, 1, sql`id desc`);
  return o ?? null;
}

/** A live order a change may void first (an unpaid renewal or an earlier change, nothing under way on it). */
export const voidableForChange = (o: OrderRow, now: number = Date.now()): boolean =>
  (o.kind === 'renewal' || o.kind === 'change') && !attemptLive(o.attempt, now) && !orderPaymentInProgress(o, now);

/**
 * Why no change is possible now (null = it is): the subscription's state, then the deployment, then what is live.
 * The order of SAAS_CHANGE_BLOCKS' first nine.
 */
export async function changeBlock(conn: PlatformConn, s: SubscriptionRow, e: ChangeEnv, today: string, now: number = Date.now()): Promise<SaasChangeBlock | null> {
  if (s.billingMode === 'free') return 'free_plan';
  if (s.state === 'trialing') return 'trial';
  if (s.state !== 'active' || !s.currentPeriodStart || !s.currentPeriodEnd || s.currentPeriodStart > today || s.currentPeriodEnd < today || !s.priceId) {
    // a renewal paid before its first day: the row already describes the next period (D12)
    return s.pendingFrom ? 'renewal_paid' : 'not_active';
  }
  if (s.pendingFrom) return 'renewal_paid';
  if (s.cancelAtPeriodEnd) return 'cancel_scheduled';
  if (e.mode !== 'cart') return 'cart_required';
  if (!e.billingReady || env().BILLING_KILL_SWITCH || !(await tenantAllowedIn(currentBillingEnv(), s.tenantId, conn))) return 'billing_unavailable';
  if (!e.linesOk) return 'lines_unsupported';
  const live = await liveOrderOf(conn, s.id);
  if (live && !voidableForChange(live, now)) return 'payment_in_progress';
  const inv = await conn.execute(sql`select 1 from billing_invoices where subscription_id = ${s.id} and environment = ${currentBillingEnv()}
    and order_id is null and state in ('pending', 'open') limit 1`);
  if (inv.rows.length) return 'payment_in_progress';
  return null;
}

/**
 * The paid price of the running segment, and whether the segment is one period of that price's type (review #4):
 * `period_mismatch` when current_period_end ≠ saasPeriodEnd(current_period_start, price.period) — never prorated.
 * Called once changeBlock passed (a running period with a price).
 */
export async function segmentPrice(conn: PlatformConn, s: SubscriptionRow): Promise<{ price: PriceRow | null; mismatch: boolean }> {
  const [price] = s.priceId ? await conn.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, s.priceId)).limit(1) : [];
  const period: SaasPeriod | null = price?.period ?? s.period;
  const mismatch = !s.currentPeriodStart || !s.currentPeriodEnd || !period || saasPeriodEnd(s.currentPeriodStart, period) !== s.currentPeriodEnd;
  return { price: price ?? null, mismatch };
}

/** The deployment facts of a change (billing on, the ping of the current mode) — `linesOk` from the caller. */
export async function changeEnvOf(
  conn: PlatformConn, ping: { pingReady(conn: PlatformConn, now: Date, mode?: 'invoice' | 'cart'): Promise<boolean>; maxLines?(): number }, linesOk: boolean, now: Date = new Date(),
): Promise<ChangeEnv> {
  const billing = await getSetting('billing', conn);
  const ready = billing.enabled && !env().BILLING_KILL_SWITCH && (await ping.pingReady(conn, now, billing.mode));
  return { mode: billing.mode, billingReady: ready, linesOk, maxLines: ping.maxLines?.() ?? SAAS_ADDON_LIMITS.maxLines };
}

/** A computed quote and what the order needs (the lines, the target plan's price row). */
export interface ComputedQuote {
  quote: SaasChangeQuote;
  lines: LineDraft[];
  plan: PlanRow | null;
  planPrice: PriceRow | null;
  /** the live order the change voids first (an unpaid renewal / change), if any */
  voids: OrderRow | null;
}

const blocked = (why: SaasChangeBlock, after: SaasChangeQuote['after'], renewalReoffered = false): SaasChangeQuote => ({
  available: false, blockedBy: why, periodStart: null, periodEnd: null, lines: [], totalGross: 0, renewalReoffered, after,
});

/**
 * The prorated quote of `req` on `today` (nothing stored). Malformed input throws the contract's errors
 * (plan_not_available, addon_not_found, addon_quantity_invalid); every business refusal is `blockedBy`.
 */
export async function computeQuote(conn: PlatformConn, s: SubscriptionRow, req: SaasChangeRequest, e: ChangeEnv, today: string, now: number = Date.now()): Promise<ComputedQuote> {
  const current = (await planById(s.planId, conn))!;
  const rows = await addonStates(conn, s.id);
  const inForce = quantitiesInForce(rows);
  const catalog = await addonCatalog(conn);
  const tLimits = await tenantLimits(conn, s.tenantId);

  // the target: a plan (public, active, billable) and the WHOLE pack quantities (absent = those in force)
  let plan = current;
  if (req.planCode && req.planCode !== current.code) {
    const p = await planByCode(req.planCode, conn);
    if (!p || !p.active || !p.isPublic || !p.billable) throw tableError(SAAS_PLAN_ERRORS, 'plan_not_available', { planCode: req.planCode });
    plan = p;
  }
  const want: Record<string, number> = { ...inForce };
  for (const [code, q] of Object.entries(req.addons ?? {})) {
    const entry = catalog.get(code);
    if (!entry || !entry.addon.active) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
    // review 2: a non-public add-on is never sold by code — only the packs of it the center holds may stay
    if (!entry.addon.isPublic && q > (inForce[code] ?? 0)) throw tableError(SAAS_PLAN_ERRORS, 'addon_not_found', { addon: code });
    if (!Number.isInteger(q) || q < 0 || q > SAAS_ADDON_LIMITS.maxLineQuantity) throw tableError(SAAS_PLAN_ERRORS, 'addon_quantity_invalid', { addon: code, max: entry.addon.maxQuantity });
    want[code] = q;
  }
  const after = (): SaasChangeQuote['after'] => ({
    planCode: plan.code, addons: Object.fromEntries(Object.entries(want).filter(([, q]) => q > 0)), learningStorageBytes: storageAfter(plan, want, catalog, tLimits),
  });

  const base = await changeBlock(conn, s, e, today, now);
  const live = await liveOrderOf(conn, s.id);
  const reoffered = !!live && live.kind === 'renewal';
  if (base) return { quote: blocked(base, after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
  const { price: paidPrice, mismatch } = await segmentPrice(conn, s);
  if (mismatch) return { quote: blocked('period_mismatch', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };

  // packs ADDED need the plan's entitlement and stay within the add-on's maximum
  for (const [code, q] of Object.entries(want)) {
    if (!(q > (inForce[code] ?? 0))) continue;
    const entry = catalog.get(code)!;
    if (!planAllowsAddon(plan, entry.addon)) return { quote: blocked('addon_needs_plan', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
    if (q > entry.addon.maxQuantity) return { quote: blocked('addon_max', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
  }

  const period: SaasPeriod = paidPrice?.period ?? s.period ?? 'month';
  const planPrice = plan.id === current.id ? (paidPrice ?? null) : await activePrice(plan.id, period, conn);
  const addonPrices: Record<string, Partial<Record<SaasPeriod, number>>> = {};
  for (const [code, entry] of catalog) addonPrices[code] = Object.fromEntries(entry.prices.map((p) => [p.period, p.amountGross]));
  const r = saasProrate(today, [{
    start: s.currentPeriodStart!, end: s.currentPeriodEnd!, period, planCode: current.code, planGross: paidPrice?.amountGross ?? 0, addons: inForce,
  }], { planCode: plan.code, planPrices: planPrice ? { [period]: planPrice.amountGross } : {}, addons: want, addonPrices });
  if (!r.ok) {
    const why: SaasChangeBlock = r.refusal === 'no_days' ? 'not_active' : r.refusal;
    return { quote: blocked(why, after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
  }
  if (!planPrice) return { quote: blocked('price_not_set', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
  // review #7 (an upgrade by price — a cheaper plan was `downgrade` above): a change only adds — the target plan includes
  // everything the plan in force includes, and holds every pack kept (not only those added)
  if (plan.id !== current.id) {
    const had = readPlanEntitlements(current.entitlements);
    const gets = readPlanEntitlements(plan.entitlements);
    if ((Object.keys(had) as (keyof typeof had)[]).some((k) => had[k] && !gets[k])) {
      return { quote: blocked('entitlement_loss', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
    }
    for (const [code, q] of Object.entries(want)) {
      const entry = catalog.get(code);
      if (q > 0 && (!entry || !planAllowsAddon(plan, entry.addon))) return { quote: blocked('addon_needs_plan', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
    }
  }
  const drafts = changeLines(r.items, plan, planPrice, catalog);
  // mediafish review: the lines one order takes (get_config.cart.max_lines, never above ECMS's own 10)
  if (drafts.length > Math.min(e.maxLines ?? SAAS_ADDON_LIMITS.maxLines, SAAS_ADDON_LIMITS.maxLines)) return { quote: blocked('addon_max', after(), reoffered), lines: [], plan: null, planPrice: null, voids: null };
  const lines: SaasLineDto[] = drafts.map(({ planId: _p, priceId: _pr, addonId: _a, addonPriceId: _ap, ...l }, i) => ({ ...l, lineNo: i + 1 }));
  // review #11: the renewal's chosen period the new plan does not sell — the renewal keeps the current one (said here)
  let kept: SaasPeriod | null = null;
  if (plan.id !== current.id && s.nextPriceId) {
    const [np] = await conn.select({ period: saasPlanPrices.period }).from(saasPlanPrices).where(eq(saasPlanPrices.id, s.nextPriceId)).limit(1);
    if (np && !(await activePrice(plan.id, np.period, conn))) kept = period;
  }
  return {
    quote: {
      available: true, blockedBy: null, periodStart: r.start, periodEnd: r.end, lines, totalGross: r.totalGross, renewalReoffered: reoffered, after: after(),
      ...(kept ? { renewalPeriodKept: kept } : {}),
    },
    lines: drafts, plan, planPrice, voids: live && voidableForChange(live, now) ? live : null,
  };
}

/** The learning storage after a change: the base (the center's override, the plan's, the default) + the packs (null without «التعلّم»). */
function storageAfter(plan: PlanRow, packs: Record<string, number>, catalog: Map<string, AddonEntry>, tLimits: unknown): number | null {
  if (!readPlanEntitlements(plan.entitlements).learning) return null;
  let extra = 0;
  for (const [code, q] of Object.entries(packs)) {
    const a = catalog.get(code)?.addon;
    if (a && a.limitKey === 'learningStorageBytes' && q > 0) extra += q * a.unitValue;
  }
  return resolveLimitValue('learningStorageBytes', tLimits, plan.limits).value + extra;
}

/** The instant Odoo expires a change order at: the end of the Cairo day of its due date + 2 (a Fawry reference may finish). */
export const changeExpiresAt = (dueDate: string): string => cairoEndOfDayIso(addDays(dueDate, 2));

/** A tenant's `limits` (the storage base of the quote's `after`). */
export async function tenantLimits(conn: PlatformConn, tenantId: number): Promise<unknown> {
  const [t] = await conn.select({ limits: tenants.limits }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return t?.limits ?? null;
}

