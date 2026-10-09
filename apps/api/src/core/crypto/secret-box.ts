/**
 * Secrets at rest (the centers' LMS secrets): AES-256-GCM with a 12-byte random IV and an AAD that binds the value to
 * its purpose and center (`ecms:lms-secret:{tenant.dbName}`: a value copied into another center's database does not
 * open). Sealed format: `v1.{kid}.{iv}.{tag}.{ct}` (base64url parts), `kid` = the first 8 hex characters of
 * sha256(key), so the key that sealed a value is known without trying every key.
 *
 * Keys come from env: ECMS_SECRET_KEY (seals and opens) and ECMS_SECRET_KEYS_OLD (comma-separated, open only, during a
 * rotation). A value sealed with an old key opens and reports `needsReseal`; every save reseals with the current key,
 * and `lms-reseal --all` reseals the rest. Without ECMS_SECRET_KEY nothing can be sealed or opened
 * (SecretBoxError 'key_missing'): the LMS settings answer 503 lms_server_key_missing and the worker skips the center.
 *
 * Errors never carry the plaintext, the sealed value or a key.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';

export type SecretBoxErrorCode = 'key_missing' | 'bad_format' | 'unknown_key' | 'decrypt_failed';

export class SecretBoxError extends Error {
  constructor(readonly code: SecretBoxErrorCode) {
    super(`secret box: ${code}`);
    this.name = 'SecretBoxError';
  }
}

interface Key {
  kid: string;
  bytes: Buffer;
}

export interface SecretBox {
  /** a current key is configured (seal / open possible) */
  readonly ready: boolean;
  /** kid of the current key (null without one) */
  readonly currentKid: string | null;
  seal(plain: string, aad: string): string;
  /** `needsReseal`: sealed with an old key (or an older format) */
  open(sealed: string, aad: string): { plain: string; needsReseal: boolean };
  /** sealed with something else than the current key (no decryption) */
  needsReseal(sealed: string): boolean;
  /** the kid a value was sealed with (null when the format is not ours) */
  kidOf(sealed: string): string | null;
}

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const kidOfKey = (key: Buffer): string => createHash('sha256').update(key).digest('hex').slice(0, 8);

function toKey(b64: string): Key {
  const bytes = Buffer.from(b64.trim(), 'base64');
  if (bytes.length !== 32) throw new Error('secret box: a key must be 32 bytes (base64)');
  return { kid: kidOfKey(bytes), bytes };
}

const b64u = (b: Buffer): string => b.toString('base64url');

interface Parts {
  kid: string;
  iv: Buffer;
  tag: Buffer;
  ct: Buffer;
}

function parse(sealed: string): Parts | null {
  const p = sealed.split('.');
  if (p.length !== 5 || p[0] !== VERSION || !/^[0-9a-f]{8}$/.test(p[1]!)) return null;
  const [iv, tag, ct] = [p[2]!, p[3]!, p[4]!].map((x) => Buffer.from(x, 'base64url'));
  if (iv!.length !== IV_BYTES || tag!.length !== TAG_BYTES || !ct!.length) return null;
  return { kid: p[1]!, iv: iv!, tag: tag!, ct: ct! };
}

/**
 * A secret box over explicit keys (base64): `current` seals and opens, `old` only open. Tests and the reseal CLI use
 * this; the app uses secretBox() (env keys).
 */
export function createSecretBox(current: string | null | undefined, old: readonly string[] = []): SecretBox {
  const cur = current ? toKey(current) : null;
  const keys = new Map<string, Key>();
  for (const k of old.filter(Boolean).map(toKey)) keys.set(k.kid, k);
  if (cur) keys.set(cur.kid, cur);

  return {
    ready: !!cur,
    currentKid: cur?.kid ?? null,
    seal(plain: string, aad: string): string {
      if (!cur) throw new SecretBoxError('key_missing');
      const iv = randomBytes(IV_BYTES);
      const c = createCipheriv('aes-256-gcm', cur.bytes, iv);
      c.setAAD(Buffer.from(aad, 'utf8'));
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return [VERSION, cur.kid, b64u(iv), b64u(c.getAuthTag()), b64u(ct)].join('.');
    },
    open(sealed: string, aad: string): { plain: string; needsReseal: boolean } {
      if (!cur) throw new SecretBoxError('key_missing');
      const p = parse(sealed);
      if (!p) throw new SecretBoxError('bad_format');
      const key = keys.get(p.kid);
      if (!key) throw new SecretBoxError('unknown_key');
      try {
        const d = createDecipheriv('aes-256-gcm', key.bytes, p.iv);
        d.setAAD(Buffer.from(aad, 'utf8'));
        d.setAuthTag(p.tag);
        const plain = Buffer.concat([d.update(p.ct), d.final()]).toString('utf8');
        return { plain, needsReseal: key.kid !== cur.kid };
      } catch {
        throw new SecretBoxError('decrypt_failed');
      }
    },
    needsReseal(sealed: string): boolean {
      const p = parse(sealed);
      return !p || !cur || p.kid !== cur.kid;
    },
    kidOf(sealed: string): string | null {
      return parse(sealed)?.kid ?? null;
    },
  };
}

let shared: SecretBox | null = null;

/** The process-wide box from ECMS_SECRET_KEY / ECMS_SECRET_KEYS_OLD (built once). */
export function secretBox(): SecretBox {
  if (!shared) {
    const e = env();
    shared = createSecretBox(e.ECMS_SECRET_KEY ?? null, (e.ECMS_SECRET_KEYS_OLD ?? '').split(',').map((k) => k.trim()).filter(Boolean));
  }
  return shared;
}

/** Tests only: replace the process-wide box (null = rebuild from env on next use). */
export function setSecretBoxForTests(box: SecretBox | null): void {
  shared = box;
}

/** AAD of a center's LMS secret: bound to the center's database name. */
export const lmsSecretAad = (dbName: string): string => `ecms:lms-secret:${dbName}`;

/** AAD of a platform secret (`platform_secrets.key`: odoo.secret, ga4.api_secret…): a sealed value opens only as its key. */
export const platformSecretAad = (key: string): string => `ecms:platform-secret:${key}`;
