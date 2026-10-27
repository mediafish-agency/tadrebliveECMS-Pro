/**
 * OWNER: S1 (storage + CDN). The `spaces` ObjectStore (object-store.ts): DigitalOcean Spaces over its S3 API, signed with
 * aws4fetch (SigV4; no SDK), `MEDIA_S3_{ENDPOINT,REGION,BUCKET,PREFIX,KEY,SECRET}`, path-style URLs
 * (`<endpoint>/<bucket>/<key>`). Every bucket key starts with `<MEDIA_S3_PREFIX>/` when a prefix is set (the media in a
 * folder of a shared bucket, e.g. `ecms/media/` beside the backups' encrypted names; docs/OPS.md §12.4), nothing when not:
 *   public  → bucket key `[<prefix>/]files/<key>`, `x-amz-acl: public-read`, Cache-Control PUBLIC_CACHE_CONTROL
 *             (immutable), served by the CDN at `MEDIA_CDN_BASE/files/<key>` (= @ecms/shared mediaHref of `/files/<key>`;
 *             the base carries the prefix's path: `https://<cdn host>/<prefix>`);
 *   private → bucket key `[<prefix>/]private/<key>`, `x-amz-acl: private` (the CDN and anonymous reads answer 403), read
 *             back only by the API with a signed request.
 * A store NEVER builds a request for a key outside its own prefix: every object URL, listing and DeleteObjects key goes
 * through `own()`, which refuses anything else (a key with `..`, an absolute one: assertObjectKey first).
 * Every PUT carries Content-MD5 (the bucket refuses a corrupted body) and its answer's ETag must be that MD5. At most
 * PUT_CONCURRENCY (4) uploads run at once in this process (the media services' writeMediaFiles, the CLIs); a failed
 * PUT throws (the media services answer 503 media_storage_unavailable, and write their rows only after the PUTs).
 * HEAD answers exists / size / ETag / Last-Modified; a positive answer is cached (an LRU: keys are content-addressed, an
 * object never changes meaning; a delete evicts it) — cms/center/snapshot.ts logoFileUrl asks once per process.
 * DELETE is best effort (a warning line, never thrown): a batched DeleteObjects (≤ 1000 keys a request), or one DELETE
 * per key when the endpoint does not answer a DeleteResult. `list()` pages ListObjectsV2 (the media CLIs); `deletePrefix()`
 * lists a prefix ending with `/` and deletes what it found, 1000 keys a request (a center's wipe, platform/wipe).
 *
 * Every request: a timeout (15 s; 30 s for a PUT), redirects refused (`redirect: manual`, a 3xx is an error), one retry
 * after a 5xx / 429 / network failure (every operation is idempotent: content-addressed keys). Errors name the
 * operation, the bucket key, the HTTP status and S3's error code — never a header, a signature or the secret.
 * Tested against test/fakes/fake-s3.ts (test/storage/**).
 *
 * Phase 9 «التعلّم» (L-A3; core/storage/learn-store.ts is the caller): the dedicated learning bucket is a SpacesStore
 * whose `storePrefix` is '' (its keys `src/…`, `doc/…`, `lrn/v/…` sit at the bucket's root), plus what the browser
 * uploads and the worker (P2) need — never through the API's memory:
 *   - presign(GET | PUT): SigV4 in the query (aws4fetch signQuery), `X-Amz-Expires` ≤ 7 days; a GET may carry
 *     `response-content-disposition` / `response-content-type`; a PUT returns the headers the uploader must send
 *     (signed ones such as x-amz-acl / cache-control, and content-type, which SigV4 leaves unsigned);
 *   - `signAll` (O1, p9-fix): EVERY header given is signed — aws4fetch's `allHeaders`, which lifts its default
 *     exclusion of content-length and content-type. A presigned PUT / UploadPart that names `content-length` then
 *     takes exactly that many bytes: the server builds the canonical request from the Content-Length it RECEIVED
 *     (Ceph RGW, under Spaces: rgw_auth_s3.cc get_v4_canonical_headers reads CONTENT_LENGTH; AWS S3 alike), so any
 *     other length — or none (chunked) — is 403 SignatureDoesNotMatch. The browser cannot set Content-Length itself:
 *     it sends the body's size, which is why the size is signed and never returned as a header to send;
 *   - multipart: CreateMultipartUpload, presigned UploadPart URLs, ListParts (paged, the truth at completion: the API
 *     never trusts the browser's list), CompleteMultipartUpload (an XML error inside a 200 is an error), Abort;
 *   - copy (O1): CopyObject inside the bucket (`x-amz-copy-source`, metadata copied, the ACL set) — a single PUT's
 *     staged object becomes the file's own key, which no URL ever names;
 *   - getRange: a ranged GET (the 64 KiB sniff at completion), 206 or a whole 200 cut to the range.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { AwsClient } from 'aws4fetch';
import { env, isMediaS3Prefix, type Env } from '../../config/env.js';
import { assertObjectKey, assertObjectPrefix, PUBLIC_CACHE_CONTROL, type MediaVisibility, type ObjectBody, type ObjectHead, type ObjectStore, type PutOptions } from './object-store.js';

/** The key prefix of each visibility below the store's root (the CDN serves `files/`; `private/` is never public). */
export const SPACES_PREFIX: Readonly<Record<MediaVisibility, string>> = { public: 'files/', private: 'private/' };
/** Uploads at once, per process (the plan's «≤ 4»: the 2 GB VPS, Spaces' per-bucket rate). */
export const PUT_CONCURRENCY = 4;

export interface SpacesConfig {
  /** `https://<region>.digitaloceanspaces.com` (no path) */
  endpoint: string;
  region: string;
  bucket: string;
  /** MEDIA_S3_PREFIX: the folder every key lives under (`ecms/media`; no leading or trailing slash); '' / absent = the root */
  prefix?: string;
  /**
   * Phase 9: this store's own key prefix INSTEAD of `<root>` + SPACES_PREFIX[visibility] — '' for the dedicated learning
   * bucket (LEARN_S3_*: its keys `src/…`, `doc/…`, `lrn/v/…` are at the bucket's root). Absent = the media layout.
   */
  storePrefix?: string;
  key: string;
  secret: string;
}

export interface SpacesTimeouts {
  /** HEAD / GET headers / DELETE / list (ms) */
  requestMs: number;
  /** PUT (ms) */
  putMs: number;
  /** the pause before the one retry (ms) */
  retryMs: number;
}
const DEFAULT_TIMEOUTS: SpacesTimeouts = { requestMs: 15_000, putMs: 30_000, retryMs: 250 };

/** HEAD's answer, with the object's Last-Modified (the media CLIs: how long the bucket has held it). */
export interface SpacesHead extends ObjectHead {
  lastModified: Date | null;
}

/** One object of a listing; `key` is relative to the store's prefix (`p/ab/…`, `t7/wa/…`). */
export interface ListedObject {
  key: string;
  bytes: number;
  /** hex MD5 (the ETag without quotes) */
  etag: string;
  lastModified: Date | null;
}

type Op = 'put' | 'get' | 'head' | 'delete' | 'list' | 'multipart' | 'copy';

/** One uploaded part of a multipart upload (ListParts): its number, size and ETag (hex MD5, unquoted). */
export interface SpacesPart {
  n: number;
  bytes: number;
  etag: string;
}

/** The longest a presigned URL may live (SigV4: 7 days). */
export const PRESIGN_MAX_SEC = 7 * 24 * 3600;

/** A failed bucket request: what, where, how — never a credential. */
export class SpacesError extends Error {
  constructor(readonly op: Op, readonly bucketKey: string, readonly status: number | null, readonly code: string) {
    super(`spaces ${op} ${bucketKey || '(bucket)'}: ${status === null ? code : `HTTP ${status}${code ? ` ${code}` : ''}`}`);
    this.name = 'SpacesError';
  }
}

/* ------------------------------------------------------------------ helpers */

/** At most `max` tasks at once (FIFO); a slot is handed straight to the next waiter. */
export class Limiter {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.max) this.active++;
    else await new Promise<void>((r) => this.waiting.push(r));
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

/** Run `fn` over `items`, at most `n` at once; the results in order; the first failure rejects (the others finish). */
export async function mapLimit<T, R>(items: readonly T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failure: { e: unknown } | null = null;
  const worker = async () => {
    while (next < items.length && !failure) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!, i);
      } catch (e) {
        failure ??= { e };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  if (failure) throw (failure as { e: unknown }).e;
  return out;
}

/** A small LRU of positive HEAD answers. */
class HeadCache {
  private readonly map = new Map<string, SpacesHead>();
  constructor(private readonly max: number) {}
  get(k: string): SpacesHead | undefined {
    const v = this.map.get(k);
    if (v) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: SpacesHead): void {
    this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
  delete(k: string): void {
    this.map.delete(k);
  }
}

const md5 = (b: Buffer, enc: 'hex' | 'base64') => createHash('md5').update(b).digest(enc);
const unquote = (etag: string | null) => (etag ? etag.replace(/^W\//, '').replace(/"/g, '').toLowerCase() : null);
const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => XML_ENTITIES[n]!);
const xmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' } as const)[c as '&']};`);
/** The first `<tag>…</tag>` of a (bounded) XML text. */
const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}>([^<]{0,2048})</${name}>`).exec(xml);
  return m ? unxml(m[1]!) : null;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Why a fetch failed, as a short word (a timeout, ECONNREFUSED …): never the request. */
function failureCode(e: unknown): string {
  if (e instanceof SpacesError) return e.code;
  const err = e as { name?: string; cause?: { code?: string; name?: string } };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timeout';
  return err?.cause?.code ?? err?.cause?.name ?? err?.name ?? 'network error';
}

/** MEDIA_S3_* (env.ts checks them at boot when MEDIA_STORAGE=spaces); a clear error that names keys, never values. */
export function spacesConfigFromEnv(
  e: Pick<Env, 'MEDIA_S3_ENDPOINT' | 'MEDIA_S3_REGION' | 'MEDIA_S3_BUCKET' | 'MEDIA_S3_PREFIX' | 'MEDIA_S3_KEY' | 'MEDIA_S3_SECRET'> = env(),
): SpacesConfig {
  const missing = (['MEDIA_S3_ENDPOINT', 'MEDIA_S3_REGION', 'MEDIA_S3_BUCKET', 'MEDIA_S3_KEY', 'MEDIA_S3_SECRET'] as const).filter((k) => !e[k]);
  if (missing.length) throw new Error(`the Spaces media store needs ${missing.join(', ')} (docs/OPS.md §12.4)`);
  return {
    endpoint: e.MEDIA_S3_ENDPOINT!, region: e.MEDIA_S3_REGION!, bucket: e.MEDIA_S3_BUCKET!, prefix: e.MEDIA_S3_PREFIX ?? '', key: e.MEDIA_S3_KEY!, secret: e.MEDIA_S3_SECRET!,
  };
}

/** The store root of a prefix: `ecms/media` → `ecms/media/`, '' → '' (the bucket's root). A bad prefix throws. */
export function spacesRoot(prefix: string | undefined): string {
  if (!prefix) return '';
  if (!isMediaS3Prefix(prefix)) throw new Error('spaces: MEDIA_S3_PREFIX is not a prefix (lowercase letters, digits, _ - and / between them)');
  return `${prefix}/`;
}

/* ------------------------------------------------------------------ the store */

/** Uploads of every SpacesStore of this process share the slots. */
const putSlots = new Limiter(PUT_CONCURRENCY);

export class SpacesStore implements ObjectStore {
  readonly kind = 'spaces' as const;
  /** the folder of the bucket this deployment's media live in: `<MEDIA_S3_PREFIX>/`, or '' (the bucket's root) */
  readonly root: string;
  /** this store's own key prefix: root + `files/` | `private/` — no request ever names a key outside it */
  readonly prefix: string;
  readonly bucket: string;
  /** the signer holds the key and the secret: never enumerable (no log line, inspection or JSON of a store shows them) */
  private declare readonly aws: AwsClient;
  private readonly base: string;
  private readonly heads = new HeadCache(2000);
  private readonly t: SpacesTimeouts;

  constructor(readonly visibility: MediaVisibility, cfg: SpacesConfig, timeouts: Partial<SpacesTimeouts> = {}) {
    this.root = spacesRoot(cfg.prefix);
    this.prefix = cfg.storePrefix !== undefined ? cfg.storePrefix : this.root + SPACES_PREFIX[visibility];
    this.bucket = cfg.bucket;
    // retries: 0 — aws4fetch would retry 10 times; this store retries once, itself, with a timeout per try
    Object.defineProperty(this, 'aws', {
      value: new AwsClient({ accessKeyId: cfg.key, secretAccessKey: cfg.secret, service: 's3', region: cfg.region, retries: 0 }), enumerable: false,
    });
    this.base = `${cfg.endpoint.replace(/\/+$/, '')}/${encodeURIComponent(cfg.bucket)}`;
    this.t = { ...DEFAULT_TIMEOUTS, ...timeouts };
  }

  /** The bucket key of a store key (checked: relative, no `..`; below this store's prefix). */
  bucketKey(key: string): string {
    assertObjectKey(key);
    return this.own(this.prefix + key);
  }

  /**
   * A bucket key this store may name in a request: below its own prefix (`[<MEDIA_S3_PREFIX>/]files/…` | `…private/…`),
   * with no `.` / `..` / empty segment. Anything else throws before a request exists (the shared bucket's other
   * objects — the backups — are never read, listed, written or deleted). `list` may name the prefix itself.
   */
  private own(bucketKey: string, o: { list?: boolean } = {}): string {
    const below = bucketKey.startsWith(this.prefix) ? bucketKey.slice(this.prefix.length) : null;
    const segments = below?.replace(/\/$/, '').split('/') ?? [];
    const ok = below !== null && !bucketKey.includes('\\') && (below === '' ? !!o.list : segments.every((s) => s !== '' && s !== '.' && s !== '..'));
    if (!ok) throw new Error('object store: outside the prefix');
    return bucketKey;
  }

  private url(bucketKey: string): string {
    return `${this.base}/${this.own(bucketKey).split('/').map(encodeURIComponent).join('/')}`;
  }

  /**
   * One signed request, timed out, no redirect followed; retried once after a 5xx / 429 / network failure. `ok` lists
   * the statuses the caller handles (anything else throws a SpacesError); `read` takes the answer apart within the same
   * timeout (`stream: true`: the timeout covers the headers only — the body is the caller's stream).
   */
  private async request<T>(
    op: Op, bucketKey: string, url: string, init: RequestInit, ok: readonly number[], read: (res: Response) => Promise<T>,
    o: { timeoutMs?: number; stream?: boolean } = {},
  ): Promise<T> {
    let last: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await sleep(this.t.retryMs);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(new DOMException('timed out', 'TimeoutError')), o.timeoutMs ?? this.t.requestMs);
      try {
        const res = await fetch(await this.aws.sign(url, { ...init, redirect: 'manual', signal: ctl.signal }));
        if (ok.includes(res.status)) {
          if (o.stream) clearTimeout(timer);
          return await read(res);
        }
        const redirect = res.status >= 300 && res.status < 400;
        const text = redirect ? '' : await res.text().catch(() => '');
        const err = new SpacesError(op, bucketKey, res.status, redirect ? 'redirect refused' : (tag(text.slice(0, 4096), 'Code') ?? ''));
        if (res.status < 500 && res.status !== 429) throw err;
        last = err;
      } catch (e) {
        if (e instanceof SpacesError && e.status !== null && e.status < 500 && e.status !== 429) throw e;
        last = e;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last instanceof SpacesError ? last : new SpacesError(op, bucketKey, null, failureCode(last));
  }

  async put(key: string, bytes: Buffer, opts: PutOptions): Promise<void> {
    const bk = this.bucketKey(key);
    const hex = md5(bytes, 'hex');
    const contentMd5 = opts.contentMd5 ?? Buffer.from(hex, 'hex').toString('base64');
    const headers: Record<string, string> = {
      'content-type': opts.contentType, 'content-md5': contentMd5, 'x-amz-acl': this.visibility === 'public' ? 'public-read' : 'private',
    };
    const cache = opts.cacheControl ?? (this.visibility === 'public' ? PUBLIC_CACHE_CONTROL : undefined);
    if (cache) headers['cache-control'] = cache;
    const etag = await putSlots.run(() => this.request('put', bk, this.url(bk), { method: 'PUT', headers, body: bytes }, [200], async (res) => {
      await res.body?.cancel().catch(() => undefined);
      return unquote(res.headers.get('etag'));
    }, { timeoutMs: this.t.putMs }));
    if (etag && etag !== hex) throw new SpacesError('put', bk, 200, 'ETag is not the MD5 of the bytes');
    this.heads.set(bk, { bytes: bytes.length, etag: hex, contentType: opts.contentType, lastModified: new Date() });
  }

  async get(key: string): Promise<Buffer | null> {
    const bk = this.bucketKey(key);
    return this.request('get', bk, this.url(bk), { method: 'GET' }, [200, 404], async (res) => {
      if (res.status === 200) return Buffer.from(await res.arrayBuffer());
      await res.body?.cancel().catch(() => undefined);
      return null;
    });
  }

  async open(key: string): Promise<ObjectBody | null> {
    const bk = this.bucketKey(key);
    return this.request('get', bk, this.url(bk), { method: 'GET' }, [200, 404], async (res) => {
      if (res.status !== 200 || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const len = res.headers.get('content-length');
      return { body: Readable.fromWeb(res.body as unknown as WebReadableStream), bytes: len !== null && /^\d+$/.test(len) ? Number(len) : null, contentType: res.headers.get('content-type') };
    }, { stream: true });
  }

  async head(key: string): Promise<SpacesHead | null> {
    const bk = this.bucketKey(key);
    const hit = this.heads.get(bk);
    if (hit) return hit;
    const h = await this.request('head', bk, this.url(bk), { method: 'HEAD' }, [200, 404], async (res): Promise<SpacesHead | null> => {
      if (res.status === 404) return null;
      const lm = res.headers.get('last-modified');
      return {
        bytes: Number(res.headers.get('content-length') ?? 0), etag: unquote(res.headers.get('etag')), contentType: res.headers.get('content-type'),
        lastModified: lm && !Number.isNaN(Date.parse(lm)) ? new Date(lm) : null,
      };
    });
    if (h) this.heads.set(bk, h);
    return h;
  }

  /** HEAD without the cache (the CLIs' checks). */
  async headFresh(key: string): Promise<SpacesHead | null> {
    this.heads.delete(this.bucketKey(key));
    return this.head(key);
  }

  async delete(keys: readonly string[]): Promise<void> {
    const list: string[] = [];
    for (const key of keys) {
      try {
        list.push(this.bucketKey(key));
      } catch (e) {
        this.warn(key, e);
      }
    }
    for (const bk of list) this.heads.delete(bk);
    if (list.length === 1) return this.deleteOne(list[0]!);
    for (let i = 0; i < list.length; i += 1000) {
      const batch = list.slice(i, i + 1000);
      const failed = await this.deleteBatch(batch);
      if (failed === null) await mapLimit(batch, PUT_CONCURRENCY, (bk) => this.deleteOne(bk));
      else for (const [bk, code] of failed) this.warn(bk.slice(this.prefix.length), new SpacesError('delete', bk, 200, code));
    }
  }

  /** One DELETE (a missing key is fine); a failure is a warning. */
  private async deleteOne(bk: string): Promise<void> {
    try {
      await this.request('delete', bk, this.url(bk), { method: 'DELETE' }, [200, 204, 404], async (res) => void (await res.body?.cancel().catch(() => undefined)));
    } catch (e) {
      this.warn(bk.slice(this.prefix.length), e);
    }
  }

  /**
   * DeleteObjects (Quiet): the keys it could not delete with their codes, or null when the endpoint did not answer a
   * DeleteResult (then the caller deletes them one by one).
   */
  private async deleteBatch(bks: readonly string[]): Promise<[string, string][] | null> {
    try {
      const body = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${bks.map((k) => `<Object><Key>${xmlEsc(this.own(k))}</Key></Object>`).join('')}</Delete>`);
      const xml = await this.request('delete', `${bks.length} keys`, `${this.base}?delete`, {
        method: 'POST', headers: { 'content-type': 'application/xml', 'content-md5': md5(body, 'base64') }, body,
      }, [200], (res) => res.text());
      if (!/<DeleteResult[\s>]/.test(xml.slice(0, 512))) return null;
      return [...xml.matchAll(/<Error>([\s\S]{0,4096}?)<\/Error>/g)].map((m) => [tag(m[1]!, 'Key') ?? '', tag(m[1]!, 'Code') ?? 'error'] as [string, string]);
    } catch {
      return null;
    }
  }

  private warn(key: string, e: unknown): void {
    console.warn(JSON.stringify({ level: 'warn', msg: 'object not removed', store: `spaces:${this.visibility}`, key, err: e instanceof Error ? e.message : String(e) }));
  }

  /* ---------------------------------------------------------------- Phase 9: presign, multipart, ranged GET */

  /**
   * A presigned URL for `key` (no request is made): SigV4 in the query string, valid `ttlSec` (1 s … 7 days). `query`
   * joins the signed query (`response-content-disposition`, `partNumber` + `uploadId`); `headers` are signed too
   * (x-amz-acl, cache-control …) except content-type and content-length, which aws4fetch leaves unsigned — unless
   * `signAll` (O1): then every header given is signed, content-length and content-type included (the header above).
   * The uploader sends them as given (content-length is the body's own size: never a header to set).
   */
  async presign(
    method: 'GET' | 'PUT', key: string, ttlSec: number, o: { query?: Record<string, string>; headers?: Record<string, string>; signAll?: boolean } = {},
  ): Promise<{ url: string; headers: Record<string, string> }> {
    const bk = this.bucketKey(key);
    const u = new URL(this.url(bk));
    u.searchParams.set('X-Amz-Expires', String(Math.max(1, Math.min(PRESIGN_MAX_SEC, Math.floor(ttlSec)))));
    for (const [k, v] of Object.entries(o.query ?? {})) u.searchParams.set(k, v);
    const headers = { ...(o.headers ?? {}) };
    const signed = await this.aws.sign(u.toString(), { method, headers, aws: { signQuery: true, ...(o.signAll ? { allHeaders: true } : {}) } });
    return { url: signed.url, headers };
  }

  /** CreateMultipartUpload → the upload id (the object's content type, ACL and cache control are set here). */
  async createMultipart(key: string, o: { contentType: string; acl?: 'private' | 'public-read'; cacheControl?: string }): Promise<string> {
    const bk = this.bucketKey(key);
    const headers: Record<string, string> = { 'content-type': o.contentType, 'x-amz-acl': o.acl ?? (this.visibility === 'public' ? 'public-read' : 'private') };
    if (o.cacheControl) headers['cache-control'] = o.cacheControl;
    const xml = await this.request('multipart', bk, `${this.url(bk)}?uploads`, { method: 'POST', headers }, [200], (res) => res.text());
    const id = tag(xml.slice(0, 8192), 'UploadId');
    if (!id) throw new SpacesError('multipart', bk, 200, 'no UploadId');
    return id;
  }

  /**
   * A presigned UploadPart URL (part `n`, 1 … 10 000); with `bytes`, its Content-Length is signed (O1): the part takes
   * exactly that many bytes, so no part URL can park a bigger part in the bucket before the completion's checks.
   */
  async presignPart(key: string, uploadId: string, n: number, ttlSec: number, bytes?: number): Promise<string> {
    if (!Number.isInteger(n) || n < 1 || n > 10_000) throw new Error('spaces: bad part number');
    if (bytes !== undefined && (!Number.isSafeInteger(bytes) || bytes < 0)) throw new Error('spaces: bad part size');
    const sized = bytes === undefined ? {} : { headers: { 'content-length': String(bytes) }, signAll: true };
    return (await this.presign('PUT', key, ttlSec, { query: { partNumber: String(n), uploadId }, ...sized })).url;
  }

  /** ListParts (every page) → the uploaded parts in order; null when the upload does not exist (aborted, completed). */
  async listParts(key: string, uploadId: string): Promise<SpacesPart[] | null> {
    const bk = this.bucketKey(key);
    const out: SpacesPart[] = [];
    let marker: string | null = null;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ uploadId, 'max-parts': '1000' });
      if (marker) q.set('part-number-marker', marker);
      const xml = await this.request('multipart', bk, `${this.url(bk)}?${q.toString()}`, { method: 'GET' }, [200, 404], async (res) => (res.status === 404 ? null : res.text()));
      if (xml === null) return null;
      for (const m of xml.matchAll(/<Part>([\s\S]{0,1024}?)<\/Part>/g)) {
        const n = Number(tag(m[1]!, 'PartNumber'));
        const bytes = Number(tag(m[1]!, 'Size'));
        const etag = unquote(tag(m[1]!, 'ETag'));
        if (Number.isInteger(n) && n > 0 && Number.isFinite(bytes) && etag) out.push({ n, bytes, etag });
      }
      marker = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextPartNumberMarker') : null;
      if (!marker) break;
    }
    return out.sort((a, b) => a.n - b.n);
  }

  /** CompleteMultipartUpload with the parts in order (their ETags from ListParts); an `<Error>` inside a 200 throws. */
  async completeMultipart(key: string, uploadId: string, parts: readonly Pick<SpacesPart, 'n' | 'etag'>[]): Promise<void> {
    const bk = this.bucketKey(key);
    const body = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>"${xmlEsc(p.etag)}"</ETag></Part>`).join('')}</CompleteMultipartUpload>`);
    const xml = await this.request('multipart', bk, `${this.url(bk)}?${new URLSearchParams({ uploadId }).toString()}`, {
      method: 'POST', headers: { 'content-type': 'application/xml' }, body,
    }, [200], (res) => res.text());
    if (/<Error[\s>]/.test(xml.slice(0, 1024))) throw new SpacesError('multipart', bk, 200, tag(xml.slice(0, 4096), 'Code') ?? 'error');
    this.heads.delete(bk);
  }

  /**
   * CopyObject `srcKey` → `dstKey` inside this bucket (O1): server side, the metadata (content type) copied, the ACL set
   * (`acl`, else the store's). 'missing' when the source is not there (S3's 404 NoSuchKey); an `<Error>` inside a 200
   * (S3 may answer a copy that failed late that way) throws.
   */
  async copy(srcKey: string, dstKey: string, o: { acl?: 'private' | 'public-read' } = {}): Promise<'copied' | 'missing'> {
    const src = this.bucketKey(srcKey);
    const dst = this.bucketKey(dstKey);
    const headers = {
      'x-amz-copy-source': `/${encodeURIComponent(this.bucket)}/${src.split('/').map(encodeURIComponent).join('/')}`,
      'x-amz-metadata-directive': 'COPY',
      'x-amz-acl': o.acl ?? (this.visibility === 'public' ? 'public-read' : 'private'),
    };
    const xml = await this.request('copy', dst, this.url(dst), { method: 'PUT', headers }, [200, 404], async (res) => {
      const text = (await res.text()).slice(0, 4096);
      if (res.status === 200) return text;
      if (tag(text, 'Code') === 'NoSuchKey') return null;
      throw new SpacesError('copy', dst, 404, tag(text, 'Code') ?? '');
    }, { timeoutMs: this.t.putMs });
    if (xml === null) return 'missing';
    if (/<Error[\s>]/.test(xml.slice(0, 1024))) throw new SpacesError('copy', dst, 200, tag(xml, 'Code') ?? 'error');
    this.heads.delete(dst);
    return 'copied';
  }

  /** AbortMultipartUpload (a missing upload is fine). */
  async abortMultipart(key: string, uploadId: string): Promise<void> {
    const bk = this.bucketKey(key);
    await this.request('multipart', bk, `${this.url(bk)}?${new URLSearchParams({ uploadId }).toString()}`, { method: 'DELETE' }, [200, 204, 404],
      async (res) => void (await res.body?.cancel().catch(() => undefined)));
  }

  /** `length` bytes from `start` (a ranged GET; a server answering the whole object is cut to the range); null = no object. */
  async getRange(key: string, start: number, length: number): Promise<Buffer | null> {
    const bk = this.bucketKey(key);
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(length) || length < 1) throw new Error('spaces: bad range');
    return this.request('get', bk, this.url(bk), { method: 'GET', headers: { range: `bytes=${start}-${start + length - 1}` } }, [200, 206, 404, 416], async (res) => {
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      if (res.status === 416) {
        await res.body?.cancel().catch(() => undefined);
        return Buffer.alloc(0);
      }
      const b = Buffer.from(await res.arrayBuffer());
      return res.status === 200 ? b.subarray(start, start + length) : b.subarray(0, length);
    });
  }

  /** Every object below `prefix` (a folder: it ends with `/`), deleted; how many there were (best effort, like delete). */
  async deletePrefix(prefix: string): Promise<number> {
    assertObjectPrefix(prefix);
    const keys: string[] = [];
    for await (const o of this.list(prefix)) keys.push(o.key);
    for (let i = 0; i < keys.length; i += 1000) await this.delete(keys.slice(i, i + 1000));
    return keys.length;
  }

  /** Every object below `prefix` (relative to the store's own prefix), in key order, 1000 a page; never outside it. */
  async *list(prefix = ''): AsyncGenerator<ListedObject> {
    if (prefix) assertObjectKey(prefix.replace(/\/$/, ''));
    const below = this.own(this.prefix + prefix, { list: true });
    let token: string | null = null;
    do {
      const q = new URLSearchParams({ 'list-type': '2', prefix: below, 'max-keys': '1000' });
      if (token) q.set('continuation-token', token);
      const xml = await this.request('list', below, `${this.base}?${q.toString()}`, { method: 'GET' }, [200], (res) => res.text());
      for (const m of xml.matchAll(/<Contents>([\s\S]{0,8192}?)<\/Contents>/g)) {
        const k = tag(m[1]!, 'Key');
        if (!k || !k.startsWith(this.prefix)) continue;
        const lm = tag(m[1]!, 'LastModified');
        yield {
          key: k.slice(this.prefix.length), bytes: Number(tag(m[1]!, 'Size') ?? 0), etag: unquote(tag(m[1]!, 'ETag')) ?? '',
          lastModified: lm && !Number.isNaN(Date.parse(lm)) ? new Date(lm) : null,
        };
      }
      token = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : null;
    } while (token);
  }
}

/** The store object-store.ts picks for MEDIA_STORAGE=spaces. */
export function createSpacesStore(visibility: MediaVisibility): ObjectStore {
  return new SpacesStore(visibility, spacesConfigFromEnv());
}
