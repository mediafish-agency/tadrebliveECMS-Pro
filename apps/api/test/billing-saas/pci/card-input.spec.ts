/**
 * The card routes' bodies (card-input.ts; docs/PCI.md §2 row 2, docs/ODOO-ECMS-API.md §23.6), unit level: since v1.3
 * `pay/card` is `{tokenId}` only and `pay/card/add` `{}` — card data in any spelling, at any depth, as a key or a value
 * is `card_data_not_accepted` with no path and no value; another shape is `card_invalid` with paths only; the wallet
 * phone in its masked wrapper; the body wiped.
 */
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { CARD_DATA_KEY_RE, CardInputError, WalletPhone, hasCardData, parseCardAdd, parseCardPay, parseWalletPay, wipeBody } from '../../../src/commerce/billing/orders/card-input.js';

const PAN = '4111111111111111';

const refusal = (fn: () => unknown): { code: string; body: unknown } => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CardInputError);
    return { code: (e as CardInputError).code, body: (e as CardInputError).getResponse() };
  }
  throw new Error('not refused');
};

describe('pay/card: a saved card\'s token id, nothing else', () => {
  it('{tokenId} is the only accepted body', () => {
    expect(parseCardPay({ tokenId: 31 })).toEqual({ tokenId: 31 });
    expect(parseCardPay({ tokenId: 2_147_483_647 })).toEqual({ tokenId: 2_147_483_647 });
  });

  it('card data in any spelling, at any depth, as a key or a value → card_data_not_accepted, no path, no value', () => {
    const bodies: unknown[] = [
      { card: { number: PAN } }, { tokenId: 1, cvv: '123' }, { tokenId: 1, CVV: '123' }, { tokenId: 1, Cvc: '123' }, { tokenId: 1, csc: '123' },
      { number: PAN }, { pan: PAN }, { PAN: PAN }, { cardNumber: PAN }, { card_number: PAN }, { 'card-number': PAN }, { 'card[number]': PAN }, { 'card.number': PAN },
      { expMonth: '09' }, { exp_year: '39' }, { expiry: '09/39' }, { ExpiryDate: '0939' }, { holder: 'X' }, { cardholderName: 'X' }, { nameOnCard: 'X' },
      { tokenId: 1, nested: { deeper: { cvv2: '123' } } }, [{ cvv: '123' }], { tokenId: 1, list: [{ x: { pan: '1' } }] },
      { tokenId: 1, note: PAN }, { tokenId: 1, note: '4111 1111 1111 1111' }, { tokenId: 1, note: '4111-1111-1111-1111' }, { tokenId: 1, note: '٤١١١١١١١١١١١١١١١' },
      { tokenId: Number(PAN) }, { [PAN]: 1 }, { tokenId: 1, a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } },
    ];
    for (const b of bodies) {
      const r = refusal(() => parseCardPay(b));
      expect(r.code, JSON.stringify(b)).toBe('card_data_not_accepted');
      expect(r.body).toEqual({ statusCode: 400, code: 'card_data_not_accepted', message: expect.objectContaining({ ar: expect.any(String), en: expect.any(String) }) });
      expect(JSON.stringify(r.body)).not.toMatch(/4111|123|09|39/);
    }
  });

  it('any other shape → card_invalid with the paths only', () => {
    for (const b of [undefined, null, 'x', 7, {}, { tokenId: '31' }, { tokenId: 0 }, { tokenId: -1 }, { tokenId: 1.5 }, { tokenId: 2_147_483_648 }, { tokenId: 1, other: 'a' }]) {
      expect(refusal(() => parseCardPay(b)).code, JSON.stringify(b)).toBe('card_invalid');
    }
    const r = refusal(() => parseCardPay({ tokenId: 'abc' }));
    expect(JSON.stringify(r.body)).toContain('"path":"tokenId"');
    expect(JSON.stringify(r.body)).not.toContain('abc');
  });

  it('the key rule: card words are matched however they are written; ordinary keys are not', () => {
    for (const k of ['card', 'cards', 'cardnumber', 'number', 'pan', 'cvv', 'cvv2', 'cvc', 'csc', 'cid', 'securitycode', 'expmonth', 'expiryyear', 'exp', 'holder', 'holdername', 'cardholder', 'nameoncard', 'track2', 'ccnum']) {
      expect(CARD_DATA_KEY_RE.test(k), k).toBe(true);
    }
    for (const k of ['tokenid', 'token', 'subtype', 'phone', 'period', 'ref', 'method']) expect(CARD_DATA_KEY_RE.test(k), k).toBe(false);
    expect(hasCardData({ tokenId: 31, period: 'month', subtype: 'qr' })).toBe(false);
    expect(hasCardData({ phone: '01012345678' })).toBe(false); // 11 digits: a wallet number, not a card
  });
});

describe('pay/card/add: an empty body', () => {
  it('{} (or no body) is accepted; card data is card_data_not_accepted; anything else card_invalid', () => {
    expect(() => parseCardAdd({})).not.toThrow();
    expect(() => parseCardAdd(undefined)).not.toThrow();
    expect(refusal(() => parseCardAdd({ card: { number: PAN, cvv: '123' } })).code).toBe('card_data_not_accepted');
    expect(refusal(() => parseCardAdd({ returnUrl: 'https://evil.example/' })).code).toBe('card_invalid');
  });
});

describe('the wallet phone and the body wipe', () => {
  it('the R2P phone in a masked wrapper; a bad one names the field only', () => {
    const w = parseWalletPay({ subtype: 'r2p', phone: '٠١٠١٢٣٤٥٦٧٨' });
    if (w.subtype !== 'r2p') throw new Error('subtype');
    expect(w.phone.value()).toBe('01012345678');
    for (const shown of [JSON.stringify({ w }), String(w.phone), inspect(w)]) expect(shown).not.toContain('1012345678');
    w.phone.wipe();
    expect(w.phone.value()).toBe('');
    expect(parseWalletPay({ subtype: 'qr' })).toEqual({ subtype: 'qr' });
    const bad = refusal(() => WalletPhone.of('0123'));
    expect(bad.code).toBe('wallet_phone');
    expect(JSON.stringify(bad.body)).not.toContain('0123');
  });

  it('wipeBody blanks every string and number, at any depth', () => {
    const req = { body: { tokenId: 31, a: { b: [PAN, { c: '123' }] } } as unknown };
    wipeBody(req);
    expect(req.body).toEqual({ tokenId: 0, a: { b: ['', { c: '' }] } });
  });
});
