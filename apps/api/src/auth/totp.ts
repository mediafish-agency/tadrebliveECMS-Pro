/**
 * «التحقق بخطوتين» of the platform staff (Phase 2, A4; docs/SAAS-DESIGN.md §5.6): RFC 6238 TOTP over node:crypto only —
 * HMAC-SHA-1, 6 digits, 30-second steps, ±1 step accepted (a phone clock a little off), and the pieces around it:
 *
 *  - secrets: 20 random bytes (160 bits, RFC 4226 §4's recommended length), base32 without padding (RFC 4648 §6),
 *    shown once as text and as an `otpauth://` URI (the browser draws the QR; no third party ever sees the secret);
 *  - the sealed state (`platform_admins.totp_sealed`): `{v: 1, secret, lastStep}` as JSON, sealed with the secret box
 *    (core/crypto/secret-box.ts `v1.*`) under the AAD `ecms:totp-secret:<adminId>` (a value copied onto another
 *    member's row does not open). `lastStep` is the last time step a code was ACCEPTED for: a code of that step or an
 *    earlier one is refused (replay protection — a code read over a shoulder or from a proxy log is dead once used).
 *    Every accepted code reseals the state (with the current key: an ECMS_SECRET_KEY rotation heals on the next
 *    sign-in), compare-and-set on the old sealed value so two requests racing with one code cannot both win;
 *  - recovery codes: 10 single-use codes `xxxx-xxxx` (8 characters of a 31-letter alphabet without look-alikes:
 *    ~39.6 bits each), stored only as scrypt hashes (auth/password.ts: a random salt per code, no pepper — so they keep
 *    working when ECMS_SECRET_KEY is lost or rotated, which is exactly when they are needed). A recovery code can never
 *    be mistaken for a TOTP code (8 characters vs 6 digits).
 *
 * All comparisons of codes are constant-time (timingSafeEqual over every candidate, no early exit). Nothing here logs.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { toLatinDigits } from '@ecms/shared';
import type { SecretBox } from '../core/crypto/secret-box.js';
import { hashPassword, verifyPassword } from './password.js';

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SEC = 30;
/** steps accepted on each side of the current one */
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;
export const TOTP_ISSUER = 'ECMS Pro';
export const RECOVERY_CODE_COUNT = 10;
/** no 0/o, 1/i/l: a code copied from paper is read right */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const RECOVERY_LEN = 8;

/* ------------------------------------------------------------------ base32 (RFC 4648 §6, no padding) */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Decodes base32 (case-insensitive; spaces, dashes and `=` padding ignored); null when it is not base32. */
export function base32Decode(input: string): Buffer | null {
  const s = input.toUpperCase().replace(/[\s=-]/g, '');
  if (!s || !/^[A-Z2-7]+$/.test(s)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/* ------------------------------------------------------------------ HOTP / TOTP */

/** RFC 4226 HOTP: HMAC-SHA-1 of the 8-byte big-endian counter, dynamic truncation, `digits` decimal digits. */
export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The RFC 6238 time step of a moment (T0 = 0, X = 30 s). */
export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);

/** The code of a base32 secret at a moment (tests, and the e2e computes the same). */
export function totpCode(secret: string, nowMs: number = Date.now()): string {
  const key = base32Decode(secret);
  if (!key) throw new Error('totp: the secret is not base32');
  return hotp(key, totpStep(nowMs));
}

/** A new random secret (base32, 32 characters for 20 bytes). */
export const newTotpSecret = (): string => base32Encode(randomBytes(TOTP_SECRET_BYTES));

export type TotpCheck = { ok: true; step: number } | { ok: false; reason: 'invalid' | 'replayed' };

/**
 * Checks a 6-digit code against the steps now−1 … now+1. Every candidate is compared (constant time, no early exit);
 * a code whose step is not after `lastStep` is a replay. `code` must already be normalized (normalizeTotpCode).
 */
export function verifyTotp(secret: string, code: string, nowMs: number, lastStep: number | null): TotpCheck {
  const key = base32Decode(secret);
  if (!key || !/^\d{6}$/.test(code)) return { ok: false, reason: 'invalid' };
  const now = totpStep(nowMs);
  const given = Buffer.from(code, 'utf8');
  let fresh: number | null = null;
  let used = false;
  for (let step = now - TOTP_WINDOW; step <= now + TOTP_WINDOW; step++) {
    // every candidate is compared (timingSafeEqual runs first); the earliest step not used yet wins
    const same = timingSafeEqual(Buffer.from(hotp(key, step), 'utf8'), given);
    if (!same) continue;
    if (lastStep !== null && step <= lastStep) used = true;
    else if (fresh === null) fresh = step;
  }
  if (fresh !== null) return { ok: true, step: fresh };
  return { ok: false, reason: used ? 'replayed' : 'invalid' };
}

/** `otpauth://totp/ECMS%20Pro:<email>?secret=…&issuer=ECMS%20Pro&algorithm=SHA1&digits=6&period=30` (Key Uri Format). */
export function otpauthUrl(account: string, secret: string): string {
  const issuer = encodeURIComponent(TOTP_ISSUER);
  return `otpauth://totp/${issuer}:${encodeURIComponent(account)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SEC}`;
}

/* ------------------------------------------------------------------ what the member typed */

export type SecondFactor = { kind: 'totp'; code: string } | { kind: 'recovery'; code: string } | null;

/**
 * Normalizes what was typed in the code field: Arabic-Indic digits → Latin, spaces dropped. Six digits are a TOTP
 * code; eight characters of the recovery alphabet (a dash, spaces and case ignored) a recovery code; anything else null.
 */
export function parseSecondFactor(raw: string | null | undefined): SecondFactor {
  if (!raw) return null;
  const s = toLatinDigits(raw).replace(/[\s ]/g, '');
  if (/^\d{6}$/.test(s)) return { kind: 'totp', code: s };
  const r = s.replace(/-/g, '').toLowerCase();
  if (r.length === RECOVERY_LEN && [...r].every((c) => RECOVERY_ALPHABET.includes(c))) return { kind: 'recovery', code: r };
  return null;
}

/* ------------------------------------------------------------------ recovery codes */

/** 10 new codes as shown to the member (`xxxx-xxxx`). */
export function newRecoveryCodes(n = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: n }, () => {
    const c = Array.from({ length: RECOVERY_LEN }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('');
    return `${c.slice(0, 4)}-${c.slice(4)}`;
  });
}

/** scrypt hashes of the codes (normalized: no dash, lower case), in order. */
export async function hashRecoveryCodes(codes: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  // one at a time: scrypt takes 16 MB per call and the VPS has 1 GB
  for (const c of codes) out.push(await hashPassword(c.replace(/-/g, '').toLowerCase()));
  return out;
}

/**
 * The stored hash a recovery code matches (null: none). Every hash is checked (no early exit), so the time does not
 * tell which one matched. `code` is normalized (parseSecondFactor).
 */
export async function matchRecoveryCode(code: string, hashes: readonly string[] | null | undefined): Promise<string | null> {
  let found: string | null = null;
  for (const h of hashes ?? []) {
    if ((await verifyPassword(code, h)) && found === null) found = h;
  }
  return found;
}

/* ------------------------------------------------------------------ the sealed state */

export interface TotpState {
  v: 1;
  /** base32 */
  secret: string;
  /** the last step a code was accepted for (null: none yet) */
  lastStep: number | null;
}

/** AAD of a member's sealed TOTP state: bound to the member (platform_admins.id). */
export const totpSecretAad = (adminId: number): string => `ecms:totp-secret:${adminId}`;

export function sealTotpState(box: SecretBox, adminId: number, state: TotpState): string {
  return box.seal(JSON.stringify(state), totpSecretAad(adminId));
}

/** The opened state; null when it does not open (no key, an unknown key, tampered, another member's) or is malformed. */
export function openTotpState(box: SecretBox, adminId: number, sealed: string | null | undefined): { state: TotpState; needsReseal: boolean } | null {
  if (!sealed || !box.ready) return null;
  try {
    const { plain, needsReseal } = box.open(sealed, totpSecretAad(adminId));
    const s = JSON.parse(plain) as Partial<TotpState>;
    if (s.v !== 1 || typeof s.secret !== 'string' || !base32Decode(s.secret)) return null;
    const lastStep = typeof s.lastStep === 'number' && Number.isSafeInteger(s.lastStep) ? s.lastStep : null;
    return { state: { v: 1, secret: s.secret, lastStep }, needsReseal };
  } catch {
    return null;
  }
}
