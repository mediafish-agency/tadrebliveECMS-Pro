/**
 * Typed client of the LMS developer API (JSON-RPC over HTTPS, docs/API.md of the addon `mf_lms_api_developer`).
 *
 *   POST {LMS_API_URL}  {jsonrpc:'2.0', id, method:'call', params:{publickey, callname, environment, data}}
 *   Authorization: Bearer <secret>
 *
 * The transport always answers HTTP 200; the business result is `result.code`. Business errors come back as a normal
 * result (`LmsCallResult.outcome`, lms-errors.ts); only transport failures throw LmsTransportError:
 *   timeout / network / redirect / http (≠ 200) / size (body over the cap) / json (not JSON) / envelope (a result that
 *   breaks the contract) / rpc (a JSON-RPC `error`) / aborted (shutdown).
 * For writes `inDoubt` is true (the LMS may have acted): the caller resends the SAME idempotency key — except a JSON-RPC
 * error, which means the request was not run.
 *
 * Safety: the URL comes only from env LMS_API_URL (no tenant input, no SSRF), `redirect: 'error'`, a response size
 * cap, timeouts (15 s reads, 45 s writes). The secret lives in a WeakMap and only in the header object of one call; it
 * is never logged, serialized or put in an error. Every write requires an idempotency key.
 */
import { inspect } from 'node:util';
import { z } from 'zod';
import { LMS_LIMITS, lmsPublicKeyHint, type LmsEnvironment, type LmsInstance, type LmsSubscriptionType } from '@ecms/shared';
import { env } from '../../config/env.js';
import { classify, type LmsOutcome } from './lms-errors.js';

export const LMS_CALLS = [
  'get_instances', 'get_catalog', 'get_accounts_by_user', 'create_subscription', 'suspend_subscription',
  'unsuspend_subscription', 'remove_subscription',
] as const;
export type LmsCallName = (typeof LMS_CALLS)[number];
export const LMS_WRITE_CALLS: ReadonlySet<LmsCallName> = new Set(['create_subscription', 'suspend_subscription', 'unsuspend_subscription', 'remove_subscription']);

export interface LmsCredentials {
  publicKey: string;
  secret: string;
  environment: LmsEnvironment;
}

/** One line per call: never identifiers, account payloads, keys or the secret. */
export interface LmsCallLog {
  callname: LmsCallName;
  /** result.code, or null on a transport failure */
  code: number | null;
  ms: number;
  replayed: boolean;
  outcome: LmsOutcome['kind'] | 'transport';
  /** the LMS message (static English text) or the transport kind */
  message: string | null;
  /** the idempotency key of a write (not a secret) */
  opKey: string | null;
}

export interface LmsClientOptions {
  url?: string;
  fetch?: typeof globalThis.fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  /** response body cap in bytes */
  maxBytes?: number;
  /** aborts every call in flight (shutdown) */
  signal?: AbortSignal;
  /** called once per call (logs, lms_events) */
  onCall?: (log: LmsCallLog) => void;
}

export type LmsTransportKind = 'timeout' | 'network' | 'redirect' | 'http' | 'size' | 'json' | 'envelope' | 'rpc' | 'aborted';

export class LmsTransportError extends Error {
  constructor(
    readonly kind: LmsTransportKind,
    readonly callname: LmsCallName,
    /** a write that may have been applied: resend with the same key */
    readonly inDoubt: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super(`LMS ${callname}: ${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'LmsTransportError';
  }

  toJSON(): Record<string, unknown> {
    return { name: this.name, kind: this.kind, callname: this.callname, inDoubt: this.inDoubt, httpStatus: this.httpStatus };
  }
}

/* ------------------------------------------------------------------ wire schemas */

const int = z.number().int();
const text = z.string();
const nullableText = z.string().nullish().transform((v) => v ?? null);
/** 'YYYY-MM-DD…' → 'YYYY-MM-DD' */
const dayText = z.string().nullish().transform((v) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null));

const EnvelopeSchema = z.object({
  code: int,
  status: z.string(),
  message: z.string().nullish(),
  data: z.unknown().optional(),
  environment: z.string().nullish(),
  schema_version: z.string().nullish(),
  replayed: z.boolean().optional(),
  error: z.unknown().optional(),
});
export type LmsEnvelope = z.infer<typeof EnvelopeSchema>;

const RpcSchema = z.object({
  jsonrpc: z.literal('2.0').optional(),
  id: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

const InstancesSchema = z.object({ instances: z.array(z.object({ id: int, name: text })), total: int.optional() });

const CatalogSchema = z.object({
  instance_id: int.optional(),
  categories: z.array(z.object({ id: int, name: nullableText, complete_name: nullableText, parent_id: int.nullish() })).default([]),
  courses: z.array(z.object({
    id: int, name: text, short_name: nullableText, display_name: nullableText, category_id: int.nullish().transform((v) => v ?? null),
    groups: z.array(z.object({ id: int, name: text })).default([]),
    start_date: nullableText, end_date: nullableText,
  })),
  total_courses: int.optional(),
  canLoadMore: z.boolean().default(false),
});
export type LmsCatalogPage = z.infer<typeof CatalogSchema>;

const AccountsSchema = z.object({
  accounts: z.array(z.object({
    id: int.optional(),
    account_number: z.string().nullish().transform((v) => (v ?? '').replace(/\s+/g, '') || null),
    display_name: nullableText,
    role: nullableText,
    identification_number: nullableText,
    education_grade: nullableText,
  })),
  total: int.optional(),
});
export type LmsAccount = z.infer<typeof AccountsSchema>['accounts'][number];

const SubscriptionSchema = z.object({
  subscription_id: int,
  status: text,
  account_number: z.string(),
  course_id: int,
  group_id: int.nullish().transform((v) => v ?? null),
  type_of_subscription: z.enum(['fixed_duration', 'subscribe_duration']).nullish().transform((v): LmsSubscriptionType | null => v ?? null),
  start_date: dayText,
  end_date: dayText,
});
export type LmsSubscriptionResult = z.infer<typeof SubscriptionSchema>;

const StateSchema = z.object({ subscription_id: int, status: text, suspended_at: nullableText, billable: z.boolean().optional() });
const RemovalSchema = z.object({ subscription_id: int, status: text, removed_at: nullableText, billable: z.boolean().optional() });
export type LmsStateResult = z.infer<typeof StateSchema>;
export type LmsRemovalResult = z.infer<typeof RemovalSchema>;

/** One call's answer: the outcome, the validated data when ok, the raw `data` otherwise (e.g. data.conflict). */
export interface LmsCallResult<T> {
  outcome: LmsOutcome;
  /** validated payload (outcome ok only) */
  data: T | null;
  /** the envelope's data as sent (errors: `{}` or `{conflict}`) */
  raw: unknown;
  replayed: boolean;
  ms: number;
}

export interface CreateSubscriptionInput {
  instanceId: number;
  accountNumber: string;
  courseId: number;
  groupId: number | null;
  idempotencyKey: string;
}

export interface LifecycleInput {
  subscriptionId: number;
  idempotencyKey: string;
}

const DEFAULTS = { readTimeoutMs: 15_000, writeTimeoutMs: 45_000, maxBytes: 5 * 1024 * 1024 };

const secrets = new WeakMap<LmsClient, string>();

export class LmsClient {
  readonly environment: LmsEnvironment;
  readonly publicKeyHint: string | null;
  private readonly publicKey: string;
  private readonly url: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly opts: Required<Pick<LmsClientOptions, 'readTimeoutMs' | 'writeTimeoutMs' | 'maxBytes'>> & Pick<LmsClientOptions, 'signal' | 'onCall'>;
  private seq = 0;

  constructor(creds: LmsCredentials, o: LmsClientOptions = {}) {
    this.environment = creds.environment;
    this.publicKey = creds.publicKey;
    this.publicKeyHint = lmsPublicKeyHint(creds.publicKey);
    secrets.set(this, creds.secret);
    this.url = o.url ?? env().LMS_API_URL;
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
    return `LmsClient(${this.publicKeyHint ?? '-'}, ${this.environment})`;
  }

  getInstances(): Promise<LmsCallResult<{ instances: LmsInstance[] }>> {
    return this.call('get_instances', {}, InstancesSchema);
  }

  getCatalogPage(instanceId: number, limit: number = LMS_LIMITS.catalogPageSize, offset = 0): Promise<LmsCallResult<LmsCatalogPage>> {
    return this.call('get_catalog', { instance_id: instanceId, limit, offset }, CatalogSchema);
  }

  /**
   * The whole catalog of an instance: pages of LMS_LIMITS.catalogPageSize while `canLoadMore`, at most catalogMaxPages
   * (then `truncated`). Stops at the first page that is not ok and returns its result.
   */
  async getCatalogAll(instanceId: number): Promise<LmsCallResult<{ categories: LmsCatalogPage['categories']; courses: LmsCatalogPage['courses']; truncated: boolean }>> {
    const categories: LmsCatalogPage['categories'] = [];
    const courses: LmsCatalogPage['courses'] = [];
    let ms = 0;
    for (let page = 0; page < LMS_LIMITS.catalogMaxPages; page++) {
      const r = await this.getCatalogPage(instanceId, LMS_LIMITS.catalogPageSize, page * LMS_LIMITS.catalogPageSize);
      ms += r.ms;
      if (r.outcome.kind !== 'ok' || !r.data) return { ...r, data: null, ms };
      if (page === 0) categories.push(...r.data.categories);
      courses.push(...r.data.courses);
      if (!r.data.canLoadMore || !r.data.courses.length) {
        return { outcome: r.outcome, data: { categories, courses, truncated: false }, raw: null, replayed: false, ms };
      }
    }
    return { outcome: { kind: 'ok', key: null, code: 200, message: null }, data: { categories, courses, truncated: true }, raw: null, replayed: false, ms };
  }

  getAccountsByUser(instanceId: number, identifier: string): Promise<LmsCallResult<{ accounts: LmsAccount[] }>> {
    return this.call('get_accounts_by_user', { instance_id: instanceId, identifier }, AccountsSchema);
  }

  async createSubscription(i: CreateSubscriptionInput, opKey?: string): Promise<LmsCallResult<LmsSubscriptionResult>> {
    const data: Record<string, unknown> = {
      instance_id: i.instanceId, account_number: i.accountNumber, course_id: i.courseId, idempotency_key: requireKey(i.idempotencyKey),
    };
    if (i.groupId != null) data['group_id'] = i.groupId;
    return this.call('create_subscription', data, SubscriptionSchema, opKey ?? i.idempotencyKey);
  }

  async suspend(i: LifecycleInput): Promise<LmsCallResult<LmsStateResult>> {
    return this.call('suspend_subscription', { subscription_id: i.subscriptionId, idempotency_key: requireKey(i.idempotencyKey) }, StateSchema, i.idempotencyKey);
  }

  async unsuspend(i: LifecycleInput): Promise<LmsCallResult<LmsStateResult>> {
    return this.call('unsuspend_subscription', { subscription_id: i.subscriptionId, idempotency_key: requireKey(i.idempotencyKey) }, StateSchema, i.idempotencyKey);
  }

  async remove(i: LifecycleInput): Promise<LmsCallResult<LmsRemovalResult>> {
    return this.call('remove_subscription', { subscription_id: i.subscriptionId, idempotency_key: requireKey(i.idempotencyKey) }, RemovalSchema, i.idempotencyKey);
  }

  /** One JSON-RPC call (see the file comment for the failure kinds). */
  private async call<S extends z.ZodType>(callname: LmsCallName, data: Record<string, unknown>, schema: S, opKey: string | null = null): Promise<LmsCallResult<z.infer<S>>> {
    const write = LMS_WRITE_CALLS.has(callname);
    if (write && typeof data['idempotency_key'] !== 'string') throw new Error(`LMS ${callname}: idempotency key required`);
    const started = Date.now();
    const log = (code: number | null, outcome: LmsCallLog['outcome'], message: string | null, replayed = false) => {
      try {
        this.opts.onCall?.({ callname, code, ms: Date.now() - started, replayed, outcome, message, opKey });
      } catch {
        /* a logging failure never fails the call */
      }
    };
    const fail = (kind: LmsTransportKind, httpStatus: number | null = null): LmsTransportError => {
      log(null, 'transport', kind);
      return new LmsTransportError(kind, callname, write && kind !== 'rpc', httpStatus);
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
      if (e instanceof LmsTransportError) throw e;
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
    const outcome = classify(e);
    const replayed = e.replayed === true;
    if (outcome.kind !== 'ok') {
      log(e.code, outcome.kind, outcome.message, replayed);
      return { outcome, data: null, raw: e.data ?? null, replayed, ms: Date.now() - started };
    }
    const parsed = schema.safeParse(e.data ?? {});
    if (!parsed.success) throw fail('envelope');
    log(e.code, 'ok', null, replayed);
    return { outcome, data: parsed.data as z.infer<S>, raw: e.data ?? null, replayed, ms: Date.now() - started };
  }
}

function requireKey(key: string): string {
  if (typeof key !== 'string' || !key.trim() || key.length > LMS_LIMITS.idempotencyKeyMax) throw new Error('LMS write: invalid idempotency key');
  return key;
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
function abortKind(e: unknown, timeout: AbortSignal, shutdown: AbortSignal | undefined): LmsTransportKind | null {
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
