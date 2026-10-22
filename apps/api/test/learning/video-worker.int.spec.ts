/**
 * L-V1 — the worker protocol v1 CONTRACT SUITE (docs/PHASE9-LMS-PLAN.md §4.6, §5.1, §5.5, §13.2 V1 «every call, replays,
 * lease loss»), over HTTP with the real global guards, the fake bucket + CDN (fake-s3.ts) and the fake worker
 * (fakes/fake-worker.ts) on the CONSOLE host:
 *   - the gate (token, IP allowlist, X-ECMS-Worker major, console host only);
 *   - a video upload completes `uploaded` → queued (a job); claim → ClaimedJob (schema), the media `processing` in a new
 *     attempt; the whole run → `ready` with its manifest, sealed keys, poster, stored bytes, the job `done`, the worker
 *     row, the usage and the uploader's notification;
 *   - every call replayed (probe, keys, rendition, complete: the same answer; claim: nothing more);
 *   - lease loss (a wrong token: 409 on every call; an expired lease: requeued with a new attempt, the old keys gone),
 *     retryable / permanent / last failures, the probe's rejects, the 1080p option and no upscaling, the keys' conflict,
 *     upload paths (before the keys, outside the ladder), a rendition that does not match its upload, the console's
 *     pause, the disk floor, a center not listed for video, the 24-hour fairness and the priority, cancel on delete.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning } from './authoring-harness.js';
import { insertTenantRows, startVideoApp, startVideoBucket, stopVideoBucket, type VideoApp } from './video-harness.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { ClaimedJobSchema, DEFAULT_PLATFORM_SETTINGS, WorkerConfigSchema } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { env } from '../../src/config/env.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { openContentKey, sealContentKey } from '../../src/learning/video/content-keys.js';
import { LearningVideoModule } from '../../src/learning/video/learning-video.module.js';
import { VideoJobs } from '../../src/learning/video/video-jobs.js';
import { FakeWorker, syntheticSource, type ClaimedJobLike } from '../fakes/fake-worker.js';
import type { FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
const world = await openLearnWorld();
let h: VideoApp | undefined;
let s3: FakeS3Servers;
let fw: FakeWorker;
const need = (t: TestContext) => { if (!h) t.skip(); };

const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await world.db.execute(query)).rows as T[];
const pq = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];
const media = async (id: number) => (await q<{ status: string; failure: string | null; attempt: number; cdn_prefix: string | null; manifest: { renditions: { name: string }[] } | null; key_groups: number | null; stored_bytes: string; poster_path: string | null; src_delete_after: Date | null }>(sql`select * from lrn_media where id = ${id}`))[0]!;
const job = async (mediaId: number) => (await pq<{ id: string; status: string; attempt: number; not_before: Date; lease_token: string | null; last_error: string | null; active_sec: number; duration_ms: number | null; ladder: string[] | null; priority: number }>(sql`select * from learning_jobs where media_id = ${mediaId} order by id desc limit 1`))[0];

/** A video uploaded by the owner through the API (one presigned PUT) → its media id; the completion queues it. */
async function uploadVideo(bytes = 4096, name = 'lecture.mp4'): Promise<number> {
  const token = h!.staff(world.users.owner);
  const start = await h!.call('POST', '/api/learning/uploads', { token, body: { kind: 'video', name, bytes, mime: 'video/mp4' } });
  expect(start.status, JSON.stringify(start.body)).toBe(200);
  const body = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), randomBytes(bytes - 12)]);
  const put = await fetch(start.body.url, { method: 'PUT', headers: start.body.headers, body });
  expect(put.status).toBe(200);
  const done = await h!.call('POST', `/api/learning/uploads/${start.body.mediaId}/complete`, { token, body: { parts: [] } });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return start.body.mediaId as number;
}

async function claimOne(): Promise<ClaimedJobLike> {
  const c = await fw.claim();
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return c.body as ClaimedJobLike;
}

const setVideoSetting = (o: { listed?: boolean; paused?: boolean; maxQueued?: number; centers?: number[] } = {}) => putSetting('learning', {
  ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [1, 2], video: { allCenters: false, tenantIds: o.listed === false ? [] : (o.centers ?? [1, 2]) },
  worker: { ...DEFAULT_PLATFORM_SETTINGS.learning.worker, paused: o.paused ?? false, maxQueuedPerCenter: o.maxQueued ?? 10 },
}, platformDb());

beforeAll(async () => {
  if (!world.up) return;
  await insertTenantRows();
  s3 = await startVideoBucket();
  h = await startVideoApp(world, { imports: [LearningAuthoringModule, LearningVideoModule] });
  await setLearning(world, { listed: true, video: true });
  await setVideoSetting();
  fw = new FakeWorker({ api: h.base, token: VIDEO_WORKER_TOKEN, workerId: 'vps1', headers: { 'x-test-host': 'platform' } });
});

afterAll(async () => {
  await h?.close();
  stopVideoBucket();
  await s3?.close();
  if (world.up) await world.end();
}, 120_000);

beforeEach(async () => {
  if (!world.up) return;
  h?.app.get(LearningMediaService).resetRateForTests();
  await setVideoSetting();
  await platformDb().execute(sql`delete from learning_jobs; delete from learning_workers; delete from learning_usage_daily`);
  await world.db.execute(sql`delete from lrn_lessons; delete from lrn_media_keys; delete from lrn_media; delete from notification_receipts; delete from notifications; update lrn_settings set video_1080p = false`);
});

describe.skipIf(!world.up)('the worker gate (console host only)', () => {
  it('no / a wrong token → 401; another protocol major → 426; a center host → not the route; the IP allowlist', async (t) => {
    need(t);
    expect(await h!.call('GET', '/api/worker/v1/config', { host: 'platform' })).toMatchObject({ status: 401, code: 'worker_unauthorized' });
    expect(await h!.worker('GET', '/api/worker/v1/config', undefined, { token: 'x'.repeat(43) })).toMatchObject({ status: 401, code: 'worker_unauthorized' });
    expect(await h!.worker('GET', '/api/worker/v1/config', undefined, { header: 'vps1/2.0.0' })).toMatchObject({ status: 426, code: 'worker_protocol' });
    expect(await h!.worker('GET', '/api/worker/v1/config', undefined, { header: 'not a worker' })).toMatchObject({ status: 426 });
    expect((await h!.call('GET', '/api/worker/v1/config', { host: 'a', headers: { authorization: `Bearer ${VIDEO_WORKER_TOKEN}`, 'x-ecms-worker': 'vps1/1.0.0' } })).status).toBe(404);
    expect((await h!.worker('GET', '/api/worker/v1/config')).status).toBe(200);
    const e = env() as { LEARN_WORKER_ALLOWED_IPS?: string };
    e.LEARN_WORKER_ALLOWED_IPS = '203.0.113.9';
    try {
      const headers = { authorization: `Bearer ${VIDEO_WORKER_TOKEN}`, 'x-ecms-worker': 'vps1/1.0.0' };
      expect((await h!.call('GET', '/api/worker/v1/config', { host: 'platform', headers, ip: '203.0.113.10' })).status).toBe(401);
      expect((await h!.call('GET', '/api/worker/v1/config', { host: 'platform', headers, ip: '203.0.113.9' })).status).toBe(200);
      expect((await h!.call('GET', '/api/worker/v1/config', { host: 'platform', headers, ip: '::ffff:203.0.113.9' })).status).toBe(200);
    } finally {
      delete e.LEARN_WORKER_ALLOWED_IPS;
    }
  });

  it('GET config: the schema, the console pause and window, the API health; the worker row', async (t) => {
    need(t);
    const c = await fw.config();
    expect(c.status).toBe(200);
    expect(WorkerConfigSchema.parse(c.body)).toMatchObject({ paused: false, offPeak: { from: '23:00', to: '08:00', tz: 'Africa/Cairo' }, dayDuty: 0.5, minFreeDiskBytes: 8 * 1024 ** 3 });
    expect(c.body.api.rssBytes).toBeGreaterThan(0);
    await setVideoSetting({ paused: true });
    expect((await fw.config()).body.paused).toBe(true);
    const [w] = await pq<{ worker_id: string; version: string; state: string }>(sql`select * from learning_workers`);
    expect(w).toMatchObject({ worker_id: 'vps1', version: '1.0.0' });
  });
});

describe.skipIf(!world.up)('a job end to end, and every call replayed', () => {
  it('upload → queued → claim → probe → keys → segments → renditions → poster → complete → ready', async (t) => {
    need(t);
    const id = await uploadVideo();
    expect((await media(id)).status).toBe('queued');
    expect(await job(id)).toMatchObject({ status: 'queued', attempt: 0 });
    // the staff see it queued, with a place and an ETA
    const dto = await h!.call('GET', `/api/learning/media/${id}`, { token: h!.staff(world.users.owner) });
    expect(dto.body).toMatchObject({ status: 'queued', stage: 'queued', queuePosition: 1 });
    expect(dto.body.etaSec).toBeGreaterThan(0);
    expect(JSON.stringify(dto.body)).not.toMatch(/lrn\/v\/|src\/t1\/|X-Amz/);

    const claimed = await claimOne();
    expect(ClaimedJobSchema.parse(claimed)).toMatchObject({ attempt: 1, kind: 'transcode', ladderPlan: ['720p', '480p', '360p'], segmentSec: 6, keyGroupSegments: 10 });
    expect(claimed.src.url.startsWith(s3.endpoint)).toBe(true);
    expect(claimed.src.bytes).toBe(4096);
    expect((await media(id))).toMatchObject({ status: 'processing', attempt: 1, cdn_prefix: claimed.out.prefix });
    expect((await fw.claim()).status).toBe(204); // nothing else queued

    const src = syntheticSource(125, { height: 720 });
    const r = await fw.process(claimed, src);
    expect(r.ladder).toEqual(['720p', '480p', '360p']);
    expect(r.keyGroups).toBe(3);
    const m = await media(id);
    expect(m).toMatchObject({ status: 'ready', failure: null, key_groups: 3 });
    expect(m.manifest!.renditions.map((x) => x.name)).toEqual(['720p', '480p', '360p']);
    expect(m.poster_path).toBe(`${s3.cdnBase}/${claimed.out.prefix}/poster.jpg`);
    const uploadedBytes = [...r.uploaded.values()].reduce((n, b) => n + b.length, 0) + src.poster.length;
    expect(Number(m.stored_bytes)).toBe(4096 + uploadedBytes);
    expect(new Date(m.src_delete_after!).getTime()).toBeGreaterThan(Date.now() + 29 * 86400_000);
    // the keys: sealed (never the key's bytes), opening only with their own AAD
    const keys = await q<{ group_no: number; key_sealed: string }>(sql`select group_no, key_sealed from lrn_media_keys where media_id = ${id} and attempt = 1 order by group_no`);
    expect(keys.map((k) => k.group_no)).toEqual([0, 1, 2]);
    keys.forEach((k, g) => {
      expect(k.key_sealed).not.toContain(r.keys[g]!.toString('base64'));
      expect(k.key_sealed).not.toContain(r.keys[g]!.toString('hex'));
      expect(openContentKey('ecms_t_x', id, 1, g, sealContentKey('ecms_t_x', id, 1, g, r.keys[g]!)).equals(r.keys[g]!)).toBe(true);
    });
    expect(() => openContentKey(world.tenant.dbName, id, 1, 1, keys[0]!.key_sealed)).toThrow();
    // the segments: public-read, immutable, the bytes the worker encrypted
    const seg = s3.fake.objects.get(`${claimed.out.prefix}/720p/00001.m4s`)!;
    expect(seg).toMatchObject({ acl: 'public-read', cacheControl: 'public, max-age=31536000, immutable', contentType: 'video/mp4' });
    expect(seg.bytes.equals(r.uploaded.get('720p/00001.m4s')!)).toBe(true);
    // the job, the worker, the usage, the notification
    expect(await job(id)).toMatchObject({ status: 'done', duration_ms: 125_000, ladder: ['720p', '480p', '360p'] });
    expect((await pq(sql`select state from learning_workers where worker_id = 'vps1'`))[0]).toMatchObject({ state: 'working' });
    expect((await pq<{ transcode_seconds: number }>(sql`select transcode_seconds from learning_usage_daily where tenant_id = 1`))[0]?.transcode_seconds).toBe(125);
    const n = await q<{ kind: string; link: string }>(sql`select kind, link from notifications where kind like 'learning.%'`);
    expect(n).toEqual([{ kind: 'learning.video_ready', link: '/learning/media' }]);

    // replays after the end: complete answers the same, every other call is past its lease, nothing changes
    expect((await fw.probe(claimed, src)).status).toBe(409);
    expect((await fw.putKeys(claimed, r.keys)).status).toBe(409);
    expect((await fw.complete(claimed, src.poster.length)).status).toBe(204);
    expect((await fw.claim()).status).toBe(204);
    expect((await media(id)).status).toBe('ready');
  });

  it('within the lease every call is idempotent: probe, keys (409 for another set), upload-urls, rendition', async (t) => {
    need(t);
    const id = await uploadVideo();
    const claimed = await claimOne();
    const src = syntheticSource(65);
    const r = await fw.process(claimed, src, { stopAfter: 'rendition' });
    expect((await fw.probe(claimed, src)).body).toEqual({ ladder: r.ladder, keyGroups: 2 });
    expect((await fw.putKeys(claimed, r.keys)).status).toBe(204);
    expect(await fw.putKeys(claimed, [randomBytes(16), r.keys[1]!])).toMatchObject({ status: 409, body: { code: 'worker_keys_conflict' } });
    expect((await fw.uploadUrls(claimed, ['720p/00001.m4s'])).status).toBe(200);
    // a rendition again (720p): its manifest entry replaced, not doubled
    const c = src.ladder['720p']!;
    const again = await fw.rendition(claimed, {
      name: '720p', bandwidth: 1000, avgBandwidth: 900, codecs: c.codecs, resolution: c.resolution, frameRate: 30, init: { bytes: c.init.length },
      segments: c.segments.map((_, i) => ({ n: i + 1, dur: c.durations[i], bytes: r.uploaded.get(`720p/${String(i + 1).padStart(5, '0')}.m4s`)!.length, md5: (s3.fake.objects.get(`${claimed.out.prefix}/720p/${String(i + 1).padStart(5, '0')}.m4s`)!).md5 })),
    });
    expect(again.status).toBe(204);
    expect((await media(id)).manifest!.renditions.filter((x) => x.name === '720p')).toHaveLength(1);
  });
});

describe.skipIf(!world.up)('lease loss, failures and the probe', () => {
  it('a wrong lease token → 409 lease_lost on every job call', async (t) => {
    need(t);
    await uploadVideo();
    const claimed = await claimOne();
    const bad = { ...claimed, leaseToken: '00000000-0000-4000-8000-000000000000' };
    const src = syntheticSource(30);
    for (const r of [await fw.heartbeat(bad), await fw.probe(bad, src), await fw.putKeys(bad, [randomBytes(16)]), await fw.uploadUrls(bad, ['poster.jpg']),
      await fw.complete(bad, 10), await fw.fail(bad, 'encode', true)]) {
      expect(r).toMatchObject({ status: 409, body: { code: 'lease_lost' } });
    }
  });

  it('an expired lease → requeued with a new attempt after the backoff; the stale worker is refused; the old keys are gone', async (t) => {
    need(t);
    const id = await uploadVideo();
    const first = await claimOne();
    await fw.process(first, syntheticSource(30), { stopAfter: 'keys' });
    await platformDb().execute(sql`update learning_jobs set lease_until = now() - interval '1 second' where id = ${first.id}`);
    expect(await h!.app.get(VideoJobs).leaseSweep()).toBe(1);
    const j = (await job(id))!;
    expect(j).toMatchObject({ status: 'queued', attempt: 1, lease_token: null });
    expect(j.last_error).toMatch(/^timeout/);
    expect(new Date(j.not_before).getTime()).toBeGreaterThan(Date.now() + 590_000);
    expect((await media(id)).status).toBe('queued');
    expect(await q(sql`select 1 from lrn_media_keys where media_id = ${id}`)).toHaveLength(0);
    expect((await fw.heartbeat(first)).status).toBe(409);
    expect((await fw.claim()).status).toBe(204); // not before its backoff
    await platformDb().execute(sql`update learning_jobs set not_before = now() where media_id = ${id}`);
    const second = await claimOne();
    expect(second.attempt).toBe(2);
    expect(second.out.prefix).toBe(first.out.prefix.replace(/a1$/, 'a2'));
    await fw.process(second, syntheticSource(30));
    expect((await media(id))).toMatchObject({ status: 'ready', attempt: 2 });
  });

  it('fail: retryable → back to the queue (10 min, then 60); the last → failed + the staff told; a permanent code at once', async (t) => {
    need(t);
    const id = await uploadVideo();
    let c = await claimOne();
    expect((await fw.fail(c, 'encode', true, 'ffmpeg exited 1')).status).toBe(204);
    expect(await job(id)).toMatchObject({ status: 'queued', attempt: 1 });
    expect(new Date((await job(id))!.not_before).getTime() - Date.now()).toBeGreaterThan(590_000);
    for (const backoff of [3_590_000, 0]) {
      await platformDb().execute(sql`update learning_jobs set not_before = now() where media_id = ${id}`);
      c = await claimOne();
      expect((await fw.fail(c, 'upload', true)).status).toBe(204);
      if (backoff) expect(new Date((await job(id))!.not_before).getTime() - Date.now()).toBeGreaterThan(backoff);
    }
    expect(await job(id)).toMatchObject({ status: 'failed' });
    expect(await media(id)).toMatchObject({ status: 'failed', failure: 'upload' });
    expect((await q<{ kind: string }>(sql`select kind from notifications`)).map((x) => x.kind)).toEqual(['learning.video_failed']);

    const id2 = await uploadVideo();
    c = await claimOne();
    expect((await fw.fail(c, 'not_video', true)).status).toBe(204); // permanent whatever `retryable` says
    expect(await media(id2)).toMatchObject({ status: 'failed', failure: 'not_video' });
    // the staff's retry puts it back (attempts reset)
    const retry = await h!.call('POST', `/api/learning/media/${id2}/retry`, { token: h!.staff(world.users.owner) });
    expect(retry.status, JSON.stringify(retry.body)).toBe(200);
    expect(retry.body).toMatchObject({ status: 'queued', failure: null });
    expect(await job(id2)).toMatchObject({ status: 'queued', attempt: 0 });
  });

  it('the probe: the ladder never upscales; 1080p only with «جودة 1080p»; too long / unsupported / too small are permanent 422', async (t) => {
    need(t);
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    await uploadVideo();
    let c = await claimOne();
    expect(c.ladderPlan).toEqual(['1080p', '720p', '480p', '360p']);
    expect((await fw.probe(c, syntheticSource(60, { height: 1080 }))).body).toEqual({ ladder: ['1080p', '720p', '480p', '360p'], keyGroups: 1 });
    expect((await fw.probe(c, { ...syntheticSource(60), width: 640, height: 400 })).body).toEqual({ ladder: ['360p'], keyGroups: 1 });
    // a portrait phone video (rotation 90): the displayed height is its width
    expect((await fw.probe(c, { ...syntheticSource(61), width: 1280, height: 720, rotation: 90 })).body).toEqual({ ladder: ['1080p', '720p', '480p', '360p'], keyGroups: 2 });
    await world.db.execute(sql`update lrn_settings set video_1080p = false`);
    for (const [src, reject] of [
      [{ ...syntheticSource(60), durationMs: 181 * 60_000 }, 'too_long'],
      [{ ...syntheticSource(60), vCodec: 'mpeg2video' }, 'unsupported'],
      [{ ...syntheticSource(60), width: 176, height: 100 }, 'too_small'],
      [{ ...syntheticSource(60), vCodec: '' }, 'no_video'],
    ] as const) {
      const id = await uploadVideo();
      c = await claimOne();
      expect(await fw.probe(c, src)).toMatchObject({ status: 422, body: { code: 'worker_probe_rejected', details: { reject } } });
      expect(await media(id)).toMatchObject({ status: 'failed', failure: reject });
      expect((await job(id))!.status).toBe('failed');
    }
  });

  it('upload URLs only after the keys and only for the ladder; signed public-read + immutable + the type', async (t) => {
    need(t);
    await uploadVideo();
    const c = await claimOne();
    await fw.process(c, syntheticSource(30, { height: 480 }), { stopAfter: 'probe' });
    expect(await fw.uploadUrls(c, ['480p/00001.m4s'])).toMatchObject({ status: 409, body: { code: 'worker_keys_missing' } });
    expect((await fw.putKeys(c, [randomBytes(16), randomBytes(16)])).status).toBe(422); // 30 s = one group
    expect((await fw.putKeys(c, [randomBytes(16)])).status).toBe(204);
    expect(await fw.uploadUrls(c, ['720p/00001.m4s'])).toMatchObject({ status: 422, body: { code: 'worker_bad_path' } });
    expect((await fw.uploadUrls(c, ['../src/x'])).status).toBe(422);
    expect((await fw.uploadUrls(c, ['480p/99999.m4s'])).status).toBe(422);
    const u = await fw.uploadUrls(c, ['480p/init.mp4', '480p/00005.m4s', 'poster.jpg']);
    expect(u.status).toBe(200);
    for (const x of u.body.urls as { path: string; url: string; headers: Record<string, string> }[]) {
      expect(x.url).toContain(`/${c.out.prefix}/${x.path}`);
      expect(decodeURIComponent(new URL(x.url).searchParams.get('X-Amz-SignedHeaders')!).split(';')).toEqual(expect.arrayContaining(['cache-control', 'content-type', 'host', 'x-amz-acl']));
      expect(x.headers).toEqual({ 'content-type': x.path.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4', 'x-amz-acl': 'public-read', 'cache-control': 'public, max-age=31536000, immutable' });
      // a private upload with the same URL is refused by the bucket
      const res = await fetch(x.url, { method: 'PUT', headers: { ...x.headers, 'x-amz-acl': 'private' }, body: new Uint8Array(randomBytes(10)) });
      expect(res.status).toBe(403);
    }
  });

  it('a rendition that does not match its upload → 422 (size / MD5 / gaps / duration); complete before everything → 409', async (t) => {
    need(t);
    await uploadVideo();
    const c = await claimOne();
    const src = syntheticSource(30, { height: 360 });
    const r = await fw.process(c, src, { stopAfter: 'upload' });
    const seg = (n: number) => r.uploaded.get(`360p/${String(n).padStart(5, '0')}.m4s`)!;
    const base = { name: '360p', bandwidth: 1000, avgBandwidth: 900, codecs: 'avc1.64001e,mp4a.40.2', resolution: '640x360', frameRate: 30, init: { bytes: src.ladder['360p']!.init.length } };
    const segments = (f: (n: number) => Partial<{ dur: number; bytes: number; md5: string }> = () => ({})) =>
      [1, 2, 3, 4, 5].map((n) => ({ n, dur: 6, bytes: seg(n).length, md5: s3.fake.objects.get(`${c.out.prefix}/360p/${String(n).padStart(5, '0')}.m4s`)!.md5, ...f(n) }));
    expect(await fw.complete(c, 10)).toMatchObject({ status: 409, body: { code: 'worker_incomplete' } });
    expect(await fw.rendition(c, { ...base, segments: segments(() => ({ md5: '0'.repeat(32) })) })).toMatchObject({ status: 422, body: { details: { why: 'mismatch' } } });
    expect(await fw.rendition(c, { ...base, segments: segments(() => ({ bytes: 7 })) })).toMatchObject({ status: 422 });
    expect(await fw.rendition(c, { ...base, segments: segments().filter((s) => s.n !== 3) })).toMatchObject({ status: 422, body: { details: { why: 'gap' } } });
    expect(await fw.rendition(c, { ...base, segments: segments(() => ({ dur: 12 })) })).toMatchObject({ status: 422, body: { details: { why: 'duration' } } });
    expect((await fw.rendition(c, { ...base, segments: segments() })).status).toBe(204);
  });
});

describe.skipIf(!world.up)('the claim: pause, disk, listing, fairness, priority; cancel on delete', () => {
  it('204 while paused, without the disk for the source, or for a center no longer listed for video; never a DRM job', async (t) => {
    need(t);
    await uploadVideo(8192);
    // LEARN_DRM_SYSTEMS unset: no repackage_drm job exists or is handed out
    expect((await fw.call('POST', '/api/worker/v1/claim', { capacity: { freeDiskBytes: 100 * 1024 ** 3, memAvailBytes: 1, load1: 0, ffmpeg: '6.1.1' }, kinds: ['repackage_drm'] })).status).toBe(204);
    expect((await pq<{ kind: string }>(sql`select distinct kind from learning_jobs`)).map((r) => r.kind)).toEqual(['transcode']);
    await setVideoSetting({ paused: true });
    expect((await fw.claim()).status).toBe(204);
    await setVideoSetting();
    expect((await fw.claim({ freeDiskBytes: 8 * 1024 ** 3 + 8192 })).status).toBe(204); // 8192 × 2.2 + 8 GiB > free
    await setVideoSetting({ listed: false });
    expect((await fw.claim()).status).toBe(204);
    await setVideoSetting();
    expect((await fw.claim({ freeDiskBytes: 9 * 1024 ** 3 })).status).toBe(200);
  });

  it('the center with the fewest active seconds in 24 h first; the console\'s priority first of all', async (t) => {
    need(t);
    const a = await uploadVideo();
    const b = await uploadVideo();
    // center 1 encoded an hour in the last day; a job of center 2 (its media row in the shared test database)
    await platformDb().execute(sql`insert into learning_jobs (tenant_id, media_id, status, active_sec, heartbeat_at, finished_at) values (1, 999999, 'done', 3600, now(), now())`);
    await platformDb().execute(sql`update learning_jobs set tenant_id = 2 where media_id = ${b}`);
    expect((await claimOne()).id).toBe(Number((await job(b))!.id));
    await platformDb().execute(sql`update learning_jobs set status = 'queued', lease_token = null where media_id = ${b}`);
    await platformDb().execute(sql`update learning_jobs set priority = 1 where media_id = ${a}`);
    expect((await claimOne()).id).toBe(Number((await job(a))!.id));
  });

  it('heartbeats: active seconds (pauses excluded), a fresh source URL on request, cancel once the media is deleted', async (t) => {
    need(t);
    const id = await uploadVideo();
    const c = await claimOne();
    await platformDb().execute(sql`update learning_jobs set heartbeat_at = now() - interval '20 seconds' where id = ${c.id}`);
    expect((await fw.heartbeat(c, { stage: 'encode', progress: 0.3 })).body).toMatchObject({ leaseSec: 600, cancel: false });
    expect((await job(id))!.active_sec).toBeGreaterThanOrEqual(19);
    await platformDb().execute(sql`update learning_jobs set heartbeat_at = now() - interval '20 seconds' where id = ${c.id}`);
    await fw.heartbeat(c, { paused: true, pauseReason: 'load' });
    const paused = (await job(id))!.active_sec;
    expect(paused).toBeLessThan(45);
    expect((await pq(sql`select state, pause_reason from learning_workers`))[0]).toMatchObject({ state: 'paused', pause_reason: 'load' });
    // the day duty: a beat while running after a paused one counts half the interval (an estimate) …
    await platformDb().execute(sql`update learning_jobs set heartbeat_at = now() - interval '30 seconds' where id = ${c.id}`);
    await fw.heartbeat(c, { paused: false });
    const half = (await job(id))!.active_sec - paused;
    expect(half).toBeGreaterThanOrEqual(14);
    expect(half).toBeLessThanOrEqual(16);
    // … and the worker's own measurement wins when it sends one, bounded by the wall time since its previous beat
    await platformDb().execute(sql`update learning_jobs set heartbeat_at = now() - interval '30 seconds' where id = ${c.id}`);
    await fw.heartbeat(c, { paused: true, activeSec: 27 });
    expect((await job(id))!.active_sec - paused - half).toBe(27);
    await platformDb().execute(sql`update learning_jobs set heartbeat_at = now() - interval '10 seconds' where id = ${c.id}`);
    const before = (await job(id))!.active_sec;
    await fw.heartbeat(c, { activeSec: 500 });
    expect((await job(id))!.active_sec - before).toBeLessThanOrEqual(16);
    expect((await fw.heartbeat(c, { activeSec: 601 })).status).toBe(422);
    const fresh = await fw.heartbeat(c, { needSrcUrl: true });
    expect(fresh.body.srcUrl.startsWith(s3.endpoint)).toBe(true);
    // the staff delete the (unused) video: the next heartbeat cancels and the prefix is purged
    await fw.process(c, syntheticSource(30), { stopAfter: 'upload' });
    expect([...s3.fake.objects.keys()].some((k) => k.startsWith(c.out.prefix))).toBe(true);
    expect((await h!.call('DELETE', `/api/learning/media/${id}`, { token: h!.staff(world.users.owner) })).status).toBe(204);
    expect((await fw.heartbeat(c)).body).toMatchObject({ cancel: true });
    expect((await job(id))!.status).toBe('cancelled');
    const video = c.out.prefix.replace(/a1$/, '');
    for (let i = 0; i < 250 && [...s3.fake.objects.keys()].some((k) => k.startsWith(video)); i++) await new Promise((r) => setTimeout(r, 20));
    expect([...s3.fake.objects.keys()].filter((k) => k.startsWith(video))).toEqual([]);
    expect(await q(sql`select 1 from lrn_media_keys where media_id = ${id}`)).toHaveLength(0);
  });

  it('the queue cap and the month\'s budget keep a video `uploaded`; the repair sweep queues it once there is room', async (t) => {
    need(t);
    // (centers 1 and 2 share the test database: the sweep would see center 1's rows as center 2's too)
    await setVideoSetting({ maxQueued: 1, centers: [1] });
    await uploadVideo();
    const second = await uploadVideo();
    expect((await media(second)).status).toBe('uploaded');
    const dto = await h!.call('GET', `/api/learning/media/${second}`, { token: h!.staff(world.users.owner) });
    expect(dto.body).toMatchObject({ status: 'uploaded', stage: 'full' });
    await setVideoSetting({ maxQueued: 5, centers: [1] });
    expect((await h!.app.get(VideoJobs).repairSweep()).enqueued).toBe(1);
    expect((await media(second)).status).toBe('queued');
    // a spent month: 1200 source minutes used
    await platformDb().execute(sql`insert into learning_jobs (tenant_id, media_id, status, duration_ms) values (1, 999998, 'done', ${1200 * 60_000})`);
    const third = await uploadVideo();
    expect((await media(third)).status).toBe('uploaded');
    expect((await h!.call('GET', `/api/learning/media/${third}`, { token: h!.staff(world.users.owner) })).body.stage).toBe('budget');
  });
});
