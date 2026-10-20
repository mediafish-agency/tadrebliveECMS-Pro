/**
 * The card form's rules (docs/CART-PAYMENTS-PLAN.md §C; mirrors the tadreb.live app's `pay-card.ts`): digit
 * normalization (Arabic-Indic and Persian digits), the number in groups of four with the brand of its prefix, Luhn, the
 * MM/YY expiry (strictly after the current month, as the API's `card-input.ts`), the 3–4 digit CVV, and the one request
 * the page sends (SaasCardPayRequest). Pure: no Angular, no storage, no logging — the values pass through and are kept
 * nowhere (the page holds them in its own signals only, docs/PCI.md §3 row 8).
 */
import type { SaasCardPayRequest } from '@ecms/shared';

/** Arabic-Indic (٠–٩, U+0660) and Persian (۰–۹, U+06F0) digits → ASCII 0–9; everything else as it came. */
export function toAsciiDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export const CARD_NUMBER_MIN = 13;
export const CARD_NUMBER_MAX = 19;
export const CARD_HOLDER_MAX = 64;

export type CardBrand = 'visa' | 'mastercard' | 'meeza' | 'amex';
export const CARD_BRANDS: readonly CardBrand[] = ['visa', 'mastercard', 'meeza', 'amex'];

/** The brand of a number's prefix (for the logo only, never for validation): Visa 4, Mastercard 51–55 / 22–27, Amex 34 / 37, ميزة 507 / 508 / 6. */
export function cardBrand(digits: string): CardBrand | null {
  if (/^4/.test(digits)) return 'visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'mastercard';
  if (/^3[47]/.test(digits)) return 'amex';
  if (/^(50[78]|6)/.test(digits)) return 'meeza';
  return null;
}

/** A saved card's brand as Odoo names it (visa | mastercard | meeza | amex, else lowercased or null) → a logo we have, else null. */
export const knownBrand = (brand: string | null | undefined): CardBrand | null =>
  (CARD_BRANDS as readonly string[]).includes(brand ?? '') ? (brand as CardBrand) : null;

/** The lengths a complete number of the brand may have (an unknown brand: any of 13–19). */
function lengthsOf(brand: CardBrand | null): readonly number[] {
  switch (brand) {
    case 'visa': return [13, 16, 19];
    case 'mastercard': return [16];
    case 'amex': return [15];
    case 'meeza': return [16, 19];
    default: return [13, 14, 15, 16, 17, 18, 19];
  }
}

/** The longest number the brand allows (where the field stops accepting digits). */
export const maxLengthOf = (brand: CardBrand | null): number => Math.max(...lengthsOf(brand));

/** What was typed or pasted → its digits only (spaces, dashes and anything else dropped), at most the brand's longest. */
export function cardDigits(raw: string): string {
  const d = toAsciiDigits(raw).replace(/\D/g, '');
  return d.slice(0, maxLengthOf(cardBrand(d)));
}

/** «4000 0000 0000 0002»: groups of four (Amex 4-6-5), for the field and the preview. */
export function formatCardNumber(digits: string): string {
  if (cardBrand(digits) === 'amex') return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)].filter(Boolean).join(' ');
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** The Luhn checksum over 13–19 digits. */
export function luhnValid(num: string): boolean {
  if (!/^\d+$/.test(num) || num.length < CARD_NUMBER_MIN || num.length > CARD_NUMBER_MAX) return false;
  let sum = 0;
  let alternate = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let digit = num.charCodeAt(i) - 48;
    if (alternate) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    alternate = !alternate;
  }
  return sum % 10 === 0;
}

/** A field's state: nothing yet, still being typed, wrong, or complete and right (`past` = an expiry already gone). */
export type FieldState = 'empty' | 'incomplete' | 'invalid' | 'past' | 'ok';

/** ok = a length of its brand and the Luhn checksum; invalid = as long as the brand allows and still wrong. */
export function cardNumberState(digits: string): FieldState {
  if (!digits) return 'empty';
  const brand = cardBrand(digits);
  if (lengthsOf(brand).includes(digits.length) && luhnValid(digits)) return 'ok';
  if (digits.length >= maxLengthOf(brand)) return 'invalid';
  return 'incomplete';
}

/**
 * The expiry as typed → «MM/YY»: digits only, at most four; a first digit above 1 is a month on its own («4» → «04»);
 * the slash appears from the third digit (so deleting it never fights the user).
 */
export function formatExpiry(raw: string): string {
  const ascii = toAsciiDigits(raw);
  // an autofilled «09/2028» or «9-28»: the month, then the year's last two digits
  const full = /^\s*(\d{1,2})\s*[/-]\s*(\d{4}|\d{2})\s*$/.exec(ascii);
  if (full) return `${full[1]!.padStart(2, '0')}/${full[2]!.slice(-2)}`;
  let d = ascii.replace(/\D/g, '');
  if (/^[2-9]/.test(d)) d = `0${d}`;
  d = d.slice(0, 4);
  return d.length >= 3 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

/** «MM/YY» → its month and two-digit year, or null while incomplete. */
export function parseExpiry(s: string): { month: string; year: string } | null {
  const m = /^(\d{2})\/(\d{2})$/.exec(s);
  return m ? { month: m[1]!, year: m[2]! } : null;
}

/** ok = a real month strictly after the current one (the API's rule: this month is refused too). */
export function expiryState(s: string, now: Date = new Date()): FieldState {
  if (!s) return 'empty';
  const p = parseExpiry(s);
  if (!p) {
    if (!/^\d{1,2}(\/\d?)?$/.test(s)) return 'invalid';
    const mm = s.slice(0, 2);
    return mm.length === 2 && (mm === '00' || Number(mm) > 12) ? 'invalid' : 'incomplete';
  }
  const month = Number(p.month);
  if (month < 1 || month > 12) return 'invalid';
  const expiry = (2000 + Number(p.year)) * 12 + (month - 1);
  return expiry > now.getFullYear() * 12 + now.getMonth() ? 'ok' : 'past';
}

/** The CVV as typed → its digits, at most four. */
export const cvvDigits = (raw: string): string => toAsciiDigits(raw).replace(/\D/g, '').slice(0, 4);

/** ok = 3 digits (4 for Amex; 3–4 when the brand is unknown, e.g. a saved card of another brand). */
export function cvvState(cvv: string, brand: CardBrand | null = null): FieldState {
  if (!cvv) return 'empty';
  const ok = brand === 'amex' ? cvv.length === 4 : brand ? cvv.length === 3 : cvv.length === 3 || cvv.length === 4;
  if (ok) return 'ok';
  return cvv.length >= (brand === 'amex' || !brand ? 4 : 3) ? 'invalid' : 'incomplete';
}

/** The holder as typed: no control characters, one space between words, at most 64. */
export const holderText = (raw: string): string => raw.replace(/\s+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '').slice(0, CARD_HOLDER_MAX);

/** The field whose error is shown («رقم البطاقة غير صحيح», …): the inline message under it. */
export type CardField = 'number' | 'expiry' | 'cvv';

/**
 * A field's error key (subscription scope, `cart.card.errors.*`) or null. A field still being typed is quiet until it
 * was left once (`touched`, on blur); a wrong complete value (a failed Luhn at full length, month 13) shows at once.
 */
export function fieldError(field: CardField, state: FieldState, touched: boolean): string | null {
  if (state === 'ok' || (state === 'empty' && !touched)) return null;
  if (state === 'incomplete' && !touched) return null;
  if (field === 'expiry' && state === 'past') return 'subscription.cart.card.errors.expiryPast';
  if (state === 'empty') return `subscription.cart.card.errors.${field}Required`;
  return `subscription.cart.card.errors.${field}`;
}

/** What the form holds (the page's own signals, read once at submit). */
export interface CardFormValue {
  /** digits only */
  number: string;
  /** «MM/YY» */
  expiry: string;
  cvv: string;
  holder: string;
}

/**
 * The body of POST API.saas.subscriptionOrders.payCard: a new card, or a saved card + its CVV; null when a field is
 * not complete (the page then shows the inline errors). The ONLY place the request is built.
 */
export function cardPayRequest(f: CardFormValue, tokenId: number | null, now: Date = new Date()): SaasCardPayRequest | null {
  if (tokenId !== null) return cvvState(f.cvv) === 'ok' ? { tokenId, cvv: f.cvv } : null;
  const brand = cardBrand(f.number);
  const exp = parseExpiry(f.expiry);
  if (cardNumberState(f.number) !== 'ok' || !exp || expiryState(f.expiry, now) !== 'ok' || cvvState(f.cvv, brand) !== 'ok') return null;
  const holder = f.holder.trim();
  return { card: { number: f.number, expMonth: exp.month, expYear: exp.year, cvv: f.cvv, holder: holder || null } };
}

/**
 * The caret after a reformat: as many digits before it as before the edit (so typing in the middle of «4000 00|00»
 * keeps the caret where the user is, not at the end).
 */
export function caretAfterFormat(formatted: string, digitsBefore: number): number {
  if (digitsBefore <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i]!)) seen++;
    if (seen === digitsBefore) return i + 1;
  }
  return formatted.length;
}
