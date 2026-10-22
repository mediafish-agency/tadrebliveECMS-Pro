/**
 * A stateful stand-in for DigitalOcean Spaces (the S3 API subset S1's SpacesStore and cli/media-{migrate,check}.ts use)
 * and for its CDN, for tests and e2e (Phase 5, wa-0). Self-contained (node: built-ins only), so Node 22 runs it directly:
 *
 *   node apps/api/test/fakes/fake-s3.ts --port 3561 --cdn-port 3562
 *   API: MEDIA_STORAGE=spaces MEDIA_S3_ENDPOINT=http://127.0.0.1:3561 MEDIA_S3_REGION=fra1 MEDIA_S3_BUCKET=ecms-media
 *        MEDIA_S3_KEY=FAKEKEY MEDIA_S3_SECRET=fakesecret MEDIA_CDN_BASE=http://127.0.0.1:3562
 *
 * THE S3 PORT (path-style `/<bucket>/<key>`; also virtual-hosted `<bucket>.<host>/<key>`):
 *  - every request is checked as AWS Signature V4 (`Authorization: AWS4-HMAC-SHA256 Credential=<key>/<date>/<region>/s3/
 *    aws4_request, SignedHeaders=…, Signature=…`, the canonical request exactly as aws4fetch builds it: the path decoded
 *    then encoded once (RFC 3986), the query sorted, `x-amz-content-sha256` — `UNSIGNED-PAYLOAD` or the body's hash, which
 *    is then checked —, `x-amz-date` within ±15 minutes): a bad key → 403 InvalidAccessKeyId, a bad signature → 403
 *    SignatureDoesNotMatch. An ANONYMOUS GET / HEAD of a `public-read` object is served (Spaces does), of a private one 403
 *    AccessDenied; an anonymous list or write 403 AccessDenied («Restrict File Listing»);
 *  - PUT `<key>` (x-amz-acl `public-read` | `private` (default), Content-Type, Cache-Control, Content-MD5 → 400 BadDigest
 *    when it does not match) → 200, ETag `"<md5 hex>"`; GET / HEAD → the bytes with ETag, Content-Type, Cache-Control,
 *    Content-Length, Last-Modified; 404 NoSuchKey; DELETE → 204 (a missing key too); GET `?list-type=2&prefix=&
 *    continuation-token=&max-keys=` → ListObjectsV2 XML (keys in order, ≤ max-keys (1000), NextContinuationToken);
 *    an unknown bucket → 404 NoSuchBucket. Errors are S3's XML (`<Error><Code>…</Code><Message>…</Message></Error>`).
 * THE CDN PORT (`<cdn origin>/<key>`, like `<bucket>.<region>.cdn.digitaloceanspaces.com/<key>`): GET / HEAD of a
 *    `public-read` object → 200 with its headers; private → 403; missing → 404. No authentication, no listing.
 *
 * CONTROL API (JSON, on the S3 port):
 *   POST /__reset                 everything back to the start (objects, faults, calls; env kept)
 *   GET  /__objects[?prefix=]     [{key, acl, bytes, md5, contentType, cacheControl, lastModified}]
 *   GET  /__calls                 [{at, method, key, op, status, signed, prefix (a listing's)}] (no secret, no signature)
 *   POST /__faults {op?, kind, times?, delayMs?}  op: put | get | head | delete | list | cdn (default: any);
 *                                 kind: http500 (S3 InternalError) | http503 (SlowDown) | timeout (held, then the socket closed) |
 *                                 drop (the socket closed at once; `applied: true` stores a PUT first)
 *   GET|POST /__env {…}           FakeS3Env (bucket, region, key, secret: shown masked)
 *   GET  /__health                {ok: true}
 *   GET  /__uploads               [{uploadId, key, parts: [{n, bytes, md5}]}] (multipart uploads in progress; Phase 9)
 *
 * PHASE 9 «التعلّم» (L-A3, additive: everything above is unchanged):
 *  - PRESIGNED requests (SigV4 in the query, as aws4fetch `signQuery` builds them: X-Amz-Algorithm, -Credential, -Date,
 *    -Expires ≤ 7 days, -SignedHeaders, -Signature; the payload is UNSIGNED-PAYLOAD) are verified like header-signed ones;
 *    an expired URL → 403 AccessDenied, a tampered one → 403 SignatureDoesNotMatch. A presigned GET honours
 *    `response-content-disposition` / `response-content-type`;
 *  - MULTIPART: POST `<key>?uploads` → InitiateMultipartUploadResult; PUT `<key>?partNumber=&uploadId=` (Content-MD5
 *    checked) → ETag; GET `<key>?uploadId=` → ListPartsResult (paged: max-parts, part-number-marker); POST
 *    `<key>?uploadId=` + CompleteMultipartUpload → the object (ETag `"<md5 of the parts' md5s>-<n>"`; InvalidPart,
 *    InvalidPartOrder, EntityTooSmall below `minPartBytes` (5 MiB, settable) for every part but the last, NoSuchUpload);
 *    DELETE `<key>?uploadId=` → abort. Fault op `multipart`;
 *  - RANGES: GET with `Range: bytes=a-b` / `bytes=a-` → 206 + Content-Range (416 InvalidRange past the end).
 * PHASE 9b (video-core, additive): a request with an `Origin` gets the learning bucket's CORS answer (`*`; a preflight
 *    OPTIONS → 200 with GET / HEAD / PUT, the requested headers, max-age 3000), on both ports — browser uploads and
 *    hls.js's segment fetches in e2e.
 * O1 (p9-fix, additive):
 *  - COPY: PUT `<key>` with `x-amz-copy-source: /<bucket>/<key>` (URL-encoded) → CopyObjectResult (the source's bytes,
 *    md5 and content type — `x-amz-metadata-directive: REPLACE` takes the request's Content-Type —, the request's
 *    x-amz-acl, private by default); a missing source → 404 NoSuchKey, another bucket → 404 NoSuchBucket. Fault op `copy`;
 *  - a presigned request's SIGNED headers are compared with what it carries (content-length and content-type included,
 *    as the bucket does): a PUT of another size than its URL signed is 403 SignatureDoesNotMatch (nothing above changed:
 *    verifyPresigned always read every signed header from the request);
 *  - an UploadPart / ListParts / Complete on an upload that was completed or aborted is 404 NoSuchUpload (as above).
 */
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export interface FakeS3Env {
  bucket: string;
  region: string;
  key: string;
  secret: string;
}

export interface FakeS3Object {
  key: string;
  acl: 'public-read' | 'private';
  bytes: Buffer;
  md5: string;
  contentType: string;
  cacheControl: string | null;
  lastModified: Date;
}

export type FakeS3Op = 'put' | 'get' | 'head' | 'delete' | 'list' | 'cdn' | 'multipart' | 'copy';

/** A multipart upload in progress (Phase 9). */
export interface FakeS3Upload {
  uploadId: string;
  key: string;
  acl: 'public-read' | 'private';
  contentType: string;
  cacheControl: string | null;
  parts: Map<number, { bytes: Buffer; md5: string }>;
}
export interface FakeS3Fault {
  op?: FakeS3Op;
  kind: 'http500' | 'http503' | 'timeout' | 'drop';
  times?: number;
  delayMs?: number;
  /** drop after storing (a PUT that reached the bucket while the answer was lost) */
  applied?: boolean;
}

export interface FakeS3Call {
  at: string;
  method: string;
  key: string;
  op: FakeS3Op;
  status: number;
  signed: boolean;
  /** a listing's `prefix` parameter (op `list` only): what it asked to see */
  prefix?: string;
  /** signed in the query string (a presigned URL; Phase 9) */
  presigned?: boolean;
}

export const FAKE_S3_DEFAULT_ENV: FakeS3Env = { bucket: 'ecms-media', region: 'fra1', key: 'FAKEKEY00000000000000', secret: 'fakesecret0000000000000000000000000000000' };

const md5hex = (b: Buffer): string => createHash('md5').update(b).digest('hex');
const sha256hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const hmac = (key: Buffer | string, s: string): Buffer => createHmac('sha256', key).update(s, 'utf8').digest();
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** aws4fetch's encodeRfc3986: encodeURIComponent plus ! ' ( ) * */
const rfc3986 = (s: string) => s.replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export class FakeS3 {
  env: FakeS3Env = { ...FAKE_S3_DEFAULT_ENV };
  readonly objects = new Map<string, FakeS3Object>();
  faults: FakeS3Fault[] = [];
  calls: FakeS3Call[] = [];
  /** the clock SigV4 dates are compared with (tests may move it) */
  now: () => number = () => Date.now();
  /** multipart uploads in progress (Phase 9) */
  readonly uploads = new Map<string, FakeS3Upload>();
  /** S3's EntityTooSmall rule: every part but the last at least this (5 MiB; tests may lower it) */
  minPartBytes = 5 * 1024 * 1024;
  private uploadSeq = 0;

  reset(): void {
    this.objects.clear();
    this.faults = [];
    this.calls = [];
    this.uploads.clear();
  }

  newUploadId(): string {
    return `fake-mpu-${(++this.uploadSeq).toString(36)}-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16)}`;
  }

  uploadList(): { uploadId: string; key: string; parts: { n: number; bytes: number; md5: string }[] }[] {
    return [...this.uploads.values()].map((u) => ({
      uploadId: u.uploadId, key: u.key, parts: [...u.parts].sort(([a], [b]) => a - b).map(([n, p]) => ({ n, bytes: p.bytes.length, md5: p.md5 })),
    }));
  }

  /**
   * Check a PRESIGNED request (SigV4 in the query string, as aws4fetch `signQuery` signs it). Null when valid, else the
   * S3 error code (an expired URL is AccessDenied, as S3 answers).
   */
  verifyPresigned(method: string, rawPath: string, search: string, headers: IncomingMessage['headers']): string | null {
    const q = new URLSearchParams(search);
    if (q.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') return 'AccessDenied';
    const cred = /^([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request$/.exec(q.get('X-Amz-Credential') ?? '');
    const amzDate = q.get('X-Amz-Date') ?? '';
    const expires = Number(q.get('X-Amz-Expires') ?? 'x');
    const signedHeaders = q.get('X-Amz-SignedHeaders') ?? '';
    const signature = q.get('X-Amz-Signature') ?? '';
    if (!cred || !/^[0-9a-f]{64}$/.test(signature) || !/^[a-z0-9;-]+$/.test(signedHeaders)) return 'AccessDenied';
    const [, key, date, region] = cred;
    if (key !== this.env.key) return 'InvalidAccessKeyId';
    const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
    if (!t || amzDate.slice(0, 8) !== date || !Number.isInteger(expires) || expires < 1 || expires > 604800) return 'AccessDenied';
    const at = Date.UTC(+t[1]!, +t[2]! - 1, +t[3]!, +t[4]!, +t[5]!, +t[6]!);
    if (at - this.now() > 15 * 60_000) return 'AccessDenied';
    if (this.now() > at + expires * 1000) return 'AccessDenied';
    let decoded = rawPath;
    try {
      decoded = decodeURIComponent(rawPath.replace(/\+/g, ' '));
    } catch {
      /* as received */
    }
    const path = rfc3986(encodeURIComponent(decoded).replace(/%2F/g, '/'));
    const seen = new Set<string>();
    const query = [...q].filter(([k]) => k && k !== 'X-Amz-Signature' && !seen.has(k) && seen.add(k))
      .map((p) => p.map((x) => rfc3986(encodeURIComponent(x))))
      .sort(([k1, v1], [k2, v2]) => (k1! < k2! ? -1 : k1! > k2! ? 1 : v1! < v2! ? -1 : v1! > v2! ? 1 : 0))
      .map((p) => p.join('=')).join('&');
    const names = signedHeaders.split(';');
    if (!names.includes('host')) return 'AccessDenied';
    const canonicalHeaders = names.map((h) => `${h}:${String(headers[h] ?? '').replace(/\s+/g, ' ')}`).join('\n');
    const canonical = [method.toUpperCase(), path, query, `${canonicalHeaders}\n`, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
    const scope = `${date}/${region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
    const kDate = hmac(`AWS4${this.env.secret}`, date!);
    const kSigning = hmac(hmac(hmac(kDate, region!), 's3'), 'aws4_request');
    const expected = createHmac('sha256', kSigning).update(toSign, 'utf8').digest('hex');
    if (region !== this.env.region || expected !== signature) return 'SignatureDoesNotMatch';
    return null;
  }

  takeFault(op: FakeS3Op): FakeS3Fault | null {
    const i = this.faults.findIndex((f) => !f.op || f.op === op);
    if (i < 0) return null;
    const f = this.faults[i]!;
    if (f.times === undefined || f.times <= 1) this.faults.splice(i, 1);
    else f.times--;
    return f;
  }

  objectList(prefix = ''): Omit<FakeS3Object, 'bytes'>[] {
    return [...this.objects.values()].filter((o) => o.key.startsWith(prefix)).sort((a, b) => a.key.localeCompare(b.key))
      .map(({ bytes: _b, ...o }) => o);
  }

  /**
   * Check a request's SigV4 signature (the canonical request as aws4fetch signs it). Returns null when valid, else the
   * S3 error code. `rawPath` is the path as received (still percent-encoded), `body` the received bytes.
   */
  verifySigV4(method: string, rawPath: string, search: string, headers: IncomingMessage['headers'], body: Buffer): string | null {
    const auth = String(headers['authorization'] ?? '');
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(auth);
    if (!m) return 'AccessDenied';
    const [, key, date, region, signedHeaders, signature] = m;
    if (key !== this.env.key) return 'InvalidAccessKeyId';
    const amzDate = String(headers['x-amz-date'] ?? '');
    const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
    if (!t || amzDate.slice(0, 8) !== date) return 'AccessDenied';
    const at = Date.UTC(+t[1]!, +t[2]! - 1, +t[3]!, +t[4]!, +t[5]!, +t[6]!);
    if (Math.abs(this.now() - at) > 15 * 60_000) return 'RequestTimeTooSkewed';
    const payload = String(headers['x-amz-content-sha256'] ?? '');
    if (!payload) return 'AccessDenied';
    if (payload !== 'UNSIGNED-PAYLOAD' && payload !== sha256hex(body)) return 'XAmzContentSHA256Mismatch';
    let decoded = rawPath;
    try {
      decoded = decodeURIComponent(rawPath.replace(/\+/g, ' '));
    } catch {
      /* as received */
    }
    const path = rfc3986(encodeURIComponent(decoded).replace(/%2F/g, '/'));
    const seen = new Set<string>();
    const query = [...new URLSearchParams(search)].filter(([k]) => k && !seen.has(k) && seen.add(k))
      .map((p) => p.map((x) => rfc3986(encodeURIComponent(x))))
      .sort(([k1, v1], [k2, v2]) => (k1! < k2! ? -1 : k1! > k2! ? 1 : v1! < v2! ? -1 : v1! > v2! ? 1 : 0))
      .map((p) => p.join('=')).join('&');
    const names = signedHeaders!.split(';');
    if (!names.includes('host') || !names.includes('x-amz-date')) return 'AccessDenied';
    const canonicalHeaders = names.map((h) => `${h}:${String(headers[h] ?? '').replace(/\s+/g, ' ')}`).join('\n');
    const canonical = [method.toUpperCase(), path, query, `${canonicalHeaders}\n`, signedHeaders, payload].join('\n');
    const scope = `${date}/${region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonical)].join('\n');
    const kDate = hmac(`AWS4${this.env.secret}`, date!);
    const kSigning = hmac(hmac(hmac(kDate, region!), 's3'), 'aws4_request');
    const expected = createHmac('sha256', kSigning).update(toSign, 'utf8').digest('hex');
    if (region !== this.env.region || expected !== signature) return 'SignatureDoesNotMatch';
    return null;
  }
}

const STATUS: Record<string, number> = {
  AccessDenied: 403, InvalidAccessKeyId: 403, SignatureDoesNotMatch: 403, RequestTimeTooSkewed: 403, XAmzContentSHA256Mismatch: 400,
  NoSuchKey: 404, NoSuchBucket: 404, BadDigest: 400, InternalError: 500, SlowDown: 503, MethodNotAllowed: 405,
  // Phase 9: multipart and ranges
  NoSuchUpload: 404, InvalidPart: 400, InvalidPartOrder: 400, EntityTooSmall: 400, MalformedXML: 400, InvalidRange: 416, InvalidArgument: 400,
};

function s3Error(res: ServerResponse, code: string, head = false): void {
  const status = STATUS[code] ?? 400;
  res.writeHead(status, { 'content-type': 'application/xml' });
  res.end(head ? undefined : `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message><RequestId>fake</RequestId></Error>`);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function objectHeaders(o: FakeS3Object): Record<string, string> {
  return {
    'content-type': o.contentType, 'content-length': String(o.bytes.length), etag: `"${o.md5}"`, 'last-modified': o.lastModified.toUTCString(),
    ...(o.cacheControl ? { 'cache-control': o.cacheControl } : {}),
  };
}

/** Apply a fault: true when the request was answered (or its socket closed) by it. */
async function faulted(fake: FakeS3, op: FakeS3Op, res: ServerResponse, before?: () => void): Promise<boolean> {
  const f = fake.takeFault(op);
  if (!f) return false;
  if (f.kind === 'http500') return s3Error(res, 'InternalError'), true;
  if (f.kind === 'http503') return s3Error(res, 'SlowDown'), true;
  if (f.kind === 'timeout') {
    await sleep(f.delayMs ?? 20_000);
    res.destroy();
    return true;
  }
  if (f.applied) before?.();
  res.destroy();
  return true;
}

/** The S3 port's handler. */
async function handleS3(fake: FakeS3, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://fake');
  const rawPath = (req.url ?? '/').split('?')[0]!;
  const method = req.method ?? 'GET';
  // control API
  if (url.pathname.startsWith('/__')) {
    if (method === 'GET' && url.pathname === '/__health') return sendJson(res, 200, { ok: true });
    if (method === 'POST' && url.pathname === '/__reset') {
      fake.reset();
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'GET' && url.pathname === '/__objects') return sendJson(res, 200, fake.objectList(url.searchParams.get('prefix') ?? ''));
    if (method === 'GET' && url.pathname === '/__calls') return sendJson(res, 200, fake.calls);
    if (method === 'GET' && url.pathname === '/__uploads') return sendJson(res, 200, fake.uploadList());
    if (method === 'POST' && url.pathname === '/__faults') {
      const b = JSON.parse((await readBody(req)).toString() || '{}') as FakeS3Fault | FakeS3Fault[];
      fake.faults.push(...(Array.isArray(b) ? b : [b]));
      return sendJson(res, 200, { ok: true, faults: fake.faults.length });
    }
    if (url.pathname === '/__env') {
      if (method === 'POST') fake.env = { ...fake.env, ...(JSON.parse((await readBody(req)).toString() || '{}') as Partial<FakeS3Env>) };
      return sendJson(res, 200, { ...fake.env, secret: '***' });
    }
    return sendJson(res, 404, { error: 'not found' });
  }

  // bucket + key: virtual-hosted (`<bucket>.<host>`) or path-style (`/<bucket>/<key>`)
  const host = String(req.headers.host ?? '').split(':')[0]!;
  let bucket: string;
  let keyPath: string;
  if (host.startsWith(`${fake.env.bucket}.`)) {
    bucket = fake.env.bucket;
    keyPath = rawPath.replace(/^\/+/, '');
  } else {
    const [b, ...rest] = rawPath.replace(/^\/+/, '').split('/');
    bucket = decodeURIComponent(b ?? '');
    keyPath = rest.join('/');
  }
  let key = keyPath;
  try {
    key = decodeURIComponent(keyPath);
  } catch {
    /* as received */
  }
  const body = await readBody(req);
  // Phase 9: a multipart call is recognized by its query (`uploads` / `uploadId`) on a key
  const multipart = !!key && (url.searchParams.has('uploads') || url.searchParams.has('uploadId')) && method !== 'HEAD';
  const copySource = method === 'PUT' && typeof req.headers['x-amz-copy-source'] === 'string' ? req.headers['x-amz-copy-source'] : null;
  const op: FakeS3Op = multipart ? 'multipart' : copySource !== null && key ? 'copy'
    : method === 'PUT' ? 'put' : method === 'DELETE' ? 'delete' : method === 'HEAD' ? 'head' : !key ? 'list' : 'get';
  const presigned = url.searchParams.has('X-Amz-Signature');
  const signed = typeof req.headers['authorization'] === 'string' || presigned;
  const listPrefix = op === 'list' ? (url.searchParams.get('prefix') ?? '') : undefined;
  const record = (status: number): void => {
    fake.calls.push({
      at: new Date(fake.now()).toISOString(), method, key, op, status, signed, ...(listPrefix === undefined ? {} : { prefix: listPrefix }),
      ...(presigned ? { presigned: true } : {}),
    });
  };

  if (bucket !== fake.env.bucket) {
    record(404);
    return s3Error(res, 'NoSuchBucket', method === 'HEAD');
  }
  if (signed) {
    const err = presigned ? fake.verifyPresigned(method, rawPath, url.search, req.headers) : fake.verifySigV4(method, rawPath, url.search, req.headers, body);
    if (err) {
      record(STATUS[err] ?? 403);
      return s3Error(res, err, method === 'HEAD');
    }
  } else {
    // anonymous: reading a public-read object only
    const o = key ? fake.objects.get(key) : undefined;
    if (!(op === 'get' || op === 'head') || !o || o.acl !== 'public-read') {
      record(op === 'get' || op === 'head' ? (o ? 403 : 404) : 403);
      return s3Error(res, (op === 'get' || op === 'head') && !o ? 'NoSuchKey' : 'AccessDenied', method === 'HEAD');
    }
  }

  if (op === 'put') {
    const store = () => {
      const acl = req.headers['x-amz-acl'] === 'public-read' ? 'public-read' : 'private';
      fake.objects.set(key, {
        key, acl, bytes: body, md5: md5hex(body), contentType: String(req.headers['content-type'] ?? 'application/octet-stream'),
        cacheControl: typeof req.headers['cache-control'] === 'string' ? req.headers['cache-control'] : null, lastModified: new Date(fake.now()),
      });
    };
    if (await faulted(fake, 'put', res, store)) return record(0);
    const contentMd5 = req.headers['content-md5'];
    if (typeof contentMd5 === 'string' && contentMd5 !== createHash('md5').update(body).digest('base64')) {
      record(400);
      return s3Error(res, 'BadDigest');
    }
    store();
    record(200);
    res.writeHead(200, { etag: `"${md5hex(body)}"` });
    return void res.end();
  }
  if (op === 'multipart') return handleMultipart(fake, req, res, method, bucket, key, url, body, record);
  if (op === 'copy') {
    if (await faulted(fake, 'copy', res)) return record(0);
    let source = copySource!;
    try {
      source = decodeURIComponent(source);
    } catch {
      /* as received */
    }
    const [srcBucket, ...srcRest] = source.replace(/^\/+/, '').split('/');
    if (srcBucket !== fake.env.bucket) {
      record(404);
      return s3Error(res, 'NoSuchBucket');
    }
    const from = fake.objects.get(srcRest.join('/'));
    if (!from) {
      record(404);
      return s3Error(res, 'NoSuchKey');
    }
    const replace = String(req.headers['x-amz-metadata-directive'] ?? 'COPY').toUpperCase() === 'REPLACE';
    const at = new Date(fake.now());
    fake.objects.set(key, {
      key, acl: req.headers['x-amz-acl'] === 'public-read' ? 'public-read' : 'private', bytes: Buffer.from(from.bytes), md5: from.md5,
      contentType: replace ? String(req.headers['content-type'] ?? 'application/octet-stream') : from.contentType,
      cacheControl: replace ? (typeof req.headers['cache-control'] === 'string' ? req.headers['cache-control'] : null) : from.cacheControl, lastModified: at,
    });
    record(200);
    res.writeHead(200, { 'content-type': 'application/xml' });
    return void res.end(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><LastModified>${at.toISOString()}</LastModified><ETag>&quot;${from.md5}&quot;</ETag></CopyObjectResult>`);
  }
  if (await faulted(fake, op, res)) return record(0);
  if (op === 'delete') {
    fake.objects.delete(key);
    record(204);
    res.writeHead(204);
    return void res.end();
  }
  if (op === 'list') {
    const prefix = url.searchParams.get('prefix') ?? '';
    const max = Math.min(1000, Math.max(1, Number(url.searchParams.get('max-keys') ?? 1000) || 1000));
    const after = url.searchParams.get('continuation-token') ?? url.searchParams.get('start-after') ?? '';
    const all = fake.objectList(prefix).filter((o) => !after || o.key > after);
    const page = all.slice(0, max);
    const truncated = all.length > page.length;
    record(200);
    res.writeHead(200, { 'content-type': 'application/xml' });
    return void res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${xml(bucket)}</Name><Prefix>${xml(prefix)}</Prefix>`
      + `<KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>${truncated}</IsTruncated>`
      + (truncated ? `<NextContinuationToken>${xml(page[page.length - 1]!.key)}</NextContinuationToken>` : '')
      + page.map((o) => `<Contents><Key>${xml(o.key)}</Key><LastModified>${o.lastModified.toISOString()}</LastModified><ETag>&quot;${o.md5}&quot;</ETag>`
        + `<Size>${fake.objects.get(o.key)!.bytes.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`).join('')
      + '</ListBucketResult>');
  }
  const o = fake.objects.get(key);
  if (!o) {
    record(404);
    return s3Error(res, 'NoSuchKey', op === 'head');
  }
  // Phase 9: a presigned GET's response overrides, and ranges
  const headers = objectHeaders(o);
  if (op === 'get' && signed) {
    const disp = url.searchParams.get('response-content-disposition');
    const type = url.searchParams.get('response-content-type');
    if (disp) headers['content-disposition'] = disp;
    if (type) headers['content-type'] = type;
  }
  const range = op === 'get' ? /^bytes=(\d+)-(\d*)$/.exec(String(req.headers['range'] ?? '')) : null;
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(o.bytes.length - 1, range[2] ? Number(range[2]) : o.bytes.length - 1);
    if (start >= o.bytes.length || end < start) {
      record(416);
      res.writeHead(416, { 'content-type': 'application/xml', 'content-range': `bytes */${o.bytes.length}` });
      return void res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidRange</Code><Message>InvalidRange</Message></Error>`);
    }
    const part = o.bytes.subarray(start, end + 1);
    record(206);
    res.writeHead(206, { ...headers, 'content-length': String(part.length), 'content-range': `bytes ${start}-${end}/${o.bytes.length}`, 'accept-ranges': 'bytes' });
    return void res.end(part);
  }
  record(200);
  res.writeHead(200, headers);
  res.end(op === 'head' ? undefined : o.bytes);
}

/** Phase 9: the multipart calls (create, upload part, list parts, complete, abort). */
async function handleMultipart(
  fake: FakeS3, req: IncomingMessage, res: ServerResponse, method: string, bucket: string, key: string, url: URL, body: Buffer, record: (status: number) => void,
): Promise<void> {
  if (await faulted(fake, 'multipart', res)) return record(0);
  const q = url.searchParams;
  const xmlOk = (status: number, text: string) => {
    record(status);
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>${text}`);
  };
  const fail = (code: string) => {
    record(STATUS[code] ?? 400);
    return s3Error(res, code);
  };
  if (method === 'POST' && q.has('uploads')) {
    const uploadId = fake.newUploadId();
    fake.uploads.set(uploadId, {
      uploadId, key, acl: req.headers['x-amz-acl'] === 'public-read' ? 'public-read' : 'private',
      contentType: String(req.headers['content-type'] ?? 'application/octet-stream'),
      cacheControl: typeof req.headers['cache-control'] === 'string' ? req.headers['cache-control'] : null, parts: new Map(),
    });
    return xmlOk(200, `<InitiateMultipartUploadResult><Bucket>${xml(bucket)}</Bucket><Key>${xml(key)}</Key><UploadId>${xml(uploadId)}</UploadId></InitiateMultipartUploadResult>`);
  }
  const u = fake.uploads.get(q.get('uploadId') ?? '');
  if (!u || u.key !== key) return fail('NoSuchUpload');
  if (method === 'PUT') {
    const n = Number(q.get('partNumber'));
    if (!Number.isInteger(n) || n < 1 || n > 10_000) return fail('InvalidArgument');
    const contentMd5 = req.headers['content-md5'];
    if (typeof contentMd5 === 'string' && contentMd5 !== createHash('md5').update(body).digest('base64')) return fail('BadDigest');
    const md5 = md5hex(body);
    u.parts.set(n, { bytes: body, md5 });
    record(200);
    res.writeHead(200, { etag: `"${md5}"` });
    return void res.end();
  }
  if (method === 'GET') {
    const max = Math.min(1000, Math.max(1, Number(q.get('max-parts') ?? 1000) || 1000));
    const marker = Number(q.get('part-number-marker') ?? 0) || 0;
    const all = [...u.parts].sort(([a], [b]) => a - b).filter(([n]) => n > marker);
    const page = all.slice(0, max);
    const truncated = all.length > page.length;
    return xmlOk(200, `<ListPartsResult><Bucket>${xml(bucket)}</Bucket><Key>${xml(key)}</Key><UploadId>${xml(u.uploadId)}</UploadId>`
      + `<PartNumberMarker>${marker}</PartNumberMarker><MaxParts>${max}</MaxParts><IsTruncated>${truncated}</IsTruncated>`
      + (truncated ? `<NextPartNumberMarker>${page[page.length - 1]![0]}</NextPartNumberMarker>` : '')
      + page.map(([n, p]) => `<Part><PartNumber>${n}</PartNumber><LastModified>${new Date(fake.now()).toISOString()}</LastModified><ETag>&quot;${p.md5}&quot;</ETag><Size>${p.bytes.length}</Size></Part>`).join('')
      + '</ListPartsResult>');
  }
  if (method === 'DELETE') {
    fake.uploads.delete(u.uploadId);
    record(204);
    res.writeHead(204);
    return void res.end();
  }
  if (method === 'POST') {
    const text = body.toString('utf8');
    if (!/^\s*(?:<\?xml[^>]*\?>)?\s*<CompleteMultipartUpload>/.test(text)) return fail('MalformedXML');
    const listed = [...text.matchAll(/<Part>\s*<PartNumber>(\d+)<\/PartNumber>\s*<ETag>([^<]*)<\/ETag>\s*<\/Part>/g)]
      .map((m) => ({ n: Number(m[1]), etag: m[2]!.replace(/&quot;|"/g, '').toLowerCase() }));
    if (!listed.length) return fail('MalformedXML');
    for (let i = 1; i < listed.length; i++) if (listed[i]!.n <= listed[i - 1]!.n) return fail('InvalidPartOrder');
    for (let i = 0; i < listed.length; i++) {
      const p = listed[i]!;
      const have = u.parts.get(p.n);
      if (!have || have.md5 !== p.etag) return fail('InvalidPart');
      if (i < listed.length - 1 && have.bytes.length < fake.minPartBytes) return fail('EntityTooSmall');
    }
    const bytes = Buffer.concat(listed.map((p) => u.parts.get(p.n)!.bytes));
    const etag = `${createHash('md5').update(Buffer.concat(listed.map((p) => Buffer.from(p.etag, 'hex')))).digest('hex')}-${listed.length}`;
    fake.objects.set(key, { key, acl: u.acl, bytes, md5: etag, contentType: u.contentType, cacheControl: u.cacheControl, lastModified: new Date(fake.now()) });
    fake.uploads.delete(u.uploadId);
    return xmlOk(200, `<CompleteMultipartUploadResult><Bucket>${xml(bucket)}</Bucket><Key>${xml(key)}</Key><ETag>&quot;${etag}&quot;</ETag></CompleteMultipartUploadResult>`);
  }
  return fail('MethodNotAllowed');
}

/** The CDN port's handler: public-read objects only, by key. */
async function handleCdn(fake: FakeS3, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  const rawPath = (req.url ?? '/').split('?')[0]!;
  let key = rawPath.replace(/^\/+/, '');
  try {
    key = decodeURIComponent(key);
  } catch {
    /* as received */
  }
  const record = (status: number): void => {
    fake.calls.push({ at: new Date(fake.now()).toISOString(), method, key, op: 'cdn', status, signed: false });
  };
  if (method !== 'GET' && method !== 'HEAD') {
    record(405);
    return s3Error(res, 'MethodNotAllowed');
  }
  if (await faulted(fake, 'cdn', res)) return record(0);
  const o = key ? fake.objects.get(key) : undefined;
  if (!o) {
    record(404);
    return s3Error(res, 'NoSuchKey', method === 'HEAD');
  }
  if (o.acl !== 'public-read') {
    record(403);
    return s3Error(res, 'AccessDenied', method === 'HEAD');
  }
  record(200);
  res.writeHead(200, { ...objectHeaders(o), 'x-cache': 'HIT' });
  res.end(method === 'HEAD' ? undefined : o.bytes);
}

export interface FakeS3Servers {
  fake: FakeS3;
  s3: Server;
  cdn: Server;
  /** MEDIA_S3_ENDPOINT */
  endpoint: string;
  /** MEDIA_CDN_BASE */
  cdnBase: string;
  close(): Promise<void>;
}

const listen = (server: Server, port: number): Promise<number> => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => {
    const a = server.address();
    resolve(typeof a === 'object' && a ? a.port : port);
  });
});

/** Start the S3 port and the CDN port on 127.0.0.1 (0 = any free port). */
export async function startFakeS3(port = 0, cdnPort = 0, fake: FakeS3 = new FakeS3()): Promise<FakeS3Servers> {
  const wrap = (h: (fake: FakeS3, req: IncomingMessage, res: ServerResponse) => Promise<void>) => createServer((req, res) => {
    // Phase 9b (video-core, additive): the learning bucket's CORS rules (scripts/ops/learning-bucket.mjs: AllowedOrigin *
    // — the playback rule GET / HEAD, then the upload rule GET / HEAD / PUT; AllowedHeader *, ExposeHeader ETag) — a
    // browser's uploads and hls.js's CDN fetches (the preflight's max-age is the upload rule's here)
    if (req.headers['origin']) {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-expose-headers', 'ETag');
      if (req.method === 'OPTIONS') {
        res.writeHead(200, {
          'access-control-allow-methods': 'GET, HEAD, PUT',
          'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? '*'),
          'access-control-max-age': '3000',
        });
        res.end();
        return;
      }
    }
    void h(fake, req, res).catch((e: unknown) => {
      if (!res.headersSent) sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) });
      else res.destroy();
    });
  });
  const s3 = wrap(handleS3);
  const cdn = wrap(handleCdn);
  const p1 = await listen(s3, port);
  const p2 = await listen(cdn, cdnPort);
  const close = (s: Server) => new Promise<void>((r) => {
    s.closeAllConnections?.();
    s.close(() => r());
  });
  return {
    fake, s3, cdn, endpoint: `http://127.0.0.1:${p1}`, cdnBase: `http://127.0.0.1:${p2}`,
    close: async () => {
      await Promise.all([close(s3), close(cdn)]);
    },
  };
}

// `node fake-s3.ts --port 3561 --cdn-port 3562`
if (process.argv[1] && /fake-s3\.ts$/.test(process.argv[1])) {
  const arg = (name: string, d: number) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? Number(process.argv[i + 1]) : d;
  };
  startFakeS3(arg('--port', 3561), arg('--cdn-port', 3562)).then(
    (s) => console.log(`fake S3 on ${s.endpoint} (bucket ${s.fake.env.bucket}), CDN on ${s.cdnBase}`),
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
