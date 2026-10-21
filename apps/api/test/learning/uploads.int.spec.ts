/**
 * L-A3 uploads over HTTP (authoring-harness.ts, the real guards): the learning bucket = test/fakes/fake-s3.ts (presigned
 * PUT / UploadPart / GET, ListParts) — and the disk store with its HMAC'd local route. The gates «quota reservation race»
 * (two uploads, one slot: exactly one wins), «ListParts mismatch» (a missing part, a part of the wrong size → 422
 * learn_upload_incomplete, the browser resumes, then the completion), plus: PDFs ready / video 409 learn_video_off unless
 * the platform lists the center for video; a bigger object than declared is deleted and the file failed (413); a file
 * that is not what it says is deleted (422 learn_file_invalid) and its reservation released; ≤ 3 open uploads; ≤ 30
 * starts an hour; abort; the daily expiry; a file in use is never deleted; nothing in a DTO names a key or a URL.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning, startLearnApp, type LearnApp } from './authoring-harness.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { LRN_UPLOAD_LIMITS } from '@ecms/shared';
import { LocalLearnStore, SpacesLearnStore, setLearnStoreForTests } from '../../src/core/storage/learn-store.js';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let s3: FakeS3Servers;
let dir = '';
let bucket: SpacesLearnStore;
let local: LocalLearnStore;
const need = (t: TestContext) => { if (!h) t.skip(); };
const MB = 1000 * 1000;
const MiB = 1024 * 1024;

beforeAll(async () => {
  if (!world.up) return;
  dir = await mkdtemp(join(tmpdir(), 'lrn-up-'));
  setLocalMediaRootsForTests({ public: join(dir, 'files'), private: join(dir, 'private') });
  s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = 'ecms-learn';
  bucket = new SpacesLearnStore({ endpoint: s3.endpoint, region: s3.fake.env.region, bucket: 'ecms-learn', key: s3.fake.env.key, secret: s3.fake.env.secret });
  local = new LocalLearnStore(() => join(dir, 'learning'));
  h = await startLearnApp(world, { imports: [LearningAuthoringModule] });
  await setLearning(world, { listed: true });
});

afterAll(async () => {
  await h?.close();
  setLearnStoreForTests(null);
  setLocalMediaRootsForTests({ public: null, private: null });
  await s3?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);

beforeEach(async () => {
  if (!world.up) return;
  s3.fake.reset();
  s3.fake.now = () => Date.now();
  setLearnStoreForTests(bucket);
  world.tenant.limits = {} as never;
  h?.app.get(LearningMediaService).resetRateForTests();
  await world.db.execute(sql`delete from lrn_lessons; delete from lrn_media`);
});

const as = (user: number) => h!.staff(user);
const PDF_HEAD = Buffer.from('%PDF-1.7\n%âãÏÓ\n');
const pdfBytes = (n: number) => Buffer.concat([PDF_HEAD, Buffer.alloc(n - PDF_HEAD.length, 0x20)]);
const start = (body: Record<string, unknown>, user = world.users.teacher) => h!.call('POST', '/api/learning/uploads', { token: as(user), body });
const pdfStart = (bytes: number, user?: number) => start({ kind: 'pdf', name: 'ملخص الفصل الأول.pdf', bytes, mime: 'application/pdf' }, user);
const put = async (url: string, headers: Record<string, string>, body: Buffer) => fetch(url.startsWith('/') ? h!.base + url : url, { method: 'PUT', headers: { ...headers, 'x-test-host': 'a' }, body });
const quota = async () => {
  const r = (await world.db.execute(sql`select coalesce(sum(stored_bytes),0)::bigint as stored, coalesce(sum(reserved_bytes),0)::bigint as reserved, count(*)::int as n from lrn_media where deleted_at is null`)).rows[0] as { stored: string; reserved: string; n: number };
  return { stored: Number(r.stored), reserved: Number(r.reserved), n: Number(r.n) };
};
const FORBIDDEN_IN_DTO = /srcKey|src_key|uploadId|upload_id|X-Amz|doc\/t\d|src\/t\d/;

describe.skipIf(!world.up)('uploads: PDFs to the learning bucket', () => {
  it('start (reserved) → presigned PUT → complete: HEAD + the ranged sniff → ready; the reservation becomes stored bytes', async (t) => {
    need(t);
    const body = pdfBytes(200_000);
    const r = await pdfStart(body.length);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ mode: 'single', mediaId: expect.any(Number), headers: { 'content-type': 'application/pdf' } });
    expect(new URL(r.body.url).searchParams.get('X-Amz-Expires')).toBe(String(LRN_UPLOAD_LIMITS.urlTtlSec));
    expect(await quota()).toMatchObject({ stored: 0, reserved: body.length });
    expect((await put(r.body.url, r.body.headers, body)).status).toBe(200);
    const done = await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ kind: 'pdf', status: 'ready', bytes: body.length, quotaBytes: body.length, mime: 'application/pdf', ownerTeacher: { id: world.teacherA, name: 'أحمد سمير' } });
    expect(done.text).not.toMatch(FORBIDDEN_IN_DTO);
    expect(await quota()).toMatchObject({ stored: body.length, reserved: 0 });
    expect(s3.fake.calls.some((c) => c.op === 'get' && c.status === 206)).toBe(true);
    // the staff's link: a 5-minute presigned GET, inline, typed
    const link = await h!.call('GET', `/api/learning/media/${r.body.mediaId}/file`, { token: as(world.users.teacher) });
    expect(link.body).toMatchObject({ disposition: 'inline', url: expect.stringContaining('X-Amz-Expires=300') });
    const got = await fetch(link.body.url);
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(got.headers.get('content-disposition')).toMatch(/^inline; filename=".*\.pdf"; filename\*=UTF-8''/);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(body);
    // listed in «ملفات التعلّم», never with a key
    const list = await h!.call('GET', '/api/learning/media?kind=pdf', { token: as(world.users.teacher) });
    expect(list.body.items.map((m: { id: number }) => m.id)).toEqual([r.body.mediaId]);
    expect(list.text).not.toMatch(FORBIDDEN_IN_DTO);
  });

  it('a type or size that cannot be: 422 learn_file_invalid / 413 learn_upload_too_large {limit}', async (t) => {
    need(t);
    expect(await start({ kind: 'pdf', name: 'x.pdf', bytes: 10, mime: 'image/png' })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await pdfStart(LRN_UPLOAD_LIMITS.pdfMaxBytes + 1)).toMatchObject({ status: 413, code: 'learn_upload_too_large', body: { details: { limit: LRN_UPLOAD_LIMITS.pdfMaxBytes } } });
    expect(await start({ kind: 'pdf', name: 'x.pdf', bytes: 0, mime: 'application/pdf' })).toMatchObject({ status: 422, code: 'validation' });
  });

  it('a BIGGER object than declared is deleted and the file failed (413); a SMALLER one is incomplete (the PUT is retried)', async (t) => {
    need(t);
    const r = await pdfStart(1000);
    await put(r.body.url, r.body.headers, pdfBytes(2000));
    expect(await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } }))
      .toMatchObject({ status: 413, code: 'learn_upload_too_large' });
    const [row] = (await world.db.execute(sql`select status, failure, reserved_bytes::int as reserved from lrn_media where id = ${r.body.mediaId}`)).rows as { status: string; failure: string; reserved: number }[];
    expect(row).toEqual({ status: 'failed', failure: 'too_large', reserved: 0 });
    expect(s3.fake.objects.size).toBe(0);
    const small = await pdfStart(1000);
    await put(small.body.url, small.body.headers, pdfBytes(500));
    expect(await h!.call('POST', `/api/learning/uploads/${small.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } }))
      .toMatchObject({ status: 422, code: 'learn_upload_incomplete' });
    await put(small.body.url, small.body.headers, pdfBytes(1000));
    const again = await h!.call('POST', `/api/learning/uploads/${small.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } });
    expect(again.body?.status, again.text).toBe('ready');
    // nothing uploaded at all
    const none = await pdfStart(1000);
    expect(await h!.call('POST', `/api/learning/uploads/${none.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } }))
      .toMatchObject({ status: 422, code: 'learn_upload_incomplete' });
  });

  it('not a PDF (the sniff) → the object deleted, the file failed, its reservation released: 422 learn_file_invalid', async (t) => {
    need(t);
    const fake = Buffer.concat([Buffer.from('<html><script>alert(1)</script>'), Buffer.alloc(969, 0x20)]);
    const r = await pdfStart(fake.length);
    await put(r.body.url, r.body.headers, fake);
    expect(await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } }))
      .toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(s3.fake.objects.size).toBe(0);
    expect(await quota()).toMatchObject({ reserved: 0, stored: 0 });
  });
});

describe.skipIf(!world.up)('uploads: the quota and the rates', () => {
  it('the reservation race (gate): two uploads, one slot — exactly one wins, under the advisory lock; the loser reserved nothing', async (t) => {
    need(t);
    world.tenant.limits = { learningStorageBytes: 50 * MB } as never;
    const [a, b] = await Promise.all([pdfStart(30 * MB), pdfStart(30 * MB, world.teacherB_user)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser).toMatchObject({ code: 'learn_quota_exceeded', body: { details: { used: 0, reserved: 30 * MB, limit: 50 * MB } } });
    expect(await quota()).toMatchObject({ reserved: 30 * MB, n: 1 });
    // many at once: the sum never passes the limit
    world.tenant.limits = { learningStorageBytes: 100 * MB } as never;
    await world.db.execute(sql`delete from lrn_media`);
    const many = await Promise.all(Array.from({ length: 3 }, (_, i) => pdfStart(40 * MB, i % 2 ? world.users.teacher : world.teacherB_user)));
    expect(many.filter((r) => r.status === 200).length).toBe(2);
    expect(many.filter((r) => r.code === 'learn_quota_exceeded').length).toBe(1);
    expect(Number((await quota()).reserved)).toBeLessThanOrEqual(100 * MB);
  });

  it('stored + reserved count; an abort or an expired upload gives its reservation back', async (t) => {
    need(t);
    world.tenant.limits = { learningStorageBytes: 10 * MB } as never;
    const a = await pdfStart(6 * MB);
    expect(await pdfStart(6 * MB)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    expect((await h!.call('DELETE', `/api/learning/uploads/${a.body.mediaId}`, { token: as(world.users.teacher) })).status).toBe(204);
    expect(await quota()).toMatchObject({ n: 0 });
    const b = await pdfStart(6 * MB);
    expect(b.status).toBe(200);
    // past its 24 h the upload stops holding the slot; the daily pass removes it
    await world.db.execute(sql`update lrn_media set upload_expires_at = now() - interval '1 minute' where id = ${b.body.mediaId}`);
    expect((await pdfStart(6 * MB)).status).toBe(200);
    const svc = h!.app.get(LearningMediaService);
    const c: ReqCtx = { kind: 'tenant', tenant: world.tenant, db: world.db, platformDb: platformDb(), lang: 'ar', host: '' };
    expect(await runWithContext(c, () => svc.expireUploads(world.db))).toBe(1);
    expect((await world.db.execute(sql`select 1 from lrn_media where id = ${b.body.mediaId}`)).rows).toEqual([]);
  });

  it('≤ 3 open uploads per center (429 learn_uploads_busy); ≤ 30 starts per user an hour (429 learn_upload_rate)', async (t) => {
    need(t);
    for (let i = 0; i < 3; i++) expect((await pdfStart(1000)).status).toBe(200);
    expect(await pdfStart(1000)).toMatchObject({ status: 429, code: 'learn_uploads_busy' });
    await world.db.execute(sql`delete from lrn_media`);
    h!.app.get(LearningMediaService).resetRateForTests();
    for (let i = 0; i < 30; i++) {
      const r = await pdfStart(1000);
      expect(r.status).toBe(200);
      await h!.call('DELETE', `/api/learning/uploads/${r.body.mediaId}`, { token: as(world.users.teacher) });
    }
    expect(await pdfStart(1000)).toMatchObject({ status: 429, code: 'learn_upload_rate' });
    expect((await pdfStart(1000, world.teacherB_user)).status).toBe(200);
  });
});

describe.skipIf(!world.up)('uploads: video sources (P2 content) and multipart', () => {
  it('video while the platform does not list the center for video: 409 learn_video_off (P1: every center)', async (t) => {
    need(t);
    await setLearning(world, { listed: true, video: false });
    expect(await start({ kind: 'video', name: 'lecture.mp4', bytes: 100 * MiB, mime: 'video/mp4' })).toMatchObject({ status: 409, code: 'learn_video_off' });
  });

  it('ListParts mismatch (gate): a missing part, a part of the wrong size → 422 learn_upload_incomplete; resumed → complete → uploaded', async (t) => {
    need(t);
    await setLearning(world, { listed: true, video: true });
    try {
      const size = 4 * LRN_UPLOAD_LIMITS.partBytes + 10;
      const r = await start({ kind: 'video', name: 'محاضرة.mp4', bytes: size, mime: 'video/mp4' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ mode: 'multipart', partSize: LRN_UPLOAD_LIMITS.partBytes, partCount: 5 });
      expect(r.body.parts.map((p: { n: number }) => p.n)).toEqual([1, 2, 3, 4, 5]);
      const more = await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/parts`, { token: as(world.users.teacher), body: { from: 4, count: 50 } });
      expect(more.body.parts.map((p: { n: number }) => p.n)).toEqual([4, 5]);
      const urls = new Map<number, string>(r.body.parts.map((p: { n: number; url: string }) => [p.n, p.url]));
      const part = (n: number, bytes: number) => {
        const b = Buffer.alloc(bytes, n);
        if (n === 1) b.write('\0\0\0\x20ftypisom', 0, 'latin1');
        return b;
      };
      const P = LRN_UPLOAD_LIMITS.partBytes;
      for (const n of [1, 2, 4]) expect((await fetch(urls.get(n)!, { method: 'PUT', body: part(n, P) })).status).toBe(200);
      await fetch(urls.get(5)!, { method: 'PUT', body: part(5, 9) }); // one byte short
      const complete = (parts: { n: number; bytes: number }[]) => h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts } });
      const declared = [{ n: 1, bytes: P }, { n: 2, bytes: P }, { n: 3, bytes: P }, { n: 4, bytes: P }, { n: 5, bytes: 10 }];
      expect(await complete(declared)).toMatchObject({ status: 422, code: 'learn_upload_incomplete', body: { details: { missing: [3], wrongSize: [5] } } });
      // the browser's own list disagreeing with the plan is refused too
      await fetch(urls.get(3)!, { method: 'PUT', body: part(3, P) });
      await fetch(urls.get(5)!, { method: 'PUT', body: part(5, 10) });
      expect(await complete([{ n: 1, bytes: P }, { n: 2, bytes: P - 1 }, { n: 3, bytes: P }, { n: 4, bytes: P }, { n: 5, bytes: 10 }]))
        .toMatchObject({ status: 422, body: { details: { missing: [], wrongSize: [2] } } });
      const done = await complete(declared);
      expect(done).toMatchObject({ status: 200, body: { kind: 'video', status: 'uploaded', bytes: size, quotaBytes: size } });
      expect(s3.fake.objects.size).toBe(1);
      expect(s3.fake.uploads.size).toBe(0);
      expect(done.text).not.toMatch(FORBIDDEN_IN_DTO);
    } finally {
      await setLearning(world, { listed: true, video: false });
    }
  });

  it('not a video (no ftyp / EBML) → failed not_video; an abort aborts the multipart upload in the bucket', async (t) => {
    need(t);
    await setLearning(world, { listed: true, video: true });
    try {
      const r = await start({ kind: 'video', name: 'x.mp4', bytes: 100, mime: 'video/mp4' });
      await put(r.body.url, r.body.headers, Buffer.alloc(100, 1));
      expect(await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } }))
        .toMatchObject({ status: 422, code: 'learn_file_invalid' });
      expect((await world.db.execute(sql`select failure from lrn_media where id = ${r.body.mediaId}`)).rows).toEqual([{ failure: 'not_video' }]);
      const m = await start({ kind: 'video', name: 'y.mkv', bytes: 70 * MiB, mime: 'video/x-matroska' });
      expect(s3.fake.uploads.size).toBe(1);
      expect((await h!.call('DELETE', `/api/learning/uploads/${m.body.mediaId}`, { token: as(world.users.teacher) })).status).toBe(204);
      expect(s3.fake.uploads.size).toBe(0);
      expect(await h!.call('POST', `/api/learning/uploads/${m.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } })).toMatchObject({ status: 404 });
    } finally {
      await setLearning(world, { listed: true, video: false });
    }
  });

  it('the bucket refusing at the start: 503 media_storage_unavailable and no row left', async (t) => {
    need(t);
    await setLearning(world, { listed: true, video: true });
    try {
      s3.fake.faults.push({ op: 'multipart', kind: 'http500', times: 2 });
      expect(await start({ kind: 'video', name: 'z.mp4', bytes: 70 * MiB, mime: 'video/mp4' })).toMatchObject({ status: 503, code: 'media_storage_unavailable' });
      expect(await quota()).toMatchObject({ n: 0 });
    } finally {
      await setLearning(world, { listed: true, video: false });
    }
  });
});

describe.skipIf(!world.up)('uploads: the disk store (LEARN_S3_* unset) and its local route', () => {
  it('PUT to the API\'s local URL (token = the credential, no bearer), complete, the link serves the file; refused tokens are 404', async (t) => {
    need(t);
    setLearnStoreForTests(local);
    const body = pdfBytes(5000);
    const r = await pdfStart(body.length);
    expect(r.body.url).toMatch(/^\/api\/public\/learn-files\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    // the wrong type, too many bytes, another center's host: refused
    expect((await put(r.body.url, { 'content-type': 'text/html' }, body)).status).toBe(422);
    expect((await put(r.body.url, r.body.headers, pdfBytes(5001))).status).toBe(413);
    expect((await fetch(h!.base + r.body.url, { method: 'PUT', headers: { ...r.body.headers, 'x-test-host': 'b' }, body })).status).toBe(404);
    expect((await put(r.body.url.slice(0, -2) + 'AA', r.body.headers, body)).status).toBe(404);
    expect((await fetch(h!.base + r.body.url)).status).toBe(404); // a PUT token never reads
    expect((await put(r.body.url, r.body.headers, body)).status).toBe(200);
    const done = await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } });
    expect(done.body.status).toBe('ready');
    const link = await h!.call('GET', `/api/learning/media/${r.body.mediaId}/file`, { token: as(world.users.teacher) });
    expect(link.body.url).toMatch(/^\/api\/public\/learn-files\//);
    const got = await fetch(h!.base + link.body.url, { headers: { 'x-test-host': 'a' } });
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(got.headers.get('cache-control')).toBe('private, no-store');
    expect(got.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await got.arrayBuffer())).toEqual(body);
    expect((await fetch(h!.base + link.body.url, { method: 'PUT', headers: { 'content-type': 'application/pdf', 'x-test-host': 'a' }, body })).status).toBe(404);
    expect((await fetch(h!.base + link.body.url, { headers: { 'x-test-host': 'b' } })).status).toBe(404);
  });
});

describe.skipIf(!world.up)('«ملفات التعلّم»: scoping, in use, delete', () => {
  it('a teacher sees and changes only their own files; a file used by a lesson is never deleted (409); delete soft-deletes', async (t) => {
    need(t);
    setLearnStoreForTests(bucket);
    const body = pdfBytes(3000);
    const r = await pdfStart(body.length);
    await put(r.body.url, r.body.headers, body);
    await h!.call('POST', `/api/learning/uploads/${r.body.mediaId}/complete`, { token: as(world.users.teacher), body: { parts: [] } });
    for (const [m, p] of [['GET', `/api/learning/media/${r.body.mediaId}`], ['PATCH', `/api/learning/media/${r.body.mediaId}`], ['DELETE', `/api/learning/media/${r.body.mediaId}`], ['GET', `/api/learning/media/${r.body.mediaId}/file`]] as const) {
      expect(await h!.call(m, p, { token: as(world.teacherB_user), body: m === 'PATCH' ? { title: 'x' } : undefined }), `${m} ${p}`).toMatchObject({ status: 404 });
    }
    expect((await h!.call('GET', '/api/learning/media', { token: as(world.teacherB_user) })).body.items).toEqual([]);
    expect((await h!.call('PATCH', `/api/learning/media/${r.body.mediaId}`, { token: as(world.users.teacher), body: { title: 'ملخص' } })).body.title).toBe('ملخص');
    const c = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: { ar: 'مقرر', en: '' } } });
    const u = await h!.call('POST', `/api/learning/courses/${c.body.id}/units`, { token: as(world.users.teacher), body: { title: { ar: 'وحدة', en: '' } } });
    const l = await h!.call('POST', `/api/learning/units/${u.body.id}/lessons`, { token: as(world.users.teacher), body: { kind: 'pdf', title: { ar: 'ملف', en: '' }, mediaId: r.body.mediaId } });
    expect(l.body).toMatchObject({ mediaId: r.body.mediaId, mediaStatus: 'ready', media: { id: r.body.mediaId, usedBy: 1 } });
    expect((await h!.call('POST', `/api/learning/lessons/${l.body.id}/publish`, { token: as(world.users.teacher) })).body.status).toBe('published');
    expect(await h!.call('DELETE', `/api/learning/media/${r.body.mediaId}`, { token: as(world.users.teacher) })).toMatchObject({ status: 409, code: 'learn_media_in_use', body: { details: { lessons: 1 } } });
    await h!.call('DELETE', `/api/learning/lessons/${l.body.id}`, { token: as(world.users.teacher) });
    expect((await h!.call('DELETE', `/api/learning/media/${r.body.mediaId}`, { token: as(world.users.teacher) })).status).toBe(204);
    expect(await quota()).toMatchObject({ stored: 0, n: 0 });
    expect(await h!.call('GET', `/api/learning/media/${r.body.mediaId}`, { token: as(world.users.teacher) })).toMatchObject({ status: 404 });
  });
});
