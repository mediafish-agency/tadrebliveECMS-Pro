/**
 * The card path's HTTP hardening (docs/PCI.md §3 controls 1 and 4; docs/CART-PAYMENTS-PLAN.md §B.8), registered by
 * core/http/app-setup.ts BEFORE the global JSON parser:
 *  - cardBodyParser: `POST /api/subscription/orders/:ref/pay/card` (and `…/pay/wallet`: a wallet phone) gets its OWN parser — JSON only, 4 KB, strict, and
 *    WITHOUT `verify`, so no `req.rawBody` copy of the card ever exists (the global parser keeps one for the Odoo
 *    doorbell's HMAC, F7). Once it read the body the global parsers skip the request (body-parser sees it finished).
 *    Any other content type, an oversized or malformed body is answered `400 card_invalid` with a FIXED text, at once:
 *    the parser's error (which quotes the body) is dropped, never logged, never echoed;
 *  - cartNoStore: `Cache-Control: no-store` + `Pragma: no-cache` on every `/api/subscription/orders*` and
 *    `/api/subscription/saved-cards*` answer, errors included;
 *  - PaymentPathError: what an unexpected failure in the payment path becomes — a fixed 503 `billing_unavailable`
 *    whose message never carries the original error's (which might quote an input); only the error's class is logged.
 */
import { HttpException } from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';
import { BILLING_MESSAGES } from '../errors.js';

/**
 * The card route (the only ECMS request that carries card data) — and the wallet route (an R2P wallet's phone).
 * Case-insensitive like Express's routing (`…/PAY/CARD` reaches the card route too: it must never fall through to the
 * global parser, which keeps a rawBody copy), on a path whose repeated slashes are collapsed (pathOf).
 */
export const CARD_PATH_RE = /^\/api\/subscription\/orders\/[^/?#]+\/pay\/(?:card|wallet)\/?$/i;
/** Every cart route (no-store). */
export const CART_PATH_RE = /^\/api\/subscription\/(?:orders|saved-cards)(?:[/?#]|$)/i;

const pathOf = (req: Request): string => ((req.originalUrl ?? req.url ?? '').split('?')[0] ?? '').replace(/\/{2,}/g, '/');

/** The fixed refusal of an unreadable card body (never the body, never the parser's message). */
function refuse(res: Response, status: number, code: 'card_invalid' | 'wallet_phone'): void {
  const m = BILLING_MESSAGES[code];
  const body = JSON.stringify({ statusCode: status, code, message: m.message });
  res.status(status).set({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', pragma: 'no-cache' }).send(body);
}

const json = express.json({ limit: '4kb', strict: true, type: 'application/json' });

export function cardBodyParser(req: Request, res: Response, next: NextFunction): void {
  const path = pathOf(req);
  if (req.method !== 'POST' || !CARD_PATH_RE.test(path)) return next();
  const code = path.replace(/\/$/, '').toLowerCase().endsWith('/wallet') ? 'wallet_phone' : 'card_invalid';
  const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') return refuse(res, 400, code);
  json(req, res, (err?: unknown) => {
    // the error of a malformed / oversized body quotes it: dropped here, unlogged
    if (err) return refuse(res, (err as { status?: number }).status === 413 ? 413 : 400, code);
    next();
  });
}

export function cartNoStore(req: Request, res: Response, next: NextFunction): void {
  if (CART_PATH_RE.test(pathOf(req))) res.set({ 'cache-control': 'no-store', pragma: 'no-cache' });
  next();
}

/** An unexpected failure of the payment path, as a fixed answer (see the file comment). */
export class PaymentPathError extends HttpException {
  constructor() {
    super({ statusCode: 503, code: 'billing_unavailable', message: { ar: 'خدمة الدفع غير متاحة الآن. حاول مرة أخرى بعد دقائق.', en: 'Payments are unavailable right now. Please try again in a few minutes.' } }, 503);
    this.name = 'PaymentPathError';
  }
}
