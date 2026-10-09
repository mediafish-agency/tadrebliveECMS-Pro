/**
 * The renderer key (docs/SAAS-DESIGN.md §1.4 item 4): the API's after-commit `POST 127.0.0.1:<SITE_PORT>/__site/purge`
 * carries `X-ECMS-Site-Key`, derived from ECMS_SECRET_KEY by HKDF-SHA256 (never a separate secret, never logged).
 * ecms-site derives the same value at boot and compares in constant time.
 *
 * The derivation is the API's (A2, apps/api/src/cms/site-key.ts `siteKeyFrom()`): HKDF-SHA256 over the 32 decoded key
 * bytes, an EMPTY salt, `info` = 'ecms:site-key', 32 bytes, base64url. ecms-site keeps its own copy here because
 * site-kit stays free of env / Nest imports (cms/site-key.ts reads config/env.ts); `test/site/server.spec.ts` pins the
 * value for two fixed keys — one of them the API spec's (32 bytes of 7) — so a change on either side fails a test instead
 * of silently refusing every purge. The seam (api.ts) re-exports deriveSiteKey.
 */
import { createHash, hkdfSync, timingSafeEqual } from 'node:crypto';

/** HKDF `info` of the site key: the same label the API uses (a different label = an independent key). */
export const SITE_KEY_INFO = 'ecms:site-key';

/** The X-ECMS-Site-Key value for ECMS_SECRET_KEY (base64 of 32 bytes): 43 base64url characters. */
export function deriveSiteKey(secretKeyBase64: string): string {
  const ikm = Buffer.from(secretKeyBase64.trim(), 'base64');
  if (ikm.length !== 32) throw new Error('site key: ECMS_SECRET_KEY must be base64 of 32 bytes');
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), Buffer.from(SITE_KEY_INFO, 'utf8'), 32)).toString('base64url');
}

/** Constant-time check of a presented key (hashing first keeps the comparison length-independent). */
export function siteKeyMatches(presented: string | string[] | undefined, expected: string | null): boolean {
  if (!expected || typeof presented !== 'string' || presented.length === 0 || presented.length > 200) return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
