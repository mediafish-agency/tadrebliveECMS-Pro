/**
 * The accessors with MEDIA_S3_PREFIX from the environment (the media in a folder of a shared bucket, docs/OPS.md §12.4):
 * publicMedia() / privateMedia() of MEDIA_STORAGE=spaces write below `<prefix>/files/` and `<prefix>/private/`, the
 * CDN serves the public object at mediaCdnBase() + `/files/<rel>` (the base carries the prefix's path, as mediaHref
 * links it), and nothing else of the bucket is touched. env() is read once per spec file: this one sets the prefix.
 */
import '../core/test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { mediaHref } from '@ecms/shared';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from '../fakes/fake-s3.js';

const s3 = await startFakeS3();
const KEYS = ['MEDIA_S3_ENDPOINT', 'MEDIA_S3_REGION', 'MEDIA_S3_BUCKET', 'MEDIA_S3_PREFIX', 'MEDIA_S3_KEY', 'MEDIA_S3_SECRET', 'MEDIA_CDN_BASE'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
Object.assign(process.env, {
  MEDIA_S3_ENDPOINT: s3.endpoint, MEDIA_S3_REGION: FAKE_S3_DEFAULT_ENV.region, MEDIA_S3_BUCKET: FAKE_S3_DEFAULT_ENV.bucket, MEDIA_S3_PREFIX: 'ecms/media',
  MEDIA_S3_KEY: FAKE_S3_DEFAULT_ENV.key, MEDIA_S3_SECRET: FAKE_S3_DEFAULT_ENV.secret, MEDIA_CDN_BASE: `${s3.cdnBase}/ecms/media/`,
});
const { mediaCdnBase, privateMedia, publicMedia, setMediaStorageForTests } = await import('../../src/core/storage/object-store.js');

afterAll(async () => {
  setMediaStorageForTests(null);
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await s3.close();
});

describe('MEDIA_STORAGE=spaces with MEDIA_S3_PREFIX', () => {
  it('the public and private stores live below the folder; the CDN base carries it; a page links <base>/files/<rel>', async () => {
    const backup = 'ecms/5lidke5fnjn7vn9g3461urss1c/2dts3h1dv8c17p747cv6nacn3c';
    s3.fake.objects.set(backup, { key: backup, acl: 'private', bytes: Buffer.from('encrypted'), md5: '', contentType: 'application/octet-stream', cacheControl: null, lastModified: new Date() });
    setMediaStorageForTests('local');
    expect(mediaCdnBase()).toBeNull();
    setMediaStorageForTests('spaces');
    expect(mediaCdnBase()).toBe(`${s3.cdnBase}/ecms/media`);
    const rel = `p/ab/${'ab'.repeat(32)}-640.webp`;
    await publicMedia().put(rel, Buffer.from('RIFF....WEBPVP8'), { contentType: 'image/webp' });
    await privateMedia().put('t7/wa/ab/m.ogg', Buffer.from('voice'), { contentType: 'audio/ogg' });
    expect(s3.fake.objectList().map((o) => o.key).sort()).toEqual([backup, `ecms/media/files/${rel}`, 'ecms/media/private/t7/wa/ab/m.ogg']);
    const href = mediaHref(`/files/${rel}`, mediaCdnBase());
    expect(href).toBe(`${s3.cdnBase}/ecms/media/files/${rel}`);
    const cdn = await fetch(href);
    expect(cdn.status).toBe(200);
    expect(await cdn.text()).toBe('RIFF....WEBPVP8');
    await publicMedia().delete([rel]);
    await privateMedia().delete(['t7/wa/ab/m.ogg']);
    expect(s3.fake.objectList().map((o) => o.key)).toEqual([backup]);
    expect(s3.fake.calls.filter((c) => c.op !== 'cdn').every((c) => c.key.startsWith('ecms/media/'))).toBe(true);
  });
});
