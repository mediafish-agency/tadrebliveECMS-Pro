/**
 * Keys derived from ECMS_SECRET_KEY (HKDF-SHA256, empty salt, a purpose label as `info`), so the API, ecms-site and
 * the operators never handle a second secret (docs/SAAS-DESIGN.md §1.4):
 *  - the site key `X-ECMS-Site-Key` on `POST 127.0.0.1:SITE_PORT/__site/purge` (info 'ecms:site-key'): the API sends it,
 *    ecms-site (S1) checks it with isValidSiteKey(); exported here for S1 and the ops scripts (I1);
 *  - the preview token key (info 'ecms:preview-token', site-preview/preview-token.ts).
 * A different label gives an independent key, and none of them reveals ECMS_SECRET_KEY. No Nest, no DB: ecms-site
 * imports this module as it is.
 */
import { hkdfSync, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export const SITE_KEY_INFO = 'ecms:site-key';
export const PREVIEW_TOKEN_KEY_INFO = 'ecms:preview-token';

/** HKDF-SHA256 of the base64 secret (32 bytes) for `info`. */
export function deriveSecretKey(secretB64: string, info: string, length = 32): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secretB64, 'base64'), Buffer.alloc(0), Buffer.from(info, 'utf8'), length));
}

/** The derived key of `info` from ECMS_SECRET_KEY, or null when no key is configured. */
export function envDerivedKey(info: string): Buffer | null {
  const secret = env().ECMS_SECRET_KEY;
  return secret ? deriveSecretKey(secret, info) : null;
}

/** The `X-ECMS-Site-Key` value (base64url) for a secret. */
export const siteKeyFrom = (secretB64: string): string => deriveSecretKey(secretB64, SITE_KEY_INFO).toString('base64url');

/** This deployment's site key, or null without ECMS_SECRET_KEY (then nothing is purged: ecms-site polls the epoch). */
export function siteKey(): string | null {
  const secret = env().ECMS_SECRET_KEY;
  return secret ? siteKeyFrom(secret) : null;
}

/** Constant-time check of a received `X-ECMS-Site-Key` (ecms-site's /__site/* guard). */
export function isValidSiteKey(received: string | null | undefined, expected: string | null = siteKey()): boolean {
  if (!expected || typeof received !== 'string') return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
