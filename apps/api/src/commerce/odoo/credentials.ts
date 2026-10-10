/**
 * The Odoo API client keys of this deployment (docs/ODOO-ECMS-API.md §2): the public key `pk_ecms_<32 hex>` and the
 * secret (43 characters of URL-safe base64, shown once in Odoo), sealed together as JSON in `platform_secrets`
 * `odoo.secret`; the Phase 2 callback secret in `odoo.callback_secret`. Written only by cli/odoo-credentials.ts (read
 * over stdin, never argv); read here in memory for one call. The environment is env ODOO_ENV, never stored.
 *
 * parseOdooKeys() reads a free-text note like modules/lms/lms-credentials-text.ts: the first `pk_ecms_…` token, the
 * value after a «Secret:» label (same line or the next non-empty one), and optionally «Callback secret:».
 */
import type { PlatformConn } from '../../db/types.js';
import { env } from '../../config/env.js';
import { readPlatformSecret, writePlatformSecret } from '../settings/secrets.js';
import { ODOO_KEY_RE, type OdooCredentials } from './odoo-client.js';

export interface OdooKeys {
  publicKey: string;
  secret: string;
  /** Phase 2 (`odoo.callback_secret`); absent = unchanged */
  callbackSecret: string | null;
}

export class OdooKeysParseError extends Error {
  constructor(readonly missing: 'publicKey' | 'secret') {
    super(`could not find the ${missing === 'publicKey' ? 'public key (pk_ecms_ + 32 hex)' : 'secret (the value after «Secret:»)'} in the input`);
    this.name = 'OdooKeysParseError';
  }
}

const PUBLIC_KEY_RE = /pk_ecms_[0-9a-f]{32}/;
const label = (name: string) => new RegExp(`^[\\s>*_\`#|•\\-–]*(?:the\\s+)?(?:api\\s+)?${name}(?:[\\s_-]*key)?[\\s*_\`]*[:=]\\s*(.*)$`, 'i');
const SECRET_LABEL_RE = label('secret');
const CALLBACK_LABEL_RE = label('callback[\\s_-]*secret');
const strip = (v: string): string => v.trim().replace(/^[`'"*_<\[(]+|[`'"*_>\])]+$/g, '').trim();

/** A plausible secret: one URL-safe token of 20–200 characters, not the public key. */
function asSecret(v: string): string | null {
  const s = strip(v);
  if (!/^[A-Za-z0-9_\-+/=]{20,200}$/.test(s) || s.startsWith('pk_')) return null;
  return s;
}

function valueAfter(lines: string[], re: RegExp, skip?: RegExp): string | null {
  for (let i = 0; i < lines.length; i++) {
    if (skip?.test(lines[i]!)) continue;
    const m = re.exec(lines[i]!);
    if (!m) continue;
    const same = asSecret(m[1] ?? '');
    if (same) return same;
    for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
      if (!lines[j]!.trim()) continue;
      const next = asSecret(lines[j]!);
      if (next) return next;
      break;
    }
  }
  return null;
}

/** Find the keys in a free-text note (BOM / CRLF tolerant). Nothing here logs or returns more than the values. */
export function parseOdooKeys(text: string): OdooKeys {
  const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const publicKey = PUBLIC_KEY_RE.exec(clean)?.[0] ?? null;
  if (!publicKey) throw new OdooKeysParseError('publicKey');
  const lines = clean.split('\n');
  const callbackSecret = valueAfter(lines, CALLBACK_LABEL_RE);
  const secret = valueAfter(lines, SECRET_LABEL_RE, CALLBACK_LABEL_RE);
  if (!secret) throw new OdooKeysParseError('secret');
  return { publicKey, secret, callbackSecret };
}

/**
 * Only the callback secret (cli/odoo-credentials.ts --callback-only, a rotation): the value after «Callback secret:»,
 * else a note that is nothing but one secret-looking token. null when none is found.
 */
export function parseOdooCallbackSecret(text: string): string | null {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = clean.split('\n');
  const labelled = valueAfter(lines, CALLBACK_LABEL_RE);
  if (labelled) return labelled;
  const tokens = lines.map((l) => l.trim()).filter(Boolean);
  return tokens.length === 1 ? asSecret(tokens[0]!) : null;
}

/** The stored client keys with this deployment's environment, or null (not configured / no ECMS_SECRET_KEY / bad value). */
export async function loadOdooCredentials(conn?: PlatformConn): Promise<OdooCredentials | null> {
  if (!env().ODOO_API_URL) return null;
  const raw = await readPlatformSecret('odoo.secret', conn);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { publicKey?: unknown; secret?: unknown };
    if (typeof v.publicKey !== 'string' || !ODOO_KEY_RE.test(v.publicKey) || typeof v.secret !== 'string' || !v.secret) return null;
    return { publicKey: v.publicKey, secret: v.secret, environment: env().ODOO_ENV };
  } catch {
    return null;
  }
}

/**
 * The callback secret of §11 (`odoo.callback_secret`) as TEXT — its UTF-8 bytes are the HMAC key — or null (not stored,
 * no ECMS_SECRET_KEY, or it does not open). Read for one verification; never logged or returned.
 */
export async function loadOdooCallbackSecret(conn?: PlatformConn): Promise<string | null> {
  const v = await readPlatformSecret('odoo.callback_secret', conn);
  return v && v.length >= 16 ? v : null;
}

/** Seal and store the keys (the CLI, after a successful ping). */
export async function saveOdooCredentials(keys: OdooKeys, conn?: PlatformConn): Promise<void> {
  await writePlatformSecret('odoo.secret', JSON.stringify({ publicKey: keys.publicKey, secret: keys.secret }), conn);
  if (keys.callbackSecret) await writePlatformSecret('odoo.callback_secret', keys.callbackSecret, conn);
}
