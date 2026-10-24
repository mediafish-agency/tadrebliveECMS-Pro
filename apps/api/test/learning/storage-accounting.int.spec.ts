/**
 * Phase 10 B2 — the learning storage accounting (docs/PHASE10-PLANS-PLAN.md §3.4, D14; CONTRACTS «Phase 10 — step 0»
 * Rules 6; @ecms/shared lrnCountedBytes / lrnVideoReserveBytes), over HTTP with the real guards, the fake bucket + CDN and
 * the fake worker (the video specs' world):
 *   - the table of §3.4 row by row: a video uploading (its reservation), uploaded / queued / processing (the reservation
 *     kept, the source not counted), ready with its source kept (the renditions — the source too once 30 days have passed
 *     since it was ready: review #3), ready with the source purged (the renditions), failed (its source while it is
 *     stored, the reservation released; purged 7 days later, at once on a quota failure: review #2), a PDF / an image /
 *     an SVG (the file), an expired upload and a failed row's reservation (nothing) — in SQL (storageUsed), in the DTO
 *     (quotaBytes) and in TypeScript (lrnCountedBytes);
 *   - the reservation: the renditions' upper bound from the start body's `durationSec` (+ 1080p with «جودة 1080p»), the
 *     source's size without it; the probe re-reserves with ffprobe's duration (up when it fits, down always) and refuses a
 *     video that no longer fits (422 reject too_large, the media failed, nothing counted);
 *   - the overshoot fixed: a video whose renditions could not fit is refused at its START (Phase 9 admitted it on its
 *     source's size and passed the limit at completion); a 60-minute video admitted completes within its reservation and
 *     the center never passes its limit (the reservation holds the space against other uploads meanwhile); the bound
 *     covers the encoder's worst case (the ladder's maxrate for the whole hour + the VBV buffer + init + poster);
 *   - the 409 learn_quota_exceeded's `upsell` (contact / upgrade / addon by the subscription) and `owner`;
 *   - every figure: the staff usage meter (with packs: source `addon`), the daily snapshot, the owner page's figures.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning } from './authoring-harness.js';
import { insertTenantRows, startVideoApp, startVideoBucket, stopVideoBucket, type VideoApp } from './video-harness.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, LRN_LADDER, lrnCountedBytes, lrnVideoDurationFloorSec, lrnVideoEstimateBytes, lrnVideoReserveBytes } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { bumpTenantLimits } from '../../src/core/limits/limits.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { countedBytesOf, LearningMediaService } from '../../src/learning/media/media.service.js';
import { learningStorageFigures, storageUsed } from '../../src/learning/media/storage-quota.js';
import { setVideoCenterDbForTests } from '../../src/learning/video/centers.js';
import { LearningVideoModule } from '../../src/learning/video/learning-video.module.js';
import { LRN_VIDEO_RETENTION_STEP, storageSnapshot } from '../../src/learning/video/video-jobs.js';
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

const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await world.db.execute(query)).rows as T[];
const pq = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];
type Row = {
  id: number; kind: string; status: string; failure: string | null; stored_bytes: number; reserved_bytes: number; src_bytes: number | null; src_key: string | null;
  upload_expires_at: Date | null; ready_at: Date | null; created_at: Date; src_delete_after: Date | null;
};
const COLS = sql.raw('id, kind, status, failure, stored_bytes, reserved_bytes, src_bytes, src_key, upload_expires_at, ready_at, created_at, src_delete_after');
const row = async (id: number) => (await q<Row>(sql`select ${COLS} from lrn_media where id = ${id}`))[0]!;
const counted = (r: Row) => lrnCountedBytes({
  kind: r.kind, status: r.status, storedBytes: Number(r.stored_bytes), reservedBytes: Number(r.reserved_bytes), srcBytes: r.src_bytes === null ? null : Number(r.src_bytes),
  srcKept: !!r.src_key, reservationLive: r.status !== 'failed' && (r.status !== 'uploading' || !r.upload_expires_at || new Date(r.upload_expires_at).getTime() > Date.now()),
  readyAt: r.ready_at ?? r.created_at, createdAt: r.created_at, srcDeleteAfter: r.src_delete_after,
});
const DAY = 86400_000;
const usage = () => storageUsed(world.db);
const dtoQuota = async (id: number) => (await h!.call('GET', `/api/learning/media/${id}`, { token: h!.staff(world.users.owner) })).body?.quotaBytes as number;

/** The center's own learningStorageBytes — the request's record AND the platform row (the worker reads that one). */
async function setLimit(bytes: number | null): Promise<void> {
  world.tenant.limits = (bytes === null ? {} : { learningStorageBytes: bytes }) as never;
  await platformDb().execute(sql`update tenants set limits = ${JSON.stringify(world.tenant.limits)}::jsonb where id = 1`);
  setVideoCenterDbForTests((t) => (t.id === 1 || t.id === 2 ? world.db : null)); // the worker's cached center record
  bumpTenantLimits(1);
}

async function startVideo(bytes: number, o: { durationSec?: number; user?: number } = {}) {
  return h!.call('POST', '/api/learning/uploads', {
    token: h!.staff(o.user ?? world.users.owner), body: { kind: 'video', name: 'lecture.mp4', bytes, mime: 'video/mp4', ...(o.durationSec !== undefined ? { durationSec: o.durationSec } : {}) },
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

const pdfStart = (bytes: number, user = world.users.owner) => h!.call('POST', '/api/learning/uploads', { token: h!.staff(user), body: { kind: 'pdf', name: 'ملخص.pdf', bytes, mime: 'application/pdf' } });

async function claimOne(): Promise<ClaimedJobLike> {
  const c = await fw.claim();
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return c.body as ClaimedJobLike;
}

let plans: Record<string, number> = {};
let pack = 0;
async function subscribe(plan: 'standard' | 'learning' | 'founding' | null, o: { packs?: number; state?: string } = {}): Promise<void> {
  await platformDb().execute(sql`delete from subscriptions where tenant_id = 1`);
  if (plan) {
    const [s] = await pq<{ id: number }>(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state)
      values (1, ${plans[plan]!}, ${plan === 'founding' ? 'free' : 'invoice'}, ${o.state ?? 'active'}) returning id`);
    if (o.packs) await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${s!.id}, 1, ${pack}, ${o.packs})`);
  }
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
  pack = Number((await pq<{ id: number }>(sql`select id from addons where code = 'learning_storage_5gb'`))[0]!.id);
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
  await platformDb().execute(sql`delete from learning_jobs; delete from learning_workers; delete from learning_usage_daily`);
  await world.db.execute(sql`delete from lrn_lessons; delete from lrn_media_keys; delete from lrn_media; delete from notification_receipts; delete from notifications; update lrn_settings set video_1080p = false`);
});

describe.skipIf(!world.up)('the accounting table (§3.4), row by row', () => {
  it('a video: uploading → uploaded / queued / processing → ready (source kept) → ready (source purged); its counted bytes in SQL, the DTO and TypeScript', async (t) => {
    need(t);
    const S = 4096;
    const R = lrnVideoReserveBytes({ srcBytes: S, durationSec: 125 });
    expect(R).toBeGreaterThan(S);
    // uploading: stored 0, the reservation (the renditions' bound from the duration the browser read)
    const s = await startVideo(S, { durationSec: 125 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const id = s.body.mediaId as number;
    expect(await row(id)).toMatchObject({ status: 'uploading', stored_bytes: 0, reserved_bytes: R });
    expect(await usage()).toEqual({ used: 0, reserved: R });
    expect(await dtoQuota(id)).toBe(R);
    // uploaded → queued: stored = the source (never counted), the reservation KEPT
    await finishUpload(s, S);
    let r = await row(id);
    expect(r).toMatchObject({ status: 'queued', stored_bytes: S, reserved_bytes: R });
    expect([counted(r), countedBytesOf({ kind: r.kind as 'video', status: r.status as 'queued', storedBytes: S, reservedBytes: R, srcBytes: S, srcKey: r.src_key, uploadExpiresAt: null })]).toEqual([R, R]);
    expect(await usage()).toEqual({ used: 0, reserved: R });
    expect(await dtoQuota(id)).toBe(R);
    // processing (claimed): the same
    const claimed = await claimOne();
    expect(await row(id)).toMatchObject({ status: 'processing', reserved_bytes: R });
    expect(await usage()).toEqual({ used: 0, reserved: R });
    // ready, the source kept: the renditions only, the reservation gone
    const src = syntheticSource(125, { height: 720 });
    const p = await fw.process(claimed, src);
    const out = [...p.uploaded.values()].reduce((n, b) => n + b.length, 0) + src.poster.length;
    r = await row(id);
    expect(r).toMatchObject({ status: 'ready', stored_bytes: S + out, reserved_bytes: 0 });
    expect(counted(r)).toBe(out);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    expect(await dtoQuota(id)).toBe(out);
    expect(out).toBeLessThanOrEqual(R);
    // review #3: the original is free for 30 days after the video is ready — a center keeping its sources longer
    // (keep_source_days up to 365) counts them from then on
    await world.db.execute(sql`update lrn_media set ready_at = now() - interval '31 days' where id = ${id}`);
    r = await row(id);
    expect(counted(r)).toBe(S + out);
    expect(await usage()).toEqual({ used: S + out, reserved: 0 });
    expect(await dtoQuota(id)).toBe(S + out);
    await world.db.execute(sql`update lrn_media set ready_at = now() - interval '29 days' where id = ${id}`);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
    // ready, the source purged (R44 after keep_source_days): still the renditions
    expect(await LRN_VIDEO_RETENTION_STEP.batch(world.db, world.tenant, new Date(Date.now() + 40 * 86400_000), 50)).toBe(1);
    r = await row(id);
    expect(r).toMatchObject({ status: 'ready', stored_bytes: out, src_key: null });
    expect(counted(r)).toBe(out);
    expect(await usage()).toEqual({ used: out, reserved: 0 });
  });

  it('review #2: a failed video counts its source while it is stored (its reservation released), purged 7 days later (the row stays failed; a retry is refused then); a PDF / an image / an SVG count their file; uploaded counts its reservation; an expired upload and a failed row\'s reservation count nothing', async (t) => {
    need(t);
    const id = await uploadVideo(4096, { durationSec: 30 });
    const claimed = await claimOne();
    expect((await fw.fail(claimed, 'not_video', false)).status).toBe(204);
    let f = await row(id);
    expect(f).toMatchObject({ status: 'failed', failure: 'not_video', stored_bytes: 4096, reserved_bytes: 0 });
    expect(f.src_key).not.toBeNull();
    // 7 calendar days in Cairo (an hour more or less across a clock change)
    expect(Math.abs(new Date(f.src_delete_after!).getTime() - (Date.now() + 7 * DAY))).toBeLessThan(3600_000 + 60_000);
    expect(counted(f)).toBe(4096);
    expect(await usage()).toEqual({ used: 4096, reserved: 0 });
    expect(await dtoQuota(id)).toBe(4096);
    // the daily sweep: kept for 7 days, then the source deleted — the row stays failed, nothing counts
    expect(await LRN_VIDEO_RETENTION_STEP.batch(world.db, world.tenant, new Date(Date.now() + 6 * DAY), 50)).toBe(0);
    expect(await LRN_VIDEO_RETENTION_STEP.batch(world.db, world.tenant, new Date(Date.now() + 8 * DAY), 50)).toBe(1);
    f = await row(id);
    expect(f).toMatchObject({ status: 'failed', failure: 'not_video', stored_bytes: 0, src_key: null, src_delete_after: null });
    expect(await usage()).toEqual({ used: 0, reserved: 0 });
    // its source gone: «إعادة المحاولة» is refused
    const retry = await h!.call('POST', `/api/learning/media/${id}/retry`, { token: h!.staff(world.users.owner) });
    expect(retry.body).toMatchObject({ code: 'learn_file_invalid' });
    // a failed row of an earlier release (no src_delete_after): purged once 7 days have passed since its last change
    await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, stored_bytes, failure, updated_at)
      values ('video', 'failed', 'old', 'src/t1/old', 3000, 3000, 'encode', now() - interval '8 days')`);
    expect(await usage()).toEqual({ used: 3000, reserved: 0 });
    expect(await LRN_VIDEO_RETENTION_STEP.batch(world.db, world.tenant, new Date(), 50)).toBe(1);
    expect(await usage()).toEqual({ used: 0, reserved: 0 });
    await world.db.execute(sql`delete from lrn_media`);
    // a PDF: the file
    const pdf = await pdfStart(2000);
    expect(pdf.status).toBe(200);
    const pid = await finishUpload(pdf, 2000, 'pdf');
    expect(await row(pid)).toMatchObject({ status: 'ready', stored_bytes: 2000, reserved_bytes: 0 });
    expect(await dtoQuota(pid)).toBe(2000);
    // an image and a diagram SVG (rows as their services store them): the file
    await world.db.execute(sql`insert into lrn_media (kind, status, title, mime, sha256, stored_bytes) values
      ('image', 'ready', 'صورة', 'image/webp', ${'a'.repeat(64)}, 700), ('image', 'ready', 'مخطط', 'image/svg+xml', ${'b'.repeat(64)}, 300)`);
    expect(await usage()).toEqual({ used: 3000, reserved: 0 });
    // a failed row that kept its reservation (the console's cancel): its source counts, its reservation does not; an
    // upload past its 24 h: nothing
    await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, stored_bytes, reserved_bytes, failure) values ('video', 'failed', 'x', 'src/t1/x', 5000, 5000, 999999, 'encode')`);
    await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, reserved_bytes, upload_expires_at) values ('pdf', 'uploading', 'y', 'doc/t1/y.pdf', 777, 777, now() - interval '1 minute')`);
    expect(await usage()).toEqual({ used: 8000, reserved: 0 });
    // an uploaded video (waiting for its job): the reservation, never its source
    await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, stored_bytes, reserved_bytes) values ('video', 'uploaded', 'w', 'src/t1/w', 6000, 6000, 1234)`);
    expect(await usage()).toEqual({ used: 8000, reserved: 1234 });
    // a live upload's reservation counts
    await world.db.execute(sql`insert into lrn_media (kind, status, title, src_key, src_bytes, reserved_bytes, upload_expires_at) values ('pdf', 'uploading', 'z', 'doc/t1/z.pdf', 555, 555, now() + interval '1 hour')`);
    expect(await usage()).toEqual({ used: 8000, reserved: 1789 });
    // the TypeScript rule agrees with the SQL row by row
    const all = await q<Row>(sql`select ${COLS} from lrn_media where deleted_at is null`);
    expect(all.reduce((n, x) => n + counted(x), 0)).toBe(9789);
  });
});

describe.skipIf(!world.up)('the reservation: the renditions\' bound, the probe\'s re-reservation', () => {
  it('without a duration the source\'s size; with «جودة 1080p» the bound includes 1080p; the probe re-reserves with ffprobe\'s duration', async (t) => {
    need(t);
    const S = 8192;
    const a = await startVideo(S);
    expect(a.status).toBe(200);
    expect(await row(a.body.mediaId)).toMatchObject({ reserved_bytes: S });
    await world.db.execute(sql`delete from lrn_media`);
    await world.db.execute(sql`update lrn_settings set video_1080p = true`);
    const b = await startVideo(S, { durationSec: 60 });
    expect(await row(b.body.mediaId)).toMatchObject({ reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 60, hd1080: true }) });
    await world.db.execute(sql`delete from lrn_media; update lrn_settings set video_1080p = false`);
    // the probe: from the source's size up to the bound of the ladder it will encode (720p source: no 1080p)
    const id = await uploadVideo(S);
    expect(await row(id)).toMatchObject({ reserved_bytes: S });
    const claimed = await claimOne();
    const src = syntheticSource(90, { height: 720 });
    expect((await fw.probe(claimed, src)).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: 'processing', reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 90 }) });
    // a probe again (idempotent): the same reservation
    expect((await fw.probe(claimed, src)).status).toBe(200);
    expect(await row(id)).toMatchObject({ reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 90 }) });
  });

  it('review #2: until the probe, a duration too short for the file\'s size is raised to the floor — the file read at 50 Mbit/s, a high source bitrate — then the probe\'s duration decides', async (t) => {
    need(t);
    const S = 500 * MB;
    const floor = lrnVideoDurationFloorSec(S);
    expect(floor).toBe(80);
    const a = await startVideo(S, { durationSec: 1 });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(await row(a.body.mediaId)).toMatchObject({ reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 80 }) });
    // an honest longer duration stands
    const b = await startVideo(S, { durationSec: 600 });
    expect(await row(b.body.mediaId)).toMatchObject({ reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 600 }) });
  });

  it('a video that no longer fits at the probe: 422 reject storage_full, the media failed storage_full, its original kept (counted) for a retry; a shorter one shrinks its reservation even over the limit', async (t) => {
    need(t);
    const S = 4096;
    await setLimit(S + 1000);
    const id = await uploadVideo(S); // the source's size fits
    const claimed = await claimOne();
    const r = await fw.probe(claimed, syntheticSource(125));
    expect(r).toMatchObject({ status: 422, body: { code: 'worker_probe_rejected', details: { reject: 'storage_full' } } });
    // the second review (F2 item 4): its own failure code; the original kept the usual 7 days (counted, as any failed
    // video's) so a retry works once there is room — review #2 deleted it at once
    expect(await row(id)).toMatchObject({ status: 'failed', failure: 'storage_full', reserved_bytes: 0, stored_bytes: S });
    expect((await row(id)).src_key).not.toBeNull();
    expect(await usage()).toEqual({ used: S, reserved: 0 });
    const [j] = await pq<{ status: string; last_error: string }>(sql`select status, last_error from learning_jobs where media_id = ${id}`);
    expect(j).toMatchObject({ status: 'failed' });
    expect(j!.last_error).toMatch(/^storage_full: .*quota/);
    expect((await q<{ kind: string }>(sql`select kind from notifications where kind like 'learning.%'`)).map((n) => n.kind)).toEqual(['learning.video_failed']);
    // the bound of an hour admitted; the probe finds 60 s: the reservation shrinks — also once the center is over its limit
    await world.db.execute(sql`delete from lrn_media`);
    const R60 = lrnVideoReserveBytes({ srcBytes: S, durationSec: 3600 });
    await setLimit(R60 + 1000);
    const id2 = await uploadVideo(S, { durationSec: 3600 });
    await setLimit(1000);
    const c2 = await claimOne();
    expect((await fw.probe(c2, syntheticSource(60))).status).toBe(200);
    expect(await row(id2)).toMatchObject({ status: 'processing', reserved_bytes: lrnVideoReserveBytes({ srcBytes: S, durationSec: 60 }) });
  });
});

describe.skipIf(!world.up)('the overshoot (Phase 9b) fixed', () => {
  it('a video whose renditions could not fit is refused at its START, though its source alone would fit (Phase 9 admitted it) — below its calibrated estimate (F2 item 5: above it, it holds the room)', async (t) => {
    need(t);
    const S = 4096;
    const R = lrnVideoReserveBytes({ srcBytes: S, durationSec: 600 });
    const E = lrnVideoEstimateBytes({ durationSec: 600 });
    expect(E).toBeLessThan(R);
    await setLimit(E - 1);
    const r = await startVideo(S, { durationSec: 600 });
    expect(r).toMatchObject({ status: 409, code: 'learn_quota_exceeded', body: { details: { used: 0, reserved: 0, limit: E - 1 } } });
    expect(await q(sql`select id from lrn_media`)).toEqual([]);
    await setLimit(E);
    const ok = await startVideo(S, { durationSec: 600 });
    expect(ok.status).toBe(200);
    expect(await row(ok.body.mediaId)).toMatchObject({ reserved_bytes: E });
    await world.db.execute(sql`delete from lrn_media`);
    await setLimit(R + 10);
    expect(await row((await startVideo(S, { durationSec: 600 })).body.mediaId)).toMatchObject({ reserved_bytes: R });
  });

  it('a 60-minute video admitted completes within its reservation; the center never passes its limit; the reservation holds the space meanwhile', async (t) => {
    need(t);
    const S = 6 * MB;
    const R = lrnVideoReserveBytes({ srcBytes: S, durationSec: 3600 });
    const L = R + 3 * MB;
    await setLimit(L);
    const id = await uploadVideo(S, { durationSec: 3600 });
    expect(await usage()).toEqual({ used: 0, reserved: R });
    // the space is held: a 4 MB PDF does not fit any more (Phase 9 counted only the 6 MB source here)
    expect(await pdfStart(4 * MB)).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    expect((await pdfStart(2 * MB)).status).toBe(200);
    const claimed = await claimOne();
    const src = syntheticSource(3600, { height: 720, segBytes: 2048, renditions: ['720p', '480p', '360p'] });
    const p = await fw.process(claimed, src);
    expect(p.keyGroups).toBe(60);
    const out = [...p.uploaded.values()].reduce((n, b) => n + b.length, 0) + src.poster.length;
    const r = await row(id);
    expect(r).toMatchObject({ status: 'ready', stored_bytes: S + out, reserved_bytes: 0 });
    expect(counted(r)).toBe(out);
    expect(out).toBeLessThanOrEqual(R);
    const u = await usage();
    expect(u.used + u.reserved).toBeLessThanOrEqual(L);
  }, 120_000);

  it('the bound covers the encoder\'s worst case for an hour: every rendition at its maxrate + audio for 3,600 s, the VBV buffer, the init segments and the poster', () => {
    const seconds = 3600;
    for (const hd1080 of [false, true]) {
      const ladder = hd1080 ? (['1080p', '720p', '480p', '360p'] as const) : (['720p', '480p', '360p'] as const);
      const worst = ladder.reduce((n, r) => n + ((LRN_LADDER[r].maxrateK + LRN_LADDER[r].audioK) * 1000 / 8) * seconds + (LRN_LADDER[r].bufsizeK * 1000) / 8 + 64 * 1024, 0)
        + 600 * ladder.length * 512 // a moof / mdat header per 6-s segment
        + 512 * 1024; // the poster
      expect(worst).toBeLessThanOrEqual(lrnVideoReserveBytes({ srcBytes: 1, durationSec: seconds, hd1080 }));
    }
  });
});

describe.skipIf(!world.up)('the 409 learn_quota_exceeded: upsell and owner', () => {
  it('contact without a subscription and for founding; upgrade for a trial or the Basic plan; addon for the Learning plan; owner = the center owner', async (t) => {
    need(t);
    await setLimit(1000);
    const details = async (user = world.users.owner) => {
      const r = await pdfStart(5000, user);
      expect(r).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
      return r.body.details as Record<string, unknown>;
    };
    // Q1: + videoReserved (the part of `reserved` videos being uploaded or processed hold)
    expect(await details()).toEqual({ used: 0, reserved: 0, limit: 1000, upsell: 'contact', owner: true, videoReserved: 0 });
    expect(await details(world.users.teacher)).toMatchObject({ upsell: 'contact', owner: false });
    await subscribe('founding');
    expect(await details()).toMatchObject({ upsell: 'contact' });
    await subscribe('learning', { state: 'trialing' });
    expect(await details()).toMatchObject({ upsell: 'upgrade' });
    await subscribe('standard');
    expect(await details()).toMatchObject({ upsell: 'upgrade' });
    await subscribe('learning');
    expect(await details(world.users.teacher)).toMatchObject({ upsell: 'addon', owner: false });
    // with packs the limit grows (each + 5 GiB): fill the center first
    await world.db.execute(sql`insert into lrn_media (kind, status, title, mime, sha256, stored_bytes) values ('image', 'ready', 'filler', 'image/webp', ${'c'.repeat(64)}, ${200 * GiB})`);
    await subscribe('learning', { packs: 20 });
    expect(await details()).toMatchObject({ upsell: 'contact' });
    // a video start refused the same way
    await subscribe('learning', { packs: 1 });
    expect(await startVideo(4096, { durationSec: 10 })).toMatchObject({ status: 409, body: { details: { upsell: 'addon', owner: true } } });
  });
});

describe.skipIf(!world.up)('every figure uses the rule', () => {
  it('the staff usage meter (with packs: source addon), the daily snapshot, the owner page\'s figures', async (t) => {
    need(t);
    await subscribe('learning', { packs: 2 });
    const id = await uploadVideo(4096, { durationSec: 20 });
    const pdf = await pdfStart(3000);
    await finishUpload(pdf, 3000, 'pdf');
    const R = lrnVideoReserveBytes({ srcBytes: 4096, durationSec: 20 });
    expect(await usage()).toEqual({ used: 3000, reserved: R });
    const m = await h!.call('GET', '/api/learning/usage', { token: h!.staff(world.users.owner) });
    expect(m.status).toBe(200);
    expect(m.body.storage).toEqual({ used: 3000, reserved: R, limit: 15 * GiB, source: 'addon' });
    expect(await storageSnapshot(world.db, 1)).toBe(3000 + R);
    expect(Number((await pq<{ storage_bytes: number }>(sql`select storage_bytes from learning_usage_daily where tenant_id = 1`))[0]!.storage_bytes)).toBe(3000 + R);
    expect(await learningStorageFigures(world.db, 1)).toEqual({ usedBytes: 3000 + R, limitBytes: 15 * GiB, baseBytes: 5 * GiB, addonBytes: 10 * GiB });
    // the files list's quotaBytes
    const list = await h!.call('GET', '/api/learning/media', { token: h!.staff(world.users.owner) });
    expect(Object.fromEntries((list.body.items as { id: number; quotaBytes: number }[]).map((x) => [x.id, x.quotaBytes]))[id]).toBe(R);
  });
});
