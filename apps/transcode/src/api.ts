/**
 * The API client (docs/PHASE9-LMS-PLAN.md §4.6): the console host only, `Authorization: Bearer <worker token>`,
 * `X-ECMS-Worker: <workerId>/<semver>`, JSON both ways, no redirects. The token goes to the API's origin and nowhere
 * else (presigned URLs are fetched by transfer.ts without it).
 */
import type { WorkerEnv } from './config.js';
import { WORKER_HEADER, WORKER_VERSION, type ApiErrorBody } from './protocol.js';

export type FetchFn = typeof fetch;

export interface ApiAnswer<T> { status: number; body: T | null; code: string | null }

/** The API did not answer (network, timeout, a proxy's 502–504 while it restarts, 429): retry later, the job pauses. */
export class ApiDown extends Error {
  constructor(readonly why: string) {
    super(`api down: ${why}`);
  }
}
/** 409 lease_lost: the job is no longer this worker's — drop it and clean up. */
export class LeaseLost extends Error {
  constructor() {
    super('lease lost');
  }
}
/** 426 worker_protocol: this release speaks another protocol than the API — idle and log. */
export class ProtocolMismatch extends Error {
  constructor() {
    super('worker protocol mismatch');
  }
}
/** 401: the token (or the address allowlist) is refused — idle and log. */
export class Unauthorized extends Error {
  constructor() {
    super('worker token refused');
  }
}
/** Any other refusal of a call (a 4xx): permanent for that call. */
export class ApiRefused extends Error {
  constructor(readonly status: number, readonly code: string | null, readonly body: unknown) {
    super(`api refused ${status}${code ? ` ${code}` : ''}`);
  }
}

export class Api {
  constructor(private readonly env: WorkerEnv, private readonly fetchImpl: FetchFn = fetch, private readonly timeoutMs = 30_000) {}

  get agent(): string {
    return `${this.env.workerId}/${WORKER_VERSION}`;
  }

  /** One call; throws ApiDown / LeaseLost / ProtocolMismatch / Unauthorized / ApiRefused, else the answer (2xx). */
  async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<ApiAnswer<T>> {
    let res: Response;
    try {
      res = await this.fetchImpl(new URL(path, this.env.apiUrl), {
        method,
        redirect: 'error',
        headers: {
          authorization: `Bearer ${this.env.token}`,
          [WORKER_HEADER]: this.agent,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new ApiDown(e instanceof Error ? e.name === 'TimeoutError' ? 'timeout' : e.message.slice(0, 120) : 'network');
    }
    let parsed: unknown = null;
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    const code = (parsed as ApiErrorBody | null)?.code ?? null;
    if (res.status >= 200 && res.status < 300) return { status: res.status, body: parsed as T | null, code };
    if (res.status === 409 && code === 'lease_lost') throw new LeaseLost();
    if (res.status === 426) throw new ProtocolMismatch();
    if (res.status === 401) throw new Unauthorized();
    // 503 learn_key_store: the API has no KEK — an answer, not an outage (the job fails key_store, retryable)
    if (res.status === 503 && code === 'learn_key_store') throw new ApiRefused(res.status, code, parsed);
    if (res.status === 429 || res.status >= 500 || (res.status === 404 && !code)) throw new ApiDown(`HTTP ${res.status}`);
    throw new ApiRefused(res.status, code, parsed);
  }
}

/** The wait before retry `n` (0-based) of an unreachable API: 5 s doubling to 5 min (§5.5). */
export const apiBackoffMs = (n: number): number => Math.min(300_000, 5000 * 2 ** Math.min(n, 6));
