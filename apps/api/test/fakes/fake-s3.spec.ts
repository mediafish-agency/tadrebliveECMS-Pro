/**
 * The fake Spaces + CDN (wa-0) over real HTTP, signed by aws4fetch (the pinned dependency S1's SpacesStore uses): S1 and
 * the media CLIs trust it, so it is pinned here — SigV4 checked (a wrong secret / key / clock refused), public-read vs
 * private on the S3 port and on the CDN port, Content-MD5, the ETag = MD5, listing (signed only, paged), delete, an
 * unknown bucket, keys with characters to encode, and the failure controls (500 / 503 / a dropped answer after the PUT
 * reached the bucket); CopyObject (O1, p9-fix).
 */
import { createHash } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from './fake-s3.js';

const s = await startFakeS3();
const env = FAKE_S3_DEFAULT_ENV;
const aws = new AwsClient({ accessKeyId: env.key, secretAccessKey: env.secret, service: 's3', region: env.region, retries: 0 });
const url = (key: string, q = '') => `${s.endpoint}/${env.bucket}/${key.split('/').map(encodeURIComponent).join('/')}${q}`;
const put = (key: string, body: Buffer | string, h: Record<string, string> = {}) =>
  aws.fetch(url(key), { method: 'PUT', body: typeof body === 'string' ? Buffer.from(body) : body, headers: { 'content-type': 'image/webp', ...h } });
const md5b64 = (b: Buffer) => createHash('md5').update(b).digest('base64');
const control = async <T>(path: string, body?: unknown): Promise<T> =>
  (await (await fetch(`${s.endpoint}${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) })).json()) as T;

afterEach(async () => {
  await control('/__reset', {});
});
afterAll(() => s.close());

describe('the fake Spaces (S3 port) and its CDN', () => {
  it('a signed public-read PUT with Content-MD5: ETag = MD5; read back signed, anonymously and through the CDN with its headers', async () => {
    const bytes = Buffer.from('RIFF....WEBPVP8 fake image');
    const r = await put('files/p/ab/x-640.webp', bytes, { 'x-amz-acl': 'public-read', 'cache-control': 'public, max-age=31536000, immutable', 'content-md5': md5b64(bytes) });
    expect(r.status).toBe(200);
    expect(r.headers.get('etag')).toBe(`"${createHash('md5').update(bytes).digest('hex')}"`);
    const signed = await aws.fetch(url('files/p/ab/x-640.webp'));
    expect(Buffer.from(await signed.arrayBuffer())).toEqual(bytes);
    const anon = await fetch(url('files/p/ab/x-640.webp'));
    expect(anon.status).toBe(200);
    const cdn = await fetch(`${s.cdnBase}/files/p/ab/x-640.webp`);
    expect(cdn.status).toBe(200);
    expect(cdn.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(cdn.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await cdn.arrayBuffer())).toEqual(bytes);
    const head = await aws.fetch(url('files/p/ab/x-640.webp'), { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe(String(bytes.length));
  });

  it('a private object: signed read only — anonymous S3 403, the CDN 403', async () => {
    expect((await put('private/t3/wa/a.jpg', 'jpeg', { 'content-type': 'image/jpeg' })).status).toBe(200);
    expect((await aws.fetch(url('private/t3/wa/a.jpg'))).status).toBe(200);
    expect((await fetch(url('private/t3/wa/a.jpg'))).status).toBe(403);
    const cdn = await fetch(`${s.cdnBase}/private/t3/wa/a.jpg`);
    expect(cdn.status).toBe(403);
    expect(await cdn.text()).toContain('<Code>AccessDenied</Code>');
    expect((await control<{ acl: string }[]>('/__objects?prefix=private/'))[0]).toMatchObject({ key: 'private/t3/wa/a.jpg', acl: 'private', contentType: 'image/jpeg' });
  });

  it('refuses a wrong secret, an unknown key, a skewed clock, a bad Content-MD5, anonymous writes and listing', async () => {
    const bad = new AwsClient({ accessKeyId: env.key, secretAccessKey: 'wrong', service: 's3', region: env.region, retries: 0 });
    const r1 = await bad.fetch(url('files/a.webp'), { method: 'PUT', body: Buffer.from('x') });
    expect(r1.status).toBe(403);
    expect(await r1.text()).toContain('SignatureDoesNotMatch');
    const other = new AwsClient({ accessKeyId: 'OTHER', secretAccessKey: env.secret, service: 's3', region: env.region, retries: 0 });
    expect(await (await other.fetch(url('files/a.webp'))).text()).toContain('InvalidAccessKeyId');
    const old = await aws.sign(url('files/a.webp'), { method: 'GET', aws: { datetime: '20200101T000000Z' } });
    expect(await (await fetch(old)).text()).toContain('RequestTimeTooSkewed');
    const md5 = await put('files/a.webp', 'abc', { 'content-md5': md5b64(Buffer.from('abd')) });
    expect(md5.status).toBe(400);
    expect(await md5.text()).toContain('BadDigest');
    expect((await fetch(url('files/a.webp'), { method: 'PUT', body: 'x' })).status).toBe(403);
    expect((await fetch(`${s.endpoint}/${env.bucket}?list-type=2`)).status).toBe(403);
    expect((await control<unknown[]>('/__objects')).length).toBe(0);
  });

  it('lists signed, by prefix, in pages; delete removes from both ports; an unknown bucket is 404', async () => {
    for (const k of ['files/t1/a.webp', 'files/t1/b.webp', 'files/t2/c.webp', 'private/t1/wa/d.jpg']) await put(k, k, { 'x-amz-acl': 'public-read' });
    const page1 = await (await aws.fetch(`${s.endpoint}/${env.bucket}?list-type=2&prefix=${encodeURIComponent('files/')}&max-keys=2`)).text();
    expect([...page1.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1])).toEqual(['files/t1/a.webp', 'files/t1/b.webp']);
    expect(page1).toContain('<IsTruncated>true</IsTruncated>');
    const token = /<NextContinuationToken>([^<]+)</.exec(page1)![1]!;
    const page2 = await (await aws.fetch(`${s.endpoint}/${env.bucket}?list-type=2&prefix=files%2F&continuation-token=${encodeURIComponent(token)}`)).text();
    expect([...page2.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1])).toEqual(['files/t2/c.webp']);
    expect((await aws.fetch(url('files/t1/a.webp'), { method: 'DELETE' })).status).toBe(204);
    expect((await aws.fetch(url('files/t1/missing.webp'), { method: 'DELETE' })).status).toBe(204);
    expect((await aws.fetch(url('files/t1/a.webp'))).status).toBe(404);
    expect((await fetch(`${s.cdnBase}/files/t1/a.webp`)).status).toBe(404);
    expect((await aws.fetch(`${s.endpoint}/another-bucket/x`)).status).toBe(404);
  });

  it('O1 (p9-fix): CopyObject — the source\'s bytes and type (REPLACE: the request\'s), the request\'s ACL; a missing source / another bucket 404; anonymous refused', async () => {
    expect((await put('doc/t1/1/a b.pdf', '%PDF-x', { 'content-type': 'application/pdf', 'x-amz-acl': 'public-read' })).status).toBe(200);
    const copy = (key: string, source: string, h: Record<string, string> = {}) => aws.fetch(url(key), { method: 'PUT', headers: { 'x-amz-copy-source': source, ...h } });
    const r = await copy('doc/t1/1/b.pdf', `/${env.bucket}/doc/t1/1/a%20b.pdf`);
    expect(r.status).toBe(200);
    expect(await r.text()).toMatch(/<CopyObjectResult><LastModified>[^<]+<\/LastModified><ETag>&quot;[0-9a-f]{32}&quot;<\/ETag><\/CopyObjectResult>/);
    const objects = await control<{ key: string; acl: string; contentType: string; md5: string }[]>('/__objects?prefix=doc/');
    expect(objects.map((o) => [o.key, o.acl, o.contentType])).toEqual([['doc/t1/1/a b.pdf', 'public-read', 'application/pdf'], ['doc/t1/1/b.pdf', 'private', 'application/pdf']]);
    expect(objects[1]!.md5).toBe(objects[0]!.md5);
    expect((await copy('doc/t1/1/c.pdf', `${env.bucket}/doc/t1/1/b.pdf`, { 'x-amz-metadata-directive': 'REPLACE', 'content-type': 'text/plain' })).status).toBe(200);
    expect((await control<{ key: string; contentType: string }[]>('/__objects?prefix=doc/t1/1/c')).map((o) => o.contentType)).toEqual(['text/plain']);
    const missing = await copy('doc/t1/1/d.pdf', `/${env.bucket}/doc/t1/1/nope.pdf`);
    expect([missing.status, await missing.text()]).toEqual([404, expect.stringContaining('<Code>NoSuchKey</Code>')]);
    expect((await copy('doc/t1/1/d.pdf', '/other-bucket/doc/t1/1/b.pdf')).status).toBe(404);
    expect((await fetch(url('doc/t1/1/e.pdf'), { method: 'PUT', headers: { 'x-amz-copy-source': `/${env.bucket}/doc/t1/1/b.pdf` } })).status).toBe(403);
    expect((await control<{ op: string }[]>('/__calls')).filter((c) => c.op === 'copy').length).toBe(5);
  });

  it('signs and serves keys with characters to encode (spaces, Arabic, parentheses)', async () => {
    const key = 'files/t1/صورة (1) a b.webp';
    expect((await put(key, 'x', { 'x-amz-acl': 'public-read' })).status).toBe(200);
    expect((await aws.fetch(url(key))).status).toBe(200);
    expect((await fetch(`${s.cdnBase}/${key.split('/').map(encodeURIComponent).join('/')}`)).status).toBe(200);
  });

  it('failure controls: 500 / 503 once, a dropped answer after the PUT reached the bucket, a held answer', async () => {
    await control('/__faults', [{ op: 'put', kind: 'http500' }, { op: 'get', kind: 'http503' }]);
    expect((await put('files/f.webp', 'a')).status).toBe(500);
    expect((await put('files/f.webp', 'a')).status).toBe(200);
    expect((await aws.fetch(url('files/f.webp'))).status).toBe(503);
    expect((await aws.fetch(url('files/f.webp'))).status).toBe(200);
    await control('/__faults', { op: 'put', kind: 'drop', applied: true });
    await expect(put('files/g.webp', 'g')).rejects.toThrow();
    expect((await control<{ key: string }[]>('/__objects')).map((o) => o.key)).toContain('files/g.webp');
    await control('/__faults', { op: 'cdn', kind: 'timeout', delayMs: 50 });
    await expect(fetch(`${s.cdnBase}/files/f.webp`)).rejects.toThrow();
    const calls = await control<{ op: string; signed: boolean }[]>('/__calls');
    expect(calls.some((c) => c.op === 'cdn' && !c.signed)).toBe(true);
    expect(JSON.stringify(calls)).not.toContain(env.secret);
  });
});
