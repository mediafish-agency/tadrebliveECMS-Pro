/**
 * The media CLIs against the fake Spaces + CDN (test/fakes/fake-s3.ts) and a temporary FILES_DIR:
 *  - media-migrate: --dry-run writes nothing; --copy sends only the stored media names (public-read, immutable,
 *    Content-MD5), is idempotent and survives a failure (run again); --verify finds a missing or different copy;
 *    --prune-local refuses while MEDIA_STORAGE is local, removes only files whose bucket copy has the same bytes and is
 *    old enough, and nothing else; --pull brings back what the disk lacks, checks the MD5, writes as the API does,
 *    ignores any other key (no way out of FILES_DIR); usage errors;
 *  - media-check: every probe passes on a well-set bucket and cleans up; a CDN that does not serve, a bucket anyone can
 *    list, a CDN that serves private files and refused credentials each fail their line — never printing a secret.
 */
import '../core/test-env.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_S3_DEFAULT_ENV, startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';
import { mediaCheck } from '../../src/cli/media-check.js';
import { mediaMigrate, STORED_MEDIA_RE } from '../../src/cli/media-migrate.js';
import { UsageError } from '../../src/cli/run.js';
import { PUBLIC_CACHE_CONTROL } from '../../src/core/storage/object-store.js';
import { SpacesStore, type SpacesConfig } from '../../src/core/storage/spaces-store.js';

const env = FAKE_S3_DEFAULT_ENV;
let s3: FakeS3Servers;
let cfg: SpacesConfig;
let root = '';
const md5 = (b: Buffer | string) => createHash('md5').update(b).digest('hex');
const A = `p/ab/${'ab'.repeat(32)}-640.webp`;
const B = `t7/cd/${'cd'.repeat(32)}-logo.png`;
const C = `t12/ef/${'ef'.repeat(32)}-og.jpg`;
const bytesOf = (rel: string) => Buffer.from(`bytes of ${rel}`);
const put = (rel: string, body = bytesOf(rel)) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), body);
};
const DAY = 86_400_000;

async function run(argv: string[], o: { kind?: 'local' | 'spaces'; now?: number; bucket?: SpacesStore } = {}): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await mediaMigrate(argv, { bucket: o.bucket ?? new SpacesStore('public', cfg, { retryMs: 5 }), root, kind: o.kind ?? 'local', now: o.now ? () => o.now! : undefined, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}

beforeAll(async () => {
  s3 = await startFakeS3();
  cfg = { endpoint: s3.endpoint, region: env.region, bucket: env.bucket, key: env.key, secret: env.secret };
});
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ecms-media-cli-'));
});
afterEach(() => {
  s3.fake.reset();
  rmSync(root, { recursive: true, force: true });
});
afterAll(() => s3.close());

describe('media-migrate', () => {
  it('the stored names are the API\'s patterns only', () => {
    for (const ok of [A, B, C, `p/00/${'0'.repeat(64)}-og.jpg`]) expect(STORED_MEDIA_RE.test(ok), ok).toBe(true);
    for (const bad of ['p/ab/x-640.webp', `p/ab/${'ab'.repeat(32)}-640.webp.tmp`, `p/ab/${'ab'.repeat(32)}-640.webp.1a2b3c4d5e6f.tmp`, `../p/ab/${'ab'.repeat(32)}-640.webp`,
      `p/ab/../${'ab'.repeat(32)}-640.webp`, `__media-check/x.txt`, `t0/ab/${'ab'.repeat(32)}-640.webp`, `p/ab/${'ab'.repeat(32)}-logo.svg`]) expect(STORED_MEDIA_RE.test(bad), bad).toBe(false);
  });

  it('--dry-run counts what --copy would send; --copy sends the stored names only, public-read and immutable; again: nothing to send', async () => {
    for (const rel of [A, B, C]) put(rel);
    put('p/ab/upload.1a2b3c4d5e6f.tmp', Buffer.from('half a file'));
    put('notes.txt', Buffer.from('x'));
    const dry = await run(['--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain('local: 3 stored media files');
    expect(dry.out).toContain('other files left alone: 2');
    expect(dry.out).toContain('would copy 3 (3 missing, 0 different); already in the bucket 0');
    expect(s3.fake.calls.filter((c) => c.op === 'put')).toEqual([]);

    const copy = await run(['--copy']);
    expect(copy.code).toBe(0);
    expect(copy.out).toContain('copied 3');
    const objects = s3.fake.objectList();
    expect(objects.map((o) => o.key).sort()).toEqual([`files/${A}`, `files/${B}`, `files/${C}`].sort());
    for (const o of objects) {
      expect(o).toMatchObject({ acl: 'public-read', cacheControl: PUBLIC_CACHE_CONTROL, md5: md5(bytesOf(o.key.slice(6))) });
    }
    expect(Object.fromEntries(objects.map((o) => [o.key, o.contentType]))).toEqual({ [`files/${A}`]: 'image/webp', [`files/${B}`]: 'image/png', [`files/${C}`]: 'image/jpeg' });
    s3.fake.calls = [];
    const again = await run(['--copy']);
    expect(again.out).toContain('copied 0 (0.0 MB), already in the bucket 3, failed 0');
    expect(s3.fake.calls.map((c) => c.op)).toEqual(['head', 'head', 'head']);
  });

  it('--copy after a failure: exit 1 with the file named; the next run sends what is left', async () => {
    for (const rel of [A, B]) put(rel);
    // 4 tries in all (each PUT is retried once): 3 failures leave exactly one file failed twice
    await fetch(`${s3.endpoint}/__faults`, { method: 'POST', body: JSON.stringify({ op: 'put', kind: 'http500', times: 3 }) });
    const first = await run(['--copy']);
    expect(first.code).toBe(1);
    expect(first.out).toMatch(/✗ (p|t7)\/.*HTTP 500 InternalError/);
    expect(first.out).toContain('failed 1');
    const second = await run(['--copy']);
    expect(second.code).toBe(0);
    expect(second.out).toContain('copied 1');
    expect((await run(['--verify'])).code).toBe(0);
  });

  it('--verify: every file in the bucket with its bytes, else exit 1 naming it', async () => {
    for (const rel of [A, B, C]) put(rel);
    await run(['--copy']);
    expect((await run(['--verify'])).out).toContain('verified 3 of 3: 0 missing, 0 different');
    s3.fake.objects.delete(`files/${B}`);
    const o = s3.fake.objects.get(`files/${C}`)!;
    s3.fake.objects.set(`files/${C}`, { ...o, bytes: Buffer.from('other'), md5: md5('other') });
    const v = await run(['--verify']);
    expect(v.code).toBe(1);
    expect(v.out).toContain('verified 1 of 3: 1 missing, 1 different');
    expect(v.out).toContain(`✗ ${B}: not in the bucket`);
    expect(v.out).toContain(`✗ ${C}: the bucket holds other bytes`);
  });

  it('--prune-local: refused while the storage is local; then only files whose same bytes the bucket has held for N days', async () => {
    for (const rel of [A, B, C]) put(rel);
    put('notes.txt', Buffer.from('x'));
    await run(['--copy']);
    const refused = await run(['--prune-local'], { kind: 'local' });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('REFUSED: MEDIA_STORAGE is not spaces');
    const young = await run(['--prune-local', '--min-age-days', '14'], { kind: 'spaces' });
    expect(young.out).toContain('removed 0 (0.0 MB); kept: 3 in the bucket for less than 14 days');
    for (const rel of [A, B, C]) expect(existsSync(join(root, rel))).toBe(true);
    // C's copy in the bucket is not the file on disk: kept, and said
    const o = s3.fake.objects.get(`files/${C}`)!;
    s3.fake.objects.set(`files/${C}`, { ...o, md5: md5('other') });
    const later = await run(['--prune-local'], { kind: 'spaces', now: Date.now() + 15 * DAY });
    expect(later.code).toBe(1);
    expect(later.out).toContain('removed 2');
    expect(later.out).toContain('1 with other bytes in the bucket, 0 not in the bucket');
    expect(later.out).toContain(`✗ ${C}: the bucket holds other bytes: kept`);
    expect(existsSync(join(root, A))).toBe(false);
    expect(existsSync(join(root, B))).toBe(false);
    expect(existsSync(join(root, C))).toBe(true);
    expect(existsSync(join(root, 'notes.txt'))).toBe(true);
    // a file the bucket lacks (deleted in the library since the flip, or never copied): kept and counted, no failure
    s3.fake.objects.set(`files/${C}`, o);
    s3.fake.objects.delete(`files/${A}`);
    put(A);
    const absent = await run(['--prune-local'], { kind: 'spaces', now: Date.now() + 15 * DAY });
    expect(absent.code).toBe(0);
    expect(absent.out).toContain('removed 1');
    expect(absent.out).toContain('0 with other bytes in the bucket, 1 not in the bucket');
    expect(existsSync(join(root, C))).toBe(false);
    const gone = await run(['--prune-local'], { kind: 'spaces', now: Date.now() + 15 * DAY });
    expect(gone.out).toContain('removed 0 (0.0 MB); kept: 0 in the bucket for less than 14 days, 0 with other bytes in the bucket, 1 not in the bucket');
    expect(gone.out).toContain('--verify` lists them');
    expect(existsSync(join(root, A))).toBe(true);
    for (const bad of [['--prune-local', '--min-age-days', '0'], ['--prune-local', '--min-age-days', 'x'], ['--copy', '--min-age-days', '3']]) {
      await expect(run(bad, { kind: 'spaces' }), bad.join(' ')).rejects.toBeInstanceOf(UsageError);
    }
  });

  it('--pull: the bucket\'s stored names back to disk (MD5 checked, 0644), what is there kept; any other key ignored', async () => {
    const bucket = new SpacesStore('public', cfg);
    for (const rel of [A, B, C]) await bucket.put(rel, bytesOf(rel), { contentType: 'image/webp' });
    await bucket.put('__media-check/probe.txt', Buffer.from('probe'), { contentType: 'text/plain' });
    await new SpacesStore('private', cfg).put('t7/wa/ab/m.ogg', Buffer.from('voice'), { contentType: 'audio/ogg' });
    // keys no API ever writes, some trying to leave FILES_DIR
    for (const key of ['files/p/../../../escape.webp', 'files/../escape.webp', 'files/p/ab/x.webp']) {
      s3.fake.objects.set(key, { key, acl: 'public-read', bytes: Buffer.from('x'), md5: md5('x'), contentType: 'image/webp', cacheControl: null, lastModified: new Date() });
    }
    put(A); // already on disk
    const pulled = await run(['--pull']);
    expect(pulled.code).toBe(0);
    expect(pulled.out).toContain('pulled 2');
    expect(pulled.out).toContain('already on disk 1');
    expect(pulled.out).toContain('other objects left alone: 4');
    for (const rel of [A, B, C]) expect(readFileSync(join(root, rel))).toEqual(bytesOf(rel));
    expect(statSync(join(root, B)).mode & 0o777).toBe(0o644);
    expect(existsSync(join(root, '__media-check'))).toBe(false);
    expect(existsSync(join(root, 't7/wa'))).toBe(false);
    expect(existsSync(join(root, '..', 'escape.webp'))).toBe(false);
    expect(s3.fake.calls.filter((c) => c.op === 'delete' || c.op === 'put').length).toBe(5); // the set-up's PUTs only
    // a download whose bytes are not the ETag: refused, nothing written
    rmSync(join(root, B));
    const o = s3.fake.objects.get(`files/${B}`)!;
    s3.fake.objects.set(`files/${B}`, { ...o, md5: md5('something else') });
    const bad = await run(['--pull']);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain(`✗ ${B}: the downloaded bytes do not match the ETag`);
    expect(existsSync(join(root, B))).toBe(false);
  });

  it('one mode, exactly', async () => {
    await expect(run([])).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--copy', '--verify'])).rejects.toBeInstanceOf(UsageError);
    await expect(run(['--copy', '--bogus'])).rejects.toThrow();
  });
});

/* ------------------------------------------------------------------ media-check */

/** A front for the fake that changes some answers (`override` returns true when it answered) and passes the rest on. */
async function front(override: (req: IncomingMessage, res: ServerResponse) => boolean): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (override(req, res)) return;
    const up = new URL(req.url!.startsWith('/__cdn') ? s3.cdnBase : s3.endpoint);
    const p = httpRequest({ host: up.hostname, port: up.port, path: req.url!.replace(/^\/__cdn/, ''), method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    p.on('error', () => res.writeHead(502).end());
    req.pipe(p);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => new Promise<void>((r) => {
      server.closeAllConnections();
      server.close(() => r());
    }),
  };
}

async function check(o: { config?: Partial<SpacesConfig>; cdnBase?: string } = {}): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await mediaCheck([], { config: { ...cfg, ...o.config }, cdnBase: o.cdnBase ?? `${s3.cdnBase}/`, log: (l) => lines.push(l), retryMs: 5 });
  return { code, out: lines.join('\n') };
}

describe('media-check', () => {
  it('a well-set bucket: every check passes, and the probes are gone', async () => {
    const r = await check();
    expect(r.code).toBe(0);
    expect(r.out.split('\n').filter((l) => l.startsWith('✓'))).toEqual([
      '✓ the key writes a public object',
      '✓ the CDN serves it (200, the same bytes, immutable)',
      '✓ the key writes a private object',
      '✓ the CDN refuses the private object (403)',
      '✓ an anonymous read of the private object is refused (403)',
      '✓ an anonymous listing of the bucket is refused (403, «Restrict File Listing»)',
      '✓ the key lists the bucket',
      '✓ the key deletes the probes (and they are gone)',
    ]);
    expect(r.out).toContain('every check passed');
    expect(s3.fake.objectList()).toEqual([]);
    const puts = s3.fake.calls.filter((c) => c.op === 'put').map((c) => c.key);
    expect(puts).toHaveLength(2);
    expect(puts[0]).toMatch(/^files\/__media-check\/[0-9a-f]{16}\.txt$/);
    expect(puts[1]).toMatch(/^private\/__media-check\/[0-9a-f]{16}\.txt$/);
  });

  it('a CDN that does not serve the public object: that line fails after its tries; the rest still run and clean up', async () => {
    const dead = await front((_req, res) => (res.writeHead(404).end(), true));
    try {
      const r = await check({ cdnBase: dead.url });
      expect(r.code).toBe(1);
      expect(r.out).toContain('✗ the CDN serves it (200, the same bytes, immutable): HTTP 404 after 5 tries');
      expect(r.out).toContain('✗ the CDN refuses the private object (403): HTTP 404');
      expect(r.out).toContain('✓ the key deletes the probes');
      expect(s3.fake.objectList()).toEqual([]);
    } finally {
      await dead.close();
    }
  });

  it('a bucket anyone can list, and a CDN that serves private files: both named', async () => {
    const open = await front((req, res) => {
      if (!req.headers.authorization && req.method === 'GET' && /\?list-type=2/.test(req.url ?? '')) return (res.writeHead(200, { 'content-type': 'application/xml' }).end('<ListBucketResult/>'), true);
      if (req.url?.startsWith('/__cdn/private/')) return (res.writeHead(200).end('leak'), true);
      return false;
    });
    try {
      const r = await check({ config: { endpoint: open.url }, cdnBase: `${open.url}/__cdn` });
      expect(r.code).toBe(1);
      expect(r.out).toContain('✗ an anonymous listing of the bucket is refused (403, «Restrict File Listing»): HTTP 200: anyone can list the bucket');
      expect(r.out).toContain('✗ the CDN refuses the private object (403): HTTP 200 (a private file must never be served)');
      expect(r.out).toContain('✓ the CDN serves it');
    } finally {
      await open.close();
    }
  });

  it('refused credentials: the writes fail, nothing is left, the output never holds the key or the secret', async () => {
    const r = await check({ config: { secret: 'wrong-secret-0000000000000000000000000000' } });
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ the key writes a public object: spaces put files/__media-check/');
    expect(r.out).toContain('HTTP 403 SignatureDoesNotMatch');
    for (const secret of ['wrong-secret-0000000000000000000000000000', env.secret, env.key]) expect(r.out).not.toContain(secret);
    expect(s3.fake.objectList()).toEqual([]);
  });

  it('MEDIA_CDN_BASE is required', async () => {
    await expect(mediaCheck([], { config: cfg, cdnBase: '', log: () => undefined })).rejects.toBeInstanceOf(UsageError);
  });
});
