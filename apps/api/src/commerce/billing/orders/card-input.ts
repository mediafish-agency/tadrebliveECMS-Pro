/**
 * The card input of `POST API.saas.subscriptionOrders.payCard` (docs/PCI.md §3 controls 2–3; docs/CART-PAYMENTS-PLAN.md
 * §B.8). The ONLY place ECMS reads card data:
 *  - the shape is checked with strict zod objects (no unknown key, strings only — a 16-digit number never travels as a
 *    JSON number); a failure is `card_invalid` whose issues carry PATHS only, never a value;
 *  - the content with fixed codes: `card_number` (13–19 digits, Luhn), `card_expiry` (MM / YY, not before this month,
 *    at most 20 years ahead), `card_cvv` (3–4 digits); the holder (optional, ≤ 64, no digit — a number typed into it is
 *    refused, never echoed); Arabic-Indic and Persian digits are converted, spaces and dashes stripped;
 *  - the values live in a CardInput / CvvInput / WalletPhone whose fields are private (`#`): `toJSON()`,
 *    `[inspect.custom]` and `toString()` answer `'[card]'`, so a stray log line, a serialization or an error message
 *    prints nothing. `wire()` builds the fresh object of the ONE init_payment request; `wipe()` blanks the fields once
 *    the call is over.
 */
import { inspect } from 'node:util';
import { HttpException } from '@nestjs/common';
import { normalizeEgMobile, type OdooCardInput, type SaasPayError } from '@ecms/shared';
import { z } from 'zod';
import { BILLING_MESSAGES } from '../errors.js';

const MASK = '[card]';

/** A fixed error of the card path: its code and, for the body shape, the paths of the bad fields — never a value. */
export class CardInputError extends HttpException {
  constructor(readonly code: Extract<SaasPayError, 'card_invalid' | 'card_number' | 'card_expiry' | 'card_cvv' | 'wallet_phone'>, paths: string[] = []) {
    const m = BILLING_MESSAGES[code];
    super({ statusCode: m.status, code, message: m.message, issues: paths.map((p) => ({ path: p, code })) }, m.status);
    this.name = 'CardInputError';
  }
}

/** Arabic-Indic (٠–٩) and Persian (۰–۹) digits → ASCII; spaces and dashes (any) stripped. */
export function normalizeDigits(s: string, strip = true): string {
  const ascii = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return strip ? ascii.replace(/[\s  -‏  　\-‐-―−]/g, '') : ascii.trim();
}

export function luhn(n: string): boolean {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = n.charCodeAt(n.length - 1 - i) - 48;
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

const NewCardSchema = z.object({
  card: z.object({
    number: z.string().max(40),
    expMonth: z.string().max(4),
    expYear: z.string().max(6),
    cvv: z.string().max(8),
    holder: z.string().max(80).nullish(),
  }).strict(),
}).strict();
const SavedCardSchema = z.object({ tokenId: z.number().int().positive().max(2_147_483_647), cvv: z.string().max(8) }).strict();
const WalletSchema = z.object({ subtype: z.enum(['r2p', 'qr']), phone: z.string().max(32).nullish() }).strict();

const pathsOf = (e: z.ZodError): string[] => [...new Set(e.issues.map((i) => i.path.join('.')).filter(Boolean))].slice(0, 6);

function cvvOf(raw: string): string {
  const cvv = normalizeDigits(raw);
  if (!/^[0-9]{3,4}$/.test(cvv)) throw new CardInputError('card_cvv', ['cvv']);
  return cvv;
}

/** A CVV alone (a saved card's charge). */
export class CvvInput {
  #cvv: string;
  private constructor(cvv: string) {
    this.#cvv = cvv;
  }
  static of(raw: string): CvvInput {
    return new CvvInput(cvvOf(raw));
  }
  value(): string {
    return this.#cvv;
  }
  wipe(): void {
    this.#cvv = '';
  }
  toJSON(): string {
    return MASK;
  }
  toString(): string {
    return MASK;
  }
  [inspect.custom](): string {
    return MASK;
  }
}

/** A new card, validated (see the file comment). */
export class CardInput {
  #number: string;
  #month: string;
  #year: string;
  #cvv: string;
  #holder: string | null;

  private constructor(number: string, month: string, year: string, cvv: string, holder: string | null) {
    this.#number = number;
    this.#month = month;
    this.#year = year;
    this.#cvv = cvv;
    this.#holder = holder;
  }

  /** The `card` object of the request; `now` = this month (Cairo). Throws CardInputError. */
  static of(raw: { number: string; expMonth: string; expYear: string; cvv: string; holder?: string | null }, now: Date = new Date()): CardInput {
    const number = normalizeDigits(raw.number);
    if (!/^[0-9]{13,19}$/.test(number) || !luhn(number)) throw new CardInputError('card_number', ['card.number']);
    const mm = normalizeDigits(raw.expMonth);
    let yy = normalizeDigits(raw.expYear);
    if (/^[0-9]{4}$/.test(yy) && yy.startsWith('20')) yy = yy.slice(2);
    if (!/^[0-9]{1,2}$/.test(mm) || !/^[0-9]{2}$/.test(yy)) throw new CardInputError('card_expiry', ['card.expMonth', 'card.expYear']);
    const month = Number(mm);
    if (month < 1 || month > 12) throw new CardInputError('card_expiry', ['card.expMonth']);
    const cairo = new Date(now.getTime() + 2 * 3600_000);
    const current = (cairo.getUTCFullYear() % 100) * 12 + cairo.getUTCMonth() + 1;
    const exp = Number(yy) * 12 + month;
    if (exp < current || exp > current + 20 * 12) throw new CardInputError('card_expiry', ['card.expMonth', 'card.expYear']);
    const cvv = cvvOf(raw.cvv);
    let holder: string | null = null;
    if (raw.holder != null) {
      const h = raw.holder.normalize('NFKC').replace(/\s+/g, ' ').trim();
      // never a digit in a name (a card number typed there must not travel on), never control characters
      if (h.length > 64 || /[\p{Nd}\p{Cc}]/u.test(h)) throw new CardInputError('card_invalid', ['card.holder']);
      holder = h || null;
    }
    return new CardInput(number, String(month).padStart(2, '0'), yy, cvv, holder);
  }

  get last4(): string {
    return this.#number.slice(-4);
  }

  /** The `card` object of the ONE init_payment request (a fresh object each time). */
  wire(): OdooCardInput {
    return { number: this.#number, expiry_month: this.#month, expiry_year: this.#year, cvv: this.#cvv, ...(this.#holder ? { holder: this.#holder } : {}) };
  }

  wipe(): void {
    this.#number = '';
    this.#month = '';
    this.#year = '';
    this.#cvv = '';
    this.#holder = null;
  }

  toJSON(): string {
    return MASK;
  }
  toString(): string {
    return MASK;
  }
  [inspect.custom](): string {
    return MASK;
  }
}

/** An R2P wallet's mobile number (Odoo wants the local `01…` form); never stored, never logged. */
export class WalletPhone {
  #phone: string;
  private constructor(p: string) {
    this.#phone = p;
  }
  static of(raw: string): WalletPhone {
    const e164 = normalizeEgMobile(normalizeDigits(raw, false));
    if (!e164 || !/^\+201[0125][0-9]{8}$/.test(e164)) throw new CardInputError('wallet_phone', ['phone']);
    return new WalletPhone(`0${e164.slice(3)}`);
  }
  value(): string {
    return this.#phone;
  }
  wipe(): void {
    this.#phone = '';
  }
  toJSON(): string {
    return MASK;
  }
  toString(): string {
    return MASK;
  }
  [inspect.custom](): string {
    return MASK;
  }
}

export type CardPayInput = { kind: 'new'; card: CardInput } | { kind: 'saved'; tokenId: number; cvv: CvvInput };

/** The card route's body → a new card or a saved card + CVV (CardInputError otherwise). */
export function parseCardPay(body: unknown, now: Date = new Date()): CardPayInput {
  if (body && typeof body === 'object' && 'card' in (body as object)) {
    const r = NewCardSchema.safeParse(body);
    if (!r.success) throw new CardInputError('card_invalid', pathsOf(r.error));
    return { kind: 'new', card: CardInput.of(r.data.card, now) };
  }
  const r = SavedCardSchema.safeParse(body);
  if (!r.success) throw new CardInputError('card_invalid', pathsOf(r.error));
  return { kind: 'saved', tokenId: r.data.tokenId, cvv: CvvInput.of(r.data.cvv) };
}

export type WalletPayInput = { subtype: 'r2p'; phone: WalletPhone } | { subtype: 'qr' };

export function parseWalletPay(body: unknown): WalletPayInput {
  const r = WalletSchema.safeParse(body);
  if (!r.success) throw new CardInputError('wallet_phone', pathsOf(r.error));
  if (r.data.subtype === 'qr') return { subtype: 'qr' };
  if (!r.data.phone) throw new CardInputError('wallet_phone', ['phone']);
  return { subtype: 'r2p', phone: WalletPhone.of(r.data.phone) };
}

/**
 * Blank the parsed body of a payment request once it was read (it would otherwise live as long as the request object):
 * every string value in it, recursively, replaced by `''`.
 */
export function wipeBody(req: { body?: unknown }): void {
  const walk = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    for (const k of Object.keys(v as Record<string, unknown>)) {
      const x = (v as Record<string, unknown>)[k];
      if (typeof x === 'string') (v as Record<string, unknown>)[k] = '';
      else walk(x);
    }
  };
  walk(req.body);
}
