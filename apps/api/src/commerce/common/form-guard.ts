/**
 * Bot filters of the public forms (signup «بياناتك», /demo, /contact, find-center; docs/SAAS-DESIGN.md §5.4, §6):
 *  - the honeypot `website` field must stay empty;
 *  - the signed time trap `formToken` (`v1.<issuedAtSec>.<nonce>.<sig>`, HMAC with the `ecms:form-token:v1` key) is
 *    fetched by site.js / the wizard when the form is shown (GET /api/public/form-token: the HTML of the public pages is
 *    cached for every visitor, so it cannot carry a per-visit time) and must be at least FORM_TOKEN_MIN_SEC and at most
 *    FORM_TOKEN_MAX_AGE_SEC old when the form is posted.
 * The contract types the token as optional (a no-JS form post cannot fetch one): a MISSING token is accepted, a present
 * but bad one is refused. The honeypot, the DB-counted limits and the signup's own steps stay in force either way.
 */
import { randomBytes } from 'node:crypto';
import { derivedKey, hmacHex, KEY_INFO, sameHex } from './keys.js';
import { saasError } from './messages.js';

export const FORM_TOKEN_MIN_SEC = 3;
export const FORM_TOKEN_MAX_AGE_SEC = 2 * 3600;

export type FormTokenVerdict = 'ok' | 'missing' | 'invalid' | 'too_fast' | 'expired';

const sign = (body: string): string => hmacHex(derivedKey(KEY_INFO.formToken), body).slice(0, 32);

/** A fresh time-trap token (GET /api/public/form-token). */
export function issueFormToken(now: Date = new Date()): string {
  const body = `v1.${Math.floor(now.getTime() / 1000)}.${randomBytes(9).toString('base64url')}`;
  return `${body}.${sign(body)}`;
}

export function checkFormToken(token: string | null | undefined, now: Date = new Date()): FormTokenVerdict {
  if (token === undefined || token === null || token === '') return 'missing';
  const m = /^(v1\.(\d{9,11})\.[A-Za-z0-9_-]{12})\.([0-9a-f]{32})$/.exec(token);
  if (!m || !sameHex(sign(m[1]!), m[3]!)) return 'invalid';
  const age = now.getTime() / 1000 - Number(m[2]);
  if (age < FORM_TOKEN_MIN_SEC) return 'too_fast';
  if (age > FORM_TOKEN_MAX_AGE_SEC) return 'expired';
  return 'ok';
}

/** true when the honeypot is filled (a bot): the caller answers as if it worked and stores nothing, or refuses. */
export const honeypotFilled = (website: unknown): boolean => typeof website === 'string' && website.trim() !== '';

/** Throws 422 form_rejected for a filled honeypot or a present but bad time-trap token. */
export function assertHuman(form: { website?: string | null; formToken?: string | null }, now: Date = new Date()): void {
  if (honeypotFilled(form.website)) throw saasError('form_rejected');
  const verdict = checkFormToken(form.formToken, now);
  if (verdict !== 'ok' && verdict !== 'missing') throw saasError('form_rejected', { reason: verdict });
}
