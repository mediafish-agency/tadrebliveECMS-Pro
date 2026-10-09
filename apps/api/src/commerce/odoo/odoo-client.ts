/**
 * Typed client of the ECMS ↔ Odoo billing channel (docs/ODOO-ECMS-API.md v1; JSON-RPC over HTTPS, addon
 * `mf_ecms_billing_api` + `mf_ecms_billing_otp`). COPIED from modules/lms/lms-client.ts, not refactored, so the live
 * LMS integration stays untouched (docs/SAAS-DESIGN.md §3.6).
 *
 *   POST {ODOO_API_URL}  {jsonrpc:'2.0', id, method:'call', params:{publickey, callname, environment, data}}
 *   Authorization: Bearer <secret>
 *
 * The transport answers HTTP 200 with the envelope `{code, status, error, message, data, environment, schema_version,
 * replayed, dry_run}`; the business outcome is `code` + `error` (OdooCallResult.outcome). Only transport failures throw
 * OdooTransportError: timeout / network / redirect / http (≠ 200) / size (body over 2 MB) / json / envelope / rpc /
 * aborted. For a write `inDoubt` is true (Odoo may have acted): the caller resends the SAME idempotency key —
 * **including a JSON-RPC `error`** (unlike the LMS: Odoo answers one when its serialization-retry loop gives up after
 * the call may have acted, §1).
 *
 * Safety: the URL comes only from env ODOO_API_URL (https in production, config/env.ts), `redirect: 'error'`, a 2 MB
 * response cap, timeouts (15 s reads, 45 s writes). The secret lives in a WeakMap and only in the header object of one
 * call; it is never logged, serialized or put in an error. `send_otp` carries the code: the client never logs `data`,
 * and the call log holds no phone, code or SMS text.
 */
import { inspect } from 'node:util';
import { z } from 'zod';
import type { Lang, OdooEnvironment, OtpChannel, OtpPrefer } from '@ecms/shared';
import { env } from '../../config/env.js';

/** Phase 1 callnames (Phase 2 adds the billing ones at p2-0). */
export const ODOO_CALLS = ['ping', 'send_otp'] as const;
export type OdooCallName = (typeof ODOO_CALLS)[number];
export const ODOO_WRITE_CALLS: ReadonlySet<OdooCallName> = new Set(['send_otp']);

export const ODOO_KEY_RE = /^pk_ecms_[0-9a-f]{32}$/;
/** `pk_ecms_ab12…` → `pk_ecms_ab12…` (never the whole key in logs or answers) */
export const odooPublicKeyHint = (k: string | null | undefined): string | null => (k ? `${k.slice(0, 12)}…` : null);

export interface OdooCredentials {
  publicKey: string;
  secret: string;
  environment: OdooEnvironment;
}

/** One line per call: never the phone, the code, the SMS text, keys or the secret. */
export interface OdooCallLog {
  callname: OdooCallName;
  /** envelope code, or null on a transport failure */
  code: number | null;
  /** envelope `error`, or the transport kind */
  error: string | null;
  ms: number;
  replayed: boolean;
  dryRun: boolean;
  outcome: 'ok' | 'error' | 'transport';
  /** the idempotency key of a write (not a secret: `otp:<challengeId>:<n>`) */
  opKey: string | null;
}

export interface OdooClientOptions {
  url?: string;
  fetch?: typeof globalThis.fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  onCall?: (log: OdooCallLog) => void;
}

export type OdooTransportKind = 'timeout' | 'network' | 'redirect' | 'http' | 'size' | 'json' | 'envelope' | 'rpc' | 'aborted';

export class OdooTransportError extends Error {
  constructor(
    readonly kind: OdooTransportKind,
    readonly callname: OdooCallName,
    /** a write that may have been applied: resend with the same key */
    readonly inDoubt: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super(`Odoo ${callname}: ${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'OdooTransportError';
  }

  toJSON(): Record<string, unknown> {
    return { name: this.name, kind: this.kind, callname: this.callname, inDoubt: this.inDoubt, httpStatus: this.httpStatus };
  }
}

/* ------------------------------------------------------------------ wire schemas */

const int = z.number().int();

const EnvelopeSchema = z.object({
  code: int,
  status: z.string(),
  error: z.string().nullish().transform((v) => v ?? null),
  message: z.string().nullish(),
  data: z.record(z.string(), z.unknown()).nullish().transform((v) => v ?? {}),
  environment: z.string().nullish(),
  schema_version: z.string().nullish(),
  replayed: z.boolean().optional(),
  dry_run: z.boolean().optional(),
});
export type OdooEnvelope = z.infer<typeof EnvelopeSchema>;

const RpcSchema = z.object({
  jsonrpc: z.literal('2.0').optional(),
  id: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

const named = z.object({ id: int, name: z.string() });

/** `ping` data (§8). */
const PingSchema = z.object({
  environment: z.string().nullish(),
  company: named.extend({ vat: z.string().nullish().transform((v) => v ?? null) }).nullish().transform((v) => v ?? null),
  currency: z.string().nullish().transform((v) => v ?? null),
  journal_ok: z.boolean().default(false),
  journal: named.extend({ code: z.string() }).nullish().transform((v) => v ?? null),
  tax: named.extend({ amount: z.number(), price_include: z.boolean() }).nullish().transform((v) => v ?? null),
  tax_ok: z.boolean().default(false),
  outstanding_account_ok: z.boolean().default(false),
  portal_payment_enabled: z.boolean().default(false),
  providers: z.array(z.object({ code: z.string(), name: z.string(), state: z.enum(['disabled', 'enabled', 'test']) })).default([]),
  otp: z.object({ installed: z.boolean(), sms: z.boolean(), whatsapp_ar: z.boolean(), whatsapp_en: z.boolean() })
    .default({ installed: false, sms: false, whatsapp_ar: false, whatsapp_en: false }),
  schema_version: z.string().nullish().transform((v) => v ?? null),
  server_time: z.string().nullish().transform((v) => v ?? null),
});
export type OdooPingData = z.infer<typeof PingSchema>;

/** `send_otp` data (§9). */
const SendOtpSchema = z.object({
  sent: z.boolean(),
  channel: z.enum(['sms', 'whatsapp']).nullish().transform((v): OtpChannel | null => v ?? null),
  reason_code: z.string().nullish().transform((v) => v ?? null),
});
export type OdooSendOtpData = z.infer<typeof SendOtpSchema>;

export type OdooOutcome = { kind: 'ok'; code: 200 } | { kind: 'error'; code: number; error: string; message: string | null };

export interface OdooCallResult<T> {
  outcome: OdooOutcome;
  /** validated payload (outcome ok only) */
  data: T | null;
  replayed: boolean;
  dryRun: boolean;
  environment: string | null;
  ms: number;
}

export interface SendOtpInput {
  idempotencyKey: string;
  phoneE164: string;
  /** a string of 6 digits (a JSON number would lose leading zeros) */
  code: string;
  lang: Lang;
  purpose: string;
  brand?: string;
  /** the rendered platform_settings.otp.smsTemplate (contains the code) */
  smsText?: string;
  prefer?: OtpPrefer;
  isResend?: boolean;
}

/** `otp:<challengeId>:<n>` / `otp:test-<uuid>:1` (§5). */
export const ODOO_OTP_KEY_RE = /^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$/;

const DEFAULTS = { readTimeoutMs: 15_000, writeTimeoutMs: 45_000, maxBytes: 2 * 1024 * 1024 };

const secrets = new WeakMap<OdooClient, string>();

export class OdooClient {
  readonly environment: OdooEnvironment;
  readonly publicKeyHint: string | null;
  private readonly publicKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly opts: Required<Pick<OdooClientOptions, 'readTimeoutMs' | 'writeTimeoutMs' | 'maxBytes'>> & Pick<OdooClientOptions, 'signal' | 'onCall'>;
  private seq = 0;

  constructor(creds: OdooCredentials, o: OdooClientOptions = {}) {
    this.environment = creds.environment;
    this.publicKey = creds.publicKey;
    this.publicKeyHint = odooPublicKeyHint(creds.publicKey);
    secrets.set(this, creds.secret);
    const url = o.url ?? env().ODOO_API_URL;
    if (!url) throw new Error('ODOO_API_URL is not set');
    this.url = url;
    this.fetchImpl = o.fetch ?? globalThis.fetch;
    this.opts = {
      readTimeoutMs: o.readTimeoutMs ?? DEFAULTS.readTimeoutMs, writeTimeoutMs: o.writeTimeoutMs ?? DEFAULTS.writeTimeoutMs,
      maxBytes: o.maxBytes ?? DEFAULTS.maxBytes, signal: o.signal, onCall: o.onCall,
    };
  }

  toJSON(): Record<string, unknown> {
    return { publicKeyHint: this.publicKeyHint, environment: this.environment };
  }

  [inspect.custom](): string {
    return `OdooClient(${this.publicKeyHint ?? '-'}, ${this.environment})`;
  }

  ping(): Promise<OdooCallResult<OdooPingData>> {
    return this.call('ping', {}, PingSchema);
  }

  sendOtp(i: SendOtpInput): Promise<OdooCallResult<OdooSendOtpData>> {
    if (!ODOO_OTP_KEY_RE.test(i.idempotencyKey)) throw new Error('Odoo send_otp: invalid idempotency key');
    if (!/^\d{4,8}$/.test(i.code)) throw new Error('Odoo send_otp: the code must be 4–8 digits');
    const data: Record<string, unknown> = {
      idempotency_key: i.idempotencyKey, phone_e164: i.phoneE164, code: i.code, lang: i.lang, purpose: i.purpose,
      prefer: i.prefer ?? 'sms_first', is_resend: i.isResend ?? false,
    };
    if (i.brand) data['brand'] = i.brand.slice(0, 64);
    if (i.smsText) data['sms_text'] = i.smsText;
    return this.call('send_otp', data, SendOtpSchema, i.idempotencyKey);
  }

  /** One JSON-RPC call (see the file comment for the failure kinds). */
  private async call<S extends z.ZodType>(callname: OdooCallName, data: Record<string, unknown>, schema: S, opKey: string | null = null): Promise<OdooCallResult<z.infer<S>>> {
    const write = ODOO_WRITE_CALLS.has(callname);
    if (write && typeof data['idempotency_key'] !== 'string') throw new Error(`Odoo ${callname}: idempotency key required`);
    const started = Date.now();
    const log = (code: number | null, outcome: OdooCallLog['outcome'], error: string | null, replayed = false, dryRun = false) => {
      try {
        this.opts.onCall?.({ callname, code, error, ms: Date.now() - started, replayed, dryRun, outcome, opKey });
      } catch {
        /* a logging failure never fails the call */
      }
    };
    const fail = (kind: OdooTransportKind, httpStatus: number | null = null): OdooTransportError => {
      log(null, 'transport', kind);
      // a JSON-RPC error on a write is in doubt too (§1): only the LMS can rely on "rpc = not run"
      return new OdooTransportError(kind, callname, write, httpStatus);
    };

    const timeout = AbortSignal.timeout(write ? this.opts.writeTimeoutMs : this.opts.readTimeoutMs);
    const signal = this.opts.signal ? AbortSignal.any([timeout, this.opts.signal]) : timeout;
    const body = JSON.stringify({
      jsonrpc: '2.0', id: ++this.seq, method: 'call',
      params: { publickey: this.publicKey, callname, environment: this.environment, data },
    });

    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: 'POST',
        // the only place the secret exists outside the WeakMap; never logged
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${secrets.get(this) ?? ''}` },
        body,
        redirect: 'error',
        signal,
      });
    } catch (e) {
      throw fail(abortKind(e, timeout, this.opts.signal) ?? (isRedirectError(e) ? 'redirect' : 'network'));
    }

    let text: string;
    try {
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        throw fail('http', res.status);
      }
      text = await readCapped(res, this.opts.maxBytes);
    } catch (e) {
      if (e instanceof OdooTransportError) throw e;
      if (e instanceof SizeError) throw fail('size');
      throw fail(abortKind(e, timeout, this.opts.signal) ?? 'network');
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw fail('json');
    }
    const rpc = RpcSchema.safeParse(json);
    if (!rpc.success) throw fail('envelope');
    if (rpc.data.error !== undefined && rpc.data.error !== null) throw fail('rpc');
    const envelope = EnvelopeSchema.safeParse(rpc.data.result);
    if (!envelope.success) throw fail('envelope');
    const e = envelope.data;
    const replayed = e.replayed === true;
    const dryRun = e.dry_run === true;
    const environment = e.environment ?? null;
    if (e.code !== 200 || e.status !== 'success') {
      const error = e.error ?? `http_${e.code}`;
      log(e.code, 'error', error, replayed, dryRun);
      return { outcome: { kind: 'error', code: e.code, error, message: e.message ?? null }, data: null, replayed, dryRun, environment, ms: Date.now() - started };
    }
    const parsed = schema.safeParse(e.data);
    if (!parsed.success) throw fail('envelope');
    log(e.code, 'ok', null, replayed, dryRun);
    return { outcome: { kind: 'ok', code: 200 }, data: parsed.data as z.infer<S>, replayed, dryRun, environment, ms: Date.now() - started };
  }
}

class SizeError extends Error {}

/** The body as text, aborting once it exceeds `max` bytes. */
async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new SizeError();
  }
  if (!res.body) return '';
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
  return Buffer.concat(chunks).toString('utf8');
}

/** 'timeout' / 'aborted' when the failure comes from our signals; null otherwise. */
function abortKind(e: unknown, timeout: AbortSignal, shutdown: AbortSignal | undefined): OdooTransportKind | null {
  if (timeout.aborted) return 'timeout';
  if (shutdown?.aborted) return 'aborted';
  const name = (e as { name?: string })?.name;
  if (name === 'TimeoutError') return 'timeout';
  if (name === 'AbortError') return 'aborted';
  return null;
}

/** undici rejects a redirect under `redirect: 'error'` with a TypeError whose cause says so. */
function isRedirectError(e: unknown): boolean {
  const msg = `${(e as { message?: string })?.message ?? ''} ${((e as { cause?: { message?: string } })?.cause?.message) ?? ''}`;
  return /redirect/i.test(msg);
}
