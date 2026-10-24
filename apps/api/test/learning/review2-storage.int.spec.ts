/**
 * The second Phase 10 review, storage (fix group F2) — the reviewers' proofs (R-A … R-E) turned around, over HTTP with
 * the real guards, the fake bucket + CDN and the fake worker (storage-accounting.int.spec.ts's world):
 *   R-A (item 3) the original of a ready video stays free while its deletion is already scheduled inside the free window
 *       (src_delete_after ≤ ready + 31 days; the daily R44 pass runs after Cairo midnight): it no longer counts for the
 *       hours between its 30th day and the pass — and counts again if the pass keeps failing for 2 days; a center keeping
 *       originals longer counts them from the 31st day; the TypeScript rule = the SQL row by row (24-hour days both);
 *   R-B (item 4) a retry re-reserves the renditions under the quota lock and answers 409 learn_quota_exceeded (with the
 *       upsell) when they do not fit — nothing changes then; a quota failure at the probe is `storage_full` (its own
 *       words), keeps the original 7 days (it counts meanwhile) so a retry works once there is room;
 *   R-E (item 4) every path to `failed` drops the reservation (the console's cancel, the repair sweep); the console's
 *       retry re-reserves like the staff's;
 *   R-C (item 5) a lecture that fits is admitted: the reservation is min(the renditions' bound, the free space) as long as
 *       the free space holds the calibrated estimate (the measured output × 1.5); refused only below it; the real size
 *       counts at the completion — an overshoot completes (nothing deleted), raises the ops alert, and uploads are refused
 *       until space frees;
 *   L1 / L3 (item 7) a source never probed 7 days after its upload counts in full and the daily upkeep alerts ops; the
 *       older attempts' segments of a ready video are purged again by the daily upkeep.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning } from './authoring-harness.js';
import { insertTenantRows, startVideoApp, startVideoBucket, stopVideoBucket, type VideoApp } from './video-harness.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import {
  DEFAULT_PLATFORM_SETTINGS, LRN_MEDIA_FAILURE_LABELS, lrnCountedBytes, lrnVideoEstimateBytes, lrnVideoReserveBytes,
} from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { bumpTenantLimits } from '../../src/core/limits/limits.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { invalidateLearningSetting } from '../../src/learning/learning-state.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { storageUsed } from '../../src/learning/media/storage-quota.js';
import { setVideoCenterDbForTests } from '../../src/learning/video/centers.js';
import { LearningVideoModule } from '../../src/learning/video/learning-video.module.js';
import { LRN_VIDEO_RETENTION_STEP, LRN_VIDEO_UPKEEP_STEP, VideoJobs } from '../../src/learning/video/video-jobs.js';
import { videoStore } from '../../src/learning/video/video-store.js';
import { LearningConsoleService } from '../../src/platform/learning/learning-console.service.js';
import { FakeWorker, syntheticSource, type ClaimedJobLike } from '../fakes/fake-worker.js';
import type { FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
const world = await openLearnWorld();
let h: VideoApp | undefined;
let s3: FakeS3Servers;
let fw: FakeWorker;
const need = (t: TestContext) => { if (!h) t.skip(); };
const GiB = 1024 ** 3;
const MB = 1000 * 1000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await world.db.execute(query)).rows as T[];
const pq = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];
const usage = () => storageUsed(world.db);
type Row = {
  id: number; kind: string; status: string; failure: string | null; stored_bytes: number; reserved_bytes: number; src_bytes: number | null; src_key: string | null;
  upload_expires_at: Date | null; ready_at: Date | null; created_at: Date; src_delete_after: Date | null;
};
const row = async (id: number) => (await q<Row>(sql`select id, kind, status, failure, stored_bytes, reserved_bytes, src_bytes, src_key, upload_expires_at, ready_at, created_at, src_delete_after
  from lrn_media where id = ${id}`))[0]!;
const counted = (r: Row) => lrnCountedBytes({
  kind: r.kind, status: r.status, storedBytes: Number(r.stored_bytes), reservedBytes: Number(r.reserved_bytes), srcBytes: r.src_bytes === null ? null : Number(r.src_bytes),
  srcKept: !!r.src_key, reservationLive: r.status !== 'failed' && (r.status !== 'uploading' || !r.upload_expires_at || new Date(r.upload_expires_at).getTime() > Date.now()),
  readyAt: r.ready_at, createdAt: r.created_at, srcDeleteAfter: r.src_delete_after,
});
const dtoQuota = async (id: number) => (await h!.call('GET', `/api/learning/media/${id}`, { token: h!.staff(world.users.owner) })).body?.quotaBytes as number;

async function setLimit(bytes: number | null): Promise<void> {
  world.tenant.limits = (bytes === null ? {} : { learningStorageBytes: bytes }) as never;
  await platformDb().execute(sql`update tenants set limits = ${JSON.stringify(world.tenant.limits)}::jsonb where id = 1`);
  setVideoCenterDbForTests((t) => (t.id === 1 || t.id === 2 ? world.db : null));
  bumpTenantLimits(1);
}

async function startVideo(bytes: number, o: { durationSec?: number } = {}) {
  return h!.call('POST', '/api/learning/uploads', {
    token: h!.staff(world.users.owner), body: { kind: 'video', name: 'lecture.mp4', bytes, mime: 'video/mp4', ...(o.durationSec !== undefined ? { durationSec: o.durationSec } : {}) },
  });
}
async function finishUpload(start: { body: { url: string; headers: Record<string, string>; mediaId: number } }, bytes: number, kind: 'video' | 'pdf' = 'video') {
  const body = kind === 'video'
    ? Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), randomBytes(bytes - 12)])
    : Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(bytes - 9, 0x20)]);
  expect((await fetch(start.body.url, { method: 'PUT', headers: start.body.headers, body })).status).toBe(200);
  const done = await h!.call('POST', `/api/learning/uploads/${start.body.mediaId}/complete`, { token: h!.staff(world.users.owner), body: { parts: [] } });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return start.body.mediaId;
}
async function uploadVideo(bytes: number, o: { durationSec?: number } = {}): Promise<number> {
  const s = await startVideo(bytes, o);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return finishUpload(s, bytes);
}
const pdfStart = (bytes: number) => h!.call('POST', '/api/learning/uploads', { token: h!.staff(world.users.owner), body: { kind: 'pdf', name: 'ملخص.pdf', bytes, mime: 'application/pdf' } });
const retry = (id: number) => h!.call('POST', `/api/learning/media/${id}/retry`, { token: h!.staff(world.users.owner) });
async function claimOne(): Promise<ClaimedJobLike> {
  const c = await fw.claim();
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return c.body as ClaimedJobLike;
}
const jobOf = async (mediaId: number) => (await pq<{ id: number; status: string }>(sql`select id, status from learning_jobs where media_id = ${mediaId} order by id desc limit 1`))[0]!;
const alerts = (kind: string) => pq<{ subject: string; details: Record<string, unknown>; count: number }>(sql`select subject, details, count from ops_alerts where kind = ${kind} and acked_at is null`);

let plans: Record<string, number> = {};
async function subscribe(plan: 'standard' | 'learning' | null, o: { state?: string } = {}): Promise<void> {
  await platformDb().execute(sql`delete from subscriptions where tenant_id = 1`);
  if (plan) await platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (1, ${plans[plan]!}, 'invoice', ${o.state ?? 'active'})`);
  bumpTenantLimits(1);
}

beforeAll(async () => {
  if (!world.up) return;
  await insertTenantRows();
  s3 = await startVideoBucket();
  h = await startVideoApp(world, { imports: [LearningAuthoringModule, LearningVideoModule] });
  await setLearning(world, { listed: true, video: true });
  await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [1, 2], video: { allCenters: false, tenantIds: [1, 2] } }, platformDb());
  fw = new FakeWorker({ api: h.base, token: VIDEO_WORKER_TOKEN, workerId: 'vps1', headers: { 'x-test-host': 'platform' } });
  plans = Object.fromEntries((await pq<{ id: number; code: string }>(sql`select id, code from plans`)).map((p) => [p.code, Number(p.id)]));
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
  await setLimit(null);
  await subscribe(null);
  await platformDb().execute(sql`delete from learning_jobs; delete from learning_workers; delete from learning_usage_daily; delete from ops_alerts`);
  await world.db.execute(sql`delete from lrn_lessons; delete from lrn_media_keys; delete from lrn_media; delete from notification_receipts; delete from notifications; update lrn_settings set video_1080p = false, keep_source_days = 30`);
});

describe.skipIf(!world.up)('R-A (item 3): the original is free until the scheduled deletion inside the free window', () => {
  it('default keep_source_days 30: free between day 30 and the daily pass (a PDF that fits by the rule is accepted); a pass failing 2 days counts it; a longer keep counts from day 31; TS = SQL', async (t) => {
    need(t);
    const S = 4096;
    await setLimit(100 * MB);
    const id = await uploadVideo(S, { durationSec: 125 });
    const src = syntheticSource(125, { height: 720 });
    const p = await fw.process(await claimOne(), src);
    const out = [...p.uploaded.values()].reduce((n, b) => n + b.length, 0) + src.poster.length;
    // keep_source_days 30 calendar days in the session's zone (an hour more or less across a clock change)
    const [w] = await q<{ gap: number }>(sql`select extract(epoch from (src_delete_after - ready_at))::float8 as gap from lrn_media where id = ${id}`);
    expect(Math.abs(Number(w!.gap) * 1000 - 30 * DAY)).toBeLessThanOrEqual(HOUR);
    // 30 days + 2 hours after ready, the daily pass not run yet: still free (it was counted before F2)
    await world.db.execute(sql`update lrn_media set ready_at = ready_at - interval '722 hours', src_delete_after = src_delete_after - interval '722 hours' where id = ${id}`);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    expect(counted(await row(id))).toBe(out);
    expect(await dtoQuota(id)).toBe(out);
    await setLimit(out + 3000);
    expect((await pdfStart(3000)).status).toBe(200);
    await world.db.execute(sql`delete from lrn_media where kind = 'pdf'`);
    // the pass keeps failing (the store down) for 2 days: the original counts again
    await world.db.execute(sql`update lrn_media set ready_at = ready_at - interval '48 hours', src_delete_after = src_delete_after - interval '48 hours' where id = ${id}`);
    expect(await usage()).toEqual({ used: S + out, reserved: 0 });
    expect(counted(await row(id))).toBe(S + out);
    // the pass deletes it: the renditions
    expect(await LRN_VIDEO_RETENTION_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(1);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    // a center keeping originals 60 days: free for 30 days, counted from then (review #3 stands)
    await world.db.execute(sql`update lrn_media set src_key = 'src/t1/kept', stored_bytes = ${S + out}, ready_at = now() - interval '29 days', src_delete_after = now() + interval '31 days' where id = ${id}`);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    await world.db.execute(sql`update lrn_media set ready_at = now() - interval '721 hours', src_delete_after = now() + interval '30 days' where id = ${id}`);
    expect(await usage()).toEqual({ used: S + out, reserved: 0 });
    expect(counted(await row(id))).toBe(S + out);
    // 24-hour days in both rules (L7): an hour either side of the 30th day agrees
    for (const off of ['719 hours', '721 hours']) {
      await world.db.execute(sql.raw(`update lrn_media set ready_at = now() - interval '${off}', src_delete_after = now() + interval '30 days' where id = ${id}`));
      expect(counted(await row(id))).toBe((await usage()).used);
    }
  });
});

describe.skipIf(!world.up)('R-B (item 4): a retry re-reserves; a quota failure at the probe is storage_full and keeps the original', () => {
  it('the staff retry: refused with 409 learn_quota_exceeded (and the upsell) when the renditions do not fit — nothing changes; admitted with its reservation when they do', async (t) => {
    need(t);
    const S = 4096;
    await subscribe('learning');
    await setLimit(100 * MB);
    const id = await uploadVideo(S, { durationSec: 30 });
    // probed (its duration known), then failed for good
    const c1 = await claimOne();
    expect((await fw.probe(c1, syntheticSource(30, { height: 720 }))).status).toBe(200);
    expect((await fw.fail(c1, 'encode', false)).status).toBe(204);
    expect(await usage()).toEqual({ used: S, reserved: 0 }); // failed: the original counts
    // the center near its limit: the failed original + 2,000 bytes free — the renditions' estimate does not fit
    await setLimit(S + 2000);
    const refused = await retry(id);
    expect(refused).toMatchObject({ status: 409, code: 'learn_quota_exceeded', body: { details: { upsell: 'addon', owner: true } } });
    expect(await row(id)).toMatchObject({ status: 'failed', reserved_bytes: 0 });
    expect((await row(id)).src_delete_after).not.toBeNull();
    expect(await usage()).toEqual({ used: S, reserved: 0 });
    // room again: the retry queues it with a reservation, its original free while it waits (a fresh upload)
    await setLimit(100 * MB);
    const ok = await retry(id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'queued', src_delete_after: null, reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 30 }) });
    expect(await usage()).toEqual({ used: 0, reserved: lrnVideoReserveBytes({ srcBytes: S, durationSec: 30 }) });
  });

  it('the probe: storage_full (not too_large), its own words; the original kept 7 days and counted; a retry after more room completes', async (t) => {
    need(t);
    const S = 4096;
    await setLimit(100 * MB);
    const id = await uploadVideo(S); // no duration: the source's size reserved
    await setLimit(S + 1000);
    const pr = await fw.probe(await claimOne(), syntheticSource(125));
    expect(pr).toMatchObject({ status: 422, body: { code: 'worker_probe_rejected', details: { reject: 'storage_full' } } });
    const f = await row(id);
    expect(f).toMatchObject({ status: 'failed', failure: 'storage_full', reserved_bytes: 0, stored_bytes: S });
    expect(f.src_key).not.toBeNull();
    expect(Math.abs(new Date(f.src_delete_after!).getTime() - (Date.now() + 7 * DAY))).toBeLessThan(HOUR + 60_000);
    expect(await usage()).toEqual({ used: S, reserved: 0 });
    expect(LRN_MEDIA_FAILURE_LABELS.storage_full.ar).not.toBe(LRN_MEDIA_FAILURE_LABELS.too_large.ar);
    expect(LRN_MEDIA_FAILURE_LABELS.storage_full.ar).toContain('مساحة التعلّم');
    const [j] = await pq<{ last_error: string }>(sql`select last_error from learning_jobs where media_id = ${id}`);
    expect(j!.last_error).toMatch(/^storage_full: /);
    // more room (a pack bought): the retry works and the video completes
    await setLimit(100 * MB);
    expect((await retry(id)).status).toBe(200);
    const src = syntheticSource(125, { height: 720 });
    await fw.process(await claimOne(), src);
    expect(await row(id)).toMatchObject({ status: 'ready', failure: null });
  });
});

describe.skipIf(!world.up)('R-E (item 4): every path to failed drops the reservation; the console\'s retry re-reserves', () => {
  it('the console cancels (reservation 0 — no stale one revived by a retry); its retry is refused when the renditions do not fit, admitted when they do', async (t) => {
    need(t);
    const S = 4096;
    const D = 10;
    const R = lrnVideoReserveBytes({ srcBytes: S, durationSec: D });
    await setLimit(R + S + 1000);
    const id = await uploadVideo(S, { durationSec: D });
    expect(await usage()).toEqual({ used: 0, reserved: R });
    const job = await jobOf(id);
    // the worker has it and probed it (its duration known) when the console cancels
    expect((await fw.probe(await claimOne(), syntheticSource(D, { height: 720 }))).status).toBe(200);
    expect(await usage()).toEqual({ used: 0, reserved: R });
    const console_ = h!.app.get(LearningConsoleService);
    await console_.action(Number(job.id), 'cancel').catch(() => undefined);
    expect(await row(id)).toMatchObject({ status: 'failed', reserved_bytes: 0 });
    expect(await usage()).toEqual({ used: S, reserved: 0 });
    // the space is taken meanwhile
    const pdf = await pdfStart(R);
    expect(pdf.status, JSON.stringify(pdf.body)).toBe(200);
    await finishUpload(pdf, R, 'pdf');
    // the staff's retry: refused (Phase 9b revived the old reservation without a check)
    expect(await retry(id)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    expect(await row(id)).toMatchObject({ status: 'failed', reserved_bytes: 0 });
    // the console's retry: refused the same way, the job left failed
    await expect(console_.action(Number(job.id), 'retry')).rejects.toMatchObject({ response: { code: 'learn_quota_exceeded' } });
    expect(await jobOf(id)).toMatchObject({ status: 'cancelled' });
    expect(await row(id)).toMatchObject({ status: 'failed', reserved_bytes: 0 });
    // room again: the console's retry queues it with its reservation
    await setLimit(R + S + R + 1000);
    await console_.action(Number(job.id), 'retry');
    expect(await jobOf(id)).toMatchObject({ status: 'queued' });
    expect(await row(id)).toMatchObject({ status: 'queued', reserved_bytes: R });
  });

  it('the repair sweep sets a video failed from its failed job without a reservation', async (t) => {
    need(t);
    await setLimit(100 * MB);
    const id = await uploadVideo(4096, { durationSec: 20 });
    const job = await jobOf(id);
    await platformDb().execute(sql`update learning_jobs set status = 'failed', last_error = 'encode: x' where id = ${job.id}`);
    await world.db.execute(sql`update lrn_media set status = 'processing' where id = ${id}`);
    await h!.app.get(VideoJobs).repairSweep();
    expect(await row(id)).toMatchObject({ status: 'failed', failure: 'encode', reserved_bytes: 0 });
  });
});

describe.skipIf(!world.up)('R-C (item 5): the reservation bound no longer blocks a lecture that fits', () => {
  it('a 100-minute lecture with «جودة 1080p» on an empty 5 GiB center: admitted, holding min(bound, free); refused only below the calibrated estimate', async (t) => {
    need(t);
    await setLimit(5 * GiB);
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    const bound = lrnVideoReserveBytes({ srcBytes: 1.2e9, durationSec: 6000, hd1080: true });
    const estimate = lrnVideoEstimateBytes({ durationSec: 6000, hd1080: true });
    expect(bound).toBeGreaterThan(5 * GiB);
    expect(estimate).toBeLessThan(5 * GiB);
    const r = await startVideo(1.2e9, { durationSec: 6000 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await row(r.body.mediaId)).toMatchObject({ reserved_bytes: 5 * GiB }); // the free space, not the bound
    // the center is full while it is processed: the next upload is refused
    expect(await pdfStart(1000)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    await world.db.execute(sql`delete from lrn_media`);
    // free space below the estimate: refused, nothing reserved
    await setLimit(estimate - 1);
    expect(await startVideo(1.2e9, { durationSec: 6000 })).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    expect(await usage()).toEqual({ used: 0, reserved: 0 });
    await setLimit(estimate);
    const ok = await startVideo(1.2e9, { durationSec: 6000 });
    expect(ok.status).toBe(200);
    expect(await row(ok.body.mediaId)).toMatchObject({ reserved_bytes: estimate });
  });

  it('the probe re-reserves by the same rule; the completion counts the real size — an overshoot completes, alerts ops, and further uploads wait for space', async (t) => {
    need(t);
    const S = 4096;
    const D = 30;
    await setLimit(100 * MB);
    const id = await uploadVideo(S); // no duration: the source's size held until the probe
    const claimed = await claimOne();
    const src = syntheticSource(D, { height: 720 });
    // the free space is below the bound but above the estimate: the probe holds the free space
    const est = lrnVideoEstimateBytes({ durationSec: D });
    expect(lrnVideoReserveBytes({ srcBytes: S, durationSec: D })).toBeGreaterThan(est + 10);
    await setLimit(est + 10);
    const p = await fw.process(claimed, src, { stopAfter: 'rendition' });
    expect(await row(id)).toMatchObject({ status: 'processing', reserved_bytes: est + 10 });
    const posterUrls = (await fw.uploadUrls(claimed, ['poster.jpg'])).body.urls as { path: string; url: string; headers: Record<string, string> }[];
    await fw.putAll(posterUrls, () => src.poster);
    // the encoder wrote more than held (simulated: the reservation was 1 byte): the video still completes
    await world.db.execute(sql`update lrn_media set reserved_bytes = 1 where id = ${id}`);
    const out = [...p.uploaded.values()].reduce((n, b) => n + b.length, 0) + src.poster.length;
    await setLimit(out - 1);
    expect((await fw.complete(claimed, src.poster.length)).status).toBeLessThan(300);
    expect(await row(id)).toMatchObject({ status: 'ready', reserved_bytes: 0 });
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    const a = await alerts('learning_storage_overshoot');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ subject: 't:1', details: { mediaId: id, bytes: out, reserved: 1, used: out, limit: out - 1 } });
    // over the limit now: nothing deleted, playback stays — new uploads refused until space frees
    expect(await pdfStart(100)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
  });
});

describe.skipIf(!world.up)('L1 / L3 (item 7): never-probed sources, older attempts', () => {
  it('a source still uploaded / queued 7 days after its upload counts in full; the daily upkeep alerts ops — only when the stuck videos grow, only where protected video is on', async (t) => {
    need(t);
    await setLimit(100 * MB);
    const S = 6000;
    const id = await uploadVideo(S, { durationSec: 20 });
    const R = lrnVideoReserveBytes({ srcBytes: S, durationSec: 20 });
    expect(await usage()).toEqual({ used: 0, reserved: R });
    await world.db.execute(sql`update lrn_media set created_at = now() - interval '6 days 23 hours' where id = ${id}`);
    expect(await usage()).toEqual({ used: 0, reserved: R });
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    expect(await alerts('learning_video_stuck')).toEqual([]);
    await world.db.execute(sql`update lrn_media set created_at = now() - interval '7 days 1 hour' where id = ${id}`);
    expect(await usage()).toEqual({ used: S, reserved: R });
    expect(counted(await row(id))).toBe(S + R);
    expect(await dtoQuota(id)).toBe(S + R);
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    const a = await alerts('learning_video_stuck');
    expect(a).toEqual([expect.objectContaining({ subject: 't:1', count: 1, details: expect.objectContaining({ total: 1 }) })]);
    // re-review #5: the same stuck rows the next day — no bump, and once acknowledged no new alert
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    expect((await alerts('learning_video_stuck'))[0]).toMatchObject({ count: 1 });
    await platformDb().execute(sql`update ops_alerts set acked_at = now() where kind = 'learning_video_stuck'`);
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    expect(await alerts('learning_video_stuck')).toEqual([]);
    // a newer stuck video: it grew — a new alert
    const id2 = await uploadVideo(S, { durationSec: 20 });
    await world.db.execute(sql`update lrn_media set created_at = now() - interval '7 days 30 minutes' where id = ${id2}`);
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    expect(await alerts('learning_video_stuck')).toEqual([expect.objectContaining({ count: 1, details: expect.objectContaining({ total: 2 }) })]);
    // protected video off for the center: its waiting videos are not the converter's — no alert
    await platformDb().execute(sql`delete from ops_alerts`);
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [1, 2], video: { allCenters: false, tenantIds: [2] } }, platformDb());
    invalidateLearningSetting();
    try {
      expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
      expect(await alerts('learning_video_stuck')).toEqual([]);
    } finally {
      await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: [1, 2], video: { allCenters: false, tenantIds: [1, 2] } }, platformDb());
      invalidateLearningSetting();
    }
    // processing (a worker on it): free again
    await world.db.execute(sql`update lrn_media set status = 'processing' where id in (${id}, ${id2})`);
    expect(await usage()).toEqual({ used: 0, reserved: 2 * R });
  });

  it('the older attempts\' segments of a ready video are deleted again by the daily upkeep (a retry wrote under a new prefix; the purge at completion is best effort)', async (t) => {
    need(t);
    await setLimit(100 * MB);
    const id = await uploadVideo(4096, { durationSec: 20 });
    const c1 = await claimOne();
    expect((await fw.fail(c1, 'timeout', true)).status).toBe(204);
    // the first attempt's files left in the bucket (the requeue's purge failed)
    const [first] = await q<{ cdn_prefix: string }>(sql`select cdn_prefix from lrn_media where id = ${id}`);
    const hex = /^lrn\/v\/([0-9a-f]{32})\/a1$/.exec(first!.cdn_prefix)![1]!;
    const store = videoStore()!;
    await platformDb().execute(sql`update learning_jobs set not_before = now() where media_id = ${id}`);
    const src = syntheticSource(20, { height: 720 });
    await fw.process(await claimOne(), src);
    expect(await row(id)).toMatchObject({ status: 'ready' });
    await new Promise((r) => setTimeout(r, 500)); // the completion's own purge (best effort, not awaited)
    // an orphan of the first attempt (that purge failed): the daily upkeep removes it
    const again = await store.uploadUrl(`lrn/v/${hex}/a1/720p/00001.m4s`, 600);
    expect((await fetch(again.url, { method: 'PUT', headers: again.headers, body: randomBytes(100) })).status).toBe(200);
    const listed = async () => { let n = 0; for await (const _ of store.list(`lrn/v/${hex}/a1/`)) n++; return n; };
    expect(await listed()).toBe(1);
    expect(await LRN_VIDEO_UPKEEP_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(0);
    expect(await listed()).toBe(0);
    // the current attempt's files stay
    let current = 0;
    for await (const _ of store.list(`lrn/v/${hex}/a2/`)) current++;
    expect(current).toBeGreaterThan(0);
  });
});

describe.skipIf(!world.up)('Q1 (the second review\'s LOWs): a retry fits like the upload; a refusal names the room the videos hold', () => {
  it('(a) a video failed more than 7 days after its upload: the retry counts its original as processing will (free), not as a stale wait', async (t) => {
    need(t);
    const S = 4096;
    const D = 30;
    const X = 50 * MB;
    await setLimit(100 * MB);
    const id = await uploadVideo(S, { durationSec: D });
    const c1 = await claimOne();
    expect((await fw.probe(c1, syntheticSource(D, { height: 720 }))).status).toBe(200);
    expect((await fw.fail(c1, 'encode', false)).status).toBe(204);
    // a large original uploaded 8 days ago (the bytes as its row records them): failed, it counts
    await world.db.execute(sql`update lrn_media set src_bytes = ${X}, stored_bytes = ${X}, created_at = now() - interval '8 days' where id = ${id}`);
    expect(await usage()).toEqual({ used: X, reserved: 0 });
    // room for the renditions once the original is free (as soon as the worker takes it) — not for both
    const E = lrnVideoEstimateBytes({ durationSec: D });
    await setLimit(E + 1000);
    const ok = await retry(id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await row(id)).toMatchObject({ status: 'queued', failure: null, reserved_bytes: E + 1000 });
    // the worker takes it: the original free while it is processed, the reservation kept by the probe's fit
    const c2 = await claimOne();
    expect((await fw.probe(c2, syntheticSource(D, { height: 720 }))).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: 'processing', reserved_bytes: E + 1000 });
    expect(await usage()).toEqual({ used: 0, reserved: E + 1000 });
  });

  it('(a) the console\'s retry the same: an old upload\'s original free in the fit, a 720p source without 1080p', async (t) => {
    need(t);
    const S = 4096;
    const D = 30;
    const X = 50 * MB;
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    await setLimit(100 * MB);
    const id = await uploadVideo(S, { durationSec: D });
    const job = await jobOf(id);
    expect((await fw.probe(await claimOne(), syntheticSource(D, { height: 720 }))).status).toBe(200);
    const console_ = h!.app.get(LearningConsoleService);
    await console_.action(Number(job.id), 'cancel').catch(() => undefined);
    expect(await row(id)).toMatchObject({ status: 'failed', reserved_bytes: 0 });
    await world.db.execute(sql`update lrn_media set src_bytes = ${X}, stored_bytes = ${X}, created_at = now() - interval '8 days' where id = ${id}`);
    const E720 = lrnVideoEstimateBytes({ durationSec: D });
    await setLimit(E720 + 1000);
    await console_.action(Number(job.id), 'retry');
    expect(await jobOf(id)).toMatchObject({ status: 'queued' });
    expect(await row(id)).toMatchObject({ status: 'queued', reserved_bytes: E720 + 1000 });
  });

  it('(a) «جودة 1080p» on, a 720p source: the retry reserves for the ladder its probe found (no 1080p) — also after a storage_full probe, which now keeps the height', async (t) => {
    need(t);
    const S = 4096;
    const D = 30;
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    const E720 = lrnVideoEstimateBytes({ durationSec: D });
    const E1080 = lrnVideoEstimateBytes({ durationSec: D, hd1080: true });
    expect(E1080).toBeGreaterThan(E720 + 1000);
    // probed (720p), then failed for good: room for the 720p ladder only
    await setLimit(100 * MB);
    const id = await uploadVideo(S, { durationSec: D });
    const c1 = await claimOne();
    expect((await fw.probe(c1, syntheticSource(D, { height: 720 }))).status).toBe(200);
    expect((await fw.fail(c1, 'encode', false)).status).toBe(204);
    await setLimit(E720 + 1000);
    const ok = await retry(id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await row(id)).toMatchObject({ status: 'queued', reserved_bytes: E720 + 1000 });
    // a probe refused for storage (storage_full) keeps the source's height with its duration: the retry sizes by it
    await world.db.execute(sql`delete from lrn_media`);
    await platformDb().execute(sql`delete from learning_jobs`);
    await setLimit(100 * MB);
    const id2 = await uploadVideo(S); // no duration: the source's size held until the probe
    await setLimit(S + 1000);
    expect(await fw.probe(await claimOne(), syntheticSource(D, { height: 720 }))).toMatchObject({ status: 422, body: { details: { reject: 'storage_full' } } });
    expect((await q<{ height: number | null; duration_ms: number | null }>(sql`select height, duration_ms from lrn_media where id = ${id2}`))[0])
      .toEqual({ height: 720, duration_ms: D * 1000 });
    await setLimit(E720 + 1000);
    const again = await retry(id2);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await row(id2)).toMatchObject({ status: 'queued', reserved_bytes: E720 + 1000 });
    // a 1080p source still reserves its 1080p rendition
    await world.db.execute(sql`update lrn_media set status = 'failed', reserved_bytes = 0, height = 1080 where id = ${id2}`);
    expect(await retry(id2)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
  });

  it('(b) an upload refused while videos being processed hold the room: the 409 says how much they hold (videoReserved); none without them', async (t) => {
    need(t);
    await setLimit(5 * GiB);
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    // a long lecture admitted with min(bound, room) (R-C): it holds all the room until its conversion completes
    const v = await startVideo(1.2e9, { durationSec: 6000 });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(await pdfStart(1000)).toMatchObject({
      status: 409, code: 'learn_quota_exceeded', body: { details: { used: 0, reserved: 5 * GiB, limit: 5 * GiB, videoReserved: 5 * GiB } },
    });
    // a center full of files only: no room held by videos
    await world.db.execute(sql`delete from lrn_media`);
    await setLimit(3000);
    const pdf = await pdfStart(3000);
    expect(pdf.status).toBe(200);
    await finishUpload(pdf, 3000, 'pdf');
    expect(await pdfStart(1000)).toMatchObject({ status: 409, code: 'learn_quota_exceeded', body: { details: { used: 3000, reserved: 0, videoReserved: 0 } } });
  });
});
