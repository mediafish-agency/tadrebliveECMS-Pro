/**
 * L-A3 gate «fake-S3 multipart» — the store layer, no database: core/storage/spaces-store.ts' Phase 9 hunk (presign,
 * multipart, ListParts, ranged GET) against test/fakes/fake-s3.ts (SigV4 checked exactly as aws4fetch signs, now also in
 * the query string), and the disk store (core/storage/learn-store.ts LocalLearnStore + its HMAC'd local tokens).
 * O1 (p9-fix): the signed size and type of a presigned PUT / UploadPart (the fake builds the canonical request from the
 * headers it RECEIVED, as the bucket does), the staging keys, promote (CopyObject + delete; a rename on disk), and S3's
 * guarantee that a part URL cannot touch a completed upload (NoSuchUpload; ListParts' ETags pin the completion).
 */
import '../core/test-env.js';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LocalLearnStore, SpacesLearnStore, assertLearnKey, learnKeyTenant, signLocalToken, stagedTarget, stagingKeyOf, verifyLocalToken,
} from '../../src/core/storage/learn-store.js';
import { SpacesStore } from '../../src/core/storage/spaces-store.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';

let s3: FakeS3Servers;
let store: SpacesLearnStore;
let raw: SpacesStore;
const cfg = () => ({ endpoint: s3.endpoint, region: s3.fake.env.region, bucket: 'ecms-learn', key: s3.fake.env.key, secret: s3.fake.env.secret });

beforeAll(async () => {
  s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = 'ecms-learn';
  store = new SpacesLearnStore(cfg());
  raw = new SpacesStore('private', { ...cfg(), prefix: '', storePrefix: '' });
});
afterAll(async () => {
  await s3.close();
});
beforeEach(() => {
  s3.fake.reset();
  s3.fake.minPartBytes = 5 * 1024 * 1024;
  s3.fake.now = () => Date.now();
});

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');

describe('the learning bucket: a SpacesStore at the bucket root', () => {
  it('keys sit at the root (no files/ or private/ prefix); keys outside src/ doc/ lrn/ are refused before any request', async () => {
    const put = await store.presignPut('doc/t1/5/a.pdf', 3600, { contentType: 'application/pdf' });
    expect(new URL(put.url).pathname).toBe('/ecms-learn/doc/t1/5/a.pdf');
    await expect(store.presignPut('files/x.pdf', 60, { contentType: 'application/pdf' })).rejects.toThrow(/bad key/);
    await expect(store.presignGet('../etc/passwd', 60)).rejects.toThrow();
    expect(s3.fake.calls).toEqual([]);
  });

  it('every browser URL is PATH-STYLE on LEARN_S3_ENDPOINT (the staff CSP lists that origin: connect-src), never <bucket>.<region>…', async () => {
    const real = new SpacesLearnStore({ endpoint: 'https://fra1.digitaloceanspaces.com', region: 'fra1', bucket: 'ecms-learn', key: 'K', secret: 'S' });
    const urls = [
      (await real.presignPut('doc/t1/5/a.pdf', 3600, { contentType: 'application/pdf' })).url,
      await real.presignPart('src/t1/6/u', 'upload-1', 3, 3600),
      await real.presignGet('doc/t1/5/a.pdf', 300, { disposition: 'inline; filename="a.pdf"', contentType: 'application/pdf' }),
    ];
    for (const u of urls) {
      const url = new URL(u);
      expect(url.origin).toBe('https://fra1.digitaloceanspaces.com');
      expect(url.pathname.startsWith('/ecms-learn/')).toBe(true);
      expect(url.host).not.toContain('ecms-learn');
      expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    }
    expect(new URL(urls[1]!).searchParams.get('partNumber')).toBe('3');
    // a trailing slash on the endpoint changes nothing
    const slash = new SpacesLearnStore({ endpoint: 'https://fra1.digitaloceanspaces.com/', region: 'fra1', bucket: 'ecms-learn', key: 'K', secret: 'S' });
    expect(new URL(await slash.presignGet('doc/t1/5/a.pdf', 60)).pathname).toBe('/ecms-learn/doc/t1/5/a.pdf');
  });

  it('a presigned PUT uploads (no credential in the request but the query signature); HEAD and a ranged GET read it back', async () => {
    const body = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(70_000, 7)]);
    const put = await store.presignPut('doc/t1/5/a.pdf', 3600, { contentType: 'application/pdf' });
    expect(put.headers).toEqual({ 'content-type': 'application/pdf' });
    expect(put.url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
    expect(put.url).not.toContain(s3.fake.env.secret);
    const res = await fetch(put.url, { method: 'PUT', headers: put.headers, body });
    expect(res.status).toBe(200);
    expect(s3.fake.calls.at(-1)).toMatchObject({ op: 'put', status: 200, presigned: true });
    expect(s3.fake.objects.get('doc/t1/5/a.pdf')).toMatchObject({ acl: 'private', contentType: 'application/pdf', md5: md5(body) });
    expect(await store.head('doc/t1/5/a.pdf')).toMatchObject({ bytes: body.length, etag: md5(body) });
    const head = await store.getRange('doc/t1/5/a.pdf', 0, 64 * 1024);
    expect(head!.length).toBe(64 * 1024);
    expect(head!.subarray(0, 5).toString()).toBe('%PDF-');
    expect(s3.fake.calls.at(-1)).toMatchObject({ op: 'get', status: 206 });
    expect((await store.getRange('doc/t1/5/a.pdf', body.length + 10, 10))!.length).toBe(0);
    expect(await store.getRange('doc/t1/5/missing.pdf', 0, 10)).toBeNull();
  });

  it('a presigned GET carries the disposition and type; a tampered or expired URL is refused (403)', async () => {
    s3.fake.objects.set('doc/t1/6/b.pdf', { key: 'doc/t1/6/b.pdf', acl: 'private', bytes: Buffer.from('%PDF-x'), md5: md5(Buffer.from('%PDF-x')), contentType: 'binary/octet-stream', cacheControl: null, lastModified: new Date() });
    const url = await store.presignGet('doc/t1/6/b.pdf', 300, { disposition: 'attachment; filename="b.pdf"', contentType: 'application/pdf' });
    const ok = await fetch(url);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toBe('attachment; filename="b.pdf"');
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    expect(await ok.text()).toBe('%PDF-x');
    // anonymous (no signature): a private object
    expect((await fetch(`${s3.endpoint}/ecms-learn/doc/t1/6/b.pdf`)).status).toBe(403);
    const tampered = url.replace('b.pdf%22', 'c.pdf%22');
    expect((await fetch(tampered)).status).toBe(403);
    const other = url.replace('/doc/t1/6/b.pdf', '/doc/t1/7/b.pdf');
    expect((await fetch(other)).status).toBe(403);
    s3.fake.now = () => Date.now() + 301_000;
    const expired = await fetch(url);
    expect(expired.status).toBe(403);
    expect(await expired.text()).toContain('AccessDenied');
  });

  it('multipart: create → presigned parts → ListParts (paged by the fake) → complete; the ETag is S3\'s `<md5 of md5s>-<n>`', async () => {
    s3.fake.minPartBytes = 1024;
    const key = 'src/t1/9/u';
    const uploadId = await store.createMultipart(key, 'video/mp4');
    expect(s3.fake.uploads.get(uploadId)).toMatchObject({ key, acl: 'private', contentType: 'video/mp4' });
    const parts = [Buffer.alloc(2048, 1), Buffer.alloc(2048, 2), Buffer.alloc(100, 3)];
    for (let i = 0; i < parts.length; i++) {
      const url = await store.presignPart(key, uploadId, i + 1, 3600);
      expect(url).toContain(`partNumber=${i + 1}`);
      expect((await fetch(url, { method: 'PUT', body: parts[i] })).status).toBe(200);
    }
    const listed = await store.listParts(key, uploadId);
    expect(listed).toEqual(parts.map((p, i) => ({ n: i + 1, bytes: p.length, etag: md5(p) })));
    await store.completeMultipart(key, uploadId, listed!);
    const obj = s3.fake.objects.get(key)!;
    expect(obj.bytes).toEqual(Buffer.concat(parts));
    const want = `${createHash('md5').update(Buffer.concat(parts.map((p) => Buffer.from(md5(p), 'hex')))).digest('hex')}-3`;
    expect(obj.md5).toBe(want);
    expect(await store.head(key)).toMatchObject({ bytes: 4196, etag: want });
    expect(await store.listParts(key, uploadId)).toBeNull();
    expect(s3.fake.uploads.size).toBe(0);
  });

  it('ListParts pages past 1000 parts are read by following NextPartNumberMarker (the fake pages at max-parts)', async () => {
    s3.fake.minPartBytes = 1;
    const key = 'src/t1/10/u';
    const uploadId = await raw.createMultipart(key, { contentType: 'video/mp4' });
    const u = s3.fake.uploads.get(uploadId)!;
    for (let n = 1; n <= 1203; n++) u.parts.set(n, { bytes: Buffer.from([n & 0xff]), md5: md5(Buffer.from([n & 0xff])) });
    const listed = await raw.listParts(key, uploadId);
    expect(listed!.length).toBe(1203);
    expect(listed![1202]).toMatchObject({ n: 1203, bytes: 1 });
    expect(s3.fake.calls.filter((c) => c.op === 'multipart' && c.method === 'GET').length).toBe(2);
  });

  it('S3 refuses a bad completion (a wrong ETag, the order, a small part, an unknown upload) and the store throws', async () => {
    const key = 'src/t1/11/u';
    const uploadId = await store.createMultipart(key, 'video/mp4');
    for (const [n, size] of [[1, 100], [2, 100]] as const) await fetch(await store.presignPart(key, uploadId, n, 60), { method: 'PUT', body: Buffer.alloc(size, n) });
    const listed = (await store.listParts(key, uploadId))!;
    await expect(store.completeMultipart(key, uploadId, [{ ...listed[0]!, etag: '0'.repeat(32) }, listed[1]!])).rejects.toThrow(/InvalidPart/);
    await expect(store.completeMultipart(key, uploadId, [listed[1]!, listed[0]!])).rejects.toThrow(/InvalidPartOrder/);
    await expect(store.completeMultipart(key, uploadId, listed)).rejects.toThrow(/EntityTooSmall/);
    await expect(store.completeMultipart(key, 'nope', listed)).rejects.toThrow(/NoSuchUpload/);
    await store.abortMultipart(key, uploadId);
    expect(await store.listParts(key, uploadId)).toBeNull();
    await store.abortMultipart(key, uploadId); // a missing upload is fine
  });

  it('O1 — a sized presigned PUT signs content-length and content-type: the bucket takes exactly that size and type, nothing else', async () => {
    const body = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(991, 0x20)]);
    const put = await store.presignPut('up/doc/t1/5/a.pdf', 900, { contentType: 'application/pdf', bytes: body.length });
    const u = new URL(put.url);
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(put.headers).toEqual({ 'content-type': 'application/pdf' }); // never content-length: the browser sends the body's size
    for (const [what, init] of [
      ['one byte more', { headers: put.headers, body: Buffer.concat([body, Buffer.from('x')]) }],
      ['one byte less', { headers: put.headers, body: body.subarray(1) }],
      ['a hundred times more', { headers: put.headers, body: Buffer.alloc(body.length * 100, 1) }],
      ['another type', { headers: { 'content-type': 'text/html' }, body }],
      ['no type', { headers: {}, body }],
    ] as const) {
      const res = await fetch(put.url, { method: 'PUT', ...init });
      expect(res.status, what).toBe(403);
      expect(await res.text(), what).toContain('SignatureDoesNotMatch');
    }
    expect(s3.fake.objects.size).toBe(0);
    expect((await fetch(put.url, { method: 'PUT', headers: put.headers, body })).status).toBe(200);
    expect(s3.fake.objects.get('up/doc/t1/5/a.pdf')).toMatchObject({ contentType: 'application/pdf', md5: md5(body) });
    // without `bytes` (P2's worker PUTs) the size stays unsigned; the headers given are signed as before
    const open = await store.presignPut('lrn/v/0123456789abcdef0123456789abcdef/a1/720p/init.mp4', 60, { contentType: 'video/mp4', acl: 'public-read', cacheControl: 'public, max-age=31536000, immutable' });
    expect(new URL(open.url).searchParams.get('X-Amz-SignedHeaders')).toBe('cache-control;content-type;host;x-amz-acl');
    expect((await fetch(open.url, { method: 'PUT', headers: open.headers, body: Buffer.alloc(77, 2) })).status).toBe(200);
  });

  it('O1 — a sized part URL signs content-length: a part of any other size is refused before it is stored', async () => {
    s3.fake.minPartBytes = 1;
    const key = 'src/t1/20/u';
    const uploadId = await store.createMultipart(key, 'video/mp4');
    const url = await store.presignPart(key, uploadId, 2, 3600, 300);
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;host');
    for (const size of [299, 301, 300 * 1024]) expect((await fetch(url, { method: 'PUT', body: Buffer.alloc(size, 2) })).status, String(size)).toBe(403);
    expect(s3.fake.uploads.get(uploadId)!.parts.size).toBe(0);
    expect((await fetch(url, { method: 'PUT', body: Buffer.alloc(300, 2) })).status).toBe(200);
    expect(await store.listParts(key, uploadId)).toEqual([{ n: 2, bytes: 300, etag: md5(Buffer.alloc(300, 2)) }]);
    await expect(store.presignPart(key, uploadId, 3, 60, -1)).rejects.toThrow(/bad part size/);
  });

  it('O1 — S3 semantics: a part URL after the completion is NoSuchUpload (the completed object never changes); a part re-uploaded after ListParts fails the completion (its ETag)', async () => {
    s3.fake.minPartBytes = 1;
    const key = 'src/t1/21/u';
    const uploadId = await store.createMultipart(key, 'video/mp4');
    const parts = [Buffer.alloc(100, 1), Buffer.alloc(50, 2)];
    const urls = await Promise.all(parts.map((p, i) => store.presignPart(key, uploadId, i + 1, 3600, p.length)));
    for (let i = 0; i < parts.length; i++) expect((await fetch(urls[i]!, { method: 'PUT', body: parts[i] })).status).toBe(200);
    const listed = (await store.listParts(key, uploadId))!;
    // between the check (ListParts) and the completion the browser swaps part 1 (same size, other bytes): the completion
    // names the ETags it checked, so S3 refuses it (InvalidPart) — nothing unchecked is ever assembled
    expect((await fetch(urls[0]!, { method: 'PUT', body: Buffer.alloc(100, 9) })).status).toBe(200);
    await expect(store.completeMultipart(key, uploadId, listed)).rejects.toThrow(/InvalidPart/);
    expect(s3.fake.objects.has(key)).toBe(false);
    // the checked bytes again, then the completion
    expect((await fetch(urls[0]!, { method: 'PUT', body: parts[0] })).status).toBe(200);
    await store.completeMultipart(key, uploadId, listed);
    const done = s3.fake.objects.get(key)!;
    expect(done.bytes).toEqual(Buffer.concat(parts));
    // every part URL is dead now: the upload is gone (an aborted one alike)
    for (const [i, url] of urls.entries()) {
      const late = await fetch(url, { method: 'PUT', body: Buffer.alloc(parts[i]!.length, 0x41) });
      expect(late.status).toBe(404);
      expect(await late.text()).toContain('NoSuchUpload');
    }
    expect(s3.fake.objects.get(key)!.md5).toBe(done.md5);
    expect(s3.fake.objects.get(key)!.bytes).toEqual(Buffer.concat(parts));
    expect(await store.listParts(key, uploadId)).toBeNull();
    const aborted = await store.createMultipart('src/t1/22/u', 'video/mp4');
    const partUrl = await store.presignPart('src/t1/22/u', aborted, 1, 3600, 10);
    await store.abortMultipart('src/t1/22/u', aborted);
    expect((await fetch(partUrl, { method: 'PUT', body: Buffer.alloc(10) })).status).toBe(404);
    expect(s3.fake.objects.has('src/t1/22/u')).toBe(false);
  });

  it('O1 — promote: CopyObject to the file\'s key (private, the type kept), then the staged object deleted; nothing staged → false', async () => {
    const body = Buffer.from('%PDF-1.7 staged');
    const put = await store.presignPut('up/doc/t1/30/a.pdf', 900, { contentType: 'application/pdf', bytes: body.length });
    expect((await fetch(put.url, { method: 'PUT', headers: put.headers, body })).status).toBe(200);
    expect(await store.promote('up/doc/t1/30/a.pdf', 'doc/t1/30/a.pdf')).toBe(true);
    expect(s3.fake.objectList()).toEqual([expect.objectContaining({ key: 'doc/t1/30/a.pdf', acl: 'private', contentType: 'application/pdf', md5: md5(body) })]);
    const copy = s3.fake.calls.find((c) => c.op === 'copy')!;
    expect(copy).toMatchObject({ method: 'PUT', key: 'doc/t1/30/a.pdf', status: 200, signed: true });
    expect(copy.presigned).toBeUndefined();
    expect(await store.head('doc/t1/30/a.pdf')).toMatchObject({ bytes: body.length, etag: md5(body) });
    // again: nothing staged — the file stays as promoted
    expect(await store.promote('up/doc/t1/30/a.pdf', 'doc/t1/30/a.pdf')).toBe(false);
    expect(s3.fake.objectList().map((o) => o.key)).toEqual(['doc/t1/30/a.pdf']);
    // a copy that S3 refuses for another reason throws (never taken for «nothing staged»)
    await expect(raw.copy('up/doc/t1/30/x.pdf', 'doc/t1/30/x.pdf')).resolves.toBe('missing');
    s3.fake.faults.push({ op: 'copy', kind: 'http500', times: 2 });
    await expect(raw.copy('doc/t1/30/a.pdf', 'doc/t1/30/b.pdf')).rejects.toThrow(/spaces copy doc\/t1\/30\/b\.pdf: HTTP 500/);
  });

  it('O1 — the staging keys: up/<src|doc key> only, the same center', () => {
    expect(stagingKeyOf('doc/t7/5/a.pdf')).toBe('up/doc/t7/5/a.pdf');
    expect(stagingKeyOf('src/t7/6/u')).toBe('up/src/t7/6/u');
    expect(stagedTarget('up/doc/t7/5/a.pdf')).toBe('doc/t7/5/a.pdf');
    expect(stagedTarget('doc/t7/5/a.pdf')).toBeNull();
    expect(learnKeyTenant('up/doc/t7/5/a.pdf')).toBe(7);
    for (const bad of ['lrn/v/abc/a1/720p/init.mp4', 'up/doc/t7/5/a.pdf', 'files/x']) expect(() => stagingKeyOf(bad), bad).toThrow();
    for (const bad of ['up/lrn/v/abc', 'up/x/t1/a', 'up/up/doc/t1/a', 'up/../doc/t1/a']) expect(() => assertLearnKey(bad), bad).toThrow();
    expect(stagedTarget('up/lrn/v/x')).toBeNull();
  });

  it('a multipart call that meets a 503 is retried once (idempotent ListParts)', async () => {
    const key = 'src/t1/12/u';
    const uploadId = await store.createMultipart(key, 'video/mp4');
    s3.fake.faults.push({ op: 'multipart', kind: 'http503', times: 1 });
    expect(await store.listParts(key, uploadId)).toEqual([]);
  });
});

describe('the disk store (LEARN_S3_* unset): files under the private root, HMAC\'d local URLs', () => {
  let dir = '';
  let local: LocalLearnStore;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'lrn-local-'));
    local = new LocalLearnStore(() => dir);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('a token is the center, key, method, expiry, cap and type under an HMAC; tampering, another key or the past are refused', async () => {
    const put = await local.presignPut('doc/t3/1/x.pdf', 60, { contentType: 'application/pdf', bytes: 10 });
    expect(put.url).toMatch(/^\/api\/public\/learn-files\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const token = put.url.split('/').at(-1)!;
    expect(verifyLocalToken(token)).toMatchObject({ v: 1, t: 3, k: 'doc/t3/1/x.pdf', m: 'PUT', b: 10, c: 'application/pdf' });
    const [payload, sig] = token.split('.');
    const forged = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as Record<string, unknown>;
    forged['k'] = 'doc/t4/1/x.pdf';
    expect(verifyLocalToken(`${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`)).toBeNull();
    expect(verifyLocalToken(`${payload}.${'A'.repeat(sig!.length)}`)).toBeNull();
    expect(verifyLocalToken(signLocalToken({ t: 3, k: 'doc/t3/1/x.pdf', m: 'GET', e: Math.floor(Date.now() / 1000) - 1 }))).toBeNull();
    expect(verifyLocalToken(signLocalToken({ t: 3, k: '../../etc/passwd' as string, m: 'GET', e: Math.floor(Date.now() / 1000) + 60 }))).toBeNull();
    await expect(local.presignGet('lrn/v/abc/a1/720p/00001.m4s', 60)).rejects.toThrow(/center files only/);
  });

  it('single file: write (cut at the cap), head, range, delete — never outside the root', async () => {
    const t = verifyLocalToken((await local.presignPut('doc/t3/2/y.pdf', 60, { contentType: 'application/pdf', bytes: 9 })).url.split('/').at(-1)!)!;
    expect(await local.writeFromStream(t, Readable.from([Buffer.from('%PDF-'), Buffer.from('12345')]), 9)).toBe('too_large');
    expect(await local.head('doc/t3/2/y.pdf')).toBeNull();
    expect(await local.writeFromStream(t, Readable.from([Buffer.from('%PDF-1234')]), 9)).toBe('ok');
    expect(await local.head('doc/t3/2/y.pdf')).toMatchObject({ bytes: 9 });
    expect((await local.getRange('doc/t3/2/y.pdf', 0, 5))!.toString()).toBe('%PDF-');
    expect(local.path('doc/t3/2/y.pdf').startsWith(dir)).toBe(true);
    expect(() => local.path('doc/../../x')).toThrow();
    await local.delete('doc/t3/2/y.pdf');
    expect(await local.head('doc/t3/2/y.pdf')).toBeNull();
  });

  it('multipart on disk: parts through their tokens, ListParts reads them (md5 ETags), completion concatenates in order', async () => {
    const key = 'src/t3/3/v';
    const uploadId = await local.createMultipart(key, 'video/mp4');
    const parts = [Buffer.alloc(300, 1), Buffer.alloc(300, 2), Buffer.alloc(7, 3)];
    for (let i = parts.length - 1; i >= 0; i--) {
      const t = verifyLocalToken((await local.presignPart(key, uploadId, i + 1, 60)).split('/').at(-1)!)!;
      expect(t).toMatchObject({ u: uploadId, n: i + 1, m: 'PUT' });
      expect(await local.writeFromStream(t, Readable.from([parts[i]!]), 1000)).toBe('ok');
    }
    const listed = await local.listParts(key, uploadId);
    expect(listed).toEqual(parts.map((p, i) => ({ n: i + 1, bytes: p.length, etag: md5(p) })));
    expect(await local.listParts('src/t3/4/v', uploadId)).toBeNull();
    await local.completeMultipart(key, uploadId, listed!);
    expect((await local.getRange(key, 0, 1000))!).toEqual(Buffer.concat(parts));
    expect(await local.listParts(key, uploadId)).toBeNull();
    // O1: a part token after the completion finds no upload (the local route also refuses it: no upload in progress)
    const late = verifyLocalToken((await local.presignPart(key, uploadId, 1, 60, 300)).split('/').at(-1)!)!;
    expect(late).toMatchObject({ b: 300, n: 1 });
    expect(await local.writeFromStream(late, Readable.from([Buffer.alloc(300, 9)]), 300)).toBe('no_upload');
    expect((await local.getRange(key, 0, 1000))!).toEqual(Buffer.concat(parts));
  });

  it('O1 — promote on disk: a rename of the staged file onto the file\'s path (replacing it); nothing staged → false', async () => {
    const t = verifyLocalToken((await local.presignPut('up/doc/t3/9/z.pdf', 900, { contentType: 'application/pdf', bytes: 9 })).url.split('/').at(-1)!)!;
    expect(t).toMatchObject({ t: 3, k: 'up/doc/t3/9/z.pdf', b: 9 });
    expect(await local.writeFromStream(t, Readable.from([Buffer.from('%PDF-1234')]), 9)).toBe('ok');
    expect(await local.promote('up/doc/t3/9/z.pdf', 'doc/t3/9/z.pdf')).toBe(true);
    expect(await local.head('up/doc/t3/9/z.pdf')).toBeNull();
    expect((await local.getRange('doc/t3/9/z.pdf', 0, 20))!.toString()).toBe('%PDF-1234');
    expect(await local.promote('up/doc/t3/9/z.pdf', 'doc/t3/9/z.pdf')).toBe(false);
    expect((await local.getRange('doc/t3/9/z.pdf', 0, 20))!.toString()).toBe('%PDF-1234');
  });
});
