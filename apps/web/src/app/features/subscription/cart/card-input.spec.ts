import { describe, expect, it } from 'vitest';
import {
  caretAfterFormat, cardBrand, cardDigits, cardNumberState, cardPayRequest, cvvDigits, cvvState, expiryState, fieldError, formatCardNumber, formatExpiry,
  holderText, knownBrand, luhnValid, maxLengthOf, parseExpiry, toAsciiDigits,
} from './card-input';

/**
 * The card form's rules, mirroring the tadreb.live app's `pay-card.ts` (toAsciiDigits, luhnValid, cardBrand, the MM/YY
 * expiry strictly after this month, the 3–4 digit CVV) with the API's 13–19 digits (docs/PCI.md §3 row 2).
 */
const OCT_2026 = new Date(2026, 9, 20);

describe('digits: Arabic-Indic and Persian digits become ASCII (the mobile toAsciiDigits)', () => {
  it('٠–٩ and ۰–۹ → 0–9, anything else unchanged', () => {
    expect(toAsciiDigits('٤٠٠٠ ٠٠٠٠')).toBe('4000 0000');
    expect(toAsciiDigits('۴۱۱۱-۱۱۱۱')).toBe('4111-1111');
    expect(toAsciiDigits('12/٢٨')).toBe('12/28');
    expect(toAsciiDigits('abc')).toBe('abc');
  });

  it('cardDigits drops spaces, dashes and letters, and stops at the brand\'s longest', () => {
    expect(cardDigits('4000-0000 0000 0002')).toBe('4000000000000002');
    expect(cardDigits('٤١١١ ١١١١ ١١١١ ١١١١')).toBe('4111111111111111');
    expect(cardDigits('5'.repeat(25))).toHaveLength(16); // mastercard: 16
    expect(cardDigits('4'.repeat(25))).toHaveLength(19); // visa: up to 19
    expect(cardDigits('3782 822463 10005')).toBe('378282246310005'); // amex: 15
    expect(cardDigits('9'.repeat(30))).toHaveLength(19); // unknown brand: 19
  });
});

describe('Luhn (the mobile luhnValid), 13–19 digits', () => {
  it('the fake Odoo\'s test cards and the classic ones pass', () => {
    for (const n of ['4000000000000002', '4000000000000010', '4000000000003063', '4111111111111111', '5555555555554444', '378282246310005', '4222222222222'])
      expect(luhnValid(n), n).toBe(true);
  });

  it('a wrong checksum, a non-digit, too short or too long fail', () => {
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('4111 1111 1111 1111')).toBe(false);
    expect(luhnValid('411111111111')).toBe(false); // 12 digits
    expect(luhnValid('4'.repeat(19) + '0')).toBe(false); // 20 digits
    expect(luhnValid('')).toBe(false);
  });
});

describe('brand of the prefix (the logo only)', () => {
  it('Visa 4, Mastercard 51–55 / 22–27, Amex 34 / 37, ميزة 507 / 508 / 6, else none', () => {
    expect(cardBrand('4000')).toBe('visa');
    expect(cardBrand('5105')).toBe('mastercard');
    expect(cardBrand('2221')).toBe('mastercard');
    expect(cardBrand('3782')).toBe('amex');
    expect(cardBrand('5078')).toBe('meeza');
    expect(cardBrand('6011')).toBe('meeza');
    expect(cardBrand('9')).toBeNull();
    expect(cardBrand('')).toBeNull();
    expect(maxLengthOf('mastercard')).toBe(16);
    expect(maxLengthOf(null)).toBe(19);
  });

  it('a saved card\'s brand: one of the four logos, else none', () => {
    expect(knownBrand('visa')).toBe('visa');
    expect(knownBrand('amex')).toBe('amex');
    expect(knownBrand('unionpay')).toBeNull();
    expect(knownBrand(null)).toBeNull();
  });
});

describe('grouping and the caret', () => {
  it('groups of four, Amex 4-6-5, no trailing space', () => {
    expect(formatCardNumber('4000000000000002')).toBe('4000 0000 0000 0002');
    expect(formatCardNumber('40000')).toBe('4000 0');
    expect(formatCardNumber('4000')).toBe('4000');
    expect(formatCardNumber('378282246310005')).toBe('3782 822463 10005');
    expect(formatCardNumber('')).toBe('');
  });

  it('the caret keeps as many digits before it as before the reformat', () => {
    const f = formatCardNumber('400012345');
    expect(f).toBe('4000 1234 5');
    expect(caretAfterFormat(f, 4)).toBe(4);
    expect(caretAfterFormat(f, 5)).toBe(6);
    expect(caretAfterFormat(f, 9)).toBe(f.length);
    expect(caretAfterFormat(f, 0)).toBe(0);
  });
});

describe('field states', () => {
  it('the number: empty, incomplete while typed, invalid at full length with a bad checksum, ok', () => {
    expect(cardNumberState('')).toBe('empty');
    expect(cardNumberState('4000')).toBe('incomplete');
    expect(cardNumberState('4000000000000002')).toBe('ok');
    expect(cardNumberState('5555555555554445')).toBe('invalid');
    expect(cardNumberState('4111111111111112')).toBe('incomplete'); // a visa may still be 19 long
    expect(cardNumberState('4111111111111112000')).toBe('invalid');
  });

  it('the expiry «MM/YY»: a month on its own from 2–9, the slash from the third digit, an autofilled 4-digit year', () => {
    expect(formatExpiry('1')).toBe('1');
    expect(formatExpiry('4')).toBe('04');
    expect(formatExpiry('12')).toBe('12');
    expect(formatExpiry('123')).toBe('12/3');
    expect(formatExpiry('1228')).toBe('12/28');
    expect(formatExpiry('12/289')).toBe('12/28');
    expect(formatExpiry('٠٩/٢٨')).toBe('09/28');
    expect(formatExpiry('09/2028')).toBe('09/28');
    expect(formatExpiry('9-28')).toBe('09/28');
    expect(parseExpiry('09/28')).toEqual({ month: '09', year: '28' });
    expect(parseExpiry('09/2')).toBeNull();
  });

  it('the expiry must be a real month strictly after the current one (the API refuses this month too)', () => {
    expect(expiryState('', OCT_2026)).toBe('empty');
    expect(expiryState('1', OCT_2026)).toBe('incomplete');
    expect(expiryState('12/2', OCT_2026)).toBe('incomplete');
    expect(expiryState('13', OCT_2026)).toBe('invalid');
    expect(expiryState('00/28', OCT_2026)).toBe('invalid');
    expect(expiryState('13/28', OCT_2026)).toBe('invalid');
    expect(expiryState('10/26', OCT_2026)).toBe('past');
    expect(expiryState('09/26', OCT_2026)).toBe('past');
    expect(expiryState('11/26', OCT_2026)).toBe('ok');
    expect(expiryState('01/27', OCT_2026)).toBe('ok');
  });

  it('the CVV: 3 digits, 4 for Amex, 3–4 when the brand is unknown', () => {
    expect(cvvDigits('١٢٣٤٥')).toBe('1234');
    expect(cvvState('')).toBe('empty');
    expect(cvvState('12', 'visa')).toBe('incomplete');
    expect(cvvState('123', 'visa')).toBe('ok');
    expect(cvvState('1234', 'visa')).toBe('invalid');
    expect(cvvState('123', 'amex')).toBe('incomplete');
    expect(cvvState('1234', 'amex')).toBe('ok');
    expect(cvvState('123')).toBe('ok');
    expect(cvvState('1234')).toBe('ok');
  });

  it('the holder: one space between words, no control characters, at most 64', () => {
    expect(holderText('  MOHAMED   SDEEK\t')).toBe(' MOHAMED SDEEK ');
    expect(holderText('A\u0000B')).toBe('AB');
    expect(holderText('x'.repeat(80))).toHaveLength(64);
  });

  it('inline errors: quiet while typing, shown after leaving the field or when complete and wrong', () => {
    expect(fieldError('number', 'incomplete', false)).toBeNull();
    expect(fieldError('number', 'incomplete', true)).toBe('subscription.cart.card.errors.number');
    expect(fieldError('number', 'invalid', false)).toBe('subscription.cart.card.errors.number');
    expect(fieldError('number', 'empty', false)).toBeNull();
    expect(fieldError('number', 'empty', true)).toBe('subscription.cart.card.errors.numberRequired');
    expect(fieldError('expiry', 'past', false)).toBe('subscription.cart.card.errors.expiryPast');
    expect(fieldError('cvv', 'ok', true)).toBeNull();
  });
});

describe('the request (SaasCardPayRequest): built only from complete fields', () => {
  const card = { number: '4000000000000002', expiry: '09/28', cvv: '123', holder: '  MOHAMED SDEEK ' };

  it('a new card: digits, MM, YY, the CVV and the trimmed holder (null when empty)', () => {
    expect(cardPayRequest(card, null, OCT_2026)).toEqual({ card: { number: '4000000000000002', expMonth: '09', expYear: '28', cvv: '123', holder: 'MOHAMED SDEEK' } });
    expect(cardPayRequest({ ...card, holder: '' }, null, OCT_2026)).toEqual({ card: { number: '4000000000000002', expMonth: '09', expYear: '28', cvv: '123', holder: null } });
  });

  it('a saved card: its token and the CVV only (never the number)', () => {
    expect(cardPayRequest({ number: '', expiry: '', cvv: '987', holder: '' }, 31, OCT_2026)).toEqual({ tokenId: 31, cvv: '987' });
    expect(cardPayRequest({ ...card, cvv: '98' }, 31, OCT_2026)).toBeNull();
  });

  it('any incomplete or wrong field → null (the page shows the inline errors instead)', () => {
    expect(cardPayRequest({ ...card, number: '4000000000000003' }, null, OCT_2026)).toBeNull();
    expect(cardPayRequest({ ...card, expiry: '10/26' }, null, OCT_2026)).toBeNull();
    expect(cardPayRequest({ ...card, expiry: '09/2' }, null, OCT_2026)).toBeNull();
    expect(cardPayRequest({ ...card, cvv: '12' }, null, OCT_2026)).toBeNull();
    expect(cardPayRequest({ ...card, cvv: '1234' }, null, OCT_2026)).toBeNull(); // a Visa has 3
  });
});
