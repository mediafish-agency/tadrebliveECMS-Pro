/**
 * LEARNING_STORE (Phase 9 «التعلّم», L-A3; learning/contracts.ts LearningStore; docs/PHASE9-LMS-PLAN.md §5.2, D8, D9):
 * where the learning files that are NOT public images live — PDFs (`doc/t<tenantId>/<mediaId>/<uuid>.pdf`), video sources
 * (`src/t<tenantId>/<mediaId>/<uuid>`, P2) and P2's encrypted segments (`lrn/v/<32 hex>/…`). The browser uploads and
 * downloads them with short-lived URLs; the bytes never pass through the API's memory (F8).
 *
 *   - LEARN_S3_{ENDPOINT,REGION,BUCKET,KEY,SECRET} set → the DEDICATED learning bucket (never the media / backups bucket:
 *     config/env.ts refuses that): a SpacesStore with no key prefix (spaces-store.ts `storePrefix: ''`), private objects,
 *     presigned PUT / UploadPart / GET (SigV4 in the query; aws4fetch), ListParts as the truth at completion.
 *   - otherwise → THE DISK (MEDIA_STORAGE=local in development, and the R2 pilot before the bucket exists): the files under
 *     `<private media root>/learning/<key>` (PRIVATE_MEDIA_DIR, else DATA_DIR/private-media — never under FILES_DIR, so
 *     Caddy never serves them), and the "presigned" URLs are the API's own `GET|PUT /api/public/learn-files/<token>`
 *     (learning/media/local-files.controller.ts): `<token>` = base64url(JSON {v, t: tenant, k: key, m: method, e: expiry,
 *     u?: upload id, n?: part, b?: max bytes, c?: content type, d?: disposition}) + '.' + base64url(HMAC-SHA256(K, that)
 *     [0..20]), K = HKDF(ECMS_SECRET_KEY, 'ecms:lrn-local-files') — or a random key of this process when ECMS_SECRET_KEY
 *     is unset (development: links then die with the process). The route checks the MAC (constant time), the expiry,
 *     the method, the center of the host (`t`) and that the key is that center's; a PUT is cut at `b` bytes. Multipart
 *     on disk: parts under `<root>/.mpu/<uploadId>/<n>`, ListParts reads them, completion concatenates in order.
 * Nothing here is ever logged with a URL (a presigned URL is a credential for its life).
 *
 * O1 (p9-fix; docs/CONTRACTS.md «Phase 9 — fixes»): a presigned URL cannot be revoked before it expires, so no URL the
 * browser holds may name an object the API has checked:
 *   - a single PUT goes to the file's STAGING key `up/<key>` (stagingKeyOf), its Content-Length and Content-Type signed
 *     (the bucket refuses any other size: spaces-store.ts `signAll`; the disk cuts at the token's byte cap), for
 *     LRN_UPLOAD_LIMITS.singlePutTtlSec; the completion PROMOTES it — CopyObject to `<key>` then a delete of `up/<key>`
 *     on the bucket, a rename on the disk — and checks the promoted object. A late PUT with the same URL can only write
 *     `up/<key>` again: the bucket's copy of the file never changes, the stray object is exactly the declared size,
 *     deleted after the URL's life (media.service.ts) and by the bucket's lifecycle (`up/`: 1 day); the disk's route
 *     refuses it outright (no upload in progress holds that key);
 *   - multipart: the parts' sizes are signed too, and a part URL after CompleteMultipartUpload (or Abort) is S3's 404
 *     NoSuchUpload — it can never touch the completed object (ListParts' ETags pin the completion: a part re-uploaded
 *     after the check fails it with InvalidPart).
 */
import { createHash, createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../../config/env.js';
import type { LearningStore } from '../../learning/contracts.js';
import { assertObjectKey, localPrivateRoot, walkFiles } from './object-store.js';
import { SpacesStore, type SpacesConfig } from './spaces-store.js';

export type LearnStoreKind = 'spaces' | 'local';

/** One uploaded part (ListParts): number, bytes, ETag (hex MD5). */
export interface LearnPart {
  n: number;
  bytes: number;
  etag: string;
}

/** The contract (LearningStore) plus what uploads need (multipart, the completion's ranged sniff). */
export interface LearnObjectStore extends LearningStore {
  readonly kind: LearnStoreKind;
  /** CreateMultipartUpload → the upload id */
  createMultipart(key: string, contentType: string): Promise<string>;
  /** a short-lived URL for part `n` of an upload; `bytes`: the part's exact size (signed on the bucket, the cap on disk) */
  presignPart(key: string, uploadId: string, n: number, ttlSec: number, bytes?: number): Promise<string>;
  /** the uploaded parts in order (the truth at completion); null = no such upload */
  listParts(key: string, uploadId: string): Promise<LearnPart[] | null>;
  completeMultipart(key: string, uploadId: string, parts: readonly LearnPart[]): Promise<void>;
  /** a missing upload is fine */
  abortMultipart(key: string, uploadId: string): Promise<void>;
  /** `length` bytes from `start`; null = no object */
  getRange(key: string, start: number, length: number): Promise<Buffer | null>;
  /**
   * O1: the staged object `staged` becomes `key` (the bucket: CopyObject, then the staged object deleted; the disk: a
   * rename), replacing `key`. false = nothing staged (never uploaded, or promoted already).
   */
  promote(staged: string, key: string): Promise<boolean>;
  /**
   * A center's wipe (platform/wipe/storage-purge.ts): every object below a center's folder — `doc/t<id>/`, `src/t<id>/`
   * or their staging `up/doc/t<id>/`, `up/src/t<id>/` (assertLearnPrefix) — listed, or deleted (how many there were).
   */
  list(prefix: string): AsyncIterable<{ key: string }>;
  deletePrefix(prefix: string): Promise<number>;
}

/** A center's learning folder (`[up/]doc|src/t<id>/`): the only prefixes list / deletePrefix take. */
const LEARN_CENTER_PREFIX_RE = /^(?:up\/)?(?:src|doc)\/t[1-9][0-9]{0,9}\/$/;

export function assertLearnPrefix(prefix: string): void {
  if (!LEARN_CENTER_PREFIX_RE.test(prefix)) throw new Error('learning store: not a center folder');
}

/** The learning bucket's top-level folders (a key outside them is refused); `up/` holds only staged src / doc files. */
const LEARN_KEY_RE = /^(?:(?:up\/)?(?:src|doc)|lrn)\/[A-Za-z0-9_.\-/]{1,400}$/;

export function assertLearnKey(key: string): void {
  assertObjectKey(key);
  if (!LEARN_KEY_RE.test(key)) throw new Error('learning store: bad key');
}

/** The center a `src/t<id>/…` / `doc/t<id>/…` key (or its staging key `up/…`) belongs to (null for other keys). */
export function learnKeyTenant(key: string): number | null {
  const m = /^(?:up\/)?(?:src|doc)\/t([1-9][0-9]{0,9})\//.exec(key);
  return m ? Number(m[1]) : null;
}

/** O1: the staging prefix of single PUTs (the bucket's lifecycle expires it after a day: scripts/ops/learning-bucket.mjs). */
export const LEARN_STAGING_PREFIX = 'up/';

/** O1: the key a single PUT's URL names for the file `key` (`src/…` / `doc/…`): `up/<key>`. */
export function stagingKeyOf(key: string): string {
  assertLearnKey(key);
  if (key.startsWith(LEARN_STAGING_PREFIX) || learnKeyTenant(key) === null) throw new Error('learning store: no staging key for this key');
  return LEARN_STAGING_PREFIX + key;
}

/** O1: the file a staging key stands for (`up/<key>` → `<key>`), or null for any other key. */
export function stagedTarget(key: string): string | null {
  return key.startsWith(LEARN_STAGING_PREFIX) && learnKeyTenant(key) !== null ? key.slice(LEARN_STAGING_PREFIX.length) : null;
}

/* ------------------------------------------------------------------ the bucket */

/** LEARN_S3_* when all five are set (env.ts refuses a partial set), else null. */
export function learnBucketConfig(): SpacesConfig | null {
  const e = env();
  if (!e.LEARN_S3_ENDPOINT || !e.LEARN_S3_REGION || !e.LEARN_S3_BUCKET || !e.LEARN_S3_KEY || !e.LEARN_S3_SECRET) return null;
  return { endpoint: e.LEARN_S3_ENDPOINT, region: e.LEARN_S3_REGION, bucket: e.LEARN_S3_BUCKET, key: e.LEARN_S3_KEY, secret: e.LEARN_S3_SECRET, prefix: '', storePrefix: '' };
}

export class SpacesLearnStore implements LearnObjectStore {
  readonly kind = 'spaces' as const;
  private readonly s: SpacesStore;

  constructor(cfg: SpacesConfig) {
    this.s = new SpacesStore('private', { ...cfg, prefix: '', storePrefix: '' });
  }

  async presignGet(key: string, ttlSec: number, opts: { disposition?: string; contentType?: string } = {}): Promise<string> {
    assertLearnKey(key);
    const query: Record<string, string> = {};
    if (opts.disposition) query['response-content-disposition'] = opts.disposition;
    if (opts.contentType) query['response-content-type'] = opts.contentType;
    return (await this.s.presign('GET', key, ttlSec, { query })).url;
  }

  /**
   * Every header the uploader sends is signed (O1): content-type, x-amz-acl / cache-control when given — and, with
   * `bytes`, the Content-Length (the browser sends the body's size; any other size is 403 at the bucket). The answer's
   * headers are the ones to SET (never content-length: the browser computes it).
   */
  async presignPut(key: string, ttlSec: number, opts: { contentType: string; bytes?: number; acl?: 'private' | 'public-read'; cacheControl?: string }): Promise<{ url: string; headers: Record<string, string> }> {
    assertLearnKey(key);
    // private is the bucket's default ACL (no header to send)
    const headers: Record<string, string> = { 'content-type': opts.contentType };
    if (opts.acl === 'public-read') headers['x-amz-acl'] = 'public-read';
    if (opts.cacheControl) headers['cache-control'] = opts.cacheControl;
    if (opts.bytes !== undefined && (!Number.isSafeInteger(opts.bytes) || opts.bytes < 0)) throw new Error('learning store: bad size');
    const sized = opts.bytes === undefined ? headers : { ...headers, 'content-length': String(opts.bytes) };
    const signed = await this.s.presign('PUT', key, ttlSec, { headers: sized, signAll: true });
    return { url: signed.url, headers };
  }

  async head(key: string): Promise<{ bytes: number; etag: string | null; contentType: string | null } | null> {
    assertLearnKey(key);
    const h = await this.s.headFresh(key);
    return h ? { bytes: h.bytes, etag: h.etag, contentType: h.contentType } : null;
  }

  async delete(key: string): Promise<void> {
    assertLearnKey(key);
    await this.s.delete([key]);
  }

  createMultipart(key: string, contentType: string): Promise<string> {
    assertLearnKey(key);
    return this.s.createMultipart(key, { contentType, acl: 'private' });
  }

  presignPart(key: string, uploadId: string, n: number, ttlSec: number, bytes?: number): Promise<string> {
    assertLearnKey(key);
    return this.s.presignPart(key, uploadId, n, ttlSec, bytes);
  }

  async promote(staged: string, key: string): Promise<boolean> {
    assertLearnKey(staged);
    assertLearnKey(key);
    if ((await this.s.copy(staged, key, { acl: 'private' })) === 'missing') return false;
    await this.s.delete([staged]);
    return true;
  }

  listParts(key: string, uploadId: string): Promise<LearnPart[] | null> {
    assertLearnKey(key);
    return this.s.listParts(key, uploadId);
  }

  completeMultipart(key: string, uploadId: string, parts: readonly LearnPart[]): Promise<void> {
    assertLearnKey(key);
    return this.s.completeMultipart(key, uploadId, parts);
  }

  abortMultipart(key: string, uploadId: string): Promise<void> {
    assertLearnKey(key);
    return this.s.abortMultipart(key, uploadId);
  }

  getRange(key: string, start: number, length: number): Promise<Buffer | null> {
    assertLearnKey(key);
    return this.s.getRange(key, start, length);
  }

  list(prefix: string): AsyncIterable<{ key: string }> {
    assertLearnPrefix(prefix);
    return this.s.list(prefix);
  }

  deletePrefix(prefix: string): Promise<number> {
    assertLearnPrefix(prefix);
    return this.s.deletePrefix(prefix);
  }
}

/* ------------------------------------------------------------------ the disk + local URLs */

/** The local route's path (learning/media/local-files.controller.ts). */
export const LOCAL_LEARN_FILES_PATH = '/api/public/learn-files';

export interface LocalFileToken {
  v: 1;
  /** the center */
  t: number;
  /** the object key */
  k: string;
  m: 'GET' | 'PUT';
  /** expiry, epoch seconds */
  e: number;
  /** a multipart upload's id and part number */
  u?: string;
  n?: number;
  /** a PUT's byte cap */
  b?: number;
  /** content type (PUT: expected; GET: served) */
  c?: string;
  /** GET: Content-Disposition */
  d?: string;
}

let processKey: Buffer | null = null;
function macKey(): Buffer {
  const secret = env().ECMS_SECRET_KEY;
  if (secret) return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'base64'), Buffer.alloc(0), Buffer.from('ecms:lrn-local-files', 'utf8'), 32));
  processKey ??= randomBytes(32);
  return processKey;
}
const mac = (payload: string): Buffer => createHmac('sha256', macKey()).update(payload, 'utf8').digest().subarray(0, 20);

export function signLocalToken(t: Omit<LocalFileToken, 'v'>): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, ...t }), 'utf8').toString('base64url');
  return `${payload}.${mac(payload).toString('base64url')}`;
}

/** The token's claims when its MAC holds and it has not expired (else null). The caller checks method, center, key. */
export function verifyLocalToken(token: string, nowSec = Math.floor(Date.now() / 1000)): LocalFileToken | null {
  if (token.length > 4096) return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;
  const want = mac(payload);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const t = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as LocalFileToken;
    if (t.v !== 1 || typeof t.k !== 'string' || typeof t.t !== 'number' || typeof t.e !== 'number' || (t.m !== 'GET' && t.m !== 'PUT')) return null;
    if (t.e < nowSec) return null;
    assertLearnKey(t.k);
    return t;
  } catch {
    return null;
  }
}

const UPLOAD_ID_RE = /^[0-9a-f-]{36}$/;
const md5File = async (path: string): Promise<string> => {
  const h = createHash('md5');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
};

export class LocalLearnStore implements LearnObjectStore {
  readonly kind = 'local' as const;

  constructor(private readonly rootDir: () => string = () => join(localPrivateRoot(), 'learning')) {}

  root(): string {
    return resolve(this.rootDir());
  }

  /** The absolute path of a key (never outside the root). */
  path(key: string): string {
    assertLearnKey(key);
    const root = this.root();
    const abs = resolve(join(root, key));
    if (!abs.startsWith(root + sep)) throw new Error('learning store: outside the root');
    return abs;
  }

  private uploadDir(uploadId: string): string {
    if (!UPLOAD_ID_RE.test(uploadId)) throw new Error('learning store: bad upload id');
    return join(this.root(), '.mpu', uploadId);
  }

  partPath(uploadId: string, n: number): string {
    if (!Number.isInteger(n) || n < 1 || n > 10_000) throw new Error('learning store: bad part number');
    return join(this.uploadDir(uploadId), String(n));
  }

  private url(t: Omit<LocalFileToken, 'v' | 't' | 'e'>, ttlSec: number): string {
    const tenant = learnKeyTenant(t.k);
    if (tenant === null) throw new Error('learning store: the local store serves center files only');
    return `${LOCAL_LEARN_FILES_PATH}/${signLocalToken({ ...t, t: tenant, e: Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(ttlSec)) })}`;
  }

  async presignGet(key: string, ttlSec: number, opts: { disposition?: string; contentType?: string } = {}): Promise<string> {
    assertLearnKey(key);
    return this.url({ k: key, m: 'GET', ...(opts.contentType ? { c: opts.contentType } : {}), ...(opts.disposition ? { d: opts.disposition } : {}) }, ttlSec);
  }

  async presignPut(key: string, ttlSec: number, opts: { contentType: string; bytes?: number }): Promise<{ url: string; headers: Record<string, string> }> {
    assertLearnKey(key);
    return { url: this.url({ k: key, m: 'PUT', c: opts.contentType, ...(opts.bytes ? { b: opts.bytes } : {}) }, ttlSec), headers: { 'content-type': opts.contentType } };
  }

  async head(key: string): Promise<{ bytes: number; etag: string | null; contentType: string | null } | null> {
    try {
      const s = await stat(this.path(key));
      return s.isFile() ? { bytes: s.size, etag: null, contentType: null } : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async *list(prefix: string): AsyncGenerator<{ key: string }> {
    assertLearnPrefix(prefix);
    const root = this.root();
    for await (const abs of walkFiles(this.folder(prefix))) yield { key: relative(root, abs).split(sep).join('/') };
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertLearnPrefix(prefix);
    const dir = this.folder(prefix);
    let n = 0;
    for await (const _file of walkFiles(dir)) n++;
    await rm(dir, { recursive: true, force: true });
    return n;
  }

  /** The absolute directory of a center folder (never outside the root). */
  private folder(prefix: string): string {
    const root = this.root();
    const abs = resolve(join(root, prefix));
    if (!abs.startsWith(root + sep)) throw new Error('learning store: outside the root');
    return abs;
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    assertLearnKey(key);
    const uploadId = randomUUID();
    const dir = this.uploadDir(uploadId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, 'meta.json'), JSON.stringify({ key, contentType }), { mode: 0o600 });
    return uploadId;
  }

  async presignPart(key: string, uploadId: string, n: number, ttlSec: number, bytes?: number): Promise<string> {
    assertLearnKey(key);
    this.partPath(uploadId, n);
    return this.url({ k: key, m: 'PUT', u: uploadId, n, ...(bytes !== undefined ? { b: bytes } : {}) }, ttlSec);
  }

  /** O1: a rename (atomic on one file system) of the staged file onto the file's own path; false = nothing staged. */
  async promote(staged: string, key: string): Promise<boolean> {
    const from = this.path(staged);
    const to = this.path(key);
    await mkdir(dirname(to), { recursive: true, mode: 0o700 });
    try {
      await rename(from, to);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }

  private async uploadKey(uploadId: string): Promise<string | null> {
    try {
      return (JSON.parse(await readFile(join(this.uploadDir(uploadId), 'meta.json'), 'utf8')) as { key: string }).key;
    } catch {
      return null;
    }
  }

  async listParts(key: string, uploadId: string): Promise<LearnPart[] | null> {
    if ((await this.uploadKey(uploadId)) !== key) return null;
    const dir = this.uploadDir(uploadId);
    const out: LearnPart[] = [];
    for (const name of await readdir(dir)) {
      if (!/^[1-9][0-9]{0,4}$/.test(name)) continue;
      const p = join(dir, name);
      const s = await stat(p);
      out.push({ n: Number(name), bytes: s.size, etag: await md5File(p) });
    }
    return out.sort((a, b) => a.n - b.n);
  }

  async completeMultipart(key: string, uploadId: string, parts: readonly LearnPart[]): Promise<void> {
    if ((await this.uploadKey(uploadId)) !== key) throw new Error('learning store: no such upload');
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    const out = await open(tmp, 'wx', 0o600);
    try {
      for (const p of parts) {
        const fh = await open(this.partPath(uploadId, p.n), 'r');
        try {
          for await (const chunk of fh.createReadStream({ autoClose: false })) await out.write(chunk as Buffer);
        } finally {
          await fh.close();
        }
      }
    } catch (e) {
      await out.close().catch(() => undefined);
      await rm(tmp, { force: true });
      throw e;
    }
    await out.close();
    await rename(tmp, target);
    await rm(this.uploadDir(uploadId), { recursive: true, force: true });
  }

  async abortMultipart(_key: string, uploadId: string): Promise<void> {
    await rm(this.uploadDir(uploadId), { recursive: true, force: true });
  }

  async getRange(key: string, start: number, length: number): Promise<Buffer | null> {
    let fh;
    try {
      fh = await open(this.path(key), 'r');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, start);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  /**
   * Write a token's PUT body (the local route): to the key, or to the part of an upload, through a temp file renamed
   * into place; more than `cap` bytes → 'too_large' (nothing kept).
   */
  async writeFromStream(t: LocalFileToken, body: Readable, cap: number): Promise<'ok' | 'too_large' | 'no_upload'> {
    let target: string;
    if (t.u !== undefined) {
      if ((await this.uploadKey(t.u)) !== t.k || t.n === undefined) return 'no_upload';
      target = this.partPath(t.u, t.n);
    } else {
      target = this.path(t.k);
    }
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    let seen = 0;
    let over = false;
    const ws = createWriteStream(tmp, { flags: 'wx', mode: 0o600 });
    try {
      await pipeline(body, async function* (src: AsyncIterable<Buffer>) {
        for await (const chunk of src) {
          seen += chunk.length;
          if (seen > cap) {
            over = true;
            throw new Error('too large');
          }
          yield chunk;
        }
      }, ws);
    } catch (e) {
      await rm(tmp, { force: true });
      if (over) return 'too_large';
      throw e;
    }
    await rename(tmp, target);
    return 'ok';
  }

  /** A readable of the file (the local route's GET); null = missing. */
  async openRead(key: string): Promise<{ stream: Readable; bytes: number } | null> {
    const h = await this.head(key);
    return h ? { stream: createReadStream(this.path(key)), bytes: h.bytes } : null;
  }
}

/* ------------------------------------------------------------------ the accessor */

let current: LearnObjectStore | null = null;
let override: LearnObjectStore | null = null;

/** The learning store of this process: the bucket when LEARN_S3_* are set, else the disk. */
export function learnStore(): LearnObjectStore {
  if (override) return override;
  if (!current) {
    const cfg = learnBucketConfig();
    current = cfg ? new SpacesLearnStore(cfg) : new LocalLearnStore();
  }
  return current;
}

/** Tests only: a store of their own (null = the env's again). */
export function setLearnStoreForTests(s: LearnObjectStore | null): void {
  override = s;
  current = null;
}

/** The contract's LEARNING_STORE value: always the current store (tests may swap it after the module was built). */
export const learningStoreProxy: LearningStore = {
  presignGet: (key, ttlSec, opts) => learnStore().presignGet(key, ttlSec, opts),
  presignPut: (key, ttlSec, opts) => learnStore().presignPut(key, ttlSec, opts),
  head: (key) => learnStore().head(key),
  delete: (key) => learnStore().delete(key),
};
