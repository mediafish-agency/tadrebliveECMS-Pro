/**
 * A5 website media library (integration, throw-away `a5` databases, a temporary FILES_DIR):
 *  - uploads go through the platform pipeline (sniffed, stripped) and are stored under the CENTER's own directory
 *    (`/files/t<tenantId>/…`), content-addressed: the same picture is one item; `total_bytes` counts every file;
 *  - the quota (count / bytes, the center's own limits) refuses past it with 409 site_media_quota and leaves no files;
 *  - an item in use (a page draft, a teacher's photo) cannot be deleted; an unused one is, with its files;
 *  - a YouTube poster is fetched ONCE into the library (a failure is not retried for a while), and a video section
 *    saved without a poster gets it on the draft save;
 *  - paths never leave the center's directory.
 */
import '../cms/cms-test-env.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { newCenterSection, type CenterPageDoc } from '@ecms/shared';
import { removeTestFilesDir, TEST_FILES_DIR } from '../cms/cms-test-env.js';
import { png, webpVp8 } from '../helpers/images.js';
import { openSiteTestEnv, asUser, failure, type Center } from './fixtures.js';
import { CenterMediaService } from '../../src/cms/center/media.service.js';
import { CenterPagesService } from '../../src/cms/center/pages.service.js';
import { CenterProfilesService } from '../../src/cms/center/profiles.service.js';
import { centerMediaRelPath, centerRelFromPublicPath } from '../../src/cms/center/storage.js';
import type { UploadedParts } from '../../src/core/media/media.service.js';
import { setPosterFetchForTests } from '../../src/core/media/youtube.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const media = new CenterMediaService();
const pages = new CenterPagesService(media);
const profiles = new CenterProfilesService();
const asAdmin = <T>(fn: () => Promise<T>) => asUser(env, c, c.users.admin, fn);
const fixture = (name: string): Buffer => readFileSync(new URL(`../media/fixtures/${name}`, import.meta.url));
const parts = (o: Record<string, Buffer>): UploadedParts => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, [{ buffer: b, size: b.length }]]));
const fileOf = (publicPath: string) => join(TEST_FILES_DIR, publicPath.replace(/^\/files\//, ''));
const L = (ar: string) => ({ ar, en: '' });

afterAll(async () => {
  setPosterFetchForTests(null);
  await env.end();
  removeTestFilesDir();
});

describe.skipIf(!env.up)('A5 website media', () => {
  it('stores uploads under the center’s own directory, content-addressed, with every file counted', async () => {
    const original = png(1280, 720);
    const a = await asAdmin(() => media.upload(parts({ original, w640: webpVp8(640, 360) }), JSON.stringify({ alt: L('واجهة المركز') })));
    expect(a.variants.map((v) => v.path)).toEqual([
      `/files/t${c.tenant.id}/${a.sha256.slice(0, 2)}/${a.sha256}-640.webp`,
      `/files/t${c.tenant.id}/${a.sha256.slice(0, 2)}/${a.sha256}-1280.png`,
    ]);
    for (const v of a.variants) expect(existsSync(fileOf(v.path)), v.path).toBe(true);
    const row = (await c.db.execute(sql`select total_bytes as t, bytes as b from site_media where id = ${a.id}`)).rows[0] as { t: number; b: number };
    expect(row.t).toBe(a.variants.reduce((n, v) => n + v.bytes, 0));
    const again = await asAdmin(() => media.upload(parts({ original }), JSON.stringify({ alt: L('أخرى') })));
    expect(again.id).toBe(a.id);
    const stripped = await asAdmin(() => media.upload(parts({ original: fixture('exif-gps.jpg') }), undefined));
    expect(readFileSync(fileOf(stripped.variants[0]!.path)).includes(Buffer.from('Jane Photographer'))).toBe(false);
    const audit = await c.db.execute(sql`select count(*)::int as n from audit_log where model = 'site-media' and action = 'create'`);
    expect((audit.rows[0] as { n: number }).n).toBe(2);
    const q = await asAdmin(() => media.quota());
    expect(q).toMatchObject({ usedCount: 2, maxCount: 300, maxBytes: 300 * 1024 * 1024 });
  });

  it('the quota refuses past it (409 site_media_quota) and leaves no files behind', async () => {
    const used = (await asAdmin(() => media.quota())).usedCount;
    c.tenant.limits = { siteMediaCount: used + 1 };
    try {
      await asAdmin(() => media.upload(parts({ original: png(64, 64) }), undefined));
      const refused = await asAdmin(() => failure(media.upload(parts({ original: png(65, 64) }), undefined)));
      expect(refused).toMatchObject({ status: 409, code: 'site_media_quota', details: { usedCount: used + 1, maxCount: used + 1 } });
      const files = (await c.db.execute(sql`select count(*)::int as n from site_media`)).rows[0] as { n: number };
      expect(files.n).toBe(used + 1);
      // the same picture as a live item is no new item: always allowed
      const known = await asAdmin(() => media.upload(parts({ original: png(64, 64) }), undefined));
      expect(known.id).toBeGreaterThan(0);
      c.tenant.limits = { siteMediaBytes: 10 };
      expect(await asAdmin(() => failure(media.upload(parts({ original: png(66, 64) }), undefined)))).toMatchObject({ status: 409, code: 'site_media_quota' });
    } finally {
      c.tenant.limits = {};
    }
  });

  it('an item in use cannot be deleted; an unused one goes with its files', async () => {
    const used = await asAdmin(() => media.upload(parts({ original: png(100, 80) }), JSON.stringify({ alt: L('صورة') })));
    const photo = await asAdmin(() => media.upload(parts({ original: png(90, 80) }), JSON.stringify({ alt: L('المدرس') })));
    const free = await asAdmin(() => media.upload(parts({ original: png(80, 80) }), undefined));
    const page = await asAdmin(() => pages.create({ kind: 'about', title: L('عن المركز') }));
    const about = newCenterSection('about');
    (about.data as { media: unknown }).media = { mediaId: used.id };
    await asAdmin(() => pages.saveDraft(page.id, page.draftRev, { draft: { sections: [about], seo: page.draft.seo } }));
    await asAdmin(() => profiles.saveTeacher(c.teacherId, { photoMediaId: photo.id }));
    expect(await asAdmin(() => failure(media.remove(used.id)))).toMatchObject({ status: 409, code: 'cms_media_in_use' });
    expect(await asAdmin(() => failure(media.remove(photo.id)))).toMatchObject({ status: 409, code: 'cms_media_in_use' });
    const listed = await asAdmin(() => media.list());
    expect(listed.find((m) => m.id === used.id)!.usage).toBe(1);
    await asAdmin(() => media.remove(free.id));
    expect(existsSync(fileOf(free.variants[0]!.path))).toBe(false);
    expect((await asAdmin(() => media.list())).some((m) => m.id === free.id)).toBe(false);
    expect(await asAdmin(() => failure(profiles.saveTeacher(c.teacherId, { photoMediaId: free.id })))).toMatchObject({ status: 422, code: 'cms_invalid_section' });
  });

  it('a YouTube poster is fetched once into the library; a video section saved without one gets it', async () => {
    let calls = 0;
    setPosterFetchForTests(async (url) => {
      calls++;
      expect(url).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
      return fixture('hqdefault.jpg');
    });
    const page = await asAdmin(() => pages.create({ kind: 'custom', slug: 'video-page', title: L('فيديو') }));
    const video = newCenterSection('video');
    Object.assign(video.data, { youtubeId: 'dQw4w9WgXcQ', title: L('جولة في المركز') });
    const doc: CenterPageDoc = { sections: [video], seo: page.draft.seo };
    const saved = await asAdmin(() => pages.saveDraft(page.id, page.draftRev, { draft: doc }));
    const poster = (saved.draft.sections[0]!.data as { poster: { mediaId: number } | null }).poster;
    expect(poster?.mediaId).toBeGreaterThan(0);
    const again = await asAdmin(() => media.capturePoster('dQw4w9WgXcQ'));
    expect(again.id).toBe(poster!.mediaId);
    expect(again.source).toBe('youtube_poster');
    expect(again.variants[0]!.path.startsWith(`/files/t${c.tenant.id}/`)).toBe(true);
    expect(calls).toBe(1);

    let failing = 0;
    setPosterFetchForTests(async () => {
      failing++;
      throw new Error('offline');
    });
    expect(await asAdmin(() => failure(media.capturePoster('aaaaaaaaaaa')))).toMatchObject({ status: 502, code: 'cms_poster_unavailable' });
    expect(await asAdmin(() => failure(media.capturePoster('aaaaaaaaaaa')))).toMatchObject({ status: 502, code: 'cms_poster_unavailable' });
    expect(failing).toBe(1); // not retried within 10 minutes
  });

  it('paths never leave the center’s directory', () => {
    const sha = 'a'.repeat(64);
    expect(centerMediaRelPath(7, sha, 640, 'image/webp')).toBe(`t7/aa/${sha}-640.webp`);
    expect(() => centerMediaRelPath(7, '../../etc', 640, 'image/webp')).toThrow();
    expect(() => centerMediaRelPath(0, sha, 640, 'image/webp')).toThrow();
    expect(centerRelFromPublicPath(7, `/files/t7/aa/${sha}-640.webp`)).toBe(`t7/aa/${sha}-640.webp`);
    expect(centerRelFromPublicPath(7, `/files/t8/aa/${sha}-640.webp`)).toBeNull(); // another center's file
    expect(centerRelFromPublicPath(7, `/files/p/aa/${sha}-640.webp`)).toBeNull(); // the platform's
    expect(centerRelFromPublicPath(7, `/files/t7/../p/${sha}-640.webp`)).toBeNull();
  });
});
