/**
 * Keys of the commerce module, all derived with HKDF-SHA256 (docs/SAAS-DESIGN.md §2.1, §3.7, docs/PRIVACY.md P12):
 *  - `ecms:otp-code:v1`      code_hmac = HMAC(key, `<challengeId>:<code>`): the code itself is never stored
 *  - `ecms:phone-hash:v1`    otp_challenges.phone_hash: stable, so the per-phone limits span days
 *  - `ecms:ip-hash:v1`       ip_hash with a salt that rotates every Cairo day: unlinkable across days
 *  - `ecms:form-token:v1`    the signed time trap of the public forms (form-token.ts)
 *  - `ecms:signup-jwt:v1`    the signup (aud `signup`) and handoff (aud `handoff:t:<id>`) JWTs: never the staff key, so
 *                            a staff guard cannot even verify their signature (and their audiences never match)
 * The root is ECMS_SECRET_KEY (32 bytes; config/env.ts requires it once OTP delivery, Odoo or the site process is on).
 * Without it (assisted signup only) the root is a digest of JWT_SECRET, so hashing and the time trap still work; setting
 * ECMS_SECRET_KEY later only resets the counters keyed by the old hashes.
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { cairoToday } from '@ecms/shared';
import { env } from '../../config/env.js';

export const KEY_INFO = {
  otpCode: 'ecms:otp-code:v1',
  phoneHash: 'ecms:phone-hash:v1',
  ipHash: 'ecms:ip-hash:v1',
  formToken: 'ecms:form-token:v1',
  signupJwt: 'ecms:signup-jwt:v1',
} as const;

let rootKey: Buffer | null = null;
const derived = new Map<string, Buffer>();

function root(): Buffer {
  if (rootKey) return rootKey;
  const e = env();
  rootKey = e.ECMS_SECRET_KEY
    ? Buffer.from(e.ECMS_SECRET_KEY, 'base64')
    : createHash('sha256').update(`ecms:commerce-root:${e.JWT_SECRET}`).digest();
  return rootKey;
}

/** A 32-byte key for `info` (and an optional salt, e.g. the Cairo date of the ip hash). */
export function derivedKey(info: string, salt = ''): Buffer {
  const id = `${info}|${salt}`;
  let k = derived.get(id);
  if (!k) {
    if (derived.size > 64) derived.clear(); // one daily ip salt per day: keep the map small
    k = Buffer.from(hkdfSync('sha256', root(), Buffer.from(salt, 'utf8'), Buffer.from(info, 'utf8'), 32));
    derived.set(id, k);
  }
  return k;
}

/** Tests only: forget the derived keys (after changing ECMS_SECRET_KEY in the env). */
export function resetCommerceKeysForTests(): void {
  rootKey = null;
  derived.clear();
}

export const hmacHex = (key: Buffer, data: string): string => createHmac('sha256', key).update(data, 'utf8').digest('hex');

/** Constant-time comparison of two hex digests (false on any length mismatch). */
export function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * The address a per-address LIMIT counts: an IPv4 address as it is (an IPv4-mapped IPv6 `::ffff:a.b.c.d` as that IPv4),
 * an IPv6 one by its /64 (one subscriber's block — a home router's, a phone's mobile session —: a client rotating its
 * addresses inside it is still one client). null without an address. The center site's inquiries (cms/center/
 * inquiries.service.ts, which re-exports it) and, since p9-fix (O2), every per-address limit of the portal's sign-in
 * (portal/auth/limits.ts: the OTP checks, the login links, the code + PIN sign-in, the PIN change; the portal's code
 * sends counted by the OTP service) count this, never the full IPv6 address.
 */
export function limitAddress(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const raw = ip.trim().replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  if (mapped) return mapped[1]!;
  if (!raw.includes(':')) return raw;
  const [head, tail] = raw.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => (parseInt(g || '0', 16) || 0).toString(16)).join(':')}::/64`;
}

/** The daily-salted hash of the address a limit counts (limitAddress): an IPv4 address's ipHash is unchanged by it. */
export const limitIpHash = (ip: string | null | undefined, now: Date = new Date()): string | null => ipHash(limitAddress(ip), now);

/** otp_challenges.phone_hash of an E.164 phone (the raw phone is never stored there). */
export const phoneHash = (e164: string): string => hmacHex(derivedKey(KEY_INFO.phoneHash), e164);

/** The daily-salted ip hash (leads, signups, OTP): null without an ip. */
export function ipHash(ip: string | null | undefined, now: Date = new Date()): string | null {
  if (!ip) return null;
  return hmacHex(derivedKey(KEY_INFO.ipHash, cairoToday(now)), ip);
}

/** code_hmac of a challenge: HMAC-SHA256 over the challenge id and the code. */
export const otpCodeHmac = (challengeId: string, code: string): string => hmacHex(derivedKey(KEY_INFO.otpCode), `${challengeId}:${code}`);
