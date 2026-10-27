/**
 * A wiped center's files (platform/wipe/storage-purge.ts; center-wipe.ts): `t5/` is purged while `t50/` and the
 * platform's `p/` stay — on the disk (public and private media roots, the learning folder, IMPORT_DIR) and in the buckets
 * (SpacesStore / the learning bucket / the video prefixes against the fake Spaces, test/fakes/fake-s3.ts); after each
 * delete the prefix is LISTED again and must be empty (a store that leaves something fails the purge). The new
 * list / deletePrefix of the stores take a folder prefix only (`…/`).
 */
import '../../core/test-env.js';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_S3_DEFAULT_ENV, startFakeS3, type FakeS3Servers } from '../../fakes/fake-s3.js';

const roots = vi.hoisted(() => {
  const base = `${process.env['TMPDIR'] ?? '/tmp'}/ecms-purge-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  process.env['IMPORT_DIR'] = `${base}/imports`;
  return { base };
});

const { LocalLearnStore, setLearnStoreForTests, SpacesLearnStore } = await import('../../../src/core/storage/learn-store.js');
const { assertObjectPrefix, setLocalMediaRootsForTests, setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { SpacesStore } = await import('../../../src/core/storage/spaces-store.js');
const { setVideoStoreForTests } = await import('../../../src/learning/video/video-store.js');
const { purgeStorage, StoragePurgeError } = await import('../../../src/platform/wipe/storage-purge.js');

const base = roots.base;
const pub = join(base, 'files');
const priv = join(base, 'private');
const learn = join(base, 'learning');
const imports = join(base, 'imports');
const put = (root: string, rel: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), 'x');
};
const tree = (root: string): string[] => {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), `${rel}${e.name}/`);
      else out.push(`${rel}${e.name}`);
    }
  };
  walk(root, '');
  return out.sort();
};

const HEX5 = 'a'.repeat(32);
const HEX50 = 'b'.repeat(32);
let s3: FakeS3Servers;
/** an object straight into the fake bucket (no request) */
const seed = (key: string) => s3.fake.objects.set(key, {
  key, acl: 'public-read', bytes: Buffer.from('x'), md5: '9dd4e461268c8034f5c8564e155c67a6', contentType: 'application/octet-stream', cacheControl: null, lastModified: new Date(),
});
const cfg = () => ({ endpoint: s3.endpoint, region: FAKE_S3_DEFAULT_ENV.region, bucket: FAKE_S3_DEFAULT_ENV.bucket, key: FAKE_S3_DEFAULT_ENV.key, secret: FAKE_S3_DEFAULT_ENV.secret });

beforeAll(async () => {
  s3 = await startFakeS3();
});
afterAll(async () => {
  setLocalMediaRootsForTests({ public: null, private: null });
  setMediaStorageForTests(null);
  setLearnStoreForTests(null);
  setVideoStoreForTests(undefined);
  await s3.close();
  rmSync(base, { recursive: true, force: true });
});

describe('the store prefixes', () => {
  it('take a folder only', () => {
    expect(() => assertObjectPrefix('t5/')).not.toThrow();
    for (const bad of ['t5', '/', '../', 't5/../', '', '/t5/']) expect(() => assertObjectPrefix(bad), bad).toThrow();
  });
});

describe('purgeStorage on the disk (MEDIA_STORAGE=local, the learning disk) + the video bucket', () => {
  beforeEach(() => {
    rmSync(base, { recursive: true, force: true });
    setMediaStorageForTests('local');
    setLocalMediaRootsForTests({ public: pub, private: priv });
    setLearnStoreForTests(new LocalLearnStore(() => learn));
    setVideoStoreForTests({ bucket: { ...cfg(), prefix: '', storePrefix: '' }, cdnBase: 'http://cdn.invalid' });
    s3.fake.reset();
    for (const rel of ['t5/ab/1.webp', 't5/lrn/cd/2.svg', 't5/logo.png', 't50/ab/3.webp', 'p/ab/4.webp']) put(pub, rel);
    for (const rel of ['t5/wa/in/2026/10/a.jpg', 't50/wa/in/2026/10/b.jpg']) put(priv, rel);
    for (const rel of ['doc/t5/1/x.pdf', 'src/t5/2/y', 'up/src/t5/3/z', 'up/doc/t5/4/w.pdf', 'doc/t50/1/x.pdf', '.mpu/u1/1']) put(learn, rel);
    for (const rel of ['wipe-me/job1/meta.json', 'wipe-me/job1/rows.ndjson', 'wipe-me5/job2/meta.json']) put(imports, rel);
  });

  it('deletes t5/ everywhere and keeps t50/, p/ and the other centers', async () => {
    const video = (await import('../../../src/learning/video/video-store.js')).videoStore()!;
    // the video bucket: this center's two prefixes, another center's one
    expect(video).not.toBeNull();
    for (const k of [`lrn/v/${HEX5}/a1/720p/00001.m4s`, `lrn/v/${HEX5}/a2/720p/00001.m4s`, `lrn/v/${HEX50}/a1/720p/00001.m4s`]) seed(k);
    const r = await purgeStorage({ id: 5, slug: 'wipe-me' }, [`lrn/v/${HEX5}/`]);
    expect(tree(pub)).toEqual(['p/ab/4.webp', 't50/ab/3.webp']);
    expect(tree(priv)).toEqual(['t50/wa/in/2026/10/b.jpg']);
    expect(tree(learn)).toEqual(['.mpu/u1/1', 'doc/t50/1/x.pdf']);
    expect(tree(imports)).toEqual(['wipe-me5/job2/meta.json']);
    expect(s3.fake.objectList('lrn/').map((o) => o.key)).toEqual([`lrn/v/${HEX50}/a1/720p/00001.m4s`]);
    expect(r.files).toBe(3 + 1 + 4 + 2 + 2);
    expect(r.targets.map((x) => `${x.store}:${x.prefix}:${x.deleted}`)).toEqual([
      'public:t5/:3', 'private:t5/:1', 'learning:doc/t5/:1', 'learning:src/t5/:1', 'learning:up/doc/t5/:1', 'learning:up/src/t5/:1', `video:lrn/v/${HEX5}/:2`, 'imports:wipe-me/:2',
    ]);
    // again: nothing left, nothing more
    expect((await purgeStorage({ id: 5, slug: 'wipe-me' }, [`lrn/v/${HEX5}/`])).files).toBe(0);
  });

  it('a store that leaves something fails the purge; a bad video prefix is refused', async () => {
    const real = new LocalLearnStore(() => learn);
    setLearnStoreForTests(Object.assign(Object.create(real) as typeof real, { deletePrefix: async () => 0 }));
    await expect(purgeStorage({ id: 5, slug: 'wipe-me' })).rejects.toBeInstanceOf(StoragePurgeError);
    setLearnStoreForTests(real);
    await expect(purgeStorage({ id: 5, slug: 'wipe-me' }, ['lrn/v/'])).rejects.toThrow(/not a video prefix/);
  });
});

describe('deletePrefix in the buckets (the fake Spaces)', () => {
  beforeEach(() => s3.fake.reset());

  it('SpacesStore: t5/ goes, t50/ and p/ stay (public and private)', async () => {
    const media = new SpacesStore('public', cfg(), { retryMs: 10 });
    const inbox = new SpacesStore('private', cfg(), { retryMs: 10 });
    for (const k of ['t5/ab/1.webp', 't5/x/y/z.png', 't50/ab/2.webp', 'p/ab/3.webp']) await media.put(k, Buffer.from(k), { contentType: 'image/webp' });
    for (const k of ['t5/wa/a.jpg', 't50/wa/b.jpg']) await inbox.put(k, Buffer.from(k), { contentType: 'image/jpeg' });
    expect(await media.deletePrefix('t5/')).toBe(2);
    expect(await inbox.deletePrefix('t5/')).toBe(1);
    expect(s3.fake.objectList('').map((o) => o.key)).toEqual(['files/p/ab/3.webp', 'files/t50/ab/2.webp', 'private/t50/wa/b.jpg']);
    const left: string[] = [];
    for await (const o of media.list('t5/')) left.push(o.key);
    expect(left).toEqual([]);
    // every listing named the folder with its slash
    expect(s3.fake.calls.filter((c) => c.op === 'list').map((c) => c.prefix)).toEqual(expect.arrayContaining(['files/t5/', 'private/t5/']));
    await expect(media.deletePrefix('t5')).rejects.toThrow();
  });

  it('the learning bucket: doc/t5/ and up/src/t5/ go, doc/t50/ stays; only a center folder is taken', async () => {
    const store = new SpacesLearnStore(cfg());
    for (const k of ['doc/t5/1/a.pdf', 'up/src/t5/2/b', 'doc/t50/1/c.pdf']) seed(k);
    expect(await store.deletePrefix('doc/t5/')).toBe(1);
    expect(await store.deletePrefix('up/src/t5/')).toBe(1);
    expect(s3.fake.objectList('').map((o) => o.key)).toEqual(['doc/t50/1/c.pdf']);
    for (const bad of ['doc/', 'lrn/v/', 'doc/t5', 'doc/t0/', 'p/']) expect(() => store.deletePrefix(bad), bad).toThrow();
  });
});
