/**
 * The bodies of the card and wallet payment requests (docs/PCI.md §2; docs/ODOO-ECMS-API.md §23.6). Since v1.3 (the owner's
 * decision of 2026-10-20) ECMS never takes card data: a card is typed only on Fawry's plugin page, and ECMS pays a SAVED
 * card by its Odoo token id.
 *  - parseCardPay(): `POST …/pay/card` is `{tokenId}` and nothing else. A body with card data — a card-like key
 *    (CARD_DATA_KEY_RE over the key lowercased without separators: card*, number, pan, cvv / cvc / csc, exp* / expiry*,
 *    holder…; any case, at any depth, arrays included), a key or a value with 12 digits or more — is refused
 *    `400 card_data_not_accepted`, a FIXED answer with no path and no value, nothing logged; any other shape is
 *    `400 card_invalid` (its issues carry paths only, never a value);
 *  - parseCardAdd(): `POST …/pay/card/add` is `{}` (card data refused the same way);
 *  - parseWalletPay(): an R2P wallet's mobile number lives in a WalletPhone whose field is private (`#`): `toJSON()`,
 *    `[inspect.custom]` and `toString()` answer `'[card]'`, so a stray log line, a serialization or an error message
 *    prints nothing; `wipe()` blanks it once the call is over;
 *  - wipeBody(): the parsed body blanked as soon as it was read.
 * The card routes keep their own small JSON parser without a raw body (pci.ts), as defence in depth.
 */
import { inspect } from 'node:util';
import { HttpException } from '@nestjs/common';
import { normalizeEgMobile, type SaasPayError } from '@ecms/shared';
import { z } from 'zod';
import { BILLING_MESSAGES } from '../errors.js';

const MASK = '[card]';

/** A fixed error of the payment bodies: its code and, for the body shape, the paths of the bad fields — never a value. */
export class CardInputError extends HttpException {
  constructor(readonly code: Extract<SaasPayError, 'card_invalid' | 'card_data_not_accepted' | 'wallet_phone'>, paths: string[] = []) {
    const m = BILLING_MESSAGES[code];
    super({ statusCode: m.status, code, message: m.message, ...(paths.length ? { issues: paths.map((p) => ({ path: p, code })) } : {}) }, m.status);
    this.name = 'CardInputError';
  }
}

/** Arabic-Indic (٠–٩) and Persian (۰–۹) digits → ASCII; spaces and dashes (any) stripped. */
export function normalizeDigits(s: string, strip = true): string {
  const ascii = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return strip ? ascii.replace(/[\s  -‏  　\-‐-―−]/g, '') : ascii.trim();
}

/**
 * A key that names card data, matched on the key lowercased with everything but letters and digits dropped
 * (`expMonth`, `exp_month`, `EXPIRY-YEAR`, `card[number]`, `Card.Number`, `CVV2`, `cardholder_name` …).
 */
export const CARD_DATA_KEY_RE = /^(?:card.*|.*card(?:number|no|num|data|details|holder.*)|number|num|pan|primaryaccountnumber|ccn?|ccnum.*|ccnumber|cvv\d?|cvc\d?|csc|cid|securitycode|exp.*|holder.*|nameoncard|track\d?)$/;
const CARD_LIKE_DIGITS = /\d(?:[\s.-]?\d){11,}/;

/** Whether a parsed body carries card data anywhere (see the file comment). Too deep a body counts as card data. */
export function hasCardData(body: unknown): boolean {
  const walk = (v: unknown, depth: number): boolean => {
    if (depth > 8) return true;
    if (typeof v === 'string') return CARD_LIKE_DIGITS.test(normalizeDigits(v, false));
    if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) >= 1e11;
    if (!v || typeof v !== 'object') return false;
    if (Array.isArray(v)) return v.some((x) => walk(x, depth + 1));
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const key = normalizeDigits(k, false).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (CARD_DATA_KEY_RE.test(key) || CARD_LIKE_DIGITS.test(normalizeDigits(k, false)) || walk(x, depth + 1)) return true;
    }
    return false;
  };
  return walk(body, 0);
}

const SavedCardSchema = z.object({ tokenId: z.number().int().positive().max(2_147_483_647) }).strict();
const EmptySchema = z.object({}).strict();
const WalletSchema = z.object({ subtype: z.enum(['r2p', 'qr']), phone: z.string().max(32).nullish() }).strict();

const pathsOf = (e: z.ZodError): string[] => [...new Set(e.issues.map((i) => i.path.join('.')).filter(Boolean))].slice(0, 6);

/** The card route's body → the saved card to charge (CardInputError otherwise; card data → card_data_not_accepted). */
export function parseCardPay(body: unknown): { tokenId: number } {
  if (hasCardData(body)) throw new CardInputError('card_data_not_accepted');
  const r = SavedCardSchema.safeParse(body);
  if (!r.success) throw new CardInputError('card_invalid', pathsOf(r.error));
  return { tokenId: r.data.tokenId };
}

/** «إضافة بطاقة جديدة»'s body: `{}` (nothing else; card data → card_data_not_accepted). */
export function parseCardAdd(body: unknown): void {
  if (hasCardData(body)) throw new CardInputError('card_data_not_accepted');
  if (body === undefined || body === null) return;
  const r = EmptySchema.safeParse(body);
  if (!r.success) throw new CardInputError('card_invalid', pathsOf(r.error));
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
 * every string value in it, recursively, replaced by `''`, and every number by 0.
 */
export function wipeBody(req: { body?: unknown }): void {
  const walk = (v: unknown, depth: number): void => {
    if (!v || typeof v !== 'object' || depth > 16) return;
    for (const k of Object.keys(v as Record<string, unknown>)) {
      const x = (v as Record<string, unknown>)[k];
      if (typeof x === 'string') (v as Record<string, unknown>)[k] = '';
      else if (typeof x === 'number') (v as Record<string, unknown>)[k] = 0;
      else walk(x, depth + 1);
    }
  };
  walk(req.body, 0);
}
