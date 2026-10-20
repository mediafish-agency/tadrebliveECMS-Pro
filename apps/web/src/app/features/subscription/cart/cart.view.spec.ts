import '@angular/compiler'; // JIT for the partially compiled Angular packages (HttpErrorResponse's module)
import { describe, expect, it } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import type { SaasOrderAttemptDto, SaasOrderDto } from '@ecms/shared';
import {
  CARD_RETURN_KEYS, CART_ERROR_KEYS, METHOD_SEGMENT, canStartPayment, cardReturnText, cartErrorText, countdown, defaultWalletSubtype, knownBrand, methodItems, orderOutcome,
  resumeTarget, savedCardLabel, walletSubtypes,
} from './cart.view';

const attempt = (patch: Partial<SaasOrderAttemptDto> = {}): SaasOrderAttemptDto => ({
  n: 1, method: 'card', state: 'pending', reference: null, expiresAt: null, error: null, tokenId: null, startedAt: '2026-10-20T10:00:00Z', ...patch,
});
const order = (patch: Partial<SaasOrderDto> = {}): SaasOrderDto => ({
  ref: 'o1', number: 'ORD-2026-000012', kind: 'initial', state: 'awaiting_payment', period: 'month', periodStart: '2026-10-21', periodEnd: '2026-11-20',
  dueDate: '2026-10-21', amountGross: 1140, amountUntaxed: 1000, amountTax: 140, currency: 'EGP', method: null, attemptNo: 0, attempt: null, payable: true,
  paymentInProgress: false, expiresAt: null, paidAt: null, cancelReason: null, invoice: null, createdAt: '2026-10-20T09:00:00Z', ...patch,
});
const err = (status: number, code?: string, details?: Record<string, unknown>) => new HttpErrorResponse({ status, error: code ? { code, message: { ar: 'x', en: 'x' }, details } : null });

describe('orderOutcome: where an order stands for the owner', () => {
  it('paid; closed (cancelled / expired / failed); start (nothing tried)', () => {
    expect(orderOutcome(order({ state: 'paid' }))).toBe('paid');
    for (const s of ['cancelled', 'expired', 'failed'] as const) expect(orderOutcome(order({ state: s })), s).toBe('closed');
    expect(orderOutcome(order())).toBe('start');
    expect(orderOutcome(order({ state: 'draft' }))).toBe('start');
  });

  it('pending: a live attempt, an order pending in Odoo, an attempt starting / waiting / done but not booked yet', () => {
    expect(orderOutcome(order({ paymentInProgress: true, attempt: attempt() }))).toBe('pending');
    expect(orderOutcome(order({ state: 'pending', attempt: attempt() }))).toBe('pending');
    for (const s of ['starting', 'draft', 'pending', 'done'] as const) expect(orderOutcome(order({ attempt: attempt({ state: s }) })), s).toBe('pending');
  });

  it('failed: the last attempt errored or was cancelled (a card saved by a 3DS is never «needs CVV» since v1.3)', () => {
    expect(orderOutcome(order({ attempt: attempt({ state: 'error', error: 'declined' }) }))).toBe('failed');
    expect(orderOutcome(order({ attempt: attempt({ state: 'cancel', error: 'cancelled' }) }))).toBe('failed');
    expect(orderOutcome(order({ attempt: attempt({ state: 'error', error: 'card_saved_needs_cvv', tokenId: 31 }) }))).toBe('failed');
  });

  it('a payment may start only on a draft / awaiting order with nothing live', () => {
    expect(canStartPayment(order())).toBe(true);
    expect(canStartPayment(order({ state: 'draft' }))).toBe(true);
    expect(canStartPayment(order({ paymentInProgress: true }))).toBe(false);
    expect(canStartPayment(order({ state: 'pending' }))).toBe(false);
    expect(canStartPayment(order({ state: 'paid' }))).toBe(false);
  });
});

describe('resumeTarget: «متابعة» picks the order up where it stands', () => {
  it('nothing tried → the method list; a live attempt → its method\'s page; settled → the result', () => {
    expect(resumeTarget(order())).toEqual({ commands: ['/subscription', 'checkout', 'o1'] });
    for (const [m, seg] of Object.entries(METHOD_SEGMENT)) {
      expect(resumeTarget(order({ paymentInProgress: true, attempt: attempt({ method: m as SaasOrderAttemptDto['method'] }) }))).toEqual({ commands: ['/subscription', 'pay', 'o1', seg] });
    }
    expect(resumeTarget(order({ attempt: attempt({ state: 'error', tokenId: 31 }) }))).toEqual({ commands: ['/subscription', 'result', 'o1'] });
    expect(resumeTarget(order({ state: 'paid' }))).toEqual({ commands: ['/subscription', 'result', 'o1'] });
    expect(resumeTarget(order({ attempt: attempt({ state: 'error', error: 'declined' }) }))).toEqual({ commands: ['/subscription', 'result', 'o1'] });
  });
});

describe('the method list and the wallet flows', () => {
  it('only the methods Odoo offers, in the checkout\'s order, each with its self-hosted logos', () => {
    const items = methodItems([{ code: 'myfawry' }, { code: 'card', savedCards: true }, { code: 'pay_at_fawry', referenceHours: 48 }]);
    expect(items.map((i) => i.code)).toEqual(['card', 'pay_at_fawry', 'myfawry']);
    expect(items[0]!.logos).toEqual(['img/pay/visa.svg', 'img/pay/mastercard.svg', 'img/pay/meeza.svg']);
    expect(items.every((i) => i.logos.every((l) => /^img\/pay\/[a-z]+\.svg$/.test(l)))).toBe(true);
    expect(methodItems([])).toEqual([]);
  });

  it('wallet: the offered flows (none listed: both); R2P first on a phone, the QR on a computer', () => {
    expect(walletSubtypes(undefined)).toEqual(['r2p', 'qr']);
    expect(walletSubtypes({ code: 'wallet', walletSubtypes: ['qr'] })).toEqual(['qr']);
    expect(defaultWalletSubtype(['r2p', 'qr'], true)).toBe('r2p');
    expect(defaultWalletSubtype(['r2p', 'qr'], false)).toBe('qr');
    expect(defaultWalletSubtype(['r2p'], false)).toBe('r2p');
  });
});

describe('saved cards and Fawry\'s plugin return (v1.3)', () => {
  const cards = [{ tokenId: 31, label: '•••• 0001', lastFour: '0001' }, { tokenId: 32, label: '', lastFour: '0008' }];
  it('the label is Odoo\'s «•••• 0001», else built from the last four digits; a brand we have a logo for', () => {
    expect(savedCardLabel(cards[0]!)).toBe('•••• 0001');
    expect(savedCardLabel(cards[1]!)).toBe('•••• 0008');
    expect(knownBrand('visa')).toBe('visa');
    expect(knownBrand('visa card')).toBeNull();
    expect(knownBrand(null)).toBeNull();
  });
  it('added: the card named (its last four), or «choose it» when the list does not have it; failed: its reason', () => {
    expect(cardReturnText({ kind: 'added', tokenId: 31 }, cards)).toEqual({ key: 'subscription.cart.card.return.added', ok: true, card: '•••• 0001' });
    expect(cardReturnText({ kind: 'added', tokenId: 99 }, cards)).toEqual({ key: 'subscription.cart.card.return.addedChoose', ok: true, card: null });
    for (const r of ['declined', 'cancelled', 'unverified', 'provider_error', 'session_expired', 'unknown'] as const) {
      expect(cardReturnText({ kind: 'failed', reason: r }, cards)).toEqual({ key: `subscription.cart.card.return.${r}`, ok: false, card: null });
    }
  });
});

describe('countdown: the reference\'s time left', () => {
  const now = Date.parse('2026-10-20T10:00:00Z');
  it('hours:minutes; soon under 2 h; expired; none without a date', () => {
    expect(countdown('2026-10-22T10:00:00Z', now)).toEqual({ state: 'ok', text: '48:00' });
    expect(countdown('2026-10-20T11:59:30Z', now)).toEqual({ state: 'soon', text: '2:00' });
    expect(countdown('2026-10-20T10:05:00Z', now)).toEqual({ state: 'soon', text: '0:05' });
    expect(countdown('2026-10-20T09:59:00Z', now).state).toBe('expired');
    expect(countdown(null, now).state).toBe('none');
    expect(countdown('not a date', now).state).toBe('none');
  });
});

describe('cartErrorText: every refusal in the page\'s own words (never the raw text)', () => {
  it('no card field exists any more: card refusals are one message; the wallet number is the only field', () => {
    expect(cartErrorText(err(400, 'card_invalid'))).toEqual({ key: 'subscription.cart.errors.card_invalid', action: 'none' });
    expect(cartErrorText(err(400, 'invalid_card', { field: 'cvv' }))).toEqual({ key: 'subscription.cart.errors.card_invalid', action: 'none' });
    expect(cartErrorText(err(400, 'card_data_not_accepted'))).toEqual({ key: 'subscription.cart.errors.card_data_not_accepted', action: 'none' });
    expect(cartErrorText(err(400, 'invalid_card', { field: 'wallet' })).field).toBe('phone');
    expect(cartErrorText(err(422, 'wallet_phone'))).toEqual({ key: 'subscription.cart.wallet.phoneInvalid', action: 'none', field: 'phone' });
  });

  it('a decline by its reason; the saved card gone; a live attempt; already paid; the method off; the order gone; the mode off', () => {
    expect(cartErrorText(err(402, 'payment_declined', { reason: 'three_ds_failed' })).key).toBe('subscription.cart.errors.declined.three_ds_failed');
    expect(cartErrorText(err(402, 'payment_declined', { reason: 'other' })).key).toBe('subscription.cart.errors.payment_declined');
    expect(cartErrorText(err(404, 'token_not_found')).action).toBe('cards');
    expect(cartErrorText(err(409, 'payment_in_progress')).action).toBe('reload');
    for (const c of ['order_paid', 'paid_not_reset', 'paid_not_cancelled']) expect(cartErrorText(err(409, c)).action, c).toBe('result');
    expect(cartErrorText(err(422, 'method_unavailable')).action).toBe('checkout');
    expect(cartErrorText(err(404, 'order_not_found')).action).toBe('subscription');
    expect(cartErrorText(err(409, 'cart_mode_off')).action).toBe('subscription');
    expect(cartErrorText(err(429, 'too_many_attempts')).key).toBe('subscription.cart.errors.too_many_attempts');
    expect(cartErrorText(err(409, 'checkout_blocked', { blockedBy: 'order_open' })).key).toBe('subscription.errors.blocked.order_open');
  });

  it('no answer, the throttle, an unknown code', () => {
    expect(cartErrorText(new HttpErrorResponse({ status: 0 })).key).toBe('subscription.errors.network');
    expect(cartErrorText(err(429)).key).toBe('subscription.errors.rate_limited');
    expect(cartErrorText(err(500, 'internal')).key).toBe('subscription.errors.generic');
    expect(cartErrorText(null).key).toBe('subscription.errors.generic');
  });
});

describe('the cart pages\' words exist in both languages (subscription scope)', () => {
  it('every key the cart code names, the methods, the reasons and the refusals', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { ODOO_PAYMENT_ATTEMPT_ERRORS, SAAS_CART_METHODS } = await import('@ecms/shared');
    const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
    // every literal `subscription.cart.…` / `subscription.notes.…` key in the cart pages, the open-order card and the views
    const dir = new URL('.', import.meta.url);
    const files = [
      ...readdirSync(dir).filter((f: string) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f: string) => new URL(f, dir)),
      new URL('../open-order.card.ts', import.meta.url), new URL('../checkout.card.ts', import.meta.url), new URL('../billing.view.ts', import.meta.url),
    ];
    const literal = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/'subscription\.((?:cart|notes)\.[A-Za-z0-9_.]+[A-Za-z0-9_])'/g)) literal.add(m[1]!);
    const keys = [
      ...literal,
      ...SAAS_CART_METHODS.flatMap((m) => [`cart.checkout.lines.${m}`, `methods.${m}`]),
      ...ODOO_PAYMENT_ATTEMPT_ERRORS.map((e) => `cart.reasons.${e}`),
      ...CART_ERROR_KEYS.map((e) => `cart.errors.${e}`),
      ...['visa', 'mastercard', 'meeza', 'amex'].map((b) => `cart.brands.${b}`),
      ...['r2p', 'qr'].map((m) => `cart.wallet.modes.${m}`),
      ...['cancelled', 'expired', 'failed'].map((s) => `cart.result.closed.${s}`),
      ...CARD_RETURN_KEYS.map((r) => `cart.card.return.${r}`),
    ];
    expect(literal.size).toBeGreaterThan(80);
    for (const lang of ['ar', 'en']) {
      const texts = JSON.parse(readFileSync(new URL(`../../../../../public/i18n/subscription/${lang}.json`, import.meta.url), 'utf8'));
      for (const k of keys) expect(get(texts, k), `${lang}: subscription.${k}`).toEqual(expect.any(String));
    }
  });
});
