/**
 * The media library, integration on a throw-away platform database and a temporary FILES_DIR:
 *  - an upload stores the stripped files content-addressed (`p/<aa>/<sha256>-<w>.<ext>`) and one row; the same
 *    picture again is the same item;
 *  - usage counts every content item that uses an item (page draft / live version, global, post cover, Markdown
 *    `/files/` image); deletion is refused while used, then removes the files; a re-upload revives the item;
 *  - an alt text change of a used item bumps the epoch (purge after commit);
 *  - the YouTube poster: fetched once from i.ytimg.com (a fake fetch here), stripped, stored as `youtube_poster`; a
 *    video section saved without a poster gets it, and the editor gets the changed draft back; a fetch failure is
 *    502 cms_poster_unavailable and never fails the save;
 *  - Phase 7 videos: the checked MP4 stored with its duration and poster (the poster counts as used), refused files and
 *    posters, the kind filter, PATCH of the poster; importPrepared (cms-sync's write) creates, keeps, revives.
 */
import { removeTestFilesDir, TEST_FILES_DIR } from '../cms/cms-test-env.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { MEDIA_LIMITS, emptyPageDoc, newSection, type L } from '@ecms/shared';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { MediaService, mediaUsage, prepareVideo, videoItem, type UploadedParts } from '../../src/core/media/media.service.js';
import { writeMediaFiles } from '../../src/core/media/storage.js';
import { runInPlatformTx } from '../../src/core/tenancy/tenant-context.js';
import { setPosterFetchForTests } from '../../src/core/media/youtube.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsMedia } from '../../src/db/platform.schema.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, type FakeSite } from '../cms/fixtures.js';
import { png, webpVp8 } from '../helpers/images.js';

const cms = await openCmsDb();
const { db } = cms;
const media = new MediaService();
const pages = new PagesService(media);
const posts = new PostsService();
const globals = new GlobalsService();
const engine = new EngineService();
let admin: AuthUser;
let site: FakeSite;

const need = (t: TestContext) => { if (!cms.up) t.skip(); };
const as = <T>(fn: () => Promise<T>) => asAdmin(db, admin, fn);
const L = (ar: string, en: string): L => ({ ar, en });
const fixture = (name: string): Buffer => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const parts = (o: Record<string, Buffer>): UploadedParts => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, [{ buffer: b, size: b.length }]]));
const fileOf = (publicPath: string) => join(TEST_FILES_DIR, publicPath.replace(/^\/files\//, ''));

async function apiErr(p: Promise<unknown>): Promise<{ status: number; code: string; details: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) {
      const b = e.getResponse() as { code: string; details: Record<string, unknown> };
      return { status: e.getStatus(), code: b.code, details: b.details };
    }
    throw e;
  }
  throw new Error('expected an API error');
}

beforeAll(async () => {
  if (!cms.up) return;
  admin = await mkAdmin(db);
  site = await fakeSite(cms.observer);
  registerCmsHooks();
});

afterAll(async () => {
  setPosterFetchForTests(null);
  await site?.close();
  await cms.end();
  removeTestFilesDir();
});

describe('upload and storage', () => {
  it('stores the stripped files content-addressed and one row; the same picture is the same item', async (t) => {
    need(t);
    const original = fixture('exif-gps.jpg');
    const a = await as(() => media.upload(parts({ original }), JSON.stringify({ alt: L('شعار المركز', 'Center logo'), focal: { x: 0.5, y: 0.25 } })));
    expect(a).toMatchObject({ mime: 'image/jpeg', width: 64, height: 48, source: 'upload', alt: L('شعار المركز', 'Center logo'), focal: { x: 0.5, y: 0.25 } });
    expect(a.variants).toEqual([expect.objectContaining({ w: 64, h: 48, path: `/files/p/${a.sha256.slice(0, 2)}/${a.sha256}-64.jpg`, mime: 'image/jpeg' })]);
    const stored = readFileSync(fileOf(a.variants[0]!.path));
    expect(stored.length).toBe(a.bytes);
    expect(stored.includes(Buffer.from('Jane Photographer'))).toBe(false);
    const again = await as(() => media.upload(parts({ original }), JSON.stringify({ alt: L('آخر', 'Other') })));
    expect(again.id).toBe(a.id);
    expect(again.alt).toEqual(a.alt);
    expect(await apiErr(as(() => media.upload(parts({ original }), '{not json')))).toMatchObject({ code: 'cms_media_invalid', details: { field: 'meta' } });
    expect(await apiErr(as(() => media.upload(parts({ original }), JSON.stringify({ alt: { ar: 'x'.repeat(201), en: '' } }))))).toMatchObject({ code: 'cms_media_invalid' });
  });

  it('stores the WebP variants and the OG crop beside the original', async (t) => {
    need(t);
    const m = await as(() => media.upload(parts({ original: png(1280, 720), w640: webpVp8(640, 360), og: fixture('og-1200x630.jpg') }), undefined));
    expect(m.variants.map((v) => v.w)).toEqual([640, 1280]);
    expect(m.ogVariant).toMatchObject({ w: 1200, h: 630, mime: 'image/jpeg' });
    for (const v of [...m.variants, m.ogVariant!]) expect(existsSync(fileOf(v.path))).toBe(true);
    expect(m.alt).toEqual(L('', ''));
  });

  it('a later upload of an original already in the library writes nothing: the live variants are never swapped', async (t) => {
    need(t);
    const original = png(1280, 720, (x) => [x % 256, 10, 20, 255]);
    const first = await as(() => media.upload(parts({ original, w640: webpVp8(640, 360) }), JSON.stringify({ alt: L('صورة', 'Picture') })));
    const w640 = first.variants.find((v) => v.w === 640)!;
    const before = readFileSync(fileOf(w640.path));
    // the same original (anyone can download it from /files/) with another picture of the right size as its 640 px variant
    const other = Buffer.from(webpVp8(640, 360));
    other[21] = 0x02; // another frame tag: other bytes, the same size
    const again = await as(() => media.upload(parts({ original, w640: other }), undefined));
    expect(again).toMatchObject({ id: first.id, variants: first.variants });
    expect(readFileSync(fileOf(w640.path)).equals(before)).toBe(true);
    expect(again.ogVariant).toBeNull();
  });
});

describe('usage, delete, alt text', () => {
  it('counts every content item that uses an item, refuses to delete it, then deletes it and its files', async (t) => {
    need(t);
    const m = await as(() => media.upload(parts({ original: png(40, 30) }), JSON.stringify({ alt: L('صورة', 'Picture') })));
    const page = await as(() => pages.create({ slug: 'p/gallery', kind: 'standard', title: L('معرض', 'Gallery') }));
    const img = newSection('image', 'img001');
    (img.data as { media: unknown }).media = { mediaId: m.id };
    const saved = await as(() => pages.saveDraft(page.id, page.draftRev, { draft: { ...emptyPageDoc(), sections: [img] } }));
    await as(() => globals.save('seo_defaults', 0, { titleTemplate: L('', ''), description: L('', ''), ogImageMediaId: m.id, verification: {} }));
    const post = await as(() => engine.create('cms-post', { kind: 'blog', slug: 'gallery', title: L('معرض', 'Gallery') }));
    await as(() => posts.saveDraft(Number(post['id']), 1, { bodyMd: L(`![صورة](${m.variants[0]!.path})`, '') }));
    expect((await mediaUsage(db, [m.id])).get(m.id)).toBe(3);
    expect((await as(() => media.list())).find((x) => x.id === m.id)?.usage).toBe(3);
    const e = await apiErr(as(() => media.remove(m.id)));
    expect(e).toMatchObject({ status: 409, code: 'cms_media_in_use', details: { usage: 3 } });

    // an alt text change of a used item reaches the live site: epoch bump and purge
    const n = site.seen.length;
    const patched = await as(() => media.update(m.id, { alt: L('صورة جديدة', 'New picture') }));
    expect(patched).toMatchObject({ alt: L('صورة جديدة', 'New picture'), usage: 3 });
    await expect.poll(() => site.seen.length).toBeGreaterThan(n);

    // drop every use: page draft, global, post body
    await as(() => pages.saveDraft(page.id, saved.draftRev, { draft: emptyPageDoc() }));
    await as(() => globals.save('seo_defaults', 1, { titleTemplate: L('', ''), description: L('', ''), ogImageMediaId: null, verification: {} }));
    await as(() => posts.saveDraft(Number(post['id']), 2, { bodyMd: L('بلا صور', '') }));
    expect((await mediaUsage(db, [m.id])).get(m.id) ?? 0).toBe(0);
    await as(() => media.remove(m.id));
    expect(existsSync(fileOf(m.variants[0]!.path))).toBe(false);
    expect((await db.select().from(cmsMedia).where(eq(cmsMedia.id, m.id)))[0]!.deletedAt).not.toBeNull();
    expect((await as(() => media.list())).some((x) => x.id === m.id)).toBe(false);
    expect(await apiErr(as(() => media.update(m.id, { alt: L('x', 'x') })))).toMatchObject({ status: 404 });

    // the same picture uploaded again revives the item with its files
    const back = await as(() => media.upload(parts({ original: png(40, 30) }), JSON.stringify({ alt: L('عادت', 'Back') })));
    expect(back).toMatchObject({ id: m.id, alt: L('عادت', 'Back') });
    expect(existsSync(fileOf(back.variants[0]!.path))).toBe(true);
  });

  it('lists newest first, searches alt text, pages with `before`', async (t) => {
    need(t);
    const one = await as(() => media.upload(parts({ original: png(11, 11) }), JSON.stringify({ alt: L('شعار_مميز', 'unique-logo') })));
    expect((await as(() => media.list('مميز'))).map((x) => x.id)).toEqual([one.id]);
    expect((await as(() => media.list('UNIQUE-LOGO'))).map((x) => x.id)).toEqual([one.id]);
    expect((await as(() => media.list('%'))).length).toBe(0);
    const all = await as(() => media.list());
    expect(all.map((x) => x.id)).toEqual([...all.map((x) => x.id)].sort((a, b) => b - a));
    expect((await as(() => media.list(undefined, one.id))).every((x) => x.id < one.id)).toBe(true);
  });
});

describe('videos (Phase 7)', () => {
  const VIDEO = fixture('video-meta.mp4');
  const LOOP = fixture('video-loop.mp4');
  const poster = () => as(() => media.upload(parts({ original: png(64, 36) }), JSON.stringify({ alt: L('غلاف', 'Poster') })));

  it('stores the checked MP4 (metadata blanked) as p/<aa>/<sha>-<w>.mp4 with its duration and poster; the same video is the same item', async (t) => {
    need(t);
    const p = await poster();
    const v = await as(() => media.uploadVideo(parts({ video: VIDEO }), JSON.stringify({ alt: L('مسح البطاقة', 'A card scan'), posterMediaId: p.id })));
    expect(v).toMatchObject({ kind: 'video', mime: 'video/mp4', width: 64, height: 36, durationMs: 1000, posterMediaId: p.id, source: 'upload', ogVariant: null, alt: L('مسح البطاقة', 'A card scan') });
    expect(v.variants).toEqual([expect.objectContaining({ w: 64, h: 36, mime: 'video/mp4', audio: false, codec: expect.stringMatching(/^avc1\./), path: `/files/p/${v.sha256.slice(0, 2)}/${v.sha256}-64.mp4` })]);
    const stored = readFileSync(fileOf(v.variants[0]!.path));
    expect(stored.length).toBe(VIDEO.length);
    expect(stored.includes(Buffer.from('secret title'))).toBe(false);
    expect(createHash('sha256').update(stored).digest('hex')).toBe(v.sha256);
    const again = await as(() => media.uploadVideo(parts({ video: VIDEO }), JSON.stringify({ alt: L('آخر', 'Other'), posterMediaId: p.id })));
    expect(again.id).toBe(v.id);
    // the poster is in use while the video lives
    expect((await mediaUsage(db, [p.id])).get(p.id)).toBe(1);
    expect(await apiErr(as(() => media.remove(p.id)))).toMatchObject({ status: 409, code: 'cms_media_in_use' });
    // the kind filter of the picker
    expect((await as(() => media.list(undefined, undefined, 'video'))).map((x) => x.id)).toContain(v.id);
    expect((await as(() => media.list(undefined, undefined, 'video'))).every((x) => x.kind === 'video')).toBe(true);
    expect((await as(() => media.list(undefined, undefined, 'image'))).some((x) => x.id === v.id)).toBe(false);
    // the video gone, its poster may go
    await as(() => media.remove(v.id));
    expect(existsSync(fileOf(v.variants[0]!.path))).toBe(false);
    expect((await mediaUsage(db, [p.id])).get(p.id) ?? 0).toBe(0);
  });

  it('refuses what is not a usable video, a missing or wrong poster, and a file over MEDIA_LIMITS.video.maxBytes (24 MiB)', async (t) => {
    need(t);
    const p = await poster();
    const meta = JSON.stringify({ alt: L('x', 'x'), posterMediaId: p.id });
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: fixture('video-tail.mp4') }), meta)))).toMatchObject({ status: 422, code: 'cms_media_invalid', details: { field: 'video', reason: 'layout' } });
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: png(10, 10) }), meta)))).toMatchObject({ code: 'cms_media_invalid', details: { reason: 'type' } });
    expect(await apiErr(as(() => media.uploadVideo({}, meta)))).toMatchObject({ code: 'cms_media_invalid', details: { field: 'video', reason: 'required' } });
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: Buffer.concat([LOOP, Buffer.alloc(MEDIA_LIMITS.video.maxBytes)]) }), meta)))).toMatchObject({ status: 413, code: 'cms_media_too_large', details: { maxBytes: MEDIA_LIMITS.video.maxBytes } });
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: LOOP }), JSON.stringify({ alt: L('x', 'x') }))))).toMatchObject({ code: 'cms_media_invalid', details: { field: 'meta' } });
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: LOOP }), JSON.stringify({ alt: L('x', 'x'), posterMediaId: 999_999 }))))).toMatchObject({ code: 'cms_media_invalid', details: { reason: 'posterMediaId' } });
    const v = await as(() => media.uploadVideo(parts({ video: LOOP }), meta));
    // a video is never a poster
    expect(await apiErr(as(() => media.uploadVideo(parts({ video: fixture('video-av.mp4') }), JSON.stringify({ alt: L('x', 'x'), posterMediaId: v.id }))))).toMatchObject({ details: { reason: 'posterMediaId' } });
    // PATCH: another poster for the video; never for an image, never a video, never itself
    const p2 = await poster().then(() => as(() => media.upload(parts({ original: png(32, 18) }), JSON.stringify({ alt: L('غلاف ٢', 'Poster 2') }))));
    expect(await as(() => media.update(v.id, { posterMediaId: p2.id }))).toMatchObject({ posterMediaId: p2.id });
    expect(await apiErr(as(() => media.update(p2.id, { posterMediaId: p.id })))).toMatchObject({ code: 'cms_media_invalid' });
    expect(await apiErr(as(() => media.update(v.id, { posterMediaId: v.id })))).toMatchObject({ code: 'cms_media_invalid' });
  });

  it('importPrepared (cms-sync): create, the live item as it is, a deleted one revived — inside the caller’s transaction', async (t) => {
    need(t);
    const p = await poster();
    const prepared = videoItem(prepareVideo(fixture('video-av.mp4')));
    await writeMediaFiles(prepared.files);
    const first = await as(() => runInPlatformTx((tx) => media.importPrepared(prepared, { alt: L('صوت', 'Sound'), posterMediaId: p.id }, 'cms_sync', tx)));
    expect(first.action).toBe('create');
    expect(first.row).toMatchObject({ kind: 'video', source: 'cms_sync', posterMediaId: p.id, durationMs: expect.any(Number) });
    const live = await as(() => runInPlatformTx((tx) => media.importPrepared(prepared, { alt: L('آخر', 'Other') }, 'cms_sync', tx)));
    expect(live).toMatchObject({ action: 'existing', row: { id: first.row.id, alt: L('صوت', 'Sound') } });
    await as(() => media.remove(first.row.id));
    // a rolled-back import leaves the row deleted (the files are content-addressed: harmless)
    await expect(as(() => runInPlatformTx(async (tx) => {
      await media.importPrepared(prepared, { alt: L('ب', 'b'), posterMediaId: p.id }, 'cms_sync', tx);
      throw new Error('rollback');
    }))).rejects.toThrow('rollback');
    expect((await db.select().from(cmsMedia).where(eq(cmsMedia.id, first.row.id)))[0]!.deletedAt).not.toBeNull();
    const back = await as(() => runInPlatformTx((tx) => media.importPrepared(prepared, { alt: L('عاد', 'Back'), posterMediaId: p.id }, 'cms_sync', tx)));
    expect(back).toMatchObject({ action: 'revive', row: { id: first.row.id, alt: L('عاد', 'Back'), deletedAt: null } });
  });
});

describe('YouTube posters', () => {
  it('captures the thumbnail once, strips it and stores it; refuses what is not a JPEG thumbnail', async (t) => {
    need(t);
    const fetched: string[] = [];
    setPosterFetchForTests(async (url) => {
      fetched.push(url);
      return fixture('hqdefault.jpg');
    });
    const p = await as(() => media.capturePoster('dQw4w9WgXcQ'));
    expect(p).toMatchObject({ source: 'youtube_poster', mime: 'image/jpeg', width: 480, height: 360, alt: L('', '') });
    expect(fetched).toEqual(['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg']);
    expect((await as(() => media.capturePoster('dQw4w9WgXcQ'))).id).toBe(p.id);
    expect(fetched).toHaveLength(1);

    setPosterFetchForTests(async () => Buffer.from('<html>not an image</html>'));
    expect(await apiErr(as(() => media.capturePoster('aaaaaaaaaaa')))).toMatchObject({ status: 502, code: 'cms_poster_unavailable' });
    let tries = 0;
    setPosterFetchForTests(async () => {
      tries++;
      throw new Error('status 302');
    });
    expect(await apiErr(as(() => media.capturePoster('bbbbbbbbbbb')))).toMatchObject({ status: 502, code: 'cms_poster_unavailable' });
    // a failed id is not fetched again right away (autosaves never wait on YouTube twice in a row)
    expect(await apiErr(as(() => media.capturePoster('bbbbbbbbbbb')))).toMatchObject({ status: 502, code: 'cms_poster_unavailable' });
    expect(tries).toBe(1);
    expect(await apiErr(as(() => media.capturePoster('../../evil')))).toMatchObject({ status: 422, code: 'cms_media_invalid' });
  });

  it('fills the poster of a video section on save and hands the editor the stored draft; a failure never fails the save', async (t) => {
    need(t);
    setPosterFetchForTests(async () => fixture('hqdefault.jpg'));
    const page = await as(() => pages.create({ slug: 'p/tour', kind: 'standard', title: L('جولة', 'Tour') }));
    const video = newSection('video', 'video1');
    Object.assign(video.data, { youtubeId: 'ccccccccccc', title: L('جولة', 'Tour') });
    const r = await as(() => pages.saveDraft(page.id, page.draftRev, { draft: { ...emptyPageDoc(), sections: [video] } }));
    const poster = (r.draft!.sections[0]!.data as { poster: { mediaId: number } | null }).poster;
    expect(poster?.mediaId).toBeGreaterThan(0);
    expect(((await as(() => pages.get(page.id))).draft.sections[0]!.data as { poster: unknown }).poster).toEqual(poster);

    setPosterFetchForTests(async () => {
      throw new Error('offline');
    });
    const other = newSection('video', 'video2');
    Object.assign(other.data, { youtubeId: 'ddddddddddd', title: L('أخرى', 'Other') });
    const r2 = await as(() => pages.saveDraft(page.id, r.draftRev, { draft: { ...emptyPageDoc(), sections: [other] } }));
    expect(r2.draftRev).toBe(r.draftRev + 1);
    expect(r2).not.toHaveProperty('draft');
  });
});
