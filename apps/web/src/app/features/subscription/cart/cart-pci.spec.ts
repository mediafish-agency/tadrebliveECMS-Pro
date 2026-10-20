import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DOCUMENT, Injector, runInInjectionContext } from '@angular/core';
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
 * PCI in the browser (docs/PCI.md §3 row 8; docs/CART-PAYMENTS-PLAN.md §C «Card data in the browser»): the card lives in
 * the card page's own signals only, is cleared on every submit, on destroy and on `pagehide`, goes only to POST
 * …/pay/card, never to a store, the router, storage, Transloco params, analytics or the console; the form has no
 * `action`; the inputs carry the autocomplete hints and no `name`.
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

  it('the card form has no action / method (never a native submit), and prevents the submit itself', () => {
    const forms = CARD_PAGE.match(/<form\b[^>]*>/g) ?? [];
    expect(forms).toHaveLength(1);
    for (const f of forms) {
      expect(f).not.toMatch(/\baction\b/i);
      expect(f).not.toMatch(/\bmethod\s*=/i);
      expect(f).toMatch(/\(submit\)="onSubmit\(\$event\)"/);
    }
    expect(CARD_PAGE).toMatch(/onSubmit\(e: Event\): void \{\s*e\.preventDefault\(\);/);
  });

  it('every card input: dir=ltr, the cc-* autocomplete, spellcheck off, numeric where it is a number, and no name', () => {
    const inputs = CARD_PAGE.match(/<input #(numberInput|expiryInput|cvvInput|holderInput)\b[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(4);
    const want: Record<string, { ac: string; numeric: boolean }> = {
      numberInput: { ac: 'cc-number', numeric: true }, expiryInput: { ac: 'cc-exp', numeric: true }, cvvInput: { ac: 'cc-csc', numeric: true },
      holderInput: { ac: 'cc-name', numeric: false },
    };
    for (const tag of inputs) {
      const ref = /#(\w+)/.exec(tag)![1]!;
      expect(tag, ref).toContain(`autocomplete="${want[ref]!.ac}"`);
      expect(tag, ref).toContain('dir="ltr"');
      expect(tag, ref).toContain('spellcheck="false"');
      if (want[ref]!.numeric) expect(tag, ref).toContain('inputmode="numeric"');
      expect(tag, ref).not.toMatch(/\bname\s*=/);
      expect(tag, ref).not.toMatch(/formControl|ngModel/);
      // never a password field (a password manager would offer to keep the CVV)
      expect(tag, ref).not.toContain('type="password"');
    }
  });

  it('card values never reach Transloco params, the router state, a store or analytics', () => {
    for (const m of CARD_PAGE.matchAll(/transloco:\s*\{([^}]*)\}/g)) expect(m[1]).not.toMatch(/number\(|numberText|cvv\(|expiry\(|holder\(/);
    expect(CARD_PAGE).not.toMatch(/\bstate\s*:/); // no router navigation state
    expect(CARD_PAGE).not.toMatch(/CenterBillingStore|CenterSubscriptionStore/);
    expect(CARD_PAGE).not.toMatch(/gtag|fbq|ttq|dataLayer|collect/);
    // the only request that carries the card
    expect(CARD_PAGE.match(/this\.api\.\w+\(/g)).toEqual(['this.api.savedCards(', 'this.api.payCard(']);
    const api = src('cart.api.ts');
    expect(api.match(/payCard\(ref: string, body: SaasCardPayRequest\)/g)).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ behaviour */

const ORDER: SaasOrderDto = {
  ref: 'o1', number: 'ORD-2026-000012', kind: 'initial', state: 'awaiting_payment', period: 'month', periodStart: '2026-10-21', periodEnd: '2026-11-20',
  dueDate: '2026-10-21', amountGross: 1140, amountUntaxed: 1000, amountTax: 140, currency: 'EGP', method: null, attemptNo: 0, attempt: null, payable: true,
  paymentInProgress: false, expiresAt: null, paidAt: null, cancelReason: null, invoice: null, createdAt: '2026-10-20T09:00:00Z',
};
const VIEW: SaasOrderView = { environment: 'test', order: ORDER, methods: [{ code: 'card', savedCards: true }, { code: 'wallet', walletSubtypes: ['r2p', 'qr'] }], display: null };

function harness<T>(Page: new () => T, payAnswer: () => Promise<unknown> = async () => ({ step: 'paid', order: { ...ORDER, state: 'paid' } })) {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }) });
  const doc = Object.assign(new EventTarget(), {
    defaultView: win, visibilityState: 'visible', location: { hostname: 'demo.ecms.localhost', assign: vi.fn() },
  });
  const api = {
    order: vi.fn(async () => VIEW), poll: vi.fn(async () => VIEW), savedCards: vi.fn(async () => ({ savedCards: [] })),
    payCard: vi.fn(payAnswer), payWallet: vi.fn(payAnswer),
  };
  const router = { navigate: vi.fn(async () => true) };
  const injector = Injector.create({
    providers: [
      { provide: DOCUMENT, useValue: doc },
      { provide: CartApi, useValue: api },
      { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ ref: 'o1' }), queryParamMap: convertToParamMap({}) } } },
      { provide: Toast, useValue: { error: vi.fn(), info: vi.fn(), success: vi.fn() } },
      { provide: I18nService, useValue: { t: (k: string) => k, isRtl: () => true, lang: () => 'ar', numerals: () => 'latn' } },
      { provide: ConfirmService, useValue: { ask: vi.fn(async () => true) } },
      OrderSession,
    ],
  });
  const page = runInInjectionContext(injector, () => new Page());
  const destroy = () => (injector as unknown as { destroy(): void }).destroy();
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { page, api, router, win, doc, destroy, flush };
}

/** A typed value: the handler reads the input element as the browser would hand it over. */
const typed = (value: string) => {
  const el = { value, selectionStart: value.length, setSelectionRange: vi.fn() };
  return { target: el } as unknown as Event;
};

/** What the specs drive of the card page (protected handlers included). */
interface CardPage {
  pay(): Promise<void>;
  onNumber(e: Event): void;
  onExpiry(e: Event): void;
  onCvv(e: Event): void;
  onHolder(e: Event): void;
  errorOf(f: string): string | null;
  number(): string;
  expiry(): string;
  cvv(): string;
  holder(): string;
  tokenId(): number | null;
  leaving(): boolean;
}
function fill(p: CardPage) {
  p.onNumber(typed('4000 0000 0000 0002'));
  p.onExpiry(typed('09/28'));
  p.onCvv(typed('123'));
  p.onHolder(typed('MOHAMED SDEEK'));
}
const values = (p: CardPage) => [p.number(), p.expiry(), p.cvv(), p.holder()];

describe('the card page keeps the card in its own signals only, and drops it', () => {
  it('a new card: the request goes once to payCard, and the values are gone from the page before the answer', async () => {
    let release!: (v: unknown) => void;
    const h = harness(CartPayCardPage, () => new Promise((r) => (release = r)));
    await h.flush();
    const p = h.page as unknown as CardPage;
    fill(p);
    expect(values(p)).toEqual(['4000000000000002', '09/28', '123', 'MOHAMED SDEEK']);
    const done = p.pay();
    await h.flush();
    expect(h.api.payCard).toHaveBeenCalledTimes(1);
    expect(h.api.payCard).toHaveBeenCalledWith('o1', { card: { number: '4000000000000002', expMonth: '09', expYear: '28', cvv: '123', holder: 'MOHAMED SDEEK' } });
    // cleared on submit, while the request is still in flight
    expect(values(p)).toEqual(['', '', '', '']);
    release({ step: 'paid', order: { ...ORDER, state: 'paid' } });
    await done;
    expect(h.router.navigate).toHaveBeenCalledWith(['/subscription', 'result', 'o1'], expect.anything());
  });

  it('cleared on a refusal too (the owner types it again); a refused field gets its inline error', async () => {
    const h = harness(CartPayCardPage, async () => {
      throw { status: 422, error: { code: 'card_number', message: { ar: 'x', en: 'x' } } };
    });
    await h.flush();
    const p = h.page as unknown as CardPage;
    fill(p);
    await p.pay();
    expect(values(p)).toEqual(['', '', '', '']);
    expect(p.errorOf('number')).toBe('subscription.cart.card.errors.number');
  });

  it('an incomplete card is never sent (the inline errors instead), and stays for the owner to fix', async () => {
    const h = harness(CartPayCardPage);
    await h.flush();
    const p = h.page as unknown as CardPage;
    p.onNumber(typed('4000 0000 0000 0003'));
    p.onExpiry(typed('09/28'));
    p.onCvv(typed('123'));
    await p.pay();
    expect(h.api.payCard).not.toHaveBeenCalled();
    expect(p.number()).toBe('4000000000000003');
    expect(p.errorOf('number')).toBe('subscription.cart.card.errors.number');
  });

  it('cleared on pagehide (the bfcache, another navigation) and when the page is destroyed', async () => {
    const h = harness(CartPayCardPage);
    await h.flush();
    const p = h.page as unknown as CardPage;
    fill(p);
    h.win.dispatchEvent(new Event('pagehide'));
    expect(values(p)).toEqual(['', '', '', '']);
    fill(p);
    h.destroy();
    expect(values(p)).toEqual(['', '', '', '']);
  });

  it('redirect_3ds: a top-level navigation to an allowlisted host only', async () => {
    const h = harness(CartPayCardPage, async () => ({ step: 'redirect_3ds', order: { ...ORDER, state: 'pending' }, redirectUrl: 'https://atfawry.com/ECommercePlugin/3ds/1' }));
    await h.flush();
    const p = h.page as unknown as CardPage;
    fill(p);
    await p.pay();
    expect(h.doc.location.assign).toHaveBeenCalledWith('https://atfawry.com/ECommercePlugin/3ds/1');
    expect(p.leaving()).toBe(true);

    const bad = harness(CartPayCardPage, async () => ({ step: 'redirect_3ds', order: { ...ORDER, state: 'pending' }, redirectUrl: 'https://evil.example/3ds' }));
    await bad.flush();
    const q = bad.page as unknown as CardPage;
    fill(q);
    await q.pay();
    expect(bad.doc.location.assign).not.toHaveBeenCalled();
    expect(bad.router.navigate).toHaveBeenCalledWith(['/subscription', 'result', 'o1'], expect.anything());
  });

  it('a saved card sends its token and the CVV only', async () => {
    const h = harness(CartPayCardPage);
    h.api.savedCards.mockResolvedValue({ savedCards: [{ tokenId: 31, brand: 'visa', lastFour: '0002', label: '•••• 0002' }] } as never);
    await h.flush();
    const p = h.page as unknown as CardPage;
    expect(p.tokenId()).toBe(31);
    p.onCvv(typed('987'));
    await p.pay();
    expect(h.api.payCard).toHaveBeenCalledWith('o1', { tokenId: 31, cvv: '987' });
    expect(p.cvv()).toBe('');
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
