/**
 * OWNER: M1. The Meta Graph client of the WhatsApp Cloud API (docs/PHASE5-PLAN.md §A; the lms-client.ts pattern).
 *
 *   base URL  WA_GRAPH_URL + '/' + WA_GRAPH_VERSION — env only, never a tenant's input (no SSRF through the settings);
 *   auth      a Bearer System User token (the center's) or, for debug_token / app subscriptions, the app token
 *             `<appId>|<appSecret>` as Meta's `access_token` parameter (query for GET, JSON body for POST);
 *   safety    `redirect: 'error'`, timeouts (15 s reads, 30 s writes), a response size cap; the token lives in the
 *             header of one call only. An error NEVER carries a header, the URL (it may hold the app token), the token
 *             or the App Secret: only Meta's code / subcode / a scrubbed message (scrubbed of anything token-like).
 *
 * Every answer is a WaGraphResult: `ok` with the parsed JSON, or a failure classified for the outbox:
 *   graph      Meta answered with an error object (`error.code`): DEFINITE (Meta processed the request and refused it) —
 *              except a 5xx, which for a write is AMBIGUOUS (Meta may have sent it);
 *   transport  timeout / connection reset / an unreadable 200 for a write → AMBIGUOUS (the message may have left);
 *              connection refused / DNS / TLS / a redirect → DEFINITE (the request never reached Meta).
 * `pause`: Graph 401 or OAuth 190 → `token_invalid`; 131031 → `account_locked` (WA_PAUSE_REASONS).
 * `retryable`: a definite failure worth a backoff retry (rate limits, a refused connection, Meta's "try later").
 */
import { inspect } from 'node:util';
import type { WaPauseReason } from '@ecms/shared';
import { env } from '../../config/env.js';

export type WaGraphTransportReason = 'timeout' | 'network' | 'refused' | 'redirect' | 'size' | 'json' | 'http' | 'aborted';

export interface WaGraphError {
  kind: 'graph' | 'transport';
  /** the HTTP status Meta answered (null: no answer) */
  httpStatus: number | null;
  /** Meta's error.code (graph), null for transport */
  code: number | null;
  subcode: number | null;
  /** Meta's message / title, scrubbed and cut (never a token); the transport reason otherwise */
  message: string;
  /** Meta's error_user_msg (template review messages), scrubbed */
  userMessage: string | null;
  transport: WaGraphTransportReason | null;
  /** Meta certainly did NOT act on the request (a write may be retried); false = ambiguous (in doubt) */
  definite: boolean;
  /** the connection must pause (WA_PAUSE_REASONS) */
  pause: WaPauseReason | null;
  /** a definite failure that a later try may pass (rate limits, Meta's temporary errors, a refused connection) */
  retryable: boolean;
}

export type WaGraphResult<T> = { ok: true; status: number; data: T } | { ok: false; error: WaGraphError };

export interface WaGraphAuth {
  /** the center's System User token (Bearer) */
  token?: string;
  /** the app token for debug_token / app subscriptions */
  app?: { appId: string; appSecret: string };
}

export interface WaGraphCall {
  auth: WaGraphAuth;
  query?: Record<string, string | number | undefined>;
  json?: Record<string, unknown>;
  form?: FormData;
  /** a write whose effect may happen even when the answer is lost (messages, register, templates…) */
  write?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface WaGraphOptions {
  baseUrl?: string;
  version?: string;
  fetch?: typeof globalThis.fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

/** Meta error codes worth a later try (rate limits, temporary errors). */
const RETRYABLE_CODES: ReadonlySet<number> = new Set([1, 2, 4, 17, 32, 613, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

const TOKEN_LIKE = /\b(EAA[A-Za-z0-9]{8,}|[A-Za-z0-9]{16,}\|[A-Za-z0-9_-]{16,})\b/g;
/** A Meta message as stored / shown: no token-like text, no newline, ≤ 300 characters. */
export function scrubGraphText(s: unknown, secrets: readonly (string | undefined)[] = []): string {
  let t = typeof s === 'string' ? s : '';
  for (const x of secrets) if (x && x.length >= 8) t = t.split(x).join('***');
  return t.replace(TOKEN_LIKE, '***').replace(/[\r\n\t]+/g, ' ').slice(0, 300);
}

/** Why a connection pauses for a Graph answer (null: it does not). */
export function pauseOf(httpStatus: number | null, code: number | null): WaPauseReason | null {
  if (code === 131031) return 'account_locked';
  if (httpStatus === 401 || code === 190) return 'token_invalid';
  return null;
}

class SizeError extends Error {}

async function readCapped(res: Response, max: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new SizeError();
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new SizeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** What a thrown fetch error means: refused before Meta saw anything (definite) or not. */
function transportOf(e: unknown, timeout: AbortSignal, outer: AbortSignal | undefined): WaGraphTransportReason {
  if (timeout.aborted) return 'timeout';
  if (outer?.aborted) return 'aborted';
  const name = (e as { name?: string })?.name;
  if (name === 'TimeoutError') return 'timeout';
  if (name === 'AbortError') return 'aborted';
  const msg = `${(e as { message?: string })?.message ?? ''} ${(e as { cause?: { message?: string } })?.cause?.message ?? ''}`;
  if (/redirect/i.test(msg)) return 'redirect';
  const code = (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code ?? '';
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) return 'refused';
  return 'network';
}

const transportError = (reason: WaGraphTransportReason, write: boolean, httpStatus: number | null = null): WaGraphError => {
  // never reached Meta: definite; else a write is in doubt (a read is simply failed: definite for the caller)
  const definite = reason === 'refused' || reason === 'redirect' || !write;
  return {
    kind: 'transport', httpStatus, code: null, subcode: null, message: reason, userMessage: null, transport: reason, definite, pause: null,
    retryable: reason === 'refused' || reason === 'timeout' || reason === 'network' || reason === 'http',
  };
};

export class WaGraphClient {
  private readonly base: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly o: Required<Pick<WaGraphOptions, 'readTimeoutMs' | 'writeTimeoutMs' | 'maxBytes'>> & Pick<WaGraphOptions, 'signal'>;

  constructor(o: WaGraphOptions = {}) {
    const e = env();
    const url = (o.baseUrl ?? e.WA_GRAPH_URL).replace(/\/+$/, '');
    this.base = `${url}/${o.version ?? e.WA_GRAPH_VERSION}`;
    this.fetchImpl = o.fetch ?? globalThis.fetch;
    this.o = { readTimeoutMs: o.readTimeoutMs ?? 15_000, writeTimeoutMs: o.writeTimeoutMs ?? 30_000, maxBytes: o.maxBytes ?? 2 * 1024 * 1024, signal: o.signal };
  }

  /** The Graph origin (media URLs on it are downloaded with the token; see downloadMedia). */
  get origin(): string {
    return new URL(this.base).origin;
  }

  toJSON(): Record<string, unknown> {
    return { graph: this.base };
  }

  [inspect.custom](): string {
    return `WaGraphClient(${this.base})`;
  }

  /** One Graph call (see the file comment). Never throws for Meta / the network; only a programming error throws. */
  async call<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'DELETE', path: string, c: WaGraphCall): Promise<WaGraphResult<T>> {
    if (!/^[A-Za-z0-9_./-]+$/.test(path) || path.includes('..')) throw new Error('wa graph: bad path');
    const write = c.write ?? method !== 'GET';
    const url = new URL(`${this.base}/${path.replace(/^\/+/, '')}`);
    for (const [k, v] of Object.entries(c.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json' };
    let body: string | FormData | undefined;
    const appToken = c.auth.app ? `${c.auth.app.appId}|${c.auth.app.appSecret}` : undefined;
    if (c.auth.token) headers['authorization'] = `Bearer ${c.auth.token}`;
    if (c.form) {
      body = c.form;
      if (appToken) c.form.set('access_token', appToken);
    } else if (c.json || (appToken && method !== 'GET')) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify({ ...c.json, ...(appToken && method !== 'GET' ? { access_token: appToken } : {}) });
    }
    if (appToken && method === 'GET') url.searchParams.set('access_token', appToken);
    const secrets = [c.auth.token, c.auth.app?.appSecret];

    const timeout = AbortSignal.timeout(c.timeoutMs ?? (write ? this.o.writeTimeoutMs : this.o.readTimeoutMs));
    const signal = this.o.signal ? AbortSignal.any([timeout, this.o.signal]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method, headers, body, redirect: 'error', signal });
    } catch (e) {
      return { ok: false, error: transportError(transportOf(e, timeout, this.o.signal), write) };
    }
    let raw: Buffer;
    try {
      raw = await readCapped(res, c.maxBytes ?? this.o.maxBytes);
    } catch (e) {
      return { ok: false, error: transportError(e instanceof SizeError ? 'size' : transportOf(e, timeout, this.o.signal), write, res.status) };
    }
    let json: unknown = null;
    try {
      json = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    } catch {
      json = null;
    }
    const errObj = json && typeof json === 'object' ? (json as { error?: Record<string, unknown> }).error : undefined;
    if (res.status >= 200 && res.status < 300 && !errObj) {
      if (json === null || typeof json !== 'object') return { ok: false, error: transportError('json', write, res.status) };
      return { ok: true, status: res.status, data: json as T };
    }
    if (errObj && typeof errObj === 'object') {
      const code = typeof errObj['code'] === 'number' ? errObj['code'] : Number(errObj['code']) || null;
      const subcode = typeof errObj['error_subcode'] === 'number' ? errObj['error_subcode'] : null;
      const serverError = res.status >= 500;
      const definite = !(serverError && write);
      return {
        ok: false,
        error: {
          kind: 'graph', httpStatus: res.status, code, subcode, message: scrubGraphText(errObj['message'] ?? errObj['error_user_title'], secrets),
          userMessage: errObj['error_user_msg'] ? scrubGraphText(errObj['error_user_msg'], secrets) : null, transport: null, definite,
          pause: pauseOf(res.status, code), retryable: definite && (serverError || (code !== null && RETRYABLE_CODES.has(code))),
        },
      };
    }
    // an answer without Meta's error object: a 4xx refused the request (definite), a 5xx may have acted (write: in doubt)
    const inDoubt = write && res.status >= 500;
    return { ok: false, error: { ...transportError('http', inDoubt, res.status), definite: !inDoubt, pause: pauseOf(res.status, null) } };
  }

  /**
   * Download a media object's bytes from the URL Meta answered for GET /{media-id} (its lookaside host), with the token,
   * at most `maxBytes`. The token goes ONLY to the Graph origin or a Meta media host over https (isMetaMediaUrl): any
   * other URL is refused without a request (SSRF / token leak). No redirect is followed.
   */
  async download(url: string, token: string, maxBytes: number, timeoutMs = 60_000): Promise<{ ok: true; bytes: Buffer; contentType: string | null } | { ok: false; error: WaGraphError; tooLarge?: boolean }> {
    if (!isMetaMediaUrl(url, this.origin)) return { ok: false, error: { ...transportError('redirect', false), message: 'media_url_refused' } };
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = this.o.signal ? AbortSignal.any([timeout, this.o.signal]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method: 'GET', headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal });
    } catch (e) {
      return { ok: false, error: transportError(transportOf(e, timeout, this.o.signal), false) };
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, error: { ...transportError('http', false, res.status), pause: pauseOf(res.status, null) } };
    }
    try {
      const bytes = await readCapped(res, maxBytes);
      return { ok: true, bytes, contentType: res.headers.get('content-type') };
    } catch (e) {
      if (e instanceof SizeError) return { ok: false, error: transportError('size', false, 200), tooLarge: true };
      return { ok: false, error: transportError(transportOf(e, timeout, this.o.signal), false) };
    }
  }
}

/** Meta's media hosts (the lookaside URLs of GET /{media-id}). */
const META_MEDIA_HOSTS = [/^lookaside\.fbsbx\.com$/, /(^|\.)fbcdn\.net$/, /(^|\.)fbsbx\.com$/, /(^|\.)whatsapp\.net$/, /(^|\.)facebook\.com$/];

/** A media URL the token may be sent to: the configured Graph origin, or a Meta media host over https. */
export function isMetaMediaUrl(url: string, graphOrigin: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.origin === graphOrigin) return true;
  return u.protocol === 'https:' && (u.port === '' || u.port === '443') && META_MEDIA_HOSTS.some((re) => re.test(u.hostname.toLowerCase()));
}

let factory: ((o?: WaGraphOptions) => WaGraphClient) | null = null;
/** The client every M1 path uses (tests may inject a fetch / a factory). */
export const waGraph = (o?: WaGraphOptions): WaGraphClient => (factory ? factory(o) : new WaGraphClient(o));
/** Tests only: replace the client factory (null = the env client). */
export function setWaGraphFactoryForTests(f: ((o?: WaGraphOptions) => WaGraphClient) | null): void {
  factory = f;
}
