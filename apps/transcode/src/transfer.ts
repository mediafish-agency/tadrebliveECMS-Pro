/**
 * The presigned transfers (docs/PHASE9-LMS-PLAN.md §5.1 steps 5 and 9, §11.5): a GET of the source with Range resume
 * and its size / MD5 checked, PUTs of the encrypted segments. SSRF: a URL must name the learning bucket's host
 * (LEARN_S3_ENDPOINT, or a virtual-hosted bucket under it) or the API's own host (the local store's presign stub), over
 * https (http on loopback only); redirects are refused; the worker token is never sent.
 */
import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { isLoopback, type WorkerEnv } from './config.js';
import type { FetchFn } from './api.js';

export class TransferError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly expired = false) {
    super(message);
  }
}

/** May the worker fetch / put this URL? (the API signed it, but the worker checks the host itself) */
export function allowedUrl(raw: string, env: Pick<WorkerEnv, 's3Host' | 'apiUrl'>): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  const host = u.host.toLowerCase();
  const loop = isLoopback(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loop)) return false;
  if (host === env.apiUrl.host.toLowerCase()) return true;
  if (!env.s3Host) return false;
  return host === env.s3Host || host.endsWith(`.${env.s3Host}`);
}

async function hashFile(path: string, h: Hash): Promise<void> {
  await new Promise<void>((ok, fail) => {
    createReadStream(path).on('data', (c) => h.update(c)).on('end', () => ok()).on('error', fail);
  });
}

export interface DownloadOpts {
  /** the expected size (the API's `src.bytes`) */
  bytes: number;
  /** waits while the job is paused (backpressure: the socket stops being read) */
  gate: () => Promise<void>;
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

/**
 * GET `url` into `dest`, resuming from what `dest` already holds (Range). Returns the MD5 (hex). The size must be exact;
 * a single-part ETag (32 hex) must equal the MD5. A 403 (the URL expired) is `expired`: ask the API for a new one.
 */
export async function download(url: string, dest: string, env: Pick<WorkerEnv, 's3Host' | 'apiUrl'>, o: DownloadOpts, fetchImpl: FetchFn = fetch): Promise<string> {
  if (!allowedUrl(url, env)) throw new TransferError('source URL host not allowed');
  const have = (await stat(dest).catch(() => null))?.size ?? 0;
  if (have > o.bytes) throw new TransferError('partial source larger than expected');
  const h = createHash('md5');
  if (have > 0) await hashFile(dest, h);
  if (have === o.bytes && have > 0) return h.digest('hex');
  const res = await fetchImpl(url, {
    redirect: 'error',
    headers: have > 0 ? { range: `bytes=${have}-` } : {},
    signal: o.signal ?? AbortSignal.timeout(6 * 3600_000),
  }).catch((e: unknown) => {
    throw new TransferError(`source GET failed: ${e instanceof Error ? e.message.slice(0, 100) : 'network'}`);
  });
  if (res.status === 403) throw new TransferError('source URL refused (expired?)', 403, true);
  if (!(res.status === 200 || (res.status === 206 && have > 0))) throw new TransferError(`source GET answered ${res.status}`, res.status);
  // a 200 to a ranged GET: the server ignored the range, start over
  const offset = res.status === 206 ? have : 0;
  const md5 = res.status === 206 ? h : createHash('md5');
  const etag = (res.headers.get('etag') ?? '').replace(/"/g, '').toLowerCase();
  const fh = await open(dest, offset === 0 ? 'w' : 'a');
  try {
    if (!res.body) throw new TransferError('source GET without a body');
    const reader = res.body.getReader();
    let done = offset;
    let lastReport = 0;
    for (;;) {
      await o.gate();
      const { value, done: end } = await reader.read();
      if (end) break;
      if (!value) continue;
      done += value.byteLength;
      if (done > o.bytes) throw new TransferError('source larger than expected');
      md5.update(value);
      await fh.write(value);
      if (o.onProgress && done - lastReport > 8 * 1024 * 1024) {
        lastReport = done;
        o.onProgress(done);
      }
    }
    if (done !== o.bytes) throw new TransferError(`source size ${done} ≠ ${o.bytes}`);
  } finally {
    await fh.close();
  }
  const hex = md5.digest('hex');
  if (/^[0-9a-f]{32}$/.test(etag) && etag !== hex) throw new TransferError('source MD5 differs from its ETag');
  return hex;
}

/** PUT one object to its presigned URL with the headers the API signed. Returns the ETag (unquoted) when given. */
export async function putObject(url: string, headers: Record<string, string>, body: Buffer, env: Pick<WorkerEnv, 's3Host' | 'apiUrl'>, fetchImpl: FetchFn = fetch): Promise<string | null> {
  if (!allowedUrl(url, env)) throw new TransferError('upload URL host not allowed');
  const h: Record<string, string> = {};
  // never an authorization header from the API's list (the signature is in the URL)
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'authorization') h[k] = v;
  const res = await fetchImpl(url, { method: 'PUT', redirect: 'error', headers: h, body, signal: AbortSignal.timeout(120_000) }).catch((e: unknown) => {
    throw new TransferError(`PUT failed: ${e instanceof Error ? e.message.slice(0, 100) : 'network'}`);
  });
  await res.arrayBuffer().catch(() => undefined);
  if (res.status === 403) throw new TransferError('upload URL refused (expired?)', 403, true);
  if (res.status < 200 || res.status >= 300) throw new TransferError(`PUT answered ${res.status}`, res.status);
  return (res.headers.get('etag') ?? '').replace(/"/g, '').toLowerCase() || null;
}

/** 3 retries with jitter: 1 s, 3 s, 9 s × [0.5, 1.5). */
export const putRetryMs = (n: number, rand: () => number = Math.random): number => Math.round(1000 * 3 ** n * (0.5 + rand()));
