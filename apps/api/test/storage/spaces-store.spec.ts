/**
 * S1's SpacesStore against the fake Spaces + CDN (test/fakes/fake-s3.ts, real HTTP, SigV4 checked as aws4fetch signs):
 *  - public: bucket key `files/<key>`, public-read, the immutable Cache-Control, Content-MD5, served by the CDN; private:
 *    `private/<key>`, private ACL — the CDN and anonymous reads refuse it, the store reads it back (bytes and a stream);
 *  - HEAD (size, ETag = MD5, Last-Modified) with its positive answers cached, a delete evicting them; missing = null;
 *  - DELETE: one key; several in one DeleteObjects (an endpoint that answers one), else one DELETE each; best effort;
 *  - errors: refused credentials, 5xx (retried once), a timeout, a redirect — a SpacesError naming the operation, the
 *    key and the status, never the access key or the secret; a dropped answer after the PUT reached the bucket retried;
 *  - at most 4 PUTs at once in the process; keys checked (no `..`); ListObjectsV2 paged; the env's configuration;
 *  - MEDIA_S3_PREFIX (the media in a folder of a shared bucket — the backups' one, beside their encrypted names): every
 *    key below `<prefix>/files/` | `<prefix>/private/`, the CDN at `<cdn>/<prefix>/files/…`; no request ever names a key
 *    outside the prefix (put, get, head, delete, list — and a listing answer naming one is ignored); a bad prefix refused.
 */
import '../core/test-env.js';
import { createHash } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FAKE_S3_DEFAULT_ENV, FakeS3, startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';
import { PUBLIC_CACHE_CONTROL } from '../../src/core/storage/object-store.js';
import { Limiter, mapLimit, SpacesError, SpacesStore, spacesConfigFromEnv, type SpacesConfig } from '../../src/core/storage/spaces-store.js';

const env = FAKE_S3_DEFAULT_ENV;
let s: FakeS3Servers;
let cfg: SpacesConfig;
const md5 = (b: Buffer | string, enc: 'hex' | 'base64' = 'hex') => createHash('md5').update(b).digest(enc);
const store = (v: 'public' | 'private', c: Partial<SpacesConfig> = {}, t: { requestMs?: number; putMs?: number; retryMs?: number } = {}) =>
  new SpacesStore(v, { ...cfg, ...c }, { retryMs: 10, ...t });
const calls = (op?: string) => s.fake.calls.filter((c) => !op || c.op === op);

beforeAll(async () => {
  s = await startFakeS3();
  cfg = { endpoint: s.endpoint, region: env.region, bucket: env.bucket, key: env.key, secret: env.secret };
});
afterEach(() => s.fake.reset());
afterAll(() => s.close());

describe('SpacesStore (public)', () => {
  it('puts files/<key> public-read with the immutable Cache-Control and Content-MD5; the CDN serves it; HEAD is cached', async () => {
    const pub = store('public');
    const bytes = Buffer.from('RIFF....WEBPVP8 a picture');
    await pub.put('p/ab/x-640.webp', bytes, { contentType: 'image/webp' });
    const [o] = s.fake.objectList('files/');
    expect(o).toMatchObject({ key: 'files/p/ab/x-640.webp', acl: 'public-read', md5: md5(bytes), contentType: 'image/webp', cacheControl: PUBLIC_CACHE_CONTROL });
    const cdn = await fetch(`${s.cdnBase}/files/p/ab/x-640.webp`);
    expect(cdn.status).toBe(200);
    expect(cdn.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await cdn.arrayBuffer())).toEqual(bytes);
    // the PUT's own answer seeded the cache: no HEAD reaches the bucket
    expect(await pub.head('p/ab/x-640.webp')).toMatchObject({ bytes: bytes.length, etag: md5(bytes), contentType: 'image/webp' });
    expect(calls('head')).toHaveLength(0);
    const fresh = await pub.headFresh('p/ab/x-640.webp');
    expect(fresh).toMatchObject({ bytes: bytes.length, etag: md5(bytes) });
    expect(fresh!.lastModified).toBeInstanceOf(Date);
    await pub.head('p/ab/x-640.webp');
    expect(calls('head')).toHaveLength(1);
    expect(await pub.get('p/ab/x-640.webp')).toEqual(bytes);
  });

  it('a missing object is null (get, open, head) and a negative HEAD is never cached', async () => {
    const pub = store('public');
    expect(await pub.get('p/ab/none.webp')).toBeNull();
    expect(await pub.open('p/ab/none.webp')).toBeNull();
    expect(await pub.head('p/ab/none.webp')).toBeNull();
    expect(await pub.head('p/ab/none.webp')).toBeNull();
    expect(calls('head')).toHaveLength(2);
  });

  it('a caller\'s Content-MD5 that does not match the bytes is refused by the bucket (BadDigest): a 400, not retried', async () => {
    const pub = store('public');
    const err = await pub.put('p/ab/bad.webp', Buffer.from('x'), { contentType: 'image/webp', contentMd5: md5('other', 'base64') }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpacesError);
    expect(err).toMatchObject({ op: 'put', status: 400, code: 'BadDigest', bucketKey: 'files/p/ab/bad.webp' });
    expect(calls('put')).toHaveLength(1);
    expect(s.fake.objectList()).toEqual([]);
  });

  it('refuses keys that leave the prefix', async () => {
    const pub = store('public');
    for (const bad of ['../x.webp', 'p/../../x', '/etc/passwd', 'p//x', 'p\\x', '']) {
      await expect(pub.put(bad, Buffer.from('x'), { contentType: 'image/webp' }), bad).rejects.toThrow(/bad key/);
      await expect(pub.head(bad), bad).rejects.toThrow(/bad key/);
    }
    expect(s.fake.calls).toEqual([]);
  });
});

describe('SpacesStore (private)', () => {
  it('puts private/<key> with a private ACL: the CDN and an anonymous read refuse it; the store reads bytes and a stream', async () => {
    const priv = store('private');
    const bytes = Buffer.from('a voice note');
    await priv.put('t7/wa/ab/m.ogg', bytes, { contentType: 'audio/ogg' });
    expect(s.fake.objectList()[0]).toMatchObject({ key: 'private/t7/wa/ab/m.ogg', acl: 'private', cacheControl: null });
    expect((await fetch(`${s.cdnBase}/private/t7/wa/ab/m.ogg`)).status).toBe(403);
    expect((await fetch(`${s.endpoint}/${env.bucket}/private/t7/wa/ab/m.ogg`)).status).toBe(403);
    expect(await priv.get('t7/wa/ab/m.ogg')).toEqual(bytes);
    const o = await priv.open('t7/wa/ab/m.ogg');
    expect(o).toMatchObject({ bytes: bytes.length, contentType: 'audio/ogg' });
    const chunks: Buffer[] = [];
    for await (const c of o!.body) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks)).toEqual(bytes);
  });
});

describe('SpacesStore.delete', () => {
  it('one key: one DELETE (a missing key too); the HEAD cache forgets it', async () => {
    const pub = store('public');
    await pub.put('p/ab/d.webp', Buffer.from('d'), { contentType: 'image/webp' });
    expect(await pub.head('p/ab/d.webp')).not.toBeNull();
    await pub.delete(['p/ab/d.webp']);
    expect(s.fake.objectList()).toEqual([]);
    expect(await pub.head('p/ab/d.webp')).toBeNull();
    await pub.delete(['p/ab/never.webp']);
    expect(calls('delete').map((c) => c.status)).toEqual([204, 204]);
  });

  it('several keys against an endpoint without DeleteObjects: one DELETE each', async () => {
    const pub = store('public');
    for (const k of ['p/ab/1.webp', 'p/ab/2.webp', 'p/ab/3.webp']) await pub.put(k, Buffer.from(k), { contentType: 'image/webp' });
    await pub.put('p/ab/keep.webp', Buffer.from('k'), { contentType: 'image/webp' });
    await pub.delete(['p/ab/1.webp', 'p/ab/2.webp', 'p/ab/3.webp']);
    expect(s.fake.objectList().map((o) => o.key)).toEqual(['files/p/ab/keep.webp']);
    expect(calls('delete')).toHaveLength(3);
  });

  it('several keys against an endpoint with DeleteObjects: one signed POST ?delete with Content-MD5; its errors are warnings', async () => {
    const front = await deleteObjectsFront(s);
    try {
      const pub = store('public', { endpoint: front.endpoint });
      for (const k of ['p/ab/1.webp', 'p/ab/2.webp', 'p/ab/locked.webp']) await pub.put(k, Buffer.from(k), { contentType: 'image/webp' });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        await pub.delete(['p/ab/1.webp', 'p/ab/2.webp', 'p/ab/locked.webp', '../bad']);
        expect(front.batches).toEqual([['files/p/ab/1.webp', 'files/p/ab/2.webp', 'files/p/ab/locked.webp']]);
        expect(calls('delete')).toHaveLength(0);
        expect(s.fake.objectList().map((o) => o.key)).toEqual(['files/p/ab/locked.webp']);
        const lines = warn.mock.calls.map((c) => JSON.parse(String(c[0])) as { key: string; err: string });
        expect(lines.map((l) => l.key).sort()).toEqual(['../bad', 'p/ab/locked.webp']);
        expect(lines.find((l) => l.key === 'p/ab/locked.webp')!.err).toContain('AccessDenied');
      } finally {
        warn.mockRestore();
      }
    } finally {
      await front.close();
    }
  });

  it('never throws: a failing bucket is a warning line per key', async () => {
    const pub = store('public');
    await fetch(`${s.endpoint}/__faults`, { method: 'POST', body: JSON.stringify({ op: 'delete', kind: 'http500', times: 2 }) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await pub.delete(['p/ab/x.webp']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(warn.mock.calls[0]![0]))).toMatchObject({ level: 'warn', msg: 'object not removed', store: 'spaces:public', key: 'p/ab/x.webp' });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('SpacesStore: failures', () => {
  const fault = (f: object) => fetch(`${s.endpoint}/__faults`, { method: 'POST', body: JSON.stringify(f) });

  it('a 503 is retried once; two 5xx in a row throw a SpacesError', async () => {
    const pub = store('public');
    await fault({ op: 'put', kind: 'http503' });
    await pub.put('p/ab/r.webp', Buffer.from('r'), { contentType: 'image/webp' });
    expect(calls('put').map((c) => c.status)).toEqual([0, 200]);
    await fault({ op: 'get', kind: 'http500', times: 2 });
    const err = await pub.get('p/ab/r.webp').catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'SpacesError', op: 'get', status: 500, code: 'InternalError' });
    expect(String(err)).toBe('SpacesError: spaces get files/p/ab/r.webp: HTTP 500 InternalError');
    // a HEAD's error has no body: the status alone
    await fault({ op: 'head', kind: 'http500', times: 2 });
    expect(await pub.headFresh('p/ab/r.webp').catch((e: unknown) => e)).toMatchObject({ op: 'head', status: 500, code: '' });
  });

  it('a PUT whose answer is lost after it reached the bucket: retried, the same bytes (content-addressed)', async () => {
    const pub = store('public');
    await fault({ op: 'put', kind: 'drop', applied: true });
    await pub.put('p/ab/lost.webp', Buffer.from('lost'), { contentType: 'image/webp' });
    expect(s.fake.objectList()).toHaveLength(1);
    expect(calls('put')).toHaveLength(2);
  });

  it('a request that hangs times out (twice) and names the timeout', async () => {
    const pub = store('public', {}, { requestMs: 200 });
    await fault({ op: 'head', kind: 'timeout', delayMs: 2000, times: 2 });
    const t0 = Date.now();
    const err = await pub.head('p/ab/slow.webp').catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'SpacesError', op: 'head', status: null, code: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('refused credentials and an unreachable endpoint: errors that never carry the access key or the secret', async () => {
    const bad = store('public', { secret: 'wrong-secret-value-0000000000000000' });
    const e1 = await bad.put('p/ab/a.webp', Buffer.from('a'), { contentType: 'image/webp' }).catch((e: unknown) => e) as SpacesError;
    expect(e1).toMatchObject({ status: 403, code: 'SignatureDoesNotMatch' });
    const unknown = store('public', { key: 'AKIAUNKNOWNKEY0000000' });
    const e2 = await unknown.get('p/ab/a.webp').catch((e: unknown) => e) as SpacesError;
    expect(e2).toMatchObject({ status: 403, code: 'InvalidAccessKeyId' });
    const closed = createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as { port: number }).port;
    await new Promise((r) => closed.close(r));
    const down = store('public', { endpoint: `http://127.0.0.1:${port}` });
    const e3 = await down.head('p/ab/a.webp').catch((e: unknown) => e) as SpacesError;
    expect(e3).toMatchObject({ status: null, code: 'ECONNREFUSED' });
    for (const e of [e1, e2, e3]) {
      const text = `${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`;
      for (const secret of [env.secret, 'wrong-secret-value-0000000000000000', env.key, 'AKIAUNKNOWNKEY0000000', 'Signature=', 'Credential=']) expect(text).not.toContain(secret);
    }
  });

  it('a store never shows its credentials (a log line, an inspection, JSON)', async () => {
    const { inspect } = await import('node:util');
    const st = store('private');
    for (const text of [inspect(st, { depth: 5 }), JSON.stringify(st), String(st), Object.keys(st).join(',')]) {
      expect(text).not.toContain(env.secret);
      expect(text).not.toContain(env.key);
    }
    await st.put('t1/wa/x', Buffer.from('x'), { contentType: 'text/plain' });
    expect(s.fake.objectList()).toHaveLength(1);
  });

  it('never follows a redirect', async () => {
    const hop = createServer((_req, res) => res.writeHead(302, { location: `${s.endpoint}/${env.bucket}/files/p/ab/a.webp` }).end());
    await new Promise<void>((r) => hop.listen(0, '127.0.0.1', r));
    try {
      const pub = store('public', { endpoint: `http://127.0.0.1:${(hop.address() as { port: number }).port}` });
      const err = await pub.get('p/ab/a.webp').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SpacesError);
      expect(err).toMatchObject({ op: 'get', code: 'redirect refused' });
      expect(s.fake.calls).toEqual([]);
    } finally {
      await new Promise((r) => hop.close(r));
    }
  });
});

describe('SpacesStore: concurrency, listing, configuration', () => {
  it('at most 4 PUTs at once in the process, whatever the callers do', async () => {
    let now = 0;
    let max = 0;
    const slow = createServer((req, res) => {
      now++;
      max = Math.max(max, now);
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => setTimeout(() => {
        now--;
        res.writeHead(200, { etag: `"${md5(Buffer.concat(chunks))}"` }).end();
      }, 40));
    });
    await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r));
    try {
      const a = store('public', { endpoint: `http://127.0.0.1:${(slow.address() as { port: number }).port}` });
      const b = store('private', { endpoint: `http://127.0.0.1:${(slow.address() as { port: number }).port}` });
      await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).put(`p/ab/${i}.webp`, Buffer.from(String(i)), { contentType: 'image/webp' })));
      expect(max).toBe(4);
    } finally {
      await new Promise((r) => slow.close(r));
    }
  });

  it('Limiter and mapLimit: a FIFO with at most n running; results in order; the first failure rejects', async () => {
    const lim = new Limiter(2);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4, 5].map((i) => lim.run(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      order.push(i);
      running--;
    })));
    expect(peak).toBe(2);
    expect(order).toHaveLength(5);
    expect(await mapLimit([3, 1, 2], 2, async (x) => x * 10)).toEqual([30, 10, 20]);
    await expect(mapLimit([1, 2, 3], 2, async (x) => {
      if (x === 2) throw new Error('two');
      return x;
    })).rejects.toThrow('two');
    expect(await mapLimit([], 4, async (x: number) => x)).toEqual([]);
  });

  it('lists below a prefix, paging past 1000 keys, keys relative to the store', async () => {
    const fake: FakeS3 = s.fake;
    for (let i = 0; i < 1003; i++) {
      const key = `files/p/${String(i % 7).padStart(2, '0')}/${String(i).padStart(5, '0')}-640.webp`;
      fake.objects.set(key, { key, acl: 'public-read', bytes: Buffer.from(String(i)), md5: md5(String(i)), contentType: 'image/webp', cacheControl: null, lastModified: new Date() });
    }
    fake.objects.set('private/t1/wa/x', { key: 'private/t1/wa/x', acl: 'private', bytes: Buffer.from('x'), md5: md5('x'), contentType: 'x/y', cacheControl: null, lastModified: new Date() });
    const all: string[] = [];
    for await (const o of store('public').list()) all.push(o.key);
    expect(all).toHaveLength(1003);
    expect(all.every((k) => k.startsWith('p/'))).toBe(true);
    expect(calls('list')).toHaveLength(2);
    const some: { key: string; bytes: number; etag: string }[] = [];
    for await (const o of store('public').list('p/03/')) some.push(o);
    expect(some.length).toBeGreaterThan(100);
    expect(some[0]).toMatchObject({ key: expect.stringMatching(/^p\/03\//), etag: expect.stringMatching(/^[0-9a-f]{32}$/) });
    const priv: string[] = [];
    for await (const o of store('private').list()) priv.push(o.key);
    expect(priv).toEqual(['t1/wa/x']);
  });

  it('the configuration comes from MEDIA_S3_*; missing keys are named, never a value', async () => {
    const { parseEnv } = await import('../../src/config/env.js');
    const partial = parseEnv({ ...process.env, MEDIA_S3_KEY: 'K', MEDIA_S3_SECRET: 'S3CR3T' });
    expect(() => spacesConfigFromEnv(partial)).toThrow('the Spaces media store needs MEDIA_S3_ENDPOINT, MEDIA_S3_REGION, MEDIA_S3_BUCKET (docs/OPS.md §12.4)');
    const full = parseEnv({ ...process.env, MEDIA_S3_ENDPOINT: `${s.endpoint}/`, MEDIA_S3_REGION: env.region, MEDIA_S3_BUCKET: env.bucket, MEDIA_S3_KEY: env.key, MEDIA_S3_SECRET: env.secret });
    const st = new SpacesStore('public', spacesConfigFromEnv(full));
    expect(st).toMatchObject({ kind: 'spaces', visibility: 'public', prefix: 'files/', bucket: env.bucket });
    await st.put('p/ab/env.webp', Buffer.from('e'), { contentType: 'image/webp' });
    expect(s.fake.objectList()[0]!.key).toBe('files/p/ab/env.webp');
  });
});

describe('SpacesStore under MEDIA_S3_PREFIX (a folder of a shared bucket)', () => {
  const PREFIX = 'ecms/media';
  /** the backups' objects beside the media: rclone crypt names (26 base32 characters a segment), and a key at the root */
  const OTHERS = ['ecms/5lidke5fnjn7vn9g3461urss1c/2dts3h1dv8c17p747cv6nacn3c/pb7nadeoon62guhh50usm3n8tc', 'ecms/m17ln7atlqe7hbg1qm9nv2u9q0/p12k133po7tnj0drdt56nohnsc', 'files/p/ab/x-640.webp', 'ecms/mediax/files/p/ab/x-640.webp'];
  const seedOthers = () => {
    for (const key of OTHERS) {
      s.fake.objects.set(key, { key, acl: key.startsWith('files/') ? 'public-read' : 'private', bytes: Buffer.from(`other ${key}`), md5: md5(`other ${key}`), contentType: 'application/octet-stream', cacheControl: null, lastModified: new Date() });
    }
  };
  const othersIntact = () => {
    for (const key of OTHERS) expect(s.fake.objects.get(key)?.bytes.toString(), key).toBe(`other ${key}`);
  };
  /**
   * every request named a key (or listed a prefix) below the media folder — but a DeleteObjects POST (`?delete`, its
   * keys in the body: own() checks each), which the fake has no answer for (it falls back to one DELETE each)
   */
  const allBelowPrefix = () => {
    expect(s.fake.calls.length).toBeGreaterThan(0);
    for (const c of s.fake.calls.filter((x) => x.method !== 'POST')) {
      if (c.op === 'list') expect(c.prefix, JSON.stringify(c)).toMatch(/^ecms\/media\/(files|private)\//);
      else expect(c.key, JSON.stringify(c)).toMatch(/^ecms\/media\/(files|private)\/./);
    }
  };

  it('public: <prefix>/files/<key>, served by the CDN at <cdn>/<prefix>/files/<key>; private: <prefix>/private/<key>, refused there', async () => {
    seedOthers();
    const pub = store('public', { prefix: PREFIX });
    const priv = store('private', { prefix: PREFIX });
    expect(pub).toMatchObject({ root: 'ecms/media/', prefix: 'ecms/media/files/', bucket: env.bucket });
    expect(priv).toMatchObject({ root: 'ecms/media/', prefix: 'ecms/media/private/' });
    expect(pub.bucketKey('p/ab/x-640.webp')).toBe('ecms/media/files/p/ab/x-640.webp');
    const bytes = Buffer.from('RIFF....WEBPVP8 in the folder');
    await pub.put('p/ab/x-640.webp', bytes, { contentType: 'image/webp' });
    await priv.put('t7/wa/ab/m.ogg', Buffer.from('voice'), { contentType: 'audio/ogg' });
    expect(s.fake.objects.get('ecms/media/files/p/ab/x-640.webp')).toMatchObject({ acl: 'public-read', cacheControl: PUBLIC_CACHE_CONTROL, md5: md5(bytes) });
    expect(s.fake.objects.get('ecms/media/private/t7/wa/ab/m.ogg')).toMatchObject({ acl: 'private' });
    const cdn = await fetch(`${s.cdnBase}/${PREFIX}/files/p/ab/x-640.webp`);
    expect(cdn.status).toBe(200);
    expect(Buffer.from(await cdn.arrayBuffer())).toEqual(bytes);
    expect((await fetch(`${s.cdnBase}/${PREFIX}/private/t7/wa/ab/m.ogg`)).status).toBe(403);
    expect(await pub.get('p/ab/x-640.webp')).toEqual(bytes);
    expect((await pub.headFresh('p/ab/x-640.webp'))!.etag).toBe(md5(bytes));
    expect(await priv.get('t7/wa/ab/m.ogg')).toEqual(Buffer.from('voice'));
    const o = await priv.open('t7/wa/ab/m.ogg');
    expect(o?.bytes).toBe(5);
    o!.body.destroy();
    // the same name at the bucket's root (another object) is not this store's
    const root = s.fake.objects.get('files/p/ab/x-640.webp')!;
    expect(root.bytes.toString()).toBe('other files/p/ab/x-640.webp');
    await pub.delete(['p/ab/x-640.webp']);
    await priv.delete(['t7/wa/ab/m.ogg', 't7/wa/ab/none.ogg']);
    expect(s.fake.objectList('ecms/media/')).toEqual([]);
    othersIntact();
    allBelowPrefix();
  });

  it('lists its own folder only: never the bucket\'s root, never a key a listing answer names outside it', async () => {
    seedOthers();
    const pub = store('public', { prefix: PREFIX });
    for (const k of ['p/ab/1-640.webp', 'p/cd/2-640.webp']) await pub.put(k, Buffer.from(k), { contentType: 'image/webp' });
    const all: string[] = [];
    for await (const o of pub.list()) all.push(o.key);
    expect(all).toEqual(['p/ab/1-640.webp', 'p/cd/2-640.webp']);
    const some: string[] = [];
    for await (const o of pub.list('p/cd/')) some.push(o.key);
    expect(some).toEqual(['p/cd/2-640.webp']);
    const priv: string[] = [];
    for await (const o of store('private', { prefix: PREFIX }).list()) priv.push(o.key);
    expect(priv).toEqual([]);
    expect(s.fake.calls.filter((c) => c.op === 'list').map((c) => c.prefix)).toEqual(['ecms/media/files/', 'ecms/media/files/p/cd/', 'ecms/media/private/']);
    allBelowPrefix();
    othersIntact();
    // an endpoint whose answer names keys outside the folder (the backups', the root's): ignored
    const liar = createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${
      [...OTHERS, 'ecms/media/private/t1/wa/x', 'ecms/media/files/p/ab/ok-640.webp'].map((k) => `<Contents><Key>${k}</Key><Size>1</Size><ETag>"${md5(k)}"</ETag></Contents>`).join('')}</ListBucketResult>`));
    await new Promise<void>((r) => liar.listen(0, '127.0.0.1', r));
    try {
      const listed: string[] = [];
      for await (const o of store('public', { prefix: PREFIX, endpoint: `http://127.0.0.1:${(liar.address() as { port: number }).port}` }).list()) listed.push(o.key);
      expect(listed).toEqual(['p/ab/ok-640.webp']);
    } finally {
      await new Promise((r) => liar.close(r));
    }
  });

  it('no request can name a key outside the folder: a key that would escape is refused before any request', async () => {
    seedOthers();
    const pub = store('public', { prefix: PREFIX });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (const bad of ['../../5lidke5fnjn7vn9g3461urss1c/x', '../private/t7/wa/x', 'p/../../../files/p/ab/x-640.webp', '/ecms/5lidke5fnjn7vn9g3461urss1c', './x', 'p/./x', 'p//x', '']) {
        await expect(pub.put(bad, Buffer.from('x'), { contentType: 'image/webp' }), bad).rejects.toThrow(/bad key/);
        await expect(pub.get(bad), bad).rejects.toThrow(/bad key/);
        await expect(pub.head(bad), bad).rejects.toThrow(/bad key/);
        await expect(pub.open(bad), bad).rejects.toThrow(/bad key/);
        await pub.delete([bad, `${bad}/y`]);
      }
      for (const bad of ['../', '../../', '/ecms/']) await expect((async () => { for await (const _ of pub.list(bad)) void _; })(), bad).rejects.toThrow(/bad key/);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    // the guard under every request URL: a bucket key outside the store's own prefix never becomes a request
    const url = (bk: string) => (pub as unknown as { url(bucketKey: string): string }).url(bk);
    for (const outside of OTHERS.concat(['ecms/media/private/t7/wa/x', 'ecms/media/files/', 'ecms/media/files/../x', 'ecms/media/files/p//x', 'ecms/media/files/p\\x', 'ecms/media'])) {
      expect(() => url(outside), outside).toThrow('object store: outside the prefix');
    }
    expect(url('ecms/media/files/p/ab/x-640.webp')).toBe(`${s.endpoint}/${env.bucket}/ecms/media/files/p/ab/x-640.webp`);
    expect(s.fake.calls).toEqual([]);
    othersIntact();
  });

  it('a prefix must be a plain folder: lowercase, no leading or trailing slash, no //, no ., at most 100 characters', async () => {
    for (const bad of ['/ecms/media', 'ecms/media/', 'ecms//media', 'ecms/../x', '..', 'ecms/./media', 'Ecms/media', 'ecms media', 'ecms/me"dia', 'ecms\\media', `${'a'.repeat(96)}/bcde`]) {
      expect(() => store('public', { prefix: bad }), bad).toThrow(/MEDIA_S3_PREFIX is not a prefix/);
    }
    for (const ok of ['ecms/media', 'media', 'a/b/c_d-e', `${'a'.repeat(95)}/bcde`]) expect(store('public', { prefix: ok }).root).toBe(`${ok}/`);
    expect(store('public', { prefix: '' })).toMatchObject({ root: '', prefix: 'files/' });
    const { parseEnv } = await import('../../src/config/env.js');
    const e = parseEnv({ ...process.env, MEDIA_S3_ENDPOINT: s.endpoint, MEDIA_S3_REGION: env.region, MEDIA_S3_BUCKET: env.bucket, MEDIA_S3_PREFIX: PREFIX, MEDIA_S3_KEY: env.key, MEDIA_S3_SECRET: env.secret });
    expect(spacesConfigFromEnv(e).prefix).toBe(PREFIX);
    const st = new SpacesStore('private', spacesConfigFromEnv(e));
    await st.put('t1/wa/x', Buffer.from('x'), { contentType: 'text/plain' });
    expect(s.fake.objectList().map((o) => o.key)).toEqual(['ecms/media/private/t1/wa/x']);
    expect(spacesConfigFromEnv(parseEnv({ ...process.env, MEDIA_S3_ENDPOINT: s.endpoint, MEDIA_S3_REGION: env.region, MEDIA_S3_BUCKET: env.bucket, MEDIA_S3_KEY: env.key, MEDIA_S3_SECRET: env.secret })).prefix).toBe('');
  });
});

/**
 * A front for the fake that also answers DeleteObjects (POST /<bucket>?delete, Quiet) — signature checked by the fake's
 * own verifier, Content-MD5 checked, `…locked…` keys answered AccessDenied — and passes every other request through.
 */
async function deleteObjectsFront(back: FakeS3Servers): Promise<{ endpoint: string; batches: string[][]; close: () => Promise<void> }> {
  const batches: string[][] = [];
  const read = (req: IncomingMessage) => new Promise<Buffer>((r) => {
    const c: Buffer[] = [];
    req.on('data', (x: Buffer) => c.push(x));
    req.on('end', () => r(Buffer.concat(c)));
  });
  const server: Server = createServer((req, res) => {
    void (async () => {
      const body = await read(req);
      const url = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'POST' && url.searchParams.has('delete')) {
        const bad = back.fake.verifySigV4('POST', url.pathname, url.search, req.headers, body);
        if (bad || req.headers['content-md5'] !== md5(body, 'base64')) return void res.writeHead(403).end(`<Error><Code>${bad ?? 'BadDigest'}</Code></Error>`);
        const keys = [...body.toString().matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1]!);
        batches.push(keys);
        const errors = keys.filter((k) => k.includes('locked'));
        for (const k of keys) if (!k.includes('locked')) back.fake.objects.delete(k);
        return void res.writeHead(200, { 'content-type': 'application/xml' })
          .end(`<?xml version="1.0" encoding="UTF-8"?><DeleteResult>${errors.map((k) => `<Error><Key>${k}</Key><Code>AccessDenied</Code><Message>no</Message></Error>`).join('')}</DeleteResult>`);
      }
      const up = new URL(back.endpoint);
      const p = httpRequest({ host: up.hostname, port: up.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      p.on('error', () => res.writeHead(502).end());
      p.end(body);
    })();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`, batches,
    close: () => new Promise<void>((r) => {
      server.closeAllConnections();
      server.close(() => r());
    }),
  };
}
