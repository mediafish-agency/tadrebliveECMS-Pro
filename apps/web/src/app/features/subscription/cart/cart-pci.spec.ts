import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DOCUMENT, Injector, runInInjectionContext } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type { SaasOrderDto, SaasOrderView } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CartApi } from './cart.api';
import { OrderSession } from './order-session';
import { CartPayCardPage } from './pay-card.page';
import { CartPayWalletPage } from './pay-wallet.page';

/**
 * PCI in the browser (docs/PCI.md; docs/ODOO-ECMS-API.md §23): since v1.3 NO card input exists anywhere in ECMS — a card
 * is typed only on Fawry's plugin page, opened as a top-level navigation after the URL is checked; the card page pays a
 * saved card by its token (`{tokenId}` only), reads Fawry's return query once and removes it. No console, no browser
 * storage, no beacon in any cart file; the wallet number stays in the wallet page's own signals.
 */
const dir = new URL('.', import.meta.url);
const sources = readdirSync(dir).filter((f: string) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
const src = (f: string) => readFileSync(new URL(f, dir), 'utf8');
const CARD_PAGE = src('pay-card.page.ts');

describe('the cart sources (static)', () => {
  it('no console.*, no browser storage, no beacon, no cookie in any cart/* file', () => {
    expect(sources.length).toBeGreaterThan(10);
    for (const f of sources) {
      const s = src(f);
      expect(s, f).not.toMatch(/\bconsole\s*\./);
      expect(s, f).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|sendBeacon)\b/);
      expect(s, f).not.toMatch(/document\.cookie/);
    }
  });

  it('no card input anywhere in ECMS: no cc-* autocomplete, no card number / expiry / CVV field, no iframe', () => {
    for (const f of sources) {
      const s = src(f);
      expect(s, f).not.toMatch(/autocomplete="cc-/);
      expect(s, f).not.toMatch(/<iframe\b/i);
      expect(s, f).not.toMatch(/\b(cvvInput|numberInput|expiryInput|holderInput|cardPayRequest|luhn)\b/i);
    }
    // the card page's only inputs are the saved cards' radios
    const inputs = CARD_PAGE.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(0);
    for (const tag of inputs) expect(tag).toMatch(/tuiRadio type="radio"/);
    expect(CARD_PAGE).not.toMatch(/<form\b/);
  });

  it('the card page calls only the saved cards, the plugin, the token payment and «إزالة»; the token is the whole body', () => {
    expect([...new Set(CARD_PAGE.match(/this\.api\.\w+\(/g))].sort()).toEqual(['this.api.addCard(', 'this.api.deleteSavedCard(', 'this.api.payCard(', 'this.api.savedCards(']);
    expect(CARD_PAGE).toMatch(/this\.api\.payCard\(this\.s\.ref, \{ tokenId \}\)/);
    // the plugin page is opened only after the browser's own check, as a top-level navigation
    expect(CARD_PAGE).toMatch(/const url = pluginUrl\(r\.pluginUrl, this\.doc\.location\.hostname\);[\s\S]*?this\.doc\.location\.assign\(url\)/);
    expect(CARD_PAGE).not.toMatch(/window\.open|target="_blank"/);
    const api = src('cart.api.ts');
    expect(api.match(/payCard\(ref: string, body: SaasCardPayRequest\)/g)).toHaveLength(1);
    expect(CARD_PAGE).not.toMatch(/CenterBillingStore|CenterSubscriptionStore/);
    expect(CARD_PAGE).not.toMatch(/gtag|fbq|ttq|dataLayer|collect/);
  });
});

/* ------------------------------------------------------------------ behaviour */

const ORDER: SaasOrderDto = {
  ref: 'o1', number: 'ORD-2026-000012', kind: 'initial', state: 'awaiting_payment', period: 'month', periodStart: '2026-10-21', periodEnd: '2026-11-20',
  dueDate: '2026-10-21', amountGross: 1140, amountUntaxed: 1000, amountTax: 140, currency: 'EGP', method: null, attemptNo: 0, attempt: null, payable: true,
  paymentInProgress: false, expiresAt: null, paidAt: null, cancelReason: null, invoice: null, createdAt: '2026-10-20T09:00:00Z',
};
const VIEW: SaasOrderView = { environment: 'test', order: ORDER, methods: [{ code: 'card', savedCards: true }, { code: 'wallet', walletSubtypes: ['r2p', 'qr'] }], display: null };

function harness<T>(Page: new () => T, payAnswer: () => Promise<unknown> = async () => ({ step: 'paid', order: { ...ORDER, state: 'paid' } }), query: Record<string, string> = {}) {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }) });
  const doc = Object.assign(new EventTarget(), {
    defaultView: win, visibilityState: 'visible', location: { hostname: 'demo.ecms.localhost', assign: vi.fn() },
  });
  const api = {
    order: vi.fn(async () => VIEW), poll: vi.fn(async () => VIEW), savedCards: vi.fn(async () => ({ savedCards: [] as unknown[] })),
    payCard: vi.fn(payAnswer), payWallet: vi.fn(payAnswer),
    addCard: vi.fn(async () => ({ pluginUrl: PLUGIN, expiresAt: '2026-10-20T10:15:00Z' })), deleteSavedCard: vi.fn(async () => undefined),
  };
  const router = { navigate: vi.fn(async () => true) };
  const qs = new URLSearchParams(query).toString();
  const location = { path: vi.fn(() => `/subscription/pay/o1/card${qs ? `?${qs}` : ''}`), replaceState: vi.fn() };
  const confirm = { ask: vi.fn(async () => true) };
  const injector = Injector.create({
    providers: [
      { provide: DOCUMENT, useValue: doc },
      { provide: CartApi, useValue: api },
      { provide: Router, useValue: router },
      { provide: Location, useValue: location },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ ref: 'o1' }), queryParamMap: convertToParamMap(query) } } },
      { provide: Toast, useValue: { error: vi.fn(), info: vi.fn(), success: vi.fn() } },
      { provide: I18nService, useValue: { t: (k: string) => k, isRtl: () => true, lang: () => 'ar', numerals: () => 'latn' } },
      { provide: ConfirmService, useValue: confirm },
      OrderSession,
    ],
  });
  const page = runInInjectionContext(injector, () => new Page());
  const destroy = () => (injector as unknown as { destroy(): void }).destroy();
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { page, api, router, win, doc, location, confirm, destroy, flush };
}

const PLUGIN = 'https://www.atfawry.com/atfawry/plugin/card-token?accNo=x&customerProfileId=812&returnUrl=https%3A%2F%2Fapi.tadreb.live%2Fecms%2Ffawry%2Fcard%2Freturn%2Fn&locale=ar';
const CARDS = [{ tokenId: 31, brand: 'visa', lastFour: '0002', label: '•••• 0002' }, { tokenId: 32, brand: 'mastercard', lastFour: '0008', label: '•••• 0008' }];

/** A typed value: the handler reads the input element as the browser would hand it over. */
const typed = (value: string) => {
  const el = { value, selectionStart: value.length, setSelectionRange: vi.fn() };
  return { target: el } as unknown as Event;
};

/** What the specs drive of the card page (protected handlers included). */
interface CardPage {
  pay(): Promise<void>;
  addCard(): Promise<void>;
  remove(c: unknown): Promise<void>;
  tokenId(): number | null;
  savedCards(): unknown[];
  returned(): unknown;
  formError(): string | null;
  leaving(): string | null;
}

describe('the card page: saved cards by token, Fawry\'s plugin for a new one, no card data', () => {
  it('a saved card is preselected and paid by its token only; paid → the result page', async () => {
    const h = harness(CartPayCardPage);
    h.api.savedCards.mockResolvedValue({ savedCards: CARDS });
    await h.flush();
    const p = h.page as unknown as CardPage;
    expect(p.tokenId()).toBe(31);
    await p.pay();
    expect(h.api.payCard).toHaveBeenCalledTimes(1);
    expect(h.api.payCard).toHaveBeenCalledWith('o1', { tokenId: 31 });
    expect(h.router.navigate).toHaveBeenCalledWith(['/subscription', 'result', 'o1'], expect.anything());
  });

  it('no saved card: nothing to pay (no request); «إضافة بطاقة جديدة» opens Fawry\'s plugin page as a top-level navigation', async () => {
    const h = harness(CartPayCardPage);
    await h.flush();
    const p = h.page as unknown as CardPage;
    expect(p.tokenId()).toBeNull();
    await p.pay();
    expect(h.api.payCard).not.toHaveBeenCalled();
    await p.addCard();
    expect(h.api.addCard).toHaveBeenCalledWith('o1');
    expect(h.doc.location.assign).toHaveBeenCalledWith(PLUGIN);
    expect(p.leaving()).toBe('plugin');
  });

  it('a plugin URL that is not Fawry\'s plugin page is never opened', async () => {
    for (const bad of ['https://evil.example/atfawry/plugin/card-token?x=1', 'https://www.atfawry.com/ECommercePlugin/addCard/creatCardToken.jsp', `${PLUGIN}#frag`, 'javascript:alert(1)']) {
      const h = harness(CartPayCardPage);
      h.api.addCard.mockResolvedValue({ pluginUrl: bad, expiresAt: '2026-10-20T10:15:00Z' });
      await h.flush();
      const p = h.page as unknown as CardPage;
      await p.addCard();
      expect(h.doc.location.assign, bad).not.toHaveBeenCalled();
      expect(p.formError()).toBe('subscription.cart.card.pluginRefused');
      expect(p.leaving()).toBeNull();
    }
  });

  it('back from Fawry with card=added: the new card preselected, the status line, the query removed (replaceState)', async () => {
    const h = harness(CartPayCardPage, undefined, { card: 'added', token_id: '32' });
    h.api.savedCards.mockResolvedValue({ savedCards: CARDS });
    await h.flush();
    const p = h.page as unknown as CardPage;
    expect(h.location.replaceState).toHaveBeenCalledWith('/subscription/pay/o1/card');
    expect(p.tokenId()).toBe(32);
    expect(p.returned()).toEqual({ kind: 'added', tokenId: 32 });
    // «دفع» clears the status line and pays the new card
    await p.pay();
    expect(h.api.payCard).toHaveBeenCalledWith('o1', { tokenId: 32 });
    expect(p.returned()).toBeNull();
  });

  it('back from Fawry with card=failed: the reason, nothing preselected beyond the saved cards, the query removed', async () => {
    const h = harness(CartPayCardPage, undefined, { card: 'failed', reason: 'cancelled' });
    await h.flush();
    const p = h.page as unknown as CardPage;
    expect(h.location.replaceState).toHaveBeenCalledWith('/subscription/pay/o1/card');
    expect(p.returned()).toEqual({ kind: 'failed', reason: 'cancelled' });
    const odd = harness(CartPayCardPage, undefined, { card: 'failed', reason: '<b>x</b>' });
    await odd.flush();
    expect((odd.page as unknown as CardPage).returned()).toEqual({ kind: 'failed', reason: 'unknown' });
  });

  it('redirect_3ds: a top-level navigation to an allowlisted host only', async () => {
    const h = harness(CartPayCardPage, async () => ({ step: 'redirect_3ds', order: { ...ORDER, state: 'pending' }, redirectUrl: 'https://atfawry.com/ECommercePlugin/3ds/1' }));
    h.api.savedCards.mockResolvedValue({ savedCards: CARDS });
    await h.flush();
    const p = h.page as unknown as CardPage;
    await p.pay();
    expect(h.doc.location.assign).toHaveBeenCalledWith('https://atfawry.com/ECommercePlugin/3ds/1');
    expect(p.leaving()).toBe('bank');

    const bad = harness(CartPayCardPage, async () => ({ step: 'redirect_3ds', order: { ...ORDER, state: 'pending' }, redirectUrl: 'https://evil.example/3ds' }));
    bad.api.savedCards.mockResolvedValue({ savedCards: CARDS });
    await bad.flush();
    await (bad.page as unknown as CardPage).pay();
    expect(bad.doc.location.assign).not.toHaveBeenCalled();
    expect(bad.router.navigate).toHaveBeenCalledWith(['/subscription', 'result', 'o1'], expect.anything());
  });

  it('«إزالة» asks first, archives the card and reads the list again; a refusal by the owner keeps it', async () => {
    const h = harness(CartPayCardPage);
    h.api.savedCards.mockResolvedValue({ savedCards: CARDS });
    await h.flush();
    const p = h.page as unknown as CardPage;
    h.confirm.ask.mockResolvedValueOnce(false);
    await p.remove(CARDS[0]);
    expect(h.api.deleteSavedCard).not.toHaveBeenCalled();
    h.api.savedCards.mockResolvedValue({ savedCards: [CARDS[1]!] });
    await p.remove(CARDS[0]);
    expect(h.api.deleteSavedCard).toHaveBeenCalledWith(31);
    expect(p.savedCards()).toEqual([CARDS[1]]);
    expect(p.tokenId()).toBe(32);
  });
});

describe('the wallet page treats the wallet number the same way', () => {
  interface WalletPage {
    pay(): Promise<void>;
    onPhone(e: Event): void;
    phone(): string;
    subtype(): string;
  }

  it('normalized to 01…, sent once, cleared on submit, pagehide and destroy', async () => {
    const h = harness(CartPayWalletPage, async () => ({ step: 'wallet_approval', order: { ...ORDER, state: 'pending', paymentInProgress: true } }));
    await h.flush();
    const p = h.page as unknown as WalletPage;
    expect(p.subtype()).toBe('r2p'); // a phone (matchMedia matches): R2P first
    p.onPhone(typed('+20 101 234 5678'));
    await p.pay();
    expect(h.api.payWallet).toHaveBeenCalledWith('o1', { subtype: 'r2p', phone: '01012345678' });
    expect(p.phone()).toBe('');
    p.onPhone(typed('٠١٠١٢٣٤٥٦٧٨'));
    expect(p.phone()).toBe('01012345678');
    h.win.dispatchEvent(new Event('pagehide'));
    expect(p.phone()).toBe('');
    p.onPhone(typed('01012345678'));
    h.destroy();
    expect(p.phone()).toBe('');
  });

  it('a wrong number is never sent', async () => {
    const h = harness(CartPayWalletPage);
    await h.flush();
    const p = h.page as unknown as WalletPage;
    p.onPhone(typed('0123'));
    await p.pay();
    expect(h.api.payWallet).not.toHaveBeenCalled();
  });
});
