/**
 * The FCM HTTP v1 sender (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9) — `node:crypto` and `fetch` only, no firebase-admin
 * (the 1 GB VPS):
 *   - the OAuth access token: an RS256 JWT {iss: client_email, scope: …/auth/firebase.messaging, aud: token_uri, iat, exp
 *     (+1 h)} signed with the service account's key, posted to GOOGLE_TOKEN_URL (unset: the account's own `token_uri`) as
 *     a jwt-bearer grant; cached until MOBILE_LIMITS.push.oauthRefreshBeforeSec (5 minutes) before it expires; one
 *     exchange at a time;
 *   - the send: POST <FCM_API_BASE>/v1/projects/<project_id>/messages:send {message}, MOBILE_LIMITS.push.sendTimeoutMs
 *     (10 s), at most MOBILE_LIMITS.push.inFlightPerProcess (4) sends in flight in this process (shared by every client);
 *   - the outcome (FcmOutcome): `sent`; `unregistered` (UNREGISTERED, SENDER_ID_MISMATCH, INVALID_ARGUMENT on the
 *     message's token — the caller clears the device's token); `retry` (UNAVAILABLE, INTERNAL, QUOTA_EXCEEDED, a 5xx /
 *     429, a timeout, a network error — with Retry-After when the answer had one); a 401 refreshes the access token ONCE
 *     and sends again (a second 401 is `retry`); anything else `failed` (an invalid message never clears a token).
 * Nothing here logs: the caller logs codes only — never a push token, the access token, the key or a message.
 */
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { MOBILE_LIMITS } from '@ecms/shared';

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** The parts of a Google service account FCM needs (the JSON `cli/push-credentials.ts set` stores, sealed). */
export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

/** Google's OAuth 2.0 token endpoint: the only service-account `token_uri` accepted in production. */
export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';

/** Why a service-account JSON is refused (never echoes a value). */
export class FcmServiceAccountError extends Error {}

/**
 * A Firebase service account's JSON (Google Cloud «Keys» → JSON): `type` service_account, `project_id`, `client_email`,
 * a PEM `private_key` that parses, an https `token_uri` (http only on loopback, for the fake; in production only
 * GOOGLE_TOKEN_URI). Throws
 * FcmServiceAccountError naming the field.
 */
export function parseServiceAccount(text: string): FcmServiceAccount {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new FcmServiceAccountError('not JSON: paste the service account\'s JSON key file as it was downloaded');
  }
  if (!o || typeof o !== 'object') throw new FcmServiceAccountError('not a JSON object');
  if (o['type'] !== 'service_account') throw new FcmServiceAccountError('`type` must be service_account');
  const str = (k: string): string => {
    const v = o[k];
    if (typeof v !== 'string' || !v.trim()) throw new FcmServiceAccountError(`\`${k}\` is missing`);
    return v.trim();
  };
  const projectId = str('project_id');
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(projectId)) throw new FcmServiceAccountError('`project_id` is not a Firebase project id');
  const clientEmail = str('client_email');
  if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) throw new FcmServiceAccountError('`client_email` is not a service account\'s address');
  const privateKey = str('private_key');
  try {
    createPrivateKey(privateKey);
  } catch {
    throw new FcmServiceAccountError('`private_key` is not a PEM private key');
  }
  const tokenUri = str('token_uri');
  let u: URL;
  try {
    u = new URL(tokenUri);
  } catch {
    throw new FcmServiceAccountError('`token_uri` is not a URL');
  }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) throw new FcmServiceAccountError('`token_uri` must be https');
  // production: Google's endpoint only — the signed assertion never goes to a host the JSON names (P8-Q)
  if (process.env['NODE_ENV'] === 'production' && tokenUri !== GOOGLE_TOKEN_URI) throw new FcmServiceAccountError('`token_uri` must be Google\'s in production');
  return { projectId, clientEmail, privateKey, tokenUri };
}

/** What one send came to (see the module comment). */
export type FcmOutcome =
  | { kind: 'sent'; name: string }
  | { kind: 'unregistered'; code: 'UNREGISTERED' | 'SENDER_ID_MISMATCH' | 'INVALID_ARGUMENT' }
  | { kind: 'retry'; code: string; retryAfterMs: number | null }
  | { kind: 'failed'; code: string };

export interface FcmClientOptions {
  /** FCM_API_BASE (no trailing slash) */
  apiBase: string;
  /** GOOGLE_TOKEN_URL, else the account's token_uri */
  tokenUrl?: string | null;
  timeoutMs?: number;
  /** tests: the clock (ms) */
  now?: () => number;
}

/* ------------------------------------------------------------------ the process's in-flight limit */

let inFlight = 0;
const waiting: (() => void)[] = [];
async function slot(limit: number): Promise<() => void> {
  if (inFlight >= limit) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  return () => {
    inFlight--;
    waiting.shift()?.();
  };
}
/** Sends in flight right now in this process (tests / diagnostics). */
export const fcmInFlight = (): number => inFlight;

/* ------------------------------------------------------------------ the FCM error body */

interface FcmErrorBody {
  error?: { status?: string; message?: string; details?: { '@type'?: string; errorCode?: string; fieldViolations?: { field?: string }[] }[] };
}

/** The FcmError errorCode of an error body, else its gRPC status. */
function errorCodeOf(body: FcmErrorBody | null): { code: string | null; tokenField: boolean } {
  const details = body?.error?.details ?? [];
  const fcm = details.find((d) => d['@type']?.endsWith('google.firebase.fcm.v1.FcmError'))?.errorCode ?? null;
  const tokenField = details.some((d) => (d.fieldViolations ?? []).some((v) => v.field === 'message.token'))
    || /registration token/i.test(body?.error?.message ?? '');
  return { code: fcm ?? body?.error?.status ?? null, tokenField };
}

/** Retry-After (seconds or an HTTP date) in ms, else null. */
function retryAfterMs(h: string | null, now: number): number | null {
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return Number(h.trim()) * 1000;
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

const RETRY_CODES = new Set(['UNAVAILABLE', 'INTERNAL', 'QUOTA_EXCEEDED', 'RESOURCE_EXHAUSTED']);

/* ------------------------------------------------------------------ the client */

export class FcmClient {
  private readonly key: KeyObject;
  private readonly tokenUrl: string;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private access: { token: string; expiresAt: number } | null = null;
  private exchanging: Promise<string> | null = null;
  /** OAuth exchanges made (tests) */
  exchanges = 0;

  constructor(readonly account: FcmServiceAccount, private readonly o: FcmClientOptions) {
    this.key = createPrivateKey(account.privateKey);
    this.tokenUrl = o.tokenUrl || account.tokenUri;
    this.timeoutMs = o.timeoutMs ?? MOBILE_LIMITS.push.sendTimeoutMs;
    this.now = o.now ?? Date.now;
  }

  /** The signed jwt-bearer assertion (RS256). */
  assertion(): string {
    const iat = Math.floor(this.now() / 1000);
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: this.account.clientEmail, scope: FCM_SCOPE, aud: this.account.tokenUri, iat, exp: iat + 3600 })}`;
    return `${head}.${sign('RSA-SHA256', Buffer.from(head), this.key).toString('base64url')}`;
  }

  /** The cached access token, or a new one (one exchange at a time). Throws when Google refuses or cannot be reached. */
  async accessToken(force = false): Promise<string> {
    const early = MOBILE_LIMITS.push.oauthRefreshBeforeSec * 1000;
    if (!force && this.access && this.access.expiresAt - early > this.now()) return this.access.token;
    this.exchanging ??= this.exchange().finally(() => {
      this.exchanging = null;
    });
    return this.exchanging;
  }

  private async exchange(): Promise<string> {
    this.exchanges++;
    const res = await fetch(this.tokenUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: this.assertion() }).toString(),
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string } | null;
    if (!res.ok || !body?.access_token) throw new Error(`oauth ${res.status}${body?.error ? ` ${body.error}` : ''}`);
    this.access = { token: body.access_token, expiresAt: this.now() + Math.max(60, Number(body.expires_in ?? 3600)) * 1000 };
    return body.access_token;
  }

  /** Send one FCM message (the `message` object of messages:send). Never throws. */
  async send(message: Record<string, unknown>): Promise<FcmOutcome> {
    const release = await slot(MOBILE_LIMITS.push.inFlightPerProcess);
    try {
      let first = await this.once(message, false);
      if (first.kind === 'auth') first = await this.once(message, true);
      return first.kind === 'auth' ? { kind: 'retry', code: 'UNAUTHENTICATED', retryAfterMs: null } : first;
    } finally {
      release();
    }
  }

  private async once(message: Record<string, unknown>, refresh: boolean): Promise<FcmOutcome | { kind: 'auth' }> {
    let token: string;
    try {
      token = await this.accessToken(refresh);
    } catch {
      return { kind: 'retry', code: 'OAUTH', retryAfterMs: null };
    }
    let res: Response;
    try {
      res = await fetch(`${this.o.apiBase.replace(/\/+$/, '')}/v1/projects/${encodeURIComponent(this.account.projectId)}/messages:send`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ message }),
      });
    } catch (e) {
      const timeout = (e as { name?: string })?.name === 'TimeoutError';
      return { kind: 'retry', code: timeout ? 'TIMEOUT' : 'NETWORK', retryAfterMs: null };
    }
    const body = (await res.json().catch(() => null)) as (FcmErrorBody & { name?: string }) | null;
    if (res.ok) return { kind: 'sent', name: typeof body?.name === 'string' ? body.name : '' };
    const { code, tokenField } = errorCodeOf(body);
    if (res.status === 401 && code !== 'THIRD_PARTY_AUTH_ERROR') {
      this.access = null;
      return { kind: 'auth' };
    }
    if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return { kind: 'unregistered', code };
    if (code === 'INVALID_ARGUMENT' && tokenField) return { kind: 'unregistered', code };
    if ((code && RETRY_CODES.has(code)) || res.status === 429 || res.status >= 500) {
      return { kind: 'retry', code: code ?? `HTTP_${res.status}`, retryAfterMs: retryAfterMs(res.headers.get('retry-after'), this.now()) };
    }
    return { kind: 'failed', code: code ?? `HTTP_${res.status}` };
  }
}
