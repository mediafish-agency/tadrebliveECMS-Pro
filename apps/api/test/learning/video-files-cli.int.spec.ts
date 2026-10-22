/**
 * cli/learning-files.ts — the disk → bucket copy of «التعلّم»'s files (the production checklist's step 4): a center whose
 * PDFs and video sources live on the disk (LocalLearnStore) and the fake learning bucket. --dry-run writes nothing;
 * --copy sends each at its SAME key, private, a large one in multipart parts, and checks size / MD5 / the stored sha256;
 * a second --copy skips them; --verify; the disk copy is never deleted; --pull brings a missing one back; skipped: deleted
 * rows, uploads in progress, staged `up/` objects; refused: a disk file that is not the row's size.
 */
import { openPortalWorld, tenantRecord } from '../portal/fixtures.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { learningFiles } from '../../src/cli/learning-files.js';
import { LocalLearnStore } from '../../src/core/storage/learn-store.js';
import { SpacesStore } from '../../src/core/storage/spaces-store.js';
import type { TenantConn } from '../../src/db/types.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';

const world = await openPortalWorld();
let s3: FakeS3Servers;
let dir = '';
let disk: LocalLearnStore;
let bucket: SpacesStore;
const t = tenantRecord(1);
const keys = { pdf: '', video: '', missing: '', wrong: '', deleted: '', uploading: '' };
const lines: string[] = [];
const run = (mode: string) => learningFiles([mode], { bucket, disk, centers: [{ id: 1, slug: t.slug, dbName: t.dbName }], conn: () => world.db as unknown as TenantConn, log: (l) => lines.push(l) });

async function file(key: string, bytes: Buffer, row: { kind: 'pdf' | 'video'; status?: string; srcBytes?: number; deleted?: boolean; sha?: boolean }): Promise<void> {
  const p = disk.path(key);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, bytes);
  await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, src_sha256, deleted_at)
    values (${row.kind}, ${row.status ?? 'ready'}, 'ملف', ${key}, ${row.srcBytes ?? bytes.length}, ${row.sha ? createHash('sha256').update(bytes).digest('hex') : null}, ${row.deleted ? new Date().toISOString() : null}::timestamptz)`);
}

beforeAll(async () => {
  if (!world.up) return;
  dir = await mkdtemp(join(tmpdir(), 'lrn-files-'));
  disk = new LocalLearnStore(() => join(dir, 'learning'));
  s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = 'ecms-learn';
  bucket = new SpacesStore('private', { endpoint: s3.endpoint, region: s3.fake.env.region, bucket: 'ecms-learn', key: s3.fake.env.key, secret: s3.fake.env.secret, prefix: '', storePrefix: '' });
  keys.pdf = 'doc/t1/11/a1b2.pdf';
  keys.video = 'src/t1/12/c3d4';
  keys.missing = 'doc/t1/13/gone.pdf';
  keys.wrong = 'doc/t1/14/short.pdf';
  keys.deleted = 'doc/t1/15/del.pdf';
  keys.uploading = 'src/t1/16/up';
  await file(keys.pdf, Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(200_000)]), { kind: 'pdf', sha: true });
  await file(keys.video, randomBytes(70 * 1024 * 1024 + 123), { kind: 'video', status: 'uploaded' });
  await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes) values ('pdf', 'ready', 'مفقود', ${keys.missing}, 100)`);
  await file(keys.wrong, randomBytes(50), { kind: 'pdf', srcBytes: 80 });
  await file(keys.deleted, randomBytes(30), { kind: 'pdf', deleted: true });
  await file(keys.uploading, randomBytes(30), { kind: 'video', status: 'uploading' });
  await mkdir(join(dir, 'learning', 'up', 'doc', 't1', '17'), { recursive: true });
  await writeFile(join(dir, 'learning', 'up', 'doc', 't1', '17', 'staged.pdf'), randomBytes(10));
});

afterAll(async () => {
  await s3?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);

describe.skipIf(!world.up)('learning-files: disk → bucket', () => {
  it('--dry-run lists the files and their (same) keys; nothing is written', async () => {
    lines.length = 0;
    expect(await run('--dry-run')).toBe(1); // the wrong-size file is an error
    const out = lines.join('\n');
    expect(out).toContain(`${keys.pdf} (0.2 MiB) → bucket ${keys.pdf}`);
    expect(out).toContain(`${keys.video} (70.0 MiB) → bucket ${keys.video}`);
    expect(out).toContain(`${keys.missing}: not on the disk nor in the bucket`);
    expect(out).toContain(`✗ ${keys.wrong}: the disk file has 50 bytes, the row says 80`);
    expect(out).not.toContain(keys.deleted);
    expect(out).not.toContain(keys.uploading);
    expect(out).not.toMatch(/X-Amz|Signature|fakesecret/);
    expect(s3.fake.objects.size).toBe(0);
  });

  it('--copy: private, same keys, multipart for the large one, checked; again: skipped; --verify; the disk keeps its copy', async () => {
    lines.length = 0;
    expect(await run('--copy')).toBe(1); // still the wrong-size one
    const pdf = s3.fake.objects.get(keys.pdf)!;
    expect(pdf).toMatchObject({ acl: 'private', contentType: 'application/pdf' });
    expect(pdf.bytes.equals(await readFile(disk.path(keys.pdf)))).toBe(true);
    const video = s3.fake.objects.get(keys.video)!;
    expect(video.acl).toBe('private');
    expect(video.bytes.length).toBe(70 * 1024 * 1024 + 123);
    expect(video.md5).toMatch(/-5$/); // five 16 MiB parts
    expect(s3.fake.calls.filter((c) => c.op === 'multipart').length).toBeGreaterThan(5);
    expect([...s3.fake.objects.keys()].sort()).toEqual([keys.video, keys.pdf].sort());
    expect(lines.join('\n')).toContain('copied 2, already in the bucket 0');
    lines.length = 0;
    expect(await run('--copy')).toBe(1);
    expect(lines.join('\n')).toContain('copied 0, already in the bucket 2');
    await world.db.execute(sql`update lrn_media set src_bytes = 50 where src_key = ${keys.wrong}`);
    lines.length = 0;
    expect(await run('--copy')).toBe(0);
    lines.length = 0;
    expect(await run('--verify')).toBe(1); // the missing file is in neither place
    expect(lines.join('\n')).toContain(`✗ ${keys.missing}: not in the bucket`);
    expect(lines.join('\n')).toContain('3 / 4 in the bucket');
    for (const k of [keys.pdf, keys.video, keys.wrong]) expect((await stat(disk.path(k))).isFile()).toBe(true);
    expect(s3.fake.objects.has('up/doc/t1/17/staged.pdf')).toBe(false);
  });

  it('a disk file that is not the bytes the upload stored (sha256) is refused; --pull brings back a file the disk lost', async () => {
    const tampered = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(1000)]);
    await file('doc/t1/18/t.pdf', tampered, { kind: 'pdf', sha: true });
    await writeFile(disk.path('doc/t1/18/t.pdf'), Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(1000)]));
    lines.length = 0;
    expect(await run('--copy')).toBe(1);
    expect(lines.join('\n')).toContain('doc/t1/18/t.pdf: the disk file is not the bytes the upload stored (sha256)');
    await world.db.execute(sql`delete from lrn_media where src_key = 'doc/t1/18/t.pdf'`);
    const before = await readFile(disk.path(keys.pdf));
    await rm(disk.path(keys.pdf));
    lines.length = 0;
    expect(await run('--pull')).toBe(0);
    expect((await readFile(disk.path(keys.pdf))).equals(before)).toBe(true);
    expect(lines.join('\n')).toContain('pulled 1');
  });
});
