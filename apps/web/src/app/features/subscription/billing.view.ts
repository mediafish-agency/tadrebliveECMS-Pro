/**
 * «الدفع» on the «اشتراك المركز» page (Phase 2; docs/SAAS-DESIGN.md §4, §9 W4; docs/BILLING.md §5): which panel the
 * page shows, what its status line says (with the exact Cairo dates), the period choice, and every refusal of the
 * billing endpoints (B1's SAAS_BILLING_ERROR_CODES, commerce's billing_unavailable / owner_only, B3's cancel refusals)
 * as the page's own words. Pure; unit-tested in billing.view.spec.ts.
 */
import {
  isSaasOrderLive, saasYearlySavingPct,
  type ApiError, type CenterSubscriptionView, type SaasCenterBillingView, type SaasCheckoutBlock, type SaasInvoiceDto, type SaasInvoiceState,
  type SaasOrderDto, type SaasPeriod,
} from '@ecms/shared';
import { canSubscribe, cairoDateOf, daysUntil, trialEnded, windowLastDay } from './subscription.view';
import { planErrorKey } from './plans.view';

/**
 * The action area of the page:
 *  - contact   billing OFF (or the kill switch): «الاشتراك الآن» opens «التواصل معنا» (Phase 1, unchanged)
 *  - checkout  choose the period, «بيانات الفاتورة», «الاشتراك الآن» (also when only the details are missing); in cart
 *              mode «الاستمرار إلى الدفع» (an order, then the method list inside ECMS)
 *  - invoice   the one pending / open invoice: «الدفع الآن», the Pay-at-Fawry reference, «تحديث حالة الدفع»
 *  - order     cart mode: the live order (draft / awaiting_payment / pending): «متابعة», «تغيير طريقة الدفع»
 *  - blocked   billing is on but this center cannot check out now (not ready, test centers only, no price…)
 *  - none      nothing to do (founding, an active subscription without an open invoice or order)
 */
export type BillingPanel = 'contact' | 'checkout' | 'invoice' | 'order' | 'blocked' | 'none';

/** Cart mode's live order, if any (invoice mode: always null). */
export function liveOrder(b: Pick<SaasCenterBillingView, 'mode' | 'openOrder'> | null): SaasOrderDto | null {
  const o = b?.mode === 'cart' ? b.openOrder : null;
  return o && isSaasOrderLive(o.state) ? o : null;
}

/** Whether a checkout is offered and why not: cart mode reads `cart` (when the API sent it), invoice mode `checkout`. */
export function checkoutOffer(b: Pick<SaasCenterBillingView, 'mode' | 'cart' | 'checkout'>): { available: boolean; blockedBy: SaasCheckoutBlock | null } {
  if (b.mode === 'cart' && b.cart) return { available: b.cart.available, blockedBy: b.cart.blockedBy ?? null };
  return { available: b.checkout.available, blockedBy: b.checkout.blockedBy };
}

export function billingPanel(v: CenterSubscriptionView, b: SaasCenterBillingView | null): BillingPanel {
  if (v.billingMode === 'free') return 'none';
  if (!v.billingEnabled) return canSubscribe(v) ? 'contact' : 'none';
  if (!b) return 'none';
  // cart mode: the live order first (a renewal is offered as one, also on an active subscription)
  if (liveOrder(b)) return 'order';
  const open = b.openInvoice;
  if (open && (open.state === 'open' || open.state === 'pending')) return 'invoice';
  // an active subscription renews by itself (the renewal invoice / order shows up as the open one)
  if (v.state === 'active') return 'none';
  const offer = checkoutOffer(b);
  if (offer.available || offer.blockedBy === 'details_required') return 'checkout';
  return 'blocked';
}

/** Blocks that are the center's own business to fix on this page (the rest: «التواصل معنا»). */
export const SELF_SERVE_BLOCKS: ReadonlySet<SaasCheckoutBlock> = new Set(['details_required', 'invoice_open']);

/** The i18n key that explains why «الاشتراك الآن» is not offered. */
export const checkoutBlockKey = (block: SaasCheckoutBlock | null | undefined): string => `subscription.blocked.${block ?? 'billing_disabled'}`;

/** The period tiles: the price of each, the yearly saving against 12 monthly prices, the default choice. */
export interface PeriodOption {
  period: SaasPeriod;
  amountGross: number;
  /** «التوفير: n%» (yearly only, 0 = none) */
  savingPct: number;
  /** the yearly price per month («يعادل … شهريًا») */
  perMonth: number | null;
}

export function periodOptions(b: Pick<SaasCenterBillingView, 'checkout'> | null): PeriodOption[] {
  const periods = b?.checkout.periods ?? [];
  const month = periods.find((p) => p.period === 'month')?.amountGross ?? null;
  const year = periods.find((p) => p.period === 'year')?.amountGross ?? null;
  const out: PeriodOption[] = [];
  if (month !== null) out.push({ period: 'month', amountGross: month, savingPct: 0, perMonth: null });
  if (year !== null) out.push({ period: 'year', amountGross: year, savingPct: saasYearlySavingPct(month, year), perMonth: Math.round((year / 12) * 100) / 100 });
  return out;
}

/** The period chosen first: the open invoice's, else the subscription's, else monthly when offered, else the first one. */
export function defaultPeriod(options: readonly PeriodOption[], v: Pick<CenterSubscriptionView, 'period'>, open: SaasInvoiceDto | null): SaasPeriod | null {
  const offered = (p: SaasPeriod | null | undefined) => (p && options.some((o) => o.period === p) ? p : null);
  return offered(open?.period) ?? offered(v.period) ?? offered('month') ?? options[0]?.period ?? null;
}

/**
 * The open invoice may be swapped for the other period before it is paid (B1 voids it with `plan_change` and issues a
 * new one): an initial or reactivation invoice, open, no payment pending, and a checkout possible.
 */
export function periodChangeable(inv: SaasInvoiceDto | null, b: Pick<SaasCenterBillingView, 'checkout'> | null): boolean {
  return !!inv && !!b && inv.state === 'open' && (inv.kind === 'initial' || inv.kind === 'reactivation') && !inv.pendingReference
    && b.checkout.available && b.checkout.periods.length > 1;
}

/** The status-badge appearance of an invoice state (colours of SAAS_INVOICE_STATE_OPTIONS). */
export const INVOICE_STATE_TONE: Record<SaasInvoiceState, 'info' | 'warning' | 'positive' | 'neutral' | 'negative'> = {
  pending: 'info', open: 'warning', paid: 'positive', cancelled: 'neutral', credited: 'neutral', failed: 'negative',
};

/** The pay page is opened as a top-level navigation; anything but an absolute http(s) URL is refused. */
export const isPayUrl = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(url);

/** A pending reference still blocks a new payment until it expires (the API drops expired ones too). */
export function referenceActive(inv: Pick<SaasInvoiceDto, 'pendingReference'> | null, now: number = Date.now()): boolean {
  const p = inv?.pendingReference;
  if (!p) return false;
  return !p.expiresAt || Date.parse(p.expiresAt) > now;
}

/* ------------------------------------------------------------------ the status line */

export interface StatusNotice {
  tone: 'info' | 'ok' | 'warn' | 'bad' | 'muted';
  icon: string;
  /** i18n key */
  key: string;
  /** Cairo dates for the text ({{date}}, {{periodEnd}}, {{due}}) */
  params: Record<string, string>;
}

const note = (tone: StatusNotice['tone'], icon: string, key: string, params: Record<string, string> = {}): StatusNotice => ({ tone, icon, key, params });

/**
 * Cart mode's wording of the lines that speak of an invoice before the payment (there is none: Odoo creates it when the
 * money arrives). Invoice mode keeps every line as it was.
 */
export const CART_NOTES: Readonly<Record<string, string>> = {
  'subscription.notes.trialInvoice': 'subscription.notes.trialOrder',
  'subscription.notes.trialEndedInvoice': 'subscription.notes.trialEndedOrder',
  'subscription.notes.active': 'subscription.notes.activeCart',
  'subscription.notes.pastDue': 'subscription.notes.pastDueCart',
  'subscription.notes.pastDueNoDate': 'subscription.notes.pastDueNoDateCart',
};

/**
 * The line under the plan that says where the subscription stands and what to do, with its exact last days.
 * Billing OFF keeps the Phase 1 lines; billing ON names the dates of the lifecycle (B3) — and only promises what the
 * lifecycle will do: a restriction «may» follow (it needs the enforcement and a way to pay, §4.2).
 */
export function statusNotice(v: CenterSubscriptionView, b: SaasCenterBillingView | null, today: string): StatusNotice | null {
  if (v.billingMode === 'free') return note('ok', '@tui.sparkles', 'subscription.founding');
  if (!v.billingEnabled) {
    if (v.cancelAtPeriodEnd) return note('warn', '@tui.calendar-x', 'subscription.cancelAtPeriodEnd');
    if (v.state === 'trialing') return note('info', '@tui.info', 'subscription.trialNote');
    if (trialEnded(v)) return note('warn', '@tui.triangle-alert', 'subscription.trialEndedNote');
    if (v.state === 'active') return note('ok', '@tui.circle-check', 'subscription.activeNote');
    return null;
  }
  const last = (end: string | null) => (end ? windowLastDay(end) : null);
  const open = b?.openInvoice ?? null;
  /** cart mode: no invoice before the payment, so the lines speak of paying the order / the renewal */
  const order = liveOrder(b);
  const cart = b?.mode === 'cart';
  const k = (key: string): string => (cart && CART_NOTES[key] ? CART_NOTES[key] : key);
  /** an invoice (or an order) waits for payment: the line says «ادفع» rather than «اشترك» */
  const hasOpen = !!order || (!!open && (open.state === 'open' || open.state === 'pending'));
  const passed = (end: string | null) => !!end && daysUntil(cairoDateOf(end), today) < 1;
  switch (v.state) {
    case 'trialing': {
      const d = last(v.trialEndsAt);
      if (d && hasOpen) return note('info', '@tui.info', k('subscription.notes.trialInvoice'), { date: d });
      return d ? note('info', '@tui.info', 'subscription.notes.trial', { date: d }) : note('info', '@tui.info', 'subscription.trialNote');
    }
    case 'active': {
      if (v.cancelAtPeriodEnd && v.currentPeriodEnd) return note('warn', '@tui.calendar-x', 'subscription.notes.cancelling', { date: v.currentPeriodEnd });
      if (order && order.kind === 'renewal') return note('info', '@tui.receipt-text', 'subscription.notes.renewalOrder', { due: order.dueDate });
      if (open && open.kind === 'renewal' && hasOpen) {
        return note('info', '@tui.receipt-text', 'subscription.notes.renewalOpen', { due: open.dueDate });
      }
      return v.currentPeriodEnd
        ? note('ok', '@tui.circle-check', k('subscription.notes.active'), { date: v.currentPeriodEnd })
        : note('ok', '@tui.circle-check', 'subscription.activeNote');
    }
    case 'past_due': {
      const fromTrial = trialEnded(v);
      if (passed(v.graceEndsAt)) return note('warn', '@tui.triangle-alert', 'subscription.notes.graceOver');
      const d = last(v.graceEndsAt);
      if (fromTrial && hasOpen) return d ? note('warn', '@tui.triangle-alert', k('subscription.notes.trialEndedInvoice'), { date: d }) : note('warn', '@tui.triangle-alert', k('subscription.notes.pastDueNoDate'));
      if (fromTrial) return d ? note('warn', '@tui.triangle-alert', 'subscription.notes.trialEnded', { date: d }) : note('warn', '@tui.triangle-alert', 'subscription.notes.trialEndedNoDate');
      return d && v.currentPeriodEnd
        ? note('warn', '@tui.triangle-alert', k('subscription.notes.pastDue'), { periodEnd: v.currentPeriodEnd, date: d })
        : note('warn', '@tui.triangle-alert', k('subscription.notes.pastDueNoDate'));
    }
    case 'read_only': {
      const d = passed(v.readOnlyEndsAt) ? null : last(v.readOnlyEndsAt);
      return d ? note('bad', '@tui.lock', 'subscription.notes.readOnly', { date: d }) : note('bad', '@tui.lock', 'subscription.notes.readOnlyNoDate');
    }
    case 'cancelled': {
      const d = passed(v.readOnlyEndsAt) ? null : last(v.readOnlyEndsAt);
      return d ? note('muted', '@tui.calendar-x', 'subscription.notes.cancelled', { date: d }) : note('muted', '@tui.calendar-x', 'subscription.notes.cancelledNoDate');
    }
    case 'locked': {
      const d = passed(v.lockedEndsAt) ? null : last(v.lockedEndsAt);
      return d ? note('bad', '@tui.lock-keyhole', 'subscription.notes.locked', { date: d }) : note('bad', '@tui.lock-keyhole', 'subscription.notes.lockedNoDate');
    }
    case 'ended':
      return note('bad', '@tui.lock-keyhole', 'subscription.notes.ended');
  }
}

/* ------------------------------------------------------------------ refusals → the page's words */

export interface BillingErrorText {
  /** i18n key (subscription scope) */
  key: string;
  /** the refresh-the-page kind of refusal: the page reloads its data after showing it */
  reload: boolean;
}

/** B3's refusals of «إلغاء الاشتراك» / «الإبقاء على الاشتراك» (409 subscription_override_invalid, details.why). */
export const CANCEL_REFUSALS = ['not_active', 'no_paid_period', 'already_cancelled', 'free_plan'] as const;

const RELOAD_CODES: ReadonlySet<string> = new Set([
  'checkout_blocked', 'invoice_not_payable', 'invoice_state_conflict', 'payment_pending', 'no_pending_reference', 'invoice_not_found',
  'subscription_override_invalid', 'subscription_conflict',
]);

/**
 * The page's own text for a refusal of the billing endpoints, or null (unknown: the API's message through Toast).
 * `checkout_blocked` names its block (details.blockedBy), the cancel refusal its reason (details.why); a 422
 * `validation` of the details form is «بيانات الفاتورة غير صحيحة»; no answer at all (status 0) is the network.
 */
export function billingErrorText(err: unknown): BillingErrorText | null {
  const e = err as { status?: number; error?: Partial<ApiError> | null } | null;
  const body = e?.error ?? null;
  const code = typeof body?.code === 'string' ? body.code : null;
  const details = (body?.details ?? {}) as Record<string, unknown>;
  const reload = !!code && RELOAD_CODES.has(code);
  switch (code) {
    case 'checkout_blocked': {
      const block = typeof details['blockedBy'] === 'string' ? details['blockedBy'] : null;
      return { key: block ? `subscription.errors.blocked.${block}` : 'subscription.errors.checkout_blocked', reload };
    }
    case 'subscription_override_invalid': {
      const why = details['why'];
      return { key: typeof why === 'string' && (CANCEL_REFUSALS as readonly string[]).includes(why) ? `subscription.errors.cancel.${why}` : 'subscription.errors.subscription_override_invalid', reload };
    }
    case 'validation':
      return { key: 'subscription.errors.details_invalid', reload: false };
    // cart mode (the order endpoints the subscription page calls: create, reset)
    case 'order_not_found': case 'order_not_payable': case 'order_state_conflict': case 'payment_in_progress': case 'method_unavailable':
    case 'too_many_attempts': case 'cart_mode_off': case 'order_paid':
      return { key: `subscription.cart.errors.${code}`, reload: true };
    case 'invoice_not_found': case 'invoice_not_payable': case 'invoice_state_conflict': case 'payment_pending': case 'no_pending_reference':
    case 'details_required': case 'details_invalid': case 'billing_unavailable': case 'owner_only': case 'subscription_not_found':
    case 'subscription_conflict': case 'subscription_read_only': case 'subscription_billing_only':
      return { key: `subscription.errors.${code}`, reload };
    default: {
      // Phase 10 (SAAS_PLAN_ERRORS): a change / renewal / plan refusal reloads the page's data (the plan state moved)
      const plan = planErrorKey(err);
      if (plan) return { key: plan, reload: code !== 'addon_quantity_invalid' };
      if (e?.status === 0) return { key: 'subscription.errors.network', reload: false };
      if (e?.status === 429) return { key: 'subscription.errors.rate_limited', reload: false };
      return null;
    }
  }
}
