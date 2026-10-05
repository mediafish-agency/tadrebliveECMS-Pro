/**
 * Reading LMS keys out of a free-text note (the owner's credentials file, piped to `lms-credentials --stdin` and read
 * by the smoke spec): the public key is the first `pk_lmsdev_…` token anywhere; the secret is the value after a
 * `Secret:` label — on the same line, or on the next non-empty line. Labels may be in any case, with or without
 * «key», with markdown / quotes / bullets around. Nothing here ever logs or returns more than the two values.
 */

export interface LmsKeys {
  publicKey: string;
  secret: string;
}

export class LmsKeysParseError extends Error {
  constructor(readonly missing: 'publicKey' | 'secret') {
    super(`could not find the ${missing === 'publicKey' ? 'public key (pk_lmsdev_…)' : 'secret (the line after «Secret:»)'} in the input`);
    this.name = 'LmsKeysParseError';
  }
}

const PUBLIC_KEY_RE = /pk_lmsdev_[a-z0-9]+/i;
/** a label line: «Secret:», «Secret key:», «- **Secret**:», «secret_key =» … */
const SECRET_LABEL_RE = /^[\s>*_`#|•\-–]*(?:the\s+)?(?:api\s+)?secret(?:[\s_-]*key)?[\s*_`]*[:=]\s*(.*)$/i;
const strip = (v: string): string => v.trim().replace(/^[`'"*_<\[(]+|[`'"*_>\])]+$/g, '').trim();

/** A plausible secret: one token (no inner spaces), 8–512 characters, not the public key. */
function asSecret(v: string, publicKey: string | null): string | null {
  const s = strip(v);
  if (!s || /\s/.test(s) || s.length < 8 || s.length > 512) return null;
  if (publicKey && s === publicKey) return null;
  if (PUBLIC_KEY_RE.test(s) && s.toLowerCase().startsWith('pk_')) return null;
  return s;
}

/** Find the public key and the secret in a free-text note (BOM / CRLF tolerant). */
export function parseLmsKeys(text: string): LmsKeys {
  const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const publicKey = PUBLIC_KEY_RE.exec(clean)?.[0] ?? null;
  if (!publicKey) throw new LmsKeysParseError('publicKey');
  const lines = clean.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = SECRET_LABEL_RE.exec(lines[i]!);
    if (!m) continue;
    const same = asSecret(m[1] ?? '', publicKey);
    if (same) return { publicKey, secret: same };
    // the value on the next non-empty line
    for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
      if (!lines[j]!.trim()) continue;
      const next = asSecret(lines[j]!, publicKey);
      if (next) return { publicKey, secret: next };
      break;
    }
  }
  throw new LmsKeysParseError('secret');
}
