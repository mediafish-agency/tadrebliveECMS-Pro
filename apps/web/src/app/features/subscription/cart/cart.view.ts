/**
 * Cart payments on «اشتراك المركز» (docs/CART-PAYMENTS-PLAN.md §C): where an order stands for the owner, which page
 * resumes it, the method list, the reference countdown and every refusal of the order endpoints in the page's own words.
 * Pure; unit-tested in cart.view.spec.ts.
 */
import {
  SAAS_CARD_RETURN_REASONS, SAAS_CART_METHODS,
  type ApiError, type OdooPaymentAttemptError, type SaasCardReturn, type SaasCartMethod, type SaasCartMethodOption, type SaasOrderDto, type SaasSavedCardDto,
  type SaasWalletSubtype,
} from '@ecms/shared';

/* ------------------------------------------------------------------ where an order stands */

/**
 *  - paid       done: the result page reloads the boot (and leaves the paywall)
 *  - pending    an attempt is live or being confirmed (a reference to pay, a wallet request, a 3DS page, an answer late)
 *  - failed     the last attempt failed (declined, 3DS failed, expired…): try again or another method
 *  - closed     the order itself is over (cancelled, expired, refused): back to «اشتراك المركز»
 *  - start      nothing attempted yet: choose a method
 */
export type OrderOutcome = 'paid' | 'pending' | 'failed' | 'closed' | 'start';

export function orderOutcome(o: Pick<SaasOrderDto, 'state' | 'attempt' | 'paymentInProgress'>): OrderOutcome {
  if (o.state === 'paid') return 'paid';
  if (o.state === 'cancelled' || o.state === 'expired' || o.state === 'failed') return 'closed';
  const a = o.attempt;
  if (o.paymentInProgress || o.state === 'pending') return 'pending';
  if (a && (a.state === 'starting' || a.state === 'draft' || a.state === 'pending' || a.state === 'done')) return 'pending';
  if (a && (a.state === 'error' || a.state === 'cancel')) return 'failed';
  return 'start';
}

/** The route segment of each method's page (`/subscription/pay/:ref/<segment>`). */
export const METHOD_SEGMENT: Readonly<Record<SaasCartMethod, string>> = { card: 'card', pay_at_fawry: 'reference', wallet: 'wallet', myfawry: 'myfawry' };

/** A router target (absolute commands under the app's base, so `/admin` works too). */
export interface CartTarget {
  commands: string[];
  queryParams?: Record<string, string>;
}

export const subscriptionTarget = (): CartTarget => ({ commands: ['/subscription'] });
export const checkoutTarget = (ref: string): CartTarget => ({ commands: ['/subscription', 'checkout', ref] });
export const payTarget = (ref: string, method: SaasCartMethod): CartTarget => ({ commands: ['/subscription', 'pay', ref, METHOD_SEGMENT[method]] });
export const resultTarget = (ref: string): CartTarget => ({ commands: ['/subscription', 'result', ref] });

/**
 * «متابعة» of an order (the open-order card, the banner's «الدفع الآن»): the page that picks it up where it stands —
 * a live attempt goes back to its method's page, nothing attempted yet to the method list, anything settled to the
 * result page.
 */
export function resumeTarget(o: Pick<SaasOrderDto, 'ref' | 'state' | 'attempt' | 'paymentInProgress' | 'method'>): CartTarget {
  switch (orderOutcome(o)) {
    case 'start': return checkoutTarget(o.ref);
    case 'pending': {
      const m = o.attempt?.method ?? o.method;
      return m ? payTarget(o.ref, m) : resultTarget(o.ref);
    }
    default: return resultTarget(o.ref);
  }
}

/** «لديك عملية دفع قيد الانتظار»: an attempt is live (the open-order card's wording and its confirm before a change). */
export const attemptLive = (o: Pick<SaasOrderDto, 'paymentInProgress'>): boolean => !!o.paymentInProgress;

/** A payment may be started on the order now (the method list is open): nothing live, not settled. */
export const canStartPayment = (o: Pick<SaasOrderDto, 'state' | 'paymentInProgress'>): boolean =>
  (o.state === 'draft' || o.state === 'awaiting_payment') && !o.paymentInProgress;

/** The failed attempt's reason (i18n `cart.reasons.<code>`). */
export const failureReason = (o: Pick<SaasOrderDto, 'attempt'>): OdooPaymentAttemptError | null => o.attempt?.error ?? null;

/* ------------------------------------------------------------------ the method list */

export interface MethodItem {
  code: SaasCartMethod;
  /** self-hosted logos (public/img/pay/*.svg), in the order shown */
  logos: string[];
  option: SaasCartMethodOption;
}

const LOGOS: Readonly<Record<SaasCartMethod, string[]>> = {
  card: ['visa', 'mastercard', 'meeza'],
  pay_at_fawry: ['fawry'],
  wallet: ['wallet'],
  myfawry: ['myfawry'],
};

/** A logo's path, relative to the app's base (`img/pay/visa.svg`). */
export const payLogo = (name: string): string => `img/pay/${name}.svg`;

/** The methods Odoo offers for the order, in the checkout's order (SAAS_CART_METHODS), each with its logos. */
export function methodItems(options: readonly SaasCartMethodOption[]): MethodItem[] {
  return SAAS_CART_METHODS.flatMap((code) => {
    const option = options.find((o) => o.code === code);
    return option ? [{ code, logos: LOGOS[code].map(payLogo), option }] : [];
  });
}

/** The wallet flows offered (none listed: both), R2P first on a phone, the QR first on a computer. */
export function walletSubtypes(option: SaasCartMethodOption | undefined): SaasWalletSubtype[] {
  const offered = option?.walletSubtypes?.length ? option.walletSubtypes : (['r2p', 'qr'] as SaasWalletSubtype[]);
  return (['r2p', 'qr'] as const).filter((s) => offered.includes(s));
}

export function defaultWalletSubtype(offered: readonly SaasWalletSubtype[], isPhone: boolean): SaasWalletSubtype {
  const want: SaasWalletSubtype = isPhone ? 'r2p' : 'qr';
  return offered.includes(want) ? want : (offered[0] ?? 'r2p');
}

/* ------------------------------------------------------------------ saved cards and Fawry's plugin (v1.3) */

export type CardBrand = 'visa' | 'mastercard' | 'meeza' | 'amex';
export const CARD_BRANDS: readonly CardBrand[] = ['visa', 'mastercard', 'meeza', 'amex'];

/** A saved card's brand as Odoo names it (visa | mastercard | meeza | amex, else lowercased or null) → a logo we have, else null. */
export const knownBrand = (brand: string | null | undefined): CardBrand | null =>
  (CARD_BRANDS as readonly string[]).includes(brand ?? '') ? (brand as CardBrand) : null;

/** «•••• 0002» (Odoo's label, else built from the last four digits — never more of the card). */
export const savedCardLabel = (c: Pick<SaasSavedCardDto, 'label' | 'lastFour'>): string => (c.label || `•••• ${c.lastFour}`);

/**
 * The status line after Fawry's plugin sent the owner back (`?card=added&token_id=…` / `?card=failed&reason=…`): the
 * i18n key (subscription scope) and whether it is good news. `added` with the card it added (found in the saved cards)
 * names its last four digits; without it, the owner is asked to choose the card.
 */
export function cardReturnText(r: SaasCardReturn, cards: readonly Pick<SaasSavedCardDto, 'tokenId' | 'label' | 'lastFour'>[]): { key: string; ok: boolean; card: string | null } {
  if (r.kind === 'added') {
    const c = cards.find((x) => x.tokenId === r.tokenId);
    return c ? { key: 'subscription.cart.card.return.added', ok: true, card: savedCardLabel(c) } : { key: 'subscription.cart.card.return.addedChoose', ok: true, card: null };
  }
  return { key: `subscription.cart.card.return.${r.reason}`, ok: false, card: null };
}

/** Every reason the card return names (the i18n spec checks both languages have each text). */
export const CARD_RETURN_KEYS = ['added', 'addedChoose', ...SAAS_CARD_RETURN_REASONS, 'unknown'] as const;

/* ------------------------------------------------------------------ the reference */

/**
 * «9876 543 210»-style groups are the invoice card's (`groupReference`); the countdown of a reference's validity:
 * `soon` under 2 h (the page warns), the hours and minutes left as «47:05».
 */
export interface Countdown {
  state: 'none' | 'ok' | 'soon' | 'expired';
  /** «47:05» (hours:minutes, the hours unpadded) */
  text: string;
}

export const REFERENCE_SOON_MS = 2 * 60 * 60 * 1000;

export function countdown(expiresAt: string | null | undefined, now: number = Date.now()): Countdown {
  const at = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(at)) return { state: 'none', text: '' };
  const left = at - now;
  if (left <= 0) return { state: 'expired', text: '0:00' };
  const minutes = Math.ceil(left / 60_000);
  const text = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  return { state: left < REFERENCE_SOON_MS ? 'soon' : 'ok', text };
}

/* ------------------------------------------------------------------ refusals → the page's words */

/**
 * What the page does after showing the message:
 *  - none          stay (the owner fixes the input or tries again)
 *  - reload        the order changed: load it again (a live attempt shows as such)
 *  - result        the order is paid or being settled: the result page
 *  - checkout      the method is not available: back to the method list
 *  - subscription  the order is gone or cart payments are off: back to «اشتراك المركز»
 *  - cards         the saved card is gone: load the saved cards again
 * Since v1.3 no card field exists in ECMS: the only field a refusal can name is the wallet's number.
 */
export type CartErrorAction = 'none' | 'reload' | 'result' | 'checkout' | 'subscription' | 'cards';

export interface CartErrorText {
  /** i18n key (subscription scope) */
  key: string;
  action: CartErrorAction;
  /** the wallet field the message belongs under (inline, announced) */
  field?: 'phone';
}

const DECLINE_REASONS = ['declined', 'card_rejected', 'three_ds_failed'] as const;

/**
 * The page's own text for a refusal of the order endpoints (SAAS_PAY_ERRORS and the billing codes they share), never
 * the server's raw text, never a value (docs/PCI.md).
 */
export function cartErrorText(err: unknown): CartErrorText {
  const e = err as { status?: number; error?: Partial<ApiError> | null } | null;
  const body = e?.error ?? null;
  const code = typeof body?.code === 'string' ? body.code : null;
  const details = (body?.details ?? {}) as Record<string, unknown>;
  const k = (c: string) => `subscription.cart.errors.${c}`;
  switch (code) {
    case 'wallet_phone': return { key: 'subscription.cart.wallet.phoneInvalid', action: 'none', field: 'phone' };
    case 'card_invalid': case 'invalid_card':
      return details['field'] === 'wallet' || details['field'] === 'phone'
        ? { key: 'subscription.cart.wallet.phoneInvalid', action: 'none', field: 'phone' }
        : { key: k('card_invalid'), action: 'none' };
    case 'card_data_not_accepted': return { key: k('card_data_not_accepted'), action: 'none' };
    case 'payment_declined': {
      const reason = details['reason'];
      return { key: (DECLINE_REASONS as readonly unknown[]).includes(reason) ? k(`declined.${reason as string}`) : k('payment_declined'), action: 'none' };
    }
    case 'token_not_found': return { key: k('token_not_found'), action: 'cards' };
    case 'payment_in_progress': case 'request_in_progress': return { key: k('payment_in_progress'), action: 'reload' };
    case 'order_paid': case 'paid_not_reset': case 'paid_not_cancelled': return { key: k('order_paid'), action: 'result' };
    case 'order_not_payable': case 'order_state_conflict': case 'order_closed': return { key: k(code), action: 'reload' };
    case 'method_unavailable': return { key: k('method_unavailable'), action: 'checkout' };
    case 'too_many_attempts': return { key: k('too_many_attempts'), action: 'none' };
    case 'order_not_found': return { key: k('order_not_found'), action: 'subscription' };
    case 'cart_mode_off': return { key: k('cart_mode_off'), action: 'subscription' };
    case 'billing_unavailable': case 'owner_only': case 'subscription_billing_only': case 'subscription_read_only':
      return { key: `subscription.errors.${code}`, action: 'none' };
    case 'checkout_blocked': {
      const block = typeof details['blockedBy'] === 'string' ? details['blockedBy'] : null;
      return { key: block ? `subscription.errors.blocked.${block}` : 'subscription.errors.checkout_blocked', action: 'subscription' };
    }
    default:
      if (e?.status === 0) return { key: 'subscription.errors.network', action: 'none' };
      if (e?.status === 429) return { key: 'subscription.errors.rate_limited', action: 'none' };
      if (e?.status === 404) return { key: k('order_not_found'), action: 'subscription' };
      return { key: 'subscription.errors.generic', action: 'none' };
  }
}

/** Every code cartErrorText names (the i18n spec checks both languages have each text). */
export const CART_ERROR_KEYS = [
  'card_invalid', 'card_data_not_accepted', 'payment_declined', 'declined.declined', 'declined.card_rejected', 'declined.three_ds_failed', 'token_not_found', 'payment_in_progress',
  'order_paid', 'order_not_payable', 'order_state_conflict', 'order_closed', 'method_unavailable', 'too_many_attempts', 'order_not_found', 'cart_mode_off',
] as const;
