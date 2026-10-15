/**
 * Local / Spaces parity of the media libraries (integration: throw-away `a5` databases from the center-site fixtures, a
 * temporary FILES_DIR, the fake Spaces + CDN of test/fakes/fake-s3.ts):
 *  - the platform library and a center's library: the same upload gives the same files — on disk with
 *    MEDIA_STORAGE=local (FILES_DIR/<rel>, as before Phase 5), as public-read, immutable objects `files/<rel>` with
 *    MEDIA_STORAGE=spaces (none on disk) — and a delete removes them from either;
 *  - a bucket that fails: 503 media_storage_unavailable, no row written, no secret in the log line;
 *  - the logo's copy for the published site (cms/center/snapshot.ts logoFileUrl): written once; with Spaces its exists
 *    check is one HEAD, then the store's cache.
 */
import '../cms/cms-test-env.js';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { platformPermsFor } from '@ecms/shared';
import { asUser, failure, openSiteTestEnv, type Center } from '../center-site/fixtures.js';
import { removeTestFilesDir, TEST_FILES_DIR } from '../cms/cms-test-env.js';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from '../fakes/fake-s3.js';
import { png, webpVp8 } from '../helpers/images.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { logoFileUrl } from '../../src/cms/center/snapshot.js';
import { MediaService, type UploadedParts } from '../../src/core/media/media.service.js';
import { PUBLIC_CACHE_CONTROL, setMediaStorageForTests } from '../../src/core/storage/object-store.js';
import { runWithContext, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import * as platformSchema from '../../src/db/platform.schema.js';

// the bucket the API is configured with (read by env() once, so set before anything opens a database)
const s3 = await startFakeS3();
Object.assign(process.env, {
  MEDIA_S3_ENDPOINT: s3.endpoint, MEDIA_S3_REGION: FAKE_S3_DEFAULT_ENV.region, MEDIA_S3_BUCKET: FAKE_S3_DEFAULT_ENV.bucket,
  MEDIA_S3_KEY: FAKE_S3_DEFAULT_ENV.key, MEDIA_S3_SECRET: FAKE_S3_DEFAULT_ENV.secret, MEDIA_CDN_BASE: s3.cdnBase,
});
const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const platformMedia = new MediaService();
const centerMedia = new CenterMediaService();
let admin: AuthUser;

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
const parts = (o: Record<string, Buffer>): UploadedParts => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, [{ buffer: b, size: b.length }]]));
const asCenter = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const asPlatform = <T>(fn: () => Promise<T>) => runWithContext({ kind: 'platform', tenant: null, db: null, platformDb: env.platform, lang: 'ar', host: 'ecms.localhost', user: admin }, fn);

/** Every file under FILES_DIR as `rel → md5`. */
function disk(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(TEST_FILES_DIR, p)] = md5(readFileSync(p));
    }
  };
  walk(TEST_FILES_DIR);
  return out;
}
/** Every object of the bucket's public prefix as `rel → md5`. */
const bucket = (): Record<string, string> => Object.fromEntries(s3.fake.objectList('files/').map((o) => [o.key.slice('files/'.length), o.md5]));
const count = async (table: 'site_media' | 'cms_media'): Promise<number> => table === 'site_media'
  ? ((await c.db.execute(sql`select count(*)::int as n from site_media where deleted_at is null`)).rows[0] as { n: number }).n
  : ((await env.platform.execute(sql`select count(*)::int as n from cms_media where deleted_at is null`)).rows[0] as { n: number }).n;

afterEach(() => setMediaStorageForTests(null));
afterAll(async () => {
  await env.end();
  await s3.close();
  removeTestFilesDir();
});

describe.skipIf(!env.up)('media storage: local and Spaces store the same files', () => {
  it('the platform library: same keys and bytes on disk and in the bucket (public-read, immutable); deletes remove them', async () => {
    const [row] = await env.platform.insert(platformSchema.platformAdmins).values({ name: 'محرر', email: `s1-${Date.now()}@ecms.test`, passwordHash: 'x', role: 'content' }).returning();
    admin = { id: row!.id, name: 'محرر', kind: 'platform', isOwner: false, roles: ['content'], perms: new Set(platformPermsFor('content')), teacherId: null, tokenVersion: 0 };
    const upload = () => asPlatform(() => platformMedia.upload(parts({ original: png(1280, 720), w640: webpVp8(640, 360) }), JSON.stringify({ alt: { ar: 'صورة', en: 'Picture' } })));

    setMediaStorageForTests('local');
    const a = await upload();
    const onDisk = disk();
    expect(Object.keys(onDisk).sort()).toEqual(a.variants.map((v) => v.path.slice('/files/'.length)).sort());
    expect(bucket()).toEqual({});
    await asPlatform(() => platformMedia.remove(a.id));
    expect(disk()).toEqual({});

    setMediaStorageForTests('spaces');
    const b = await upload(); // the same picture: the deleted item comes back
    expect(b.id).toBe(a.id);
    expect(b.variants.map((v) => v.path)).toEqual(a.variants.map((v) => v.path));
    expect(bucket()).toEqual(onDisk);
    expect(disk()).toEqual({});
    for (const o of s3.fake.objectList('files/')) expect(o).toMatchObject({ acl: 'public-read', cacheControl: PUBLIC_CACHE_CONTROL, contentType: expect.stringMatching(/^image\/(png|webp)$/) });
    // the CDN serves them under the same relative path the database keeps
    const v = b.variants[0]!;
    const cdn = await fetch(`${s3.cdnBase}${v.path}`);
    expect(cdn.status).toBe(200);
    expect(md5(Buffer.from(await cdn.arrayBuffer()))).toBe(onDisk[v.path.slice('/files/'.length)]);
    await asPlatform(() => platformMedia.remove(b.id));
    expect(bucket()).toEqual({});
  });

  it('a center\'s library: the same under files/t<id>/; a delete removes them; nothing on disk with Spaces', async () => {
    const upload = () => asCenter(() => centerMedia.upload(parts({ original: png(1024, 600), w640: webpVp8(640, 375) }), JSON.stringify({ alt: { ar: 'الواجهة', en: '' } })));
    setMediaStorageForTests('local');
    const a = await upload();
    const onDisk = disk();
    expect(Object.keys(onDisk).every((k) => k.startsWith(`t${c.tenant.id}/`))).toBe(true);
    expect(Object.keys(onDisk)).toHaveLength(a.variants.length);
    await asCenter(() => centerMedia.remove(a.id));
    expect(disk()).toEqual({});

    setMediaStorageForTests('spaces');
    const b = await upload();
    expect(bucket()).toEqual(onDisk);
    expect(disk()).toEqual({});
    const fresh = await asCenter(() => centerMedia.upload(parts({ original: png(300, 200) }), undefined));
    expect(Object.keys(bucket())).toEqual(expect.arrayContaining(fresh.variants.map((v) => v.path.slice('/files/'.length))));
    await asCenter(() => centerMedia.remove(b.id));
    await asCenter(() => centerMedia.remove(fresh.id));
    expect(bucket()).toEqual({});
  });

  it('a bucket that fails: 503 media_storage_unavailable, no row, and a log line without the secret', async () => {
    setMediaStorageForTests('spaces');
    const before = { site: await count('site_media'), cms: await count('cms_media') };
    await fetch(`${s3.endpoint}/__faults`, { method: 'POST', body: JSON.stringify({ op: 'put', kind: 'http500', times: 4 }) });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await asCenter(() => failure(centerMedia.upload(parts({ original: png(333, 222) }), undefined)))).toMatchObject({ status: 503, code: 'media_storage_unavailable' });
      expect(await asPlatform(() => failure(platformMedia.upload(parts({ original: png(334, 222) }), undefined)))).toMatchObject({ status: 503, code: 'media_storage_unavailable' });
      const lines = log.mock.calls.map((x) => String(x[0]));
      expect(lines.some((l) => l.includes('media upload failed') && l.includes('HTTP 500 InternalError'))).toBe(true);
      for (const l of lines) for (const secret of [FAKE_S3_DEFAULT_ENV.secret, FAKE_S3_DEFAULT_ENV.key]) expect(l).not.toContain(secret);
    } finally {
      log.mockRestore();
      s3.fake.faults = [];
    }
    expect({ site: await count('site_media'), cms: await count('cms_media') }).toEqual(before);
    expect(bucket()).toEqual({});
  });

  it('the logo\'s copy: written once; with Spaces one HEAD, then the cache — the same path either way', async () => {
    const logo = png(96, 96);
    await c.db.execute(sql`insert into center_logo (id, data, mime, etag, width, height) values (1, ${logo}, 'image/png', 'e1', 96, 96)
      on conflict (id) do update set data = excluded.data`);
    setMediaStorageForTests('local');
    const local = await logoFileUrl(c.db, c.tenant.id);
    expect(local).toMatch(new RegExp(`^/files/t${c.tenant.id}/[0-9a-f]{2}/[0-9a-f]{64}-logo\\.png$`));
    expect(Object.keys(disk())).toEqual([local!.slice('/files/'.length)]);

    setMediaStorageForTests('spaces');
    s3.fake.calls = [];
    expect(await logoFileUrl(c.db, c.tenant.id)).toBe(local);
    expect(Object.keys(bucket())).toEqual([local!.slice('/files/'.length)]);
    expect(s3.fake.calls.map((x) => `${x.op} ${x.status}`)).toEqual(['head 404', 'put 200']);
    expect(await logoFileUrl(c.db, c.tenant.id)).toBe(local);
    expect(await logoFileUrl(c.db, c.tenant.id)).toBe(local);
    expect(s3.fake.calls).toHaveLength(2); // the PUT's answer seeded the HEAD cache
    // a new process (a fresh store) asks once, then remembers
    setMediaStorageForTests('spaces');
    expect(await logoFileUrl(c.db, c.tenant.id)).toBe(local);
    expect(await logoFileUrl(c.db, c.tenant.id)).toBe(local);
    expect(s3.fake.calls.map((x) => `${x.op} ${x.status}`)).toEqual(['head 404', 'put 200', 'head 200']);
  });
});
